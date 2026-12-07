// exitus backtest, Step 3B. A MODEL, NOT FILLS. Run on the VPS (the CoinGecko key lives there):
//   node --env-file=/opt/exitus/.env backtest/backtest.mjs OUTDIR
// Inputs: CoinGecko hourly OHLCV (USD volume) and pool reserve_in_usd for 20+ long-tail Solana pools.
// Output: cases.csv (every case), summary.json, pools.json. Nothing is cherry-picked: every window is kept.
import fs from 'node:fs'
import path from 'node:path'

const KEY = process.env.COINGECKO_API_KEY
if (!KEY) throw new Error('COINGECKO_API_KEY not set (use --env-file)')
const OUT = process.argv[2] ?? 'out'
fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const get = async (p) => {
  for (let a = 0; a < 3; a++) {
    const r = await fetch('https://pro-api.coingecko.com/api/v3' + p, { headers: { accept: 'application/json', 'x-cg-pro-api-key': KEY } })
    if (r.status === 429) { await sleep(2000 * (a + 1)); continue }
    if (!r.ok) throw new Error(`coingecko ${r.status} ${p.split('?')[0]}`)
    return r.json()
  }
  throw new Error('coingecko 429 after retries ' + p.split('?')[0])
}
const num = (x) => (typeof x === 'string' || typeof x === 'number') && x !== '' && Number.isFinite(Number(x)) ? Number(x) : null

// ---- model parameters (all stated in the published summary) ----
const SIZES = [2000, 10000, 25000]
const HORIZONS = [24, 72]
const PARTICIPATION = 0.1
const BUY_SHARE = 0.5 // OHLCV has total volume only; buys are assumed to be half of it
const FLOOR_PCT = Number(process.env.FLOOR_PCT ?? 0.7) // stop selling when the hour's price is under 70% of the start price (FLOOR_PCT=0 turns the floor off, for the floor check only)
const STEP_H = 6 // a new start window every 6 hours
const TICKS_PER_HOUR = 12
const MIN_CANDLES = 240 // 10 days of hourly span, at least half of it with real candles, else the pool is not used
const WANT = 24

// ---- pool selection: long-tail only, from public CoinGecko lists, deduped by base token ----
const STABLE = /^(USDC|USDT|SOL|WSOL|USDS|PYUSD|JUPSOL|MSOL|JITOSOL|BSOL|USDG|USD1|EURC|WBTC|CBBTC|ZEC|ETH|WETH|BTC|QQQX|SPYX|TSLAX|NVDAX|AAPLX|CRCLX|GLD|JLP|RAY)$/i
const cand = new Map()
for (const p of ['/onchain/networks/solana/pools?page=1', '/onchain/networks/solana/pools?page=2', '/onchain/networks/solana/pools?page=3', '/onchain/networks/solana/trending_pools?page=1&duration=24h', '/onchain/networks/solana/trending_pools?page=2&duration=24h', '/onchain/networks/solana/new_pools?page=1', '/onchain/networks/solana/new_pools?page=2', '/onchain/networks/solana/new_pools?page=3', '/onchain/networks/solana/new_pools?page=4', '/onchain/networks/solana/new_pools?page=5', '/onchain/networks/solana/pools?page=4', '/onchain/networks/solana/pools?page=5', '/onchain/networks/solana/pools?page=6', '/onchain/networks/solana/pools?page=8', '/onchain/networks/solana/pools?page=10']) {
  try {
    const j = await get(p)
    for (const d of j.data ?? []) {
      const a = d.attributes
      const base = d.relationships?.base_token?.data?.id?.replace('solana_', '')
      const liq = num(a.reserve_in_usd)
      const v24 = num(a.volume_usd?.h24)
      const sym = String(a.name ?? '').split(' / ')[0]
      if (!base || liq === null || v24 === null || STABLE.test(sym)) continue
      if (liq < 25_000 || liq > 1_500_000 || v24 < 10_000) continue
      if (!cand.has(base) || cand.get(base).liq < liq) cand.set(base, { pool: a.address, name: a.name, base, liq, v24, dex: d.relationships?.dex?.data?.id ?? null, from: p.split('?')[0].split('/').pop() })
    }
  } catch (e) { console.error('list failed', p, e.message) }
  await sleep(250)
}
console.error('candidates', cand.size)

const pools = []
for (const c of [...cand.values()].sort((a, b) => a.liq - b.liq)) {
  if (pools.length >= WANT) break
  try {
    const j = await get(`/onchain/networks/solana/pools/${c.pool}/ohlcv/hour?aggregate=1&limit=1000&currency=usd&token=base`)
    const list = (j.data?.attributes?.ohlcv_list ?? []).map((r) => r.map(Number)).filter((r) => r.length === 6 && r.every(Number.isFinite) && r[1] > 0 && r[4] > 0).sort((a, b) => a[0] - b[0])
    if (list.length < MIN_CANDLES) { console.error('skip short', c.name, list.length); continue }
    // hours with no trades have no candle: fill them as flat candles at the previous close with zero volume (an illiquid hour stays illiquid)
    const tail = []
    for (const r of list) {
      while (tail.length && r[0] - tail.at(-1)[0] > 3600) { const pc = tail.at(-1)[4]; tail.push([tail.at(-1)[0] + 3600, pc, pc, pc, pc, 0]) }
      tail.push(r)
    }
    if (tail.length < MIN_CANDLES || list.length < MIN_CANDLES / 2) { console.error('skip sparse', c.name, list.length, tail.length); continue }
    pools.push({ ...c, candles: tail })
    console.error('pool', c.name, 'liq', Math.round(c.liq), 'candles', tail.length)
  } catch (e) { console.error('ohlcv failed', c.name, e.message) }
  await sleep(250)
}
console.error('pools used', pools.length)

// ---- the model ----
// constant product, reserve value L/2 on each side: selling s USD at spot returns s / (1 + 2s/L)
const proceeds = (s, L) => s / (1 + (2 * s) / L)
const typ = (c) => (c[1] + c[2] + c[3] + c[4]) / 4

function exitus(c, i0, T, S, L, mode, drift) {
  // mode 'recover': every slice sees a full pool (price recovers between ticks); 'stack': the hour's slices stack on the pool (conservative)
  const p0 = c[i0][1]
  let tokens = S / p0
  let out = 0
  let soldTokens = 0
  let floorHours = 0
  for (let h = 0; h < T; h++) {
    const k = c[i0 + h]
    const price = drift ? typ(k) : p0
    if (tokens <= 0) break
    if (price < FLOOR_PCT * p0) { floorHours++; continue }
    const allowedUsd = PARTICIPATION * BUY_SHARE * k[5]
    const wantTokens = Math.min(tokens, allowedUsd / price)
    if (!(wantTokens > 0)) continue
    const hourUsd = wantTokens * price
    if (mode === 'recover') {
      const s = hourUsd / TICKS_PER_HOUR
      out += TICKS_PER_HOUR * proceeds(s, L)
    } else out += proceeds(hourUsd, L)
    tokens -= wantTokens
    soldTokens += wantTokens
  }
  const endPrice = drift ? c[i0 + T - 1][4] : p0
  return { soldProceeds: out, unsoldTokens: tokens, unsoldMark: tokens * endPrice, unsoldDump: proceeds(tokens * endPrice, L), soldShare: soldTokens / (S / p0), floorHours }
}

const rows = []
for (const P of pools) {
  const c = P.candles
  for (const T of HORIZONS)
    for (let i0 = 0; i0 + T <= c.length; i0 += STEP_H)
      for (const S of SIZES) {
        const oneShot = proceeds(S, P.liq)
        for (const mode of ['stack', 'recover']) {
          const d = exitus(c, i0, T, S, P.liq, mode, true)
          const nd = exitus(c, i0, T, S, P.liq, mode, false)
          // HEADLINE (conservative): the unsold remainder is dumped in one trade at the deadline, paying the pool's impact.
          // exitus never does that (it stops and reports); the dump only prices what is left. 'marked' values it at spot, no impact (flattering).
          const total = d.soldProceeds + d.unsoldDump
          const totalNoDrift = nd.soldProceeds + nd.unsoldDump
          rows.push({
            pool: P.name, base: P.base, liq: Math.round(P.liq), sizeUsd: S, hours: T, startTs: c[i0][0], mode,
            oneShotOut: oneShot, exitusSold: d.soldProceeds, exitusUnsoldMark: d.unsoldMark, exitusUnsoldDump: d.unsoldDump, exitusTotal: total, exitusMarkedTotal: d.soldProceeds + d.unsoldMark, soldShare: d.soldShare, floorHours: d.floorHours,
            priceMovePct: (c[i0 + T - 1][4] / c[i0][1] - 1) * 100,
            // execution only (price held at the start price): what slicing buys against the pool's depth
            execGainUsd: totalNoDrift - oneShot,
            // everything: execution + price drift while holding the unsold part
            totalGainUsd: total - oneShot,
            totalGainPct: ((total - oneShot) / S) * 100,
            worse: total < oneShot,
          })
        }
      }
}

// ---- summary ----
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null }
const summary = { model: 'MODEL, NOT FILLS', params: { SIZES, HORIZONS, PARTICIPATION, BUY_SHARE, FLOOR_PCT, STEP_H, TICKS_PER_HOUR, MIN_CANDLES }, pools: pools.length, cases: rows.length, groups: [] }
for (const mode of ['stack', 'recover'])
  for (const T of HORIZONS)
    for (const S of SIZES) {
      const g = rows.filter((r) => r.mode === mode && r.hours === T && r.sizeUsd === S)
      summary.groups.push({
        mode, hours: T, sizeUsd: S, cases: g.length,
        pctWorse: (100 * g.filter((r) => r.worse).length) / g.length,
        medianTotalGainPct: q(g.map((r) => r.totalGainPct), 0.5), p10TotalGainPct: q(g.map((r) => r.totalGainPct), 0.1), p90TotalGainPct: q(g.map((r) => r.totalGainPct), 0.9),
        meanTotalGainPct: g.reduce((a, r) => a + r.totalGainPct, 0) / g.length,
        medianExecGainPct: q(g.map((r) => (r.execGainUsd / r.sizeUsd) * 100), 0.5),
        medianSoldSharePct: q(g.map((r) => r.soldShare * 100), 0.5),
        worstTotalGainPct: Math.min(...g.map((r) => r.totalGainPct)),
      })
    }
summary.perPool = pools.map((P) => {
  const g = rows.filter((r) => r.base === P.base && r.mode === 'stack')
  return { pool: P.name, base: P.base, liquidityUsd: Math.round(P.liq), volume24hUsd: Math.round(P.v24), hoursOfHistory: P.candles.length, cases: g.length, pctWorse: (100 * g.filter((r) => r.worse).length) / g.length, medianTotalGainPct: q(g.map((r) => r.totalGainPct), 0.5) }
})
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1))
fs.writeFileSync(path.join(OUT, 'pools.json'), JSON.stringify(pools.map(({ candles, ...p }) => ({ ...p, hours: candles.length, firstTs: candles[0][0], lastTs: candles.at(-1)[0] })), null, 1))
const cols = Object.keys(rows[0])
const csv = (rs) => [cols.join(','), ...rs.map((r) => cols.map((k) => (typeof r[k] === 'number' ? +r[k].toFixed(4) : JSON.stringify(r[k]))).join(','))].join('\n')
fs.writeFileSync(path.join(OUT, 'cases.csv'), csv(rows))
fs.writeFileSync(path.join(OUT, 'losing-cases.csv'), csv(rows.filter((r) => r.worse).sort((a, b) => a.totalGainPct - b.totalGainPct)))
console.log(JSON.stringify({ pools: pools.length, cases: rows.length, losing: rows.filter((r) => r.worse).length }))
