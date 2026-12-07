/**
 * Public views of runs: what the web page, the REST API and the MCP tools show.
 * Loss is shown two ways, always side by side:
 *   vs the $1 reference = 1 - out / (tokens x Jupiter's $1 quote price)   (what the engine enforces)
 *   vs CoinGecko spot   = 1 - out / (tokens x CoinGecko price)            (what the position was worth)
 * Rule-1 plans and their ticks are never in the numbers; they are listed as invalid.
 */
import { rawToTokens } from './num.js'
import { RULE_VERSION } from './sizing.js'
import type { PlanRow, Store, TickRow } from './store.js'
import { report } from './tick.js'

export interface TickView {
  ts: number
  action: string
  reason: string
  soldUsd: number
  allowedUsd: number | null
  observedBuyUsd: number | null
  windowMin: number | null
  coveredMin: number | null
  truncated: boolean | null
  outUsd: number | null
  priceUsd: number | null
  jupiterImpact: number | null
  lossVsRef: number | null
  lossVsSpot: number | null
  notes: string[]
}

export function tickView(t: TickRow): TickView {
  const i = JSON.parse(t.inputs_json) as Record<string, any>
  const sold = t.action === 'sell'
  return {
    ts: t.ts,
    action: t.action,
    reason: t.reason,
    soldUsd: t.size_usd,
    allowedUsd: i.allowedUsd ?? null,
    observedBuyUsd: i.observedBuyUsd ?? null,
    windowMin: i.flow?.windowMin ?? null,
    coveredMin: i.flow?.coveredMin ?? null,
    truncated: i.flow?.truncated ?? null,
    outUsd: t.quote_out_usd,
    priceUsd: t.price_usd,
    jupiterImpact: i.jupiterImpact ?? t.quote_impact ?? null,
    lossVsRef: sold ? (i.realisedLoss ?? null) : null,
    lossVsSpot: sold && t.quote_out_usd !== null && t.size_usd > 0 ? 1 - t.quote_out_usd / t.size_usd : null,
    notes: Array.isArray(i.notes) ? i.notes : [],
  }
}

/** weighted over every valid sale of a plan */
export function lossAggregates(plan: PlanRow, ticks: TickRow[]) {
  let out = 0
  let spot = 0
  let ref = 0
  let allowed = 0
  let observed = 0
  let sells = 0
  for (const t of ticks) {
    if (t.invalid) continue
    const i = JSON.parse(t.inputs_json) as Record<string, any>
    if (typeof i.allowedUsd === 'number') allowed += i.allowedUsd
    if (typeof i.observedBuyUsd === 'number') observed += i.observedBuyUsd
    if (t.action !== 'sell' || t.quote_out_usd === null) continue
    sells++
    out += t.quote_out_usd
    spot += t.size_usd
    if (typeof i.refPriceUsd === 'number') ref += rawToTokens(BigInt(t.size_raw), plan.decimals) * i.refPriceUsd
  }
  return {
    sells,
    soldSpotUsd: spot,
    quotedOutUsd: out,
    allowedUsdTotal: allowed,
    observedBuyUsdTotal: observed,
    lossVsRef: ref > 0 ? 1 - out / ref : null,
    lossVsSpot: spot > 0 ? 1 - out / spot : null,
  }
}

export function planSummary(p: PlanRow) {
  return {
    id: p.id,
    label: p.label,
    wave: p.wave,
    rule: p.rule,
    invalid: p.rule < RULE_VERSION,
    invalidReason: p.invalid_reason,
    symbol: p.symbol,
    mint: p.mint,
    mode: p.mode,
    status: p.status,
    startMs: p.start_ms,
    deadlineMs: p.deadline_ms,
    tickMs: p.tick_ms,
    floorUsd: p.floor_usd,
    participation: p.participation,
    maxLoss: p.max_impact,
    startPriceUsd: p.start_price_usd,
    amountTokens: rawToTokens(BigInt(p.amount_raw), p.decimals),
    remainingTokens: rawToTokens(BigInt(p.remaining_raw), p.decimals),
    userPlan: p.wave === 0,
    oneshotOverride: p.oneshot_override,
  }
}

export function runView(store: Store, id: number, limit = 60, offset = 0) {
  const p = store.plan(id)
  if (!p) return null
  const all = store.allTicks(id)
  const newest = [...all].reverse().find((t) => t.price_usd !== null && !t.invalid)
  const rep = report(store, id, Date.now(), newest?.price_usd ?? null)
  const recent = [...all].reverse().slice(offset, offset + limit).map(tickView)
  return { plan: planSummary(p), report: rep, losses: lossAggregates(p, all), ticks: recent, tickCount: all.length }
}

export function trackView(store: Store) {
  const plans = store.plans()
  const valid = plans.filter((p) => p.rule >= RULE_VERSION)
  const waves = new Map<number, ReturnType<typeof entry>[]>()
  const entry = (p: PlanRow) => {
    const all = store.allTicks(p.id)
    const newest = [...all].reverse().find((t) => t.price_usd !== null && !t.invalid)
    const rep = report(store, p.id, Date.now(), newest?.price_usd ?? null)
    return { plan: planSummary(p), report: rep, losses: lossAggregates(p, all) }
  }
  for (const p of valid) {
    const list = waves.get(p.wave) ?? []
    list.push(entry(p))
    waves.set(p.wave, list)
  }
  return {
    waves: [...waves.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([wave, runs]) => ({ wave, name: wave === 0 ? 'plans made on the page or over MCP' : `wave ${wave}`, complete: runs.every((r) => r.plan.status !== 'active'), runs })),
    invalid: plans
      .filter((p) => p.rule < RULE_VERSION)
      .map((p) => ({ ...planSummary(p), invalidTicks: store.allTicks(p.id).filter((t) => t.invalid).length })),
    schedule: store.schedules().map((s) => ({ wave: s.wave, startsAtMs: s.at_ms, hours: s.hours, started: s.done_ms !== null, error: s.error })),
    rule: RULE_VERSION,
  }
}
