import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeFlow, MAX_TRADES } from './flow.js'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const SINCE60 = NOW - 3_600_000
const row = (minAgo: number, kind: string, usd: unknown, extra: Record<string, unknown> = {}) => ({
  attributes: { block_timestamp: new Date(NOW - minAgo * 60_000).toISOString(), kind, volume_in_usd: usd, is_anomalous: false, ...extra },
})

test('buy volume is the sum of kind=buy volume_in_usd inside the window', () => {
  const f = analyzeFlow([row(5, 'buy', '100.5'), row(10, 'buy', '50'), row(20, 'sell', '999'), row(90, 'buy', '7777')], NOW, SINCE60)
  assert.equal(f.buyUsd, 150.5)
  assert.equal(f.sellUsd, 999)
  assert.equal(f.truncated, false)
  assert.equal(f.coveredMin, 60)
})

test('300 trades with the oldest newer than the window start = truncated, only covered minutes count', () => {
  const rows = Array.from({ length: MAX_TRADES }, (_, i) => row(0.1 + i * 0.1, 'buy', '1')) // spans 30 min
  const f = analyzeFlow(rows, NOW, SINCE60)
  assert.equal(f.truncated, true)
  assert.ok(f.coveredMin > 29 && f.coveredMin < 31, String(f.coveredMin))
  assert.equal(f.buyUsd, 300)
})

test('300 trades whose oldest is older than the window start is NOT truncated', () => {
  const rows = Array.from({ length: MAX_TRADES }, (_, i) => row(i * 0.5, 'buy', '1')) // spans 150 min
  const f = analyzeFlow(rows, NOW, SINCE60)
  assert.equal(f.truncated, false)
  assert.equal(f.coveredMin, 60)
  assert.equal(f.buyUsd, 120) // 0..59.5 min; the row exactly at the window start belongs to the previous window
})

test('299 trades inside the window are not truncated', () => {
  const rows = Array.from({ length: MAX_TRADES - 1 }, (_, i) => row(0.1 + i * 0.1, 'buy', '1'))
  assert.equal(analyzeFlow(rows, NOW, SINCE60).truncated, false)
})

test('hostile rows are rejected, not counted', () => {
  const f = analyzeFlow(
    [
      row(1, 'buy', 'NaN'),
      row(1, 'buy', ''),
      row(1, 'buy', '0x10'),
      row(1, 'buy', '-5'),
      row(1, 'buy', '1e308'),
      row(1, 'buy', null),
      row(1, 'swap', '10'),
      row(-30, 'buy', '10'), // 30 min in the future
      row(1, 'buy', '10', { is_anomalous: true }),
      row(1, 'buy', '10', { block_timestamp: 'not a date' }),
      row(2, 'buy', '25'),
    ],
    NOW,
    SINCE60,
  )
  assert.equal(f.buyUsd, 25)
  assert.equal(f.rejectedRows, 10)
  assert.equal(analyzeFlow('garbage', NOW, SINCE60).rawRows, 0)
  assert.equal(analyzeFlow(null, NOW, SINCE60).buyUsd, 0)
})

test('newest trade age is reported', () => {
  assert.equal(Math.round(analyzeFlow([row(11, 'buy', '1')], NOW, SINCE60).newestAgeMin ?? -1), 11)
})

test('the window is (since, now]: a trade at the previous tick is not counted again, one after now waits for the next tick', () => {
  const since = NOW - 300_000
  const f = analyzeFlow([row(5, 'buy', '100'), row(4.99, 'buy', '10'), row(0.5, 'buy', '1'), row(-0.5, 'buy', '1000')], NOW, since)
  assert.equal(f.buyUsd, 11)
  assert.equal(f.windowMin, 5)
  const next = analyzeFlow([row(-0.5, 'buy', '1000')], NOW + 300_000, NOW)
  assert.equal(next.buyUsd, 1000, 'counted once, in the later window')
})

test('truncated: 300 rows newer than the window start; covered minutes are reported, buys are NOT scaled', () => {
  const since = NOW - 300_000
  const rows = Array.from({ length: MAX_TRADES }, (_, i) => row(0.01 + i * 0.005, 'buy', '2')) // spans 1.5 min of a 5 min window
  const f = analyzeFlow(rows, NOW, since)
  assert.equal(f.truncated, true)
  assert.ok(f.coveredMin < 2)
  assert.equal(f.buyUsd, 600)
})
