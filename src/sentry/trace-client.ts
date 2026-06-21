import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { TraceData, TraceSpan, TraceError } from "./trace";

/**
 * Pulls a Sentry trace by id. Triage calls this to correlate the browser symptom
 * (the Finding) with the backend cause (the trace).
 *
 * Two impls: `FakeTraceClient` (offline — tests + demo) and
 * `SentryApiTraceClient` (live — reads Sentry's `events-trace` API). Select via
 * `createTraceClient()`, which picks live only when the env is configured.
 */
export interface TraceClient {
  /** Returns the trace, or null if no trace exists for this id (e.g. not ingested). */
  getTrace(traceId: string): Promise<TraceData | null>;
}

/* ------------------------------------------------------------------ *
 * Fake — offline, deterministic.
 * ------------------------------------------------------------------ */

export class FakeTraceClient implements TraceClient {
  private readonly traces = new Map<string, TraceData>();

  constructor(traces: TraceData[] = []) {
    for (const t of traces) this.traces.set(t.traceId, t);
  }

  /** Register/replace a trace. */
  set(trace: TraceData): this {
    this.traces.set(trace.traceId, trace);
    return this;
  }

  async getTrace(traceId: string): Promise<TraceData | null> {
    return this.traces.get(traceId) ?? null;
  }

  /** Load every `*.json` in a directory as a normalized TraceData. */
  static fromFixturesDir(dir: string): FakeTraceClient {
    const client = new FakeTraceClient();
    if (!existsSync(dir)) return client;
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".json")) continue;
      const trace = JSON.parse(readFileSync(join(dir, file), "utf8")) as TraceData;
      client.set(trace);
    }
    return client;
  }
}

/* ------------------------------------------------------------------ *
 * Live — Sentry events-trace API.
 * ------------------------------------------------------------------ */

export interface SentryApiOptions {
  authToken: string;
  org: string;
  /** Defaults to https://sentry.io */
  baseUrl?: string;
  /** Restrict to a project id; -1 = all projects in the org (default). */
  projectId?: string;
  /** Abort the request after this many ms (default 10000) so triage never hangs. */
  timeoutMs?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export class SentryApiTraceClient implements TraceClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: SentryApiOptions) {
    this.baseUrl = (opts.baseUrl ?? "https://sentry.io").replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async getTrace(traceId: string): Promise<TraceData | null> {
    const project = this.opts.projectId ?? "-1";
    const url =
      `${this.baseUrl}/api/0/organizations/${encodeURIComponent(this.opts.org)}` +
      `/events-trace/${encodeURIComponent(traceId)}/?project=${encodeURIComponent(project)}&limit=10000`;

    const res = await this.fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${this.opts.authToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });

    if (res.status === 404) return null; // trace not (yet) ingested
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Sentry events-trace ${res.status}: ${body.slice(0, 300)}`);
    }

    const raw = (await res.json()) as unknown;
    return mapSentryTraceResponse(traceId, raw);
  }
}

/* ------------------------------------------------------------------ *
 * Raw Sentry events-trace → normalized TraceData. Defensive: the API shape
 * varies across Sentry versions, so we read what's there and ignore the rest.
 * Sentry returns a tree of nodes (each with `children`); we flatten it.
 * ------------------------------------------------------------------ */

export function mapSentryTraceResponse(traceId: string, raw: unknown): TraceData {
  const roots = extractRootNodes(raw);
  const spans: TraceSpan[] = [];
  const allErrors: TraceError[] = [];

  const walk = (node: Record<string, unknown>) => {
    const span = mapNode(node);
    spans.push(span);
    for (const e of span.errors ?? []) allErrors.push(e);
    const children = node.children;
    if (Array.isArray(children)) {
      for (const c of children) if (isRecord(c)) walk(c);
    }
  };
  for (const r of roots) walk(r);

  // Sentry can return `orphan_errors` (errors not attached to any transaction)
  // as a sibling of the trace tree. Collect those too.
  if (isRecord(raw) && Array.isArray(raw.orphan_errors)) {
    for (const e of mapErrors(raw.orphan_errors) ?? []) allErrors.push(e);
  }

  return { traceId, spans, errors: allErrors };
}

function extractRootNodes(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw.filter(isRecord);
  if (isRecord(raw)) {
    // Some shapes wrap the tree, e.g. { transactions: [...] } or { data: [...] }.
    for (const key of ["transactions", "data", "entries"]) {
      const v = raw[key];
      if (Array.isArray(v)) return v.filter(isRecord);
    }
    return [raw];
  }
  return [];
}

function mapNode(node: Record<string, unknown>): TraceSpan {
  const data: Record<string, unknown> = {};
  if (isRecord(node.data)) Object.assign(data, node.data);
  if (isRecord(node.measurements)) {
    for (const [k, v] of Object.entries(node.measurements)) {
      // measurements are usually { value: number } objects.
      data[k] = isRecord(v) && "value" in v ? (v as { value: unknown }).value : v;
    }
  }

  const span: TraceSpan = {
    spanId: str(node.span_id) ?? str(node.spanId) ?? str(node.event_id) ?? "unknown",
    parentSpanId: str(node.parent_span_id) ?? str(node.parentSpanId) ?? null,
    op: str(node.op),
    description: str(node.description) ?? str(node.transaction),
    transaction: str(node.transaction),
    projectSlug: str(node.project_slug) ?? str(node.projectSlug),
    status: str(node.status),
    startTimestamp: num(node.start_timestamp) ?? num(node.startTimestamp),
    endTimestamp: num(node.timestamp) ?? num(node.endTimestamp),
    tags: mapTags(node.tags),
    data: Object.keys(data).length ? data : undefined,
    errors: mapErrors(node.errors),
  };
  return span;
}

function mapTags(raw: unknown): Record<string, string> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const t of raw) {
    if (isRecord(t) && typeof t.key === "string") out[t.key] = String(t.value ?? "");
    else if (Array.isArray(t) && t.length >= 2) out[String(t[0])] = String(t[1]);
  }
  return Object.keys(out).length ? out : undefined;
}

function mapErrors(raw: unknown): TraceError[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: TraceError[] = [];
  for (const e of raw) {
    if (!isRecord(e)) continue;
    out.push({
      type: str(e.type) ?? str(e.title),
      value: str(e.value) ?? str(e.message),
      level: str(e.level),
      spanId: str(e.span) ?? str(e.span_id),
    });
  }
  return out.length ? out : undefined;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
function num(v: unknown): number | undefined {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  return undefined;
}

/* ------------------------------------------------------------------ *
 * Factory — live when configured, fake otherwise.
 * ------------------------------------------------------------------ */

export interface CreateTraceClientOptions {
  /** Fixtures dir for the fake fallback (defaults to <repo>/fixtures/traces). */
  fixturesDir?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

/**
 * Returns a live Sentry client iff SENTRY_AUTH_TOKEN + SENTRY_ORG are set;
 * otherwise a FakeTraceClient seeded from fixtures. Keeps tests + the demo
 * hermetic while letting a real run pull real traces.
 */
export function createTraceClient(opts: CreateTraceClientOptions = {}): TraceClient {
  const env = opts.env ?? process.env;
  const authToken = env.SENTRY_AUTH_TOKEN;
  const org = env.SENTRY_ORG;
  if (authToken && org) {
    return new SentryApiTraceClient({
      authToken,
      org,
      baseUrl: env.SENTRY_BASE_URL,
      projectId: env.SENTRY_PROJECT_ID,
      fetchImpl: opts.fetchImpl,
    });
  }
  const dir = opts.fixturesDir ?? join(process.cwd(), "fixtures", "traces");
  return FakeTraceClient.fromFixturesDir(dir);
}
