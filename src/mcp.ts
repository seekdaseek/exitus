/**
 * A small MCP server core (JSON-RPC 2.0): initialize, ping, tools/list, tools/call. No dependency.
 * Used by the HTTP route POST /mcp (backend = this process) and by the stdio bridge (backend = the REST API).
 * Tools: plan_exit (shadow only), run_status, cancel_exit. Nothing here can sign or send anything.
 */
import { ATTRIBUTION } from './cg.js'

export const SERVER_INFO = { name: 'exitus', version: '0.2.0' }
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

/** Decisions about the position or the token. These are valid answers (isError false). Everything else (bad input, rate limits, upstream down, internal) stays an error. */
const REFUSALS = new Set(['oneshot_is_fine', 'ambiguous', 'token_not_found', 'mint_not_found', 'not_a_token_mint', 'bad_decimals', 'decimals_mismatch'])
export const isRefusal = (c: unknown): boolean => typeof c === 'string' && (REFUSALS.has(c) || c.startsWith('unsupported_mint_extension'))
const refusalFields = (d: Record<string, unknown>) => ({
  ...(d.token ? { token: d.token } : {}),
  ...(d.oneShotLossVsRef !== undefined ? { one_shot_loss_vs_reference: d.oneShotLossVsRef, one_shot_loss_vs_spot: d.oneShotLossVsSpot, per_slice_limit: d.perSliceLimit, one_shot_quoted_out_usd: d.oneShotQuotedOutUsd, position_spot_usd: d.positionSpotUsd } : {}),
})

export interface Backend {
  planExit(args: Record<string, unknown>): Promise<unknown>
  runStatus(id: number): Promise<unknown>
  cancelExit(id: number, token: string): Promise<unknown>
}

export const TOOLS = [
  {
    name: 'plan_exit',
    description:
      'Plan a gradual exit of a Solana token position in SHADOW MODE: nothing is signed or sold. Every 5 minutes the run reads the token\'s real buy flow from CoinGecko and "sells" at most a share (default 10%) of the buys observed since the previous tick, at that tick\'s Jupiter quote, never past a realised-loss limit (default 1%) and never under a price floor. Result field decision is planned (a run was created) or refused (reason, message, token, and for oneshot_is_fine both loss numbers); a refusal is a normal answer, not an error: tell the user what it says. isError is only for bad input, rate limits, upstream outages and internal faults. It refuses on stale or failed data and names the failed call; at the deadline it stops and reports the unsold remainder. Returns the resolved token (name, mint), the run id, a cancel token (shown once) and the one-shot quote for comparison. Token-2022 mints with extensions other than metadata are refused. TRADE-OFF: exitus cuts impact cost; it does not protect you from the price falling while it waits, so the floor matters. If one sale of the whole position already loses no more than the per-slice limit, it refuses with oneshot_is_fine and tells you to sell now (both loss numbers are in the answer); override_oneshot=true starts the run anyway and the override is logged.',
    inputSchema: {
      type: 'object',
      properties: {
        mint: { type: 'string', description: 'Solana token: the mint address (base58), OR a ticker or name such as STONK. A ticker is resolved with CoinGecko onchain search to the deepest-liquidity token with real trading; if two matches are within 3x of each other in liquidity it refuses with code ambiguous and the top 3 (name, mint, liquidity) so you can choose a mint. The reply always names the resolved token and mint: check them.' },
        amount_usd: { type: 'number', description: 'Position size in USD at the current price, 50 to 250000' },
        hours: { type: 'number', description: 'Deadline in hours, 1 to 72. Default 72 for positions of $5,000 or more, else 24: in the backtest 72 h beat 24 h at $10k and $25k and tied at $2k.' },
        override_oneshot: { type: 'boolean', description: 'Start a shadow run even though one sale already quotes a loss within the per-slice limit (logged)' },
        floor_pct: { type: 'number', description: 'Never sell under this percent of the start price, 1 to 99 (default 70)' },
        participation: { type: 'number', description: 'Share of observed buy volume per tick, 0 < p <= 0.5 (default 0.1)' },
        max_loss: { type: 'number', description: 'Realised-loss limit per slice as a FRACTION: 0.01 = 1 percent (default 0.01, max 0.1)' },
      },
      required: ['mint', 'amount_usd'],
      additionalProperties: false,
    },
  },
  {
    name: 'run_status',
    description: 'Status of a run: state, sold vs allowed per tick, the one-shot comparison, loss vs the $1 Jupiter reference and vs CoinGecko spot, refusals with reasons. Data provided by CoinGecko (https://www.coingecko.com).',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', description: 'run id from plan_exit' } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'cancel_exit',
    description: 'Cancel a run made with plan_exit. Needs the cancel token plan_exit returned. Wave runs cannot be cancelled this way.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, cancel_token: { type: 'string' } }, required: ['id', 'cancel_token'], additionalProperties: false },
  },
] as const

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }
const err = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
const ok = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result })

const asInt = (x: unknown): number | null => (typeof x === 'number' && Number.isInteger(x) && x > 0 ? x : null)

/** Returns the response object, or null for a notification (no response is sent). */
export async function handleRpc(msg: unknown, backend: Backend): Promise<object | null> {
  const m = msg as Rpc
  if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err((m as Rpc | null)?.id, -32600, 'invalid request')
  const isNote = m.id === undefined
  const p = (m.params ?? {}) as Record<string, unknown>
  try {
    switch (m.method) {
      case 'initialize': {
        const want = typeof p.protocolVersion === 'string' ? p.protocolVersion : ''
        return ok(m.id, {
          protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: 'exitus plans gradual exits in SHADOW MODE: nothing is signed. Data provided by CoinGecko (https://www.coingecko.com); quotes by Jupiter.',
        })
      }
      case 'ping':
        return isNote ? null : ok(m.id, {})
      case 'tools/list':
        return ok(m.id, { tools: TOOLS })
      case 'tools/call': {
        const name = p.name
        const a = (p.arguments ?? {}) as Record<string, unknown>
        const text = (o: unknown, isError = false) => ok(m.id, { content: [{ type: 'text', text: JSON.stringify(o && typeof o === 'object' && !Array.isArray(o) ? { attribution: ATTRIBUTION, ...(o as object) } : o, null, 1) }], isError })
        try {
          if (name === 'plan_exit') return text({ decision: 'planned', ...((await backend.planExit(a)) as object) })
          if (name === 'run_status') {
            const id = asInt(a.id)
            if (id === null) return text({ error: 'id must be a positive integer' }, true)
            return text(await backend.runStatus(id))
          }
          if (name === 'cancel_exit') {
            const id = asInt(a.id)
            if (id === null || typeof a.cancel_token !== 'string') return text({ error: 'id and cancel_token are required' }, true)
            return text(await backend.cancelExit(id, a.cancel_token))
          }
          return err(m.id, -32602, `unknown tool ${String(name)}`)
        } catch (e) {
          const c = (e as { code?: unknown }).code
          if (name === 'plan_exit' && isRefusal(c)) {
            // a refusal is an answer, not a fault: normal result, same fields every time
            const d = ((e as { details?: Record<string, unknown> }).details ?? {}) as Record<string, unknown>
            return text({ decision: 'refused', reason: c, message: (e as Error).message, ...refusalFields(d), details: d })
          }
          return text({ error: (typeof c === 'string' ? c + ': ' : '') + (e as Error).message }, true)
        }
      }
      default:
        if (isNote) return null // notifications/initialized and friends
        return err(m.id, -32601, `method not found: ${m.method}`)
    }
  } catch (e) {
    return err(m.id, -32603, (e as Error).message)
  }
}
