/** node dist/cli.js create --mint X --usd 2000 --hours 72 [--floor-pct 70] [--label text]   |   list   |   tick   |   report ID */
import { Store } from './store.js'
import { Coingecko } from './cg.js'
import { createPlan } from './plan.js'
import { runDue } from './runner.js'
import { report } from './tick.js'
import { runSchedule } from './runner.js'

const args = process.argv.slice(2)
const cmd = args[0]
const opt = (k: string) => {
  const i = args.indexOf(`--${k}`)
  return i >= 0 ? args[i + 1] : undefined
}
const store = new Store(process.env.EXITUS_DB ?? 'exitus.db')
const key = process.env.COINGECKO_API_KEY ?? ''
const cg = key ? new Coingecko(key, store.logCall) : null

if (cmd === 'create') {
  if (!cg) throw new Error('COINGECKO_API_KEY not set')
  const mint = opt('mint')
  if (!mint) throw new Error('--mint required')
  const pct = opt('floor-pct')
  const probe = await cg.deepestPool(mint)
  const floorUsd = pct && probe ? probe.priceUsd * (Number(pct) / 100) : undefined
  const p = await createPlan(
    { cg, store, now: Date.now },
    { mint, amountUsd: opt('usd'), hours: opt('hours') ?? 72, floorUsd, label: opt('label'), participation: opt('participation'), maxImpact: opt('max-impact') },
  )
  console.log(JSON.stringify({ id: p.id, symbol: p.symbol, pool: p.pool_name, mode: p.mode, amountRaw: p.amount_raw, floorUsd: p.floor_usd, deadline: new Date(p.deadline_ms).toISOString(), oneshot: JSON.parse(p.oneshot_json) }, null, 1))
} else if (cmd === 'wave') {
  // wave N HOURS: schedule the four standard runs for now (picked up by the loop, or by `tick`)
  if (!cg) throw new Error('COINGECKO_API_KEY not set')
  store.addSchedule(Number(args[1]), Date.now(), Number(args[2] ?? 72))
  console.log('started', await runSchedule(cg, store, Date.now))
} else if (cmd === 'schedule') {
  // schedule N ISO HOURS
  store.addSchedule(Number(args[1]), Date.parse(args[2] ?? ''), Number(args[3] ?? 72))
  console.log(JSON.stringify(store.schedules()))
} else if (cmd === 'tick') {
  if (!cg) throw new Error('COINGECKO_API_KEY not set')
  console.log('ticked', await runDue({ cg, store, now: Date.now }))
} else if (cmd === 'list') {
  for (const p of store.plans()) console.log(p.id, p.status, p.mode, p.symbol, p.pool_name, 'remaining', p.remaining_raw, p.label)
} else if (cmd === 'report') {
  const id = Number(args[1])
  console.log(JSON.stringify(report(store, id, Date.now(), null), null, 1))
} else console.log('usage: create | wave N HOURS | schedule N ISO HOURS | tick | list | report ID')
