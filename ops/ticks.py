#!/usr/bin/env python3
"""Print the newest ticks of every run from the local read API (run on the VPS): python3 ops/ticks.py [N]"""
import json
import sys
import urllib.request

n = int(sys.argv[1]) if len(sys.argv) > 1 else 3
runs = json.load(urllib.request.urlopen("http://127.0.0.1:3048/api/runs"))["runs"]
for r in runs:
    d = json.load(urllib.request.urlopen(f"http://127.0.0.1:3048/api/runs/{r['id']}?limit={n}"))
    p = d["plan"]
    o = json.loads(p["oneshot_json"])
    print(f"RUN {p['id']} wave{p['wave']} {p['label']} status={p['status']} floor={p['floor_usd']:.8g} max_impact={p['max_impact']}")
    print(f"  one-shot at start: spot ${o['spotUsd']:.0f}, quoted out ${o['outUsd']:.2f}, impact {o['impact']*100:.2f}%")
    for t in reversed(d["ticks"]):
        i = json.loads(t["inputs_json"])
        f = i["flow"] or {}
        qo = t["quote_out_usd"]
        qi = t["quote_impact"]
        print(
            f"  {t['ts']} {t['action']:5} {t['reason']:24} size=${t['size_usd']:.2f} "
            f"out={'-' if qo is None else f'${qo:.2f}'} impact={'-' if qi is None else f'{qi*100:.2f}%'} "
            f"buy1h=${f.get('buyUsd', 0):.0f} covered={f.get('coveredMin', 0):.1f}m trunc={f.get('truncated')} price={t['price_usd']}"
        )
