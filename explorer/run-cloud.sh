#!/usr/bin/env bash
#
# Run the Bloodhound explorer against a Browserbase CLOUD browser, end to end.
#
# Browserbase runs the browser in the cloud, so it CANNOT reach your laptop's
# localhost. We expose the local app via a tunnel and point APP_URL at the public
# URL. This script wires up the whole thing.
#
# WHY PINGGY (not cloudflared): cloudflared's edge needs outbound port 7844
# (QUIC + HTTP/2). Restricted networks (hackathon / conference WiFi) block 7844,
# so every trycloudflare URL returns HTTP 530. Pinggy tunnels over SSH on port
# 443, which is almost always open. We also send pinggy's interstitial-bypass
# header (X-Pinggy-No-Screen) so the cloud Chromium sees the app, not the
# "Caution — you are about to visit…" page.
#
# IMPORTANT: serve a PRODUCTION build, not `next dev`. Dev ships large unminified
# JS; through a throttled free tunnel the page hasn't HYDRATED by the time the
# explorer clicks, so the clicks no-op and the cart never updates. Build first:
#     (cd ../web && npm run build && PORT=3100 npm run start)
# (For the real demo, deploying web/ to Vercel is the most robust option — a
#  clean public URL, no tunnel, no interstitial, no expiry.)
#
# Requires: ssh; the app running on $PORT; BROWSERBASE_API_KEY + _PROJECT_ID set
# (21/.env or shell).
#
# Usage:
#   ./run-cloud.sh              # tunnels http://localhost:3100
#   PORT=3000 ./run-cloud.sh
set -euo pipefail

PORT="${PORT:-3100}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Don't tunnel to a dead port — confirm the app is actually serving /checkout.
if ! curl -sf -o /dev/null "http://localhost:${PORT}/checkout"; then
  echo "[run-cloud] Nothing responding at http://localhost:${PORT}/checkout." >&2
  echo "[run-cloud] Start a PROD build first:" >&2
  echo "            (cd ../web && npm run build && PORT=${PORT} npm run start)" >&2
  exit 1
fi

LOG="$(mktemp)"
echo "[run-cloud] opening pinggy tunnel (ssh :443) -> http://localhost:${PORT} ..."
ssh -p 443 -o StrictHostKeyChecking=no -o ServerAliveInterval=30 \
  -o ExitOnForwardFailure=yes -R0:localhost:"${PORT}" a.pinggy.io \
  >"$LOG" 2>&1 &
TUNNEL_PID=$!
cleanup() {
  kill "$TUNNEL_PID" 2>/dev/null || true
  rm -f "$LOG"
}
trap cleanup EXIT

# Grab the public https URL (skip pinggy's dashboard link, which also appears).
PUBLIC_URL=""
for _ in $(seq 1 30); do
  PUBLIC_URL="$(grep -oE 'https://[A-Za-z0-9.-]+' "$LOG" | grep pinggy | grep -v dashboard | head -1 || true)"
  [ -n "$PUBLIC_URL" ] && break
  sleep 1
done

if [ -z "$PUBLIC_URL" ]; then
  echo "[run-cloud] Tunnel did not come up. ssh/pinggy log:" >&2
  cat "$LOG" >&2
  exit 1
fi

echo "[run-cloud] public URL: ${PUBLIC_URL}"
echo "[run-cloud] checkout via tunnel: ${PUBLIC_URL}/checkout"
echo "[run-cloud] running explorer against the cloud browser ..."
cd "$HERE"
APP_URL="$PUBLIC_URL" \
  EXPLORER_EXTRA_HEADERS='{"X-Pinggy-No-Screen":"true"}' \
  npm run explore
