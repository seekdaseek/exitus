#!/bin/sh
# Mac -> VPS deploy of exitus. Touches /opt/exitus and the PM2 process "exitus" only.
# Usage: ops/deploy.sh            upload + verify + extract (never starts without /opt/exitus/.env)
#        ops/deploy.sh start      also: pm2 delete + start + save
set -eu
cd "$(dirname "$0")/.."
npx tsc
T=$(mktemp -d)
# runtime needs only the compiled server files: no node_modules, no tests, no localnet chain layer
tar -C . -czf "$T/exitus-public.tgz" public
tar -C dist -czf "$T/exitus-dist.tgz" --exclude='*.test.js' --exclude='fixtures.js' --exclude='chain' --exclude='*.map' .
LOCAL=$(shasum -a 256 "$T/exitus-dist.tgz" | cut -d' ' -f1)
ssh -o BatchMode=yes solwatch 'mkdir -p /opt/exitus/incoming'
scp -q "$T/exitus-dist.tgz" "$T/exitus-public.tgz" solwatch:/opt/exitus/incoming/
REMOTE=$(ssh -o BatchMode=yes solwatch 'sha256sum /opt/exitus/incoming/exitus-dist.tgz | cut -d" " -f1; stat -c %s /opt/exitus/incoming/exitus-dist.tgz' | tr '\n' ' ')
LOCALP=$(shasum -a 256 "$T/exitus-public.tgz" | cut -d' ' -f1)
REMOTEP=$(ssh -o BatchMode=yes solwatch 'sha256sum /opt/exitus/incoming/exitus-public.tgz | cut -d" " -f1')
[ "$LOCALP" = "$REMOTEP" ] || { echo "public tgz sha mismatch: not installing"; exit 1; }
echo "local sha $LOCAL remote $REMOTE"
case "$REMOTE" in "$LOCAL "[1-9]*) ;; *) echo "sha mismatch or empty upload: not installing"; exit 1;; esac
ssh -o BatchMode=yes solwatch 'set -e; cd /opt/exitus; [ -d dist ] && rm -rf dist.prev && mv dist dist.prev; mkdir dist; tar -xzf incoming/exitus-dist.tgz -C dist; rm -rf public.prev; [ -d public ] && mv public public.prev; tar -xzf incoming/exitus-public.tgz -C /opt/exitus; ls dist | head -20; ls public'
if [ "${1:-}" = "start" ]; then
  ssh -o BatchMode=yes solwatch 'set -e; cd /opt/exitus; [ -s .env ] || { echo "no /opt/exitus/.env yet: not starting"; exit 1; }
    pm2 delete exitus 2>/dev/null || true
    EXITUS_DB=/opt/exitus/exitus.db pm2 start dist/index.js --name exitus --cwd /opt/exitus --node-args="--env-file=/opt/exitus/.env" --max-memory-restart 200M
    pm2 save'
fi
