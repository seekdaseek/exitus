#!/usr/bin/env python3
"""Print the newest ticks of every valid run from the local API (run on the VPS): python3 ops-ticks.py [N]
Each sale shows SOLD next to ALLOWED (share x buys observed since the previous tick), and the loss two ways."""
import json
import sys
import urllib.request

n = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 3
get = lambda p: json.load(urllib.request.urlopen("http://127.0.0.1:3048" + p))
for r in get("/api/runs")["runs"]:
    if r["invalid"]:
        print(f"RUN {r['id']} wave{r['wave']} INVALID (rule {r['rule']}), excluded")
        continue
    v = get(f"/api/runs/{r['id']}?limit={n}")
    p, rep = v["plan"], v["report"]
    print(f"RUN {p['id']} wave{p['wave']} rule{p['rule']} {p['label']} {p['status']} one-shot ${rep['oneShot']['quotedOutUsd']:.2f}")
    pc = lambda x: "-" if x is None else f"{x*100:.2f}%"
    for t in reversed(v["ticks"]):
        al = "-" if t["allowedUsd"] is None else f"${t['allowedUsd']:.2f}"
        ob = "-" if t["observedBuyUsd"] is None else f"${t['observedBuyUsd']:.2f}"
        print(f"  {t['ts']} {t['action']:5} {t['reason']:24} SOLD=${t['soldUsd']:.2f} ALLOWED={al} buys={ob} loss_vs_ref={pc(t['lossVsRef'])} loss_vs_spot={pc(t['lossVsSpot'])}")
