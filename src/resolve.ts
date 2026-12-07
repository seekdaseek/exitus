/**
 * Ticker or name -> mint, from CoinGecko's onchain pool search on Solana.
 *
 * The search returns POOLS. Many tokens share a ticker, and impostors report absurd reserves: a "STONK" pool with
 * $162M of reserves and $171k of 24h volume ranks above the real token at under $3M. So a pool only counts toward
 * a token's liquidity when it has real trading (24h volume above zero and reserves at most PLAUSIBLE_RATIO times
 * the 24h volume). Pools that fail this are ignored and counted, never silently trusted.
 *
 * Rule: group the plausible pools by the matching token (exact ticker or exact name, case-insensitive), sum their
 * reserves, take the deepest. If the runner-up is within AMBIGUOUS_WITHIN of the best, refuse with the top 3.
 */
import { num } from './num.js'

export const PLAUSIBLE_RATIO = 100
export const AMBIGUOUS_WITHIN = 3

export interface Candidate {
  mint: string
  name: string
  symbol: string
  liquidityUsd: number
  volume24hUsd: number
  pools: number
}

export class ResolveError extends Error {
  constructor(
    public code: 'token_not_found' | 'ambiguous',
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

/** a Solana mint is base58, 32 to 44 characters; nothing a ticker or a name can look like */
export function looksLikeMint(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim())
}

const norm = (s: string) => s.trim().replace(/^\$/, '').toLowerCase()

type Tok = { address?: string; name?: string; symbol?: string }

/** Pure: the search response (data = pools, included = tokens) -> candidates, deepest first, plus how many pools were ignored. */
export function rankCandidates(search: unknown, query: string): { candidates: Candidate[]; ignoredPools: number } {
  const s = (search ?? {}) as {
    data?: Array<{ attributes?: Record<string, unknown>; relationships?: Record<string, { data?: { id?: string } }> }>
    included?: Array<{ id?: string; type?: string; attributes?: Tok }>
  }
  const toks = new Map<string, Tok>()
  for (const i of s.included ?? []) if (i.type === 'token' && typeof i.id === 'string' && i.attributes) toks.set(i.id, i.attributes)
  const q = norm(query)
  const by = new Map<string, Candidate>()
  let ignored = 0
  for (const p of s.data ?? []) {
    const liq = num(p.attributes?.reserve_in_usd)
    const vol = num((p.attributes?.volume_usd as Record<string, unknown> | undefined)?.h24)
    const plausible = liq !== null && vol !== null && liq > 0 && vol > 0 && liq <= PLAUSIBLE_RATIO * vol
    for (const side of ['base_token', 'quote_token']) {
      const id = p.relationships?.[side]?.data?.id
      const t = id ? toks.get(id) : undefined
      if (!id || !t || typeof t.address !== 'string') continue
      if (norm(String(t.symbol ?? '')) !== q && norm(String(t.name ?? '')) !== q) continue
      if (!plausible) {
        ignored++
        continue
      }
      const c = by.get(t.address) ?? { mint: t.address, name: String(t.name ?? ''), symbol: String(t.symbol ?? ''), liquidityUsd: 0, volume24hUsd: 0, pools: 0 }
      c.liquidityUsd += liq!
      c.volume24hUsd += vol!
      c.pools++
      by.set(t.address, c)
    }
  }
  return { candidates: [...by.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd), ignoredPools: ignored }
}

const pub = (c: Candidate) => ({ name: c.name, symbol: c.symbol, mint: c.mint, liquidity_usd: Math.round(c.liquidityUsd) })

/** Pure: the decision. Throws ResolveError for none or ambiguous. */
export function pickToken(query: string, r: { candidates: Candidate[]; ignoredPools: number }): Candidate {
  const [best, second] = r.candidates
  if (!best)
    throw new ResolveError(
      'token_not_found',
      `No Solana token named "${query}" with real trading was found on CoinGecko. ${r.ignoredPools > 0 ? `${r.ignoredPools} pool(s) matched but report reserves that their trading does not support, so they were ignored. ` : ''}Give the mint address instead.`,
      { query, ignored_pools: r.ignoredPools },
    )
  if (second && best.liquidityUsd < AMBIGUOUS_WITHIN * second.liquidityUsd) {
    const top = r.candidates.slice(0, 3).map(pub)
    throw new ResolveError(
      'ambiguous',
      `"${query}" matches more than one token and the two deepest are within ${AMBIGUOUS_WITHIN}x of each other in liquidity, so exitus will not guess. Top matches: ${top.map((t) => `${t.name} (${t.symbol}) ${t.mint} liquidity $${t.liquidity_usd.toLocaleString('en-US')}`).join('; ')}. Repeat the request with the mint address of the one you mean.`,
      { query, candidates: top, ignored_pools: r.ignoredPools },
    )
  }
  return best
}

export const resolvedView = (c: Candidate, query: string) => ({ ...pub(c), resolved_from: query, matched_pools: c.pools, note: 'resolved by CoinGecko onchain search on Solana: deepest plausible liquidity among exact ticker or name matches' })
