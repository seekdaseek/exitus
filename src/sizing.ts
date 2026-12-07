/**
 * The sizing rule. Deterministic: same inputs, same decision. Every decision carries a reason.
 *
 *   per-tick budget (USD) = participation x buyUsd x (tickMin / coveredMin)
 *   hourly room           = participation x buyUsd x (60 / coveredMin) - sold in the last 60 min
 *   size = min(budget, hourly room, remaining), then the largest size whose Jupiter quote
 *          has price impact <= maxImpact (priceImpactPct is a FRACTION: 0.01 is 1 percent).
 */
import type { Flow } from './flow.js'
import { rawToTokens, tokensToRaw } from './num.js'

export type Action = 'sell' | 'skip' | 'stop'

export interface PlanRules {
  decimals: number
  floorUsd: number
  /** share of buy volume, 0 < p <= 1 */
  participation: number
  /** price impact limit as a FRACTION: 0.01 = 1 percent */
  maxImpact: number
  startMs: number
  deadlineMs: number
  tickMs: number
  minSliceUsd: number
  minCoveredMin: number
}

export interface TickInputs {
  nowMs: number
  remainingRaw: bigint
  priceUsd: number | null
  priceFetchedMs: number | null
  flow: Flow | null
  flowFetchedMs: number | null
  /** USD sold (quoted) in the last 60 minutes by this plan */
  soldLastHourUsd: number
  /** which call failed this tick, if any: 'coingecko_price' | 'coingecko_trades' */
  failedCalls?: string[]
}

export interface Quote {
  inRaw: bigint
  outUsd: number
  /** FRACTION */
  impact: number
}
export type QuoteFn = (sizeRaw: bigint) => Promise<Quote>

export interface Decision {
  action: Action
  reason: string
  sizeRaw: bigint
  sizeUsd: number
  quote: Quote | null
  budgetUsd: number | null
  hourlyRoomUsd: number | null
  notes: string[]
}

const none = (action: Action, reason: string, notes: string[] = [], extra: Partial<Decision> = {}): Decision => ({
  action,
  reason,
  sizeRaw: 0n,
  sizeUsd: 0,
  quote: null,
  budgetUsd: null,
  hourlyRoomUsd: null,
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
  if (f.truncated) notes.push(`window truncated: 300 trades cover ${f.coveredMin.toFixed(1)} of ${f.windowMin} min`)
  if (f.rawRows > 0 && f.rejectedRows / f.rawRows > 0.2) return none('skip', 'bad_trade_rows', [`${f.rejectedRows} of ${f.rawRows} rows rejected`, ...notes])
  if (f.coveredMin < rules.minCoveredMin) return none('skip', 'window_too_short', notes)
  if (!(f.buyUsd > 0)) return none('skip', 'no_buy_volume', notes)

  const tickMin = rules.tickMs / 60_000
  const perMin = f.buyUsd / f.coveredMin
  const tickBudget = rules.participation * perMin * tickMin
  const hourlyCap = rules.participation * perMin * 60
  const room = hourlyCap - inp.soldLastHourUsd
  if (room <= 0) return none('skip', 'participation_cap_reached', notes, { budgetUsd: tickBudget, hourlyRoomUsd: room })
  const budget = Math.min(tickBudget, room)
  if (budget < rules.minSliceUsd) return none('skip', 'slice_below_minimum', [...notes, `budget $${budget.toFixed(2)} < $${rules.minSliceUsd}`], { budgetUsd: budget, hourlyRoomUsd: room })

  const remainingUsd = rawToTokens(inp.remainingRaw, rules.decimals) * price
  const candUsd = Math.min(budget, remainingUsd)
  let cand = tokensToRaw(candUsd / price, rules.decimals)
  if (cand === null || cand <= 0n) return none('skip', 'slice_rounds_to_zero', notes)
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
  const asDecision = (raw: bigint, q: Quote): Decision | null => {
    const tokens = rawToTokens(raw, rules.decimals)
    const usd = tokens * price
    const realised = q.outUsd / tokens
    if (q.outUsd < 0.5 * usd) return none('skip', 'quote_far_from_price', [...notes, `quote $${q.outUsd.toFixed(2)} vs spot $${usd.toFixed(2)}`], { quote: q })
    if (realised < rules.floorUsd) return none('skip', 'quote_below_floor', [...notes, `quoted ${realised} < floor ${rules.floorUsd}`], { quote: q })
    return { action: 'sell', reason: 'sell_within_limits', sizeRaw: raw, sizeUsd: usd, quote: q, budgetUsd: budget, hourlyRoomUsd: room, notes }
  }

  const first = await tryQuote(cand)
  if ('err' in first) return none('skip', first.err, notes)
  if (first.impact <= rules.maxImpact) return asDecision(cand, first) ?? none('skip', 'unreachable')

  // Over the impact limit: halve until a quote passes (max 7), then bisect 3 times between pass and fail.
  notes.push(`impact ${(first.impact * 100).toFixed(2)}% over limit ${(rules.maxImpact * 100).toFixed(2)}%, shrinking slice`)
  let fail = cand
  let pass: { raw: bigint; q: Quote } | null = null
  for (let i = 0; i < 7 && !pass; i++) {
    const next = fail / 2n
    if (next <= 0n) break
    const q = await tryQuote(next)
    if ('err' in q) return none('skip', q.err, notes)
    if (q.impact <= rules.maxImpact) pass = { raw: next, q }
    else fail = next
  }
  if (!pass) return none('skip', 'impact_over_limit', notes, { quote: first, budgetUsd: budget, hourlyRoomUsd: room })
  for (let i = 0; i < 3; i++) {
    const mid: bigint = (pass.raw + fail) / 2n
    if (mid <= pass.raw || mid >= fail) break
    const q = await tryQuote(mid)
    if ('err' in q) return none('skip', q.err, notes)
    if (q.impact <= rules.maxImpact) pass = { raw: mid, q }
    else fail = mid
  }
  const usd = rawToTokens(pass.raw, rules.decimals) * price
  if (usd < rules.minSliceUsd) return none('skip', 'impact_limits_slice_below_minimum', [...notes, `largest slice under the limit is $${usd.toFixed(2)}`], { quote: pass.q, budgetUsd: budget, hourlyRoomUsd: room })
  return asDecision(pass.raw, pass.q) ?? none('skip', 'unreachable')
}
