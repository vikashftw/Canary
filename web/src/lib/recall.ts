// Redis RECALL wiring for the dashboard — "the agent's memory, on screen".
//
// SERVER-ONLY (imported only by the `/api/similar` route; pulls in `@engine/memory`,
// which uses `node:fs`/`node-redis`). The agent's semantic memory made tangible:
// an incoming Finding is embedded and k-NN-queried against PAST findings; the
// nearest resolved match + its known fix surface BEFORE we re-triage.
//
// LIVE vs OFFLINE — env-gated, offline-safe at every step:
//   • the vector index is `createVectorIndex({env})`: a REAL RediSearch HNSW index
//     when `REDIS_URL` is reachable (Redis genuinely does the KNN), else the
//     in-RAM Fake. The embedder is Voyage when `VOYAGE_API_KEY` is set, else the
//     deterministic Fake.
//   • the issue-state + known-fix JOIN uses a SEEDED Fake finding store — never a
//     live Sentry write, so this read-only panel can't spam real issues.
//
// The curated memory below is what Bloodhound has "seen on prior runs": the
// resolved cart-total bug (the match) + two distractors. The incoming query is the
// SAME bug, reworded — so recall lights up "we've seen this" with the known fix.
import type { Finding, Resolution } from "@engine/contracts";
import type { RecallResult } from "@engine/memory";

export interface RecallResponse extends RecallResult {
  /** True when a real Redis vector index served the KNN (REDIS_URL reachable). */
  live: boolean;
}

function finding(over: Partial<Finding> & Pick<Finding, "id">): Finding {
  return {
    timestamp: "2026-06-20T22:00:00Z",
    source: "browser-agent",
    area: "checkout",
    expected: "",
    observed: "",
    reproSteps: [],
    ...over,
  };
}

/** The resolved cart-total bug — the match a reworded recurrence should recall. */
const PAST_CART = finding({
  id: "find_cart_total",
  expected:
    "Order total must equal the sum of each line total quantity times unit price",
  observed: "Cart total only charged for a single unit",
  reproSteps: ["add the same item twice", "open the cart", "read the order total"],
});
const PAST_CART_FIX: Resolution = {
  findingId: "find_cart_total",
  confirmed: true,
  rootCause:
    "Order total ignored quantity: the line total used unitPrice once instead of unitPrice x qty in web/src/app/api/checkout/_cart.ts.",
  fixDiff: "--- a/_cart.ts\n+++ b/_cart.ts\n",
  regressionTestPath: "tests/regression/checkout_total.spec.ts",
  verified: true,
  status: "fixed",
};

/** Distractors — same area, different mechanism + tokens (should rank lower). */
const PAST_SHIPPING = finding({
  id: "find_shipping",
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

/** The incoming near-duplicate: the cart-total bug, reworded. */
const INCOMING = finding({
  id: "find_incoming",
  timestamp: "2026-06-21T09:30:00Z",
  expected:
    "Cart total should equal the sum of each line total quantity times unit price",
  observed: "Order total reflected a single unit only",
  reproSteps: ["add the same item twice", "open the cart", "read the cart total"],
});

const PAST: Array<{ finding: Finding; resolution: Resolution | null }> = [
  { finding: PAST_CART, resolution: PAST_CART_FIX },
  { finding: PAST_SHIPPING, resolution: null },
  { finding: PAST_PROMO, resolution: null },
];

/** True when a real Redis vector index would serve the recall (REDIS_URL set). */
export function recallIsLive(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.REDIS_URL);
}

/**
 * Seed the curated memory, then recall the nearest past findings for the incoming
 * near-duplicate. Real Redis HNSW + Voyage when configured; deterministic Fakes
 * otherwise. The store join is always a seeded Fake (no live Sentry writes).
 */
export async function buildRecall(): Promise<RecallResponse> {
  const memory = await import("@engine/memory");
  const { signature } = await import("@engine/contracts");
  const {
    createEmbedder,
    createVectorIndex,
    embedText,
    recallSimilar,
    FakeFindingStore,
  } = memory;

  const embedder = createEmbedder({ env: process.env });
  const index = await createVectorIndex({ env: process.env });
  const store = new FakeFindingStore();
  const resolutions = new Map<string, Resolution>();

  for (const { finding: f, resolution } of PAST) {
    const { issueId } = await store.recordFinding(f);
    if (resolution) {
      await store.recordResolution(resolution);
      resolutions.set(f.id, resolution);
    }
    // Idempotent on findingId — safe to re-seed a persistent Redis index per call.
    await index.add({
      findingId: f.id,
      signature: signature(f),
      issueId,
      vector: await embedder.embed(embedText(f)),
    });
  }

  const result = await recallSimilar({
    finding: INCOMING,
    embedder,
    index,
    store,
    resolutions,
  });

  return { ...result, live: recallIsLive() };
}
