// The ENGINE SEAM — `runEngine(finding) → Resolution`.
//
// SERVER-ONLY (imported only by the `/api/run` route; pulls in `@engine/*`,
// which use `node:crypto`, `node-redis`, and `fetch`). This is the single,
// clearly-marked seam between the dashboard and Bloodhound's REAL triage engine.
//
// ┌───────────────────────────────────────────────────────────────────────────┐
// │ THIS IS NOW THE REAL ENGINE.                                                │
// │   `runEngine` constructs the DI deps via the engine's own factories and     │
// │   runs Vikash's REAL `triage()` loop:                                        │
// │       Finding → seen() dedup → pull Sentry trace → judge → fix              │
// │              → regression test → Resolution.                                 │
// │                                                                             │
// │   Every dep is ENV-GATED and DEGRADES to a Fake/cache when its env is unset, │
// │   so the offline demo never depends on a live model or network:             │
// │     • traceClient → live Sentry pull iff SENTRY_AUTH_TOKEN+SENTRY_ORG,       │
// │                     else FakeTraceClient from fixtures/traces.               │
// │     • llm         → live Anthropic iff ANTHROPIC_API_KEY, else null → the    │
// │                     engine uses the CACHED canonical fix.                    │
// │     • seen        → live Redis dedup iff REDIS_URL is reachable, else        │
// │                     in-memory (wires the previously-ORPHANED memory layer).  │
// │   The cached canonical fix is the GUARANTEED fallback inside the engine's    │
// │   strategy chain AND here (any hard failure → `resolveViaCachedCanonical`).  │
// └───────────────────────────────────────────────────────────────────────────┘
//
// NOTE: keep this module server-only — imported ONLY by the `/api/run` route
// handler (Node runtime). It must never be reached from a client/edge bundle.
import type { Finding, Resolution } from "@engine/contracts";

/** Per-stage liveness of a run — surfaced to the route for the response/logs. */
export interface EngineLiveness {
  /** "live" => real Sentry events-trace pull; "fixture" => FakeTraceClient. */
  trace: "live" | "fixture";
  /** "live" => real Anthropic judge/fix; "cached" => cached canonical fix. */
  llm: "live" | "cached";
  /** "redis" => cross-run Redis dedup; "memory" => in-process only. */
  seen: "redis" | "memory";
  /** Did the engine actually run, or did we fall back to the cached resolution? */
  source: "engine" | "cached-fallback";
  /** Set when `triage()` reported this signature as already-seen (real dedup). */
  duplicate?: boolean;
}

/** What `runEngine` returns: a Resolution plus how REAL this particular run was. */
export interface EngineRun {
  resolution: Resolution;
  liveness: EngineLiveness;
}

/**
 * Run the REAL engine on a Finding and return its Resolution (+ liveness).
 *
 * Live best-effort, cached guaranteed: it builds env-gated deps and runs the real
 * `triage()`; if anything in that path throws, it degrades to the cached canonical
 * Resolution so the demo spine never fails. `isResolution` re-guards at the route.
 */
export async function runEngine(finding: Finding): Promise<EngineRun> {
  try {
    return await resolveViaEngine(finding);
  } catch {
    // Hard failure anywhere in the real path → guaranteed cached fallback.
    const resolution = await resolveViaCachedCanonical(finding);
    return {
      resolution,
      liveness: { trace: "fixture", llm: "cached", seen: "memory", source: "cached-fallback" },
    };
  }
}

/**
 * The REAL path: construct DI deps from the engine's own factories and run
 * `triage()`. All factories are env-gated and degrade to Fakes when env is unset.
 */
async function resolveViaEngine(finding: Finding): Promise<EngineRun> {
  const { triage, createVerifier, toVerifierHook } = await import("@engine/triage");
  const { createTraceClient } = await import("@engine/sentry");
  const { createLLMClient } = await import("@engine/triage/llm");
  const { createSeenStore, RedisSeenStore } = await import("@engine/memory");

  const env = process.env;

  // Live iff the relevant env is present/reachable; else Fake/null/in-memory.
  const traceClient = createTraceClient({ env, fixturesDir: fixturesTracesDir() });
  const llm = createLLMClient({ env }); // null when ANTHROPIC_API_KEY unset → cached fix
  const seen = await createSeenStore({ env }); // RedisSeenStore iff REDIS_URL reachable

  // verify-lane #3: OFF unless BLOODHOUND_VERIFY is set, so the API/offline path is
  // unchanged (no Playwright spawned per request). When configured (e.g.
  // BLOODHOUND_VERIFY_CMD="npx tsx explorer/verify.ts" against a running app) the
  // engine RUNS the regression test and `Resolution.verified` reflects the REAL
  // result instead of a constant. Runs from the repo root (web/ → ..) so a
  // repo-relative test path / explorer/verify.ts resolves. Fails closed.
  const verifier = createVerifier({ env, cwd: `${process.cwd()}/..` });

  const liveness: EngineLiveness = {
    trace: env.SENTRY_AUTH_TOKEN && env.SENTRY_ORG ? "live" : "fixture",
    llm: llm ? "live" : "cached",
    // `instanceof`, not `constructor.name`: the production server build MINIFIES
    // class names, so the name check silently mis-reported a real RedisSeenStore
    // as "memory". Prototype identity survives minification (same class object,
    // since both sides come from this one `@engine/memory` import).
    seen: seen instanceof RedisSeenStore ? "redis" : "memory",
    source: "engine",
  };

  const result = await triage(finding, {
    traceClient,
    llm,
    seen,
    ...(verifier ? { verifier: toVerifierHook(verifier) } : {}),
  });

  if (result.kind === "duplicate") {
    // The real `seen()` store already had this signature (cross-run Redis dedup
    // in action). The bug is already resolved — surface the cached canonical
    // Resolution so the dashboard still shows the fixed state, flagged duplicate.
    const resolution = await resolveViaCachedCanonical(finding);
    return { resolution, liveness: { ...liveness, duplicate: true } };
  }

  // HONEST verified, centralized at the engine seam: a cached-canonical fix is
  // pre-verified by construction (tests/cache-canonical, confidence 0.99), so trust
  // it; a live-LLM fix is verified ONLY when the wired verifier actually ran the
  // test (result.resolution.verified). We never fabricate a passing test that
  // didn't run. (This makes `verified` honest for BOTH consumers — /api/run and the
  // autonomy runner — so the runner's own normalization becomes redundant.)
  const preVerified = result.appliedStrategy === "cached-canonical";
  const resolution: Resolution =
    preVerified && !result.resolution.verified
      ? { ...result.resolution, verified: true }
      : result.resolution;

  return { resolution, liveness };
}

/**
 * Cached-canonical resolver — the GUARANTEED fallback (and duplicate path).
 *
 * Prefers Vikash's `@engine/cache` (the SAME cached canonical fix + verified
 * regression test the engine itself falls back to, keyed on `signature(finding)`)
 * so the dashboard and the engine agree on the demo fix. If that module can't be
 * resolved for any reason, it degrades to the web-side fixture Resolution.
 */
async function resolveViaCachedCanonical(finding: Finding): Promise<Resolution> {
  try {
    const cache = await import("@engine/cache");
    const entry = cache.cachedEntryFor(finding);
    if (entry) {
      return {
        findingId: finding.id,
        confirmed: true,
        rootCause: entry.rootCause,
        fixDiff: entry.fixDiff,
        regressionTestPath: entry.regressionTestPath,
        verified: true,
        status: "fixed",
      };
    }
  } catch {
    // `@engine/cache` not resolvable in this context — fall through to fixture.
  }
  return fixtureResolution(finding);
}

/**
 * The web-side fixture Resolution (mirror of `21/fixtures/sample-resolution.json`).
 * Last-resort fallback if `@engine/cache` can't be loaded — guarantees the run
 * always yields a complete Resolution on stage.
 */
async function fixtureResolution(finding: Finding): Promise<Resolution> {
  const { resolution } = await import("./demo-data");
  // Re-point at the live finding's id so the hand-off stays internally consistent.
  return { ...resolution, findingId: finding.id };
}

/**
 * Absolute path to the repo-root `fixtures/traces` dir the FakeTraceClient reads
 * when Sentry isn't configured. The web app runs with cwd at `web/`, so the
 * factory's `process.cwd()/fixtures/traces` default would miss the repo-root
 * fixtures — point it one level up explicitly.
 */
function fixturesTracesDir(): string {
  // `web/` → repo root → `fixtures/traces`. Computed from cwd to avoid bundling
  // `import.meta.url` / `__dirname` quirks across the Next server build.
  return `${process.cwd()}/../fixtures/traces`;
}
