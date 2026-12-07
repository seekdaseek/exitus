import { generateKeyPairSigner } from '@solana/kit'
import fs from 'node:fs'
const f='/Volumes/D/_keys/exitus/agent-wallet.json'
if (fs.existsSync(f)) { console.log('exists, not overwriting'); process.exit(0) }
const s = await generateKeyPairSigner(true)
const raw = new Uint8Array(await crypto.subtle.exportKey('pkcs8', s.keyPair.privateKey))
const seed = raw.slice(-32), pub = new Uint8Array(await crypto.subtle.exportKey('raw', s.keyPair.publicKey))
fs.writeFileSync(f, JSON.stringify([...seed, ...pub]), {mode:0o600})
console.log('address', s.address)
