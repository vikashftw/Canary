import { describe, it, expect } from "vitest";

import type { Finding } from "../src/contracts/index";
import { signature } from "../src/contracts/index";
import {
  type LLMRequest,
  FakeLLMClient,
  LiveLLMFixStrategy,
  FixError,
  extractDiff,
  looksLikeUnifiedDiff,
  buildFixUserPrompt,
  generateRegressionTest,
  defaultRegressionTestPath,
  RegressionError,
  extractCode,
} from "../src/triage/index";

const finding: Finding = {
  id: "find_seed",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

const CANONICAL_DIFF = `--- a/web/src/app/api/checkout/_cart.ts
+++ b/web/src/app/api/checkout/_cart.ts
@@
-    total += line.unitPrice;
+    total += line.lineTotal;
`;

describe("LiveLLMFixStrategy", () => {
  it("returns a ProposedFix when the LLM emits a fenced unified diff", async () => {
    const llm = new FakeLLMClient((req: LLMRequest) => {
      expect(req.system).toContain("fix generator");
      expect(req.messages[0]!.content).toContain("root cause");
      return "Here is the fix:\n```diff\n" + CANONICAL_DIFF + "\n```";
    });
    const fix = await new LiveLLMFixStrategy(llm).propose({
      finding,
      rootCause: "qty not multiplied into line total in web/src/app/api/checkout/_cart.ts",
      trace: null,
    });
    expect(fix).not.toBeNull();
    expect(fix!.strategy).toBe("live-llm");
    expect(fix!.fixDiff).toContain("line.lineTotal");
    expect(fix!.fixDiff).not.toContain("```");
  });

  it("returns null when the LLM output is not a usable diff (engine falls back to cached)", async () => {
    const llm = new FakeLLMClient(() => "I think you should refactor the cart module.");
    const fix = await new LiveLLMFixStrategy(llm).propose({ finding, rootCause: "x", trace: null });
    expect(fix).toBeNull();
  });

  it("throws FixError on an LLM refusal", async () => {
    const llm = new FakeLLMClient(() => ({ text: "", refusal: true }));
    await expect(
      new LiveLLMFixStrategy(llm).propose({ finding, rootCause: "x", trace: null }),
    ).rejects.toThrow(FixError);
  });

  it("passes provided source into the prompt", () => {
    const prompt = buildFixUserPrompt(finding, "cause", null, { "cart.ts": "let x = 1;" });
    expect(prompt).toContain("cart.ts");
    expect(prompt).toContain("let x = 1;");
  });
});

describe("extractDiff / looksLikeUnifiedDiff", () => {
  it("strips a ```diff fence", () => {
    expect(extractDiff("```diff\n" + CANONICAL_DIFF + "```")).toContain("@@");
    expect(extractDiff("```diff\n" + CANONICAL_DIFF + "```")).not.toContain("```");
  });
  it("recognizes a unified diff and rejects prose", () => {
    expect(looksLikeUnifiedDiff(CANONICAL_DIFF)).toBe(true);
    expect(looksLikeUnifiedDiff("diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b")).toBe(true);
    expect(looksLikeUnifiedDiff("@@ -1 +1 @@\n-a\n+b")).toBe(true); // headerless hunk
    expect(looksLikeUnifiedDiff("just some prose, no diff here")).toBe(false);
    // prose with stray ---/+++ but NO hunk is NOT a diff (regression guard)
    expect(looksLikeUnifiedDiff("--- step one\n+++ step two")).toBe(false);
    expect(looksLikeUnifiedDiff("")).toBe(false);
  });

  it("picks the real diff fence even when a code block precedes it", () => {
    const out = extractDiff("Run this first:\n```bash\nnpm test\n```\nThen apply:\n```diff\n" + CANONICAL_DIFF + "```");
    expect(out).toContain("line.lineTotal");
    expect(out).not.toContain("npm test");
  });

  it("finds a diff inside an unlabelled fence", () => {
    expect(extractDiff("```\n" + CANONICAL_DIFF + "```")).toContain("@@");
  });
});

describe("generateRegressionTest", () => {
  it("authors a Playwright spec at a deterministic path", async () => {
    const spec = `import { test, expect } from "@playwright/test";
test("cart total equals sum of line items", async ({ page }) => {
  await page.goto(process.env.BASE_URL ?? "http://localhost:3000");
  // ...repro...
  expect(total).toBe(20);
});`;
    const llm = new FakeLLMClient((req: LLMRequest) => {
      expect(req.system).toContain("regression-test author");
      return "```ts\n" + spec + "\n```";
    });
    const test = await generateRegressionTest(finding, "qty not multiplied", llm);
    expect(test.path).toBe(defaultRegressionTestPath(finding));
    expect(test.content).toContain("@playwright/test");
    expect(test.content).not.toContain("```");
  });

  it("throws RegressionError on refusal, empty, or non-test prose", async () => {
    await expect(
      generateRegressionTest(finding, "x", new FakeLLMClient(() => ({ text: "", refusal: true }))),
    ).rejects.toThrow(RegressionError);
    await expect(
      generateRegressionTest(finding, "x", new FakeLLMClient(() => "```ts\n\n```")),
    ).rejects.toThrow(RegressionError);
    // soft refusal / prose with no fence must NOT be written as a .spec.ts
    await expect(
      generateRegressionTest(finding, "x", new FakeLLMClient(() => "I can't help with that request.")),
    ).rejects.toThrow(RegressionError);
  });
});

describe("defaultRegressionTestPath", () => {
  it("is deterministic, slugged, and signature-keyed", () => {
    const p = defaultRegressionTestPath(finding);
    const sig8 = signature(finding).replace(/^sig_/, "").slice(0, 8);
    expect(p).toBe(`tests/regression/checkout_${sig8}.spec.ts`);
    expect(defaultRegressionTestPath(finding)).toBe(p); // stable
  });
  it("slugs a messy area name", () => {
    expect(defaultRegressionTestPath({ ...finding, area: "Search / Results!" })).toMatch(
      /^tests\/regression\/search_results_[0-9a-f]{8}\.spec\.ts$/,
    );
  });
});

describe("extractCode", () => {
  it("strips ts/js fences and tolerates bare code", () => {
    expect(extractCode("```ts\nconst a=1;\n```")).toBe("const a=1;");
    expect(extractCode("const a=1;")).toBe("const a=1;");
    expect(extractCode("")).toBe("");
  });
  it("prefers the TS fence over a preceding non-TS fence", () => {
    expect(extractCode("```bash\nls\n```\n```ts\nconst a=1;\n```")).toBe("const a=1;");
  });
});
