/** exitus server: the tick loop + a small read API. Web page and MCP come next. */
import http from 'node:http'
import { Store } from './store.js'
import { Coingecko, ATTRIBUTION } from './cg.js'
import { runDue, runSchedule } from './runner.js'
import { report } from './tick.js'
import { RULE_VERSION } from './sizing.js'

const PORT = Number(process.env.PORT ?? 3048)
const store = new Store(process.env.EXITUS_DB ?? 'exitus.db')
const key = process.env.COINGECKO_API_KEY ?? ''
const cg = key ? new Coingecko(key, store.logCall) : null
const startedMs = Date.now()
// plans that ran under a retired sizing rule are cancelled and their ticks marked invalid before anything ticks
const touched = store.invalidateOldRules(RULE_VERSION, 'rule 1 scaled truncated windows up to the hour and over-sold; retired', Date.now(), (id) => report(store, id, Date.now(), null))
if (touched.length) console.log('invalidated rule-1 plans', touched)
let lastLoop: { at: number; ticked: number } | null = null

if (!cg) console.error('COINGECKO_API_KEY missing: ticks will not run')
const loop = async () => {
  if (!cg) return
  await runSchedule(cg, store, Date.now)
  const n = await runDue({ cg, store, now: Date.now })
  lastLoop = { at: Date.now(), ticked: n }
}
setInterval(() => void loop().catch((e) => console.error('loop', e)), 60_000)
void loop().catch((e) => console.error('loop', e))

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)))
}

http
  .createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    try {
      if (u.pathname === '/api/health') return json(res, 200, { ok: true, keyConfigured: !!key, startedMs, lastLoop, activePlans: store.activePlans().length, attribution: ATTRIBUTION })
      if (u.pathname === '/api/runs')
        return json(res, 200, {
          runs: store.plans().map((p) => ({ id: p.id, symbol: p.symbol, pool: p.pool_name, mode: p.mode, status: p.status, label: p.label, wave: p.wave, rule: p.rule, invalid: p.rule < RULE_VERSION, invalidReason: p.invalid_reason, deadline: p.deadline_ms, remainingRaw: p.remaining_raw, amountRaw: p.amount_raw })),
          attribution: ATTRIBUTION,
        })
      const m = u.pathname.match(/^\/api\/runs\/(\d+)$/)
      if (m) {
        const id = Number(m[1])
        const p = store.plan(id)
        if (!p) return json(res, 404, { error: 'no such run' })
        const ticks = store.ticks(id, Math.min(500, Number(u.searchParams.get('limit') ?? 100)), Number(u.searchParams.get('offset') ?? 0))
        return json(res, 200, { plan: p, report: report(store, id, Date.now(), ticks.find((t) => t.price_usd)?.price_usd ?? null), ticks, attribution: ATTRIBUTION })
      }
      return json(res, 404, { error: 'not found' })
    } catch (e) {
      return json(res, 500, { error: (e as Error).message })
    }
  })
  .listen(PORT, '127.0.0.1', () => console.log(`exitus on 127.0.0.1:${PORT}`))
