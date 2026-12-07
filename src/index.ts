/** exitus server: the tick loop, the read/plan/cancel API, the page, and POST /mcp. Shadow mode only: nothing here signs anything. */
import http from 'node:http'
import { Store } from './store.js'
import { Coingecko, ATTRIBUTION } from './cg.js'
import { runDue, runSchedule } from './runner.js'
import { report } from './tick.js'
import { RULE_VERSION } from './sizing.js'
import { makeApi } from './api.js'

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

const handler = makeApi({
  store,
  cg,
  now: Date.now,
  health: () => ({ ok: true, mode: 'shadow', keyConfigured: !!key, startedMs, lastLoop, activePlans: store.activePlans().length, rule: RULE_VERSION, attribution: ATTRIBUTION }),
  publicDir: new URL('../public/', import.meta.url),
  baseUrl: process.env.PUBLIC_URL ?? 'https://exitus.ochinimus.app',
})
http.createServer((req, res) => void handler(req, res)).listen(PORT, '127.0.0.1', () => console.log(`exitus on 127.0.0.1:${PORT}`))
