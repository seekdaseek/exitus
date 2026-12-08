# exitus

Sells a long-tail Solana token position without crashing the pool. Every 5 minutes it reads the token's real buy flow from CoinGecko and sells at most a share (default 10%) of the buys observed since the previous tick, never past a realised-loss limit (default 1%), never under a price floor. It refuses on stale or failed data and names the failed call. At the deadline it stops and reports what is unsold; it never dumps.

**Status: shadow mode only.** exitus cuts impact cost; it does not protect you from the price falling while it waits, so the floor matters. Nothing is signed, nothing is sold, no transaction has ever been sent by this code. Each slice is "filled" at that tick's Jupiter quote. Live execution is not wired (`live_not_enabled`). See [what is not proven](#what-is-not-proven).

Live: <https://exitus.ochinimus.app> (page, track record, plan form) · MCP: `https://exitus.ochinimus.app/mcp` · Data provided by [CoinGecko](https://www.coingecko.com).

Built for the Long Tail hackathon (AI Agents track). First commit 7 Dec 2026, so the whole project is new work from the hackathon.

## Screenshots

Taken from the live page, https://exitus.ochinimus.app, on 7 Dec 2026.

![One run's tick table: observed buys, allowed, sold, slice got, loss against the $1 reference and against CoinGecko spot](docs/screenshots/run-tick-table.png)

![The oneshot_is_fine refusal: a $3,000 STONK position, with both loss numbers and the logged override](docs/screenshots/refusal-oneshot-is-fine.png)

![The backtest, a model: every gain with the share sold beside it](docs/screenshots/backtest-sold-share.png)

![Claude with the exitus connector: asked in plain words to plan a shadow exit of $3,000 of STONK, it gets a refusal (sell now) with the token, mint and loss numbers](docs/screenshots/connector-chat.png)

## How Coingecko API is used

Analyst key, server side only (`x-cg-pro-api-key`), base `https://pro-api.coingecko.com/api/v3`, network `solana`. Every call is logged (endpoint, status, ms) in the `calls` table.

| Call | Used for |
|---|---|
| `/onchain/networks/solana/tokens/{mint}/trades` | buy volume: rows with `kind == "buy"`, summed `volume_in_usd`, across ALL pools of the token. Capped at 300 rows, no pagination. |
| `/onchain/networks/solana/tokens/{mint}` | `price_usd` (spot), `decimals`, total reserve. The response address must echo the request. |
| `/onchain/networks/solana/tokens/{mint}/pools` | the deepest pool, for display only |
| `.../pools/{pool}/ohlcv/hour` | the backtest only |

Token-level trades are used because the deepest pool can have no buys at all while other pools carry the flow (STONK: its deepest pool had 0 buys in an hour, two other pools had 289 and 61). Every number on the page links to CoinGecko or Jupiter as its source.

## How Solana is used

- Token data and flow: CoinGecko onchain endpoints (above). Price quotes: Jupiter `lite-api.jup.ag/swap/v1/quote` (keyless, signs nothing).
- Plan creation reads the mint account over public RPC and refuses mints the engine cannot reason about (Token-2022 extensions other than metadata, see refusals).
- `src/chain/` holds the execution layer for a later step: a recurring-delegation allowance on the Solana Subscriptions and Allowances program (`De1egAFMkMWZSN5rYXRj9CAdheBamobVNubTsi9avR44`, `@solana/subscriptions`) so an executor can pull a capped amount per period and nothing more. It is tested only on a local validator that cloned the program from mainnet, with SPL and Token-2022 mints (6 and 9 decimals). It is not used by shadow mode.

## Run it from this README

Needs Node 22.13+ (built-in `node:sqlite`), a CoinGecko Analyst API key. No runtime dependencies for the server.

```bash
git clone <this repo> exitus && cd exitus
npm ci
npm test            # 68 tests, 65 run here; 3 localnet tests are skipped without LOCALNET_RPC
npm run build
printf 'COINGECKO_API_KEY=%s\nPORT=3048\nEXITUS_DB=./exitus.db\n' "$(cat /path/to/key-file)" > .env   # keep it out of git
```

Start the server (tick loop, page, API, MCP on one port, 127.0.0.1 only):

```bash
node --env-file=.env dist/index.js
```

Then:

```bash
curl -s localhost:3048/api/health
curl -s -X POST localhost:3048/api/plans -H 'content-type: application/json' \
  -d '{"mint":"6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx","amount_usd":2000,"hours":24}'
# open http://localhost:3048/ , the first tick lands within a minute
node --env-file=.env dist/cli.js list
node --env-file=.env dist/cli.js report 1
```

CLI: `create --mint M --usd N --hours H [--floor-pct 70] [--participation 0.1] [--max-impact 0.01]`, `wave N HOURS` (the four standard runs), `schedule N ISO HOURS`, `tick`, `list`, `report ID`.

MCP: HTTP at `POST /mcp` (Streamable HTTP, JSON responses), or stdio: `claude mcp add exitus -- node dist/mcp-stdio.js` (a thin bridge to `EXITUS_API`, default the hosted page). Tools: `plan_exit` (shadow only), `run_status`, `cancel_exit`. Checked with the official MCP SDK client over both transports.

Deploy (maintainer): `ops/deploy.sh start` uploads `dist/` and `public/` with sha256 checks, then `pm2 delete` + `start` + `save`.

### REST

| | |
|---|---|
| `GET /api/health` `/api/runs` `/api/track` `/api/runs/:id?limit=&offset=` | read; run view has per-tick `soldUsd`, `allowedUsd`, `observedBuyUsd`, `lossVsRef`, `lossVsSpot`, `jupiterImpact`, reason |
| `POST /api/plans` | shadow plan. `mint` (a mint address, or a ticker or name: see below), `amount_usd` (50 to 250000), `hours` (1 to 72; default 72 from $5,000 up, else 24, from the backtest), `override_oneshot` (boolean), `floor_pct`, `participation` (0 to 0.5), `max_loss` (fraction, to 0.1). Returns a cancel token once. 2 running plans per visitor, 8 on the page, 4 creations per hour per visitor |
| `POST /api/runs/:id/cancel` | needs the cancel token. Wave runs have none |

## The rule (sizing rule v2)

Per tick, per run, in `src/sizing.ts`:

1. **Window**: trades since the previous tick, `(previous tick, now]` (the first tick looks back one tick, 5 minutes). If the 300 returned trades do not reach back to the window start the window is *truncated*: only the buys observed count, nothing is scaled up, and the tick says "window truncated".
2. **Allowed** = participation × buy volume observed in that window. No hourly extrapolation, no minimum-coverage hack.
3. **Size** = min(allowed, remaining). Then the largest size whose **realised loss** is within the limit: halve up to 7 times, then bisect 3 times.
   - `realisedLoss = 1 − quotedOut / (tokens × refPrice)`, `refPrice` = Jupiter quote of a $1 sell taken in the same tick.
   - Jupiter's own `priceImpactPct` (a fraction: 0.01 is 1%) is logged, not enforced.
4. Refuse if the price is under the floor, if the quote realises under the floor, or if the quote is under half of spot.
5. At the deadline: stop, report unsold at the latest price. Nothing is dumped.

Why two loss numbers: the $1 reference removes fixed costs every size pays (QBTC: Jupiter reports ~2.3% impact even at $1, so a 1% impact cap could never pass). CoinGecko spot is what the tokens were worth; on QBTC the gap between the two is large (a few percent), which is why both are shown. Neither is a fill.

Rule 1 (retired 7 Dec 2026) scaled the covered minutes of a truncated window up to the hour. Its four runs and their 68 ticks are kept in the database, marked invalid, and excluded from every published number. Details in `LOG.md`.

## Refusals

A refusal is a tick row with a reason; nothing is skipped silently.

`data_unavailable:coingecko_price` · `data_unavailable:coingecko_trades` · `data_unavailable:jupiter_quote:<detail>` (the failed call is named) · `stale_data:coingecko_price|coingecko_trades` (older than 2 ticks) · `bad_price` · `below_floor` · `quote_below_floor` · `quote_far_from_price` (quote under half of spot) · `bad_trade_rows` (over 20% of rows rejected: NaN, negative, future, anomalous, unknown kind) · `no_buy_volume` · `slice_below_minimum` · `impact_over_limit` (no slice size passes the loss limit) · `impact_limits_slice_below_minimum` · `bad_reference_quote` · `reference_quote_unavailable` · `bad_quote` · `slice_rounds_to_zero` · `not_started` · `live_not_enabled` · stops: `deadline_reached`, `complete`.

At plan time: `bad_mint`, `bad_amount`, `bad_deadline`, `bad_participation`, `bad_impact`, `bad_floor`, `mint_not_found`, `not_a_token_mint`, `ambiguous` (HTTP 409), `token_not_found` (404), `decimals_mismatch`, `quote_failed`, **`oneshot_is_fine`** (HTTP 409), and **`unsupported_mint_extension:<name>`**: Token-2022 mints are accepted only with the extensions `metadataPointer`, `tokenMetadata`, `groupPointer`, `tokenGroup`, `groupMemberPointer`, `tokenGroupMember` (the pump.fun shape). Anything else (transfer hook, transfer fee, permanent delegate, non-transferable, pausable, confidential transfer, interest bearing, scaled UI amount, default account state, mint close authority, ...) is refused by name.

## Evidence

- `LOG.md`: dated log of gates, decisions, the rule-1 bug and its root cause, the g4 payment lesson.
- `src/property.test.ts`: over any 12 consecutive ticks, sold is at most 10% of the observed buys, on 120 random feeds with truncation, failed calls and thin pools (mutation-checked).
- `docs/localnet-mainnet-clone.txt`: the localnet run of the chain layer.
- `docs/backtest/BACKTEST.md`: the backtest, a model, with every case and the losing ones published.
- The shadow track record is on the page and at `/api/track`.

## What is not proven

- **No live execution.** No transaction has been signed or sent. The devnet allowance demo and any mainnet run are not done; `live` mode refuses.
- **Shadow is not fills.** Slices are filled at that tick's Jupiter quote. It assumes our sells do not change other buyers' behaviour and do not move the next quote. Real execution (routing, MEV, other sellers) is untested.
- **Track record is short.** Wave 1 restarted under rule 2 on 7 Dec 2026 13:50Z; waves 2 and 3 are scheduled. Hours or days of data prove little about a token's bad day.
- **The $1 reference is a proxy** for "no impact", not proven to be the right baseline on every pool.
- **Observed buys are a lower bound** on a busy token (300-trade cap) and trades that appear late are missed, so it under-sells rather than over-sells; it also means thin windows on active tokens look quieter than they were.
- **Token-2022 refusals** are unit-tested on parsed mint data and the supported extension set was exercised on a local validator, but refusals have not been exercised against real mainnet mints carrying each extension.
- **The chain layer** (allowances) has only run on a local validator with a mainnet-cloned program, not on devnet or mainnet.
- **The backtest is a model** (constant-product, constant liquidity, buys = half of volume, overlapping windows). It shows exitus losing to one-shot in 25% to 45% of cases, mostly through price drift. It does not prove it would do better live.
- **Visitor limits** are in-memory counters keyed on the Cloudflare client IP header; a restart resets them, and outside Cloudflare the header is spoofable.
- **The MCP server is hand-rolled** (no SDK dependency). It was checked with the official SDK client over HTTP and stdio and by this repo's tests, not against other clients.
- **The stdio bridge** needs the hosted API (or your own server).
- Not investment advice.

## Layout

`src/sizing.ts` the rule · `src/flow.ts` buy flow · `src/tick.ts` one tick · `src/runner.ts` loop and waves · `src/plan.ts` plan creation · `src/mint.ts` mint checks · `src/cg.ts`, `src/jup.ts` data · `src/store.ts` SQLite · `src/views.ts` the numbers shown · `src/api.ts` HTTP · `src/mcp.ts`, `src/mcp-stdio.ts` MCP · `public/` the page · `backtest/` the model · `src/chain/` execution layer (not used in shadow) · `gates/` the Step 1 evidence · `ops/` deploy.

## Sell now, or use exitus? (`oneshot_is_fine`)

At plan creation exitus quotes one sale of the whole position on Jupiter and a $1 reference quote, and computes the loss the same way the engine does (1 - out / (tokens x reference price)). If that loss is no more than the per-slice loss limit, slicing cannot help, and the plan is refused with `oneshot_is_fine` and an instruction to sell now. The answer shows both numbers (loss vs the $1 reference and vs CoinGecko spot) and the limit. `override_oneshot: true` (REST, MCP, and a button on the page) starts the shadow run anyway; the override is stored on the plan and logged. Operator waves are logged as `operator wave` overrides.

## Backtest notes after the audit

Gains are shown with the share of the position sold beside them. The 70% floor was checked as applied (no rerun). The 0.5 buy-share assumption was measured on the shadow runs: about 0.53, on a small sample. See `docs/backtest/BACKTEST.md`.

## Ticker or name instead of a mint

`mint` (REST) and `plan_exit` (MCP) take a mint address, a ticker or a name. A ticker or name is resolved by exitus with CoinGecko onchain search on Solana (`/onchain/search/pools`), so clients without the CoinGecko MCP work too. Many tokens share a ticker and impostors report absurd reserves, so: only exact ticker or name matches (case-insensitive) count; a pool counts only if its 24h volume is above zero and its reserves are at most 100 times that volume (a fake STONK showed $162M of reserves on $171k of volume on 7 Dec 2026); liquidity is summed per token; the deepest wins. If the runner-up is within 3x of the best, the call refuses with `ambiguous` and the top 3 (name, symbol, mint, liquidity). If nothing plausible matches: `token_not_found`. Every answer, plan or refusal, names the resolved token and mint. Limit: 20 lookups per visitor per hour. Limits of the method: only the first page of search results is read, so liquidity is a floor; a real but very quiet token can be ignored as implausible, give its mint. Tested with impostor fixtures (`src/resolve.test.ts`, `src/api.test.ts`) and live.
