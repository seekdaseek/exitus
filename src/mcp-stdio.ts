/**
 * exitus MCP over stdio (newline-delimited JSON-RPC). A thin bridge: the tools call the REST API of a running exitus
 * (EXITUS_API, default https://exitus.ochinimus.app), so it needs no key and runs no ticks of its own.
 *   claude mcp add exitus -- node dist/mcp-stdio.js
 * Shadow mode only: nothing here signs anything. stdout carries protocol messages only; logs go to stderr.
 */
import readline from 'node:readline'
import { handleRpc, type Backend } from './mcp.js'

const BASE = (process.env.EXITUS_API ?? 'https://exitus.ochinimus.app').replace(/\/$/, '')

async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  const r = await fetch(BASE + path, {
    method,
    headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  })
  const j = (await r.json().catch(() => ({}))) as { error?: string; code?: string; details?: Record<string, unknown> }
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'request failed'), { code: j.code ?? String(r.status), details: j.details ?? {} })
  return j
}

export const restBackend: Backend = {
  planExit: (a) => call('POST', '/api/plans', a),
  runStatus: (id) => call('GET', `/api/runs/${id}?limit=12`),
  cancelExit: (id, token) => call('POST', `/api/runs/${id}/cancel`, { cancel_token: token }),
}

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  void (async () => {
    let msg: unknown
    try {
      msg = JSON.parse(line)
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n')
      return
    }
    const out = Array.isArray(msg) ? (await Promise.all(msg.map((m) => handleRpc(m, restBackend)))).filter((x) => x !== null) : await handleRpc(msg, restBackend)
    if (out && (!Array.isArray(out) || out.length)) process.stdout.write(JSON.stringify(out) + '\n')
  })()
})
console.error(`exitus mcp (stdio) -> ${BASE}`)
