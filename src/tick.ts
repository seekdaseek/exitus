/**
 * One tick of one plan: read CoinGecko, quote Jupiter, apply the sizing rule, write the row.
 * Shadow mode: the slice is "filled" at the quote, nothing is signed. Live mode is not wired yet and refuses.
 */
import type { Coingecko } from './cg.js'
import { analyzeFlow } from './flow.js'
import { quoteSell } from './jup.js'
import { rawToTokens } from './num.js'
import { decide, RULE_VERSION, type PlanRules, type Quote } from './sizing.js'
import type { PlanRow, Store } from './store.js'

export interface Deps {
  cg: Pick<Coingecko, 'tokenData' | 'tokenTrades'>
  store: Store
  now: () => number
  quote?: (mint: string, raw: bigint) => Promise<Quote>
}

export const rulesOf = (p: PlanRow): PlanRules => ({
  decimals: p.decimals,
  floorUsd: p.floor_usd,
  participation: p.participation,
  maxImpact: p.max_impact,
  startMs: p.start_ms,
  deadlineMs: p.deadline_ms,
  tickMs: p.tick_ms,
  minSliceUsd: p.min_slice_usd,
})

export async function runTick(deps: Deps, planId: number) {
  const plan = deps.store.plan(planId)
  if (!plan || plan.status !== 'active') return null
  const now = deps.now()
  // the window is (previous tick, now]. The first tick has no previous tick: it looks back one tick length.
  const since = deps.store.lastTickTs(plan.id) ?? now - plan.tick_ms
  const failed: string[] = []
  const errs: Record<string, string> = {}
  let price: number | null = null
  let priceAt: number | null = null
  let liq: number | null = null
  let flow = null as ReturnType<typeof analyzeFlow> | null
  let flowAt: number | null = null
  const [p, t] = await Promise.allSettled([deps.cg.tokenData(plan.mint), deps.cg.tokenTrades(plan.mint)])
  if (p.status === 'fulfilled') {
    price = p.value.priceUsd
    liq = p.value.liquidityUsd
    priceAt = now
  } else {
    failed.push('coingecko_price')
    errs.coingecko_price = (p.reason as Error).message
  }
  if (t.status === 'fulfilled') {
    flow = analyzeFlow(t.value, now, since)
    flowAt = now
  } else {
    failed.push('coingecko_trades')
    errs.coingecko_trades = (t.reason as Error).message
  }
  const remaining = BigInt(plan.remaining_raw)
  const sold1h = deps.store.soldSince(plan.id, now - 3_600_000)
  const quoteFn = deps.quote ?? ((m, r) => quoteSell(m, r))
  let decision
  if (plan.mode !== 'shadow') {
    decision = { action: 'skip' as const, reason: 'live_not_enabled', sizeRaw: 0n, sizeUsd: 0, quote: null, budgetUsd: null, refPriceUsd: null, realisedLoss: null, notes: [] as string[] }
  } else {
    decision = await decide(
      rulesOf(plan),
      { nowMs: now, remainingRaw: remaining, priceUsd: price, priceFetchedMs: priceAt, flow, flowFetchedMs: flowAt, failedCalls: failed },
      (raw) => quoteFn(plan.mint, raw),
    )
  }
  const inputs = {
    priceUsd: price,
    liquidityUsd: liq,
    flow,
    soldLastHourUsd: sold1h,
    sinceMs: since,
    remainingRaw: remaining.toString(),
    remainingTokens: rawToTokens(remaining, plan.decimals),
    failed: errs,
    /** most this tick may sell: participation x buy volume observed since the previous tick */
    allowedUsd: decision.budgetUsd,
    observedBuyUsd: flow?.buyUsd ?? null,
    refPriceUsd: decision.refPriceUsd,
    realisedLoss: decision.realisedLoss,
    jupiterImpact: decision.quote?.impact ?? null,
    rule: RULE_VERSION,
    notes: decision.notes,
    source: 'Data provided by CoinGecko (pool, trades); quotes by Jupiter',
  }
  deps.store.insertTick({
    plan_id: plan.id,
    ts: now,
    action: decision.action,
    reason: decision.reason,
    size_raw: decision.sizeRaw.toString(),
    size_usd: decision.sizeUsd,
    quote_out_usd: decision.quote?.outUsd ?? null,
    quote_impact: decision.quote?.impact ?? null,
    price_usd: price,
    inputs_json: JSON.stringify(inputs),
  })
  if (decision.action === 'sell') {
    const left = remaining - decision.sizeRaw
    deps.store.setRemaining(plan.id, left)
    if (left <= 0n) deps.store.finish(plan.id, 'finished', report(deps.store, plan.id, now, price))
  } else if (decision.action === 'stop') {
    deps.store.finish(plan.id, 'finished', report(deps.store, plan.id, now, price))
  }
  return decision
}

/** What happened, in USD, with the unsold remainder valued at the last known price. */
export function report(store: Store, planId: number, nowMs: number, lastPrice: number | null) {
  const plan = store.plan(planId)!
  const one = JSON.parse(plan.oneshot_json) as { spotUsd: number; outUsd: number; impact: number }
  const all = store.allTicks(planId)
  const invalidTicks = all.filter((t) => t.invalid).length
  const ticks = all.filter((t) => !t.invalid) // invalid ticks (retired rule) stay in the database but never in the numbers
  const sells = ticks.filter((t) => t.action === 'sell')
  const soldRaw = sells.reduce((s, t) => s + BigInt(t.size_raw), 0n)
  const sliceSpot = sells.reduce((s, t) => s + t.size_usd, 0)
  const sliceOut = sells.reduce((s, t) => s + (t.quote_out_usd ?? 0), 0)
  const remaining = BigInt(plan.remaining_raw)
  const px = lastPrice ?? plan.start_price_usd
  const unsoldTokens = rawToTokens(remaining, plan.decimals)
  const skips: Record<string, number> = {}
  for (const t of ticks) if (t.action !== 'sell') skips[t.reason] = (skips[t.reason] ?? 0) + 1
  const oneShotLossPct = one.spotUsd > 0 ? (one.outUsd / one.spotUsd - 1) * 100 : null
  const sliceLossPct = sliceSpot > 0 ? (sliceOut / sliceSpot - 1) * 100 : null
  return {
    asOf: nowMs,
    ticks: ticks.length,
    invalidTicks,
    invalidReason: plan.invalid_reason,
    rule: plan.rule,
    sells: sells.length,
    soldTokens: rawToTokens(soldRaw, plan.decimals),
    unsoldTokens,
    unsoldValueUsd: unsoldTokens * px,
    oneShot: { spotUsd: one.spotUsd, quotedOutUsd: one.outUsd, impact: one.impact, vsSpotPct: oneShotLossPct },
    slices: { spotUsd: sliceSpot, quotedOutUsd: sliceOut, vsSpotPct: sliceLossPct },
    // slices' proceeds + unsold remainder at the latest price, against what the one-shot quoted at the start
    slicesPlusUnsoldUsd: sliceOut + unsoldTokens * px,
    priceMovePct: plan.start_price_usd > 0 ? (px / plan.start_price_usd - 1) * 100 : null,
    skips,
    model: 'shadow: slices are filled at the quote of that tick; our own sells do not move the next quote',
  }
}
