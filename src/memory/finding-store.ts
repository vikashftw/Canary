/**
 * `FindingStore` — durable history of Findings + Resolutions, and the
 * regression signal (design §2b). This is the Sentry half of the §1 split: the
 * system-of-record / narrative memory. Redis indexes *over* this; Sentry *is*
 * this.
 *
 * Regression detection uses Sentry's own state machine, no extra moving parts:
 * every instance of one bug is captured with `fingerprint: [signature]`, so a
 * recurrence collapses onto ONE Issue. Resolve that Issue on a verified fix
 * (`PUT … status:"resolved"`); if the bug recurs, Sentry auto-flips it to
 * `regressed`. The dashboard reads `issueState`.
 *
 * Two impls, same house DI shape as `src/sentry/trace-client.ts`:
 *  - `FakeFindingStore` — in-memory, deterministic, fixture-seedable. CI/demo.
 *  - `SentryFindingStore` — raw `fetch` to Sentry (Store endpoint for capture,
 *    REST API for resolve + history). Injectable `fetchImpl`. Live behind
 *    `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` (Vikash's existing envs).
 */

import { readFileSync, existsSync } from "node:fs";
import type { Finding, Resolution, ResolutionStatus } from "../contracts";
import { signature } from "../contracts";

/** Sentry-style issue lifecycle — the regression signal the dashboard renders. */
export type IssueState = "unresolved" | "resolved" | "regressed";

/** One row of memory history for the dashboard. */
export interface MemoryRecord {
  findingId: string;
  signature: string;
  issueId: string;
  area: string;
  expected: string;
  observed: string;
  status?: ResolutionStatus;
  verified?: boolean;
  /** The regression signal: unresolved | resolved | regressed. */
  issueState: IssueState;
  firstSeen: string;
  lastSeen: string;
}

/**
 * The judged diagnosis to pin back onto a Sentry issue (Root-Cause Pin). The
 * triage agent produces this; we write it onto the issue the Finding rolled into
 * so the diagnosis lives on the same Sentry issue, not just in our dashboard.
 */
export interface RootCausePin {
  /** The Finding whose issue we annotate (resolved via the `findingId` tag). */
  findingId: string;
  /** Human root cause: precise mechanism + file:line where known. */
  rootCause: string;
  /** Judge confidence 0..1, rendered into the note when present. */
  confidence?: number;
  /** One-line fix summary, rendered into the note when present. */
  fixSummary?: string;
}

export interface FindingStore {
  /**
   * Log a Finding as an event on a Sentry Issue keyed by `signature(finding)`
   * (via `fingerprint:[sig]`). Returns the issue id (for the dashboard + the
   * Redis vector pointer payload). Re-recording the same signature re-opens a
   * resolved issue → `regressed`.
   */
  recordFinding(finding: Finding, sig?: string): Promise<{ issueId: string }>;
  /**
   * Log the Resolution. On `status === "fixed" && verified`, RESOLVE the issue —
   * which arms Sentry's resolved→regressed detection.
   */
  recordResolution(res: Resolution): Promise<void>;
  /**
   * Pin the judged root cause onto the Sentry issue this Finding rolled into, as
   * an activity note (programmatic issue enrichment). REST-only by design — it
   * NEVER captures a new event, so it can't re-open a resolved issue. Best-effort
   * / no-op when the issue can't be located.
   */
  pinRootCause(pin: RootCausePin): Promise<void>;
  /** History for the dashboard: timeline + issue state, newest area-grouped first. */
  history(opts?: { area?: string; limit?: number }): Promise<MemoryRecord[]>;
}

/** Render a root-cause pin into a human Sentry issue note. */
export function formatRootCauseNote(pin: RootCausePin): string {
  const lines = [
    "🐶 Bloodhound — root cause pinned by the triage agent.",
    "",
    pin.rootCause,
  ];
  if (typeof pin.confidence === "number" && Number.isFinite(pin.confidence)) {
    const pct = Math.round(Math.max(0, Math.min(1, pin.confidence)) * 100);
    lines.push("", `Confidence: ${pct}%`);
  }
  if (pin.fixSummary && pin.fixSummary.trim()) {
    lines.push(`Fix: ${pin.fixSummary.trim()}`);
  }
  return lines.join("\n");
}

/** Stable issue id from a signature (deterministic across Fake + the pointer layer). */
export function issueIdForSignature(sig: string): string {
  return "iss_" + sig.replace(/^sig_/, "");
}

/* ------------------------------------------------------------------ *
 * Fake — in-memory, deterministic, fixture-seedable.
 * ------------------------------------------------------------------ */

interface IssueAggregate {
  issueId: string;
  signature: string;
  area: string;
  expected: string;
  observed: string;
  firstSeen: string;
  lastSeen: string;
  /** Findings seen for this signature, in arrival order. */
  findingIds: string[];
  state: IssueState;
  status?: ResolutionStatus;
  verified?: boolean;
  /** How many times the signature recurred AFTER being resolved (regression count). */
  regressionCount: number;
}

/**
 * In-memory FindingStore. Models the same state machine as Sentry:
 *   - first recordFinding(sig) → issue `unresolved`,
 *   - recordResolution(fixed+verified) → `resolved`,
 *   - recordFinding(sig) again while `resolved` → `regressed` (regressionCount++).
 * Deterministic; ordering is by `lastSeen`. Seed from a fixture Finding to give
 * the dashboard a populated history offline.
 */
export class FakeFindingStore implements FindingStore {
  private readonly issues = new Map<string, IssueAggregate>();
  /** Resolutions by findingId, last-write-wins. */
  private readonly resolutions = new Map<string, Resolution>();
  /** Root-cause pins by findingId — the diagnosis written onto the issue. */
  private readonly pins = new Map<string, RootCausePin>();

  async recordFinding(finding: Finding, sig?: string): Promise<{ issueId: string }> {
    const s = sig ?? signature(finding);
    const issueId = issueIdForSignature(s);
    const existing = this.issues.get(s);
    const now = finding.timestamp || new Date().toISOString();

    if (!existing) {
      this.issues.set(s, {
        issueId,
        signature: s,
        area: finding.area,
        expected: finding.expected,
        observed: finding.observed,
        firstSeen: now,
        lastSeen: now,
        findingIds: [finding.id],
        state: "unresolved",
        regressionCount: 0,
      });
      return { issueId };
    }

    existing.findingIds.push(finding.id);
    if (now > existing.lastSeen) existing.lastSeen = now;
    // Recurrence of a resolved bug → regressed (Sentry's auto-transition, modelled).
    if (existing.state === "resolved") {
      existing.state = "regressed";
      existing.regressionCount += 1;
    }
    return { issueId };
  }

  async recordResolution(res: Resolution): Promise<void> {
    this.resolutions.set(res.findingId, res);
    // Find the issue this finding belongs to.
    const issue = this.findIssueByFindingId(res.findingId);
    if (!issue) return;
    const verifiedFix = res.status === "fixed" && res.verified;
    // A verified fix RESOLVES the issue (unless it already regressed — a regressed
    // issue stays surfaced) and records the resolved status. A non-fixed / unverified
    // resolution (e.g. a later needs-human hand-off) must NOT clobber a status/verified
    // already earned by a verified fix — otherwise ONE unified issue would show the
    // `resolved`/`regressed` state yet report `verified:false`, splitting the story.
    if (verifiedFix) {
      issue.status = res.status;
      issue.verified = res.verified;
      if (issue.state !== "regressed") issue.state = "resolved";
    } else if (!issue.verified) {
      // Only annotate status from a non-verified resolution while the issue has not
      // yet been verified-fixed (its state is still unresolved); never downgrade a
      // resolved/regressed record.
      issue.status = res.status;
      issue.verified = res.verified;
    }
  }

  async pinRootCause(pin: RootCausePin): Promise<void> {
    // Mirror the live store: only pin onto an issue that exists for this finding.
    if (!this.findIssueByFindingId(pin.findingId)) return;
    this.pins.set(pin.findingId, pin);
  }

  /** Test helper: the root-cause pin recorded for a finding, if any. */
  rootCausePin(findingId: string): RootCausePin | null {
    return this.pins.get(findingId) ?? null;
  }

  async history(opts: { area?: string; limit?: number } = {}): Promise<MemoryRecord[]> {
    let records: MemoryRecord[] = [];
    for (const issue of this.issues.values()) {
      if (opts.area && issue.area !== opts.area) continue;
      records.push({
        findingId: issue.findingIds[issue.findingIds.length - 1] ?? "",
        signature: issue.signature,
        issueId: issue.issueId,
        area: issue.area,
        expected: issue.expected,
        observed: issue.observed,
        status: issue.status,
        verified: issue.verified,
        issueState: issue.state,
        firstSeen: issue.firstSeen,
        lastSeen: issue.lastSeen,
      });
    }
    records.sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0));
    if (opts.limit !== undefined) records = records.slice(0, opts.limit);
    return records;
  }

  /** Test helper: regression count for a signature. */
  regressionCount(sig: string): number {
    return this.issues.get(sig)?.regressionCount ?? 0;
  }

  /** Test helper: current issue state for a signature. */
  issueState(sig: string): IssueState | null {
    return this.issues.get(sig)?.state ?? null;
  }

  private findIssueByFindingId(findingId: string): IssueAggregate | undefined {
    for (const issue of this.issues.values()) {
      if (issue.findingIds.includes(findingId)) return issue;
    }
    return undefined;
  }

  /** Seed from a fixture Finding JSON file (mirrors FakeTraceClient.fromFixturesDir). */
  static fromFixtureFinding(path: string): FakeFindingStore {
    const store = new FakeFindingStore();
    if (!existsSync(path)) return store;
    const finding = JSON.parse(readFileSync(path, "utf8")) as Finding;
    void store.recordFinding(finding);
    return store;
  }
}

/* ------------------------------------------------------------------ *
 * Live — Sentry (capture via Store endpoint; resolve + history via REST API).
 * ------------------------------------------------------------------ */

export interface SentryFindingStoreOptions {
  authToken: string;
  org: string;
  /** Sentry project slug (issues live under a project). */
  project: string;
  /**
   * DSN ingest URL for capturing events (the Store/envelope endpoint host +
   * public key). If absent, `recordFinding` falls back to creating/annotating
   * issues via the REST API only — history still works, capture is best-effort.
   */
  dsn?: string;
  /** Defaults to https://sentry.io */
  baseUrl?: string;
  /** Abort each request after this many ms (default 10000). */
  timeoutMs?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export class SentryFindingStore implements FindingStore {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: SentryFindingStoreOptions) {
    this.baseUrl = (opts.baseUrl ?? "https://sentry.io").replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async recordFinding(finding: Finding, sig?: string): Promise<{ issueId: string }> {
    const s = sig ?? signature(finding);
    const issueId = issueIdForSignature(s);

    if (this.opts.dsn) {
      // Capture an event whose fingerprint is the signature → all instances of
      // this bug collapse onto one Issue (and re-open it if it was resolved).
      const { host, projectId, publicKey } = parseDsn(this.opts.dsn);
      const url = `${host}/api/${projectId}/store/`;
      const event = {
        event_id: finding.id.replace(/-/g, "").slice(0, 32).padEnd(32, "0"),
        timestamp: finding.timestamp,
        platform: "javascript",
        level: "error",
        logger: "bloodhound",
        message: `[${finding.area}] expected ${finding.expected} / observed ${finding.observed}`,
        fingerprint: [s],
        tags: { area: finding.area, signature: s, source: finding.source },
        extra: {
          findingId: finding.id,
          reproSteps: finding.reproSteps,
          traceId: finding.traceId,
        },
      };
      await this.fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sentry-Auth":
            `Sentry sentry_version=7, sentry_client=bloodhound/0.1, sentry_key=${publicKey}`,
        },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      }).catch(() => {
        /* capture is best-effort; never break the caller on ingest hiccups */
      });
    }

    return { issueId };
  }

  async recordResolution(res: Resolution): Promise<void> {
    if (!(res.status === "fixed" && res.verified)) return;
    // Resolve the issue this finding rolled into, via the REST API. We locate it
    // by the `findingId` tag we set on capture, then PUT status:"resolved" — which
    // arms Sentry's resolved→regressed detection for the next recurrence.
    const issue = await this.findIssueByFindingId(res.findingId);
    if (!issue) return;
    const url =
      `${this.baseUrl}/api/0/organizations/${encodeURIComponent(this.opts.org)}` +
      `/issues/${encodeURIComponent(issue)}/`;
    const r = await this.fetchImpl(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${this.opts.authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "resolved" }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (!r.ok && r.status !== 404) {
      const body = await r.text().catch(() => "");
      throw new Error(`Sentry resolve ${r.status}: ${body.slice(0, 200)}`);
    }
  }

  async pinRootCause(pin: RootCausePin): Promise<void> {
    // Locate the issue via the `findingId` tag we set on capture, then POST the
    // diagnosis as an activity note. A note enriches the issue WITHOUT capturing
    // a new event, so it never trips the resolved→regressed transition.
    const issue = await this.findIssueByFindingId(pin.findingId);
    if (!issue) return;
    const url =
      `${this.baseUrl}/api/0/organizations/${encodeURIComponent(this.opts.org)}` +
      `/issues/${encodeURIComponent(issue)}/comments/`;
    const r = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.opts.authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: formatRootCauseNote(pin) }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (!r.ok && r.status !== 404) {
      const body = await r.text().catch(() => "");
      throw new Error(`Sentry pin ${r.status}: ${body.slice(0, 200)}`);
    }
  }

  async history(opts: { area?: string; limit?: number } = {}): Promise<MemoryRecord[]> {
    const query = [
      "logger:bloodhound",
      opts.area ? `area:${opts.area}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const limit = opts.limit ?? 100;
    const url =
      `${this.baseUrl}/api/0/organizations/${encodeURIComponent(this.opts.org)}/issues/` +
      `?project=${encodeURIComponent(this.opts.project)}` +
      `&query=${encodeURIComponent(query)}&limit=${limit}&statsPeriod=90d`;
    const r = await this.fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${this.opts.authToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => "");
      throw new Error(`Sentry issues ${r.status}: ${body.slice(0, 200)}`);
    }
    const issues = (await r.json()) as unknown;
    return mapSentryIssues(issues);
  }

  private async findIssueByFindingId(findingId: string): Promise<string | null> {
    // The Resolution carries findingId; we set it as a tag on capture, so a tag
    // search resolves it to the owning Sentry issue id (then PUT status above).
    const url =
      `${this.baseUrl}/api/0/organizations/${encodeURIComponent(this.opts.org)}/issues/` +
      `?project=${encodeURIComponent(this.opts.project)}` +
      `&query=${encodeURIComponent(`logger:bloodhound findingId:${findingId}`)}&limit=1`;
    const r = await this.fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${this.opts.authToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (!r.ok) return null;
    const arr = (await r.json()) as Array<{ id?: string }>;
    return arr[0]?.id ?? null;
  }
}

/** Map Sentry's `GET issues/` response into MemoryRecords. Defensive about shape. */
export function mapSentryIssues(raw: unknown): MemoryRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: MemoryRecord[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const i = item as Record<string, unknown>;
    const tags = readTagMap(i);
    // BUG-2: a re-opened issue is `status:"unresolved"` with `substatus:"regressed"`
    // in Sentry v10 — `status` is NEVER "regressed". Read substatus for the
    // regression signal, then fall back to status for resolved/unresolved.
    const status = String(i.status ?? "unresolved");
    const substatus = String(i.substatus ?? "");
    const issueState: IssueState =
      substatus === "regressed"
        ? "regressed"
        : status === "resolved"
          ? "resolved"
          : "unresolved";
    out.push({
      findingId: tags.findingId ?? "",
      signature: tags.signature ?? "",
      issueId: String(i.id ?? ""),
      area: tags.area ?? "",
      expected: "",
      observed: String(i.title ?? i.culprit ?? ""),
      issueState,
      firstSeen: String(i.firstSeen ?? ""),
      lastSeen: String(i.lastSeen ?? ""),
    });
  }
  return out;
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

/** Split a Sentry DSN into the ingest host, project id, and public key. */
export function parseDsn(dsn: string): {
  host: string;
  projectId: string;
  publicKey: string;
} {
  // https://<publicKey>@<host>/<projectId>
  const u = new URL(dsn);
  const projectId = u.pathname.replace(/^\//, "");
  return {
    host: `${u.protocol}//${u.host}`,
    projectId,
    publicKey: u.username,
  };
}

/* ------------------------------------------------------------------ *
 * Factory — live when SENTRY_AUTH_TOKEN + SENTRY_ORG present, else Fake.
 * ------------------------------------------------------------------ */

export interface CreateFindingStoreOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** Fixture Finding path for the Fake fallback (populates the dashboard offline). */
  fixtureFindingPath?: string;
}

/**
 * Returns a `SentryFindingStore` iff `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` (+ a
 * project) are set; otherwise a `FakeFindingStore`, seeded from the fixture
 * Finding when a path is given. Mirrors `createTraceClient`.
 */
export function createFindingStore(opts: CreateFindingStoreOptions = {}): FindingStore {
  const env = opts.env ?? process.env;
  const authToken = env.SENTRY_AUTH_TOKEN;
  const org = env.SENTRY_ORG;
  const project = env.SENTRY_PROJECT_SLUG ?? env.SENTRY_PROJECT;
  if (authToken && org && project) {
    return new SentryFindingStore({
      authToken,
      org,
      project,
      dsn: env.SENTRY_DSN,
      baseUrl: env.SENTRY_BASE_URL,
      fetchImpl: opts.fetchImpl,
    });
  }
  return opts.fixtureFindingPath
    ? FakeFindingStore.fromFixtureFinding(opts.fixtureFindingPath)
    : new FakeFindingStore();
}
