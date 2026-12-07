import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from './store.js'
import { createPlan, PlanError } from './plan.js'
import { runTick, report } from './tick.js'
import { runDue } from './runner.js'
import { checkMint, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './mint.js'
import type { PoolInfo } from './cg.js'
import type { Quote } from './sizing.js'

const MINT = 'So11111111111111111111111111111111111111112'
const POOL = 'AfrddTGYwCVEQB1gxCAhR8i48o6qtxYqksdVkeLudEhg'
let NOW = Date.parse('2026-12-07T12:00:00Z')
const tradeRows = (buyUsd: number, n = 40) =>
  Array.from({ length: n }, (_, i) => ({
    attributes: { block_timestamp: new Date(NOW - (i + 1) * 60_000).toISOString(), kind: i % 2 ? 'sell' : 'buy', volume_in_usd: String(i % 2 ? buyUsd / n : buyUsd / n), is_anomalous: false },
  }))

function fakeCg(over: { price?: number; rows?: () => unknown[]; poolFail?: boolean; tradesFail?: boolean; base?: string } = {}) {
  return {
    async tokenData(mint: string) {
      if (over.poolFail) throw new Error('coingecko 500 token')
      if (over.base && over.base !== mint) throw new Error('token response is for a different address')
      return { symbol: 'T', name: 'Test', decimals: 6, priceUsd: over.price ?? 0.01, liquidityUsd: 100_000 }
    },
    async tokenTrades() {
      if (over.tradesFail) throw new Error('coingecko 429 trades')
      return over.rows ? over.rows() : tradeRows(12_000)
    },
    async deepestPool(): Promise<PoolInfo> {
      return { address: POOL, name: 'T / SOL', priceUsd: over.price ?? 0.01, liquidityUsd: 100_000, baseMint: MINT, dex: 'raydium' }
    },
  }
}
const quote = async (_m: string, raw: bigint): Promise<Quote> => {
  const usd = (Number(raw) / 1e6) * 0.01
  const impact = usd / 200_000
  return { inRaw: raw, outUsd: usd * (1 - impact), impact }
}
const okMint = async () => checkMint({ owner: TOKEN_PROGRAM, data: { parsed: { type: 'mint', info: { decimals: 6, freezeAuthority: null, mintAuthority: null } } } })

async function mk(store: Store, over: Partial<Parameters<typeof createPlan>[1]> = {}) {
  return createPlan({ cg: fakeCg(), store, now: () => NOW, mintCheck: okMint, quote }, { mint: MINT, amountUsd: 5000, hours: 24, ...over })
}

test('a plan stores the one-shot reference quote and starts active in shadow mode', async () => {
  const s = new Store(':memory:')
  const p = await mk(s)
  assert.equal(p.mode, 'shadow')
  assert.equal(p.status, 'active')
  assert.equal(p.amount_raw, '500000000000') // $5000 / $0.01 = 500,000 tokens
  const one = JSON.parse(p.oneshot_json)
  assert.equal(Math.round(one.spotUsd), 5000)
  assert.ok(one.outUsd > 0 && one.outUsd <= 5000)
})

test('plan validation refuses bad numbers', async () => {
  const s = new Store(':memory:')
  const bad = async (over: Record<string, unknown>, code: string) => {
    await assert.rejects(() => mk(s, over as never), (e: unknown) => e instanceof PlanError && e.code === code, code)
  }
  await bad({ mint: 'not a mint' }, 'bad_mint')
  await bad({ hours: 0 }, 'bad_deadline')
  await bad({ hours: 'NaN' }, 'bad_deadline')
  await bad({ participation: 0 }, 'bad_participation')
  await bad({ participation: 1.5 }, 'bad_participation')
  await bad({ maxImpact: 1 }, 'bad_impact') // 1 would be 100 percent
  await bad({ maxImpact: 'abc' }, 'bad_impact')
  await bad({ amountUsd: -5 }, 'bad_amount')
  await bad({ amountUsd: 'NaN' }, 'bad_amount')
  await bad({ amountUsd: undefined, amountRaw: '18446744073709551616' }, 'bad_amount') // u64 max + 1
  await bad({ floorUsd: 0 }, 'bad_floor')
  assert.equal(s.plans().length, 0)
})

test('mint check: SPL ok, Token-2022 with metadata ok, other extensions refused by name', () => {
  const mint = (owner: string, extensions?: string[]) => ({ owner, data: { parsed: { type: 'mint', info: { decimals: 6, extensions: extensions?.map((e) => ({ extension: e })) } } } })
  assert.equal(checkMint(mint(TOKEN_PROGRAM)).ok, true)
  assert.equal(checkMint(mint(TOKEN_2022_PROGRAM, ['metadataPointer', 'tokenMetadata'])).ok, true)
  for (const e of ['transferHook', 'transferFeeConfig', 'permanentDelegate', 'nonTransferable', 'pausableConfig', 'confidentialTransferMint', 'interestBearingConfig', 'scaledUiAmountConfig', 'defaultAccountState', 'mintCloseAuthority']) {
    const c = checkMint(mint(TOKEN_2022_PROGRAM, ['metadataPointer', e]))
    assert.equal(c.ok, false, e)
    assert.equal(c.reason, `unsupported_mint_extension:${e}`)
  }
  assert.equal(checkMint(null).reason, 'mint_not_found')
  assert.equal(checkMint({ owner: '11111111111111111111111111111111', data: {} }).reason, 'not_a_token_mint')
  assert.equal(checkMint({ owner: TOKEN_PROGRAM, data: { parsed: { type: 'mint', info: { decimals: 99 } } } }).reason, 'bad_decimals')
})

test('a tick sells within limits, writes a row with inputs, and shrinks remaining', async () => {
  const s = new Store(':memory:')
  const p = await mk(s)
  const d = await runTick({ cg: fakeCg(), store: s, now: () => NOW, quote }, p.id)
  assert.equal(d?.action, 'sell')
  const t = s.ticks(p.id)[0]!
  assert.equal(t.action, 'sell')
  assert.ok(t.size_usd > 0)
  const inp = JSON.parse(t.inputs_json)
  assert.ok(inp.flow.buyUsd > 0 && inp.priceUsd === 0.01)
  assert.equal(BigInt(s.plan(p.id)!.remaining_raw) + BigInt(t.size_raw), BigInt(p.amount_raw))
})

test('a failed CoinGecko call refuses and names the call; no stale reuse', async () => {
  const s = new Store(':memory:')
  const p = await mk(s)
  const d = await runTick({ cg: fakeCg({ tradesFail: true }), store: s, now: () => NOW, quote }, p.id)
  assert.equal(d?.reason, 'data_unavailable:coingecko_trades')
  const d2 = await runTick({ cg: fakeCg({ poolFail: true }), store: s, now: () => NOW + 1, quote }, p.id)
  assert.equal(d2?.reason, 'data_unavailable:coingecko_price')
  assert.equal(s.plan(p.id)!.remaining_raw, p.amount_raw)
  const inp = JSON.parse(s.ticks(p.id)[0]!.inputs_json)
  assert.match(inp.failed.coingecko_price, /500/)
})

test('a token response for a different address is refused', async () => {
  const s = new Store(':memory:')
  const p = await mk(s)
  const d = await runTick({ cg: fakeCg({ base: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }), store: s, now: () => NOW, quote }, p.id)
  assert.equal(d?.reason, 'data_unavailable:coingecko_price')
})

test('hourly participation holds across ticks, and a run through the deadline stops and reports unsold', async () => {
  const s = new Store(':memory:')
  const p = await mk(s, { hours: 2 })
  let sold = 0
  for (let i = 0; i < 12; i++) {
    const d = await runTick({ cg: fakeCg(), store: s, now: () => NOW, quote }, p.id)
    sold += d?.sizeUsd ?? 0
    NOW += 300_000
  }
  // 12 ticks in the same simulated hour cannot exceed 10% of the hour's buy volume ($6000 buys -> $600)
  const hourBuys = tradeRows(12_000).filter((r) => r.attributes.kind === 'buy').reduce((a, r) => a + Number(r.attributes.volume_in_usd), 0)
  assert.ok(sold <= 0.1 * hourBuys + 0.01, `${sold} <= ${0.1 * hourBuys}`)
  NOW = p.deadline_ms + 1000
  const stop = await runTick({ cg: fakeCg(), store: s, now: () => NOW, quote }, p.id)
  assert.equal(stop?.action, 'stop')
  assert.equal(stop?.reason, 'deadline_reached')
  assert.equal(s.plan(p.id)!.status, 'finished')
  const rep = report(s, p.id, NOW, 0.01)
  assert.ok(rep.unsoldTokens > 0, 'unsold is reported, never dumped')
  assert.ok(rep.sells > 0)
  const n = s.ticks(p.id).length
  assert.equal(await runTick({ cg: fakeCg(), store: s, now: () => NOW + 1, quote }, p.id), null, 'finished plans do not tick')
  assert.equal(s.ticks(p.id).length, n)
})

test('runDue respects the tick interval', async () => {
  const s = new Store(':memory:')
  await mk(s)
  const deps = { cg: fakeCg(), store: s, now: () => NOW, quote }
  const log = () => {}
  assert.equal(await runDue(deps, log), 1)
  assert.equal(await runDue(deps, log), 0)
  NOW += 300_000
  assert.equal(await runDue(deps, log), 1)
})

test('live mode refuses until it is wired', async () => {
  const s = new Store(':memory:')
  const p = await mk(s, { mode: 'live' })
  const d = await runTick({ cg: fakeCg(), store: s, now: () => NOW, quote }, p.id)
  assert.equal(d?.reason, 'live_not_enabled')
})
