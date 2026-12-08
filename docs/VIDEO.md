# exitus demo video: shot list

Target 2:40, hard limit 3:00 (the listing says up to 3 minutes). Voiceover text: docs/VOICEOVER.md (386 words, 2:39 at 145 words a minute); its blocks match the scenes below. Screen only, no face needed. Browser: Brave, window 1440 wide, zoom 110%. Close every other tab first. Never show .env, a terminal with keys, or the VPS.

## Before recording (10 minutes)
1. https://exitus.ochinimus.app/api/health shows mode shadow, keyConfigured true, activePlans 3 or more. Wave 1 runs 5 to 7 keep ticking; run 8 (STONK $25k) is finished.
2. Open run 8 under Track record. Read these off the page and compare with docs/VOICEOVER.md: one sale quoted 1.75% below spot, the slices 0.28% below spot, 58 slices, $24,563 for one sale, $25,591 for the slices. Run 8 is finished, so they do not change. If the page shows anything else, trust the page and fix the voiceover.
3. Claude connector added and switched on in a fresh chat (docs/CONNECTOR.md). Tested by hand on Dec 7: "plan a shadow exit of $3,000 of STONK over a day" reached plan_exit and returned oneshot_is_fine. Run that prompt once off camera; the server resolves the ticker itself, so no mint is needed. The two loss numbers in that answer move with the market, so read them off the screen, do not say them from memory. Visitor limit: 4 plans per hour per IP, and a refusal does not create a plan.
4. Do not create a $25,000 plan on camera: that path is untested. The proof scene uses run 8, which already ran.

## Scenes (time is where each starts)

0:00 Scene 1, the hook. Run 8 facts block, both loss numbers side by side (1.75% for one sale, 0.28% for the slices). Say the number in the first sentence.

0:20 Scene 2, what it does. Home page top: headline "exitus shadow mode: nothing is sold" held 3 seconds, slow scroll to the trade-off sentence under "Plan an exit". Shows: shadow mode, the trade-off, the CoinGecko credit line.

0:44 Scene 3, Claude in plain words. Claude chat with the exitus connector on. Type: Plan a shadow exit of $3,000 of STONK over a day. Expand the plan_exit tool call, then Claude's answer: sell now, both loss numbers and the limit readable, pause on them 4 seconds. Point at the resolved token name and mint in the reply. Shows: the oneshot_is_fine refusal.

1:12 Scene 4, the proof. Run 8 tick table, scrolled slowly. Stop on a sell row (Buys observed, Allowed, Sold, Slice got, Loss vs $1 ref, Loss vs spot); cursor on Sold not above Allowed. Stop on a skipped row and read its Reason cell aloud.

1:46 Scene 5, the comparison. Run 8 facts block: what the slices got against what one sale quoted at the start, both loss numbers. Say that price drift is inside the gap.

2:12 Scene 6, what is not proven. Backtest table with the "median gain (share sold)" column, then the README "What is not proven" list for 3 seconds.

2:30 Scene 7, close. Home page top again, then the end card: exitus.ochinimus.app, github.com/seekdaseek/exitus, "Data provided by CoinGecko".

## Rules
- Say "shadow mode, nothing is sold" in scene 1 and in scene 7.
- No claim that it sold anything, that it beats selling at once, or that it trades live.
- After recording: take the connector screenshot for the README if not done, upload the video (viewable by anyone with the link), put the link in field 2 of SUBMISSION-agents.md, re-run the key scan.
