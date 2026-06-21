/**
 * Integration — ENGINE OFFLINE SMOKE (the must-not-fail fallback).
 *
 * The demo's guaranteed path: with NO live model, NO Sentry, NO Redis, the engine
 * must still confirm the seeded bug and emit a VALID, DETERMINISTIC `Resolution`
 * via the cached canonical fix. This guards "live best-effort, cached guaranteed"
 * — if this ever returns needs-human / a malformed Resolution / a non-deterministic
 * result, the demo's spine is broken.
 *
 * Hermetic: env is stripped to a clean slate so the real factories
 * (`createTraceClient` / `createLLMClient`) take their OFFLINE branch — this
 * exercises the SAME wiring the CLI builds in production, not hand-fed fakes.
 * No network, no daemon, no keys.
 */
import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  type Finding,
  type Resolution,
  isResolution,
  InMemorySeenStore,
} from "../../src/contracts/index";
import { createTraceClient } from "../../src/sentry/index";
import { createLLMClient } from "../../src/triage/index";
import { triage, type TriageDeps } from "../../src/triage/engine";
import { runTriageCli } from "../../src/cli";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const tracesDir = join(repoRoot, "fixtures", "traces");

/**
 * A deliberately bare env: every integration the engine can reach for is absent,
 * so live clients are never constructed. (We build a fresh object rather than
 * mutating process.env, so the test is order-independent and leaves no residue.)
 */
const OFFLINE_ENV = {} as NodeJS.ProcessEnv;

/** The seeded checkout-total Finding (matches fixtures/sample-finding.json). */
const seedFinding: Finding = {
  id: "find_2f1c9a7e-seed-checkout-total",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  traceId: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

/** Build engine deps the way the CLI does — from a stripped env (offline branch). */
function offlineDeps(seen = new InMemorySeenStore()): TriageDeps {
  const llm = createLLMClient({ env: OFFLINE_ENV });
  expect(llm, "offline env must yield NO live LLM (forces the cached fallback)").toBeNull();
  return {
    traceClient: createTraceClient({ env: OFFLINE_ENV, fixturesDir: tracesDir }),
    llm,
    seen,
  };
}

describe("engine offline smoke — the guaranteed fallback", () => {
  it("with env stripped, the seeded finding resolves to a VALID, fixed Resolution", async () => {
    const r = await triage(seedFinding, offlineDeps());

    expect(r.kind).toBe("resolved");
    if (r.kind !== "resolved") return;

    // The cache — not a live model — is what produced this.
    expect(r.appliedStrategy).toBe("cached-canonical");

    const res = r.resolution;
    expect(isResolution(res)).toBe(true); // valid per the FROZEN contract
    expect(res.findingId).toBe(seedFinding.id);
    expect(res.confirmed).toBe(true);
    expect(res.status).toBe("fixed");
    expect(res.fixDiff).toContain("item.price * item.qty"); // the canonical fix
    expect(res.regressionTestPath).toMatch(/\.spec\.ts$/);
    expect(r.regressionTest?.content).toContain("@playwright/test");
  });

  it("is DETERMINISTIC — two independent offline runs produce an identical Resolution", async () => {
    const a = await triage(seedFinding, offlineDeps());
    const b = await triage(seedFinding, offlineDeps());
    if (a.kind !== "resolved" || b.kind !== "resolved") throw new Error("expected resolved");
    // Byte-for-byte identical: no clocks, randomness, or env leak into the output.
    expect(JSON.stringify(a.resolution)).toBe(JSON.stringify(b.resolution));
  });

  it("does NOT depend on the trace being available (Sentry down → still fixed)", async () => {
    // Force an empty trace store (no SENTRY env AND a non-existent fixtures dir):
    // the engine must degrade to the finding + cache, never fail.
    const deps: TriageDeps = {
      traceClient: createTraceClient({ env: OFFLINE_ENV, fixturesDir: join(repoRoot, "does-not-exist") }),
      llm: createLLMClient({ env: OFFLINE_ENV }),
      seen: new InMemorySeenStore(),
    };
    const r = await triage(seedFinding, deps);
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("fixed");
    expect(isResolution(r.resolution)).toBe(true);
  });
});

describe("CLI offline smoke — pure JSON in, valid Resolution JSON out", () => {
  it("runs the seeded fixture with deps built from a stripped env and prints a valid Resolution", async () => {
    // Mirrors `npx tsx src/cli.ts fixtures/sample-finding.json` with no keys set.
    const out = await runTriageCli(["fixtures/sample-finding.json"], {
      deps: offlineDeps(),
      cwd: repoRoot,
    });
    expect(out.code).toBe(0);
    expect(out.stderr).toBe("");

    const res = JSON.parse(out.stdout) as Resolution;
    expect(isResolution(res)).toBe(true);
    expect(res.findingId).toBe("find_2f1c9a7e-seed-checkout-total");
    expect(res.status).toBe("fixed");
    expect(res.confirmed).toBe(true);
  });

  it("a second run with a SHARED seen-store dedups (idempotent re-trigger)", async () => {
    const seen = new InMemorySeenStore();
    const deps = offlineDeps(seen);
    const first = await runTriageCli(["fixtures/sample-finding.json"], { deps, cwd: repoRoot });
    expect(JSON.parse(first.stdout).status).toBe("fixed");

    const second = await runTriageCli(["fixtures/sample-finding.json"], { deps, cwd: repoRoot });
    expect(second.code).toBe(0);
    expect(JSON.parse(second.stdout).kind).toBe("duplicate");
  });
});
