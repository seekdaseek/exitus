import fs from 'node:fs'
const env = Object.fromEntries(fs.readFileSync('/opt/acervus/.env','utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]))
const key = env.COINGECKO_API_KEY
const cg = async (p) => (await fetch('https://pro-api.coingecko.com/api/v3'+p,{headers:{accept:'application/json','x-cg-pro-api-key':key}})).json()
const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const pools = {shallow:'8XCYgR5xjribxgmvmLeGD6xtKXwLHfVE9A9bYcJSQUHa', mid:'CN5L4sc6NJEHYGcLX2Rdz9qk4FgTdphJVLWgjNGGovYQ', deep:'AfrddTGYwCVEQB1gxCAhR8i48o6qtxYqksdVkeLudEhg'}
const out=[]
for (const [name,pool] of Object.entries(pools)) {
  const p = await cg(`/onchain/networks/solana/pools/${pool}?include=base_token`)
  const mint = p.data.relationships.base_token.data.id.replace('solana_','')
  const price = +p.data.attributes.base_token_price_usd
  const tok = await cg(`/onchain/networks/solana/tokens/${mint}`)
  const dec = tok.data.attributes.decimals, sym = tok.data.attributes.symbol
  for (const usd of [50,500,2000,10000,25000]) {
    const raw = BigInt(Math.floor(usd/price*10**dec))
    const t0=Date.now()
    const r = await fetch(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${mint}&outputMint=${USDC}&amount=${raw}&slippageBps=100`)
    const q = await r.json()
    const row = {tier:name,sym,usd,status:r.status,ms:Date.now()-t0}
    if (r.status===200) { const outUsd=+q.outAmount/1e6; Object.assign(row,{inAmount:q.inAmount,outUsd,priceImpactPct:q.priceImpactPct,realisedVsCgPct:+(((outUsd/usd)-1)*100).toFixed(2),routeHops:q.routePlan.length,venues:[...new Set(q.routePlan.map(x=>x.swapInfo.label))].join('+'),hasKeys:Object.keys(q).join(',')}) } else row.err=JSON.stringify(q).slice(0,200)
    out.push(row); await new Promise(r=>setTimeout(r,400))
  }
}
console.log(JSON.stringify(out))
