/**
 * Buy flow from CoinGecko pool trades. Field: `kind === "buy"`, summed `volume_in_usd`.
 * The endpoint returns at most 300 trades. When it returns 300 and the oldest is newer than
 * the window start, the window is TRUNCATED: we count only the minutes the trades cover and say so.
 */
import { num } from './num.js'

export const MAX_TRADES = 300

export interface Flow {
  windowMin: number
  coveredMin: number
  truncated: boolean
  buyUsd: number
  sellUsd: number
  nBuys: number
  nSells: number
  rawRows: number
  rejectedRows: number
  newestAgeMin: number | null
}

export function analyzeFlow(rows: unknown, nowMs: number, windowMin: number): Flow {
  const list = Array.isArray(rows) ? rows : []
  const windowStart = nowMs - windowMin * 60_000
  let buyUsd = 0
  let sellUsd = 0
  let nBuys = 0
  let nSells = 0
  let rejected = 0
  let oldest = Infinity
  let newest = -Infinity
  const good: Array<{ ts: number; kind: 'buy' | 'sell'; usd: number }> = []
  for (const r of list) {
    const a = (r as { attributes?: Record<string, unknown> } | null)?.attributes ?? (r as Record<string, unknown> | null)
    const ts = typeof a?.block_timestamp === 'string' ? Date.parse(a.block_timestamp) : NaN
    const usd = num(a?.volume_in_usd)
    const kind = a?.kind
    // is_anomalous rows, future timestamps, unknown kinds, NaN or negative volumes are not flow
    if (!Number.isFinite(ts) || ts > nowMs + 60_000 || usd === null || usd < 0 || usd > 1e9 || (kind !== 'buy' && kind !== 'sell') || a?.is_anomalous === true) {
      rejected++
      continue
    }
    good.push({ ts, kind, usd })
    if (ts < oldest) oldest = ts
    if (ts > newest) newest = ts
  }
  // truncation is judged on what the endpoint returned, before we drop bad rows
  const rawTs = list
    .map((r) => {
      const a = (r as { attributes?: Record<string, unknown> } | null)?.attributes ?? (r as Record<string, unknown> | null)
      return typeof a?.block_timestamp === 'string' ? Date.parse(a.block_timestamp) : NaN
    })
    .filter(Number.isFinite)
  const rawOldest = rawTs.length ? Math.min(...rawTs) : Infinity
  const truncated = list.length >= MAX_TRADES && rawOldest > windowStart
  const coveredMin = truncated ? Math.max(0, (nowMs - rawOldest) / 60_000) : windowMin
  const from = truncated ? rawOldest : windowStart
  for (const t of good) {
    if (t.ts < from) continue
    if (t.kind === 'buy') {
      buyUsd += t.usd
      nBuys++
    } else {
      sellUsd += t.usd
      nSells++
    }
  }
  return {
    windowMin,
    coveredMin,
    truncated,
    buyUsd,
    sellUsd,
    nBuys,
    nSells,
    rawRows: list.length,
    rejectedRows: rejected,
    newestAgeMin: Number.isFinite(newest) ? (nowMs - newest) / 60_000 : null,
  }
}
