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
  createVerifier,
  toVerifierHook,
  truncateOutput,
  defaultRunFn,
  type VerifyContext,
  type RunFn,
  SeerHandoffStrategy,
} from "../src/triage/index";
import { classifyExitCode } from "../src/triage/verifier";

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
// Search-appropriate confirmation for the non-cached `search` finding.
const JUDGE_CONFIRM_SEARCH = JSON.stringify({
  confirmed: true,
  confidence: 0.9,
  rootCause: "search query is dropped before the filter predicate runs",
  reasoning: "trace shows q='' reaching the query layer though the user typed 'foo'",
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
    let seen: {
      command: string;
      args: string[];
      opts: { cwd?: string; timeoutMs: number; maxBufferBytes?: number };
    } | null = null;
    const capture: RunFn = async (command, args, opts) => {
      seen = { command, args, opts };
      return { code: 0, stdout: "", stderr: "" };
    };
    const v = new CommandVerifier({
      command: "runner",
      args: (c) => ["test", c.regressionTest.path],
      cwd: "/tmp/work",
      timeoutMs: 4242,
      maxBufferBytes: 7777,
      run: capture,
    });
    await v.verify(sampleCtx);
    expect(seen!.command).toBe("runner");
    expect(seen!.args).toEqual(["test", "tests/regression/checkout_x.spec.ts"]);
    expect(seen!.opts.cwd).toBe("/tmp/work");
    expect(seen!.opts.timeoutMs).toBe(4242);
    expect(seen!.opts.maxBufferBytes).toBe(7777);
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

  it("fails an over-maxBuffer run rather than reporting a truncated pass", async () => {
    // Child writes 200 KB then exits 0, but the cap is 1 KB → the run must NOT be a
    // truncated pass (this is the one place a naive `error == null → pass` lies).
    const script = "process.stdout.write('X'.repeat(200000)); setTimeout(() => process.exit(0), 100)";
    const r = await defaultRunFn(process.execPath, ["-e", script], { timeoutMs: 5000, maxBufferBytes: 1000 });
    expect(r.code).not.toBe(0);

    const v = new CommandVerifier({ command: process.execPath, args: ["-e", script], maxBufferBytes: 1000 });
    expect((await v.verify(sampleCtx)).passed).toBe(false);
  });
});

describe("classifyExitCode (verdict semantics)", () => {
  it("clean exit with sub-cap output is a pass (0)", () => {
    expect(classifyExitCode(null, "ok", "", 1000)).toBe(0);
  });

  it("a genuine non-zero exit keeps its numeric code", () => {
    expect(classifyExitCode({ code: 3 }, "", "", 1000)).toBe(3);
  });

  it("a spawn failure (string code) and a kill/timeout (null code) are fails", () => {
    expect(classifyExitCode({ code: "ENOENT" }, "", "", 1000)).toBeNull();
    expect(classifyExitCode({ killed: true, signal: "SIGTERM", code: null }, "", "", 1000)).toBeNull();
  });

  it("exit-0 whose output reached the buffer cap is a fail, not a truncated pass", () => {
    expect(classifyExitCode(null, "X".repeat(1000), "", 1000)).toBeNull();
    expect(classifyExitCode(null, "", "Y".repeat(2000), 1000)).toBeNull();
  });

  it("exit-0 with sub-cap output stays a pass even if the child truncated its own logs", () => {
    // The reviewer's repro: 64 KB captured under a 1 MB cap, exit 0 → still a pass
    // (the exit code is the verdict; sub-cap early-exit truncation doesn't change it).
    expect(classifyExitCode(null, "X".repeat(64 * 1024), "", 1024 * 1024)).toBe(0);
  });
});

/* ===================== createVerifier (env-gated) ======================= */

interface CapturedRun {
  command: string;
  args: string[];
  opts: { cwd?: string; timeoutMs: number; maxBufferBytes?: number };
}

/** A RunFn that records its one invocation (exit 0) for argument assertions. */
function capturingRun(): { run: RunFn; call: () => CapturedRun } {
  let seen: CapturedRun | null = null;
  return {
    run: async (command, args, opts) => {
      seen = { command, args, opts };
      return { code: 0, stdout: "", stderr: "" };
    },
    call: () => {
      if (seen === null) throw new Error("run was never invoked");
      return seen;
    },
  };
}

describe("createVerifier (env-gated factory)", () => {
  it("returns null unless BLOODHOUND_VERIFY is truthy (offline/CI verified unchanged)", () => {
    expect(createVerifier({ env: {} })).toBeNull();
    expect(createVerifier({ env: { BLOODHOUND_VERIFY: "0" } })).toBeNull();
    expect(createVerifier({ env: { BLOODHOUND_VERIFY: "false" } })).toBeNull();
    expect(createVerifier({ env: { BLOODHOUND_VERIFY: "" } })).toBeNull();
    expect(createVerifier({ env: { BLOODHOUND_VERIFY: "   " } })).toBeNull();
  });

  it("accepts 1/true/yes/on (case-insensitive)", () => {
    for (const v of ["1", "true", "TRUE", "yes", "On"]) {
      expect(createVerifier({ env: { BLOODHOUND_VERIFY: v } })).not.toBeNull();
    }
  });

  it("returns null when enabled but the command is blank", () => {
    expect(createVerifier({ env: { BLOODHOUND_VERIFY: "1", BLOODHOUND_VERIFY_CMD: "   " } })).toBeNull();
  });

  it("defaults to `npx playwright test <regressionTestPath>`", async () => {
    const { run, call } = capturingRun();
    const v = createVerifier({ env: { BLOODHOUND_VERIFY: "1" }, run })!;
    const out = await v.verify(sampleCtx);
    expect(out.passed).toBe(true);
    expect(call().command).toBe("npx");
    expect(call().args).toEqual(["playwright", "test", "tests/regression/checkout_x.spec.ts"]);
  });

  it("honors BLOODHOUND_VERIFY_CMD / _CWD / _TIMEOUT_MS and appends the test path", async () => {
    const { run, call } = capturingRun();
    const v = createVerifier({
      env: {
        BLOODHOUND_VERIFY: "yes",
        BLOODHOUND_VERIFY_CMD: "npm run e2e --",
        BLOODHOUND_VERIFY_CWD: "/srv/app",
        BLOODHOUND_VERIFY_TIMEOUT_MS: "5000",
      },
      cwd: "/ignored-because-env-cwd-set",
      run,
    })!;
    await v.verify(sampleCtx);
    expect(call().command).toBe("npm");
    expect(call().args).toEqual(["run", "e2e", "--", "tests/regression/checkout_x.spec.ts"]);
    expect(call().opts.cwd).toBe("/srv/app");
    expect(call().opts.timeoutMs).toBe(5000);
  });

  it("falls back to opts.cwd when BLOODHOUND_VERIFY_CWD is unset", async () => {
    const { run, call } = capturingRun();
    const v = createVerifier({ env: { BLOODHOUND_VERIFY: "1" }, cwd: "/repo/root", run })!;
    await v.verify(sampleCtx);
    expect(call().opts.cwd).toBe("/repo/root");
  });

  it("ignores an invalid/non-positive timeout (keeps the CommandVerifier default)", async () => {
    const { run, call } = capturingRun();
    const v = createVerifier({
      env: { BLOODHOUND_VERIFY: "1", BLOODHOUND_VERIFY_TIMEOUT_MS: "nope" },
      run,
    })!;
    await v.verify(sampleCtx);
    expect(call().opts.timeoutMs).toBe(120_000); // CommandVerifier's default
  });

  it("fails closed: a non-zero run leaves verified false", async () => {
    const v = createVerifier({
      env: { BLOODHOUND_VERIFY: "1" },
      run: async () => ({ code: 1, stdout: "FAIL", stderr: "" }),
    })!;
    expect((await v.verify(sampleCtx)).passed).toBe(false);
  });

  it("the hook drives verified=true through the engine on an exit-0 run", async () => {
    const verifier = createVerifier({
      env: { BLOODHOUND_VERIFY: "1" },
      run: async () => ({ code: 0, stdout: "ok", stderr: "" }),
    })!;
    const r = await triage(seedFinding, baseDeps({ verifier: toVerifierHook(verifier) }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.resolution.status).toBe("fixed");
    expect(r.resolution.verified).toBe(true);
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
    const llm = routedLLM({ judge: () => JUDGE_CONFIRM_SEARCH, regression: () => "```ts\n" + LIVE_SPEC + "```" });
    const r = await triage(nonSeedFinding, baseDeps({ llm, fixStrategies: [new SeerHandoffStrategy()] }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.appliedStrategy).toBe("seer-handoff");
    expect(r.resolution.status).toBe("needs-human");
    expect(r.resolution.regressionTestPath).toMatch(/^tests\/regression\/search_[0-9a-f]{8}\.spec\.ts$/);
    expect(r.regressionTest?.content).toContain("@playwright/test");
    expect(r.resolution.rootCause).toContain("search query is dropped"); // original root cause preserved
    expect(r.resolution.rootCause).toContain("Seer hand-off");
  });

  it("seer-handoff with no producible regression test → still needs-human, note kept, empty path", async () => {
    // Judge confirms, but the regression author returns prose → no test; the non-cached
    // finding has no cached test either → regressionTest is null. The note must survive.
    const llm = routedLLM({ judge: () => JUDGE_CONFIRM_SEARCH, regression: () => "sorry, I can't author that test" });
    const r = await triage(nonSeedFinding, baseDeps({ llm, fixStrategies: [new SeerHandoffStrategy()] }));
    if (r.kind !== "resolved") throw new Error("expected resolved");
    expect(r.appliedStrategy).toBe("seer-handoff");
    expect(r.resolution.status).toBe("needs-human");
    expect(r.resolution.regressionTestPath).toBe("");
    expect(r.regressionTest).toBeNull();
    expect(r.resolution.rootCause).toContain("Seer hand-off");
    expect(isResolution(r.resolution)).toBe(true);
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
