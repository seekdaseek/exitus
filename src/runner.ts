/** The loop: every plan ticks when its interval has passed since its last tick. Restart-safe: state is in SQLite. */
import type { Deps } from './tick.js'
import { runTick } from './tick.js'
import { RULE_VERSION } from './sizing.js'

export async function runDue(deps: Deps, log: (m: string) => void = console.log): Promise<number> {
  let n = 0
  for (const p of deps.store.activePlans()) {
    if (p.rule < RULE_VERSION) continue // a plan from a retired rule never ticks under the new one
    const last = deps.store.lastTickTs(p.id)
    const now = deps.now()
    // 10 s of slack so a 5-minute timer does not skip a tick on jitter
    if (last !== null && now - last < p.tick_ms - 10_000) continue
    try {
      const d = await runTick(deps, p.id)
      n++
      if (d) log(`plan ${p.id} ${p.symbol}: ${d.action} ${d.reason}${d.action === 'sell' ? ` $${d.sizeUsd.toFixed(2)}` : ''}`)
    } catch (e) {
      log(`plan ${p.id} tick crashed: ${(e as Error).message}`)
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  return n
}

import type { Coingecko } from './cg.js'
import { createPlan } from './plan.js'
import { waveRequests } from './waves.js'

/** Start every scheduled wave whose time has come. Each plan is created once: a failure marks the schedule with the error and stops. */
export async function runSchedule(
  cg: Pick<Coingecko, 'deepestPool' | 'tokenData'>,
  store: import('./store.js').Store,
  now: () => number,
  log: (m: string) => void = console.log,
  mintCheck?: Parameters<typeof createPlan>[0]['mintCheck'],
  quote?: Parameters<typeof createPlan>[0]['quote'],
): Promise<number> {
  let started = 0
  for (const s of store.dueSchedules(now())) {
    // claim first so a crash cannot start the wave twice
    if (!store.claimSchedule(s.id, now())) continue
    try {
      const prices = new Map<string, number>()
      const reqs = waveRequests(s.wave, s.hours, () => 0)
      for (const r of reqs) if (!prices.has(r.mint)) prices.set(r.mint, (await cg.tokenData(r.mint)).priceUsd)
      for (const r of waveRequests(s.wave, s.hours, (m) => prices.get(m) ?? 0)) {
        const p = await createPlan({ cg, store, now, mintCheck, quote }, r)
        started++
        log(`wave ${s.wave}: plan ${p.id} ${p.symbol} ${p.label}`)
      }
    } catch (e) {
      store.markSchedule(s.id, now(), `${(e as Error).message}; ${started} plans started before the error`)
      log(`wave ${s.wave} failed: ${(e as Error).message}`)
    }
  }
  return started
}
