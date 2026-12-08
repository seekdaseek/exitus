# exitus: what has to be true before submit (Dec 15, last day, by hand)

Deadline 2026-12-15 23:59:59 UTC. Listing: superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data (read live 7 Dec 2026). Mark each line when you have seen it with your own eyes.

## Listing requirements (what to submit)
- [ ] Public GitHub repo. It is PRIVATE now. Do not flip it before the scrub below. Open the link logged out to check.
- [x] README has setup steps and an .env.example with no real keys. Done: renamed by hand (commit a45aed6), checked no values in it.
- [x] README has "How Coingecko API is used" and "How Solana is used" (headings checked 8 Dec 2026).
- [ ] README has 2 to 4 screenshots or GIFs. Three are in (run tick table, refusal, backtest, docs/screenshots/, taken from the live page 7 Dec 2026). Add the Claude connector chat screenshot as docs/screenshots/connector-chat.png and one README line for it (that makes 4, the maximum). Retake the run table after the Dec 9 recording if you want newer ticks.
- [x] "Data provided by CoinGecko", linked to https://www.coingecko.com, on the page (header and footer), in /api/health and every API answer, in the MCP server instructions and in every MCP payload, README and docs. Deployed and checked live 8 Dec 2026. Check the page and /api/health again on the day.
- [x] The listing wants an existing project to describe what was built from 1 Dec. exitus is new: first commit 7 Dec 2026 14:01 +0200 (git log), and the README says so in one line.
- [x] No leaked keys. 8 Dec 2026: the live key value (27 characters, sha256 prefix b45c6228) searched with fixed-string match in all 15 commits and the working tree: 0 hits; positive control passed. Re-run before going public, and after any new commit.
- [ ] Demo video up to 3 minutes, on YouTube, Loom or X, viewable logged out. Link goes in form field 2.
- [ ] Live link: the page https://exitus.ochinimus.app answers and /api/health shows keyConfigured true and activePlans above 0.
- [ ] One project per track: exitus is the AI Agents entry only.

## Before the repo goes public
- [x] Scrub done 8 Dec 2026, history rewritten: see AUDIT.md RECHECK Dec 8. The repo is still private; making it public is your step.
- [ ] Commits show one human author (seekdaseek). No co-author lines.
- [ ] docs/backtest/*.csv are git-ignored by size; the .gz copies are the published ones. Confirm the links in BACKTEST.md open from the public repo.

## Data and runtime on the day
- [ ] Waves: wave 1 should be finished or near its end (Dec 10 13:50Z), wave 2 started Dec 10 18:00Z, wave 3 started Dec 13 18:00Z. Check /api/track: no wave shows an error.
- [ ] PM2 `exitus` and `exitus-tunnel` online on the VPS, restarts not climbing.
- [ ] CoinGecko Analyst key ends 31 Dec 2026. Do not rely on the live page after that; say so in the README.
- [ ] The README test count (65 pass, 3 skipped) still matches `npm test`.

## Honesty lines (must stay true in every text)
- Shadow mode: nothing was sold, nothing signed. Say it in the video's first 10 seconds and in field 5.
- The backtest is a model. Gains are quoted with the share sold beside them.
- Live execution is not built.

## The X post (the listing says: tag @coingecko_api and @superteam)
- [ ] Post from @ochinimus with the video and the live link, tagging exactly @coingecko_api and @superteam.
