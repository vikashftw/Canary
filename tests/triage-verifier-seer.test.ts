import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { type Finding, isResolution, InMemorySeenStore } from "../src/contracts/index";
import { FakeTraceClient } from "../src/sentry/index";
import { type LLMRequest, type LLMResponse, FakeLLMClient } from "../src/triage/index";
import { triage, type TriageDeps } from "../src/triage/engine";
import {
  FakeVerifier,
  CommandVerifier,
  toVerifierHook,
  truncateOutput,
  defaultRunFn,
  type VerifyContext,
  type RunFn,
  SeerHandoffStrategy,
} from "../src/triage/index";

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

// No cached entry (different signature, no traceId) — needs a live judge to confirm.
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

const sampleCtx: VerifyContext = {
  resolution: {
    findingId: "find_seed",
    confirmed: true,
    rootCause: "x",
    fixDiff: "",
    regressionTestPath: "tests/regression/checkout_x.spec.ts",
    verified: false,
    status: "fixed",
  },
  regressionTest: {
    path: "tests/regression/checkout_x.spec.ts",
    content: "import { test } from '@playwright/test';",
  },
};

/* ============================== verifier ================================= */

describe("FakeVerifier", () => {
  it("returns a canned pass/fail and records the calls it received", async () => {
    const pass = new FakeVerifier(true);
    expect(pass.wasCalled).toBe(false);
    const out = await pass.verify(sampleCtx);
    expect(out.passed).toBe(true);
    expect(out.output).toContain("pass");
    expect(pass.wasCalled).toBe(true);
    expect(pass.calls[0]).toBe(sampleCtx);

    expect((await new FakeVerifier(false).verify(sampleCtx)).passed).toBe(false);
  });

  it("accepts a full outcome or a function of the context", async () => {
    const fixed = new FakeVerifier({ passed: true, output: "custom-output" });
    expect(await fixed.verify(sampleCtx)).toEqual({ passed: true, output: "custom-output" });

    const fn = new FakeVerifier((c) => ({ passed: c.resolution.findingId === "find_seed", output: "fn" }));
    expect((await fn.verify(sampleCtx)).passed).toBe(true);
  });
});

describe("toVerifierHook", () => {
  it("adapts a Verifier to the engine's boolean hook", async () => {
    expect(await toVerifierHook(new FakeVerifier(true))(sampleCtx)).toBe(true);
    expect(await toVerifierHook(new FakeVerifier(false))(sampleCtx)).toBe(false);
  });
});

describe("truncateOutput", () => {
  it("leaves short output untouched", () => {
    expect(truncateOutput("hello", 100)).toBe("hello");
  });

  it("keeps head + tail with an elision marker, bounded by max", () => {
    const big = "A".repeat(500) + "B".repeat(500);
    const t = truncateOutput(big, 120);
    expect(t.length).toBeLessThanOrEqual(120);
    expect(t.length).toBeGreaterThan(60);
    expect(t.startsWith("A")).toBe(true);
    expect(t.endsWith("B")).toBe(true);
    expect(t).toContain("truncated");
  });

  it("degrades to a head slice when max is smaller than the marker", () => {
    expect(truncateOutput("abcdef", 2)).toBe("ab");
    expect(truncateOutput("abcdef", 0)).toBe("");
  });
});

describe("CommandVerifier (injected RunFn — deterministic)", () => {
  const fakeRun =
    (code: number | null, stdout = "", stderr = ""): RunFn =>
    async () => ({ code, stdout, stderr });

  it("treats exit 0 as pass and combines stdout+stderr", async () => {
    const v = new CommandVerifier({ command: "x", run: fakeRun(0, "out", "err") });
    const out = await v.verify(sampleCtx);
    expect(out.passed).toBe(true);
    expect(out.output).toContain("out");
    expect(out.output).toContain("err");
  });

  it("treats a non-zero exit and a null code (timeout/spawn-fail) as fail", async () => {
    expect((await new CommandVerifier({ command: "x", run: fakeRun(1) }).verify(sampleCtx)).passed).toBe(false);
    expect((await new CommandVerifier({ command: "x", run: fakeRun(null) }).verify(sampleCtx)).passed).toBe(false);
  });

  it("truncates captured output", async () => {
    const v = new CommandVerifier({ command: "x", maxOutputChars: 100, run: fakeRun(1, "Z".repeat(5000)) });
    const out = await v.verify(sampleCtx);
    expect(out.output.length).toBeLessThanOrEqual(100);
    expect(out.output).toContain("truncated");
  });

  it("builds args from the context and passes through cwd + timeout", async () => {
    let seen: { command: string; args: string[]; opts: { cwd?: string; timeoutMs: number } } | null = null;
    const capture: RunFn = async (command, args, opts) => {
      seen = { command, args, opts };
      return { code: 0, stdout: "", stderr: "" };
    };
    const v = new CommandVerifier({
      command: "runner",
      args: (c) => ["test", c.regressionTest.path],
      cwd: "/tmp/work",
      timeoutMs: 4242,
      run: capture,
    });
    await v.verify(sampleCtx);
    expect(seen!.command).toBe("runner");
    expect(seen!.args).toEqual(["test", "tests/regression/checkout_x.spec.ts"]);
    expect(seen!.opts.cwd).toBe("/tmp/work");
    expect(seen!.opts.timeoutMs).toBe(4242);
  });

  it("reports a fail (never throws) when the runner itself rejects", async () => {
    const throwRun: RunFn = async () => {
      throw new Error("boom");
    };
    const out = await new CommandVerifier({ command: "x", run: throwRun }).verify(sampleCtx);
    expect(out.passed).toBe(false);
    expect(out.output).toContain("verifier run error");
    expect(out.output).toContain("boom");
  });
});

describe("CommandVerifier + defaultRunFn (REAL child process)", () => {
  it("defaultRunFn surfaces the real exit code and streams", async () => {
    const ok = await defaultRunFn(process.execPath, ["-e", "console.log('hi')"], { timeoutMs: 5000 });
    expect(ok.code).toBe(0);
    expect(ok.stdout).toContain("hi");

    const bad = await defaultRunFn(process.execPath, ["-e", "process.exit(3)"], { timeoutMs: 5000 });
    expect(bad.code).toBe(3);
  });

  it("passes on a real exit-0 command", async () => {
    const v = new CommandVerifier({ command: process.execPath, args: ["-e", "process.exit(0)"] });
    expect((await v.verify(sampleCtx)).passed).toBe(true);
  });

  it("fails on a real exit-1 command and captures stdout + stderr", async () => {
    const v = new CommandVerifier({
      command: process.execPath,
      args: ["-e", "console.log('OUTMARK'); console.error('ERRMARK'); process.exit(1)"],
    });
    const out = await v.verify(sampleCtx);
    expect(out.passed).toBe(false);
    expect(out.output).toContain("OUTMARK");
    expect(out.output).toContain("ERRMARK");
  });

  it("fails (not throws) when the binary does not exist", async () => {
    const v = new CommandVerifier({ command: "definitely-not-a-real-binary-xyzzy-12345" });
    expect((await v.verify(sampleCtx)).passed).toBe(false);
  });

  it("fails when the command exceeds the timeout", async () => {
    const v = new CommandVerifier({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 10000)"],
      timeoutMs: 250,
    });
    expect((await v.verify(sampleCtx)).passed).toBe(false);
  });
});

/* =========================== seer-handoff =============================== */

describe("SeerHandoffStrategy", () => {
  it("always proposes a hand-off (empty diff, default note)", async () => {
    const s = new SeerHandoffStrategy();
    expect(s.name).toBe("seer-handoff");
    const fix = await s.propose({ finding: nonSeedFinding, rootCause: "RC", trace: null });
    expect(fix).not.toBeNull();
    expect(fix!.strategy).toBe("seer-handoff");
    expect(fix!.fixDiff).toBe("");
    expect(fix!.rootCause).toBe("RC");
    expect(fix!.notes).toContain("Seer");
  });

  it("uses a trimmed custom note when given one", async () => {
    const s = new SeerHandoffStrategy({ note: "  ESCALATE-XYZ  " });
    const fix = await s.propose({ finding: nonSeedFinding, rootCause: "RC", trace: null });
    expect(fix!.notes).toBe("ESCALATE-XYZ");
  });
});

describe("engine — seer-handoff status mapping", () => {
  it("cached finding + seer strategy → needs-human, regression test attached, note folded in", async () => {
    const r = await triage(seedFinding, baseDeps({ fixStrategies: [new SeerHandoffStrategy()] }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.appliedStrategy).toBe("seer-handoff");
    expect(r.resolution.status).toBe("needs-human");
    expect(r.resolution.confirmed).toBe(true);
    expect(r.resolution.fixDiff).toBe("");
    expect(r.resolution.regressionTestPath).not.toBe(""); // cached regression test still attached
    expect(r.regressionTest).not.toBeNull();
    expect(r.resolution.rootCause).toContain("Seer hand-off");
    expect(r.resolution.verified).toBe(false);
    expect(isResolution(r.resolution)).toBe(true);
  });

  it("skips the verifier on a seer-handoff (no local diff to run)", async () => {
    const fake = new FakeVerifier(true);
    const r = await triage(
      seedFinding,
      baseDeps({ fixStrategies: [new SeerHandoffStrategy()], verifier: toVerifierHook(fake) }),
    );
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("needs-human");
    expect(r.resolution.verified).toBe(false);
    expect(fake.wasCalled).toBe(false); // verifier never invoked
  });

  it("non-cached finding + live judge + seer strategy → LLM-authored regression test attached", async () => {
    const llm = routedLLM({ judge: () => JUDGE_CONFIRM, regression: () => "```ts\n" + LIVE_SPEC + "```" });
    const r = await triage(nonSeedFinding, baseDeps({ llm, fixStrategies: [new SeerHandoffStrategy()] }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.appliedStrategy).toBe("seer-handoff");
    expect(r.resolution.status).toBe("needs-human");
    expect(r.resolution.regressionTestPath).toMatch(/^tests\/regression\/search_[0-9a-f]{8}\.spec\.ts$/);
    expect(r.regressionTest?.content).toContain("@playwright/test");
    expect(r.resolution.rootCause).toContain("qty not multiplied"); // original root cause preserved
    expect(r.resolution.rootCause).toContain("Seer hand-off");
  });
});

/* ===================== verifier wired into the engine ==================== */

describe("engine — verifier hook via toVerifierHook", () => {
  const fixDeps = (over: Partial<TriageDeps> = {}): TriageDeps =>
    baseDeps({
      llm: routedLLM({
        judge: () => JUDGE_CONFIRM,
        fix: () => "```diff\n" + LIVE_DIFF + "```",
        regression: () => "```ts\n" + LIVE_SPEC + "```",
      }),
      ...over,
    });

  it("FakeVerifier(true) flips verified=true and is handed the draft + regression test", async () => {
    const fake = new FakeVerifier(true);
    const r = await triage(seedFinding, fixDeps({ verifier: toVerifierHook(fake) }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("fixed");
    expect(r.resolution.verified).toBe(true);
    expect(fake.wasCalled).toBe(true);
    expect(fake.calls[0]!.resolution.findingId).toBe("find_seed");
    expect(fake.calls[0]!.regressionTest.content).toContain("@playwright/test");
  });

  it("FakeVerifier(false) leaves verified=false", async () => {
    const r = await triage(seedFinding, fixDeps({ verifier: toVerifierHook(new FakeVerifier(false)) }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("fixed");
    expect(r.resolution.verified).toBe(false);
  });

  it("a REAL CommandVerifier (exit 0) drives verified=true end-to-end", async () => {
    const verifier = toVerifierHook(
      new CommandVerifier({ command: process.execPath, args: ["-e", "process.exit(0)"] }),
    );
    const r = await triage(seedFinding, fixDeps({ verifier }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.verified).toBe(true);
  });
});
