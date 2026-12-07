/** Jupiter quote API (free, signs nothing). priceImpactPct comes back as a FRACTION string: "0.0133" is 1.33 percent. */
import { num, parseRaw } from './num.js'
import type { Quote } from './sizing.js'

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const JUPITER_QUOTE = 'https://lite-api.jup.ag/swap/v1/quote'

export async function quoteSell(mint: string, raw: bigint, f: typeof fetch = fetch, slippageBps = 100): Promise<Quote> {
  const url = `${JUPITER_QUOTE}?inputMint=${encodeURIComponent(mint)}&outputMint=${USDC}&amount=${raw}&slippageBps=${slippageBps}`
  const r = await f(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
  if (!r.ok) throw new Error(`jupiter ${r.status}`)
  const q = (await r.json()) as Record<string, unknown>
  const inRaw = parseRaw(q.inAmount)
  const outRaw = parseRaw(q.outAmount)
  const impact = num(q.priceImpactPct)
  if (q.inputMint !== mint || q.outputMint !== USDC || inRaw !== raw) throw new Error('jupiter quote does not match the request')
  if (outRaw === null || impact === null) throw new Error('jupiter quote has no usable outAmount or priceImpactPct')
  return { inRaw, outUsd: Number(outRaw) / 1e6, impact }
}
