# exitus backtest: a MODEL, not fills

Every number here is computed from CoinGecko hourly OHLCV and pool reserves with the formulas below. Nothing was sold. Real fills differ (routing across pools, concentrated liquidity, MEV, other traders reacting to our sells). Data provided by CoinGecko (https://www.coingecko.com).

Pools: 21 long-tail Solana pools (liquidity $25k to $1.5M, at least 10 days of hourly history), 39,828 cases = pool x start hour (every 6 h) x size x horizon x impact mode. Cases from the same pool overlap in time, so they are NOT independent; read the table as a distribution, not as 39,828 separate trials. List of pools: `pools.json`; every case: `cases.csv`; every case where exitus came out worse: `losing-cases.csv` (nothing removed).

## Model

- One-shot: the whole size sold at once at the start-hour open into a constant-product pool whose reserve value is the pool's CURRENT liquidity L (the history of liquidity is not available, so L is held constant): proceeds = s / (1 + 2s/L).
- exitus: each hour sells at most 10% of an assumed buy volume = 50% of that hour's total USD volume (OHLCV has no buy/sell split: an assumption), in 12 ticks, at the hour's average of open/high/low/close, never under 70% of the start price, until the deadline (24 h or 72 h). Two impact modes: `stack` = the hour's slices stack on the pool as one trade (conservative); `recover` = the pool fully recovers between ticks (the shadow-mode assumption: our sells do not change what other traders do).
- HEADLINE value of exitus = cash sold + what is left, valued as if it were dumped in one trade at the deadline (pays the pool's impact). exitus itself never dumps; this only prices the remainder without flattering it. Valuing the remainder at spot with no impact is in `cases.csv` (`exitusMarkedTotal`).
- Gain = exitus value minus one-shot proceeds, as % of the position. It contains two things: EXECUTION (less impact by slicing) and DRIFT (the price moves while exitus still holds the unsold part). `execGainUsd` isolates execution by holding the price at the start price.

## Results (impact mode `stack`, conservative)

| size | horizon | cases | exitus worse than one-shot | median gain (share sold) | cases that sold 90%+ | median gain: sold 90%+ / sold less | p10 (share sold) | p90 (share sold) | median execution-only gain | worst case (share sold) |
|---|---|---|---|---|---|---|---|---|---|---|
| $2,000 | 24 h | 3,403 | 45% | +0.1% (100%) | 67% | +0.3% / +0.0% | -6.3% (100%) | +12.9% (100%) | +0.5% | -44% (6%) |
| $10,000 | 24 h | 3,403 | 35% | +1.3% (65%) | 45% | +1.8% / +0.5% | -5.3% (23%) | +21.5% (71%) | +1.8% | -41% (13%) |
| $25,000 | 24 h | 3,403 | 29% | +2.8% (26%) | 32% | +4.9% / +1.3% | -3.7% (6%) | +24.3% (71%) | +3.3% | -34% (5%) |
| $2,000 | 72 h | 3,235 | 45% | +0.1% (100%) | 75% | +0.3% / -0.1% | -6.9% (100%) | +17.1% (100%) | +0.9% | -51% (12%) |
| $10,000 | 72 h | 3,235 | 33% | +1.9% (100%) | 62% | +2.7% / +0.1% | -5.9% (72%) | +29.9% (100%) | +2.7% | -38% (11%) |
| $25,000 | 72 h | 3,235 | 25% | +4.1% (76%) | 47% | +6.2% / +2.1% | -3.9% (9%) | +41.7% (99%) | +4.7% | -27% (38%) |

Read every gain with the share sold beside it (audit F3). "+2.8% at $25k / 24 h" is the median over cases in which exitus typically sold 26% of the position; it is not "selling $25k comes out 2.8% better". The unsold part is valued as dumped at the deadline price, which is a pricing convention, not a sale. The share-sold figures in the p10/p90/worst columns are the median share sold among the cases in the 5th to 15th and 85th to 95th percentile of gain, and of the single worst case. Computed from `cases.csv` by `backtest/extras.py`; nothing was re-simulated.

Impact mode `recover` (optimistic) is in `summary.json`; it shifts the medians up by 0.3 to 0.8 points.

## Horizon default (audit F4)

The page and API default to 72 h from $5,000 up and 24 h below. Basis, `stack` mode: at $10k the median gain is +1.9% at 72 h vs +1.3% at 24 h (losing cases 33% vs 35%, share sold 100% vs 65%); at $25k +4.1% vs +2.8% (25% vs 29% losing, 76% vs 26% sold); at $2k they tie (+0.1% both, 45% losing), so 24 h. Costs of 72 h: the p10 at $10k is slightly worse (-5.9% vs -5.3%) and the position is exposed to the price for three days. The $5,000 switch is a judgement: the backtest has no size between $2k and $10k.

## Floor check (audit F2)

The 70% floor (`FLOOR_PCT`, default 0.7) was applied in the published run. Check: the same 20 pools and the same data re-run with FLOOR_PCT=0 (no floor) against FLOOR_PCT=0.7, 18,036 common `stack` cases. With the floor, selling was skipped for at least one hour in 1,049 cases (5.8%); without it, 0. The sold share differs in 869 cases. Medians barely move (24 h $10k: +2.12% with the floor, +2.17% without; see AUDIT.md FIXES for every row). So no rerun was needed. Caveat, stated plainly: in this model the floor only stops selling, and the unsold remainder is still valued as dumped at the deadline price. It therefore does not rescue a falling-price case. Whether the floor helps live depends on the user's real alternative for the unsold part, which the backtest does not model.

## What this says, plainly

- Slicing helps most when the position is large against the pool: at $25k the median execution-only gain is a few percent of the position; at $2k it is about zero because $2k barely moves most of these pools.
- exitus loses to one-shot in a large minority of cases (25% to 45% depending on size and horizon). Most losing cases are DRIFT, not execution: of the losing `stack` cases, 91% had a positive execution-only gain and 87% had a price that fell over the window (computed from `cases.csv`). Selling slowly is a bet that the price holds; one-shot is not. At 24 h a $25k position is only about a quarter sold in the median case: the rest is left unsold by design.
- The mean gain is far above the median because of cases where the price rose while holding. Do not read the mean as a benefit of the method.
- The worst cases lose 27% to 51% of the position relative to one-shot: a falling token with an unsold remainder.

## Not modelled

Historical liquidity (L is today's); routing over several pools and concentrated liquidity (the model is one constant-product pool, conservative on deep pools); slippage and fees beyond impact; MEV and sandwiching; buy/sell split (assumed 50/50; measured on the three live shadow runs, see below); our own sells changing other traders' behaviour; the 300-trade window limit and Jupiter quote noise that the live engine faces; exits where the token is delisted or the pool is pulled.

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

## Buy share: measured vs assumed (audit F6)

The model assumes buys are 50% of volume. Measured from the CoinGecko token-level trades the three wave-1 shadow runs recorded (rule 2, 20 ticks each, about 100 minutes per token, so a small sample): QBTC 0.49 of volume by USD (0.59 by trade count), QST 0.70 (0.27 by count: buys $5,488 vs sells $2,315), STONK 0.54 (0.51 by count). Volume-weighted across the three: 0.53. Per-tick medians 0.46, 0.51, 0.50. That is close to 0.5 overall; QST is an outlier on tiny volume. The backtest was not rerun. Treat 0.5 as unverified beyond roughly 100 minutes of three tokens.
