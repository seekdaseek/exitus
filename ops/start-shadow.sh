#!/bin/sh
# Shadow waves. Run ON THE VPS in /opt/exitus after /opt/exitus/.env exists. Refuses to run twice.
# A wave = four runs (see src/waves.ts): QBTC $2k at 3% impact, QBTC $2k at 1%, QST $10k, STONK $25k; floor 70% of start price, 10% participation, nothing signed.
#   wave 1: now, 72 h (ends Dec 10)   wave 2: Dec 10 18:00Z, 72 h   wave 3: Dec 13 18:00Z, 216 h (ends Dec 22 18:00Z)
set -eu
cd /opt/exitus
[ -s .env ] || { echo "no .env"; exit 1; }
export EXITUS_DB=/opt/exitus/exitus.db
C="node --env-file=/opt/exitus/.env dist/cli.js"
if [ -f "$EXITUS_DB" ] && [ "$($C list 2>/dev/null | wc -l)" -gt 0 ]; then echo "plans already exist, not creating more:"; $C list; exit 1; fi
$C wave 1 72
$C schedule 2 2026-12-10T18:00:00Z 72
$C schedule 3 2026-12-13T18:00:00Z 216
$C list
