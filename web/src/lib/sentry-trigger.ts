// Sentry-Triggered Run — Sentry as ORCHESTRATOR, not just a sink.
//
// A Sentry `issue` webhook (issue created / regressed alert) POSTs to
// `/api/sentry-webhook`; the dashboard polls + auto-launches the loop with a
// "Triggered by Sentry" provenance badge — the loop runs itself.
//
// SERVER-ONLY in-memory bridge: the local Next server is one process, so a POSTed
// trigger survives on a module singleton until the dashboard consumes it (read-
// once). Offline-safe: no external dependency; an un-POSTed GET just returns null.
// Stored on `globalThis` so Next's dev module reloading can't drop it.

export interface SentryTrigger {
  /** Normalized action label, e.g. "issue.created" / "issue" / "resolved". */
  action: string;
  /** Sentry issue id, when present in the payload. */
  issueId: string | null;
  /** Human title / culprit for the badge. */
  title: string;
  /** Short id like BLOODHOUND-1, when present. */
  shortId: string | null;
  /** Sentry permalink to the issue, when present. */
  url: string | null;
  /** ISO time we received the webhook. */
  receivedAt: string;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
function rec(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

/**
 * Normalize a Sentry webhook payload into a trigger, or null if it isn't an
 * actionable issue event. Defensive about shape: Sentry's envelope varies
 * (`{ action, data: { issue } }`, a bare `{ issue }`, the resource carried in the
 * `Sentry-Hook-Resource` header, etc.).
 */
export function parseSentryWebhook(
  body: unknown,
  opts: { resource?: string | null; receivedAt?: string } = {},
): SentryTrigger | null {
  const b = rec(body);
  if (!b) return null;

  const data = rec(b.data);
  const issue = rec(data?.issue) ?? rec(b.issue);
  const resource = opts.resource ?? null;
  const action = str(b.action) ?? "";

  // Act only on issue events (issue alerts / installation issue webhooks).
  const looksLikeIssue =
    !!issue || resource === "issue" || action.startsWith("issue");
  if (!looksLikeIssue || !issue) return null;

  return {
    action: action || (resource === "issue" ? "issue" : "issue.alert"),
    issueId: str(issue.id) ?? null,
    title:
      str(issue.title) ?? str(issue.culprit) ?? str(issue.shortId) ?? "Sentry issue",
    shortId: str(issue.shortId) ?? null,
    url: str(issue.web_url) ?? str(issue.permalink) ?? null,
    receivedAt: opts.receivedAt ?? new Date().toISOString(),
  };
}

/* ── module-singleton pending-trigger store (one local server process) ──────── */

const KEY = "__bloodhound_sentry_trigger__";
interface TriggerStore {
  pending: SentryTrigger | null;
}
function store(): TriggerStore {
  const g = globalThis as unknown as Record<string, TriggerStore | undefined>;
  return (g[KEY] ??= { pending: null });
}

/** Record a trigger (latest wins). */
export function pushTrigger(t: SentryTrigger): void {
  store().pending = t;
}

/** Consume the pending trigger (read-once), or null if none is pending. */
export function consumeTrigger(): SentryTrigger | null {
  const s = store();
  const t = s.pending;
  s.pending = null;
  return t;
}

/** Peek without consuming (tests / debug). */
export function peekTrigger(): SentryTrigger | null {
  return store().pending;
}
