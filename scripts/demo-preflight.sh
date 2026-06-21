#!/usr/bin/env bash
#
# demo-preflight.sh — Bloodhound DEMO RELIABILITY KIT
#
# Read-only health check. Run it at T-10 minutes (and any time you're nervous):
# it prints a PASS/FAIL line for every load-bearing dependency of the live demo
# and EXITS NON-ZERO if any CRITICAL check fails, so you know before you're on
# stage — not during.
#
# Safe to run repeatedly: it only READS (curl GET, redis PING, Sentry GET).
# It never mutates Redis, the app, or Sentry. Secrets are SOURCED from
# 21/.env.local — never hardcoded.
#
# Usage:   bash scripts/demo-preflight.sh
#   exit 0  -> all critical checks pass (warnings allowed)
#   exit 1  -> at least one CRITICAL check failed; do NOT trust the live path
#
set -uo pipefail   # NOTE: deliberately NOT -e — we want every check to run.

# ---------------------------------------------------------------------------
# Locate repo + source .env.local (works from any cwd).
# ---------------------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${REPO_DIR}/.env.local"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
else
  echo "✗ .env.local not found at ${ENV_FILE} — checks will use the ambient environment only" >&2
fi

BASE_URL="${APP_URL:-http://localhost:3100}"
SENTRY_BASE="${SENTRY_BASE_URL:-https://sentry.io}"
SENTRY_ORG_VAL="${SENTRY_ORG:-prajit}"
SENTRY_ISSUE_ID="7565724800"

# ---------------------------------------------------------------------------
# Result tracking + pretty printers.
# ---------------------------------------------------------------------------
CRIT_FAIL=0   # bumped by any failed CRITICAL check -> non-zero exit
WARN_FAIL=0   # bumped by any failed non-critical check -> exit still 0

pass()      { printf '  \033[32m✓ PASS\033[0m  %s\n' "$1"; }
crit_fail() { printf '  \033[31m✗ FAIL\033[0m  %s  \033[31m[CRITICAL]\033[0m\n' "$1"; CRIT_FAIL=$((CRIT_FAIL + 1)); }
warn_fail() { printf '  \033[33m✗ WARN\033[0m  %s  \033[33m[non-critical]\033[0m\n' "$1"; WARN_FAIL=$((WARN_FAIL + 1)); }

# curl helper: echoes the HTTP status code (or 000 on connection failure).
http_code() {
  local method="$1" url="$2"
  curl -s -o /dev/null -w '%{http_code}' --max-time 8 -X "${method}" "${url}" 2>/dev/null || echo "000"
}

echo "════════════════════════════════════════════════════════════"
echo "  🐶 BLOODHOUND DEMO PREFLIGHT"
echo "  app:    ${BASE_URL}"
echo "  sentry: ${SENTRY_BASE} (org ${SENTRY_ORG_VAL}, issue ${SENTRY_ISSUE_ID})"
echo "  $(date '+%Y-%m-%d %H:%M:%S')"
echo "════════════════════════════════════════════════════════════"

# ---------------------------------------------------------------------------
# 1. Dev/app server up. [CRITICAL]
# ---------------------------------------------------------------------------
echo ""
echo "── App server ──"
ROOT_CODE="$(http_code GET "${BASE_URL}/")"
if [[ "${ROOT_CODE}" =~ ^[2-4][0-9][0-9]$ ]]; then
  pass "server up on ${BASE_URL} (HTTP ${ROOT_CODE})"
else
  crit_fail "server NOT reachable on ${BASE_URL} (got '${ROOT_CODE}') — start it before the demo"
fi

# ---------------------------------------------------------------------------
# 2. /checkout responds. [CRITICAL]
# ---------------------------------------------------------------------------
CHECKOUT_CODE="$(http_code GET "${BASE_URL}/checkout")"
if [[ "${CHECKOUT_CODE}" == "200" ]]; then
  pass "/checkout responds (HTTP 200)"
elif [[ "${CHECKOUT_CODE}" =~ ^[23][0-9][0-9]$ ]]; then
  pass "/checkout responds (HTTP ${CHECKOUT_CODE})"
else
  crit_fail "/checkout NOT healthy (HTTP ${CHECKOUT_CODE})"
fi

# ---------------------------------------------------------------------------
# 3. GET /api/autonomy/status returns JSON with a "phase". [CRITICAL]
# ---------------------------------------------------------------------------
echo ""
echo "── Autonomy loop ──"
STATUS_BODY="$(curl -s --max-time 8 "${BASE_URL}/api/autonomy/status" 2>/dev/null || echo "")"
if [[ -z "${STATUS_BODY}" ]]; then
  crit_fail "/api/autonomy/status returned nothing (route not up yet?)"
else
  PHASE=""
  if command -v jq >/dev/null 2>&1; then
    PHASE="$(printf '%s' "${STATUS_BODY}" | jq -r '.phase // empty' 2>/dev/null || echo "")"
  fi
  # Fallback if jq is missing or didn't find it: grep the raw JSON for "phase".
  if [[ -z "${PHASE}" ]] && printf '%s' "${STATUS_BODY}" | grep -q '"phase"'; then
    PHASE="$(printf '%s' "${STATUS_BODY}" | sed -n 's/.*"phase"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
  fi
  if [[ -n "${PHASE}" ]]; then
    pass "/api/autonomy/status → JSON with phase=\"${PHASE}\""
  else
    crit_fail "/api/autonomy/status returned no \"phase\" field"
  fi
fi

# ---------------------------------------------------------------------------
# 4. Anthropic key present (live LLM judge path). [non-critical: cached fallback]
# ---------------------------------------------------------------------------
echo ""
echo "── Secrets / env ──"
if [[ -n "${ANTHROPIC_API_KEY:-}" ]]; then
  pass "ANTHROPIC_API_KEY present (live judge available)"
else
  warn_fail "ANTHROPIC_API_KEY missing — the cached fix path still resolves, but the LIVE judge won't run"
fi

# ---------------------------------------------------------------------------
# 5. Sentry creds present. [CRITICAL — Sentry is the brain]
# ---------------------------------------------------------------------------
if [[ -n "${SENTRY_AUTH_TOKEN:-}" ]]; then
  pass "SENTRY_AUTH_TOKEN present"
else
  crit_fail "SENTRY_AUTH_TOKEN missing — no issue read/resolve/regress beat"
fi
if [[ -n "${SENTRY_ORG:-}" ]]; then
  pass "SENTRY_ORG present (${SENTRY_ORG})"
else
  crit_fail "SENTRY_ORG missing"
fi
if [[ -n "${SENTRY_DSN:-}" ]]; then
  pass "SENTRY_DSN present"
else
  warn_fail "SENTRY_DSN missing — event capture/breadcrumbs degrade (read path still works)"
fi

# ---------------------------------------------------------------------------
# 6. REDIS_URL set + Redis reachable (PING). [CRITICAL — dedup/recall/skip beat]
# ---------------------------------------------------------------------------
echo ""
echo "── Redis (dedup + recall) ──"
if [[ -z "${REDIS_URL:-}" ]]; then
  crit_fail "REDIS_URL not set — no cross-run dedup; the memory skip beat won't fire"
elif ! command -v redis-cli >/dev/null 2>&1; then
  warn_fail "redis-cli not on PATH — cannot verify Redis from here (the app may still reach it)"
else
  PING_OUT="$(redis-cli -u "${REDIS_URL}" PING 2>&1 || true)"
  if [[ "${PING_OUT}" == "PONG" ]]; then
    pass "Redis reachable (PING → PONG)"
  else
    crit_fail "Redis NOT reachable: ${PING_OUT} — is REDIS_URL the authed redis://default:<pw>@host:6379 form?"
  fi
fi

# ---------------------------------------------------------------------------
# 7. Pre-seeded Sentry issue 7565724800 is currently "resolved". [CRITICAL]
#    GET the issue, read .status. The regression beat depends on it starting
#    resolved so re-firing the fingerprint flips it to regressed.
# ---------------------------------------------------------------------------
echo ""
echo "── Sentry regression issue ──"
if [[ -z "${SENTRY_AUTH_TOKEN:-}" ]]; then
  crit_fail "cannot check issue ${SENTRY_ISSUE_ID} status — SENTRY_AUTH_TOKEN missing"
else
  ISSUE_URL="${SENTRY_BASE}/api/0/organizations/${SENTRY_ORG_VAL}/issues/${SENTRY_ISSUE_ID}/"
  ISSUE_BODY="$(curl -s --max-time 12 -H "Authorization: Bearer ${SENTRY_AUTH_TOKEN}" "${ISSUE_URL}" 2>/dev/null || echo "")"
  if [[ -z "${ISSUE_BODY}" ]]; then
    crit_fail "Sentry issue ${SENTRY_ISSUE_ID} fetch returned nothing (network/token?)"
  else
    ISTATUS=""
    if command -v jq >/dev/null 2>&1; then
      ISTATUS="$(printf '%s' "${ISSUE_BODY}" | jq -r '.status // empty' 2>/dev/null || echo "")"
    fi
    if [[ -z "${ISTATUS}" ]]; then
      ISTATUS="$(printf '%s' "${ISSUE_BODY}" | sed -n 's/.*"status"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
    fi
    if [[ "${ISTATUS}" == "resolved" ]]; then
      pass "Sentry issue ${SENTRY_ISSUE_ID} is \"resolved\" (regression beat ready)"
    elif [[ -n "${ISTATUS}" ]]; then
      crit_fail "Sentry issue ${SENTRY_ISSUE_ID} is \"${ISTATUS}\", expected \"resolved\" — run demo-reset.sh to re-resolve it"
    else
      crit_fail "Could not read status for issue ${SENTRY_ISSUE_ID} (auth scope? wrong id? body: $(printf '%s' "${ISSUE_BODY}" | head -c 120))"
    fi
  fi
fi

# ---------------------------------------------------------------------------
# Summary + exit code.
# ---------------------------------------------------------------------------
echo ""
echo "════════════════════════════════════════════════════════════"
if [[ "${CRIT_FAIL}" -eq 0 && "${WARN_FAIL}" -eq 0 ]]; then
  echo "  ✅ PREFLIGHT GREEN — all checks pass. Cleared for demo."
elif [[ "${CRIT_FAIL}" -eq 0 ]]; then
  echo "  🟡 PREFLIGHT OK — ${WARN_FAIL} non-critical warning(s)."
  echo "     Live demo is safe; review warnings (cached/offline paths cover them)."
else
  echo "  ❌ PREFLIGHT FAILED — ${CRIT_FAIL} CRITICAL issue(s), ${WARN_FAIL} warning(s)."
  echo "     Do NOT rely on the live path. Fix criticals or fall back to the recording."
fi
echo "════════════════════════════════════════════════════════════"

# Non-zero exit iff a CRITICAL check failed (warnings keep exit 0).
[[ "${CRIT_FAIL}" -eq 0 ]]
