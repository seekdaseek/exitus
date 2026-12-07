/** Creating a plan: every number is validated, the mint and pool are read from real sources, a one-shot reference quote is stored. */
import type { Coingecko } from './cg.js'
import { fetchMint, type MintCheck } from './mint.js'
import { num, parseRaw, tokensToRaw, rawToTokens } from './num.js'
import { quoteSell } from './jup.js'
import type { PlanRow, Store } from './store.js'
import { RULE_VERSION, type Quote } from './sizing.js'

export interface PlanRequest {
  mint: string
  /** either a USD value at the current price, or raw tokens */
  amountUsd?: number | string
  amountRaw?: string
  hours: number | string
  /** lowest price in USD you accept; default 70 percent of the current price */
  floorUsd?: number | string
  participation?: number | string
  /** FRACTION: 0.01 = 1 percent */
  maxImpact?: number | string
  tickMinutes?: number
  minSliceUsd?: number
  mode?: 'shadow' | 'live'
  label?: string
  wave?: number
  ownerHash?: string
}

export class PlanError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export interface PlanDeps {
  cg: Pick<Coingecko, 'deepestPool' | 'tokenData'>
  store: Store
  now: () => number
  mintCheck?: (mint: string) => Promise<MintCheck>
  quote?: (mint: string, raw: bigint) => Promise<Quote>
}

export async function createPlan(d: PlanDeps, r: PlanRequest): Promise<PlanRow> {
  if (!B58.test(r.mint)) throw new PlanError('bad_mint', 'mint is not a base58 address')
  const hours = num(r.hours)
  if (hours === null || hours < 1 || hours > 24 * 30) throw new PlanError('bad_deadline', 'hours must be between 1 and 720')
  const participation = r.participation === undefined ? 0.1 : num(r.participation)
  if (participation === null || participation <= 0 || participation > 1) throw new PlanError('bad_participation', 'participation must be in (0, 1]')
  const maxImpact = r.maxImpact === undefined ? 0.01 : num(r.maxImpact)
  if (maxImpact === null || maxImpact <= 0 || maxImpact > 0.2) throw new PlanError('bad_impact', 'maxImpact is a fraction in (0, 0.2]: 0.01 means 1 percent')
  const mc = await (d.mintCheck ?? ((m) => fetchMint(m)))(r.mint)
  if (!mc.ok || mc.decimals === null || mc.program === null) throw new PlanError(mc.reason ?? 'mint_refused', `mint refused: ${mc.reason}`)
  const tok = await d.cg.tokenData(r.mint)
  if (tok.decimals !== mc.decimals) throw new PlanError('decimals_mismatch', `CoinGecko says ${tok.decimals} decimals, the mint says ${mc.decimals}`)
  const pool = await d.cg.deepestPool(r.mint) // display only: flow and price are token-level, across all pools
  const price = tok.priceUsd
  if (!(price > 0)) throw new PlanError('bad_price', 'pool price is not positive')
  let amountRaw: bigint | null
  if (r.amountRaw !== undefined) {
    amountRaw = parseRaw(r.amountRaw)
  } else {
    const usd = num(r.amountUsd)
    if (usd === null || usd <= 0) throw new PlanError('bad_amount', 'give amountUsd > 0 or amountRaw')
    amountRaw = tokensToRaw(usd / price, mc.decimals)
  }
  if (amountRaw === null || amountRaw <= 0n) throw new PlanError('bad_amount', 'amount must be a positive integer within u64')
  const floor = r.floorUsd === undefined ? price * 0.7 : num(r.floorUsd)
  if (floor === null || floor <= 0) throw new PlanError('bad_floor', 'floorUsd must be > 0')
  const now = d.now()
  const q = await (d.quote ?? ((m, raw) => quoteSell(m, raw)))(r.mint, amountRaw).catch((e: Error) => {
    throw new PlanError('quote_failed', `one-shot reference quote failed: ${e.message}`)
  })
  const spotUsd = rawToTokens(amountRaw, mc.decimals) * price
  const row: Omit<PlanRow, 'id'> = {
    mint: r.mint,
    symbol: tok.symbol,
    pool: pool?.address ?? '',
    pool_name: pool ? `${pool.name} (deepest of the token's pools; flow is read across all pools)` : 'all pools',
    decimals: mc.decimals,
    token_program: mc.program,
    mode: r.mode ?? 'shadow',
    status: 'active',
    amount_raw: amountRaw.toString(),
    remaining_raw: amountRaw.toString(),
    floor_usd: floor,
    participation,
    max_impact: maxImpact,
    start_ms: now,
    deadline_ms: now + hours * 3_600_000,
    tick_ms: (r.tickMinutes ?? 5) * 60_000,
    min_slice_usd: r.minSliceUsd ?? 1,
    created_ms: now,
    start_price_usd: price,
    start_liquidity_usd: tok.liquidityUsd,
    oneshot_json: JSON.stringify({ at: now, spotUsd, outUsd: q.outUsd, impact: q.impact, source: 'Jupiter quote, full amount, one sell' }),
    final_json: null,
    label: r.label ?? '',
    wave: r.wave ?? 1,
    rule: RULE_VERSION,
    invalid_reason: null,
    owner_hash: r.ownerHash ?? null,
  }
  const id = d.store.insertPlan(row)
  return d.store.plan(id)!
}
