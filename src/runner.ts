/** The loop: every plan ticks when its interval has passed since its last tick. Restart-safe: state is in SQLite. */
import type { Deps } from './tick.js'
import { runTick } from './tick.js'

export async function runDue(deps: Deps, log: (m: string) => void = console.log): Promise<number> {
  let n = 0
  for (const p of deps.store.activePlans()) {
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
