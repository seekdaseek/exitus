'use strict'
// All values are inserted with textContent (never innerHTML): mint names and labels come from outside.
const $ = (s) => document.querySelector(s)
function h(tag, props, ...kids) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) if (v !== null && v !== undefined) e.setAttribute(k, v)
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)))
  return e
}
const usd = (n, d = 2) => (n === null || n === undefined || !Number.isFinite(n) ? '-' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }))
const pct = (f, d = 2) => (f === null || f === undefined || !Number.isFinite(f) ? '-' : (f * 100).toFixed(d) + '%')
const when = (ms) => new Date(ms).toISOString().slice(5, 16).replace('T', ' ')
function src(kind) {
  const jup = kind === 'jup'
  return h('a', { class: 'src' + (jup ? ' jup' : ''), href: jup ? 'https://jup.ag/' : 'https://www.coingecko.com/', rel: 'noopener noreferrer', title: jup ? 'Quote by Jupiter' : 'Data by CoinGecko' }, jup ? 'JUP' : 'CG')
}
// a number with its source link(s): 'cg', 'jup' or 'both' (a CoinGecko price against a Jupiter quote)
function n(text, kind, cls) {
  return h('span', { class: cls || '' }, text, kind === 'both' ? [src('cg'), src('jup')] : src(kind))
}
const td = (...k) => h('td', {}, ...k)
const th = (t) => h('th', {}, t)
const lossCls = (f) => (f === null || f === undefined ? '' : f > 0.02 ? 'neg' : '')

async function api(path, opts) {
  const r = await fetch(path, opts)
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((j.code ? j.code + ': ' : '') + (j.error || r.status))
  return j
}

function runRow(r) {
  const rep = r.report, L = r.losses, p = r.plan
  const sold = rep.soldTokens, un = rep.unsoldTokens
  const share = sold + un > 0 ? sold / (sold + un) : 0
  const skips = Object.entries(rep.skips || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => k + ' x' + v).join(', ')
  const tr = h('tr', { class: 'click', title: 'open run ' + p.id })
  tr.append(
    h('td', { class: 'l' }, '#' + p.id + ' ' + (p.userPlan ? p.symbol + ' (visitor)' : p.label.replace(/^wave\d+ /, ''))),
    td(p.status),
    td(n((share * 100).toFixed(1) + '%', 'cg')),
    td(n(usd(L.soldSpotUsd), 'cg')),
    td(n(usd(L.quotedOutUsd), 'jup')),
    td(n(pct(L.lossVsRef), 'jup', lossCls(L.lossVsRef))),
    td(n(pct(L.lossVsSpot), 'both', lossCls(L.lossVsSpot))),
    td(n(usd(rep.oneShot.quotedOutUsd), 'jup')),
    td(n(pct(rep.oneShot.vsSpotPct === null ? null : -rep.oneShot.vsSpotPct / 100), 'both', 'neg')),
    td(n(usd(rep.slicesPlusUnsoldUsd), 'both')),
    h('td', { class: 'reason' }, skips || '-'),
  )
  tr.addEventListener('click', () => { location.hash = '#run-' + p.id })
  return tr
}

const RUNHEAD = ['Run', 'Status', 'Sold', 'Sold at spot', 'Slices got', 'Loss vs $1 ref', 'Loss vs spot', 'One-shot quote', 'One-shot loss vs spot', 'Slices + unsold', 'Top refusals']

async function loadTrack() {
  const box = $('#trackbody')
  try {
    const t = await api('/api/track')
    const out = []
    if (!t.waves.length) out.push(h('p', { class: 'small' }, 'No runs yet.'))
    for (const w of t.waves) {
      const rows = h('tbody')
      for (const r of w.runs) rows.append(runRow(r))
      out.push(h('h3', {}, w.name + (w.complete ? ' (complete)' : ' (running)')))
      out.push(h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, RUNHEAD.map(th))), rows)))
    }
    const up = t.schedule.filter((s) => !s.started)
    if (up.length) out.push(h('p', { class: 'small' }, 'Scheduled: ' + up.map((s) => 'wave ' + s.wave + ' starts ' + new Date(s.startsAtMs).toISOString().slice(0, 16).replace('T', ' ') + ' UTC for ' + s.hours + ' h').join('; ') + '.'))
    if (t.invalid.length) {
      const ticks = t.invalid.reduce((a, p) => a + p.invalidTicks, 0)
      out.push(h('p', { class: 'small invalid' }, 'Excluded from every number above: ' + t.invalid.length + ' runs (' + t.invalid.map((p) => '#' + p.id).join(', ') + ') and their ' + ticks + ' ticks, made under sizing rule 1, which scaled a truncated trade window up to an hour and sold more than the rule now allows. They are kept in the database, marked invalid, and replaced by fresh runs under rule ' + t.rule + '.'))
    }
    out.push(h('p', { class: 'small' }, '"Slices + unsold" values what the slices received plus the unsold remainder at the latest CoinGecko price; the one-shot is a Jupiter quote of the whole position at the start. They are taken at different times, so price drift is inside the difference. Shadow mode: nothing was sold.'))
    box.replaceChildren(...out)
  } catch (e) {
    box.replaceChildren(h('p', { class: 'neg' }, 'could not load: ' + e.message))
  }
}

const TICKHEAD = ['UTC', 'Action', 'Reason', 'Sold', 'Allowed', 'Buys observed', 'Slice got', 'Loss vs $1 ref', 'Loss vs spot', 'Jupiter impact', 'CG price']
function tickRow(t) {
  const win = t.windowMin === null ? '' : ' / ' + t.windowMin.toFixed(1) + 'm' + (t.truncated ? ' trunc' : '')
  return h('tr', {},
    h('td', { class: 'l' }, when(t.ts)),
    h('td', { class: t.action }, t.action),
    h('td', { class: 'reason', title: (t.notes || []).join(' | ') }, t.reason),
    td(t.action === 'sell' ? n(usd(t.soldUsd), 'cg') : '-'),
    td(t.allowedUsd === null ? '-' : n(usd(t.allowedUsd), 'cg')),
    td(t.observedBuyUsd === null ? '-' : n(usd(t.observedBuyUsd) + win, 'cg')),
    td(t.outUsd === null ? '-' : n(usd(t.outUsd), 'jup')),
    td(t.lossVsRef === null ? '-' : n(pct(t.lossVsRef), 'jup', lossCls(t.lossVsRef))),
    td(t.lossVsSpot === null ? '-' : n(pct(t.lossVsSpot), 'both', lossCls(t.lossVsSpot))),
    td(t.jupiterImpact === null ? '-' : n(pct(t.jupiterImpact), 'jup')),
    td(t.priceUsd === null ? '-' : n(String(Number(t.priceUsd.toPrecision(5))), 'cg')),
  )
}

let runTimer = null
async function loadRun(id) {
  $('#run').hidden = false
  $('#runtitle').textContent = 'Run #' + id
  const box = $('#runbody')
  try {
    const v = await api('/api/runs/' + id + '?limit=120')
    const p = v.plan, r = v.report, L = v.losses
    const facts = h('p', { class: 'small' }, p.symbol + ' ' + p.mint + ' | ' + p.mode + ' | ' + p.status + ' | wave ' + p.wave + ', rule ' + p.rule + ' | started ' + when(p.startMs) + ' UTC, deadline ' + when(p.deadlineMs) + ' UTC | share of observed buys ' + pct(p.participation, 0) + ', loss limit ' + pct(p.maxLoss, 1) + ' vs the $1 reference, floor ' + p.floorUsd.toPrecision(5) + ' USD')
    const cmp = h('div', { class: 'cmp' },
      h('div', {}, h('b', {}, 'One sale of the whole position at the start (Jupiter quote)'), n(usd(r.oneShot.quotedOutUsd), 'jup'), ' for ', n(usd(r.oneShot.spotUsd), 'cg'), ' of spot (loss ', n(pct(r.oneShot.vsSpotPct === null ? null : -r.oneShot.vsSpotPct / 100), 'both', 'neg'), ')'),
      h('div', {}, h('b', {}, 'The slices so far (' + r.sells + ' sells)'), n(usd(L.quotedOutUsd), 'jup'), ' for ', n(usd(L.soldSpotUsd), 'cg'), ' of spot'),
      h('div', {}, h('b', {}, 'Loss of the slices, two ways'), 'vs $1 reference ', n(pct(L.lossVsRef), 'jup'), h('br'), 'vs CoinGecko spot ', n(pct(L.lossVsSpot), 'both')),
      h('div', {}, h('b', {}, 'Unsold now'), n(r.unsoldTokens.toPrecision(6) + ' tokens', 'cg'), ' = ', n(usd(r.unsoldValueUsd), 'cg')),
      h('div', {}, h('b', {}, 'Sold vs allowed, all ticks'), n(usd(L.soldSpotUsd), 'cg'), ' sold of ', n(usd(L.allowedUsdTotal), 'cg'), ' allowed (', n(usd(L.observedBuyUsdTotal), 'cg'), ' of buys observed)'),
    )
    const body = h('tbody')
    for (const t of v.ticks) body.append(tickRow(t))
    const note = h('p', { class: 'small' }, 'Showing the newest ' + v.ticks.length + ' of ' + v.tickCount + ' ticks. Hover a reason for notes. Allowed = share x buys observed since the previous tick; sold never exceeds it. Shadow mode: slices are filled at that tick\'s Jupiter quote, nothing is signed.')
    const cancel = h('p', { class: 'small' })
    const stored = window.__cancel && window.__cancel[id]
    if (stored && p.status === 'active') {
      const b = h('button', { type: 'button' }, 'Cancel this run')
      b.addEventListener('click', async () => {
        try { await api('/api/runs/' + id + '/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cancel_token: stored }) }); loadRun(id); loadTrack() } catch (e) { cancel.append(' ' + e.message) }
      })
      cancel.append(b)
    }
    box.replaceChildren(facts, cmp, h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, TICKHEAD.map(th))), body)), note, cancel)
  } catch (e) {
    box.replaceChildren(h('p', { class: 'neg' }, 'could not load run: ' + e.message))
  }
  clearTimeout(runTimer)
  runTimer = setTimeout(() => { if (location.hash === '#run-' + id) loadRun(id) }, 30000)
}

function route() {
  const m = location.hash.match(/^#run-(\d+)$/)
  if (m) { loadRun(Number(m[1])); $('#run').scrollIntoView() } else $('#run').hidden = true
}

$('#planform').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  const f = new FormData(ev.target)
  const box = $('#planout')
  const btn = ev.target.querySelector('button')
  btn.disabled = true
  box.replaceChildren(h('div', { class: 'out' }, 'creating (checks the mint, reads CoinGecko, takes a Jupiter quote)...'))
  try {
    const o = await api('/api/plans', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mint: String(f.get('mint')).trim(), amount_usd: Number(f.get('amount_usd')), hours: Number(f.get('hours')), floor_pct: Number(f.get('floor_pct')), participation: Number(f.get('participation_pct')) / 100, max_loss: Number(f.get('max_loss_pct')) / 100 }),
    })
    window.__cancel = window.__cancel || {}
    window.__cancel[o.id] = o.cancel_token
    box.replaceChildren(h('div', { class: 'out' },
      h('p', {}, h('b', {}, 'Run #' + o.id + ' (' + o.symbol + ') started. SHADOW MODE: nothing is signed.')),
      h('p', {}, 'Whole position quoted at the start: ', n(usd(o.one_shot_reference.quoted_out_usd), 'jup'), ' for ', n(usd(o.one_shot_reference.position_spot_usd), 'cg'), ' of spot.'),
      h('p', {}, 'Cancel token (shown once, keep it): ', h('code', {}, o.cancel_token)),
      h('p', {}, h('a', { href: '#run-' + o.id }, 'open the run')),
    ))
    location.hash = '#run-' + o.id
    loadTrack()
  } catch (e) {
    box.replaceChildren(h('div', { class: 'out err' }, 'Refused: ' + e.message))
  }
  btn.disabled = false
})

async function loadBacktest() {
  const box = $('#btbody')
  try {
    const s = await api('/backtest/summary.json')
    const rows = h('tbody')
    for (const g of s.groups.filter((g) => g.mode === 'stack')) {
      rows.append(h('tr', {}, h('td', { class: 'l' }, '$' + g.sizeUsd.toLocaleString('en-US')), td(g.hours + ' h'), td(g.cases.toLocaleString('en-US')),
        td(h('span', { class: 'neg' }, g.pctWorse.toFixed(0) + '%')), td(g.medianTotalGainPct.toFixed(1) + '%'), td(g.p10TotalGainPct.toFixed(1) + '%'), td(g.p90TotalGainPct.toFixed(1) + '%'), td(g.medianExecGainPct.toFixed(1) + '%'), td(g.medianSoldSharePct.toFixed(0) + '%'), td(g.worstTotalGainPct.toFixed(0) + '%')))
    }
    box.replaceChildren(
      h('p', { class: 'small' }, 'A MODEL, NOT FILLS. ' + s.pools + ' long-tail Solana pools, ' + s.cases.toLocaleString('en-US') + ' overlapping cases (not independent). One-shot sale vs exitus, from CoinGecko hourly OHLCV and pool liquidity ', src('cg'), '. Constant-product pool, today\'s liquidity held constant, buys assumed to be half of volume, the unsold remainder priced as if dumped at the deadline (exitus itself never dumps). Gain = exitus minus one-shot, as % of the position.'),
      h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Size', 'Horizon', 'Cases', 'Exitus worse than one-shot', 'Median gain', 'p10', 'p90', 'Median execution-only gain', 'Median share sold', 'Worst case'].map(th))), rows)),
      h('p', { class: 'small' }, 'exitus loses to one-shot in a quarter to nearly half of the cases, mostly because the token fell while it waited (drift), not because slicing cost more. Every case is published, losers included: ',
        h('a', { href: '/backtest/losing-cases.csv.gz' }, 'losing-cases.csv.gz'), ', ', h('a', { href: '/backtest/cases.csv.gz' }, 'cases.csv.gz'), ', ', h('a', { href: '/backtest/summary.json' }, 'summary.json'), ', ', h('a', { href: '/backtest/pools.json' }, 'pools.json'), ', ', h('a', { href: '/backtest/BACKTEST.md' }, 'method and caveats'), '.'),
    )
  } catch (e) {
    box.replaceChildren(h('p', { class: 'neg' }, 'could not load: ' + e.message))
  }
}

window.addEventListener('hashchange', route)
loadTrack(); loadBacktest(); route()
setInterval(loadTrack, 60000)
