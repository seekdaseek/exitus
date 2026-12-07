import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rankCandidates, pickToken, looksLikeMint, ResolveError, AMBIGUOUS_WITHIN } from './resolve.js'

import { REAL, FAKE, OTHER, THIRD, search } from './fixtures.js'
const SOL = 'So11111111111111111111111111111111111111112'
const names = { [REAL]: ['STONK', 'STONK'], [FAKE]: ['STONK', 'STONK'], [OTHER]: ['Stonk Two', 'STONK'], [THIRD]: ['Other Thing', 'OTH'] } as Record<string, [string, string]>

test('an impostor with absurd reserves and almost no volume is ignored, the real token wins', () => {
  // the shape measured on CoinGecko on 7 Dec 2026: a fake STONK pool at $161.9M reserves on $171k volume
  const s = search([{ base: FAKE, liq: 161_902_961, vol: 171_350 }, { base: REAL, liq: 804_767, vol: 716_247 }, { base: REAL, liq: 446_795, vol: 1_162_965 }], names)
  const r = rankCandidates(s, 'STONK')
  assert.equal(r.ignoredPools, 1)
  assert.deepEqual(r.candidates.map((c) => c.mint), [REAL])
  assert.equal(pickToken('STONK', r).mint, REAL)
  assert.equal(Math.round(r.candidates[0]!.liquidityUsd), 1_251_562, 'pools of one token are summed')
})

test('a ticker with only impostor pools is not found, and says pools were ignored', () => {
  const r = rankCandidates(search([{ base: FAKE, liq: 161_902_961, vol: 171_350 }, { base: REAL, liq: 5_000_000, vol: 0 }], names), 'STONK')
  assert.throws(() => pickToken('STONK', r), (e: unknown) => e instanceof ResolveError && e.code === 'token_not_found' && /2 pool/.test(e.message) && /mint address/.test(e.message))
})

test('two real tokens within 3x of each other are ambiguous and the top 3 are listed with name, mint and liquidity', () => {
  const s = search([{ base: REAL, liq: 900_000, vol: 800_000 }, { base: OTHER, liq: 400_000, vol: 500_000 }, { base: FAKE, liq: 100_000, vol: 90_000 }, { base: THIRD, liq: 50_000_000, vol: 9_000_000 }], names)
  assert.throws(
    () => pickToken('STONK', rankCandidates(s, 'STONK')),
    (e: unknown) => {
      assert.ok(e instanceof ResolveError)
      assert.equal(e.code, 'ambiguous')
      const c = (e.details.candidates as Array<{ name: string; mint: string; liquidity_usd: number }>)
      assert.deepEqual(c.map((x) => x.mint), [REAL, OTHER, FAKE], 'the unrelated OTH token is not a match')
      assert.deepEqual(c.map((x) => x.liquidity_usd), [900_000, 400_000, 100_000])
      assert.ok(c.every((x) => x.name))
      assert.match(e.message, new RegExp(REAL))
      return true
    },
  )
})

test('the 3x boundary: just under refuses, just over picks the deepest', () => {
  const at = (ratio: number) => rankCandidates(search([{ base: REAL, liq: 300_000 * ratio, vol: 400_000 * ratio }, { base: OTHER, liq: 300_000, vol: 400_000 }], names), 'STONK')
  assert.equal(AMBIGUOUS_WITHIN, 3)
  assert.throws(() => pickToken('STONK', at(2.99)), (e: unknown) => e instanceof ResolveError && e.code === 'ambiguous')
  assert.equal(pickToken('STONK', at(3.01)).mint, REAL)
  assert.equal(pickToken('STONK', at(10)).mint, REAL)
})

test('match is exact on ticker or name, case-insensitive, and a leading $ is ignored; substrings do not match', () => {
  const s = search([{ base: REAL, liq: 900_000, vol: 800_000 }, { base: THIRD, liq: 100_000, vol: 120_000 }], { ...names, [THIRD]: ['STONKS Inc', 'STONKS'] })
  for (const q of ['stonk', '$STONK', ' Stonk ']) assert.equal(pickToken(q, rankCandidates(s, q)).mint, REAL, q)
  assert.equal(rankCandidates(s, 'STON').candidates.length, 0)
  assert.equal(pickToken('stonks inc', rankCandidates(s, 'stonks inc')).mint, THIRD, 'by name')
})

test('malformed rows never crash or win: missing numbers, strings, NaN, unknown token ids', () => {
  const s = search([{ base: REAL, liq: 900_000, vol: 800_000 }], names) as any
  s.data.push({ attributes: { reserve_in_usd: 'NaN', volume_usd: { h24: 'x' } }, relationships: { base_token: { data: { id: `solana_${FAKE}` } } } })
  s.data.push({ attributes: {}, relationships: {} })
  s.data.push({ attributes: { reserve_in_usd: '5', volume_usd: { h24: '5' } }, relationships: { base_token: { data: { id: 'solana_unknown' } } } })
  assert.equal(pickToken('STONK', rankCandidates(s, 'STONK')).mint, REAL)
  assert.deepEqual(rankCandidates({}, 'x').candidates, [])
  assert.deepEqual(rankCandidates(null as any, 'x').candidates, [])
})

test('looksLikeMint tells mints from tickers and names', () => {
  for (const m of [REAL, FAKE, SOL]) assert.equal(looksLikeMint(m), true)
  for (const t of ['STONK', 'Wrapped SOL', '$STONK', 'QBTC', '', '0OIl' + 'a'.repeat(30)]) assert.equal(looksLikeMint(t), false, t)
})
