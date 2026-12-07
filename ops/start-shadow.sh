#!/bin/sh
# Wave 1 shadow runs (Dec 7). Run ON THE VPS in /opt/exitus after /opt/exitus/.env exists. Refuses to run twice.
# Four runs, 72 h, floor 70 percent of the start price, participation 10 percent, shadow = nothing is signed:
#   QBTC  $2,000  at 3 percent impact limit (1 percent cannot pass on this token: Jupiter reports 2.3 percent at $1)
#   QBTC  $2,000  at the default 1 percent limit (shows the refusal, it must not sell)
#   QST   $10,000 at 1 percent
#   STONK $25,000 at 1 percent
set -eu
cd /opt/exitus
[ -s .env ] || { echo "no .env"; exit 1; }
export EXITUS_DB=/opt/exitus/exitus.db
C="node --env-file=/opt/exitus/.env dist/cli.js"
if [ -f "$EXITUS_DB" ] && [ "$($C list 2>/dev/null | wc -l)" -gt 0 ]; then echo "plans already exist, not creating more:"; $C list; exit 1; fi
$C create --mint 6XEE4YaxNArfMdh9KMqen9UgpwuMSCydY2mB5o31pump --usd 2000  --hours 72 --floor-pct 70 --max-impact 0.03 --label "wave1 QBTC 2k impact3"
$C create --mint 6XEE4YaxNArfMdh9KMqen9UgpwuMSCydY2mB5o31pump --usd 2000  --hours 72 --floor-pct 70 --label "wave1 QBTC 2k impact1"
$C create --mint AUuCEHQ7sm2i5GmaHrpE961voWcTY8U6mgrkhcV7pump --usd 10000 --hours 72 --floor-pct 70 --label "wave1 QST 10k"
$C create --mint 6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx --usd 25000 --hours 72 --floor-pct 70 --label "wave1 STONK 25k"
$C list
