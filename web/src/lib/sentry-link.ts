// "Open in Sentry" deep-link builder (Rec 3 from `lanes/sentry-usage.md`).
//
// CLIENT-SAFE: pure string building, no Node-only imports, so it can be used on
// either side of the seam. The route computes the URL server-side (it has the
// trace liveness) and passes it down on the run payload; this module is the
// single source of truth for the URL shape.
//
// URL FORMAT (verified against the live org `prajit`, 2026-06-21): this org has
// Sentry "customer domains" enabled (organizationUrl = https://prajit.sentry.io),
// and the modern Trace View lives under Explore → Traces. So the canonical
// deep-link to a single trace is:
//
//   https://<org>.sentry.io/explore/traces/trace/<traceId>/
//
// The host is derived from `SENTRY_ORG` by default and can be overridden wholesale
// with `SENTRY_URL` (e.g. a self-hosted / region URL) for robustness.

/** Default Sentry SaaS host suffix for org-subdomain (customer-domain) routing. */
const SENTRY_HOST = "sentry.io";

/**
 * The org base URL, e.g. `https://prajit.sentry.io`. Honors an explicit
 * `SENTRY_URL` override; otherwise builds the customer-domain host from
 * `SENTRY_ORG`. Returns null when neither is available (we then render no link).
 */
export function sentryOrgBaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.SENTRY_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const org = env.SENTRY_ORG?.trim();
  if (!org) return null;
  return `https://${encodeURIComponent(org)}.${SENTRY_HOST}`;
}

/**
 * Deep-link to a single trace's waterfall in the Sentry UI, or null when the org
 * can't be resolved (offline / unconfigured). Callers only build this for a REAL
 * live trace, so the link always lands on a real Sentry trace view.
 */
export function sentryTraceUrl(
  traceId: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const base = sentryOrgBaseUrl(env);
  if (!base || !traceId) return null;
  return `${base}/explore/traces/trace/${encodeURIComponent(traceId)}/`;
}
