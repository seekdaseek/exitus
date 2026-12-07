/** test fixtures for ticker resolution (not part of the runtime; excluded from the deploy) */
export const REAL = '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx'
export const FAKE = '6mNyiGNer9sdgCcdpMQFb3DtFVqdu1KptufwSwetN4AL'
export const OTHER = '7LshySYuCjKhHtKxHXn4owXqqqVbMKDr2zequ7gUPKie'
export const THIRD = '8yfLyT1YnnLqF9Lry2XUh5kS6iiPPYJppm8yi39p7SiS'
const SOL = 'So11111111111111111111111111111111111111112'

type P = { base: string; liq: number; vol: number; quote?: string }
/** a search response shaped like CoinGecko's: pools in data, tokens in included */
export function search(pools: P[], names: Record<string, [string, string]>) {
  const included = Object.entries({ ...names, [SOL]: ['Wrapped SOL', 'SOL'] as [string, string] }).map(([address, [name, symbol]]) => ({ id: `solana_${address}`, type: 'token', attributes: { address, name, symbol } }))
  const data = pools.map((p, i) => ({
    id: `solana_pool${i}`,
    attributes: { name: 'x / y', reserve_in_usd: String(p.liq), volume_usd: { h24: String(p.vol) } },
    relationships: { base_token: { data: { id: `solana_${p.base}` } }, quote_token: { data: { id: `solana_${p.quote ?? SOL}` } } },
  }))
  return { data, included }
}
