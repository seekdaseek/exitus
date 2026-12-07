import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from './store.js'
import { runSchedule } from './runner.js'
import { checkMint, TOKEN_PROGRAM } from './mint.js'
import { WAVE_SPECS } from './waves.js'

let NOW = Date.parse('2026-12-10T17:00:00Z')
const cg = {
  async tokenData() {
    return { symbol: 'T', name: 'Test', decimals: 6, priceUsd: 0.01, liquidityUsd: 1e5 }
  },
  async deepestPool() {
    return { address: 'P', name: 'T / SOL', priceUsd: 0.01, liquidityUsd: 1e5, baseMint: 'x', dex: null }
  },
}
const mintCheck = async () => checkMint({ owner: TOKEN_PROGRAM, data: { parsed: { type: 'mint', info: { decimals: 6 } } } })
const quote = async (_m: string, raw: bigint) => ({ inRaw: raw, outUsd: (Number(raw) / 1e6) * 0.0099, impact: 0.01 })

test('a scheduled wave starts once, at its time, stores its wave number, and finished waves stay on the record', async () => {
  const s = new Store(':memory:')
  s.addSchedule(2, Date.parse('2026-12-10T18:00:00Z'), 72)
  s.addSchedule(3, Date.parse('2026-12-13T18:00:00Z'), 216)
  const run = () => runSchedule(cg, s, () => NOW, () => {}, mintCheck, quote)
  assert.equal(await run(), 0, 'not yet 18:00')
  NOW = Date.parse('2026-12-10T18:00:01Z')
  assert.equal(await run(), WAVE_SPECS.length)
  assert.equal(await run(), 0, 'never twice')
  const plans = s.plans()
  assert.equal(plans.length, 4)
  assert.ok(plans.every((p) => p.wave === 2 && p.deadline_ms - p.start_ms === 72 * 3_600_000))
  assert.equal(plans.filter((p) => p.max_impact === 0.03).length, 1)
  NOW = Date.parse('2026-12-13T18:00:01Z')
  assert.equal(await run(), 4)
  assert.equal(s.plans().filter((p) => p.wave === 3 && p.deadline_ms - p.start_ms === 216 * 3_600_000).length, 4)
})

test('a failing wave records its error and is not retried into duplicates', async () => {
  const s = new Store(':memory:')
  s.addSchedule(2, NOW, 72)
  const bad = { ...cg, async tokenData(): Promise<never> { throw new Error('coingecko 500') } }
  assert.equal(await runSchedule(bad as never, s, () => NOW, () => {}, mintCheck, quote), 0)
  assert.match(s.schedules()[0]!.error ?? '', /coingecko 500/)
  assert.equal(await runSchedule(cg, s, () => NOW, () => {}, mintCheck, quote), 0)
  assert.equal(s.plans().length, 0)
})
