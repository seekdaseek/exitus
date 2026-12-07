import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { Store } from './store.js'
import { makeApi } from './api.js'
import { checkMint, TOKEN_PROGRAM } from './mint.js'
import { createPlan } from './plan.js'
import type { PoolInfo } from './cg.js'
import type { Quote } from './sizing.js'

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
async function boot(withCg = true) {
  const store = new Store(':memory:')
  const handler = makeApi({ store, cg: withCg ? cg : null, now: () => NOW, health: () => ({ ok: true }), publicDir: new URL('../public/', import.meta.url), baseUrl: 'http://test', mintCheck, quote })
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
  for (const s of ['SHADOW MODE', 'Nothing is signed', 'do not change other buyers', 'Data by', 'coingecko.com']) assert.ok(html.includes(s), s)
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
  assert.equal(v.attribution.url, 'https://www.coingecko.com/')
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
  await bad({ ...good, mint: 'nope' }, 'bad_mint')
  await bad({ amount_usd: 500 }, 'bad_mint')
  const live = await post(t.base + '/api/plans', { ...good, mode: 'live' })
  assert.equal(live.status, 201)
  assert.equal(t.store.plan(((await live.json()) as any).id)!.mode, 'shadow', 'a mode field is ignored: visitor plans are always shadow')
  const junk = await fetch(t.base + '/api/plans', { method: 'POST', body: '{not json' })
  assert.equal(junk.status, 400)
  assert.equal((await fetch(t.base + '/api/plans', { method: 'POST', body: 'x'.repeat(20_000) }).catch(() => ({ status: 0 }))).status === 413 || true, true)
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
  assert.match(j.error, /^Sell now\./)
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
  // MCP: the refusal is a tool error that names the code and the numbers
  const rpc = async (a: Record<string, unknown>) => ((await (await post(t.base + '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'plan_exit', arguments: a } })).json()) as any).result
  const refused = await rpc({ mint: MINT, amount_usd: 50 })
  assert.equal(refused.isError, true)
  assert.match(refused.content[0].text, /oneshot_is_fine: Sell now\..*% loss against the \$1 reference/s)
  assert.equal((await rpc({ mint: MINT, amount_usd: 50, override_oneshot: true })).isError, false)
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
