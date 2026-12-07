# exitus LOG (Long Tail, Agents track)

## Dec 7 2026 ~13:30 Chisinau: Step 1 gates (nothing built)
Evidence files: gates/g2-result.json, gates/g3-result.json (VPS runs), scripts gates/*.mjs. CoinGecko key read from /opt/acervus/.env inside node on the VPS (len 27, never printed); exitus has no key of its own yet.

G1 allowance program (De1eg...R44): PASS with a caveat.
- Live on mainnet now (getAccountInfo: executable, owner BPFLoaderUpgradeable).
- Mint is a parameter everywhere (MandateTerms.mint, init/create/transfer take tokenMint + tokenProgram). acervus localnet suite (docs/localnet-mainnet-clone.txt, 2026-12-06, mainnet binary af3cefa5...) creates a FRESH mint per test (mintTo), grants a capped recurring delegation, pulls to an arbitrary receiver ATA signed by the delegatee alone, refuses over-cap, ends with delegate cleared. So non-USDC arbitrary mint works. NOT re-run today (UNTESTED today); not run on mainnet with a long-tail mint.
- Cap shape: amountPerPeriod per periodLengthS (1..31,536,000 s; tests use 2 s) with expiryTs; plus an SPL approveChecked lowered to the lifetime total, so total is capped by the token program itself. Hourly cap fits slice pulls: amountPerPeriod = max tokens per hour, period 3600, expiry = deadline.
- Not read: the program Rust source (only client package @solana/subscriptions 0.5.0 + tests). Token-2022 mints with transfer hooks are supported by the client; untested here.
- Caveat for design: the pull moves tokens from owner to a receiver ATA that the delegatee chooses, so the executor holds the tokens before swapping; the swap leg is not bound on chain.

G2 CoinGecko pools: PASS.
- Pools: QBTC/SOL (liq $27k, 24h vol $335k, pumpswap), QST/SOL (liq $161k, vol $304k, raydium), STONK/SOL (liq $781k, vol $756k, orca). Pool ids in gates/g2-result.json.
- BUY VOLUME = /onchain/networks/solana/pools/{pool}/trades, field `kind`=="buy" summed over `volume_in_usd` (strings), with `block_timestamp`; each trade also has `is_anomalous`. Returns max 300 trades (no pagination seen): covered 81 min (QBTC), 236 min (QST), 504 min (STONK) -> a window needing more than 300 trades is truncated and must refuse or say so.
- Last-hour split from trades: QBTC buy $3,831 / sell $4,203; QST buy $1,220 / sell $2,692; STONK buy $4,709 / sell $21,809 (newest trade 11 min old on STONK: freshness must be checked per pool from block_timestamp, not assumed).
- Pool attributes give transactions.h1 buys/sells COUNTS and volume_usd.h1 TOTAL, no USD buy/sell split. OHLCV hour (`ohlcv/hour?aggregate=1&limit=24&currency=usd&token=base`) = total volume only (sum of 24 rows within 0.1-4% of volume_usd.h24); no buy/sell split. So buy volume must come from trades, OHLCV is for backtest totals only.
- Rows can be fewer than limit (QBTC returned 20 of 24).

G3 Jupiter quote from VPS: PASS. lite-api.jup.ag/swap/v1/quote, keyless, 17-43 ms, 15/15 quotes 200 (token -> USDC, $50/$500/$2k/$10k/$25k).
- TRAP: priceImpactPct is a FRACTION string, not percent (QBTC $10k: 0.4308 and realised -42.5% vs CG price; STONK $25k: 0.0133 and -1.09%). The "1 percent" limit is 0.01 in this field. Needs a unit test.
- Depth vs size (realised out vs CG price): QBTC $50 -1.7%, $2k -13.7%, $10k -42.5%, $25k -64.7%. QST $2k -2.9%, $10k -11.1%, $25k -23.2%. STONK $2k -0.1%, $10k -0.5%, $25k -1.1%.
- Consequence: on QBTC the 1% impact cap bites below ~$50 (impact 2.5% at $50, route fees included), so slices there will be tiny and a $25k exit on that pool cannot complete in 72h under the cap. Honest result to publish, not a bug.
- Not measured: stability of quotes across ticks, rate limits at 5 min x 3 runs (expected fine).

G4 CoinGecko x402 on Solana: PENDING-HIM.
- Unpaid probe (free, signs nothing) of /api/v3/x402/onchain/simple/networks/solana/token_price/{mint} returns 402 with payment-required header (x402 v2): exact, solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp, amount 5000 (= $0.005 USDC), asset EPjFW...Dt1v, payTo 8Xhng...HUpL, extra.feePayer present (facilitator pays fees). Base and Polygon also offered.
- Fresh agent wallet created: HapZ32zQLrauDbgNG623P2shxn3qh3maZfTb9tDX2atb, key at /Volumes/D/_keys/exitus/agent-wallet.json (mode 600, outside repo, derives the address, never printed). Balance 0 SOL, 0 USDC (public RPC). cj7 and main custody not touched.
- Needs from him: send 0.05 USDC (10 calls) to that address. SOL probably not needed since feePayer is the facilitator (UNTESTED).

## Dec 7 2026 ~14:30 Chisinau: Step 1 additions, Step 2 engine built

G1 re-run today (his addition 1): solana-test-validator with the mainnet program cloned, 20 tests, 20 pass (docs/localnet-mainnet-clone.txt). New suite src/chain/mint-kinds.localnet.test.ts: SPL Token 6 and 9 decimals, Token-2022 6 and 9 decimals, and a Token-2022 mint with metadataPointer + tokenMetadata (the shape of the real pump.fun mints QBTC and QI, read from mainnet today). Each: one-signature grant with allowance = lifetime total, pull 60 + 40 of a 100 hourly cap, a pull over the cap refused (Custom 400 = AmountExceedsPeriodLimit), allowance reaches 0 and delegate clears, revoke ok. Token-2022 is NOT refused. mandate-chain.ts got an optional tokenProgram (default SPL). Tested ONLY with those extensions: engine refuses every other Token-2022 extension by name (src/mint.ts, unsupported_mint_extension:<name>), UNTESTED on a real program (transfer hook, fee, permanent delegate...). Validator killed by PID, ledger removed.

G2 correction (found by a live smoke test): the deepest pool is not where the buy flow is. STONK has 40 pools; its deepest (STONK/SPYx, $877k) had 0 buys in the hour while STONK/USDC pools had 289 and 61. So the engine reads TOKEN-level trades, /onchain/networks/solana/tokens/{mint}/trades (all pools, same fields plus pool_address, same 300-row cap), and token price_usd from /tokens/{mint}. Evidence gates/g2b-result.txt: STONK 300 trades cover 12 min (truncated path), QST 168 min, QBTC 52 min (truncated). The pool-level numbers above stay as evidence of the field names.

G3 addendum: Jupiter priceImpactPct on QBTC is 2.3 percent even for a $1 sell (2.6 percent at $43), so a 1 percent cap can never pass on that token. The engine refuses every tick (impact_over_limit) instead of selling. For the shadow run on QBTC that matters: run one at 1 percent (shows the refusal) and one at 3 percent.

G4 PASS: one paid CoinGecko x402 call on Solana from the fresh agent wallet HapZ32...2atb, 5000 base units ($0.005) USDC, status 200, token price returned. Settlement tx 33Z9jtkNXUzgJpEJ9z5QHAoMdz1VSrvZ7xCaGwdLDMAvNMYm9kKd8zSTzLHrid1RFEeuGJwQTwK7vbm5w5p4pgMR confirmed, err null, fee payer D6Zht...WePM (the facilitator: no SOL needed, confirmed). Wallet had 0.05 USDC, now 0.04: TWO payments settled, because a `node g4-pay.mjs | head -0` I typed to print nothing still ran the script a second time. Total spent $0.01. Script: gates/x402/g4-pay.mjs (hard cap $0.01 per call).

Engine (all in src/): num.ts strict parsing, flow.ts buy flow + truncation rule (300 rows and oldest newer than window start = truncated, covered minutes only, "window truncated" logged), sizing.ts the rule, mint.ts, cg.ts, jup.ts, plan.ts, tick.ts, runner.ts, store.ts (node:sqlite), cli.ts, index.ts (tick loop + read API on PORT, default 3048).
Sizing: per-tick budget = participation x buy rate x tick share; hourly cap = participation x buy rate x 60 minus USD sold in the last 60 min; size = min(budget, hourly room, remaining), then the largest size under the impact limit by halving then 3 bisections (max ~11 quotes). Refusals: not_started, complete, deadline_reached (stop, nothing dumped), data_unavailable:<call>, stale_data:<call> (older than 2 ticks), bad_price, below_floor, quote_below_floor, quote_far_from_price, bad_trade_rows, window_too_short (<10 min covered), no_buy_volume, participation_cap_reached, slice_below_minimum, impact_over_limit, bad_quote, live_not_enabled.
Tests: 28 unit tests pass (num, flow, sizing, engine). Includes his items: truncation (300 rows newer than window start vs older, 299), priceImpactPct fraction (0.01 passes, 0.0101 over, 1 means 100 percent), NaN/hex/empty strings, u64 max, zero liquidity, future timestamps, anomalous rows.
Port 3048 (nothing listening or claimed above 3047 on the box; emeritus uses 3050, another brief 3051).
Live smoke test on the VPS with a throwaway DB (/tmp/exitus-smoke*.db, key read from /opt/acervus/.env inside the process, not placed anywhere): QBTC skip impact_over_limit, QST sell $8.69 (impact 0.52 percent), STONK sell $149.74 (impact 0.32 percent, window truncated, 12 min covered). Not a shadow run (throwaway DB).
Deployed to /opt/exitus/dist (sha verified); NOT started: /opt/exitus/.env is his step (env.example.txt written).

## Dec 7 2026 ~15:15 Chisinau: repo, waves, shadow wave 1 live

- Private repo created and pushed: github.com/seekdaseek/exitus (PRIVATE). Public on Dec 15 only. BEFORE going public: scrub third-party addresses from LOG.md and gates (CoinGecko's x402 payTo, the facilitator fee payer), keep aggregates only.
- Waves (his change): plans carry a wave number; a `schedule` table starts a wave when its time comes (claimed atomically, never twice, a failure is recorded and not retried into duplicates; tests in src/waves.test.ts). Wave 1 started Dec 7 ~12:04Z, 72 h (ends Dec 10). Wave 2: Dec 10 18:00Z, 72 h. Wave 3: Dec 13 18:00Z, 216 h so it runs to Dec 22 18:00Z. Each wave = QBTC $2k at 3 percent impact, QBTC $2k at 1 percent, QST $10k, STONK $25k, floor 70 percent of start price, 10 percent participation, nothing signed.
- Deployed: /opt/exitus, PM2 "exitus" on 127.0.0.1:3048 (deploy.sh start: delete + start + save, node --env-file=/opt/exitus/.env). His .env has 4 lines, mode 600; key names only were read, never its value.
- Rule change after launch, on evidence: minimum covered minutes 10 -> 3. First STONK tick refused window_too_short (300 token trades cover 7.4 min on the busiest token), which would have stopped the busiest run from ever selling. The threshold was my own, not from the brief. Redeployed 2 min later, plans untouched.
- Observation: on QBTC the first sell slice quoted $72.06 for $71.82 of CoinGecko spot (realised above spot) while Jupiter's priceImpactPct said 2.07 percent. So priceImpactPct overstates realised loss at small sizes on this token; the engine still enforces the field as the brief says. Track record reports realised-vs-spot separately.
- g4-pay.mjs is now a dry run unless --pay is given.

LESSON (his): piping into head does not stop a script from running. `node g4-pay.mjs | head -0` still ran the whole script and made a second $0.005 payment. Any script that spends money gets a dry-run default and an explicit --pay flag; never test a spender by piping it.

Disk (his request): D was 2.0 GiB free at 99% (100 GB reserve volume). Top folders by size: backups 20.2 GB, Android-sdk 10.0, _home-moved 9.3, longtail 6.8 (acervus 5.7: node_modules 3.5, android 1.8, release 0.24), recoup 5.4, .gradle 4.7 (global Gradle home), interpres 4.4, docker-data 4.2, _data-backups 3.0, plugin-agentfeed-work 2.5, agentfeed-mezo 2.1, mensura 1.9, publisheddapps 1.8. Removed only acervus build outputs: android/app/build 1.54 GB (its app-release.apk was byte-identical to release/acervus-1.0.2-release.apk, sha 088397aa...), android/.gradle 0.03 GB, android/app/.cxx 0.20 GB. Free now 4.5 GiB. Left alone: the global /Volumes/D/.gradle (4.7 GB, shared by every app, not only acervus), acervus node_modules, video-clips/raw (only 0.02 GB), backups, keys.
