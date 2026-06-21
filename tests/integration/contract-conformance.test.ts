/**
 * Integration — CONTRACT CONFORMANCE.
 *
 * Every shipped sample/fixture the demo relies on must validate against the
 * FROZEN contracts (`isFinding` / `isResolution`) and the canonical fallback the
 * engine emits must itself be a valid `Resolution`. This is the contract-drift
 * tripwire: if someone edits a frozen shape (or a fixture stops matching it),
 * the seam between detection → triage → dashboard silently breaks. CI catches it
 * here instead of in the demo.
 *
 * Deterministic + offline: reads only repo-root files (fixtures/, reference-app/,
 * src/cache). No network, no env, no daemon. Intentionally does NOT read web/
 * (the dashboard's fixture copy is a separate lane's surface).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  type Finding,
  type Resolution,
  isFinding,
  isResolution,
} from "../../src/contracts/index";
import { cachedEntryFor, cachedRegressionTestFor } from "../../src/cache/index";
import { looksLikeUnifiedDiff } from "../../src/triage/index";
import { type TraceData } from "../../src/sentry/index";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");

function loadJson(rel: string): unknown {
  return JSON.parse(readFileSync(join(repoRoot, rel), "utf8"));
}

/** The seeded checkout-total Finding (detection-time fields match the cache key). */
const seeded: Finding = {
  id: "find_seed_conformance",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

describe("shipped fixtures validate against the frozen contracts", () => {
  it("fixtures/sample-finding.json is a valid Finding", () => {
    expect(isFinding(loadJson("fixtures/sample-finding.json"))).toBe(true);
  });

  it("fixtures/sample-resolution.json is a valid Resolution", () => {
    expect(isResolution(loadJson("fixtures/sample-resolution.json"))).toBe(true);
  });

  it("the sample Finding and Resolution refer to the same finding id", () => {
    const f = loadJson("fixtures/sample-finding.json") as Finding;
    const r = loadJson("fixtures/sample-resolution.json") as Resolution;
    expect(r.findingId).toBe(f.id);
  });

  it("EVERY *.json directly under fixtures/ that has a Finding/Resolution shape validates", () => {
    // Future-proofing: if anyone drops another sample in fixtures/, it must still
    // satisfy a contract. Trace fixtures live in fixtures/traces/ (own block below),
    // so only the top-level files are inspected here. We never silently pass an
    // unrecognized JSON: it must look like exactly one of the two contracts.
    const dir = join(repoRoot, "fixtures");
    const jsonFiles = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(jsonFiles.length).toBeGreaterThan(0);

    for (const file of jsonFiles) {
      const value = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown;
      const ok = isFinding(value) || isResolution(value);
      expect(ok, `${file} must validate as a Finding or a Resolution`).toBe(true);
    }
  });

  it("any findings/*.json (if the dir is present) are valid Findings", () => {
    // The detection lane may ship seeded findings under findings/. Not present in
    // this checkout — assert each is a Finding when/if the dir appears, so adding
    // one can't smuggle in a contract violation. Empty/absent dir is a no-op pass.
    const dir = join(repoRoot, "findings");
    if (!existsSync(dir)) return;
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".json")) continue;
      const value = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown;
      expect(isFinding(value), `findings/${file} must be a valid Finding`).toBe(true);
    }
  });
});

describe("the trace fixture is a well-formed TraceData (detection→triage correlation)", () => {
  it("every fixtures/traces/*.json has the TraceData shape triage pulls", () => {
    const dir = join(repoRoot, "fixtures", "traces");
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const t = JSON.parse(readFileSync(join(dir, file), "utf8")) as TraceData;
      expect(typeof t.traceId, `${file}.traceId`).toBe("string");
      expect(Array.isArray(t.spans), `${file}.spans`).toBe(true);
      expect(Array.isArray(t.errors), `${file}.errors`).toBe(true);
      // The fixture file name is the trace id (FakeTraceClient keys on traceId).
      expect(file).toBe(`${t.traceId}.json`);
    }
  });
});

describe("the cached canonical fix is itself a valid Resolution (the demo's fallback)", () => {
  it("cachedEntryFor(seed) materializes into a Resolution that passes isResolution", () => {
    const entry = cachedEntryFor(seeded);
    expect(entry).not.toBeNull();

    // This is exactly the Resolution the engine builds from a cached hit
    // (engine.ts: confirmed/fixed, inline fixDiff, regressionTestPath).
    const fromCache: Resolution = {
      findingId: seeded.id,
      confirmed: true,
      rootCause: entry!.rootCause,
      fixDiff: entry!.fixDiff,
      regressionTestPath: entry!.regressionTestPath,
      verified: false,
      status: "fixed",
    };
    expect(isResolution(fromCache)).toBe(true);
    expect(looksLikeUnifiedDiff(fromCache.fixDiff)).toBe(true);
  });

  it("the cached entry equals the shipped sample-resolution.json fixDiff + path (no drift)", () => {
    // The fixture is what the dashboard renders; the cache is what the engine
    // emits. They must stay byte-identical or the displayed diff diverges from
    // the applied one. (Root fixture only — web/ copy is a separate lane.)
    const fixture = loadJson("fixtures/sample-resolution.json") as Resolution;
    const entry = cachedEntryFor(seeded)!;
    expect(entry.fixDiff).toBe(fixture.fixDiff);
    expect(entry.regressionTestPath).toBe(fixture.regressionTestPath);
  });

  it("the cached regression test is a Playwright spec asserting the invariant (not the bug)", () => {
    const rt = cachedRegressionTestFor(seeded);
    expect(rt).not.toBeNull();
    expect(rt!.path).toMatch(/\.spec\.ts$/);
    expect(rt!.content).toContain("@playwright/test");
    expect(rt!.content).toContain("toBe(20)"); // the invariant
    expect(rt!.content).not.toContain("toBe(10)"); // never the buggy value
  });
});
