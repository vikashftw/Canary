// autonomy-types.ts — FROZEN CONTRACT for Bloodhound's long-horizon autonomous agent.
//
// CLIENT-SAFE: pure types + tiny pure helpers only (no node imports), so it can be
// imported by the dashboard (redesign/*), the /api/autonomy/* routes, AND the
// server-only autonomy-runner. This is the single source of truth for the shapes
// the autonomy loop produces and the dashboard consumes. DO NOT add node imports here.

/** The autonomous agent's current phase in its monitor→investigate→fix→learn loop. */
export type AgentPhase =
  | "monitoring" // watching analytics trends; everything within pattern
  | "anomaly" // a tracked trend fell out of its normal pattern
  | "recall" // querying long-horizon Redis memory: have we seen this before?
  | "investigating" // driving the invariant oracle to reproduce / localize the bug
  | "triaging" // engine: pull Sentry trace, judge, root-cause
  | "fixing" // engine emitted a minimal fix
  | "testing" // regression test auto-running
  | "resolved" // fix verified, Sentry issue resolved, learned to memory
  | "skipped"; // internal name kept for the state machine; judge-facing label is "Known recurrence" (a knowledge-base hit)

export type Tone = "muted" | "ink" | "clay" | "green";

export interface MetricPoint {
  /** monotonic tick index (x-axis). */
  t: number;
  value: number;
}

/** One analytics series the agent watches for out-of-pattern movement. */
export interface TrendSeries {
  key: string; // "revenue_per_checkout"
  label: string; // "Revenue / checkout"
  unit: string; // "$" | "%" | ""
  points: MetricPoint[]; // rolling window, oldest→newest
  baseline: number; // expected normal value
  current: number; // latest value
  anomaly: boolean; // latest is out of pattern
  deltaPct: number; // signed % deviation from baseline (e.g. -50)
}

/** One line in the agent's live decision log. */
export interface AgentActivity {
  id: string;
  ts: string; // ISO timestamp
  phase: AgentPhase;
  title: string; // headline of the decision/observation
  detail: string; // one-line supporting detail
  tone: Tone;
}

/** One row of the agent's long-horizon history (persisted in Redis). */
export interface MemoryRecord {
  signature: string; // sig_… fingerprint (the knowledge-base key)
  label: string; // human label of the bug
  observed: string;
  status: "open" | "resolved" | "regressed";
  timesSeen: number;
  firstSeen: string; // ISO
  lastSeen: string; // ISO
  knownFix?: string; // short description / path
  /** Novelty classification on the most recent sighting. */
  novelty?: "new" | "recurring";
  /** Times this signature RECURRED after first resolution (timesSeen − 1). */
  recurrenceCount?: number;
  /** Which durable store served the knowledge-base match. */
  knowledgeSource?: "redis" | "memory";
  /** The signature matched in the knowledge base (set when recurring). */
  matchedSignature?: string;
}

export interface CurrentFinding {
  id: string;
  area: string;
  expected: string;
  observed: string;
  traceId?: string;
}

export interface RedisLogEntry {
  id: string;
  ts: string;
  phase: AgentPhase;
  op: "CONNECT" | "SISMEMBER" | "SADD" | "SREM" | "FALLBACK";
  key: string;
  signature?: string;
  status: "pending" | "hit" | "miss" | "ok" | "fallback" | "error";
  detail: string;
}

/** One product×quantity combo the agent drove while auto-testing the UI. */
export interface ExplorationStep {
  combo: string; // "Team Seat × 2"
  productId: string;
  qty: number;
  expectedTotal: number; // Σ line totals (the invariant's RHS)
  observedTotal: number; // cart.total (the invariant's LHS)
  ok: boolean; // invariant held for this combo
}

/** The agent's live "auto-testing the UI" walk — the moat, made visible. */
export interface Exploration {
  active: boolean; // currently driving / asserting
  target: string; // "checkout"
  invariant: string; // "order total === Σ line totals"
  steps: ExplorationStep[]; // combos tried so far, in order
  caughtIndex?: number; // index of the violating step, once found
}

/** Mirror of the engine's Resolution surface, for the dashboard. */
export interface CurrentResolution {
  rootCause: string;
  fixDiff: string;
  regressionTestPath: string;
  verified: boolean;
  status: string;
}

/** How REAL this particular run was (mirror of engine EngineLiveness). */
export interface Liveness {
  trace: "live" | "fixture";
  llm: "live" | "cached";
  seen: "redis" | "memory";
  source: "engine" | "cached-fallback";
  duplicate?: boolean;
}

export interface SentryLinks {
  issueId?: string;
  issueUrl?: string;
  traceUrl?: string;
}

/** The whole observable state of the autonomous agent — returned by GET /api/autonomy/status. */
export interface AutonomyState {
  running: boolean;
  tick: number; // monotonic loop counter
  phase: AgentPhase;
  startedAt?: string; // ISO
  trends: TrendSeries[]; // the analytics the agent watches
  activity: AgentActivity[]; // decision log, oldest→newest (cap ~50)
  redisLog: RedisLogEntry[]; // low-level memory ops, oldest→newest
  memory: MemoryRecord[]; // long-horizon Redis history
  currentFinding?: CurrentFinding;
  exploration?: Exploration; // the live "auto-testing the UI" walk (the moat)
  resolution?: CurrentResolution;
  liveness?: Liveness;
  sentry?: SentryLinks;
  liveViewUrl?: string; // Browserbase live view, when the visible agent is up (optional)
}

export const PHASE_LABEL: Record<AgentPhase, string> = {
  monitoring: "Monitoring",
  anomaly: "Anomaly detected",
  recall: "Checking memory",
  investigating: "Investigating",
  triaging: "Triaging",
  fixing: "Fixing",
  testing: "Testing",
  resolved: "Resolved",
  skipped: "Known recurrence",
};

export const PHASE_ORDER: AgentPhase[] = [
  "monitoring",
  "anomaly",
  "recall",
  "investigating",
  "triaging",
  "fixing",
  "testing",
  "resolved",
];

/** Empty initial state — used by the dashboard before the first poll resolves. */
export function emptyAutonomyState(): AutonomyState {
  return { running: false, tick: 0, phase: "monitoring", trends: [], activity: [], redisLog: [], memory: [] };
}
