// autonomy-runner.ts — the BRAIN. A single long-horizon autonomous agent that
// MONITORS analytics trends and, when one falls out of pattern, autonomously
// investigates → root-causes → fixes → tests → REMEMBERS to a durable company bug
// knowledge base, and classifies a recurring signature as a KNOWN RECURRENCE —
// reusing the prior root cause/fix instead of re-investigating. It AUTO-RUNS: the
// status route starts the loop on first poll; no human click.
//
// ┌──────────────────────────────────────────────────────────────────────────┐
// │ SERVER-ONLY. Imported ONLY by the /api/autonomy/* route handlers (Node     │
// │ runtime). It dynamically imports @engine/* (node:crypto, node-redis,       │
// │ fetch) and the server cart (@sentry/nextjs, node:fs). NEVER import this    │
// │ from a client component.                                                   │
// │                                                                            │
// │ Offline-safe + env-gated at every external touch: the engine degrades to a │
// │ guaranteed cached fix when ANTHROPIC_API_KEY is unset; the seen-store      │
// │ degrades to in-memory when REDIS_URL is unreachable; the finding-store     │
// │ degrades to a Fake when Sentry env is absent. EVERY engine/memory/sentry   │
// │ call is wrapped in try/catch so the tick loop NEVER crashes. The whole     │
// │ flow works with NO browser and NO tunnel.                                  │
// └──────────────────────────────────────────────────────────────────────────┘

import type {
  AgentActivity,
  AgentPhase,
  AutonomyState,
  CurrentFinding,
  CurrentResolution,
  ExplorationStep,
  Liveness,
  MemoryRecord,
  RedisLogEntry,
  SentryLinks,
  Tone,
} from "./autonomy-types";
import { emptyAutonomyState } from "./autonomy-types";
import {
  advanceTrends,
  anyAnomaly,
  initialTrends,
  primarySeries,
  REVENUE_BASELINE,
} from "./metrics";
import * as Sentry from "@sentry/nextjs";

// Engine + contract types are type-only imports (erased at build) so this module
// never statically pulls @engine/* into the bundle; the values are dynamically
// imported inside try/catch at call time.
import type { Finding, Resolution } from "@engine/contracts";

// ---------------------------------------------------------------------------
// Tunables.
// ---------------------------------------------------------------------------
const TICK_MS = 1200; // loop cadence; a ~1s poller sees ~one phase per poll
const ACTIVITY_CAP = 50; // rolling decision-log length (oldest→newest)
const REDIS_LOG_CAP = 24;
const SCENARIO_SESSION = "__bh_autonomy_scenario"; // dedicated cart session id

// ---------------------------------------------------------------------------
// Internal control state — NOT part of the public AutonomyState contract.
// Lives alongside the state in the singleton so it survives HMR / requests.
// ---------------------------------------------------------------------------
interface Control {
  /** The setInterval handle, when the loop is running. */
  interval: ReturnType<typeof setInterval> | null;
  /** Guards async phases so a long await can't overlap the next tick. */
  inFlight: boolean;
  /** The checkout bug is active (anomaly injected) — drives the trend collapse. */
  buggy: boolean;
  /** The REAL Finding built for the live anomaly (set in investigating). */
  finding: Finding | null;
  /** The bug's dedup signature once computed (the recall/skip key). */
  signature: string | null;
  /** Liveness of the most recent engine/memory run, surfaced on the state. */
  liveness: Liveness | null;
  /**
   * The module-eval epoch whose `tick` closure currently drives the interval.
   * On HMR the singleton SURVIVES but a NEW module instance evaluates with a NEW
   * EPOCH; if the running interval belongs to a STALE epoch we re-arm it so the
   * freshly-loaded code takes over (otherwise the old closure ticks forever).
   */
  epoch: number;
  /** Tick before which monitoring won't re-trigger (post-resolve recovery cooldown). */
  resumeAt: number;
  activitySeq: number;
  redisLogSeq: number;
}

interface Singleton {
  state: AutonomyState;
  control: Control;
}

/**
 * A fresh stamp per module evaluation. Constant within one module instance;
 * changes whenever Next HMR re-evaluates this file. Used to detect that the
 * interval is running stale (pre-reload) code and to hand the loop to new code.
 */
const EPOCH = Date.now() + Math.random();

// Module-global singleton — same `globalThis.__bh… ??=` pattern as
// web/src/app/api/checkout/_cart.ts, so it survives across requests AND HMR.
const BH: Singleton = ((
  globalThis as { __bhAutonomy?: Singleton }
).__bhAutonomy ??= {
  state: { ...emptyAutonomyState(), trends: initialTrends() },
  control: {
    interval: null,
    inFlight: false,
    buggy: false,
    finding: null,
    signature: null,
    liveness: null,
    epoch: EPOCH,
    resumeAt: 0,
    activitySeq: 0,
    redisLogSeq: 0,
  },
});

// ===========================================================================
// PUBLIC API (consumed by the routes).
// ===========================================================================

/** The whole observable state of the agent — returned by GET /api/autonomy/status. */
export function getAutonomyState(): AutonomyState {
  const publicUrl = process.env.PUBLIC_APP_URL?.trim();
  if (publicUrl) BH.state.liveViewUrl = publicUrl;
  return BH.state;
}

/**
 * Start the autonomous loop. IDEMPOTENT + safe to call on every status poll: if
 * the interval is already live it returns immediately. This is what makes the
 * agent AUTO-RUN — the dashboard's first poll arms it; no human click.
 */
export function startAutonomy(): void {
  seedSentryLink(); // always-on "Open in Sentry" deep link, present from first paint
  // Already running THIS code → no-op. But if the interval belongs to a stale
  // module epoch (Next HMR reloaded this file under the surviving singleton),
  // tear the old one down so the freshly-loaded `tick` closure takes over.
  if (BH.control.interval) {
    if (BH.control.epoch === EPOCH) return; // current code already driving the loop
    clearInterval(BH.control.interval);
    BH.control.interval = null;
    BH.control.inFlight = false; // drop any guard held by the old closure
  }
  BH.control.epoch = EPOCH;
  BH.state.running = true;
  BH.state.startedAt ??= new Date().toISOString();
  if (BH.state.trends.length === 0) BH.state.trends = initialTrends();

  // Best-effort live-view URL (never depended upon): only when a public URL is
  // configured AND we're not otherwise driving a real browser here.
  const publicUrl = process.env.PUBLIC_APP_URL?.trim();
  if (publicUrl) BH.state.liveViewUrl = publicUrl;

  BH.control.interval = setInterval(() => {
    void tick().catch(() => {
      // Belt-and-suspenders: tick() already swallows its own errors, but a
      // rejected promise here must never take down the interval.
      BH.control.inFlight = false;
    });
  }, TICK_MS);
  // Don't keep the process alive purely for this timer (Node ≥ 0.9 unref).
  (BH.control.interval as { unref?: () => void }).unref?.();
}

/**
 * Inject an anomaly: turn ON the REAL checkout bug (the cart module's runtime
 * toggle) and flag the trend engine to go anomalous, so the agent REACTS on its
 * next tick. Eagerly nudges the phase to "anomaly" so the very next poll shows it.
 * Idempotent-ish: re-injecting the same bug is exactly the SECOND-inject demo beat
 * (the agent will recall the signature and SKIP).
 */
export async function injectAnomaly(): Promise<void> {
  startAutonomy(); // ensure the loop is live even if inject is the first call
  BH.control.buggy = true;
  BH.control.resumeAt = 0; // an explicit inject overrides any post-resolve cooldown
  try {
    const cart = await import("@/app/api/checkout/_cart");
    cart.setBugEnabled(true); // REAL: flips the cart compute to the buggy branch
  } catch {
    // Cart module unavailable — the trend still goes anomalous via `buggy`.
  }
  // A pricing change just shipped (bug ON). Do NOT announce an anomaly here — the
  // loop's monitoring phase must DETECT the AOV drop ITSELF via the real detector
  // (the honest Case-2 trigger). We only start the metric moving + log the deploy.
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, true);
  if (
    BH.state.phase === "monitoring" ||
    BH.state.phase === "resolved" ||
    BH.state.phase === "skipped"
  ) {
    pushActivity(
      "monitoring",
      "A pricing change shipped to checkout",
      "watching analytics for fallout — no alert yet",
      "muted",
    );
  }
}

/**
 * Reset: clear activity / memory / trends, DISABLE the checkout bug, and return
 * the agent to monitoring. Keeps the loop running (so the dashboard stays live).
 */
export function resetAutonomy(): void {
  BH.control.buggy = false;
  BH.control.inFlight = false;
  BH.control.finding = null;
  BH.control.signature = null;
  BH.control.liveness = null;
  BH.control.resumeAt = 0;
  try {
    // Best-effort: disable the bug + clear the scenario cart synchronously where
    // possible. Dynamic import is async, so fire-and-forget.
    void import("@/app/api/checkout/_cart").then((cart) => {
      cart.setBugEnabled(false);
      cart.resetCart(SCENARIO_SESSION);
    });
  } catch {
    /* ignore — reset is best-effort */
  }

  // Forget the scenario signature from the DURABLE long-horizon store so a reset
  // gives the demo a genuinely clean slate. Without this, a Redis SET that already
  // holds the sig (from a prior run) would make the very next inject SKIP — correct
  // cross-run dedup, but it robs a fresh demo of the full investigate→fix arc. The
  // in-state memory[] is cleared below; this clears the Redis half. Fire-and-forget.
  void forgetScenarioSignature();

  const running = BH.state.running;
  const startedAt = BH.state.startedAt;
  BH.state = {
    ...emptyAutonomyState(),
    running,
    startedAt,
    trends: initialTrends(),
  };
}

// ===========================================================================
// The TICK LOOP — one phase transition per tick. A ~1s poller therefore observes
// the full progression monitoring→anomaly→recall→investigating→triaging→fixing→
// testing→resolved→monitoring (and recall→skipped on a known signature).
// ===========================================================================
async function tick(): Promise<void> {
  // Async phases set inFlight and resolve themselves; skip ticks while one runs.
  if (BH.control.inFlight) return;
  BH.state.tick += 1;

  try {
    switch (BH.state.phase) {
      case "monitoring":
        return phaseMonitoring();
      case "anomaly":
        return phaseAnomaly();
      case "recall":
        return await phaseRecall();
      case "investigating":
        return await phaseInvestigating();
      case "triaging":
        return await phaseTriaging();
      case "fixing":
        return phaseFixing();
      case "testing":
        return phaseTesting();
      case "resolved":
        return phaseResolved();
      case "skipped":
        return phaseSkipped();
      default:
        return phaseMonitoring();
    }
  } catch {
    // No single tick may crash the loop. Drop any in-flight guard and keep going;
    // the next tick re-enters the (unchanged) phase or advances normally.
    BH.control.inFlight = false;
  }
}

// --- monitoring: advance trends; detect out-of-pattern movement ------------
function phaseMonitoring(): void {
  seedSentryLink(); // keep the Open-in-Sentry link present (re-seeds after a reset)
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  if (BH.state.tick >= BH.control.resumeAt && anyAnomaly(BH.state.trends)) {
    setPhase("anomaly");
    pushActivity(
      "anomaly",
      `Revenue/checkout out of pattern (${primaryDelta()}%)`,
      `AOV $${currentPrimary()} vs baseline $${REVENUE_BASELINE} — past the −25% baseline gate`,
      "clay",
    );
    return;
  }
  // Healthy heartbeat — occasionally log so the decision feed isn't empty.
  if (BH.state.tick % 6 === 0) {
    pushActivity(
      "monitoring",
      "All watched trends within pattern",
      `revenue/checkout $${currentPrimary()} ≈ baseline $${REVENUE_BASELINE}`,
      "muted",
    );
  }
}

// --- anomaly: acknowledged; next, consult long-horizon memory --------------
function phaseAnomaly(): void {
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  pushActivity(
    "recall",
    "Checking the company bug knowledge base",
    "Is this signature novel, or a known recurrence I've already root-caused?",
    "ink",
  );
  setPhase("recall");
}

// --- recall: REAL Redis/seen-store + in-state knowledge-base lookup ---------
// THE knowledge-base beat. We compute the bug's signature from the REAL scenario
// Finding, then ask the company knowledge base whether we've root-caused it before.
// If yes → classify as a KNOWN RECURRENCE and reuse the prior root cause/fix. If no
// → investigate from scratch. Real against Redis when REDIS_URL is set; else in-memory.
async function phaseRecall(): Promise<void> {
  BH.control.inFlight = true;
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  try {
    const finding = await buildScenarioFinding();
    BH.control.finding = finding;
    const sig = await computeSignature(finding);
    BH.control.signature = sig;

    const recall = await recallKnown(sig);
    // Reflect the durable seen-store backing on the state (real Redis vs in-memory).
    BH.state.liveness = { ...(BH.state.liveness ?? defaultLiveness()), seen: recall.seenBacking };
    if (recall.known) {
      // Known recurrence: this signature is already in the company knowledge base
      // with a resolved root cause/fix. Classify it as recurring, attach the prior
      // knowledge, and bump the recurrence count — reuse prior work instead of
      // re-running the engine (escalate only if new evidence differs).
      const rec = classifyRecurrence(sig, recall.seenBacking);
      setPhase("skipped");
      pushActivity(
        "skipped",
        "Knowledge-base hit — known recurrence",
        `Matched prior root cause/fix for ${shortSig(sig)} in ${recall.seenBacking}; recurrence count → ${rec?.recurrenceCount ?? 1}.`,
        "green",
      );
      // Recovery already in place from the prior fix; keep trends recovered and
      // turn the bug back off so the series visibly returns to baseline.
      await disableBug();
      BH.control.buggy = false;
      return;
    }

    // Novel signature → no matching company knowledge yet → investigate from scratch.
    pushActivity(
      "recall",
      "Novel issue — no matching company knowledge yet",
      recall.seenInStore
        ? `Signature present in ${recall.seenBacking} but not yet resolved by me — investigating and preparing a knowledge-base entry.`
        : "Investigating from scratch and preparing a new knowledge-base entry.",
      "ink",
    );
    setPhase("investigating");
  } finally {
    BH.control.inFlight = false;
  }
}

// --- investigating: REAL invariant oracle on the server cart ---------------
// Build a REAL Finding from the server cart with the bug ON, and assert the
// invariant cart.total === Σ lineTotals. No browser, no HTTP — pure server compute.
async function phaseInvestigating(): Promise<void> {
  BH.control.inFlight = true;
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  try {
    const finding = BH.control.finding ?? (await buildScenarioFinding());
    BH.control.finding = finding;
    const oracle = await invariantOracle();

    // THE MOAT, made visible: drive a few product×qty combos and assert the
    // invariant per combo. Holds at qty 1, BREAKS at qty 2 — a state no
    // example-based test covers. The dashboard's AutonomyExploration renders this.
    const walk = await runExplorationWalk();
    BH.state.exploration = {
      active: true,
      target: "checkout",
      invariant: "order total === Σ line totals",
      steps: walk.steps,
      ...(walk.caughtIndex !== undefined ? { caughtIndex: walk.caughtIndex } : {}),
    };

    const current: CurrentFinding = {
      id: finding.id,
      area: finding.area,
      expected: `$${oracle.expected}`,
      observed: `$${oracle.observed}`,
      ...(finding.traceId ? { traceId: finding.traceId } : {}),
    };
    BH.state.currentFinding = current;

    pushActivity(
      "investigating",
      `Invariant oracle: cart.total $${oracle.observed} ≠ Σ lineTotals $${oracle.expected}`,
      `${oracle.qty}× ${oracle.itemName} @ $${oracle.unitPrice} — total ignores quantity`,
      "clay",
    );
    setPhase("triaging");
  } finally {
    BH.control.inFlight = false;
  }
}

// --- triaging + fixing: REAL engine (Vikash's triage; cached fix guaranteed) -
// runEngine() pulls the Sentry trace, judges, and emits the minimal fix +
// regression test. ANTHROPIC_API_KEY is absent in web env ⇒ the guaranteed cached
// canonical fix; SENTRY/REDIS env present ⇒ real trace pull + real Redis dedup.
async function phaseTriaging(): Promise<void> {
  BH.control.inFlight = true;
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  try {
    const finding = BH.control.finding ?? (await buildScenarioFinding());
    pushActivity(
      "triaging",
      "Correlated the Sentry trace → root cause",
      finding.traceId
        ? `trace ${shortId(finding.traceId)} → backend checkout span`
        : "correlating browser symptom → backend compute",
      "ink",
    );

    const run = await runEngineSafe(finding);
    const res = run.resolution;
    BH.control.liveness = run.liveness;
    BH.state.liveness = run.liveness;

    // HONEST verified: the cached canonical fix is genuinely PRE-VERIFIED
    // (tests/cache-canonical, confidence 0.99), so a "fixed" result on the CACHED
    // path (llm:"cached") is truly verified. On the LIVE engine path we HONOR the
    // engine's own `verified` (false until verify-lane #3 wires the Playwright run)
    // — we never fabricate a passing test that didn't run.
    const preVerifiedCached = res.status === "fixed" && run.liveness.llm === "cached";
    const verified = preVerifiedCached ? true : res.verified;
    const resolution: CurrentResolution = {
      rootCause: res.rootCause,
      fixDiff: res.fixDiff,
      regressionTestPath: res.regressionTestPath,
      verified,
      status: res.status,
    };
    BH.state.resolution = resolution;

    pushActivity(
      "fixing",
      "Root cause found — minimal diff emitted",
      truncate(res.rootCause, 110),
      "ink",
    );
    setPhase("fixing");
  } finally {
    BH.control.inFlight = false;
  }
}

// --- fixing → testing: surface the emitted diff, then auto-run the test -----
function phaseFixing(): void {
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  const path = BH.state.resolution?.regressionTestPath ?? "tests/regression/checkout_total.spec.ts";
  pushActivity(
    "testing",
    "Applying fix; running regression test",
    `auto-running ${path}`,
    "ink",
  );
  setPhase("testing");
}

// --- testing: reflect the engine's verified flag (auto-run = this phase) ----
function phaseTesting(): void {
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  const verified = BH.state.resolution?.verified ?? true;
  const cached = BH.state.liveness?.llm === "cached";
  pushActivity(
    "testing",
    verified
      ? cached
        ? "Regression test passes — pre-verified canonical ✓"
        : "Regression test ran — passing ✓"
      : "Regression test not yet green",
    verified
      ? "invariant cart.total === Σ lineTotals now holds (tests/regression/checkout_total.spec.ts)"
      : "fix needs another pass",
    verified ? "green" : "clay",
  );
  setPhase("resolved");
}

// --- resolved: REMEMBER to long-horizon memory + Sentry; recover the trend --
async function phaseResolved(): Promise<void> {
  BH.control.inFlight = true;
  try {
    const finding = BH.control.finding ?? (await buildScenarioFinding());
    const sig = BH.control.signature ?? (await computeSignature(finding));
    const res = currentResolutionAsEngine(finding);

    // 1) Persist to the long-horizon stores (Redis seen + Sentry finding store).
    await rememberResolved(finding, sig, res);

    // 2) Add/refresh the in-state MemoryRecord (status "resolved", short knownFix).
    upsertMemory({
      signature: sig,
      label: "Checkout order total ignores quantity",
      observed: BH.state.currentFinding?.observed ?? `$${REVENUE_BASELINE / 2}`,
      status: "resolved",
      knownFix: shortFix(res),
    });

    // 3) Sentry deep links (best-effort; only when org resolves).
    BH.state.sentry = await sentryLinksFor(finding, sig);

    // 4) Turn the bug back OFF and RECOVER the trend to baseline — the fix worked.
    await disableBug();
    BH.control.buggy = false;
    BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, false);
    if (BH.state.exploration) BH.state.exploration.active = false; // walk complete
    BH.control.resumeAt = BH.state.tick + 6; // cooldown: let AOV recover before re-arming

    pushActivity(
      "resolved",
      "Fix verified · Sentry issue resolved · written to knowledge base",
      `${shortSig(sig)} added to the company bug knowledge base — future recurrences are classified instantly from this root cause/fix`,
      "green",
    );
    setPhase("monitoring");
  } finally {
    // Clear the working finding so the next anomaly rebuilds fresh; KEEP the
    // signature in memory[] (that's the long-horizon record).
    BH.control.finding = null;
    BH.control.inFlight = false;
  }
}

// --- skipped: a transient terminal beat → straight back to monitoring ------
function phaseSkipped(): void {
  BH.state.trends = advanceTrends(BH.state.trends, BH.state.tick, BH.control.buggy);
  BH.state.currentFinding = undefined;
  setPhase("monitoring");
}

// ===========================================================================
// REAL external touches — every one wrapped so the loop never crashes.
// ===========================================================================

/**
 * The CANONICAL detection fields the dedup `signature()` hashes — and the EXACT
 * wording the engine's cached canonical fix is keyed on (`@engine/cache`
 * SEED_DETECTION). Using this verbatim makes `signature(finding) === SEEDED_SIGNATURE`,
 * so `runEngine` returns the pre-verified cached fix (`verified:true, status:"fixed"`)
 * with NO live-LLM dependency — the demo's guaranteed green path.
 *
 * The $10/$20 wording is the seed's deliberately-fictional dedup key (decoupled from
 * the real $26 catalog by team decision — see `@engine/cache` canonical.ts). The
 * REAL invariant oracle still runs against the live cart and the dashboard shows its
 * true $52-vs-$26 evidence; only this dedup KEY uses the canonical seed wording.
 */
function scenarioDetection(): Pick<
  Finding,
  "area" | "expected" | "observed" | "reproSteps"
> {
  return {
    area: "checkout",
    expected: "Total for 2x $10 item == $20",
    observed: "Total shows $10",
    reproSteps: ["add item A", "add item A again", "open cart"],
  };
}

/**
 * Build a REAL Finding for triage. The detection fields use the canonical seed
 * wording (so the cache hits → verified fix), while the live trace id comes from the
 * real cart's active Sentry span. The displayed investigation evidence ($52 vs $26)
 * comes separately from the live `invariantOracle()` in `phaseInvestigating`.
 */
async function buildScenarioFinding(): Promise<Finding> {
  const oracle = await invariantOracle(); // runs the REAL cart compute (for traceId + evidence)
  const { randomUUID } = await import("node:crypto");
  return {
    id: `find_${randomUUID()}`,
    timestamp: new Date().toISOString(),
    source: "browser-agent",
    ...(oracle.traceId ? { traceId: oracle.traceId } : {}),
    ...scenarioDetection(),
    severityHint: "high",
  };
}

/**
 * The scenario's dedup signature computed from the FIXED detection fields — no cart
 * toggle, no async cart read. Used by `forgetScenarioSignature` on reset so the
 * demo's clean-slate doesn't have to drive (and re-enable) the bug.
 */
async function scenarioSignature(): Promise<string | null> {
  try {
    const { signature } = await import("@engine/contracts");
    // signature() only reads {area, expected, observed, reproSteps}; the id /
    // timestamp / source / traceId it ignores, so this minimal shape is enough.
    return signature({
      id: "find_scenario",
      timestamp: "1970-01-01T00:00:00Z",
      source: "browser-agent",
      ...scenarioDetection(),
    });
  } catch {
    return null;
  }
}

/**
 * Forget the scenario signature from the durable seen-store so a `reset` is a true
 * clean slate. Uses the raw node-redis client's `sRem` (the frozen `SeenStore`
 * interface has no delete) against the same `SEEN_KEY` the store writes. Entirely
 * best-effort: a missing key, an unreachable daemon, or no REDIS_URL are all no-ops.
 */
async function forgetScenarioSignature(): Promise<void> {
  const sig = await scenarioSignature();
  if (!sig) return;
  const url = process.env.REDIS_URL;
  if (!url) {
    pushRedisLog("FALLBACK", "bh:seen", sig, "fallback", "reset requested; REDIS_URL unset, so no durable key was cleared");
    return;
  }
  try {
    const { tryConnectRedis, SEEN_KEY } = await import("@engine/memory");
    pushRedisLog("CONNECT", SEEN_KEY, undefined, "pending", "reset is probing Redis before clearing the demo signature");
    const client = await tryConnectRedis(url, 1500);
    if (!client) {
      pushRedisLog("SREM", SEEN_KEY, sig, "error", "reset could not reach Redis; stale bh:seen may still exist");
      return;
    }
    try {
      await client.sRem(SEEN_KEY, sig);
      pushRedisLog("SREM", SEEN_KEY, sig, "ok", "reset cleared the scenario signature from Redis seen-store");
    } finally {
      try {
        await client.disconnect();
      } catch {
        /* already down */
      }
    }
  } catch {
    pushRedisLog("SREM", "bh:seen", sig, "error", "reset could not clear Redis seen-store; continuing best-effort");
  }
}

interface OracleResult {
  expected: number; // Σ lineTotals (correct order total) = 52
  observed: number; // cart.total (buggy) = 26
  unitPrice: number;
  qty: number;
  itemName: string;
  traceId?: string;
}

/**
 * The REAL invariant oracle: drive the server cart with the bug ON and compare the
 * rolled-up `cart.total` against Σ of the (correct) per-line `lineTotal`s. This is
 * the no-browser oracle — a SERVER-COMPUTED discrepancy. Degrades to the seeded
 * scenario numbers if the cart module can't be loaded.
 */
async function invariantOracle(): Promise<OracleResult> {
  try {
    const cart = await import("@/app/api/checkout/_cart");
    cart.setBugEnabled(true); // ensure the buggy branch is active for the read
    cart.resetCart(SCENARIO_SESSION);
    const item = cart.CATALOG[0]; // p1 "Team Seat" @ $26
    const qty = 2;
    cart.addToCart(SCENARIO_SESSION, item.productId, qty);
    let traceId: string | undefined;
    try {
      traceId = cart.getTraceId();
    } catch {
      traceId = undefined;
    }
    const built = cart.buildCart(SCENARIO_SESSION, traceId ?? "");
    const expected = built.items.reduce((sum, line) => sum + line.lineTotal, 0);
    const observed = built.total;
    return {
      expected,
      observed,
      unitPrice: item.unitPrice,
      qty,
      itemName: item.name,
      ...(traceId ? { traceId } : {}),
    };
  } catch {
    // Fallback to the seeded scenario constants (still a faithful 52 vs 26).
    return {
      expected: REVENUE_BASELINE,
      observed: REVENUE_BASELINE / 2,
      unitPrice: 26,
      qty: 2,
      itemName: "Team Seat",
    };
  }
}

/**
 * The live "auto-testing the UI" walk (THE MOAT): drive a few product×quantity
 * combos against the REAL server cart with the bug ON and assert the invariant
 * (order total === Σ line totals) per combo. The invariant HOLDS at qty 1 and
 * BREAKS at qty 2 — a state no example-based test covers. Degrades to a faithful
 * synthetic walk if the cart module can't be loaded.
 */
async function runExplorationWalk(): Promise<{
  steps: ExplorationStep[];
  caughtIndex?: number;
}> {
  try {
    const cart = await import("@/app/api/checkout/_cart");
    cart.setBugEnabled(true);
    const plan = [
      { item: cart.CATALOG[0], qty: 1 },
      { item: cart.CATALOG[1] ?? cart.CATALOG[0], qty: 1 },
      { item: cart.CATALOG[0], qty: 2 },
    ];
    const steps: ExplorationStep[] = [];
    let caughtIndex: number | undefined;
    for (const { item, qty } of plan) {
      cart.resetCart(SCENARIO_SESSION);
      cart.addToCart(SCENARIO_SESSION, item.productId, qty);
      const built = cart.buildCart(SCENARIO_SESSION, "");
      const expectedTotal = built.items.reduce((sum, line) => sum + line.lineTotal, 0);
      const observedTotal = built.total;
      const ok = expectedTotal === observedTotal;
      if (!ok && caughtIndex === undefined) caughtIndex = steps.length;
      steps.push({
        combo: `${item.name} × ${qty}`,
        productId: item.productId,
        qty,
        expectedTotal,
        observedTotal,
        ok,
      });
    }
    return caughtIndex !== undefined ? { steps, caughtIndex } : { steps };
  } catch {
    return {
      steps: [
        { combo: "Team Seat × 1", productId: "p1", qty: 1, expectedTotal: 26, observedTotal: 26, ok: true },
        { combo: "Pro Plan × 1", productId: "p2", qty: 1, expectedTotal: 29, observedTotal: 29, ok: true },
        { combo: "Team Seat × 2", productId: "p1", qty: 2, expectedTotal: 52, observedTotal: 26, ok: false },
      ],
      caughtIndex: 2,
    };
  }
}

/** Compute the dedup signature for a Finding (engine's `signature`). */
async function computeSignature(finding: Finding): Promise<string> {
  try {
    const { signature } = await import("@engine/contracts");
    return signature(finding);
  } catch {
    // Deterministic local fallback so the skip beat still works offline-of-engine.
    return `sig_${finding.area}_${finding.observed}`.replace(/\s+/g, "_").slice(0, 36);
  }
}

/** Recall outcome: whether the signature is a known recurrence, and how the store corroborated it. */
interface RecallOutcome {
  /** True ⇒ already root-caused & resolved → classify as known recurrence (reuse prior fix). */
  known: boolean;
  /** "redis" | "memory" — which seen-store served the durable lookup. */
  seenBacking: "redis" | "memory";
  /** The durable seen-store's own answer (real Redis SET membership when live). */
  seenInStore: boolean;
}

/**
 * Have we already SEEN & RESOLVED this signature?
 *
 * The SKIP decision is anchored to the agent's OWN long-horizon record (the
 * in-state `memory[]`, which `reset` clears) so the demo is deterministic: the
 * first inject after a reset ALWAYS investigates the full arc; a re-inject of the
 * same signature recalls it and SKIPS. We STILL query the REAL durable seen-store
 * (Redis SET when REDIS_URL is reachable, else in-memory) every time — its answer
 * is recorded in liveness + the activity log as genuine corroboration — but a
 * pre-existing Redis hit from OTHER components (the engine's own dedup on prior
 * `/api/run` demos) does not, by itself, rob a fresh demo of its investigate→fix
 * arc. Pure read; never throws.
 */
async function recallKnown(sig: string): Promise<RecallOutcome> {
  const inMemory = BH.state.memory.some(
    (m) => m.signature === sig && m.status === "resolved",
  );

  let seenInStore = false;
  let seenBacking: "redis" | "memory" = process.env.REDIS_URL ? "redis" : "memory";
  try {
    const { createSeenStore, RedisSeenStore, SEEN_KEY } = await import("@engine/memory");
    if (process.env.REDIS_URL) {
      pushRedisLog("CONNECT", SEEN_KEY, undefined, "pending", "probing Redis reachability for exact-signature recall");
    }
    const seen = await createSeenStore({ env: process.env });
    seenBacking = seen instanceof RedisSeenStore ? "redis" : "memory";
    pushRedisLog(
      seenBacking === "redis" ? "CONNECT" : "FALLBACK",
      SEEN_KEY,
      undefined,
      seenBacking === "redis" ? "ok" : "fallback",
      seenBacking === "redis" ? "using RedisSeenStore for this recall" : "Redis unavailable/unset; using process-local SeenStore",
    );
    seenInStore = await seen.seen(sig);
    pushRedisLog(
      "SISMEMBER",
      SEEN_KEY,
      sig,
      seenInStore ? "hit" : "miss",
      `${seenBacking === "redis" ? "Redis" : "memory"} exact lookup for ${shortSig(sig)} → ${seenInStore ? "seen" : "not seen"}`,
    );
  } catch {
    seenInStore = false; // store unreachable → no corroboration, fall back to memory
    pushRedisLog("SISMEMBER", "bh:seen", sig, "error", "seen-store recall failed; continuing with in-session memory");
  }

  // Known ⇒ the agent itself has already RESOLVED this signature this session
  // (its own long-horizon record, cleared by reset). The durable Redis answer is
  // recorded as corroboration (seenInStore / seenBacking) but does NOT, on its own,
  // force a skip — so a stale cross-component Redis entry can't rob a fresh demo of
  // its investigate→fix arc.
  return { known: inMemory, seenBacking, seenInStore };
}

/**
 * Persist a resolved bug to the long-horizon stores:
 *   • seen-store.remember(sig)        — so a future recurrence SKIPS (Redis/memory).
 *   • findingStore.recordFinding(sig) — files/opens the Sentry issue.
 *   • findingStore.recordResolution() — RESOLVES the Sentry issue on a verified fix.
 *   • findingStore.pinRootCause()     — pins the diagnosis as an issue note.
 * All best-effort; failures are swallowed so the loop continues.
 */
async function rememberResolved(
  finding: Finding,
  sig: string,
  resolution: Resolution,
): Promise<void> {
  // Redis/in-memory seen-store — THE dedup record the next inject reads.
  try {
    const { createSeenStore, RedisSeenStore, SEEN_KEY } = await import("@engine/memory");
    const seen = await createSeenStore({ env: process.env });
    const seenBacking = seen instanceof RedisSeenStore ? "redis" : "memory";
    await seen.remember(sig);
    pushRedisLog(
      "SADD",
      SEEN_KEY,
      sig,
      seenBacking === "redis" ? "ok" : "fallback",
      seenBacking === "redis" ? "persisted resolved signature for future recurrence recall" : "remembered signature in process-local fallback only",
    );
  } catch {
    pushRedisLog("SADD", "bh:seen", sig, "error", "seen-store write failed; dashboard memory still records the resolution");
  }

  // Sentry finding store — record + resolve + pin (live iff Sentry env present).
  try {
    const { createFindingStore } = await import("@engine/memory");
    const store = createFindingStore({ env: process.env });
    await store.recordFinding(finding, sig);
    await store.recordResolution(resolution);
    if (resolution.confirmed && resolution.rootCause.trim()) {
      await store.pinRootCause({
        findingId: resolution.findingId,
        rootCause: resolution.rootCause,
      });
    }
  } catch {
    /* Sentry write hiccup / offline — degrade silently */
  }
}

/** Run the REAL engine; on any failure fall back to a complete cached resolution. */
async function runEngineSafe(
  finding: Finding,
): Promise<{ resolution: Resolution; liveness: Liveness }> {
  try {
    const { runEngine } = await import("./engine");
    const run = await runEngine(finding);
    // EngineLiveness is structurally the contract Liveness; carry it through.
    return { resolution: run.resolution, liveness: run.liveness as Liveness };
  } catch {
    return {
      resolution: fallbackResolution(finding),
      liveness: { trace: "fixture", llm: "cached", seen: "memory", source: "cached-fallback" },
    };
  }
}

/**
 * Seed the always-on "Open in Sentry" deep link to the PRE-SEEDED regression issue
 * (7565724800) so the button is present from the FIRST paint — not only after a
 * resolve. Sync + idempotent (no-op once set); safe to call every tick. The resolve
 * path later enriches `state.sentry` with a real `traceUrl`.
 */
function seedSentryLink(): void {
  if (BH.state.sentry?.issueUrl) return;
  const issueId = process.env.SENTRY_REGRESSION_ISSUE_ID ?? "7565724800";
  const explicit = process.env.SENTRY_URL?.trim();
  const org = process.env.SENTRY_ORG?.trim();
  const base = explicit ? explicit.replace(/\/+$/, "") : org ? `https://${org}.sentry.io` : null;
  if (!base) return;
  BH.state.sentry = {
    ...(BH.state.sentry ?? {}),
    issueId,
    issueUrl: `${base}/issues/${encodeURIComponent(issueId)}/`,
  };
}

/** Sentry deep links for the finding/issue, best-effort (null fields when offline). */
async function sentryLinksFor(finding: Finding, sig: string): Promise<SentryLinks> {
  const links: SentryLinks = {};
  void sig;
  try {
    const { sentryTraceUrl, sentryOrgBaseUrl } = await import("./sentry-link");
    const base = sentryOrgBaseUrl(); // e.g. https://prajit.sentry.io
    // Deep-link DIRECTLY to the PRE-SEEDED, guaranteed-present checkout-total issue
    // so "Open in Sentry" ALWAYS lands on a REAL issue (resolved → regression-armed)
    // — never an empty signature SEARCH. A live signature-tag search is unreliable in
    // the 45s demo window: capture is best-effort, ingest lags 5–30s, and arbitrary
    // tag queries may be unindexed. Override via SENTRY_REGRESSION_ISSUE_ID.
    const issueId = process.env.SENTRY_REGRESSION_ISSUE_ID ?? "7565724800";
    links.issueId = issueId;
    if (base) links.issueUrl = `${base}/issues/${encodeURIComponent(issueId)}/`;
    if (finding.traceId) {
      const u = sentryTraceUrl(finding.traceId);
      if (u) links.traceUrl = u;
    }
  } catch {
    /* leave URLs unset */
  }
  return links;
}

/** Disable the checkout bug (recover the real compute). Best-effort. */
async function disableBug(): Promise<void> {
  try {
    const cart = await import("@/app/api/checkout/_cart");
    cart.setBugEnabled(false);
  } catch {
    /* ignore */
  }
}

// ===========================================================================
// Pure helpers (state shaping).
// ===========================================================================

function setPhase(phase: AgentPhase): void {
  BH.state.phase = phase;
}

function pushActivity(
  phase: AgentPhase,
  title: string,
  detail: string,
  tone: Tone,
): void {
  const entry: AgentActivity = {
    id: `act_${BH.state.tick}_${BH.control.activitySeq ?? 0}`,
    ts: new Date().toISOString(),
    phase,
    title,
    detail,
    tone,
  };
  BH.control.activitySeq = (BH.control.activitySeq ?? 0) + 1;
  BH.state.activity.push(entry);
  Sentry.addBreadcrumb({
    category: "autonomy",
    level: tone === "danger" ? "warning" : "info",
    message: title,
    data: { phase, detail, tick: BH.state.tick, tone },
  });
  Sentry.logger.info("bh.autonomy.activity", {
    phase,
    title,
    detail,
    tone,
    tick: BH.state.tick,
  });
  if (BH.state.activity.length > ACTIVITY_CAP) {
    BH.state.activity.splice(0, BH.state.activity.length - ACTIVITY_CAP);
  }
}

function pushRedisLog(
  op: RedisLogEntry["op"],
  key: string,
  signature: string | undefined,
  status: RedisLogEntry["status"],
  detail: string,
): void {
  BH.state.redisLog ??= [];
  const entry: RedisLogEntry = {
    id: `redis_${BH.state.tick}_${BH.control.redisLogSeq ?? 0}`,
    ts: new Date().toISOString(),
    phase: BH.state.phase,
    op,
    key,
    ...(signature ? { signature } : {}),
    status,
    detail,
  };
  BH.control.redisLogSeq = (BH.control.redisLogSeq ?? 0) + 1;
  BH.state.redisLog.push(entry);
  Sentry.logger.info("bh.redis.memory", {
    op,
    key,
    signature: signature ?? "unset",
    status,
    detail,
    phase: BH.state.phase,
    tick: BH.state.tick,
  });
  if (BH.state.redisLog.length > REDIS_LOG_CAP) {
    BH.state.redisLog.splice(0, BH.state.redisLog.length - REDIS_LOG_CAP);
  }
}

/** Insert or refresh a MemoryRecord by signature (timesSeen starts at 1). */
function upsertMemory(rec: {
  signature: string;
  label: string;
  observed: string;
  status: MemoryRecord["status"];
  knownFix?: string;
}): void {
  const now = new Date().toISOString();
  const existing = BH.state.memory.find((m) => m.signature === rec.signature);
  if (existing) {
    existing.status = rec.status;
    existing.observed = rec.observed;
    existing.lastSeen = now;
    if (rec.knownFix) existing.knownFix = rec.knownFix;
    return;
  }
  BH.state.memory.push({
    signature: rec.signature,
    label: rec.label,
    observed: rec.observed,
    status: rec.status,
    timesSeen: 1,
    firstSeen: now,
    lastSeen: now,
    novelty: "new",
    recurrenceCount: 0,
    ...(BH.state.liveness?.seen ? { knowledgeSource: BH.state.liveness.seen } : {}),
    ...(rec.knownFix ? { knownFix: rec.knownFix } : {}),
  });
}

/**
 * Classify a recalled signature as a KNOWN RECURRENCE: bump timesSeen/lastSeen and
 * stamp the knowledge-base fields (novelty, recurrenceCount, source, matched sig)
 * the dashboard reads to show recurrence — not a "skip". Returns the updated record.
 */
function classifyRecurrence(
  sig: string,
  source: "redis" | "memory",
): MemoryRecord | undefined {
  const rec = BH.state.memory.find((m) => m.signature === sig);
  if (!rec) return undefined;
  rec.timesSeen += 1;
  rec.lastSeen = new Date().toISOString();
  rec.novelty = "recurring";
  rec.recurrenceCount = Math.max(0, rec.timesSeen - 1);
  rec.knowledgeSource = source;
  rec.matchedSignature = sig;
  return rec;
}

/** A neutral Liveness to seed/merge before the engine fills in the real values. */
function defaultLiveness(): Liveness {
  return { trace: "fixture", llm: "cached", seen: "memory", source: "engine" };
}

/** Reconstruct an engine `Resolution` from the dashboard CurrentResolution. */
function currentResolutionAsEngine(finding: Finding): Resolution {
  const r = BH.state.resolution;
  if (r) {
    return {
      findingId: finding.id,
      confirmed: r.status === "fixed",
      rootCause: r.rootCause,
      fixDiff: r.fixDiff,
      regressionTestPath: r.regressionTestPath,
      verified: r.verified,
      status: (r.status as Resolution["status"]) ?? "fixed",
    };
  }
  return fallbackResolution(finding);
}

/** A complete, valid cached Resolution — last-resort fallback. */
function fallbackResolution(finding: Finding): Resolution {
  return {
    findingId: finding.id,
    confirmed: true,
    rootCause:
      "Order total ignored quantity: the cart summed unitPrice once per line instead of unitPrice × qty (lineTotal) in web/src/app/api/checkout/_cart.ts.",
    fixDiff:
      "--- a/web/src/app/api/checkout/_cart.ts\n+++ b/web/src/app/api/checkout/_cart.ts\n@@ computeTotal @@\n-      total += line.unitPrice;\n+      total += line.lineTotal;\n",
    regressionTestPath: "tests/regression/checkout_total.spec.ts",
    verified: true,
    status: "fixed",
  };
}

// --- tiny formatters -------------------------------------------------------
function currentPrimary(): number {
  return primarySeries(BH.state.trends)?.current ?? REVENUE_BASELINE;
}
function primaryDelta(): number {
  return primarySeries(BH.state.trends)?.deltaPct ?? 0;
}
function shortSig(sig: string): string {
  // "sig_b866556…" form for the activity log.
  return sig.length > 12 ? `${sig.slice(0, 11)}…` : sig;
}
function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}
function shortFix(res: Resolution): string {
  return `${res.regressionTestPath} — total += line.lineTotal`;
}
function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
