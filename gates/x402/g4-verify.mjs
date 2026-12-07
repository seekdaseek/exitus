const sig = process.argv[2]
const rpc = (m, p) => fetch('https://api.mainnet-beta.solana.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: m, params: p }) }).then((r) => r.json())
const t = (await rpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }])).result
console.log('found', !!t, 'err', JSON.stringify(t?.meta?.err), 'feePayer', t?.transaction?.message?.accountKeys?.[0]?.pubkey, 'time', t?.blockTime && new Date(t.blockTime * 1000).toISOString())
const bal = await rpc('getTokenAccountsByOwner', ['HapZ32zQLrauDbgNG623P2shxn3qh3maZfTb9tDX2atb', { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }, { encoding: 'jsonParsed' }])
console.log('usdc left', bal.result.value.map((a) => a.account.data.parsed.info.tokenAmount.uiAmountString))
