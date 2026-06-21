/**
 * Integration — BUG-1 GUARD: the cached fix must patch the REAL checkout app.
 *
 * ───────────────────────────────────────────────────────────────────────────
 * BUG-1 (BLOCKER, team-brain context/active.md):
 *   "two divergent reference apps. Vikash's cached fix patches
 *    `reference-app/cart.ts` (computeSubtotal / item.price); Shashank's REAL app
 *    is `src/cart.ts` (computeTotal / line.unitPrice). The cached fix can't apply
 *    to the real app → 'fixes real code' breaks. Converge on ONE app now."
 * ───────────────────────────────────────────────────────────────────────────
 *
 * The demo's claim is "Bloodhound fixes the REAL bug in the REAL app." For that to
 * be true, the cached `fixDiff` (`--- a/reference-app/cart.ts` … `- subtotal +=
 * item.price;`) must target a file + line that actually exists in the shipped
 * demo app — i.e. the diff must `apply`. Today it does NOT: the diff targets a
 * pure shim module (`reference-app/cart.ts`), while the real server-computed
 * checkout that Sentry traces lives under the demo app (`web/`, owned by
 * Shashank) and is still a route stub — there is no `src/cart.ts` and `web/` has
 * no total computation yet. So the requirement CANNOT pass and the real-app guard
 * below is `.todo` (documented + visible, CI stays green).
 *
 * WHAT UNBLOCKS THIS (flip `it.todo` → `it`):
 *   - the team converges on ONE checkout app with a server-computed total, and
 *   - the cached `fixDiff` in src/cache/canonical.ts targets THAT file (path +
 *     the exact removed line), and `findRealCheckoutSource()` below resolves it.
 *
 * Deterministic + offline: reads repo files only. Does not import or mutate web/.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { type Finding } from "../../src/contracts/index";
import { cachedEntryFor } from "../../src/cache/index";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");

const seeded: Finding = {
  id: "find_seed_bug1",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

/** The `a/<path>` a unified diff targets — e.g. "reference-app/cart.ts". */
function diffTargetPath(fixDiff: string): string | null {
  const m = fixDiff.match(/^---\s+a\/(.+)$/m);
  return m?.[1]?.trim() ?? null;
}

/** The removed line of a one-line edit (the `-…` line, excluding the `---` header). */
function diffRemovedLine(fixDiff: string): string | null {
  const line = fixDiff.split("\n").find((l) => l.startsWith("-") && !l.startsWith("---"));
  return line ? line.slice(1) : null;
}

/**
 * Resolve the REAL demo app's checkout-total source — the file whose bug Sentry
 * actually traces. Returns the first converged candidate that exists, or null if
 * the app hasn't converged yet (BUG-1 still open). Candidates cover the names the
 * team has floated so this keeps working once they pick one.
 *
 * NOTE: only checked when the `.todo` is promoted; resolving web/ here is a
 * read-only existence probe, not an import — it never executes app code.
 */
function findRealCheckoutSource(): { path: string; src: string } | null {
  const candidates = [
    "src/cart.ts",
    "web/src/cart.ts",
    "web/src/lib/cart.ts",
    "web/src/lib/checkout.ts",
    "web/src/app/checkout/total.ts",
    "web/src/app/api/cart/total.ts",
  ];
  for (const rel of candidates) {
    const abs = join(repoRoot, rel);
    if (existsSync(abs)) return { path: rel, src: readFileSync(abs, "utf8") };
  }
  return null;
}

describe("BUG-1 guard — cached fix targets the real app", () => {
  // ── Active: the cache is INTERNALLY consistent against its current target. ──
  // This stays green today and documents exactly what the cached diff points at,
  // so the divergence (below) is unambiguous: the diff is well-formed, it just
  // aims at the pure shim, not the shipped app.
  it("the cached fixDiff currently targets reference-app/cart.ts and applies to it", () => {
    const entry = cachedEntryFor(seeded)!;
    expect(entry).not.toBeNull();

    const target = diffTargetPath(entry.fixDiff);
    const removed = diffRemovedLine(entry.fixDiff);
    expect(target).toBe("reference-app/cart.ts");
    expect(removed).toBe("    subtotal += item.price;");

    // The diff is applicable to its CURRENT target (the pure module exists and
    // contains the exact removed line).
    const targetAbs = join(repoRoot, target!);
    expect(existsSync(targetAbs)).toBe(true);
    expect(readFileSync(targetAbs, "utf8")).toContain(removed!);
  });

  // ── The actual requirement (BUG-1 unresolved → `.todo`). ──
  // The cached fix must target the REAL checkout app's total computation, not the
  // shim. Promote `todo` → real `it` once the apps converge (see header).
  it.todo(
    "BUG-1: cached fixDiff targets a file + line that EXISTS in the real checkout app",
    // Body retained for when this is promoted — it is the real assertion:
    //   const entry = cachedEntryFor(seeded)!;
    //   const target = diffTargetPath(entry.fixDiff)!;     // e.g. src/cart.ts
    //   const removed = diffRemovedLine(entry.fixDiff)!;
    //   const real = findRealCheckoutSource();
    //   expect(real, "real checkout app must exist (apps converged)").not.toBeNull();
    //   expect(target, "fixDiff must point at the real app file").toBe(real!.path);
    //   expect(real!.src, "the removed line must exist in the real app").toContain(removed);
  );

  // ── A non-blocking signal that records the divergence WITHOUT failing CI. ──
  // It asserts our understanding of the current (broken) state: the real app
  // isn't converged yet, so the cached target is NOT a real-app file. When BUG-1
  // is fixed this expectation flips and the test will start to fail — a built-in
  // reminder to delete it and promote the `.todo` above.
  it("documents that the real checkout app has NOT converged yet (delete when BUG-1 lands)", () => {
    const real = findRealCheckoutSource();
    const target = diffTargetPath(cachedEntryFor(seeded)!.fixDiff);
    // Today: no converged real-app source, and the diff aims at the shim.
    expect(real, "if this is non-null, BUG-1 has converged — promote the .todo and remove this test").toBeNull();
    expect(target).toBe("reference-app/cart.ts");
  });
});
