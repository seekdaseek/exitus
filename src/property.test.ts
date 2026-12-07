/**
 * Property: over ANY 12 consecutive ticks, total sold (USD at spot) is at most 10% of the total buy volume observed.
 * Random trade feeds with quiet spells, bursts that blow past the 300-trade cap (truncation), failed CoinGecko calls
 * (a longer window at the next tick) and thin or deep books. The check is against the TRUE buy volume of each
 * tick window, which can only be larger than what was observed, so it is the stronger statement, and against the
 * recorded observed volume as well.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from './store.js'
import { createPlan } from './plan.js'
import { runTick } from './tick.js'
import { checkMint, TOKEN_PROGRAM } from './mint.js'
import type { PoolInfo } from './cg.js'
import type { Quote } from './sizing.js'

const MINT = 'So11111111111111111111111111111111111111112'
const BASE = Date.parse('2026-12-07T12:00:00Z')
const TICK = 300_000
const PRICE = 0.01

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Trade {
  ts: number
  kind: 'buy' | 'sell'
  usd: number
}

function feed(rand: () => number, fromMs: number, toMs: number): Trade[] {
  const out: Trade[] = []
  const rates = [0, 0.002, 0.01, 0.05, 0.5, 3] // trades per second; 3/s is ~900 per tick, far past the 300 cap
  for (let t = fromMs; t < toMs; t += 60_000) {
    const rate = rates[Math.floor(rand() * rates.length)]!
    const n = Math.floor(rate * 60 + rand())
    for (let i = 0; i < n; i++) out.push({ ts: t + Math.floor(rand() * 60_000), kind: rand() < 0.5 ? 'buy' : 'sell', usd: 1 + rand() * 500 })
  }
  return out.sort((a, b) => a.ts - b.ts)
}

const okMint = async () => checkMint({ owner: TOKEN_PROGRAM, data: { parsed: { type: 'mint', info: { decimals: 6, freezeAuthority: null, mintAuthority: null } } } })

test('property: any 12 consecutive ticks sell at most 10% of the buy volume observed', async () => {
  let truncatedTicks = 0
  let sellTicks = 0
  let failedTicks = 0
  let thinShrinks = 0
  for (let seed = 1; seed <= 120; seed++) {
    const rand = rng(seed)
    const nTicks = 40
    const all = feed(rand, BASE - 2 * TICK, BASE + (nTicks + 2) * TICK)
    let now = BASE
    let failNext = false
    const liquidity = [1e9, 1e9, 20_000, 3_000][Math.floor(rand() * 4)]!
    const cg = {
      async tokenData() {
        return { symbol: 'T', name: 'Test', decimals: 6, priceUsd: PRICE, liquidityUsd: liquidity }
      },
      async tokenTrades() {
        if (failNext) throw new Error('coingecko 429 trades')
        const seen = all.filter((t) => t.ts <= now).slice(-300).reverse() // newest 300, newest first
        return seen.map((t) => ({ attributes: { block_timestamp: new Date(t.ts).toISOString(), kind: t.kind, volume_in_usd: String(t.usd), is_anomalous: false } }))
      },
      async deepestPool(): Promise<PoolInfo> {
        return { address: 'AfrddTGYwCVEQB1gxCAhR8i48o6qtxYqksdVkeLudEhg', name: 'T / SOL', priceUsd: PRICE, liquidityUsd: liquidity, baseMint: MINT, dex: 'raydium' }
      },
    }
    const quote = async (_m: string, raw: bigint): Promise<Quote> => {
      const usd = (Number(raw) / 1e6) * PRICE
      const impact = usd / (2 * liquidity)
      return { inRaw: raw, outUsd: usd * (1 - impact), impact }
    }
    const store = new Store(':memory:')
    const plan = await createPlan({ cg, store, now: () => now, mintCheck: okMint, quote }, { mint: MINT, amountUsd: 5_000_000, hours: 24, floorUsd: 0.001, overrideOneshot: 'test' })

    const windows: Array<{ from: number; to: number }> = []
    let prev = now - TICK // the first tick looks back one tick length
    for (let i = 0; i < nTicks; i++) {
      failNext = rand() < 0.1
      if (failNext) failedTicks++
      const d = await runTick({ cg, store, now: () => now, quote }, plan.id)
      assert.ok(d, 'plan stays active')
      windows.push({ from: prev, to: now })
      prev = now
      now += TICK + Math.floor((rand() - 0.5) * 40_000) // jitter of +-20 s
    }

    const ticks = store.allTicks(plan.id)
    assert.equal(ticks.length, nTicks)
    const buysIn = (w: { from: number; to: number }) => all.filter((t) => t.kind === 'buy' && t.ts > w.from && t.ts <= w.to).reduce((a, t) => a + t.usd, 0)
    const trueBuy = windows.map(buysIn)
    const observed = ticks.map((t) => (JSON.parse(t.inputs_json).observedBuyUsd ?? 0) as number)
    const sold = ticks.map((t) => (t.action === 'sell' ? t.size_usd : 0))
    for (let i = 0; i < nTicks; i++) {
      const inp = JSON.parse(ticks[i]!.inputs_json)
      if (inp.flow?.truncated) truncatedTicks++
      if (ticks[i]!.action === 'sell') sellTicks++
      if ((ticks[i]!.reason ?? '') === 'sell_within_limits' && (JSON.parse(ticks[i]!.inputs_json).notes as string[]).some((n) => n.includes('shrinking'))) thinShrinks++
      // each tick on its own: never more than 10% of what it observed, and what it observed never exceeds the truth
      assert.ok(sold[i]! <= 0.1 * observed[i]! + 1e-9, `seed ${seed} tick ${i}: sold ${sold[i]} > 10% of observed ${observed[i]}`)
      assert.ok(observed[i]! <= trueBuy[i]! + 1e-6, `seed ${seed} tick ${i}: observed ${observed[i]} > true ${trueBuy[i]}`)
    }
    // every run of 12 consecutive ticks
    for (let i = 0; i + 12 <= nTicks; i++) {
      let s = 0
      let o = 0
      let tb = 0
      for (let k = i; k < i + 12; k++) {
        s += sold[k]!
        o += observed[k]!
        tb += trueBuy[k]!
      }
      assert.ok(s <= 0.1 * o + 1e-9, `seed ${seed} ticks ${i}..${i + 11}: sold ${s} > 10% of observed ${o}`)
      assert.ok(s <= 0.1 * tb + 1e-9, `seed ${seed} ticks ${i}..${i + 11}: sold ${s} > 10% of true buys ${tb}`)
    }
  }
  // the property was exercised, not vacuous
  assert.ok(truncatedTicks > 100, `truncated ticks: ${truncatedTicks}`)
  assert.ok(sellTicks > 500, `sell ticks: ${sellTicks}`)
  assert.ok(failedTicks > 100, `failed ticks: ${failedTicks}`)
  assert.ok(thinShrinks > 20, `shrunk slices: ${thinShrinks}`)
})
