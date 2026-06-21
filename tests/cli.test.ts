import { describe, it, expect } from "vitest";

import { buildDeps } from "../src/cli";

/**
 * verify-lane #3: the production CLI run path must wire the verifier from the
 * environment — otherwise `Resolution.verified` is structurally always false (the
 * engine's `verifier?` hook is never set), which is exactly the "verified is
 * cosmetic" seam.
 *
 * These assert the seam WITHOUT spawning anything: `buildDeps` with no REDIS_URL /
 * SENTRY_* / ANTHROPIC_API_KEY stays fully offline (in-memory seen store, Fake
 * trace client, null llm), and we only inspect whether the verifier hook is
 * present — we never invoke it, so no child process runs.
 */
describe("CLI buildDeps — env-gated verifier wiring", () => {
  it("wires NO verifier by default (offline/CI parity: verified stays false)", async () => {
    const deps = await buildDeps({});
    expect(deps.verifier).toBeUndefined();
  });

  it("wires a verifier hook when BLOODHOUND_VERIFY is enabled", async () => {
    const deps = await buildDeps({ BLOODHOUND_VERIFY: "1" });
    expect(typeof deps.verifier).toBe("function");
  });

  it("still no verifier when the flag is present-but-falsey", async () => {
    const deps = await buildDeps({ BLOODHOUND_VERIFY: "0" });
    expect(deps.verifier).toBeUndefined();
  });
});
