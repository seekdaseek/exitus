/** HTTP surface: read API, shadow-only plan creation, cancel, the static page, and POST /mcp. */
import http from 'node:http'
import fs from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import type { Coingecko } from './cg.js'
import { ATTRIBUTION } from './cg.js'
import { createPlan, PlanError } from './plan.js'
import { runView, trackView } from './views.js'
import { handleRpc, type Backend } from './mcp.js'
import { num } from './num.js'
import { looksLikeMint, pickToken, rankCandidates, resolvedView, ResolveError } from './resolve.js'
import type { Store } from './store.js'

/** F2: stated near the plan form, in the plan response and in the MCP tool description */
export const TRADE_OFF = 'exitus cuts impact cost; it does not protect you from the price falling while it waits, so the floor matters.'
export const LIMITS = { minUsd: 50, maxUsd: 250_000, maxHours: 72, maxUserPlans: 8, perIpActive: 2, perIpPerHour: 4, searchesPerIpPerHour: 20 }
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export interface ApiDeps {
  store: Store
  cg: (Pick<Coingecko, 'tokenData' | 'deepestPool'> & Partial<Pick<Coingecko, 'searchPools'>>) | null
  now: () => number
  health: () => unknown
  publicDir: URL
  baseUrl: string
  mintCheck?: Parameters<typeof createPlan>[0]['mintCheck']
  quote?: Parameters<typeof createPlan>[0]['quote']
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

/**
 * F4: the default deadline comes from the backtest (docs/backtest/BACKTEST.md). At $10k and $25k a 72 h deadline beat 24 h
 * (median gain +1.9% vs +1.3% and +4.1% vs +2.8%, fewer losing cases, much more of the position sold); at $2k they tie.
 * The backtest has no size between $2k and $10k: $5k is where this default switches, a judgement, not a measurement.
 */
export const defaultHours = (usd: number): number => (usd >= 5000 ? 72 : 24)

const STATIC: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/backtest/BACKTEST.md': ['backtest/BACKTEST.md', 'text/plain; charset=utf-8'],
  '/backtest/summary.json': ['backtest/summary.json', 'application/json'],
  '/backtest/pools.json': ['backtest/pools.json', 'application/json'],
  '/backtest/cases.csv.gz': ['backtest/cases.csv.gz', 'application/gzip'],
  '/backtest/losing-cases.csv.gz': ['backtest/losing-cases.csv.gz', 'application/gzip'],
}

export function makeApi(d: ApiDeps) {
  const hits = new Map<string, number[]>()
  const ipPlans = new Map<string, number[]>()
  const searches = new Map<string, number[]>()

  const createPublic = async (a: Record<string, unknown>, ip: string) => {
    if (!d.cg) throw new ApiError(503, 'not_ready', 'server has no CoinGecko key configured')
    const now = d.now()
    const usd = num(a.amount_usd ?? a.amountUsd)
    if (usd === null || usd < LIMITS.minUsd || usd > LIMITS.maxUsd) throw new ApiError(400, 'bad_amount', `amount_usd must be between ${LIMITS.minUsd} and ${LIMITS.maxUsd}`)
    const hours = a.hours === undefined ? defaultHours(usd) : num(a.hours)
    if (hours === null || hours < 1 || hours > LIMITS.maxHours) throw new ApiError(400, 'bad_deadline', `hours must be between 1 and ${LIMITS.maxHours}`)
    const floorPct = a.floor_pct === undefined ? 70 : num(a.floor_pct)
    if (floorPct === null || floorPct < 1 || floorPct > 99) throw new ApiError(400, 'bad_floor', 'floor_pct must be between 1 and 99')
    const participation = a.participation === undefined ? 0.1 : num(a.participation)
    if (participation === null || participation <= 0 || participation > 0.5) throw new ApiError(400, 'bad_participation', 'participation must be in (0, 0.5]')
    const maxLoss = a.max_loss === undefined ? 0.01 : num(a.max_loss)
    if (maxLoss === null || maxLoss <= 0 || maxLoss > 0.1) throw new ApiError(400, 'bad_impact', 'max_loss is a fraction in (0, 0.1]: 0.01 means 1 percent')
    const given = typeof a.mint === 'string' ? a.mint.trim() : typeof a.token === 'string' ? a.token.trim() : ''
    if (!given) throw new ApiError(400, 'bad_mint', 'mint is required: a Solana mint address, or a ticker or name such as STONK')
    // checked before any limiter or CoinGecko call: a mint is 32 to 44 characters, a ticker or name is short text without control characters
    if (given.length > 64 || /[\u0000-\u001f\u007f]/.test(given)) throw new ApiError(400, 'bad_mint', 'mint must be at most 64 characters of plain text: a Solana mint address, or a ticker or name')
    // abuse limits: each plan costs CoinGecko and Jupiter calls every 5 minutes
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000)
    if (recent.length >= LIMITS.perIpPerHour) throw new ApiError(429, 'rate_limited', `at most ${LIMITS.perIpPerHour} plans per hour`)
    const mine = (ipPlans.get(ip) ?? []).filter((id) => d.store.plan(id)?.status === 'active')
    if (mine.length >= LIMITS.perIpActive) throw new ApiError(429, 'too_many_active', `at most ${LIMITS.perIpActive} running plans per visitor`)
    if (d.store.activeUserPlans() >= LIMITS.maxUserPlans) throw new ApiError(429, 'capacity', `the page runs at most ${LIMITS.maxUserPlans} visitor plans at once; try again when one finishes`)
    // a ticker or name is resolved through CoinGecko onchain search; each search is a CoinGecko call, so it has its own cap
    let mint = given
    let resolved: ReturnType<typeof resolvedView> | null = null
    if (!looksLikeMint(given)) {
      const tries = (searches.get(ip) ?? []).filter((t) => now - t < 3_600_000)
      if (tries.length >= LIMITS.searchesPerIpPerHour) throw new ApiError(429, 'rate_limited', `at most ${LIMITS.searchesPerIpPerHour} ticker lookups per hour; give the mint address instead`)
      searches.set(ip, [...tries, now])
      if (!d.cg.searchPools) throw new ApiError(501, 'resolve_unavailable', 'ticker lookup is not available here; give the mint address')
      const found = await d.cg.searchPools(given).catch((e: Error) => {
        throw new ApiError(502, 'data_unavailable:coingecko_search', e.message)
      })
      try {
        const c = pickToken(given, rankCandidates(found, given))
        mint = c.mint
        resolved = resolvedView(c, given)
      } catch (e) {
        if (e instanceof ResolveError) throw new ApiError(e.code === 'ambiguous' ? 409 : 404, e.code, e.message, e.details)
        throw e
      }
    }
    hits.set(ip, [...recent, now])
    const tok = await d.cg.tokenData(mint).catch((e: Error) => {
      // CoinGecko answering 404 for this mint means it does not know the token: that is the caller's input, not an outage
      if ((e as { status?: number }).status === 404) throw new ApiError(404, 'token_not_found', `CoinGecko has no onchain data for mint ${mint}. Check the address, or give a ticker or name.`)
      throw new ApiError(502, 'data_unavailable:coingecko_price', e.message)
    })
    const token = randomBytes(18).toString('base64url')
    try {
      const p = await createPlan(
        { cg: d.cg, store: d.store, now: d.now, mintCheck: d.mintCheck, quote: d.quote },
        { mint, amountUsd: usd, hours, floorUsd: (tok.priceUsd * floorPct) / 100, participation, maxImpact: maxLoss, label: 'visitor plan', wave: 0, mode: 'shadow', ownerHash: sha(token), overrideOneshot: a.override_oneshot === true ? 'visitor override' : undefined },
      )
      ipPlans.set(ip, [...mine, p.id])
      const one = JSON.parse(p.oneshot_json) as { spotUsd: number; outUsd: number; impact: number; lossVsRef: number; lossVsSpot: number }
      return {
        id: p.id,
        symbol: p.symbol,
        token: { name: tok.name, symbol: tok.symbol, mint, resolved_from: resolved ? given : null, ...(resolved ? { liquidity_usd: resolved.liquidity_usd, how: resolved.note } : {}) },
        mode: 'shadow',
        note: 'SHADOW MODE: nothing is signed or sold. Slices are filled at each tick\'s Jupiter quote, which assumes our sells do not change other buyers\' behaviour.',
        cancel_token: token,
        cancel_token_note: 'shown once; needed to cancel this run',
        url: `${d.baseUrl}/#run-${p.id}`,
        deadline: new Date(p.deadline_ms).toISOString(),
        rules: { participation, max_loss: maxLoss, floor_usd: p.floor_usd, tick_minutes: p.tick_ms / 60_000 },
        trade_off: TRADE_OFF,
        hours_note: a.hours === undefined ? `deadline defaulted to ${hours} h for a $${Math.round(usd)} position (backtest: 72 h beat 24 h from $10k up, they tie at $2k)` : undefined,
        oneshot_override: p.oneshot_override ?? undefined,
        one_shot_reference: { position_spot_usd: one.spotUsd, quoted_out_usd: one.outUsd, price_impact: one.impact, loss_vs_reference: one.lossVsRef, loss_vs_spot: one.lossVsSpot, source: 'Jupiter quote of the whole position at start' },
        attribution: ATTRIBUTION,
      }
    } catch (e) {
      if (e instanceof PlanError) {
        const token = { name: tok.name, symbol: tok.symbol, mint, resolved_from: resolved ? given : null }
        throw new ApiError(e.code === 'oneshot_is_fine' ? 409 : 400, e.code, `Token ${tok.name} (${tok.symbol}), mint ${mint}. ${e.message}`, { ...e.details, token })
      }
      throw new ApiError(502, 'create_failed', (e as Error).message)
    }
  }

  const status = (id: number) => {
    const v = runView(d.store, id, 12)
    if (!v) throw new ApiError(404, 'no_such_run', 'no such run')
    return { ...v, attribution: ATTRIBUTION, mode_note: 'Shadow mode: nothing is signed. Loss is shown vs the $1 Jupiter reference (enforced) and vs CoinGecko spot.' }
  }

  const cancel = (id: number, token: string) => {
    const p = d.store.plan(id)
    if (!p) throw new ApiError(404, 'no_such_run', 'no such run')
    if (!p.owner_hash) throw new ApiError(403, 'not_cancellable', 'this run has no cancel token; wave runs are cancelled by the operator only')
    if (sha(token) !== p.owner_hash) throw new ApiError(403, 'bad_token', 'cancel token does not match')
    if (p.status !== 'active') return { id, status: p.status, note: 'already not running' }
    const v = runView(d.store, id, 1)
    d.store.finish(id, 'cancelled', v?.report ?? null)
    return { id, status: 'cancelled', report: v?.report }
  }

  const backend = (ip: string): Backend => ({
    planExit: (a) => createPublic(a, ip),
    runStatus: async (id) => status(id),
    cancelExit: async (id, t) => cancel(id, t),
  })

  const send = (res: http.ServerResponse, code: number, body: unknown, extra: Record<string, string> = {}) => {
    res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', ...extra })
    res.end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)))
  }
  const readBody = (req: http.IncomingMessage): Promise<string> =>
    new Promise((resolve, reject) => {
      let n = 0
      let over = false
      const parts: Buffer[] = []
      req.on('data', (c: Buffer) => {
        n += c.length
        if (over) return
        if (n > 8192) {
          // answer 413 first, then drop the connection (destroying here would cut the answer off)
          over = true
          parts.length = 0
          reject(new ApiError(413, 'too_large', 'body over 8 KB'))
        } else parts.push(c)
      })
      req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
      req.on('error', reject)
    })
  const parseJson = (s: string): Record<string, unknown> => {
    try {
      const j = JSON.parse(s || '{}')
      if (j && typeof j === 'object' && !Array.isArray(j)) return j as Record<string, unknown>
    } catch {
      /* fallthrough */
    }
    throw new ApiError(400, 'bad_json', 'body must be a JSON object')
  }

  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const ip = (req.headers['cf-connecting-ip'] as string | undefined) ?? req.socket.remoteAddress ?? 'unknown'
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, mcp-protocol-version, mcp-session-id' })
        return void res.end()
      }
      if (req.method === 'GET' && STATIC[u.pathname]) {
        const [file, type] = STATIC[u.pathname]!
        let buf: Buffer
        try {
          buf = fs.readFileSync(new URL(file, d.publicDir))
        } catch {
          return send(res, 404, { error: 'not found' })
        }
        res.writeHead(200, {
          'content-type': type,
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'referrer-policy': 'no-referrer',
        })
        return void res.end(buf)
      }
      if (req.method === 'GET' && u.pathname === '/api/health') return send(res, 200, d.health())
      if (req.method === 'GET' && u.pathname === '/api/runs')
        return send(res, 200, { runs: d.store.plans().map((p) => ({ id: p.id, symbol: p.symbol, mode: p.mode, status: p.status, label: p.label, wave: p.wave, rule: p.rule, invalid: p.rule < 2, deadline: p.deadline_ms })), attribution: ATTRIBUTION })
      if (req.method === 'GET' && u.pathname === '/api/track') return send(res, 200, { ...trackView(d.store), attribution: ATTRIBUTION, limits: LIMITS })
      const m = u.pathname.match(/^\/api\/runs\/(\d+)$/)
      if (req.method === 'GET' && m) {
        const v = runView(d.store, Number(m[1]), Math.min(500, Number(u.searchParams.get('limit') ?? 60)), Number(u.searchParams.get('offset') ?? 0))
        if (!v) return send(res, 404, { error: 'no such run' })
        return send(res, 200, { ...v, attribution: ATTRIBUTION })
      }
      if (req.method === 'POST' && u.pathname === '/api/plans') return send(res, 201, await createPublic(parseJson(await readBody(req)), ip))
      const c = u.pathname.match(/^\/api\/runs\/(\d+)\/cancel$/)
      if (req.method === 'POST' && c) {
        const b = parseJson(await readBody(req))
        return send(res, 200, cancel(Number(c[1]), typeof b.cancel_token === 'string' ? b.cancel_token : typeof b.token === 'string' ? b.token : ''))
      }
      if (u.pathname === '/mcp') {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST JSON-RPC to /mcp' }, { allow: 'POST' })
        let msg: unknown
        try {
          msg = JSON.parse(await readBody(req))
        } catch (e) {
          if (e instanceof ApiError) throw e
          return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
        }
        const be = backend(ip)
        if (Array.isArray(msg)) {
          const out = (await Promise.all(msg.map((x) => handleRpc(x, be)))).filter((x) => x !== null)
          return out.length ? send(res, 200, out) : void res.writeHead(202).end()
        }
        const out = await handleRpc(msg, be)
        return out ? send(res, 200, out) : void res.writeHead(202).end()
      }
      return send(res, 404, { error: 'not found' })
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 413) res.once('finish', () => req.destroy())
        return send(res, e.status, { error: e.message, code: e.code, ...(Object.keys(e.details).length ? { details: e.details } : {}) }, e.status === 413 ? { connection: 'close' } : {})
      }
      console.error('api', (e as Error).message)
      return send(res, 500, { error: 'internal error' })
    }
  }
}
