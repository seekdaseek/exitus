# exitus: judge guide (5 minutes)

exitus plans how to sell a long-tail Solana token position without crashing its pool. It runs in shadow mode: it reads real CoinGecko trades and real Jupiter quotes every 5 minutes and records what it would have sold. Nothing is signed or sent.

Live: https://exitus.ochinimus.app  |  Data provided by CoinGecko (https://www.coingecko.com)

## Minute 0 to 1: the page

Open https://exitus.ochinimus.app. The headline says "shadow mode: nothing is sold". Under "Plan an exit (shadow)" read the one-sentence trade-off: exitus cuts impact cost, it does not protect you from the price falling while it waits, so the floor matters.

Check that it is alive: https://exitus.ochinimus.app/api/health shows `"mode":"shadow"` and `activePlans`. Four runs started on 7 Dec 2026 at 13:50Z (wave 1). Run 8 (STONK $25k) sold its whole position in shadow within four hours and is finished; runs 5 to 7 keep ticking until their deadlines. Waves 2 (10 Dec) and 3 (13 Dec) start on their own.

## Minute 1 to 2: one run's tick table

In "Track record" click one wave-1 run (for example the STONK $25k run). Per tick the table shows:

- what it observed: buys since the previous tick, in USD, and how many minutes of trades that covers
- what it was allowed to sell: at most 10% of those buys
- what it sold (or why it did not), the Jupiter quote it got, and the loss against a $1 Jupiter reference and against CoinGecko spot
- a reason for every skipped tick, for example `no_buy_volume`, `below_floor`, `slice_below_minimum`, `data_unavailable:coingecko_trades` (the failed call is named)

At the top of the run: what the slices got against what one sale of the whole position quoted at the start. Both loss numbers are shown, side by side, because they answer different questions. Sold is never above allowed; that is also a property test (`src/property.test.ts`).

## Minute 2 to 3: the refusal

The idea of the project is that it will tell you not to use it. Try a small position on the page, or by REST:

```
curl -s -X POST https://exitus.ochinimus.app/api/plans -H 'content-type: application/json' \
  -d '{"mint":"6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx","amount_usd":3000}'
```

Expected: HTTP 409, `oneshot_is_fine`: one sale of the whole position already loses no more than the per-slice limit (1%), both loss numbers are in the answer, and it says to sell now. Add `"override_oneshot":true` to start the shadow run anyway; the override is stored and logged. (This creates a real shadow plan on the page, and returns a cancel token once. Cancel it with `POST /api/runs/<id>/cancel` and `{"cancel_token":"..."}`.) Numbers move with the market; the refusal appears whenever the quote is within the limit.

## Minute 3 to 4: MCP

Endpoint: https://exitus.ochinimus.app/mcp (Streamable HTTP, no login). Tools: `plan_exit`, `run_status`, `cancel_exit`. In Claude: Customize, Connectors, Add custom connector, paste the URL (steps in `docs/CONNECTOR.md`). Then ask in plain words, for example "Plan a shadow exit of $3,000 of STONK over a day". Tested by hand on 7 Dec 2026 in a real Claude chat with the custom connector added: the request reached `plan_exit` (Claude found the mint itself) and came back with `oneshot_is_fine`, 0.48% loss against the $1 reference and 0.52% against CoinGecko spot. `plan_exit` also accepts a ticker or name without any other tool: it resolves it with CoinGecko onchain search on Solana, takes the deepest plausible liquidity among exact matches, and refuses with `ambiguous` and the top 3 (name, mint, liquidity) when two are within 3x of each other. The reply always names the resolved token and mint. `run_status` returns the per-tick reasons.

Without a client, to see the raw protocol:

```
curl -s -X POST https://exitus.ochinimus.app/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Minute 4 to 5: where CoinGecko and Solana show up

- CoinGecko: token-level trades (the buy flow that sizes every slice), onchain token price and pool data, hourly OHLCV (backtest). See README "How the CoinGecko API is used". The key is server side only.
- Solana: Jupiter quotes for the Solana pair, the mint account read over Solana RPC (Token-2022 extension refusals), and the allowance layer in `src/chain/` (tested on a local validator only, see below).
- Run it yourself: README "Run it from this README". `npm test`: 64 pass, 3 localnet tests skipped without a local validator.
- The backtest (a model) with every case published: `docs/backtest/BACKTEST.md`.

## What is NOT proven

- No live execution. No transaction was ever signed or sent by this code. `live` mode refuses. The allowance layer ran only on a local validator with a mainnet-cloned program, not on devnet or mainnet.
- Shadow is not fills. Slices are "filled" at that tick's Jupiter quote. It assumes our sells do not change what other traders do and do not move the next quote. Routing, MEV and other sellers are untested.
- The track record is short: four wave-1 runs from 7 Dec 2026, one of them already finished; waves 2 and 3 are scheduled. A few days say little about a token's bad day.
- The backtest is a model: constant-product pool, today's liquidity held constant, buys assumed to be half of volume (measured at about 0.53 on three tokens over about 100 minutes, a small sample), overlapping windows (not independent). exitus loses to a one-shot sale in 25% to 45% of cases, mostly because the price fell while it waited. The unsold remainder is valued as dumped at the deadline, so a gain on a run that sold 26% of the position is not a gain on selling the whole position.
- The 70% floor only stops selling. It does not rescue a falling-price case in the model.
- The $1 Jupiter quote used as the "no impact" reference is a proxy, not proven right for every pool.
- Observed buys are a lower bound on busy tokens (300-trade cap per call), so it tends to under-sell.
- MCP: checked with the official SDK client over HTTP and stdio and by the repo's tests, and by hand through Claude's custom connector on 7 Dec 2026 (one chat, one request; other clients untested).
- Ticker lookup trusts CoinGecko's search. Pools whose reserves are more than 100 times their 24h volume are ignored as implausible (impostor tokens report $160M of reserves on $170k of volume), so a very quiet real token can come back as not found; give the mint then. Liquidity is summed over the pools in the first search page only.
- Visitor limits are in-memory counters keyed on the Cloudflare client IP header; a restart resets them.
- The CoinGecko Analyst key ends 31 Dec 2026, after which the live page cannot quote prices.
- Not investment advice.
