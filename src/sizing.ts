/**
 * The sizing rule. Deterministic: same inputs, same decision. Every decision carries a reason.
 *
 * RULE v2 (rule 1 scaled a truncated window up to the hour and over-sold; it is retired and its ticks are invalid):
 *   allowed (USD) = participation x buy volume OBSERVED since the previous tick (flow.buyUsd). Never extrapolated.
 *   size = min(allowed, remaining), then the largest size whose REALISED LOSS is <= maxImpact:
 *     realisedLoss = 1 - quotedOutUsd / (tokens x refPriceUsd)
 *     refPriceUsd  = a Jupiter quote of a tiny size ($1) taken in the same tick, out / tokens.
 *   Jupiter's own priceImpactPct (a FRACTION: 0.01 is 1 percent) is logged, not enforced.
 */
import type { Flow } from './flow.js'
import { rawToTokens, tokensToRaw } from './num.js'

export type Action = 'sell' | 'skip' | 'stop'

export const RULE_VERSION = 2
/** USD size of the reference quote taken each tick */
export const REF_USD = 1

/** 1 - out / (tokens x refPrice). Negative when the quote beats the reference. */
export const realisedLoss = (outUsd: number, tokens: number, refPriceUsd: number): number => 1 - outUsd / (tokens * refPriceUsd)

export interface PlanRules {
  decimals: number
  floorUsd: number
  /** share of buy volume, 0 < p <= 1 */
  participation: number
  /** limit on REALISED LOSS as a FRACTION: 0.01 = 1 percent (Jupiter's priceImpactPct is only logged) */
  maxImpact: number
  startMs: number
  deadlineMs: number
  tickMs: number
  minSliceUsd: number
}

export interface TickInputs {
  nowMs: number
  remainingRaw: bigint
  priceUsd: number | null
  priceFetchedMs: number | null
  /** buy flow observed since the previous tick */
  flow: Flow | null
  flowFetchedMs: number | null
  /** which call failed this tick, if any: 'coingecko_price' | 'coingecko_trades' */
  failedCalls?: string[]
}

export interface Quote {
  inRaw: bigint
  outUsd: number
  /** Jupiter's priceImpactPct, FRACTION. Logged, not enforced. */
  impact: number
}
export type QuoteFn = (sizeRaw: bigint) => Promise<Quote>

export interface Decision {
  action: Action
  reason: string
  sizeRaw: bigint
  sizeUsd: number
  quote: Quote | null
  /** the most this tick may sell: participation x buy volume observed since the previous tick */
  budgetUsd: number | null
  /** Jupiter's tiny-size reference price (USD per token) and the loss measured against it */
  refPriceUsd: number | null
  realisedLoss: number | null
  notes: string[]
}

const none = (action: Action, reason: string, notes: string[] = [], extra: Partial<Decision> = {}): Decision => ({
  action,
  reason,
  sizeRaw: 0n,
  sizeUsd: 0,
  quote: null,
  budgetUsd: null,
  refPriceUsd: null,
  realisedLoss: null,
  notes,
  ...extra,
})

/** Ticks of age after which any input is stale. */
export const STALE_TICKS = 2

export async function decide(rules: PlanRules, inp: TickInputs, quote: QuoteFn): Promise<Decision> {
  const notes: string[] = []
  if (inp.nowMs < rules.startMs) return none('skip', 'not_started')
  if (inp.remainingRaw <= 0n) return none('stop', 'complete')
  if (inp.nowMs >= rules.deadlineMs) return none('stop', 'deadline_reached', ['unsold stays unsold, nothing is dumped'])

  for (const c of inp.failedCalls ?? []) return none('skip', `data_unavailable:${c}`)
  if (inp.priceUsd === null || inp.priceFetchedMs === null) return none('skip', 'data_unavailable:coingecko_price')
  if (inp.flow === null || inp.flowFetchedMs === null) return none('skip', 'data_unavailable:coingecko_trades')
  const maxAge = STALE_TICKS * rules.tickMs
  if (inp.nowMs - inp.priceFetchedMs > maxAge) return none('skip', 'stale_data:coingecko_price')
  if (inp.nowMs - inp.flowFetchedMs > maxAge) return none('skip', 'stale_data:coingecko_trades')

  const price = inp.priceUsd
  if (!(price > 0) || !Number.isFinite(price)) return none('skip', 'bad_price')
  if (price < rules.floorUsd) return none('skip', 'below_floor', [`price ${price} < floor ${rules.floorUsd}`])

  const f = inp.flow
  if (f.truncated) notes.push(`window truncated: 300 trades cover ${f.coveredMin.toFixed(1)} of ${f.windowMin.toFixed(1)} min, only the buys observed count`)
  if (f.rawRows > 0 && f.rejectedRows / f.rawRows > 0.2) return none('skip', 'bad_trade_rows', [`${f.rejectedRows} of ${f.rawRows} rows rejected`, ...notes])
  if (!(f.buyUsd > 0) || !Number.isFinite(f.buyUsd)) return none('skip', 'no_buy_volume', notes)

  // the whole rule: a share of the buy volume observed since the previous tick. No scaling, no hourly extrapolation.
  const budget = rules.participation * f.buyUsd
  if (budget < rules.minSliceUsd) return none('skip', 'slice_below_minimum', [...notes, `allowed $${budget.toFixed(2)} < $${rules.minSliceUsd}`], { budgetUsd: budget })

  const remainingUsd = rawToTokens(inp.remainingRaw, rules.decimals) * price
  const candUsd = Math.min(budget, remainingUsd)
  let cand = tokensToRaw(candUsd / price, rules.decimals)
  if (cand === null || cand <= 0n) return none('skip', 'slice_rounds_to_zero', notes, { budgetUsd: budget })
  if (cand > inp.remainingRaw) cand = inp.remainingRaw

  const tryQuote = async (raw: bigint): Promise<Quote | { err: string }> => {
    try {
      const q = await quote(raw)
      if (!Number.isFinite(q.impact) || q.impact < 0 || !Number.isFinite(q.outUsd) || q.outUsd <= 0) return { err: 'bad_quote' }
      return q
    } catch (e) {
      return { err: `data_unavailable:jupiter_quote:${(e as Error).message.slice(0, 80)}` }
    }
  }

  // reference price: a tiny quote taken now, so the loss is measured against what Jupiter pays for ~nothing at this moment
  const refRaw = tokensToRaw(REF_USD / price, rules.decimals)
  if (refRaw === null || refRaw <= 0n) return none('skip', 'reference_quote_unavailable', [...notes, 'reference size rounds to zero'], { budgetUsd: budget })
  const refQ = await tryQuote(refRaw)
  if ('err' in refQ) return none('skip', refQ.err === 'bad_quote' ? 'bad_reference_quote' : refQ.err, notes, { budgetUsd: budget })
  const refPrice = refQ.outUsd / rawToTokens(refRaw, rules.decimals)
  if (!(refPrice > 0) || !Number.isFinite(refPrice)) return none('skip', 'bad_reference_quote', notes, { budgetUsd: budget })
  const lossOf = (raw: bigint, q: Quote) => realisedLoss(q.outUsd, rawToTokens(raw, rules.decimals), refPrice)
  notes.push(`reference $${refPrice.toPrecision(6)}/token from a $${REF_USD} quote`)

  const asDecision = (raw: bigint, q: Quote): Decision | null => {
    const tokens = rawToTokens(raw, rules.decimals)
    const usd = tokens * price
    const realised = q.outUsd / tokens
    const base = { quote: q, budgetUsd: budget, refPriceUsd: refPrice, realisedLoss: lossOf(raw, q) }
    if (q.outUsd < 0.5 * usd) return none('skip', 'quote_far_from_price', [...notes, `quote $${q.outUsd.toFixed(2)} vs spot $${usd.toFixed(2)}`], base)
    if (realised < rules.floorUsd) return none('skip', 'quote_below_floor', [...notes, `quoted ${realised} < floor ${rules.floorUsd}`], base)
    return { action: 'sell', reason: 'sell_within_limits', sizeRaw: raw, sizeUsd: usd, notes, ...base }
  }

  const first = await tryQuote(cand)
  if ('err' in first) return none('skip', first.err, notes, { budgetUsd: budget, refPriceUsd: refPrice })
  if (lossOf(cand, first) <= rules.maxImpact) return asDecision(cand, first) ?? none('skip', 'unreachable')

  // Over the loss limit: halve until a quote passes (max 7), then bisect 3 times between pass and fail.
  notes.push(`realised loss ${(lossOf(cand, first) * 100).toFixed(2)}% over limit ${(rules.maxImpact * 100).toFixed(2)}% (Jupiter impact ${(first.impact * 100).toFixed(2)}%), shrinking slice`)
  let fail = cand
  let pass: { raw: bigint; q: Quote } | null = null
  for (let i = 0; i < 7 && !pass; i++) {
    const next = fail / 2n
    if (next <= 0n) break
    const q = await tryQuote(next)
    if ('err' in q) return none('skip', q.err, notes, { budgetUsd: budget, refPriceUsd: refPrice })
    if (lossOf(next, q) <= rules.maxImpact) pass = { raw: next, q }
    else fail = next
  }
  if (!pass) return none('skip', 'impact_over_limit', notes, { quote: first, budgetUsd: budget, refPriceUsd: refPrice, realisedLoss: lossOf(cand, first) })
  for (let i = 0; i < 3; i++) {
    const mid: bigint = (pass.raw + fail) / 2n
    if (mid <= pass.raw || mid >= fail) break
    const q = await tryQuote(mid)
    if ('err' in q) return none('skip', q.err, notes, { budgetUsd: budget, refPriceUsd: refPrice })
    if (lossOf(mid, q) <= rules.maxImpact) pass = { raw: mid, q }
    else fail = mid
  }
  const usd = rawToTokens(pass.raw, rules.decimals) * price
  if (usd < rules.minSliceUsd) return none('skip', 'impact_limits_slice_below_minimum', [...notes, `largest slice under the limit is $${usd.toFixed(2)}`], { quote: pass.q, budgetUsd: budget, refPriceUsd: refPrice, realisedLoss: lossOf(pass.raw, pass.q) })
  return asDecision(pass.raw, pass.q) ?? none('skip', 'unreachable')
}
