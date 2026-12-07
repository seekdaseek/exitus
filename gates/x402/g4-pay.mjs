// Gate 4: ONE paid CoinGecko x402 call on Solana from the fresh agent wallet (never cj7, never main custody).
// The key file is read here and never printed. Hard cap: the client refuses anything over $0.01.
// SAFE BY DEFAULT: without --pay this is a dry run (unpaid request, prints what WOULD be paid, signs nothing).
// Lesson 7 Dec: `node g4-pay.mjs | head -0` still ran the whole script and paid twice. Piping never stops a script.
import fs from 'node:fs'
import { x402Client, wrapFetchWithPayment } from '@x402/fetch'
import { registerExactSvmScheme } from '@x402/svm/exact/client'
import { createKeyPairSignerFromBytes } from '@solana/kit'

const PAY = process.argv.includes('--pay')
const url = 'https://pro-api.coingecko.com/api/v3/x402/onchain/simple/networks/solana/token_price/Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk'
if (!PAY) {
  const r = await fetch(url)
  const h = r.headers.get('payment-required')
  const req = h ? JSON.parse(Buffer.from(h, 'base64').toString()) : null
  const sol = req?.accepts?.find((a) => String(a.network).startsWith('solana:'))
  console.log('DRY RUN, nothing signed, nothing paid. status', r.status, 'would pay', JSON.stringify(sol && { network: sol.network, amount: sol.amount, asset: sol.asset, payTo: sol.payTo }))
  console.log('to spend $0.005 run: node g4-pay.mjs --pay')
  process.exit(0)
}
const bytes = new Uint8Array(JSON.parse(fs.readFileSync('/Volumes/D/_keys/exitus/agent-wallet.json', 'utf8')))
const signer = await createKeyPairSignerFromBytes(bytes)
if (signer.address !== 'HapZ32zQLrauDbgNG623P2shxn3qh3maZfTb9tDX2atb') throw new Error('wrong wallet, refusing')

const client = new x402Client()
registerExactSvmScheme(client, { signer })
let quoted = null
client.onBeforePaymentCreation?.(async (ctx) => {
  const a = ctx.selectedRequirements ?? ctx.paymentRequirements
  quoted = a
  const amt = BigInt(a.amount ?? a.maxAmountRequired ?? '0')
  if (amt > 10000n) return { abort: true, reason: 'over $0.01 cap' }
})
const pay = wrapFetchWithPayment(fetch, client)
const r = await pay(url)
console.log('status', r.status)
const hdrs = {}
for (const [k, v] of r.headers) if (/payment|x402|settle/i.test(k)) hdrs[k] = v.length > 200 ? v.slice(0, 200) + `...(${v.length})` : v
console.log('payment headers', JSON.stringify(hdrs))
console.log('body', (await r.text()).slice(0, 400))
if (quoted) console.log('paid requirement', JSON.stringify({ network: quoted.network, amount: quoted.amount, asset: quoted.asset, payTo: quoted.payTo }))
