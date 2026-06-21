import { describe, it, expect } from "vitest";

import type { Finding, Resolution } from "../src/contracts";
import { signature } from "../src/contracts";
import {
  FakeEmbedder,
  FakeVectorIndex,
  FakeFindingStore,
  embedText,
  similarityPercent,
  RECALL_K,
  RECALL_THRESHOLD,
} from "../src/memory/index";
import { recallSimilar } from "../src/memory/similar-findings";

function finding(over: Partial<Finding> = {}): Finding {
  return {
    id: "find_x",
    timestamp: "2026-06-21T10:00:00Z",
    source: "browser-agent",
    area: "checkout",
    expected: "Order total must equal the sum of each line total quantity times unit price",
    observed: "Cart total only charged for a single unit",
    reproSteps: ["add the same item twice", "open the cart", "read the order total"],
    ...over,
  };
}

function resolution(over: Partial<Resolution> = {}): Resolution {
  return {
    findingId: "find_x",
    confirmed: true,
    rootCause:
      "Order total ignored quantity: the line total used unitPrice once instead of unitPrice x qty in _cart.ts",
    fixDiff: "--- a\n+++ b\n",
    regressionTestPath: "tests/checkout_total.spec.ts",
    verified: true,
    status: "fixed",
    ...over,
  };
}

/** The resolved cart-total bug — the one a reworded recurrence should match. */
const PAST_CART = finding({ id: "find_cart" });
const PAST_CART_FIX = resolution({ findingId: "find_cart" });

/** Distractors — same area, very different mechanism + tokens. */
const PAST_SHIP = finding({
  id: "find_ship",
  expected: "Shipping must be free for orders above the fifty dollar threshold",
  observed: "A shipping fee was charged on a one hundred twenty dollar order",
  reproSteps: ["fill the cart past fifty dollars", "go to shipping", "see a fee"],
});
const PAST_PROMO = finding({
  id: "find_promo",
  expected: "A promo code discount should apply exactly once per order",
  observed: "The promo discount stacked three times on one order",
  reproSteps: ["apply the promo code", "reapply it twice", "watch the discount stack"],
});

/** The incoming near-duplicate: same cart-total bug, reworded. */
const QUERY = finding({
  id: "find_new",
  expected: "Cart total should equal the sum of each line total quantity times unit price",
  observed: "Order total reflected a single unit only",
  reproSteps: ["add the same item twice", "open the cart", "read the cart total"],
});

async function seedMemory() {
  const embedder = new FakeEmbedder();
  const index = new FakeVectorIndex();
  const store = new FakeFindingStore();
  const resolutions = new Map<string, Resolution>();
  const past: Array<{ f: Finding; r: Resolution | null }> = [
    { f: PAST_CART, r: PAST_CART_FIX },
    { f: PAST_SHIP, r: null },
    { f: PAST_PROMO, r: null },
  ];
  for (const { f, r } of past) {
    const { issueId } = await store.recordFinding(f);
    if (r) {
      await store.recordResolution(r);
      resolutions.set(f.id, r);
    }
    await index.add({
      findingId: f.id,
      signature: signature(f),
      issueId,
      vector: await embedder.embed(embedText(f)),
    });
  }
  return { embedder, index, store, resolutions };
}

describe("similarityPercent", () => {
  it("maps cosine [0,1] to a whole percent and clamps the rest", () => {
    expect(similarityPercent(0.923)).toBe(92);
    expect(similarityPercent(1)).toBe(100);
    expect(similarityPercent(-0.4)).toBe(0);
  });
});

describe("recallSimilar", () => {
  it("ranks the reworded cart-total bug's resolved match first, above distractors", async () => {
    const mem = await seedMemory();
    const result = await recallSimilar({ finding: QUERY, ...mem });

    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.matches.length).toBeLessThanOrEqual(RECALL_K);
    const top = result.matches[0]!;
    expect(top.findingId).toBe("find_cart");
    // The right neighbour beats the distractors.
    const ship = result.matches.find((m) => m.findingId === "find_ship");
    const promo = result.matches.find((m) => m.findingId === "find_promo");
    if (ship) expect(top.similarity).toBeGreaterThan(ship.similarity);
    if (promo) expect(top.similarity).toBeGreaterThan(promo.similarity);
  });

  it("joins the issue state + the known fix onto the top match", async () => {
    const mem = await seedMemory();
    const result = await recallSimilar({ finding: QUERY, ...mem });
    const top = result.matches[0]!;
    expect(top.issueState).toBe("resolved");
    expect(top.area).toBe("checkout");
    expect(top.rootCause).toContain("_cart.ts"); // the known fix surfaces
    expect(top.percent).toBe(similarityPercent(top.similarity));
  });

  it("flags a knownMatch (short-circuit to the known fix) above the threshold", async () => {
    const mem = await seedMemory();
    const result = await recallSimilar({ finding: QUERY, ...mem });
    // The reworded recurrence clears the recall threshold → we've seen this before.
    expect(result.knownMatch).not.toBeNull();
    expect(result.knownMatch!.findingId).toBe("find_cart");
    expect(result.threshold).toBe(RECALL_THRESHOLD);
  });

  it("never returns the query finding itself (no self-match)", async () => {
    const mem = await seedMemory();
    // Index the query too, then recall — it must be excluded from its own results.
    await mem.index.add({
      findingId: QUERY.id,
      signature: signature(QUERY),
      issueId: "iss_self",
      vector: await mem.embedder.embed(embedText(QUERY)),
    });
    const result = await recallSimilar({ finding: QUERY, ...mem });
    expect(result.matches.every((m) => m.findingId !== QUERY.id)).toBe(true);
  });

  it("works with no store/resolutions — similarity only, no joins", async () => {
    const embedder = new FakeEmbedder();
    const index = new FakeVectorIndex();
    await index.add({
      findingId: "find_cart",
      signature: signature(PAST_CART),
      issueId: "iss_cart",
      vector: await embedder.embed(embedText(PAST_CART)),
    });
    const result = await recallSimilar({ finding: QUERY, embedder, index });
    expect(result.matches[0]!.findingId).toBe("find_cart");
    expect(result.matches[0]!.issueState).toBeUndefined();
    expect(result.matches[0]!.rootCause).toBeUndefined();
  });
});
