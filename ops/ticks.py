#!/usr/bin/env python3
"""Print the newest ticks of every valid run from the local read API (run on the VPS): python3 ops/ticks.py [N] [--all]
Each sale shows the per-tick ALLOWED amount (10% of the buy volume observed since the previous tick) beside it."""
import json
import sys
import urllib.request

args = [a for a in sys.argv[1:] if not a.startswith("--")]
show_all = "--all" in sys.argv
n = int(args[0]) if args else 3
runs = json.load(urllib.request.urlopen("http://127.0.0.1:3048/api/runs"))["runs"]
for r in runs:
    if r.get("invalid") and not show_all:
        print(f"RUN {r['id']} wave{r['wave']} INVALID (rule {r['rule']}): {r['invalidReason']}")
        continue
    d = json.load(urllib.request.urlopen(f"http://127.0.0.1:3048/api/runs/{r['id']}?limit={n}"))
    p = d["plan"]
    o = json.loads(p["oneshot_json"])
    print(f"RUN {p['id']} wave{p['wave']} rule{p['rule']} {p['label']} status={p['status']} floor={p['floor_usd']:.8g} max_loss={p['max_impact']}")
    print(f"  one-shot at start: spot ${o['spotUsd']:.0f}, quoted out ${o['outUsd']:.2f}, impact {o['impact']*100:.2f}%")
    for t in reversed(d["ticks"]):
        i = json.loads(t["inputs_json"])
        f = i.get("flow") or {}
        qo = t["quote_out_usd"]
        al = i.get("allowedUsd")
        rl = i.get("realisedLoss")
        ji = i.get("jupiterImpact")
        flag = " INVALID" if t.get("invalid") else ""
        print(
            f"  {t['ts']} {t['action']:5} {t['reason']:24} SOLD=${t['size_usd']:.2f} ALLOWED={'-' if al is None else f'${al:.2f}'} "
            f"observed_buys=${f.get('buyUsd', 0):.2f} over {f.get('windowMin', 0):.1f}m (covered {f.get('coveredMin', 0):.1f}m trunc={f.get('truncated')}) "
            f"out={'-' if qo is None else f'${qo:.2f}'} realised_loss={'-' if rl is None else f'{rl*100:.2f}%'} jupiter_impact={'-' if ji is None else f'{ji*100:.2f}%'}{flag}"
        )
