# exitus: what has to be true before submit (Dec 15, last day, by hand)

Deadline 2026-12-15 23:59:59 UTC. Listing: superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data (read live 7 Dec 2026). Mark each line when you have seen it with your own eyes.

## Listing requirements (what to submit)
- [ ] Public GitHub repo. It is PRIVATE now. Do not flip it before the scrub below. Open the link logged out to check.
- [x] README has setup steps and an .env.example with no real keys. Done: renamed by hand (commit a45aed6), checked no values in it.
- [ ] README has "How the CoinGecko API is used" (yes, line 9) and "How Solana is used" (yes, line 22).
- [ ] README has 2 to 4 screenshots or GIFs. Three are in (run tick table, refusal, backtest, docs/screenshots/, taken from the live page 7 Dec 2026). Add the Claude connector chat screenshot as docs/screenshots/connector-chat.png and one README line for it (that makes 4, the maximum). Retake the run table after the Dec 9 recording if you want newer ticks.
- [ ] "Data provided by CoinGecko" attribution shows wherever its data is shown: page, API answers, MCP text. Check the page and /api/health on the day.
- [ ] The listing says an existing project must describe what was built from 1 Dec. exitus was started 6 Dec 2026, so it is new; the README may say so in one line.
- [ ] No leaked keys. Scan on 7 Dec 2026 over tracked files and all git history found no CoinGecko key (the regex was tested on a known positive first). Re-run before going public, and after any new commit.
- [ ] Demo video up to 3 minutes, on YouTube, Loom or X, viewable logged out. Link goes in form field 2.
- [ ] Live link: the page https://exitus.ochinimus.app answers and /api/health shows keyConfigured true and activePlans above 0.
- [ ] One project per track: exitus is the AI Agents entry only.

## Before the repo goes public
- [ ] Scrub third-party addresses in LOG.md and gates/ (audit item, due before Dec 15). Then check `git log -p` does not still hold them, or squash the history.
- [ ] Commits show one human author (seekdaseek). No co-author lines.
- [ ] docs/backtest/*.csv are git-ignored by size; the .gz copies are the published ones. Confirm the links in BACKTEST.md open from the public repo.

## Data and runtime on the day
- [ ] Waves: wave 1 should be finished or near its end (Dec 10 13:50Z), wave 2 started Dec 10 18:00Z, wave 3 started Dec 13 18:00Z. Check /api/track: no wave shows an error.
- [ ] PM2 `exitus` and `exitus-tunnel` online on the VPS, restarts not climbing.
- [ ] CoinGecko Analyst key ends 31 Dec 2026. Do not rely on the live page after that; say so in the README.
- [ ] The README test count (63 pass, 3 skipped) still matches `npm test`.

## Honesty lines (must stay true in every text)
- Shadow mode: nothing was sold, nothing signed. Say it in the video's first 10 seconds and in field 5.
- The backtest is a model. Gains are quoted with the share sold beside them.
- Live execution is not built.

## The X post (the listing says: tag @coingecko_api and @superteam)
- [ ] Post from @ochinimus with the video and the live link, tagging exactly @coingecko_api and @superteam.
