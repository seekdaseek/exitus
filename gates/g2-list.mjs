// Gate 2a: list candidate Solana pools with liquidity + 24h volume. Key read from env file, never printed.
import fs from 'node:fs'
const env = Object.fromEntries(fs.readFileSync('/opt/acervus/.env','utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]))
const key = env.COINGECKO_API_KEY
const get = async (p) => { const r = await fetch('https://pro-api.coingecko.com/api/v3'+p,{headers:{accept:'application/json','x-cg-pro-api-key':key}}); const t = await r.text(); return {status:r.status, body:(()=>{try{return JSON.parse(t)}catch{return t.slice(0,200)}})()} }
console.log('key len', key?.length)
for (const p of ['/onchain/networks/solana/trending_pools?page=1&duration=24h','/onchain/networks/solana/new_pools?page=1','/onchain/networks/solana/pools?page=2']) {
  const r = await get(p); console.log(p, r.status)
  for (const d of (r.body.data||[])) { const a=d.attributes; console.log(' ', d.id.replace('solana_',''), a.name, 'liq', Math.round(+a.reserve_in_usd), 'vol24', Math.round(+a.volume_usd?.h24), 'dex', d.relationships?.dex?.data?.id, 'base', d.relationships?.base_token?.data?.id?.replace('solana_','')) }
}
