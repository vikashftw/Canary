#!/usr/bin/env bash
#
# demo-reset.sh — Bloodhound DEMO RELIABILITY KIT
#
# Deterministic reset between demo runs. Puts every stateful surface back to a
# known-clean starting point so the on-stage beats fire identically every time:
#   - Redis dedup set cleared  -> the first run shows "NOVEL", not "skip"
#   - checkout cart/findings reset
#   - silent bug toggled OFF   -> we start clean, then the operator injects it
#   - autonomous agent state reset -> phase returns to "monitoring"
#   - Sentry regression issue re-resolved -> resolved->regressed beat starts clean
#
# Every step is BEST-EFFORT: a single failure prints a warning and we continue,
# because a half-reset is still better than a hung script seconds before a demo.
#
# Secrets are SOURCED from 21/.env.local at runtime — never hardcoded here.
#
# Usage:   bash scripts/demo-reset.sh        (from repo root, or anywhere)
#
set -euo pipefail

# ---------------------------------------------------------------------------
# Locate the repo (21/) and source .env.local regardless of where we're run.
# ---------------------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${REPO_DIR}/.env.local"

if [[ -f "${ENV_FILE}" ]]; then
  # `set -a` exports every var defined while sourcing, so REDIS_URL / SENTRY_*
  # / ANTHROPIC_API_KEY land in the environment for the curl + redis-cli calls.
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
else
  echo "✗ .env.local not found at ${ENV_FILE} — running with whatever is already in the environment" >&2
fi

BASE_URL="${APP_URL:-http://localhost:3100}"
SENTRY_BASE="${SENTRY_BASE_URL:-https://sentry.io}"
SENTRY_ORG_VAL="${SENTRY_ORG:-prajit}"
SENTRY_ISSUE_ID="7565724800"   # pre-seeded regression issue (org prajit / javascript-nextjs)

# Track soft failures so the final summary is honest.
WARN_COUNT=0
warn() { echo "  ⚠  $*" >&2; WARN_COUNT=$((WARN_COUNT + 1)); }

echo "════════════════════════════════════════════════════════════"
echo "  🐶 BLOODHOUND DEMO RESET"
echo "  repo:   ${REPO_DIR}"
echo "  app:    ${BASE_URL}"
echo "  sentry: ${SENTRY_BASE}/organizations/${SENTRY_ORG_VAL}/issues/${SENTRY_ISSUE_ID}/"
echo "════════════════════════════════════════════════════════════"

# ---------------------------------------------------------------------------
# (a) Clear the Redis dedup set so the next run is treated as NOVEL.
#     Conservative: delete the known dedup key `bh:seen`, plus the small set of
#     bh:* recall/timeline keys it makes sense to clear between runs. We do NOT
#     FLUSHALL — other state may share the instance.
# ---------------------------------------------------------------------------
echo ""
echo "[a] Redis — clear dedup + recall state"
if ! command -v redis-cli >/dev/null 2>&1; then
  warn "redis-cli not on PATH — skipping Redis reset (run a manual DEL bh:seen)"
elif [[ -z "${REDIS_URL:-}" ]]; then
  warn "REDIS_URL not set — skipping Redis reset"
else
  # redis-cli -u accepts the full authed URL (redis://default:<pw>@host:6379).
  if redis-cli -u "${REDIS_URL}" PING >/dev/null 2>&1; then
    # Delete the canonical dedup key first (the load-bearing one for skip/novel).
    if redis-cli -u "${REDIS_URL}" DEL bh:seen >/dev/null 2>&1; then
      echo "  ✓ DEL bh:seen"
    else
      warn "DEL bh:seen failed"
    fi
    # Best-effort sweep of the rest of the bh:* namespace (recall vectors, timeline,
    # triggers). Conservative pattern scan; if there's nothing to delete, it's a no-op.
    deleted=0
    while IFS= read -r key; do
      [[ -z "${key}" ]] && continue
      [[ "${key}" == "bh:seen" ]] && continue   # already handled
      if redis-cli -u "${REDIS_URL}" DEL "${key}" >/dev/null 2>&1; then
        deleted=$((deleted + 1))
      fi
    done < <(redis-cli -u "${REDIS_URL}" --scan --pattern 'bh:*' 2>/dev/null || true)
    echo "  ✓ swept ${deleted} other bh:* key(s)"
  else
    warn "redis PING failed (auth? wrong host?) — is REDIS_URL the authed redis://default:<pw>@host:6379 form?"
  fi
fi

# ---------------------------------------------------------------------------
# Small helper: POST to an app endpoint, best-effort, report status.
#   $1 = path (e.g. /api/checkout/reset)   $2 = json body or ""   $3 = label
# ---------------------------------------------------------------------------
post_endpoint() {
  local path="$1" body="$2" label="$3" url code
  url="${BASE_URL}${path}"
  if [[ -n "${body}" ]]; then
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
      -X POST -H 'Content-Type: application/json' -d "${body}" "${url}" 2>/dev/null || echo "000")"
  else
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
      -X POST "${url}" 2>/dev/null || echo "000")"
  fi
  if [[ "${code}" =~ ^2[0-9][0-9]$ ]]; then
    echo "  ✓ ${label} (POST ${path} → ${code})"
  elif [[ "${code}" == "000" ]]; then
    warn "${label}: ${path} unreachable (server down? not built yet?)"
  else
    warn "${label}: POST ${path} → HTTP ${code}"
  fi
}

# ---------------------------------------------------------------------------
# (b) Reset the checkout cart / findings.
# ---------------------------------------------------------------------------
echo ""
echo "[b] Checkout — reset cart/findings"
post_endpoint "/api/checkout/reset" "" "checkout reset"

# ---------------------------------------------------------------------------
# (c) Turn the silent bug OFF — start clean. The operator injects it on stage.
# ---------------------------------------------------------------------------
echo ""
echo "[c] Checkout — silent bug OFF"
post_endpoint "/api/checkout/bug" '{"enabled":false}' "silent bug disabled"

# ---------------------------------------------------------------------------
# (d) Reset the autonomous agent state (phase back to monitoring).
# ---------------------------------------------------------------------------
echo ""
echo "[d] Autonomy — reset agent state"
post_endpoint "/api/autonomy/reset" "" "autonomy reset"

# ---------------------------------------------------------------------------
# (e) Re-resolve the pre-seeded Sentry regression issue so the resolved->regressed
#     beat starts from a clean "resolved" state. REST PUT status:"resolved".
#     URL shape mirrors src/memory/finding-store.ts (recordResolution).
# ---------------------------------------------------------------------------
echo ""
echo "[e] Sentry — re-resolve issue ${SENTRY_ISSUE_ID}"
if [[ -z "${SENTRY_AUTH_TOKEN:-}" ]]; then
  warn "SENTRY_AUTH_TOKEN not set — skipping Sentry re-resolve"
else
  sentry_url="${SENTRY_BASE}/api/0/organizations/${SENTRY_ORG_VAL}/issues/${SENTRY_ISSUE_ID}/"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 \
    -X PUT \
    -H "Authorization: Bearer ${SENTRY_AUTH_TOKEN}" \
    -H 'Content-Type: application/json' \
    -d '{"status":"resolved"}' \
    "${sentry_url}" 2>/dev/null || echo "000")"
  if [[ "${code}" =~ ^2[0-9][0-9]$ ]]; then
    echo "  ✓ issue ${SENTRY_ISSUE_ID} → resolved (HTTP ${code})"
  elif [[ "${code}" == "000" ]]; then
    warn "Sentry unreachable — could not re-resolve issue ${SENTRY_ISSUE_ID}"
  else
    warn "Sentry re-resolve → HTTP ${code} (token scope? wrong org/issue id?)"
  fi
fi

# ---------------------------------------------------------------------------
# Final summary.
# ---------------------------------------------------------------------------
echo ""
echo "════════════════════════════════════════════════════════════"
if [[ "${WARN_COUNT}" -eq 0 ]]; then
  echo "  ✅ DEMO RESET COMPLETE — all steps clean."
else
  echo "  ✅ DEMO RESET COMPLETE — with ${WARN_COUNT} warning(s) above."
  echo "     (Reset is best-effort; review the ⚠ lines before presenting.)"
fi
echo "  Clean start: bug OFF, agent monitoring, dedup cleared, issue resolved."
echo "  Next: run scripts/demo-preflight.sh to confirm green, then present."
echo "════════════════════════════════════════════════════════════"
