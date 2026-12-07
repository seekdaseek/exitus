/**
 * Strict number parsing for data we do not control (CoinGecko strings, Jupiter strings).
 * Number('') is 0, Number('0x10') is 16, Number('NaN') is NaN: none of those may reach a size.
 */
const DEC = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

export function num(x: unknown): number | null {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null
  if (typeof x !== 'string') return null
  const t = x.trim()
  if (!DEC.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

export const U64_MAX = 18_446_744_073_709_551_615n

/** Raw token amount from a decimal string such as "12345" (no fractions, no signs). */
export function parseRaw(x: unknown): bigint | null {
  if (typeof x !== 'string' && typeof x !== 'number' && typeof x !== 'bigint') return null
  const t = String(x).trim()
  if (!/^\d+$/.test(t)) return null
  const v = BigInt(t)
  return v <= U64_MAX ? v : null
}

export function rawToTokens(raw: bigint, decimals: number): number {
  return Number(raw) / 10 ** decimals
}

/** floor(tokens x 10^decimals) as a bigint, or null when the maths leaves the finite range. */
export function tokensToRaw(tokens: number, decimals: number): bigint | null {
  if (!Number.isFinite(tokens) || tokens < 0) return null
  const v = Math.floor(tokens * 10 ** decimals)
  if (!Number.isFinite(v)) return null
  return BigInt(v)
}
