# exitus backtest: a MODEL, not fills

Every number here is computed from CoinGecko hourly OHLCV and pool reserves with the formulas below. Nothing was sold. Real fills differ (routing across pools, concentrated liquidity, MEV, other traders reacting to our sells). Data by CoinGecko (https://www.coingecko.com/).

Pools: 21 long-tail Solana pools (liquidity $25k to $1.5M, at least 10 days of hourly history), 39,828 cases = pool x start hour (every 6 h) x size x horizon x impact mode. Cases from the same pool overlap in time, so they are NOT independent; read the table as a distribution, not as 39,828 separate trials. List of pools: `pools.json`; every case: `cases.csv`; every case where exitus came out worse: `losing-cases.csv` (nothing removed).

## Model

- One-shot: the whole size sold at once at the start-hour open into a constant-product pool whose reserve value is the pool's CURRENT liquidity L (the history of liquidity is not available, so L is held constant): proceeds = s / (1 + 2s/L).
- exitus: each hour sells at most 10% of an assumed buy volume = 50% of that hour's total USD volume (OHLCV has no buy/sell split: an assumption), in 12 ticks, at the hour's average of open/high/low/close, never under 70% of the start price, until the deadline (24 h or 72 h). Two impact modes: `stack` = the hour's slices stack on the pool as one trade (conservative); `recover` = the pool fully recovers between ticks (the shadow-mode assumption: our sells do not change what other traders do).
- HEADLINE value of exitus = cash sold + what is left, valued as if it were dumped in one trade at the deadline (pays the pool's impact). exitus itself never dumps; this only prices the remainder without flattering it. Valuing the remainder at spot with no impact is in `cases.csv` (`exitusMarkedTotal`).
- Gain = exitus value minus one-shot proceeds, as % of the position. It contains two things: EXECUTION (less impact by slicing) and DRIFT (the price moves while exitus still holds the unsold part). `execGainUsd` isolates execution by holding the price at the start price.

## Results (impact mode `stack`, conservative)

| size | horizon | cases | exitus worse than one-shot | median gain | p10 | p90 | median execution-only gain | median share sold | worst case |
|---|---|---|---|---|---|---|---|---|---|
| $2,000 | 24 h | 3,403 | 45% | +0.1% | -6.3% | +12.9% | +0.5% | 100% | -44% |
| $10,000 | 24 h | 3,403 | 35% | +1.3% | -5.3% | +21.5% | +1.8% | 65% | -41% |
| $25,000 | 24 h | 3,403 | 29% | +2.8% | -3.7% | +24.3% | +3.3% | 26% | -34% |
| $2,000 | 72 h | 3,235 | 45% | +0.1% | -6.9% | +17.1% | +0.9% | 100% | -51% |
| $10,000 | 72 h | 3,235 | 33% | +1.9% | -5.9% | +29.9% | +2.7% | 100% | -38% |
| $25,000 | 72 h | 3,235 | 25% | +4.1% | -3.9% | +41.7% | +4.7% | 76% | -27% |

Impact mode `recover` (optimistic) is in `summary.json`; it shifts the medians up by 0.3 to 0.8 points.

## What this says, plainly

- Slicing helps most when the position is large against the pool: at $25k the median execution-only gain is a few percent of the position; at $2k it is about zero because $2k barely moves most of these pools.
- exitus loses to one-shot in a large minority of cases (25% to 45% depending on size and horizon). Most losing cases are DRIFT, not execution: of the losing `stack` cases, 91% had a positive execution-only gain and 87% had a price that fell over the window (computed from `cases.csv`). Selling slowly is a bet that the price holds; one-shot is not. At 24 h a $25k position is only about a quarter sold in the median case: the rest is left unsold by design.
- The mean gain is far above the median because of cases where the price rose while holding. Do not read the mean as a benefit of the method.
- The worst cases lose 27% to 51% of the position relative to one-shot: a falling token with an unsold remainder.

## Not modelled

Historical liquidity (L is today's); routing over several pools and concentrated liquidity (the model is one constant-product pool, conservative on deep pools); slippage and fees beyond impact; MEV and sandwiching; buy/sell split (assumed 50/50); our own sells changing other traders' behaviour; the 300-trade window limit and Jupiter quote noise that the live engine faces; exits where the token is delisted or the pool is pulled.

## Pools

| pool | liquidity | 24 h volume | hourly history | cases (stack) | exitus worse | median gain |
|---|---|---|---|---|---|---|
| LAURA / WBTC | $28,170 | $628,787 | 741 h | 696 | 49% | +0.4% |
| CALLOOOR / SOL | $29,565 | $186,780 | 1359 h | 1,314 | 49% | +0.0% |
| duh / SOL | $31,250 | $291,441 | 644 h | 600 | 13% | +24.1% |
| JIMMY / SOL | $31,342 | $80,723 | 329 h | 282 | 17% | +19.0% |
| PQC / SOL | $45,591 | $128,415 | 1170 h | 1,128 | 50% | -0.0% |
| QI / SOL | $98,647 | $440,487 | 1001 h | 954 | 34% | +5.2% |
| AgenC / SOL | $126,658 | $211,821 | 1001 h | 954 | 31% | +5.0% |
| Pois / SOL | $128,346 | $820,293 | 1358 h | 1,314 | 18% | +0.0% |
| QST / SOL | $156,743 | $288,875 | 1182 h | 1,140 | 57% | -0.9% |
| FLOAT / SOL | $177,968 | $72,025 | 952 h | 906 | 31% | +5.1% |
| mihao / SOL | $209,091 | $515,430 | 1000 h | 954 | 21% | +6.8% |
| STRK / USDC | $212,804 | $2,444,825 | 1124 h | 1,080 | 36% | +1.4% |
| JOB / SOL | $227,468 | $1,087,944 | 979 h | 936 | 24% | +5.3% |
| TripleT / SOL | $230,214 | $239,063 | 1000 h | 954 | 32% | +3.1% |
| CLAUDIA / SOL | $478,988 | $748,542 | 1000 h | 954 | 38% | +2.0% |
| STONK / SOL | $767,161 | $671,686 | 1020 h | 978 | 40% | +1.1% |
| AVA / SOL | $925,300 | $9,934,439 | 1001 h | 954 | 44% | +0.4% |
| neet / SOL | $1,140,220 | $243,970 | 1000 h | 954 | 41% | +0.7% |
| KMNO / USDC | $1,184,970 | $2,286,597 | 1000 h | 954 | 23% | +0.8% |
| CATE / SOL | $1,221,234 | $354,561 | 1000 h | 954 | 40% | +0.7% |
| BIRB / USDC | $1,484,577 | $1,380,902 | 1000 h | 954 | 33% | +0.6% |

Reproduce: `node --env-file=<env with COINGECKO_API_KEY> backtest/backtest.mjs OUTDIR` (the list of pools changes with the day's trending and new pools; the committed outputs are the run of 7 Dec 2026).
