import fs from 'node:fs'
const env = Object.fromEntries(fs.readFileSync('/opt/acervus/.env','utf8').split('\n').filter(l=>l.includes('=')&&!l.startsWith('#')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]))
const get = async (p) => { const r = await fetch('https://pro-api.coingecko.com/api/v3'+p,{headers:{accept:'application/json','x-cg-pro-api-key':env.COINGECKO_API_KEY}}); const t=await r.text(); let b; try{b=JSON.parse(t)}catch{b=t.slice(0,300)}; return {status:r.status,body:b} }
const mints = {STONK:'6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx', QST:'AUuCEHQ7sm2i5GmaHrpE961voWcTY8U6mgrkhcV7pump', QBTC:'6XEE4YaxNArfMdh9KMqen9UgpwuMSCydY2mB5o31pump'}
for (const [n,m] of Object.entries(mints)) {
  const r = await get(`/onchain/networks/solana/tokens/${m}/trades`)
  console.log(n, 'status', r.status, typeof r.body==='string'?r.body:'')
  const rows = (r.body.data||[]).map(d=>d.attributes)
  if (!rows.length) continue
  const now=Date.now(); const ts=rows.map(x=>Date.parse(x.block_timestamp))
  const hr=rows.filter(x=>now-Date.parse(x.block_timestamp)<=3600e3)
  const s=(a,k)=>Math.round(a.filter(x=>x.kind===k).reduce((t,x)=>t+(+x.volume_in_usd||0),0))
  console.log(' n',rows.length,'fields',Object.keys(rows[0]).join(','),'spanMin',Math.round((Math.max(...ts)-Math.min(...ts))/6e4),'oldestAgeMin',Math.round((now-Math.min(...ts))/6e4),'1h buy',s(hr,'buy'),'sell',s(hr,'sell'),'pools',[...new Set(rows.map(x=>x.pool_address||x.pool_id||''))].length)
}
const pools = await get(`/onchain/networks/solana/tokens/${mints.STONK}/pools?page=1`)
for (const d of pools.body.data.slice(0,6)) console.log('STONK pool', d.attributes.name, Math.round(+d.attributes.reserve_in_usd), 'h24vol', Math.round(+d.attributes.volume_usd.h24), 'h1 buys', d.attributes.transactions.h1.buys)
