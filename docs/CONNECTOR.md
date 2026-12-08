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
7. Send the request in plain words:
   Plan a shadow exit of $3,000 of STONK over a day.
8. Claude asks to allow the tool call; allow it.

Team or Enterprise plans: an Owner adds it under Organization settings, then Connectors; members connect themselves. The free plan allows one custom connector.

## What to expect

- STONK at $3,000 over 24 h returns `oneshot_is_fine` (measured 7 Dec 2026: one sale quotes a 0.38% loss against the $1 reference, 0.12% against spot, limit 1.00%). Claude should tell you to sell now, with both numbers.
- To see a plan created, use a size where one sale loses more than 1% (STONK at $25,000 quoted about 1.75% against spot on 7 Dec; not re-checked at other sizes). Or say "start it anyway", which makes Claude set `override_oneshot`.
- Ask "how is run N doing?" for `run_status`: the per-tick reasons, sold vs allowed, the one-shot comparison.
- Cancel a plan you made: `cancel_exit` with the cancel token the plan showed once. Wave runs cannot be cancelled this way.

## Refusals are answers, not failures

`plan_exit` returns a refusal (`oneshot_is_fine`, `ambiguous`, `token_not_found`, a mint it cannot reason about) as a normal tool result with `decision: refused`, the reason, the resolved token and mint, and for `oneshot_is_fine` both loss numbers. Claude shows it as a normal answer. A started run has `decision: planned`. `isError` is true only for bad input, rate limits, an upstream outage or an internal fault. (Changed 8 Dec 2026: before that, refusals came back as errors and Claude's UI showed "Plan exit Failed".)

## Tickers and names

`plan_exit` takes a mint address, a ticker or a name in the same field. A ticker is resolved by exitus itself with CoinGecko onchain search on Solana, so it works in clients that have no CoinGecko MCP: exact ticker or name match (case-insensitive), pools counted only when their reserves are at most 100 times their 24h volume (impostor tokens report absurd reserves), liquidity summed per token, deepest wins. If the two deepest are within 3x of each other the call refuses with `ambiguous` and the top 3 (name, mint, liquidity); repeat with the mint. If nothing real matches: `token_not_found`. Every reply, plan or refusal, names the resolved token and mint, so check them.

## Tested vs not tested

- Tested by hand, 7 Dec 2026, in a real Claude chat with the custom connector added: "plan a shadow exit of $3,000 of STONK over a day" reached `plan_exit` (Claude resolved the mint 6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx itself) and returned `oneshot_is_fine` with 0.48% loss against the $1 reference and 0.52% against CoinGecko spot. A screenshot of that chat exists (taken by the author).
- Tested by direct JSON-RPC against the live URL: initialize, tools/list, tools/call; `GET /mcp` returns 405 with `Allow: POST`; the official MCP SDK client over HTTP and stdio.
- Numbers move with the market (the same request measured 0.38% / 0.12% earlier the same day).
- Not tested: clients other than Claude. The ticker path inside exitus is covered by unit tests and a live check (see LOG.md).
