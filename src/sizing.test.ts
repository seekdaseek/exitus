import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, realisedLoss, type PlanRules, type QuoteFn, type TickInputs } from './sizing.js'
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
}
/** buyUsd is what was OBSERVED since the previous tick (5 min): $500 -> allowed $50 */
const flow = (over: Partial<Flow> = {}): Flow => ({ windowMin: 5, coveredMin: 5, truncated: false, buyUsd: 500, sellUsd: 300, nBuys: 50, nSells: 30, rawRows: 80, rejectedRows: 0, newestAgeMin: 1, ...over })
const inp = (over: Partial<TickInputs> = {}): TickInputs => ({
  nowMs: T0,
  remainingRaw: 1_000_000n * 1_000_000n, // 1,000,000 tokens
  priceUsd: 0.01,
  priceFetchedMs: T0,
  flow: flow(),
  flowFetchedMs: T0,
  ...over,
})
/** the reference quote is the one for $1 = 100 tokens = 100_000_000 raw at price 0.01 */
const REF_RAW = 100_000_000n
/** loss = usd / (2 x liquidity), as a FRACTION; out = usd x (1 - loss). The $1 reference sees almost none of it. */
const book = (liquidityUsd: number, price = 0.01): QuoteFn => async (raw) => {
  const usd = (Number(raw) / 1e6) * price
  const impact = usd / (2 * liquidityUsd)
  return { inRaw: raw, outUsd: usd * (1 - impact), impact }
}
const deep = book(1e9)
/** a quote that loses exactly `loss` against the reference at every size except the reference itself; Jupiter's field is whatever you pass */
const fixedLoss = (loss: number, jupiterImpact: number, price = 0.01): QuoteFn => async (raw) => {
  const usd = (Number(raw) / 1e6) * price
  return { inRaw: raw, outUsd: raw === REF_RAW ? usd : usd * (1 - loss), impact: raw === REF_RAW ? 0 : jupiterImpact }
}

test('allowed = participation x buy volume observed since the previous tick: 10% of $500 = $50', async () => {
  const d = await decide(rules, inp(), deep)
  assert.equal(d.action, 'sell')
  assert.ok(Math.abs(d.sizeUsd - 50) < 0.01, String(d.sizeUsd))
  assert.equal(d.budgetUsd, 50)
})

test('a sale never exceeds the allowed amount, however big the remainder', async () => {
  for (const buy of [11, 37.5, 500, 12_345.67]) {
    const d = await decide(rules, inp({ flow: flow({ buyUsd: buy }) }), deep)
    assert.equal(d.action, 'sell')
    assert.ok(d.sizeUsd <= 0.1 * buy + 1e-9, `${d.sizeUsd} <= ${0.1 * buy}`)
  }
})

test('the last slice sells exactly what remains', async () => {
  const d = await decide(rules, inp({ remainingRaw: 2_000_000n }), deep)
  assert.equal(d.action, 'sell')
  assert.equal(d.sizeRaw, 2_000_000n)
})

test('priceImpactPct is a FRACTION: 0.01 is 1 percent. Jupiter field is logged, never enforced', async () => {
  // the field alone: Jupiter says 1 (= 100 percent) but the realised loss is 0 -> it sells, the field is logged
  const ignored = await decide(rules, inp(), fixedLoss(0, 1))
  assert.equal(ignored.action, 'sell')
  assert.equal(ignored.quote?.impact, 1, 'logged as reported')
  // the realised loss alone: Jupiter says 0 but the loss is 2% -> over the 1% limit
  const over = await decide(rules, inp(), fixedLoss(0.02, 0))
  assert.equal(over.action, 'skip')
  assert.equal(over.reason, 'impact_over_limit')
  // 0.01 (1%) is at the limit and passes, 0.0101 does not
  assert.equal((await decide(rules, inp(), fixedLoss(0.0099999, 0))).action, 'sell')
  assert.equal((await decide(rules, inp(), fixedLoss(0.0101, 0))).action, 'skip')
})

test('realisedLoss = 1 - out / (tokens x reference price), as a fraction', () => {
  assert.equal(realisedLoss(99, 100, 1), 0.010000000000000009) // 1 - 0.99
  assert.ok(Math.abs(realisedLoss(99, 100, 1) - 0.01) < 1e-12, 'a 1 percent loss is 0.01, not 1')
  assert.equal(realisedLoss(100, 100, 1), 0)
  assert.ok(realisedLoss(101, 100, 1) < 0, 'a quote that beats the reference is a negative loss')
  assert.ok(Math.abs(realisedLoss(50, 100, 1) - 0.5) < 1e-12)
})

test('the reference is a tiny quote taken in the same tick, and the loss is measured against it', async () => {
  // flat 2.3 percent haircut on EVERYTHING including the $1 quote (the QBTC shape): zero realised loss, so it sells
  const flat: QuoteFn = async (raw) => ({ inRaw: raw, outUsd: (Number(raw) / 1e6) * 0.01 * 0.977, impact: 0.023 })
  const d = await decide(rules, inp(), flat)
  assert.equal(d.action, 'sell', 'a haircut that the tiny quote also pays is not realised loss')
  assert.ok(d.realisedLoss !== null && Math.abs(d.realisedLoss) < 1e-9)
  assert.ok(d.refPriceUsd !== null && Math.abs(d.refPriceUsd - 0.00977) < 1e-9)
  // reference quote fails -> refuse, naming the call
  let n = 0
  const failsFirst: QuoteFn = async (raw) => {
    if (n++ === 0) throw new Error('boom')
    return deep(raw)
  }
  assert.equal((await decide(rules, inp(), failsFirst)).reason, 'data_unavailable:jupiter_quote:boom')
})

test('over the loss limit the slice shrinks to the largest size under it', async () => {
  const thin = book(1000) // loss ~ usd/2000: $50 -> 2.5%, true limit about $20
  const d = await decide(rules, inp(), thin)
  assert.equal(d.action, 'sell')
  assert.ok(d.realisedLoss !== null && d.realisedLoss <= 0.01, String(d.realisedLoss))
  assert.ok(d.sizeUsd < 50 && d.sizeUsd > 10, String(d.sizeUsd)) // true limit is $20
  assert.ok(d.sizeUsd <= (d.budgetUsd ?? 0))
  assert.ok(d.notes.some((n) => n.includes('shrinking')))
})

test('refusals each name their reason', async () => {
  const r = async (name: string, i: Partial<TickInputs>, q: QuoteFn = deep, rl: PlanRules = rules) => {
    const d = await decide(rl, inp(i), q)
    assert.equal(d.reason, name, `${name}: got ${d.reason}`)
    assert.notEqual(d.action, 'sell')
    assert.equal(d.sizeRaw, 0n)
  }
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
  await r('no_buy_volume', { flow: flow({ buyUsd: 0 }) })
  await r('slice_below_minimum', { flow: flow({ buyUsd: 5 }) }) // 10% of $5 = $0.50 < $1
  await r('data_unavailable:jupiter_quote:boom', {}, async () => { throw new Error('boom') })
  await r('bad_reference_quote', {}, async (raw) => ({ inRaw: raw, outUsd: 0, impact: 0.001 }))
  await r('bad_quote', {}, async (raw) => (raw === REF_RAW ? deep(raw) : { inRaw: raw, outUsd: 50, impact: NaN }))
  await r('quote_far_from_price', {}, async (raw) => (raw === REF_RAW ? deep(raw) : { inRaw: raw, outUsd: 1, impact: 0.001 }), { ...rules, maxImpact: 0.999 })
  await r('quote_below_floor', {}, async (raw) => ({ inRaw: raw, outUsd: (Number(raw) / 1e6) * 0.0098, impact: 0.005 }), { ...rules, floorUsd: 0.0099 }) // spot 0.01 passes the floor, the quote does not
  await r('impact_over_limit', {}, fixedLoss(0.5, 0)) // everything above the reference loses 50 percent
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

test('a truncated window uses only the buys observed, never extrapolated to the window', async () => {
  const NOW = T0
  // 300 buys of $10 spaced 1 s apart: newest 5 min covered by 300 rows, the 5-minute window is exactly filled and then cut
  const rows = Array.from({ length: 300 }, (_, i) => ({
    attributes: { block_timestamp: new Date(NOW - (1 + i) * 1000).toISOString(), kind: 'buy', volume_in_usd: '10', is_anomalous: false },
  }))
  const f = analyzeFlow(rows, NOW, NOW - TICK) // window = 5 min, rows cover 5 min exactly: not truncated
  assert.equal(f.truncated, false)
  assert.equal(f.buyUsd, 2990, 'the row stamped exactly at the previous tick belongs to that tick')
  // now the busy case: the same 300 rows cover only 100 s of a 5-minute window
  const busy = Array.from({ length: 300 }, (_, i) => ({
    attributes: { block_timestamp: new Date(NOW - (1 + i * 0.3333) * 1000).toISOString(), kind: 'buy', volume_in_usd: '10', is_anomalous: false },
  }))
  const g = analyzeFlow(busy, NOW, NOW - TICK)
  assert.equal(g.truncated, true)
  assert.ok(g.coveredMin < 2, String(g.coveredMin))
  assert.equal(g.buyUsd, 3000, 'observed buys are summed as they are')
  const d = await decide(rules, inp({ flow: g }), deep)
  assert.equal(d.action, 'sell')
  assert.ok(d.notes.some((n) => n.startsWith('window truncated')))
  // allowed is 10% of the $3000 observed = $300. NOT 10% of $3000 x (5 / 1.7), which is what rule 1 did
  assert.ok(Math.abs(d.sizeUsd - 300) < 0.01, String(d.sizeUsd))
  assert.equal(d.budgetUsd, 300)
})

test('hostile: zero-liquidity pool refuses, huge amounts and u64 max do not throw or overshoot', async () => {
  const zeroLiq = book(0)
  const z = await decide(rules, inp(), zeroLiq)
  assert.notEqual(z.action, 'sell')
  const huge = await decide({ ...rules, decimals: 9 }, inp({ remainingRaw: U64_MAX }), async (raw) => {
    const usd = (Number(raw) / 1e9) * 0.01
    return { inRaw: raw, outUsd: usd, impact: 0 }
  })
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
