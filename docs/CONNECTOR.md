# Add exitus as a custom connector in Claude

Endpoint: https://exitus.ochinimus.app/mcp
No login, no OAuth, no API key: leave every authentication field empty.

Steps (per Claude's current help pages, https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp and https://claude.com/docs/connectors/custom/add-unlisted):

1. Open Claude (claude.ai or the desktop app) and go to Customize, then Connectors.
2. Click Add custom connector.
3. Name: exitus. Remote MCP server URL: https://exitus.ochinimus.app/mcp  (exactly this, with the /mcp path, no port number).
4. Leave Client ID, Client secret and Request headers empty. Click Add.
5. The connector appears in the list with a "Custom" label. Click Connect if it asks.
6. In a new chat, open the tools menu (the "+" or tools icon under the message box) and switch exitus on for this chat.
7. Send the request. The tool takes a mint address, not a ticker, so give the mint:
   Plan a shadow exit of $3,000 of STONK (mint 6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx) over a day.
8. Claude asks to allow the tool call; allow it.

Team or Enterprise plans: an Owner adds it under Organization settings, then Connectors; members connect themselves. The free plan allows one custom connector.

## What to expect

- STONK at $3,000 over 24 h returns `oneshot_is_fine` (measured 7 Dec 2026: one sale quotes a 0.38% loss against the $1 reference, 0.12% against spot, limit 1.00%). Claude should tell you to sell now, with both numbers.
- To see a plan created, use a size where one sale loses more than 1% (STONK at $25,000 quoted about 1.75% against spot on 7 Dec; not re-checked at other sizes). Or say "start it anyway", which makes Claude set `override_oneshot`.
- Ask "how is run N doing?" for `run_status`: the per-tick reasons, sold vs allowed, the one-shot comparison.
- Cancel a plan you made: `cancel_exit` with the cancel token the plan showed once. Wave runs cannot be cancelled this way.

## Tested vs not tested

- Tested (7 Dec 2026): initialize, tools/list and tools/call against the live URL by direct JSON-RPC; `GET /mcp` returns 405 with `Allow: POST`; the official MCP SDK client over HTTP and stdio (earlier in the build).
- NOT tested: adding it through Claude's Connectors screen, and a plain-language request reaching `plan_exit` from a Claude chat. This machine's `claude` CLI session had expired OAuth, so a scripted client run failed before it reached the server. Do that run by hand before recording and note any wording of the tool text that confuses Claude.
- Claude may not know a token's mint from its ticker. Give the mint, or enable the CoinGecko MCP server in the same chat so it can look the mint up.
