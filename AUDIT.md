# AUDIT exitus, Dec 7 2026 ~14:30 UTC (Claude, review chat)

## PASS
- Fresh clone of f86b0e9, npm test: 46 tests, 43 pass, 0 fail, 3 localnet skipped.
- Last 3 commits authored seekdaseek with the noreply address, no trailers.
- Live: page serves with the shadow banner; /api/runs lists 9 runs; rule-1 runs 1-4 are cancelled and flagged invalid; rule-2 runs 5-8 are active; visitor run 9 is cancelled. No NaN or null fields.
- Backtest summary served; it is labelled MODEL, NOT FILLS; losing cases are published; the flattering remainder-at-spot valuation was replaced before publishing.

## FAIL (fix before the video)
F1 Product: slicing does not pay for small positions. In the backtest, $2k has a median total gain of +0.1% (24h) and +0.14% (72h), and 45% of cases are worse. The agent must say so: at plan creation, if the one-shot Jupiter quote loses no more than the per-slice loss limit, it refuses to start with reason oneshot_is_fine and tells the user to sell now, quoting both numbers. A user override is allowed and logged.
F2 Product: the losses are price drift while holding, not execution. The page and README must state the trade-off in one plain sentence near the plan form: exitus cuts impact cost; it does not protect you from the price falling while it waits, so the floor matters. The backtest must report results with the floor active (FLOOR_PCT 0.7 is in the params; confirm the floor was applied in the simulation, and if not, rerun with it).
F3 Product: the median sold share at $25k over 24h is 26%, so most of the position is valued as dumped at the deadline. Show sold share next to every gain figure, so nobody reads +2.8% as "sold $25k 2.8% better".
F4 Defaults: pick the default horizon from the backtest (24h vs 72h, per size band) and say which one and why on the page.
F5 Wording: the headline says the tool sells. Put "shadow mode" in the headline line itself, not only in the banner.
F6 Backtest assumption: BUY_SHARE 0.5 is a guess. Measure the real buy share from the token-level trades the shadow runs already collect (QBTC, QST, STONK) and report it next to the assumption. Do not rerun the backtest on it unless the measured share is far from 0.5.

## PENDING
- Repo scrub of third-party addresses: DONE Dec 8 (see RECHECK below). Making the repo public is still the owner's step.
- Live mainnet execution: not built, shadow only, already in the not-proven list.
- Video: show Claude (MCP client) planning a shadow exit in plain words, then the per-tick reasons, then the oneshot_is_fine refusal on a small position. Video last, after F1-F6 are fixed.

## FIXES (Dec 7 2026)

**F1 fixed.** `src/plan.ts`: at plan creation exitus takes the one-shot Jupiter quote of the whole position and a $1 reference quote, computes the loss with the engine's own definition (1 - out / (tokens x reference price)) and, if it is no more than the plan's per-slice limit, refuses with `oneshot_is_fine` ("Sell now ..."), showing the loss vs the $1 reference, the loss vs CoinGecko spot and the limit. REST returns HTTP 409 with these numbers in `details`; MCP returns the code and message; the page shows both numbers and a button "Start the shadow run anyway (logged as an override)". Override: `override_oneshot: true` is stored in `plans.oneshot_override` and written to the log (`plan override oneshot_is_fine: ... reason: ...`); a failed reference quote refuses with `quote_failed` instead of guessing. Operator waves pass `operator wave` as the override reason. Evidence: 5 new engine tests (refusal with numbers and no plan row created; 0.009999 loss refused and 0.010001 starts; uses the plan's own limit; override stored and logged, none stored when not needed; failing reference quote) and 1 API test (HTTP 409 with both numbers, override logged, MCP refusal text), plus 1 F4 default-hours test. `npm test`: 50 pass, 0 fail, 3 localnet skipped. Live check: see the live verification line at the end of this section.

**F2 fixed.** The sentence "exitus cuts impact cost; it does not protect you from the price falling while it waits, so the floor matters." is on the page under the plan form heading, in the README status line and in the `plan_exit` MCP description. Floor check: `FLOOR_PCT` (default 0.7) is applied in the headline run. Same 20 pools, same data, 18,036 common `stack` cases, run with FLOOR_PCT=0.7 and with no floor: the floor skipped at least one selling hour in 1,049 cases (5.8%), none without it; sold share differs in 869 cases. Median gain, floor vs no floor: 24 h $2k 0.26 vs 0.25; 24 h $10k 2.12 vs 2.17 (sold 74% vs 77%); 24 h $25k 3.52 vs 3.59 (29% vs 31%); 72 h $2k 0.31 vs 0.27; 72 h $10k 2.93 vs 2.94; 72 h $25k 5.69 vs 5.75 (81% vs 92%); share of worse cases within 1 point. The floor was applied, so the published backtest (21 pools, 39,828 cases) was NOT rerun. Caveat now written in BACKTEST.md: in the model the floor only stops selling and the unsold remainder is still valued as dumped at the deadline, so it barely changes the numbers and does not rescue falling-price cases. `backtest.mjs` now counts `floorHours` per case.

**F3 fixed.** Every gain on the page and in BACKTEST.md has the share sold beside it ("+2.8% (26% sold)"). New columns: share of cases that sold 90% or more, and median gain on those vs on the rest; p10, p90 and worst case carry their sold share. Computed from the published `cases.csv` (`backtest/extras.py`, no re-simulation). Stack mode, cases that sold 90%+ / median gain on them / on the rest: 24 h $2k 67% / +0.3% / +0.0%; $10k 45% / +1.8% / +0.5%; $25k 32% / +4.9% / +1.3%; 72 h $2k 75% / +0.3% / -0.1%; $10k 62% / +2.7% / +0.1%; $25k 47% / +6.2% / +2.1%. Median sold share at $25k / 24 h is 26%.

**F4 fixed.** Default horizon: 72 h from $5,000 up, 24 h below (`defaultHours` in `src/api.ts`, test added; the page switches the field when the amount changes; the MCP schema states it). Basis (stack medians, 24 h to 72 h): $2k +0.1% to +0.1%, losing cases 45% to 45% (tie, so 24 h); $10k +1.3% to +1.9%, losing 35% to 33%, sold 65% to 100%; $25k +2.8% to +4.1%, losing 29% to 25%, sold 26% to 76%. Cost of 72 h: p10 at $10k -5.9% vs -5.3%, three days of price exposure. The $5,000 switch is a judgement (no backtest size between $2k and $10k); the page says so.

**F5 fixed.** The headline line itself reads "exitus shadow mode: nothing is sold" (h1 and page title), and the intro paragraph starts "Shadow mode: it plans and simulates, it does not sell or sign anything."

**F6 measured, no rerun.** Buy share of volume from the CoinGecko token-level trades the rule-2 wave-1 shadow runs recorded (20 ticks each, about 100 minutes per token): QBTC 0.489 by USD (0.593 by count); QST 0.703 (0.273 by count; buys $5,488 vs sells $2,315); STONK 0.535 (0.510). Volume-weighted over the three: 0.534; per-tick medians 0.46 / 0.51 / 0.50. That is close to the 0.5 assumption overall; QST is an outlier on small volume and the sample is three tokens and about 100 minutes, so 0.5 stays unverified beyond that. Reported in BACKTEST.md next to the assumption; backtest not rerun.

Wave-1 runs 5 to 8 were checked after the interruption and were still ticking (21 ticks each, status active, waves 2 and 3 still scheduled) before the redeploy.

**Live verification (Dec 7 2026, after pm2 delete/start/save of `exitus`).** `POST /api/plans` with a $60 position returned HTTP 409 `oneshot_is_fine`: one sale quotes 0.22% loss vs the $1 reference (-0.88% vs CoinGecko spot), limit 1.00%. The same call with `override_oneshot:true` returned 201 (plan #10, override "visitor override", deadline defaulted to 24 h with the note); MCP `plan_exit` returned the same refusal text with the code. Plan #10 was a test run and is cancelled (cancel token not kept, so cancelled by operator on the box). Runs 5-8 kept ticking across the restart (21 ticks at 15:35Z, 22 at 15:36Z, status active); waves 2 and 3 still scheduled. The page shows the new headline, trade-off sentence and the sold-share table (checked in Brave, no console errors). Cloudflare gives static files a 4 h browser cache, so the page assets are now versioned (`app.js?v=2`, `style.css?v=2`, `summary.json?v=2`).


## RECHECK Dec 8 2026 (Claude, submission prep)

Scope: fresh clone, live endpoints, hostile inputs on REST and MCP, shadow mode signs nothing, scrub, attribution, listing rules. No submit, repo still private, no secret printed.

| # | Check | Result | Evidence |
|---|---|---|---|
| A1 | Fresh clone builds and tests | PASS | Clone of the repo (15 commits after the rewrites; 14 at the first run), `npm ci` 0 vulnerabilities, `npm test`: 66 tests (63 pass, 3 localnet skipped) before the fixes below, 67 tests (64 pass, 0 fail, 3 skipped) after. No `.env` in the clone. |
| A2 | Live endpoints | PASS | /, /app.js, /style.css, /api/health (mode shadow, keyConfigured true), /api/runs, /api/track, /api/runs/N, /backtest/*, /mcp answer as documented. Runs 5 to 7 active, run 8 finished, 1 to 4, 9, 10 cancelled. PM2 exitus and exitus-tunnel online. |
| A3 | Hostile REST input (94 cases against the live URL: bad mints, 10k-char mints, null bytes, emoji, wrong types, negative and huge amounts, 1e999, NaN, odd bodies, deep nesting, duplicate and `__proto__` keys, wrong content types, 5 MB body, path tricks including encoded `..`, `.env`, `.git`, db and source paths, 20 KB URLs, PUT/DELETE/PATCH/TRACE) | FAIL then PASS | Every case now returns a 4xx with a code, or a named upstream 502. No stack, path or secret in any body. Three FAILs found, fixed, retested (F7 to F9 below). |
| A4 | Hostile MCP input (45 cases: bad JSON, 300-item batch, junk batch, odd ids, params null or array, unknown tools, bad args for all three tools, `mode: live`, `participation: 5`, prompt-injection text in the mint field, wave-run cancel with wrong, missing, number and 7 KB tokens) | PASS | All answered as JSON-RPC errors or `isError` results. Wave runs 5 and 8 could not be cancelled (`not_cancellable`). Run ids 1.5, "8", -1 refused. Oversize MCP body now gets HTTP 413 (see F7). |
| A5 | Shadow mode signs nothing | PASS | (a) No signer, keypair, secretKey, sendTransaction, signTransaction or simulateTransaction identifier in `src/` outside `src/chain/` and tests. (b) `src/chain/` is excluded from the deploy tarball: the box's `/opt/exitus/dist` has no chain directory and no match for sendTransaction, signTransaction or Keypair. (c) The box's `.env` holds only COINGECKO_API_KEY, COINGECKO_PLAN, PORT, EXITUS_DB (names checked, values not read); no key file in /opt/exitus. (d) The only Solana RPC method the runtime calls is getAccountInfo (mint check). (e) `live_not_enabled` skip in `src/tick.ts`; tests prove a `mode: live` request is ignored and the stored plan is shadow (extended in F7 to F9 test). |
| A6 | Abuse limits | PASS | The attack itself hit the limit: `rate_limited: at most 4 plans per hour` came back from the live MCP and REST. |
| A7 | Browser access to the API | INFO | `access-control-allow-origin: *`, GET/POST/OPTIONS. Public API with no cookies and no credentials; limits are per Cloudflare client IP. Not changed. |
| A8 | Amounts as strings | INFO | `"500"` and `"1e3"` are accepted as numbers (MCP clients often send strings). Range checks still apply. Not changed. |
| A9 | Emoji or odd ticker text | INFO | A query CoinGecko search cannot answer in 12 s returns 502 `data_unavailable:coingecko_search` with the call named. Capped at 20 lookups per visitor per hour. |

**F7 fixed (found in A3 and A4).** A body over 8 KB (a 10,000-character mint, a deeply nested body, a 300-item MCP batch) made the server destroy the socket before answering: the client saw a dropped connection, Cloudflare showed 502. Now the server answers 413 `too_large`, then closes the connection. `src/api.ts` `readBody`; test `bad plan inputs are refused...` now asserts the 413 (it used to accept anything).

**F8 fixed.** A mint CoinGecko does not know (for example the all-ones system program address) came back as 502 `data_unavailable:coingecko_price`, which reads as an outage. CoinGecko answering 404 for the mint now returns 404 `token_not_found`; a real CoinGecko 5xx is still a 502. Test added for both.

**F9 fixed.** A mint field of any length or with control characters (null bytes, CR/LF) reached the CoinGecko search before any check. Now `bad_mint` (400) for more than 64 characters or any control character, before the rate limiter and before any CoinGecko call. Tests added.

Retest after redeploy (8 Dec 2026): the 94 REST cases and 45 MCP cases above were rerun against the live URL; the only line the script still marks is the MCP 10k-char mint, where the script expected a JSON-RPC answer and the server now correctly answers HTTP 413 `too_large`.

**Scrub (A10) PASS after rewrite.** Method: every base58 string of 32 to 44 characters and every 0x address in all 13 original commits, including the gzipped backtest CSVs, plus the base64 payment header in `gates/h.txt` decoded by hand. Regex tested on a known positive first (the STONK mint matched). Result: the only third-party wallet-class addresses in history were in `gates/h.txt`, a raw dump of CoinGecko's x402 402 response, which carries CoinGecko's Solana payTo, its fee payer, and its Base and Polygon payTo, in base64, in all 13 commits. LOG.md already shows them shortened (first 5 + last 4). Everything else is a token mint, a pool address (public market identifiers, listed in docs/backtest/pools.json and needed to reproduce the backtest), a program id, the author's own agent wallet and test transaction signatures, a local-validator signature, or lockfile hashes. No trader, holder or position address was ever stored (the trade rows' `tx_from_address` column was read at runtime and never saved). Fix: `gates/h.txt` removed from every commit with git filter-repo, reflog expired, objects pruned; a re-scan of all 14 commits finds 0 hits, and the same scan found the file in 13 commits before (positive control). A second rewrite pass removed the author's first name from two docs (R8). Evidence of the 402 stays in LOG.md (G4) and `gates/x402/`.

**PENDING**
- Repo is private. After the force-push, GitHub may keep the old commits reachable by their old SHAs inside this private repository for a while. Before making it public, either delete and recreate the repo from this clean history, or ask GitHub support to garbage-collect it.
- Demo video, connector screenshot, public flip, X post: owner steps (CHECKLIST.md).
- Live execution: not built (unchanged).

### Rules recheck against the live listing (read from the listing API on Dec 8 2026)

Listing: superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data, status OPEN, deadline 2026-12-15 23:59:59 UTC, type hackathon. Seven form fields, same as 7 Dec.

R1 First commit Dec 6 or later: PASS. First commit 2026-12-07 14:01:17 +0200, author and committer dates; all 15 commits are Dec 7 or Dec 8.
R2 README with setup steps: PASS. "Run it from this README".
R3 .env.example with no real keys: PASS. Tracked, variable names and placeholders only; the live key value does not occur in the tree.
R4 README section "How Coingecko API is used": PASS. Heading renamed to the listing's wording on Dec 8.
R5 README section "How Solana is used": PASS.
R6 Two to four screenshots or GIFs: PASS with 3 (run tick table, refusal, backtest); the 4th, the connector chat, is the owner's to add.
R7 No keys in history: PASS. The live key value (27 characters, sha256 prefix b45c6228) searched with a fixed-string match in all 15 commits and the working tree: 0 hits (rechecked after the last rewrite); pattern scan for CG- keys, 64-byte arrays, PEM, sk-, xox, ghp_ also 0; positive control passed.
R8 No legal name: PASS after fix. The legal name does not appear in any file or commit. The author's first name appeared twice (LOG.md, docs/CONNECTOR.md); removed from the tree and from history. Commit identity is seekdaseek with the GitHub noreply address on all commits; no personal email anywhere.
R9 Coingecko data attributed per the attribution guide: PASS. "Data by CoinGecko" is not an allowed form; replaced with "Data provided by CoinGecko" linked to https://www.coingecko.com on the page (header and footer), /api/health and every API answer, the MCP server instructions and every MCP payload (also errors), README and docs. Deployed and checked live Dec 8. Note: the guide's on-chain text form is "On-chain data provided by GeckoTerminal"; the owner asked for the CoinGecko form everywhere, which the guide also lists as "Powered by Coingecko API".
R10 Coingecko API data is core: PASS. Token trades size every slice; spot, pool data, OHLCV and search feed the rest.
R11 Project built during the hackathon: PASS. New project, first commit Dec 7; README says so.
R12 Uses Solana: PASS. Solana onchain data, mint account reads over Solana RPC, Jupiter quotes for the Solana pair; no wallet or signing (stated).
R13 No endorsement claims ("partner", "official data partner", "endorsed by"): PASS. Searched README, JUDGE_GUIDE, page and docs: none.
R14 Public GitHub repo: PENDING. Private on purpose until the owner flips it (see PENDING above).
R15 Demo video up to 3 minutes, viewable by anyone: PENDING. Not recorded. VOICEOVER.md is 386 words, 2:39 at 145 words a minute.
R16 Live link works: PASS. /api/health ok, mode shadow, keyConfigured true.
R17 One project, one track: PASS as far as this repo goes. exitus is the AI Agents entry only.
R18 Leaked keys or fabricated results: PASS. No key in history (R7). Every number in the voiceover comes from run 8, a finished run, read from the live API; backtest losing cases are published.
R19 Tag @coingecko_api and @superteam when building in public: PENDING. X post text is in SUBMISSION-agents.md, owner posts it.
R20 Access terms: INFO. The key is the hackathon Analyst key, server side only, never shared or published; it ends Dec 31 2026 and the access-form deadline (Dec 12) is not a constraint now that the key is issued.
