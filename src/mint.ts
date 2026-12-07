/**
 * Which mints exitus will act on. Tested on a real program (docs/localnet-mainnet-clone.txt): SPL Token mints and
 * Token-2022 mints whose only extensions are metadata ones (what pump.fun mints carry). Every other Token-2022
 * extension (transfer hook, transfer fee, permanent delegate, non-transferable, pausable, confidential, interest,
 * scaled amount, default state...) changes what a pull or a swap does and is REFUSED, with the extension named.
 */
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const SUPPORTED_EXTENSIONS = new Set(['metadataPointer', 'tokenMetadata', 'groupPointer', 'tokenGroup', 'groupMemberPointer', 'tokenGroupMember'])

export interface MintCheck {
  ok: boolean
  reason: string | null
  program: string | null
  decimals: number | null
  extensions: string[]
  freezeAuthority: boolean
  mintAuthority: boolean
}

export function checkMint(value: unknown): MintCheck {
  const bad = (reason: string, program: string | null = null, extensions: string[] = []): MintCheck => ({ ok: false, reason, program, decimals: null, extensions, freezeAuthority: false, mintAuthority: false })
  const v = value as { owner?: string; data?: { parsed?: { type?: string; info?: Record<string, unknown> } } } | null
  if (!v || typeof v.owner !== 'string') return bad('mint_not_found')
  if (v.owner !== TOKEN_PROGRAM && v.owner !== TOKEN_2022_PROGRAM) return bad('not_a_token_mint', v.owner)
  const p = v.data?.parsed
  if (p?.type !== 'mint' || !p.info) return bad('not_a_token_mint', v.owner)
  const dec = p.info.decimals
  if (typeof dec !== 'number' || !Number.isInteger(dec) || dec < 0 || dec > 12) return bad('bad_decimals', v.owner)
  const exts = Array.isArray(p.info.extensions) ? (p.info.extensions as Array<{ extension?: string }>).map((e) => String(e.extension)) : []
  if (v.owner === TOKEN_PROGRAM && exts.length) return bad('not_a_token_mint', v.owner, exts)
  const unsupported = exts.filter((e) => !SUPPORTED_EXTENSIONS.has(e))
  if (unsupported.length) return bad(`unsupported_mint_extension:${unsupported.join(',')}`, v.owner, exts)
  return {
    ok: true,
    reason: null,
    program: v.owner,
    decimals: dec,
    extensions: exts,
    freezeAuthority: p.info.freezeAuthority != null,
    mintAuthority: p.info.mintAuthority != null,
  }
}

export async function fetchMint(mint: string, rpcUrl = 'https://api.mainnet-beta.solana.com', f: typeof fetch = fetch): Promise<MintCheck> {
  const r = await f(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [mint, { encoding: 'jsonParsed' }] }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!r.ok) throw new Error(`rpc ${r.status}`)
  const j = (await r.json()) as { result?: { value?: unknown } }
  return checkMint(j.result?.value ?? null)
}
