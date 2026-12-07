#!/usr/bin/env python3
"""F3: add the sold-share breakdown to summary.json, from the published cases.csv (nothing is re-simulated).
For each (mode, hours, size): share of cases that sold at least 90% of the position, the median gain on those,
and the median gain on the cases that sold less (where most of the position is valued as dumped at the deadline).
Usage: python3 backtest/extras.py docs/backtest"""
import csv
import json
import statistics as st
import sys

d = sys.argv[1]
rows = list(csv.DictReader(open(f"{d}/cases.csv")))
s = json.load(open(f"{d}/summary.json"))
for g in s["groups"]:
    ks = [r for r in rows if r["mode"] == g["mode"] and int(r["hours"]) == g["hours"] and int(r["sizeUsd"]) == g["sizeUsd"]]
    hi = [r for r in ks if float(r["soldShare"]) >= 0.9]
    lo = [r for r in ks if float(r["soldShare"]) < 0.9]
    g["pctCasesSold90"] = 100 * len(hi) / len(ks)
    g["medianGainSold90Pct"] = st.median(float(r["totalGainPct"]) for r in hi) if hi else None
    g["medianGainUnder90Pct"] = st.median(float(r["totalGainPct"]) for r in lo) if lo else None
    g["pctWorseSold90"] = 100 * sum(r["worse"] == "true" for r in hi) / len(hi) if hi else None
    g["pctWorseUnder90"] = 100 * sum(r["worse"] == "true" for r in lo) / len(lo) if lo else None
json.dump(s, open(f"{d}/summary.json", "w"), indent=1)
for g in s["groups"]:
    if g["mode"] == "stack":
        f = lambda x: "n/a" if x is None else f"{x:.1f}"
        print(g["hours"], g["sizeUsd"], "sold>=90%%: %.0f%% of cases, median gain %s%%, worse %s%% | under 90%%: median gain %s%%, worse %s%% | median sold %.0f%%" % (g["pctCasesSold90"], f(g["medianGainSold90Pct"]), f(g["pctWorseSold90"]), f(g["medianGainUnder90Pct"]), f(g["pctWorseUnder90"]), g["medianSoldSharePct"]))

# sold share next to the tail gain figures: median sold share among the cases in the 5-15th and 85-95th percentile bands of gain, and of the single worst case
for g in s["groups"]:
    ks = sorted((r for r in rows if r["mode"] == g["mode"] and int(r["hours"]) == g["hours"] and int(r["sizeUsd"]) == g["sizeUsd"]), key=lambda r: float(r["totalGainPct"]))
    n = len(ks)
    band = lambda a, b: st.median(float(r["soldShare"]) for r in ks[int(a * n):int(b * n)]) * 100
    g["soldShareAtP10Pct"] = band(0.05, 0.15)
    g["soldShareAtP90Pct"] = band(0.85, 0.95)
    g["soldShareWorstPct"] = float(ks[0]["soldShare"]) * 100
json.dump(s, open(f"{d}/summary.json", "w"), indent=1)
for g in s["groups"]:
    if g["mode"] == "stack":
        print(g["hours"], g["sizeUsd"], "sold share at p10 %.0f%%, p90 %.0f%%, worst case %.0f%%" % (g["soldShareAtP10Pct"], g["soldShareAtP90Pct"], g["soldShareWorstPct"]))
