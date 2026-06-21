import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { type Finding, isResolution, InMemorySeenStore } from "../src/contracts/index";
import { FakeTraceClient } from "../src/sentry/index";
import { type LLMRequest, type LLMResponse, FakeLLMClient } from "../src/triage/index";
import { triage, type TriageDeps } from "../src/triage/engine";
import { runTriageCli } from "../src/cli";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const tracesDir = join(repoRoot, "fixtures", "traces");

const SEED_TRACE = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

const seedFinding: Finding = {
  id: "find_seed",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  traceId: SEED_TRACE,
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

// A finding with no cached entry (different signature, no traceId).
const nonSeedFinding: Finding = {
  id: "find_other",
  timestamp: "2026-06-21T15:00:00Z",
  source: "browser-agent",
  area: "search",
  expected: "Searching 'foo' shows matching results",
  observed: "Search returns an empty list",
  reproSteps: ["type foo", "press enter"],
};

const JUDGE_CONFIRM = JSON.stringify({
  confirmed: true,
  confidence: 0.95,
  rootCause: "qty not multiplied into the line total",
  reasoning: "trace shows total_quantity=2 @ unit 10 but subtotal=10",
});
const JUDGE_FP = JSON.stringify({
  confirmed: false,
  confidence: 0.8,
  rootCause: "",
  reasoning: "difference is a rounding artifact, not a logic error",
});
const LIVE_DIFF = `--- a/web/src/app/checkout/total.ts
+++ b/web/src/app/checkout/total.ts
@@ -10,3 +10,3 @@
-  sum += line.price;
+  sum += line.price * line.qty;
`;
const LIVE_SPEC = `import { test, expect } from "@playwright/test";
test("total equals sum of line items", async ({ page }) => {
  await page.goto(process.env.BASE_URL ?? "http://localhost:3000");
  expect(true).toBe(true);
});`;

function routedLLM(h: {
  judge?: () => string | LLMResponse;
  fix?: () => string | LLMResponse;
  regression?: () => string | LLMResponse;
}): FakeLLMClient {
  return new FakeLLMClient((req: LLMRequest) => {
    const sys = req.system ?? "";
    if (sys.includes("triage judge")) return h.judge?.() ?? "{}";
    if (sys.includes("fix generator")) return h.fix?.() ?? "";
    if (sys.includes("regression-test author")) return h.regression?.() ?? "";
    return "";
  });
}

function baseDeps(over: Partial<TriageDeps> = {}): TriageDeps {
  return {
    traceClient: FakeTraceClient.fromFixturesDir(tracesDir),
    llm: null,
    seen: new InMemorySeenStore(),
    ...over,
  };
}

describe("triage engine", () => {
  it("A) live path: confirms, fixes, writes a regression test", async () => {
    const llm = routedLLM({
      judge: () => JUDGE_CONFIRM,
      fix: () => "```diff\n" + LIVE_DIFF + "```",
      regression: () => "```ts\n" + LIVE_SPEC + "```",
    });
    const r = await triage(seedFinding, baseDeps({ llm }));
    expect(r.kind).toBe("resolved");
    if (r.kind !== "resolved") return;
    expect(r.appliedStrategy).toBe("live-llm");
    expect(r.resolution.status).toBe("fixed");
    expect(r.resolution.confirmed).toBe(true);
    expect(r.resolution.fixDiff).toContain("line.price * line.qty");
    expect(r.resolution.regressionTestPath).toMatch(/^tests\/regression\/checkout_[0-9a-f]{8}\.spec\.ts$/);
    expect(r.regressionTest?.content).toContain("@playwright/test");
    expect(isResolution(r.resolution)).toBe(true);
  });

  it("B) live fix deviates → falls back to the cached canonical fix", async () => {
    const llm = routedLLM({ judge: () => JUDGE_CONFIRM, fix: () => "I'd refactor the cart module." });
    const r = await triage(seedFinding, baseDeps({ llm }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.appliedStrategy).toBe("cached-canonical");
    expect(r.resolution.status).toBe("fixed");
    expect(r.resolution.fixDiff).toContain("item.price * item.qty");
    expect(r.resolution.regressionTestPath).toBe("tests/regression/checkout_total.spec.ts");
  });

  it("C) no LLM → cached canonical fix (the guaranteed fallback)", async () => {
    const r = await triage(seedFinding, baseDeps({ llm: null }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.appliedStrategy).toBe("cached-canonical");
    expect(r.resolution.confirmed).toBe(true);
    expect(r.resolution.status).toBe("fixed");
    expect(isResolution(r.resolution)).toBe(true);
  });

  it("D) false positive (no cache) → rejected-false-positive", async () => {
    const llm = routedLLM({ judge: () => JUDGE_FP });
    const r = await triage(nonSeedFinding, baseDeps({ llm }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("rejected-false-positive");
    expect(r.resolution.confirmed).toBe(false);
  });

  it("E) a repeat finding is deduped", async () => {
    const seen = new InMemorySeenStore();
    const llm = routedLLM({
      judge: () => JUDGE_CONFIRM,
      fix: () => "```diff\n" + LIVE_DIFF + "```",
      regression: () => "```ts\n" + LIVE_SPEC + "```",
    });
    const first = await triage(seedFinding, baseDeps({ llm, seen }));
    expect(first.kind).toBe("resolved");
    const second = await triage(seedFinding, baseDeps({ llm, seen }));
    expect(second.kind).toBe("duplicate");
  });

  it("F) confirmed but no fix and no cache → needs-human", async () => {
    const llm = routedLLM({ judge: () => JUDGE_CONFIRM, fix: () => "prose, no diff" });
    const r = await triage(nonSeedFinding, baseDeps({ llm }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("needs-human");
    expect(r.resolution.confirmed).toBe(true);
    expect(r.resolution.fixDiff).toBe("");
  });

  it("H) a low-confidence confirmation with no cache → needs-human", async () => {
    const lowConf = JSON.stringify({ confirmed: true, confidence: 0.2, rootCause: "maybe qty", reasoning: "unsure" });
    const llm = routedLLM({
      judge: () => lowConf,
      fix: () => "```diff\n" + LIVE_DIFF + "```",
      regression: () => "```ts\n" + LIVE_SPEC + "```",
    });
    const r = await triage(nonSeedFinding, baseDeps({ llm }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("needs-human");
    expect(r.resolution.confirmed).toBe(false);
  });

  it("G) a verifier flips verified=true", async () => {
    const llm = routedLLM({
      judge: () => JUDGE_CONFIRM,
      fix: () => "```diff\n" + LIVE_DIFF + "```",
      regression: () => "```ts\n" + LIVE_SPEC + "```",
    });
    const r = await triage(seedFinding, baseDeps({ llm, verifier: async () => true }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.verified).toBe(true);
  });
});

describe("triage CLI (runTriageCli)", () => {
  const cliDeps = (seen = new InMemorySeenStore()): TriageDeps =>
    baseDeps({
      seen,
      llm: routedLLM({
        judge: () => JUDGE_CONFIRM,
        fix: () => "```diff\n" + LIVE_DIFF + "```",
        regression: () => "```ts\n" + LIVE_SPEC + "```",
      }),
    });

  it("reads a Finding file and prints a valid Resolution JSON", async () => {
    const out = await runTriageCli(["fixtures/sample-finding.json"], { deps: cliDeps(), cwd: repoRoot });
    expect(out.code).toBe(0);
    const res = JSON.parse(out.stdout);
    expect(isResolution(res)).toBe(true);
    expect(res.findingId).toBe("find_2f1c9a7e-seed-checkout-total");
    expect(res.status).toBe("fixed");
  });

  it("builds real deps from env (offline) — exercises the createSeenStore wiring (BUG-3)", async () => {
    // No injected deps → runs the real async buildDeps()/createSeenStore() path.
    // env:{} forces offline: no REDIS_URL → in-memory dedup; no keys → fake trace / null
    // llm → the cached canonical fix still resolves it. Hermetic regardless of host env.
    const out = await runTriageCli(["fixtures/sample-finding.json"], { env: {}, cwd: repoRoot });
    expect(out.code).toBe(0);
    const res = JSON.parse(out.stdout);
    expect(isResolution(res)).toBe(true);
    expect(res.status).toBe("fixed");
  });

  it("prints a duplicate marker on the second run with a shared store", async () => {
    const seen = new InMemorySeenStore();
    const deps = cliDeps(seen);
    await runTriageCli(["fixtures/sample-finding.json"], { deps, cwd: repoRoot });
    const out = await runTriageCli(["fixtures/sample-finding.json"], { deps, cwd: repoRoot });
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout).kind).toBe("duplicate");
  });

  it("rejects input that isn't a Finding", async () => {
    const out = await runTriageCli(["fixtures/sample-resolution.json"], { deps: cliDeps(), cwd: repoRoot });
    expect(out.code).toBe(1);
    expect(out.stderr).toContain("not a valid Finding");
  });

  it("--help exits 0 with usage; no args exits 2", async () => {
    expect((await runTriageCli(["--help"])).code).toBe(0);
    expect((await runTriageCli(["--help"])).stdout).toContain("Usage");
    expect((await runTriageCli([])).code).toBe(2);
  });

  it("sanitizes a malicious findingId and never writes outside the out dir (--write)", async () => {
    const evil: Finding = { ...seedFinding, id: "../../../../tmp/PWNED" };
    const writes: string[] = [];
    const out = await runTriageCli(["evil.json", "--write", "--out", ".bloodhound"], {
      deps: cliDeps(),
      cwd: repoRoot,
      readFileFn: () => JSON.stringify(evil),
      writeFileFn: (p) => void writes.push(p),
      mkdirFn: () => {},
    });
    expect(out.code).toBe(0);
    const outBase = join(repoRoot, ".bloodhound");
    expect(writes.every((p) => !p.includes("/tmp/PWNED"))).toBe(true); // traversal neutralized
    const resWrite = writes.find((p) => p.endsWith(".resolution.json"))!;
    expect(resWrite.startsWith(outBase + "/")).toBe(true); // contained in the out dir
    expect(resWrite).toContain("PWNED.resolution.json"); // basename kept, ".." stripped
  });
});
