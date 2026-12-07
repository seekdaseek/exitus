import fs from 'node:fs'
const env = Object.fromEntries(fs.readFileSync('/opt/acervus/.env','utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]))
const key = env.COINGECKO_API_KEY
const get = async (p) => { const r = await fetch('https://pro-api.coingecko.com/api/v3'+p,{headers:{accept:'application/json','x-cg-pro-api-key':key}}); const t = await r.text(); let b; try{b=JSON.parse(t)}catch{b=t.slice(0,200)}; return {status:r.status, headers:{rl:r.headers.get('x-ratelimit-remaining')||null}, body:b} }
const pools = {shallow:'8XCYgR5xjribxgmvmLeGD6xtKXwLHfVE9A9bYcJSQUHa', mid:'CN5L4sc6NJEHYGcLX2Rdz9qk4FgTdphJVLWgjNGGovYQ', deep:'AfrddTGYwCVEQB1gxCAhR8i48o6qtxYqksdVkeLudEhg'}
const out = {}
for (const [name,addr] of Object.entries(pools)) {
  const pr = await get(`/onchain/networks/solana/pools/${addr}?include=base_token`)
  const a = pr.body.data.attributes
  const tr = await get(`/onchain/networks/solana/pools/${addr}/trades`)
  const trades = (tr.body.data||[]).map(d=>d.attributes)
  const now = Date.now()
  const ts = trades.map(t=>Date.parse(t.block_timestamp))
  const hr = trades.filter(t=>now-Date.parse(t.block_timestamp)<=3600e3)
  const sumKind = (arr,k)=>arr.filter(t=>t.kind===k).reduce((s,t)=>s+(+t.volume_in_usd||0),0)
  const oh = await get(`/onchain/networks/solana/pools/${addr}/ohlcv/hour?aggregate=1&limit=24&currency=usd&token=base`)
  const rows = oh.body.data?.attributes?.ohlcv_list||[]
  out[name]={pool:addr, name:a.name, liq:+a.reserve_in_usd, h1:{vol:a.volume_usd.h1, txns:a.transactions.h1}, h24vol:a.volume_usd.h24,
    poolFields:Object.keys(a).join(','),
    tradesStatus:tr.status, nTrades:trades.length, tradeFields:trades[0]?Object.keys(trades[0]).join(','):null,
    sample: trades[0]?{kind:trades[0].kind, volume_in_usd:trades[0].volume_in_usd, price_to_in_usd:trades[0].price_to_in_usd, price_from_in_usd:trades[0].price_from_in_usd, ts:trades[0].block_timestamp, from:trades[0].from_token_amount, to:trades[0].to_token_amount}:null,
    tradesSpanMin: ts.length?Math.round((Math.max(...ts)-Math.min(...ts))/60e3):null, oldestAgeMin: ts.length?Math.round((now-Math.min(...ts))/60e3):null, newestAgeMin: ts.length?Math.round((now-Math.max(...ts))/60e3):null,
    last1h:{n:hr.length, buyUsd:Math.round(sumKind(hr,'buy')), sellUsd:Math.round(sumKind(hr,'sell'))},
    allTrades:{buyUsd:Math.round(sumKind(trades,'buy')), sellUsd:Math.round(sumKind(trades,'sell'))},
    ohlcvStatus:oh.status, ohlcvRows:rows.length, ohlcvLast3:rows.slice(0,3).map(r=>({t:new Date(r[0]*1000).toISOString(),o:r[1],h:r[2],l:r[3],c:r[4],v:r[5]})), ohlcvSum24:Math.round(rows.reduce((s,r)=>s+r[5],0)) }
}
console.log(JSON.stringify(out,null,1))
