import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { Store } from './store.js'
import { makeApi } from './api.js'
import { checkMint, TOKEN_PROGRAM } from './mint.js'
import { createPlan } from './plan.js'
import { CgError, type PoolInfo } from './cg.js'
import type { Quote } from './sizing.js'
import { search, REAL, FAKE, OTHER, THIRD } from './fixtures.js'

const MINT = 'So11111111111111111111111111111111111111112'
const NOW = Date.parse('2026-12-07T12:00:00Z')
const cg = {
  async tokenData() {
    return { symbol: 'TST', name: 'Test', decimals: 6, priceUsd: 0.01, liquidityUsd: 100_000 }
  },
  async deepestPool(): Promise<PoolInfo> {
    return { address: 'AfrddTGYwCVEQB1gxCAhR8i48o6qtxYqksdVkeLudEhg', name: 'T / SOL', priceUsd: 0.01, liquidityUsd: 100_000, baseMint: MINT, dex: 'raydium' }
  },
}
const quote = async (_m: string, raw: bigint): Promise<Quote> => {
  const usd = (Number(raw) / 1e6) * 0.01
  return { inRaw: raw, outUsd: usd * (1 - usd / 20000), impact: usd / 20000 } // a thin pool: $500 loses 2.5%
}
const mintCheck = async () => checkMint({ owner: TOKEN_PROGRAM, data: { parsed: { type: 'mint', info: { decimals: 6, freezeAuthority: null, mintAuthority: null } } } })

const servers: http.Server[] = []
after(() => {
  for (const s of servers) s.closeAllConnections()
  for (const s of servers) s.close()
})
async function boot(withCg = true, cgOver?: any) {
  const store = new Store(':memory:')
  const handler = makeApi({ store, cg: withCg ? (cgOver ?? cg) : null, now: () => NOW, health: () => ({ ok: true }), publicDir: new URL('../public/', import.meta.url), baseUrl: 'http://test', mintCheck, quote })
  const srv = http.createServer((q, r) => void handler(q, r))
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  servers.push(srv)
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  return { store, srv, base, close: () => new Promise<void>((ok) => srv.close(() => ok())) }
}
const post = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const good = { mint: MINT, amount_usd: 500, hours: 12 }

test('the page is served with a strict CSP and the shadow-mode statement', async () => {
  const t = await boot()
  const r = await fetch(t.base + '/')
  assert.equal(r.status, 200)
  assert.match(r.headers.get('content-security-policy') ?? '', /default-src 'none'/)
  const html = await r.text()
  for (const s of ['SHADOW MODE', 'Nothing is signed', 'do not change other buyers', 'Data provided by', 'coingecko.com']) assert.ok(html.includes(s), s)
  assert.equal((await fetch(t.base + '/app.js')).status, 200)
  assert.equal((await fetch(t.base + '/backtest/summary.json')).status, 200)
  assert.equal((await fetch(t.base + '/../src/index.ts')).status, 404)
  assert.equal((await fetch(t.base + '/backtest/../app.js')).status, 200, 'normalised by the URL parser to /app.js, still a whitelisted file')
  await t.close()
})

test('a visitor plan is shadow, wave 0, has a cancel token, and shows in the run view with both losses fields', async () => {
  const t = await boot()
  const r = await post(t.base + '/api/plans', good)
  assert.equal(r.status, 201)
  const o = (await r.json()) as any
  assert.equal(o.mode, 'shadow')
  assert.ok(o.cancel_token.length >= 20)
  assert.match(o.note, /nothing is signed/i)
  const p = t.store.plan(o.id)!
  assert.equal(p.wave, 0)
  assert.equal(p.mode, 'shadow')
  assert.notEqual(p.owner_hash, null)
  assert.ok(!JSON.stringify(await (await fetch(t.base + `/api/runs/${o.id}`)).json()).includes(o.cancel_token), 'the token is never echoed back')
  const v = (await (await fetch(t.base + `/api/runs/${o.id}`)).json()) as any
  assert.equal(v.plan.mode, 'shadow')
  assert.ok('lossVsRef' in v.losses && 'lossVsSpot' in v.losses)
  assert.equal(v.attribution.url, 'https://www.coingecko.com')
  await t.close()
})

test('bad plan inputs are refused with a code; live mode cannot be requested', async () => {
  const t = await boot()
  const bad = async (body: Record<string, unknown>, code: string, status = 400) => {
    const r = await post(t.base + '/api/plans', body)
    assert.equal(r.status, status, JSON.stringify(body))
    assert.equal(((await r.json()) as any).code, code)
  }
  await bad({ ...good, amount_usd: 10 }, 'bad_amount')
  await bad({ ...good, amount_usd: 1e9 }, 'bad_amount')
  await bad({ ...good, hours: 500 }, 'bad_deadline')
  await bad({ ...good, floor_pct: 0 }, 'bad_floor')
  await bad({ ...good, participation: 0.9 }, 'bad_participation')
  await bad({ ...good, max_loss: 1 }, 'bad_impact')
  await bad({ ...good, mint: 'nope' }, 'resolve_unavailable', 501) // not a mint, so it is a ticker; this fake has no search
  await bad({ amount_usd: 500 }, 'bad_mint')
  const live = await post(t.base + '/api/plans', { ...good, mode: 'live' })
  assert.equal(live.status, 201)
  assert.equal(t.store.plan(((await live.json()) as any).id)!.mode, 'shadow', 'a mode field is ignored: visitor plans are always shadow')
  const junk = await fetch(t.base + '/api/plans', { method: 'POST', body: '{not json' })
  assert.equal(junk.status, 400)
  const big = await fetch(t.base + '/api/plans', { method: 'POST', body: 'x'.repeat(20_000) })
  assert.equal(big.status, 413, 'an oversize body gets an answer, not a dropped connection')
  assert.equal(((await big.json()) as any).code, 'too_large')
  await bad({ ...good, mint: 'x'.repeat(65) }, 'bad_mint')
  await bad({ ...good, mint: 'ab\u0000cd' }, 'bad_mint')
  await bad({ ...good, mint: 'STONK\r\nX-Evil: 1' }, 'bad_mint')
  await t.close()
})

test('cancel needs the token; wave runs cannot be cancelled from outside', async () => {
  const t = await boot()
  const o = (await (await post(t.base + '/api/plans', good)).json()) as any
  const wrong = await post(t.base + `/api/runs/${o.id}/cancel`, { cancel_token: 'x'.repeat(24) })
  assert.equal(wrong.status, 403)
  assert.equal(t.store.plan(o.id)!.status, 'active')
  const ok = await post(t.base + `/api/runs/${o.id}/cancel`, { cancel_token: o.cancel_token })
  assert.equal(ok.status, 200)
  assert.equal(t.store.plan(o.id)!.status, 'cancelled')
  const wave = await createPlan({ cg, store: t.store, now: () => NOW, mintCheck, quote }, { mint: MINT, amountUsd: 1000, hours: 24, wave: 1, label: 'wave1 x' })
  const w = await post(t.base + `/api/runs/${wave.id}/cancel`, { cancel_token: 'anything' })
  assert.equal(w.status, 403)
  assert.equal(t.store.plan(wave.id)!.status, 'active')
  assert.equal((await post(t.base + '/api/runs/999/cancel', { cancel_token: 'x' })).status, 404)
  await t.close()
})

test('abuse limits: 2 running plans per visitor, 8 on the page', async () => {
  const t = await boot()
  const as = (ip: string) => ({ 'cf-connecting-ip': ip })
  assert.equal((await post(t.base + '/api/plans', good, as('1.1.1.1'))).status, 201)
  assert.equal((await post(t.base + '/api/plans', good, as('1.1.1.1'))).status, 201)
  const third = await post(t.base + '/api/plans', good, as('1.1.1.1'))
  assert.equal(third.status, 429)
  assert.equal(((await third.json()) as any).code, 'too_many_active')
  for (let i = 0; i < 3; i++) for (const n of [1, 2]) assert.equal((await post(t.base + '/api/plans', good, as(`2.2.${i}.${n}`))).status, 201)
  // 2 + 6 = 8 now
  const full = await post(t.base + '/api/plans', good, as('9.9.9.9'))
  assert.equal(full.status, 429)
  assert.equal(((await full.json()) as any).code, 'capacity')
  await t.close()
})

test('track record excludes rule-1 plans and lists them as invalid with their invalid tick count', async () => {
  const t = await boot()
  const old = await createPlan({ cg, store: t.store, now: () => NOW, mintCheck, quote }, { mint: MINT, amountUsd: 1000, hours: 24, wave: 1, label: 'wave1 old' })
  t.store.db.prepare('UPDATE plans SET rule = 1 WHERE id = ?').run(old.id)
  t.store.insertTick({ plan_id: old.id, ts: NOW, action: 'sell', reason: 'sell_within_limits', size_raw: '1000000', size_usd: 99, quote_out_usd: 98, quote_impact: 0.01, price_usd: 0.01, inputs_json: '{"flow":null}' })
  t.store.invalidateOldRules(2, 'rule 1 retired', NOW, () => ({}))
  await createPlan({ cg, store: t.store, now: () => NOW, mintCheck, quote }, { mint: MINT, amountUsd: 1000, hours: 24, wave: 1, label: 'wave1 new' })
  const tr = (await (await fetch(t.base + '/api/track')).json()) as any
  assert.equal(tr.waves.length, 1)
  assert.equal(tr.waves[0].runs.length, 1)
  assert.equal(tr.waves[0].runs[0].plan.label, 'wave1 new')
  assert.equal(tr.invalid.length, 1)
  assert.equal(tr.invalid[0].invalidTicks, 1)
  const oldRun = (await (await fetch(t.base + `/api/runs/${old.id}`)).json()) as any
  assert.equal(oldRun.losses.sells, 0, 'invalid ticks are not in the numbers')
  await t.close()
})

test('MCP over HTTP: initialize, tools/list, plan_exit, run_status, cancel_exit, notifications and errors', async () => {
  const t = await boot()
  const rpc = async (body: unknown) => {
    const r = await post(t.base + '/mcp', body)
    return { status: r.status, json: r.status === 202 ? null : ((await r.json()) as any) }
  }
  const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } })
  assert.equal(init.json.result.protocolVersion, '2025-06-18')
  assert.equal(init.json.result.serverInfo.name, 'exitus')
  assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202)
  const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  assert.deepEqual(list.json.result.tools.map((x: any) => x.name), ['plan_exit', 'run_status', 'cancel_exit'])
  const plan = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'plan_exit', arguments: { mint: MINT, amount_usd: 400, hours: 6 } } })
  assert.equal(plan.json.result.isError, false)
  const made = JSON.parse(plan.json.result.content[0].text)
  assert.equal(made.mode, 'shadow')
  const st = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'run_status', arguments: { id: made.id } } })
  assert.equal(JSON.parse(st.json.result.content[0].text).plan.status, 'active')
  const badCancel = await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'cancel_exit', arguments: { id: made.id, cancel_token: 'wrong' } } })
  assert.equal(badCancel.json.result.isError, true)
  const cancel = await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'cancel_exit', arguments: { id: made.id, cancel_token: made.cancel_token } } })
  assert.equal(JSON.parse(cancel.json.result.content[0].text).status, 'cancelled')
  const refused = await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'plan_exit', arguments: { mint: MINT, amount_usd: 5 } } })
  assert.equal(refused.json.result.isError, true)
  assert.match(refused.json.result.content[0].text, /bad_amount/)
  for (const r of [plan, st, cancel, refused]) assert.deepEqual(JSON.parse(r.json.result.content[0].text).attribution, { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' }, 'every MCP payload carries the attribution')
  assert.equal((await rpc({ jsonrpc: '2.0', id: 8, method: 'nope' })).json.error.code, -32601)
  assert.equal((await rpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'nope', arguments: {} } })).json.error.code, -32602)
  assert.equal((await rpc('garbage')).json.error.code, -32600)
  assert.equal((await fetch(t.base + '/mcp')).status, 405)
  await t.close()
})

test('MCP over stdio bridges to the REST API', async () => {
  const t = await boot()
  const child = spawn(process.execPath, [new URL('./mcp-stdio.js', import.meta.url).pathname], { env: { ...process.env, EXITUS_API: t.base }, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines: any[] = []
  let buf = ''
  child.stdout.on('data', (c: Buffer) => {
    buf += c.toString()
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      lines.push(JSON.parse(buf.slice(0, i)))
      buf = buf.slice(i + 1)
    }
  })
  const send = (o: unknown) => child.stdin.write(JSON.stringify(o) + '\n')
  const waitFor = async (id: number) => {
    for (let i = 0; i < 100; i++) {
      const m = lines.find((l) => l.id === id)
      if (m) return m
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error('no reply to ' + id)
  }
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
  assert.equal((await waitFor(1)).result.protocolVersion, '2025-03-26')
  send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  assert.equal((await waitFor(2)).result.tools.length, 3)
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'plan_exit', arguments: good } })
  const made = JSON.parse((await waitFor(3)).result.content[0].text)
  assert.equal(made.mode, 'shadow')
  send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'run_status', arguments: { id: made.id } } })
  assert.equal(JSON.parse((await waitFor(4)).result.content[0].text).plan.id, made.id)
  send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'cancel_exit', arguments: { id: made.id, cancel_token: made.cancel_token } } })
  assert.equal(JSON.parse((await waitFor(5)).result.content[0].text).status, 'cancelled')
  assert.equal(lines.filter((l) => l.id === undefined || l.id === null).length, 0, 'the notification got no reply, stdout carries only replies')
  child.kill()
  await t.close()
})

test('F1 over HTTP and MCP: a small position gets oneshot_is_fine (409) with both numbers; override_oneshot starts it and is logged on the run', async () => {
  const t = await boot()
  const small = { mint: MINT, amount_usd: 50 } // loses 0.25% in the test pool, under the 1% limit
  const r = await post(t.base + '/api/plans', small)
  assert.equal(r.status, 409)
  const j = (await r.json()) as any
  assert.equal(j.code, 'oneshot_is_fine')
  assert.match(j.error, /Sell now\./)
  assert.ok(j.details.oneShotLossVsRef <= 0.01 && j.details.oneShotLossVsSpot <= 0.01)
  assert.equal(t.store.plans().length, 0)
  const o = await post(t.base + '/api/plans', { ...small, override_oneshot: true })
  assert.equal(o.status, 201)
  const made = (await o.json()) as any
  assert.equal(made.oneshot_override, 'visitor override')
  assert.match(made.trade_off, /does not protect you from the price falling/)
  assert.match(made.hours_note, /24 h/)
  const v = (await (await fetch(t.base + `/api/runs/${made.id}`)).json()) as any
  assert.equal(v.plan.oneshotOverride, 'visitor override')
  // MCP: the refusal is a normal tool result (isError false) with decision, reason, both loss numbers, the token and the attribution
  const rpc = async (a: Record<string, unknown>) => ((await (await post(t.base + '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_exit', arguments: a } })).json()) as any).result
  const refused = await rpc({ mint: MINT, amount_usd: 50 })
  assert.equal(refused.isError, false, 'a refusal is an answer, not a failure')
  const rj = JSON.parse(refused.content[0].text)
  assert.equal(rj.decision, 'refused')
  assert.equal(rj.reason, 'oneshot_is_fine')
  assert.match(rj.message, /Token Test \(TST\), mint \w+\. Sell now\..*% loss against the \$1 reference/s)
  assert.equal(typeof rj.one_shot_loss_vs_reference, 'number')
  assert.equal(typeof rj.one_shot_loss_vs_spot, 'number')
  assert.equal(typeof rj.per_slice_limit, 'number')
  assert.equal(rj.token.symbol, 'TST')
  assert.ok(rj.token.mint)
  assert.equal(rj.attribution.text, 'Data provided by CoinGecko')
  const started = await rpc({ mint: MINT, amount_usd: 50, override_oneshot: true })
  assert.equal(started.isError, false)
  assert.equal(JSON.parse(started.content[0].text).decision, 'planned')
  await t.close()
})

test('F4: the default deadline is 72 h from $5,000 up and 24 h below, and says so', async () => {
  const t = await boot()
  const big = (await (await post(t.base + '/api/plans', { mint: MINT, amount_usd: 10_000 }, { 'cf-connecting-ip': '5.5.5.5' })).json()) as any
  assert.equal(t.store.plan(big.id)!.deadline_ms - t.store.plan(big.id)!.start_ms, 72 * 3_600_000)
  assert.match(big.hours_note, /72 h/)
  const mid = (await (await post(t.base + '/api/plans', { mint: MINT, amount_usd: 1000 }, { 'cf-connecting-ip': '5.5.5.5' })).json()) as any
  assert.equal(t.store.plan(mid.id)!.deadline_ms - t.store.plan(mid.id)!.start_ms, 24 * 3_600_000)
  const explicit = (await (await post(t.base + '/api/plans', { mint: MINT, amount_usd: 10_000, hours: 6 }, { 'cf-connecting-ip': '6.6.6.6' })).json()) as any
  assert.equal(t.store.plan(explicit.id)!.deadline_ms - t.store.plan(explicit.id)!.start_ms, 6 * 3_600_000)
  assert.equal(explicit.hours_note, undefined)
  await t.close()
})

// ---- ticker or name instead of a mint

const tickerCg = (pools: Parameters<typeof search>[0], calls: string[] = []) => ({
  ...cg,
  async tokenData(m: string) {
    return { symbol: 'STONK', name: m === REAL ? 'STONK' : 'Stonk Two', decimals: 6, priceUsd: 0.01, liquidityUsd: 100_000 }
  },
  async searchPools(q: string) {
    calls.push(q)
    return search(pools, { [REAL]: ['STONK', 'STONK'], [FAKE]: ['STONK', 'STONK'], [OTHER]: ['Stonk Two', 'STONK'], [THIRD]: ['Other', 'OTH'] })
  },
})
const impostorPools = [{ base: FAKE, liq: 161_902_961, vol: 171_350 }, { base: REAL, liq: 804_767, vol: 716_247 }, { base: OTHER, liq: 40_000, vol: 70_000 }]

test('a ticker is resolved past an impostor, the reply names the token and mint, and the plan runs on that mint', async () => {
  const calls: string[] = []
  const t = await boot(true, tickerCg(impostorPools, calls))
  const r = await post(t.base + '/api/plans', { mint: 'stonk', amount_usd: 500, hours: 12 })
  assert.equal(r.status, 201)
  const o = (await r.json()) as any
  assert.deepEqual(calls, ['stonk'])
  assert.equal(o.token.mint, REAL)
  assert.equal(o.token.name, 'STONK')
  assert.equal(o.token.resolved_from, 'stonk')
  assert.ok(o.token.liquidity_usd > 0)
  assert.equal(t.store.plan(o.id)!.mint, REAL)
  await t.close()
})

test('two same-ticker tokens within 3x: HTTP 409 ambiguous with the top 3, and no plan is created', async () => {
  const t = await boot(true, tickerCg([{ base: REAL, liq: 900_000, vol: 800_000 }, { base: OTHER, liq: 500_000, vol: 400_000 }, { base: FAKE, liq: 60_000, vol: 50_000 }]))
  const r = await post(t.base + '/api/plans', { mint: 'STONK', amount_usd: 500 })
  assert.equal(r.status, 409)
  const o = (await r.json()) as any
  assert.equal(o.code, 'ambiguous')
  assert.deepEqual(o.details.candidates.map((c: any) => c.mint), [REAL, OTHER, FAKE])
  assert.deepEqual(Object.keys(o.details.candidates[0]).sort(), ['liquidity_usd', 'mint', 'name', 'symbol'])
  assert.equal(t.store.plans().length, 0)
  await t.close()
})

test('only an impostor matches: 404 token_not_found, never a plan', async () => {
  const t = await boot(true, tickerCg([{ base: FAKE, liq: 161_902_961, vol: 171_350 }]))
  const r = await post(t.base + '/api/plans', { mint: 'STONK', amount_usd: 500 })
  assert.equal(r.status, 404)
  assert.equal(((await r.json()) as any).code, 'token_not_found')
  assert.equal(t.store.plans().length, 0)
  await t.close()
})

test('a mint skips the search and the reply still names the token and mint; a refusal echoes them too', async () => {
  const calls: string[] = []
  const t = await boot(true, tickerCg(impostorPools, calls))
  const r = await post(t.base + '/api/plans', { mint: REAL, amount_usd: 500, hours: 12 })
  assert.equal(r.status, 201)
  const o = (await r.json()) as any
  assert.deepEqual(calls, [], 'no search for a mint')
  assert.equal(o.token.mint, REAL)
  assert.equal(o.token.resolved_from, null)
  const small = await post(t.base + '/api/plans', { mint: 'STONK', amount_usd: 60 })
  assert.equal(small.status, 409)
  const e = (await small.json()) as any
  assert.equal(e.code, 'oneshot_is_fine')
  assert.match(e.error, new RegExp(`STONK.*${REAL}`))
  assert.equal(e.details.token.mint, REAL)
  await t.close()
})

test('MCP plan_exit takes a ticker; an ambiguous one is a refusal result (not an error) with the candidates', async () => {
  const t = await boot(true, tickerCg([{ base: REAL, liq: 900_000, vol: 800_000 }, { base: OTHER, liq: 500_000, vol: 400_000 }]))
  const rpc = async (a: Record<string, unknown>) => (await (await post(t.base + '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_exit', arguments: a } })).json()) as any
  const bad = await rpc({ mint: 'STONK', amount_usd: 500 })
  assert.equal(bad.result.isError, false)
  assert.equal(JSON.parse(bad.result.content[0].text).reason, 'ambiguous')
  assert.ok(bad.result.content[0].text.includes(REAL) && bad.result.content[0].text.includes(OTHER))
  const t2 = await boot(true, tickerCg(impostorPools))
  const ok = (await (await post(t2.base + '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'plan_exit', arguments: { mint: 'STONK', amount_usd: 500 } } })).json()) as any
  assert.equal(ok.result.isError, false)
  assert.ok(ok.result.content[0].text.includes(REAL))
  await t.close()
  await t2.close()
})

test('ticker lookups are capped per visitor, and a search failure is named', async () => {
  const t = await boot(true, tickerCg(impostorPools))
  let last = 0
  for (let i = 0; i < 21; i++) last = (await post(t.base + '/api/plans', { mint: 'NOPE', amount_usd: 500 })).status
  assert.equal(last, 429)
  const f = await boot(true, { ...tickerCg(impostorPools), async searchPools() { throw new Error('boom') } })
  const r = await post(f.base + '/api/plans', { mint: 'STONK', amount_usd: 500 })
  assert.equal(r.status, 502)
  assert.equal(((await r.json()) as any).code, 'data_unavailable:coingecko_search')
  await t.close()
  await f.close()
})

test('hostile bodies: extra fields cannot change mode, rule, status or the cancel token; a mint CoinGecko does not know is a 404, not an outage', async () => {
  const t = await boot()
  const r = await post(t.base + '/api/plans', { ...good, mode: 'live', status: 'finished', rule: 0, wave: 5, cancel_token: 'mine', remaining_tokens: 0, __proto__: { admin: true }, constructor: { prototype: { x: 1 } } })
  assert.equal(r.status, 201)
  const made = (await r.json()) as any
  const p = t.store.plan(made.id)!
  assert.equal(p.mode, 'shadow')
  assert.equal(p.status, 'active')
  assert.equal(p.rule, 2)
  assert.equal(p.wave, 0)
  assert.notEqual(made.cancel_token, 'mine')
  assert.equal(({} as any).admin, undefined, 'no prototype pollution')
  await t.close()
  const unknown = await boot(true, { ...cg, async tokenData() { throw new CgError(404, 'coingecko 404 /onchain/networks/solana/tokens/x') } })
  const u = await post(unknown.base + '/api/plans', { ...good, mint: '11111111111111111111111111111111' })
  assert.equal(u.status, 404)
  assert.equal(((await u.json()) as any).code, 'token_not_found')
  const down = await boot(true, { ...cg, async tokenData() { throw new CgError(500, 'coingecko 500 /x') } })
  assert.equal((await post(down.base + '/api/plans', good)).status, 502, 'a real CoinGecko outage is still a 502')
  await unknown.close()
  await down.close()
})

test('MCP: refusals are results, faults stay errors', async () => {
  const unknown = await boot(true, { ...cg, async tokenData() { throw new CgError(404, 'coingecko 404 /x') } })
  const down = await boot(true, { ...cg, async tokenData() { throw new CgError(500, 'coingecko 500 /x') } })
  const t = await boot()
  const rpc = async (b: { base: string }, a: Record<string, unknown>) => ((await (await post(b.base + '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_exit', arguments: a } })).json()) as any).result
  const nf = await rpc(unknown, { ...good, mint: '11111111111111111111111111111111' })
  assert.equal(nf.isError, false)
  assert.equal(JSON.parse(nf.content[0].text).reason, 'token_not_found')
  assert.equal(JSON.parse(nf.content[0].text).attribution.url, 'https://www.coingecko.com')
  for (const [b, a] of [[t, { ...good, amount_usd: -1 }], [t, { ...good, mint: 'x'.repeat(65) }], [t, { ...good, hours: 999 }], [down, good]] as const) {
    const r = await rpc(b, { ...a })
    assert.equal(r.isError, true, JSON.stringify(a))
    assert.ok(JSON.parse(r.content[0].text).error)
  }
  await unknown.close(); await down.close(); await t.close()
})
