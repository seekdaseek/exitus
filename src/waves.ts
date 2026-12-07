/** The four standard shadow runs. A wave is these four, started together, stored under one wave number. */
import type { PlanRequest } from './plan.js'

export const QBTC = '6XEE4YaxNArfMdh9KMqen9UgpwuMSCydY2mB5o31pump'
export const QST = 'AUuCEHQ7sm2i5GmaHrpE961voWcTY8U6mgrkhcV7pump'
export const STONK = '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx'

/** floorPct = share of the start price; QBTC at 3 percent because Jupiter reports 2.3 percent impact even for a $1 sell */
export const WAVE_SPECS: Array<{ mint: string; usd: number; floorPct: number; maxImpact?: number; label: string }> = [
  { mint: QBTC, usd: 2000, floorPct: 70, maxImpact: 0.03, label: 'QBTC 2k impact3' },
  { mint: QBTC, usd: 2000, floorPct: 70, label: 'QBTC 2k impact1' },
  { mint: QST, usd: 10000, floorPct: 70, label: 'QST 10k' },
  { mint: STONK, usd: 25000, floorPct: 70, label: 'STONK 25k' },
]

export function waveRequests(wave: number, hours: number, priceOf: (mint: string) => number): PlanRequest[] {
  return WAVE_SPECS.map((s) => ({
    mint: s.mint,
    amountUsd: s.usd,
    hours,
    floorUsd: priceOf(s.mint) * (s.floorPct / 100),
    maxImpact: s.maxImpact,
    label: `wave${wave} ${s.label}`,
    wave,
    // wave runs are the operator's fixed experiment: they start even if a one-shot sale were within the limit
    overrideOneshot: 'operator wave',
  }))
}
