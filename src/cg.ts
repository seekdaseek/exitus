/** CoinGecko onchain client (Analyst key, server only). Every call is logged with endpoint, status and time. */
import { num } from './num.js'

export const ATTRIBUTION = { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' } as const
export const NETWORK = 'solana'

export interface CallLogger {
  (e: { ts: number; endpoint: string; status: number; ms: number; note?: string }): void
}

export class CgError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export interface PoolInfo {
  address: string
  name: string
  priceUsd: number
  liquidityUsd: number
  baseMint: string
  dex: string | null
}

export class Coingecko {
  constructor(
    private key: string,
    private log: CallLogger = () => {},
    private f: typeof fetch = fetch,
    private now: () => number = Date.now,
  ) {
    if (!key) throw new Error('COINGECKO_API_KEY missing')
  }

  async get(path: string): Promise<unknown> {
    const t0 = this.now()
    let status = 0
    try {
      const r = await this.f('https://pro-api.coingecko.com/api/v3' + path, {
        headers: { accept: 'application/json', 'x-cg-pro-api-key': this.key },
        signal: AbortSignal.timeout(12_000),
      })
      status = r.status
      if (!r.ok) throw new CgError(r.status, `coingecko ${r.status} ${path.split('?')[0]}`)
      return await r.json()
    } catch (e) {
      if (!(e instanceof CgError)) throw new CgError(status || 0, `coingecko network error ${path.split('?')[0]}: ${(e as Error).message}`)
      throw e
    } finally {
      this.log({ ts: t0, endpoint: path.replace(/\/pools\/[^/?]+/, '/pools/{pool}').replace(/\/tokens\/[^/?]+/, '/tokens/{mint}'), status, ms: this.now() - t0 })
    }
  }

  async pool(address: string): Promise<PoolInfo> {
    const j = (await this.get(`/onchain/networks/${NETWORK}/pools/${encodeURIComponent(address)}?include=dex`)) as {
      data?: { attributes?: Record<string, unknown>; relationships?: { base_token?: { data?: { id?: string } }; dex?: { data?: { id?: string } } } }
    }
    const a = j.data?.attributes
    const price = num(a?.base_token_price_usd)
    const liq = num(a?.reserve_in_usd)
    const base = j.data?.relationships?.base_token?.data?.id?.replace(`${NETWORK}_`, '')
    if (!a || price === null || liq === null || !base) throw new CgError(200, 'pool response missing price, liquidity or base token')
    return { address, name: String(a.name ?? ''), priceUsd: price, liquidityUsd: liq, baseMint: base, dex: j.data?.relationships?.dex?.data?.id ?? null }
  }

  /** price + total liquidity + decimals for the token across all its pools; the address must echo the request */
  async tokenData(mint: string): Promise<{ symbol: string; name: string; decimals: number; priceUsd: number; liquidityUsd: number }> {
    const j = (await this.get(`/onchain/networks/${NETWORK}/tokens/${encodeURIComponent(mint)}`)) as { data?: { attributes?: Record<string, unknown> } }
    const a = j.data?.attributes
    const price = num(a?.price_usd)
    const liq = num(a?.total_reserve_in_usd)
    const dec = num(a?.decimals)
    if (!a || a.address !== mint) throw new CgError(200, 'token response is for a different address')
    if (price === null || dec === null || !Number.isInteger(dec)) throw new CgError(200, 'token response missing price_usd or decimals')
    return { symbol: String(a.symbol ?? ''), name: String(a.name ?? ''), decimals: dec, priceUsd: price, liquidityUsd: liq ?? 0 }
  }

  /** onchain pool search on Solana; pools with their base and quote tokens included (resolve.ts ranks them) */
  async searchPools(query: string): Promise<unknown> {
    return this.get(`/onchain/search/pools?query=${encodeURIComponent(query)}&network=${NETWORK}&include=base_token,quote_token&page=1`)
  }

  /** Last 300 trades across ALL pools of the token (same row shape as pool trades, plus pool_address). Parsing and filtering is flow.ts' job. */
  async tokenTrades(mint: string): Promise<unknown[]> {
    const j = (await this.get(`/onchain/networks/${NETWORK}/tokens/${encodeURIComponent(mint)}/trades`)) as { data?: unknown }
    if (!Array.isArray(j.data)) throw new CgError(200, 'token trades response has no data array')
    return j.data
  }

  /** pool trades, at most 300 (kept for the gate evidence; the engine uses tokenTrades) */
  async trades(address: string): Promise<unknown[]> {
    const j = (await this.get(`/onchain/networks/${NETWORK}/pools/${encodeURIComponent(address)}/trades`)) as { data?: unknown }
    if (!Array.isArray(j.data)) throw new CgError(200, 'trades response has no data array')
    return j.data
  }

  /** the deepest pool that has `mint` as its BASE token (so price and trades are in the token's own terms) */
  async deepestPool(mint: string): Promise<PoolInfo | null> {
    const j = (await this.get(`/onchain/networks/${NETWORK}/tokens/${encodeURIComponent(mint)}/pools?page=1&include=dex`)) as {
      data?: Array<{ id?: string; attributes?: Record<string, unknown>; relationships?: { base_token?: { data?: { id?: string } }; dex?: { data?: { id?: string } } } }>
    }
    let best: PoolInfo | null = null
    for (const d of j.data ?? []) {
      const base = d.relationships?.base_token?.data?.id?.replace(`${NETWORK}_`, '')
      const liq = num(d.attributes?.reserve_in_usd)
      const price = num(d.attributes?.base_token_price_usd)
      const address = d.attributes?.address
      if (base !== mint || liq === null || price === null || typeof address !== 'string') continue
      if (!best || liq > best.liquidityUsd) best = { address, name: String(d.attributes?.name ?? ''), priceUsd: price, liquidityUsd: liq, baseMint: base, dex: d.relationships?.dex?.data?.id ?? null }
    }
    return best
  }

  async token(mint: string): Promise<{ symbol: string; name: string; decimals: number }> {
    const j = (await this.get(`/onchain/networks/${NETWORK}/tokens/${encodeURIComponent(mint)}`)) as { data?: { attributes?: Record<string, unknown> } }
    const a = j.data?.attributes
    const dec = num(a?.decimals)
    if (!a || dec === null || !Number.isInteger(dec)) throw new CgError(200, 'token response missing decimals')
    return { symbol: String(a.symbol ?? ''), name: String(a.name ?? ''), decimals: dec }
  }
}
