# exitus demo video: shot list (record Dec 9 2026, two days of wave-1 data)

Target length 2:40, hard limit 3:00 (the listing says up to 3 minutes). Voiceover text: docs/VOICEOVER.md, timed to these shots. Screen only, no face needed. Browser: Brave, window at 1440 wide, zoom 110%. Close every other tab first. Never show .env, a terminal with keys, or the VPS.

## Before recording (10 minutes)
1. https://exitus.ochinimus.app/api/health: mode shadow, keyConfigured true, activePlans 4 or more. Wave 1 (plans 5 to 8) ends Dec 10 13:50Z, so on Dec 9 they are still running with about 48 hours of ticks.
2. Claude connector added and switched on in a fresh chat (docs/CONNECTOR.md). It was tested by hand on Dec 7: "plan a shadow exit of $3,000 of STONK over a day" reached plan_exit and returned oneshot_is_fine. Do the two prompts below once off camera anyway; the server also resolves a ticker itself, so the prompts can say STONK with no mint.
3. Pick the run for scene 3: the STONK $25k run (plan 8) or the QBTC run with the most refusals. Open it once and note the tick where a refusal reason appears (for example below_floor or no_buy_volume), and a tick that sold. Read the numbers off the page at recording time; do not use any number from this file.
4. Check the one-shot size for scene 2b: STONK at $25,000 quoted about 1.75% loss against spot on Dec 7, so it should create a plan. Untested at other sizes. If it refuses, say "start it anyway" in the prompt instead (scene 2b alt).
5. Any plan made during recording is a visitor plan. Save its cancel token, cancel it after (POST /api/runs/ID/cancel).

## Shots (time is where it should start)

0:00 to 0:12 Scene 1, the page, shadow-mode line.
- Full page top at https://exitus.ochinimus.app. The headline "exitus shadow mode: nothing is sold" is visible and held for 3 seconds. Slow scroll to the trade-off sentence under "Plan an exit".
- Shows: shadow mode, the honest trade-off, the data credit.

0:12 to 0:50 Scene 2a, the Claude connector, plain words, the refusal.
- Claude chat with the exitus connector on. Type: Plan a shadow exit of $3,000 of STONK over a day.
- Show the tool call to plan_exit expand, then Claude's answer: sell now. The two numbers (loss vs the $1 reference and vs CoinGecko spot) and the limit must be readable on screen; pause on them 4 seconds.
- Shows: oneshot_is_fine refusal, the agent telling the user not to use it.

0:50 to 1:10 Scene 2b, a plan that does start.
- Prompt: Now the same for $25,000 over three days (say STONK, the server resolves it; the reply names the token and mint, point at them). Claude calls plan_exit, shows the run id, the one-shot quote and the cancel token (blur or crop the token).
- Alt if refused: say "start it anyway" to show override_oneshot, and say the override is logged.

1:10 to 1:55 Scene 3, per-tick reasons, sold vs allowed.
- Open the track record, click one wave-1 run. Show the facts at the top, then scroll the tick table slowly.
- Stop on a sell tick: columns Buys observed, Allowed, Sold, Slice got, Loss vs $1 ref, Loss vs spot. Highlight with the cursor that Sold is not above Allowed.
- Stop on a refusal tick and its Reason cell (for example below_floor, no_buy_volume or slice_below_minimum). Say the reason aloud.
- Shows: sold vs allowed, a reason for every tick.

1:55 to 2:20 Scene 4, the one-shot comparison.
- Same run, the comparison block: what the slices got against what one sale of the whole position quoted at the start; both loss numbers side by side; the "slices + unsold" figure.
- Shows: the comparison and the fact that price drift is inside the difference.

2:20 to 2:42 Scene 5, what is not proven.
- Scroll to the backtest table: the "median gain (share sold)" column; zoom on the $25k 24 h row, 26% sold. Then the README "What is not proven" list for 3 seconds.
- Shows: honest numbers, a model not fills.

2:42 to 2:50 Scene 6, close.
- Back at the top: headline again with "shadow mode: nothing is sold", then the URL and "Data provided by CoinGecko" line. End card text: exitus.ochinimus.app, github.com/seekdaseek/exitus.

## Rules
- Every number said in the voiceover is read from the screen at recording time. Replace the bracketed values in VOICEOVER.md.
- Say "shadow mode, nothing is sold" in scene 1 and again in scene 6.
- No claim that it sold anything, that it beats selling at once, or that it is live-trading.
- After recording: cancel the test plans, take 2 to 4 screenshots for the README (page, tick table, refusal, connector chat), re-run the key scan, upload, put the link in field 2.
