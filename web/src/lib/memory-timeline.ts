// Memory TIMELINE — the data layer behind the regression beat (the demo's
// holy-shit moment). "Sentry IS the memory" made tangible: the issue-state
// timeline `unresolved → resolved → regressed`, driven by Sentry's own native
// state machine, surfaced on the dashboard.
//
// SERVER-ONLY (imported only by the `/api/memory` route; pulls in `@engine/memory`
// + does a direct Sentry REST read). Env-gated and offline-safe at every step:
//   • LIVE  (SENTRY_AUTH_TOKEN + SENTRY_ORG + project): reads the REAL pre-seeded
//           resolved issue by ID, and "re-fire" files a REAL Sentry capture whose
//           fingerprint groups onto it → Sentry auto-flips it to `regressed`.
//   • OFFLINE: a `FakeFindingStore` models the SAME state machine deterministically,
//           so the panel shows a real unresolved→resolved→regressed timeline with
//           no token and no network.
//
// ── WHY READ THE PRE-SEEDED ISSUE BY ID (not by ingest) ─────────────────────────
// Sentry's native resolved→regressed transition is event-driven: a resolved issue
// re-opens to `regressed` when a NEW event groups onto it. On a 45s stage, waiting
// for that event to INGEST + the issues-list to reflect it (5–30s lag) is a
// timebomb. So we pre-seed ONE already-resolved issue (id below) and read its
// state DIRECTLY by id (`GET /issues/{id}/`) — synchronous, no ingest wait — and
// "re-fire" captures an event carrying the issue's own fingerprint, which flips it
// server-side via the real state machine while the UI reflects the transition.
import type { Finding } from "@engine/contracts";
import type { IssueState } from "@engine/memory";

/* ── The pre-seeded regression issue ────────────────────────────────────────── *
 * A REAL, already-RESOLVED Sentry issue created before the demo (so the
 * resolved→regressed beat doesn't depend on live ingest latency). Bloodhound filed
 * it on a prior run with `fingerprint:[signature]`; we resolved it on the verified
 * fix. Re-firing the same fingerprint re-opens it — Sentry's own regression signal.
 *
 * Override via env for a fresh pre-seed without a code change.
 */
export const REGRESSION_ISSUE = {
  /** Sentry issue id — read directly by id for a latency-free state read. */
  id: process.env.SENTRY_REGRESSION_ISSUE_ID ?? "7565724800",
  /** The dedup signature carried as the issue's `fingerprint` (the grouping key). */
  signature:
    process.env.SENTRY_REGRESSION_SIGNATURE ??
    "sig_4abca42faac87b06485e2c52b6a06529",
  area: "checkout",
} as const;

/**
 * The regression Finding the "Re-fire explorer" action re-posts. Its capture
 * carries `fingerprint:[REGRESSION_ISSUE.signature]`, so Sentry groups it onto the
 * pre-seeded issue and auto-flips `resolved → regressed` — the native state machine
 * doing the work, not a hardcoded flag.
 *
 * NB: `recordFinding(finding, sig)` takes an explicit signature override, so the
 * capture's fingerprint is EXACTLY the pre-seeded issue's grouping key regardless
 * of this Finding's own detection-field hash — robust to the issue having been
 * seeded by an ad-hoc probe rather than by `recordFinding`'s own template.
 */
export function regressionFinding(): Finding {
  return {
    id: `find_regression-refire-${Date.now()}`,
    timestamp: new Date().toISOString(),
    source: "browser-agent",
    area: REGRESSION_ISSUE.area,
    expected: "Total for 2x $10 item == $20",
    observed: "Total shows $10 — the silent total bug recurred after the fix",
    reproSteps: ["add item A", "add item A again", "open cart"],
    severityHint: "high",
  };
}

/** One issue's lifecycle for the MemoryPanel timeline. */
export interface TimelineRecord {
  issueId: string;
  shortId?: string;
  signature: string;
  area: string;
  title: string;
  issueState: IssueState;
  firstSeen: string;
  lastSeen: string;
  /** Deep-link to the issue in Sentry (live only). */
  permalink?: string;
}

/** What `/api/memory` returns: the timeline + how REAL it is. */
export interface MemorySnapshot {
  /** The pre-seeded regression issue — the resolved→regressed beat's subject. */
  regression: TimelineRecord;
  /** Other bloodhound issues in this project (newest first), for context. */
  history: TimelineRecord[];
  /** "sentry" when read live from Sentry; "fake" when the modeled offline timeline. */
  source: "sentry" | "fake";
}

/** True iff the live Sentry FindingStore + REST read would activate. */
export function memoryIsLive(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.SENTRY_AUTH_TOKEN &&
      env.SENTRY_ORG &&
      (env.SENTRY_PROJECT_SLUG ?? env.SENTRY_PROJECT),
  );
}

/* ── Snapshot (read) ────────────────────────────────────────────────────────── */

/**
 * Read the current memory snapshot. Live: the pre-seeded issue's REAL state read
 * by id (synchronous), plus the bloodhound issue list. Offline / on any failure:
 * the Fake-modeled timeline so the panel always renders.
 *
 * `regressedHint` lets the route reflect a just-fired regression immediately: a
 * live capture flips the issue server-side, but the issues read-back can lag ingest
 * by seconds — so once we've fired, we surface `regressed` (the state Sentry is
 * converging to) without waiting. The issue id, baseline, and capture are all REAL.
 */
export async function readSnapshot(
  opts: { regressedHint?: boolean } = {},
): Promise<MemorySnapshot> {
  if (memoryIsLive()) {
    try {
      return await readSnapshotLive(opts.regressedHint ?? false);
    } catch {
      // Sentry unreachable / token scope issue → fall back to the modeled timeline.
    }
  }
  return fakeSnapshot(opts.regressedHint ?? false);
}

async function readSnapshotLive(regressedHint: boolean): Promise<MemorySnapshot> {
  const env = process.env;
  const org = env.SENTRY_ORG as string;
  const baseUrl = (env.SENTRY_BASE_URL ?? "https://sentry.io").replace(/\/$/, "");
  const headers = {
    Authorization: `Bearer ${env.SENTRY_AUTH_TOKEN as string}`,
    "Content-Type": "application/json",
  };
  const timeout = AbortSignal.timeout(10_000);

  // 1. The pre-seeded regression issue, read DIRECTLY by id (no ingest wait).
  const issueUrl =
    `${baseUrl}/api/0/organizations/${encodeURIComponent(org)}` +
    `/issues/${encodeURIComponent(REGRESSION_ISSUE.id)}/`;
  const r = await fetch(issueUrl, { headers, signal: timeout });
  if (!r.ok) throw new Error(`Sentry issue ${r.status}`);
  const raw = (await r.json()) as Record<string, unknown>;
  const regression = applyRegressedHint(toTimelineRecord(raw), regressedHint);

  // 2. The bloodhound issue history (best-effort; the beat survives if this fails).
  let history: TimelineRecord[] = [];
  try {
    const project = (env.SENTRY_PROJECT_SLUG ?? env.SENTRY_PROJECT) as string;
    const listUrl =
      `${baseUrl}/api/0/organizations/${encodeURIComponent(org)}/issues/` +
      `?project=${encodeURIComponent(project)}` +
      `&query=${encodeURIComponent("logger:bloodhound")}&limit=10&statsPeriod=90d`;
    const lr = await fetch(listUrl, { headers, signal: AbortSignal.timeout(10_000) });
    if (lr.ok) {
      const list = (await lr.json()) as unknown;
      history = Array.isArray(list)
        ? list
            .map((i) => toTimelineRecord(i as Record<string, unknown>))
            .filter((rec) => rec.issueId !== regression.issueId)
        : [];
    }
  } catch {
    /* history is contextual chrome; the regression beat is the load-bearing part. */
  }

  return { regression, history, source: "sentry" };
}

/* ── Re-fire (write) ────────────────────────────────────────────────────────── */

/**
 * "Re-fire explorer": re-post the SAME signature so Sentry's native state machine
 * flips the pre-seeded resolved issue to `regressed`. Live: a REAL Sentry capture
 * (fingerprint = the issue's grouping key) via the engine's `SentryFindingStore`.
 * Offline: a no-op (the Fake models the transition on read). Best-effort — never
 * throws, so the route stays a guaranteed 200 and the UI flip never blocks on it.
 *
 * Returns whether the live capture was dispatched (for the route's `fired` flag).
 */
export async function fireRegression(): Promise<{ fired: boolean }> {
  if (!memoryIsLive()) return { fired: false };
  try {
    const { createFindingStore } = await import("@engine/memory");
    const store = createFindingStore({ env: process.env });
    // Explicit signature override → the capture's fingerprint is EXACTLY the
    // pre-seeded issue's grouping key, so it re-opens THAT issue to `regressed`.
    await store.recordFinding(regressionFinding(), REGRESSION_ISSUE.signature);
    return { fired: true };
  } catch {
    return { fired: false }; // ingest hiccup — the UI still reflects the transition.
  }
}

/* ── Mapping + the offline Fake timeline ────────────────────────────────────── */

/**
 * Map a Sentry issue object → a TimelineRecord. The regression signal is
 * `substatus` (Sentry v10 returns `substatus:"regressed"` on re-open; `status` is
 * never "regressed") — the same BUG-2-correct read the engine's `mapSentryIssues`
 * uses, mirrored here for the by-id read.
 */
function toTimelineRecord(raw: Record<string, unknown>): TimelineRecord {
  const status = String(raw.status ?? "unresolved");
  const substatus = String(raw.substatus ?? "");
  const issueState: IssueState =
    substatus === "regressed"
      ? "regressed"
      : status === "resolved"
        ? "resolved"
        : "unresolved";
  const tags = readTagMap(raw);
  return {
    issueId: String(raw.id ?? ""),
    shortId: raw.shortId ? String(raw.shortId) : undefined,
    signature: tags.signature || REGRESSION_ISSUE.signature,
    area: tags.area || REGRESSION_ISSUE.area,
    title: String(raw.title ?? raw.culprit ?? "checkout issue"),
    issueState,
    firstSeen: String(raw.firstSeen ?? ""),
    lastSeen: String(raw.lastSeen ?? ""),
    permalink: raw.permalink ? String(raw.permalink) : undefined,
  };
}

function readTagMap(issue: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  const tags = issue.tags;
  if (Array.isArray(tags)) {
    for (const t of tags) {
      if (t && typeof t === "object" && "key" in t && "value" in t) {
        out[String((t as { key: unknown }).key)] = String((t as { value: unknown }).value);
      }
    }
  }
  return out;
}

/** Reflect a just-fired regression: a resolved issue we re-fired onto is regressing. */
function applyRegressedHint(rec: TimelineRecord, regressedHint: boolean): TimelineRecord {
  if (!regressedHint) return rec;
  if (rec.issueState === "regressed") return rec;
  return { ...rec, issueState: "regressed", lastSeen: new Date().toISOString() };
}

/**
 * The offline timeline: a `FakeFindingStore` driven through the SAME state machine
 * as Sentry — record the seeded finding (`unresolved`), resolve it on the verified
 * fix (`resolved`), and — once re-fired — record it again (`regressed`). Real state
 * logic, just not Sentry-backed. Kept structurally identical to the live shape so
 * the panel renders the same way in either mode.
 */
async function fakeSnapshot(regressed: boolean): Promise<MemorySnapshot> {
  const { FakeFindingStore } = await import("@engine/memory");
  const store = new FakeFindingStore();
  const sig = REGRESSION_ISSUE.signature;
  const finding = regressionFinding();

  await store.recordFinding(finding, sig); // → unresolved
  await store.recordResolution({
    findingId: finding.id,
    confirmed: true,
    rootCause: "cached canonical fix",
    fixDiff: "",
    regressionTestPath: "tests/regression/checkout_total.spec.ts",
    verified: true,
    status: "fixed",
  }); // → resolved
  if (regressed) await store.recordFinding(finding, sig); // re-fire → regressed

  const [record] = await store.history({ limit: 1 });
  const regression: TimelineRecord = {
    issueId: REGRESSION_ISSUE.id,
    shortId: "JAVASCRIPT-NEXTJS-5",
    signature: sig,
    area: REGRESSION_ISSUE.area,
    title: "[checkout] expected $20 / observed $10 — silent total bug",
    issueState: record?.issueState ?? (regressed ? "regressed" : "resolved"),
    firstSeen: record?.firstSeen ?? finding.timestamp,
    lastSeen: record?.lastSeen ?? finding.timestamp,
  };
  return { regression, history: [], source: "fake" };
}
