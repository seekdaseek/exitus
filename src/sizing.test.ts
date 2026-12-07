import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, type PlanRules, type QuoteFn, type TickInputs } from './sizing.js'
import { analyzeFlow, type Flow } from './flow.js'
import { U64_MAX } from './num.js'

const T0 = Date.parse('2026-12-07T12:00:00Z')
const TICK = 300_000
const rules: PlanRules = {
  decimals: 6,
  floorUsd: 0.001,
  participation: 0.1,
  maxImpact: 0.01,
  startMs: T0 - 3_600_000,
  deadlineMs: T0 + 72 * 3_600_000,
  tickMs: TICK,
  minSliceUsd: 1,
  minCoveredMin: 10,
}
const flow = (over: Partial<Flow> = {}): Flow => ({ windowMin: 60, coveredMin: 60, truncated: false, buyUsd: 6000, sellUsd: 3000, nBuys: 50, nSells: 30, rawRows: 80, rejectedRows: 0, newestAgeMin: 1, ...over })
const inp = (over: Partial<TickInputs> = {}): TickInputs => ({
  nowMs: T0,
  remainingRaw: 1_000_000n * 1_000_000n, // 1,000,000 tokens
  priceUsd: 0.01,
  priceFetchedMs: T0,
  flow: flow(),
  flowFetchedMs: T0,
  soldLastHourUsd: 0,
  ...over,
})
/** impact = usd / (2 x liquidity), as a FRACTION; out = usd x (1 - impact) */
const book = (liquidityUsd: number, price = 0.01): QuoteFn => async (raw) => {
  const usd = (Number(raw) / 1e6) * price
  const impact = usd / (2 * liquidityUsd)
  return { inRaw: raw, outUsd: usd * (1 - impact), impact }
}
const deep = book(1e9)

test('size = participation x buy volume x tick share: 10% of $6000/h over 5 min = $50', async () => {
  const d = await decide(rules, inp(), deep)
  assert.equal(d.action, 'sell')
  assert.ok(Math.abs(d.sizeUsd - 50) < 0.01, String(d.sizeUsd))
  assert.equal(d.budgetUsd !== null && Math.round(d.budgetUsd), 50)
})

test('the hourly cap holds: sold-last-hour eats the room', async () => {
  const d = await decide(rules, inp({ soldLastHourUsd: 590 }), deep) // cap is $600/h
  assert.equal(d.action, 'sell')
  assert.ok(Math.abs(d.sizeUsd - 10) < 0.01, String(d.sizeUsd))
  const d2 = await decide(rules, inp({ soldLastHourUsd: 600 }), deep)
  assert.equal(d2.reason, 'participation_cap_reached')
})

test('the last slice sells exactly what remains', async () => {
  const d = await decide(rules, inp({ remainingRaw: 2_000_000n }), deep) // 2 tokens = $0.02 < min slice? budget fine, remaining tiny
  assert.equal(d.action, 'sell')
  assert.equal(d.sizeRaw, 2_000_000n)
})

test('priceImpactPct is a FRACTION: 0.01 is the 1% limit', async () => {
  const at = (impact: number): QuoteFn => async (raw) => ({ inRaw: raw, outUsd: 50, impact })
  const ok = await decide(rules, inp(), at(0.01))
  assert.equal(ok.action, 'sell', '0.01 = 1% is at the limit and passes')
  const over = await decide(rules, inp(), at(0.0101))
  assert.notEqual(over.reason, 'sell_within_limits', '0.0101 = 1.01% is over')
  const wholePercentMisread = await decide(rules, inp(), at(1))
  assert.equal(wholePercentMisread.action, 'skip', '1 means 100%, not 1%')
  assert.equal(wholePercentMisread.reason, 'impact_over_limit')
})

test('over the impact limit the slice shrinks to the largest size under it', async () => {
  const q = book(2500) // impact = usd/5000: $50 -> 1.0%... use thinner
  const thin = book(1000) // impact = usd/2000: $50 -> 2.5%
  const d = await decide(rules, inp(), thin)
  assert.equal(d.action, 'sell')
  assert.ok(d.quote && d.quote.impact <= 0.01)
  assert.ok(d.sizeUsd < 50 && d.sizeUsd > 10, String(d.sizeUsd)) // true limit is $20
  assert.ok(d.notes.some((n) => n.includes('shrinking')))
  assert.ok(q)
})

test('refusals each name their reason', async () => {
  const cases: Array<[string, Partial<TickInputs> | PlanRules, QuoteFn?]> = []
  const r = async (name: string, i: Partial<TickInputs>, q: QuoteFn = deep, rl: PlanRules = rules) => {
    const d = await decide(rl, inp(i), q)
    assert.equal(d.reason, name, `${name}: got ${d.reason}`)
    assert.notEqual(d.action, 'sell')
    assert.equal(d.sizeRaw, 0n)
  }
  void cases
  await r('complete', { remainingRaw: 0n })
  await r('deadline_reached', { nowMs: rules.deadlineMs })
  await r('deadline_reached', { nowMs: rules.deadlineMs + 1 })
  await r('not_started', { nowMs: rules.startMs - 1 })
  await r('data_unavailable:coingecko_trades', { flow: null, flowFetchedMs: null })
  await r('data_unavailable:coingecko_price', { priceUsd: null, priceFetchedMs: null })
  await r('data_unavailable:coingecko_trades', { failedCalls: ['coingecko_trades'] })
  await r('stale_data:coingecko_price', { priceFetchedMs: T0 - 2 * TICK - 1 })
  await r('stale_data:coingecko_trades', { flowFetchedMs: T0 - 2 * TICK - 1 })
  await r('bad_price', { priceUsd: 0 })
  await r('bad_price', { priceUsd: -1 })
  await r('bad_price', { priceUsd: NaN })
  await r('below_floor', { priceUsd: 0.0009 })
  await r('bad_trade_rows', { flow: flow({ rejectedRows: 20, rawRows: 80 }) })
  await r('window_too_short', { flow: flow({ truncated: true, coveredMin: 2 }) })
  await r('no_buy_volume', { flow: flow({ buyUsd: 0 }) })
  await r('slice_below_minimum', { flow: flow({ buyUsd: 100 }) }) // 10% of 100/h over 5 min = $0.83
  await r('data_unavailable:jupiter_quote:boom', {}, async () => { throw new Error('boom') })
  await r('bad_quote', {}, async (raw) => ({ inRaw: raw, outUsd: 50, impact: NaN }))
  await r('bad_quote', {}, async (raw) => ({ inRaw: raw, outUsd: 0, impact: 0.001 }))
  await r('quote_far_from_price', {}, async (raw) => ({ inRaw: raw, outUsd: 1, impact: 0.001 }))
  await r('quote_below_floor', {}, async (raw) => ({ inRaw: raw, outUsd: (Number(raw) / 1e6) * 0.0098, impact: 0.005 }), { ...rules, floorUsd: 0.0099 }) // spot 0.01 passes the floor, the quote does not
  await r('impact_over_limit', {}, async (raw) => ({ inRaw: raw, outUsd: 50, impact: 0.5 })) // zero liquidity pool: everything over
})

test('floor: price just above floor sells, just below refuses, quote under floor refuses', async () => {
  assert.equal((await decide({ ...rules, floorUsd: 0.0099999 }, inp({ priceUsd: 0.01 }), deep)).action, 'sell')
  assert.equal((await decide({ ...rules, floorUsd: 0.01 }, inp({ priceUsd: 0.01 }), deep)).reason, 'quote_below_floor', 'spot equals floor but the quote sits a hair under: refuse')
  const below = await decide({ ...rules, floorUsd: 0.0100001 }, inp(), deep)
  assert.equal(below.reason, 'below_floor')
  const thinQuote = await decide({ ...rules, floorUsd: 0.00995 }, inp(), async (raw) => ({ inRaw: raw, outUsd: (Number(raw) / 1e6) * 0.0099, impact: 0.005 }))
  assert.equal(thinQuote.reason, 'quote_below_floor')
})

test('deadline: at the deadline it stops, reports unsold, never sells', async () => {
  const d = await decide(rules, inp({ nowMs: rules.deadlineMs, remainingRaw: 5n }), deep)
  assert.equal(d.action, 'stop')
  assert.equal(d.sizeRaw, 0n)
})

test('truncated window sizes from the covered minutes only and says so', async () => {
  const NOW = T0
  const rows = Array.from({ length: 300 }, (_, i) => ({
    attributes: { block_timestamp: new Date(NOW - (0.1 + i * 0.1) * 60_000).toISOString(), kind: 'buy', volume_in_usd: '10', is_anomalous: false },
  }))
  const f = analyzeFlow(rows, NOW, 60) // $3000 of buys over ~30 min
  assert.equal(f.truncated, true)
  const d = await decide(rules, inp({ flow: f }), deep)
  assert.equal(d.action, 'sell')
  assert.ok(d.notes.some((n) => n.startsWith('window truncated')))
  // rate = 3000/30 = $100/min -> 10% over 5 min = $50, NOT 10% of 3000 x 5/60
  assert.ok(Math.abs(d.sizeUsd - 50) < 1.5, String(d.sizeUsd))
})

test('hostile: zero-liquidity pool refuses, huge amounts and u64 max do not throw or overshoot', async () => {
  const zeroLiq = book(0)
  const z = await decide(rules, inp(), zeroLiq)
  assert.notEqual(z.action, 'sell')
  const huge = await decide({ ...rules, decimals: 9 }, inp({ remainingRaw: U64_MAX }), deep)
  assert.equal(huge.action, 'sell')
  assert.ok(huge.sizeRaw > 0n && huge.sizeRaw <= U64_MAX)
  assert.ok(Math.abs(huge.sizeUsd - 50) < 0.5)
  const hugeFlow = await decide(rules, inp({ flow: flow({ buyUsd: 1e300 }) }), deep)
  assert.ok(hugeFlow.sizeRaw <= 1_000_000n * 1_000_000n)
  const nan = await decide(rules, inp({ flow: flow({ buyUsd: NaN }) }), deep)
  assert.notEqual(nan.action, 'sell')
  const inf = await decide(rules, inp({ priceUsd: Infinity }), deep)
  assert.notEqual(inf.action, 'sell')
})
