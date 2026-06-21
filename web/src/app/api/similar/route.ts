// /api/similar — Redis Recall: "have we seen this bug before?"
//
//   GET → embed the incoming Finding and k-NN it against PAST findings (real
//         RediSearch HNSW when REDIS_URL is set, else the in-RAM Fake), returning
//         the nearest matches joined to their issue state + known fix, and a
//         `knownMatch` when the nearest clears the recall threshold.
//
// Offline-safe + read-only: the join uses a seeded Fake store, so this never
// writes to Sentry. A guaranteed 200 with deterministic results when no daemon /
// keys are present; a real Redis vector search when they are.
//
// Node runtime: `recall` dynamically imports `@engine/memory` (node:fs / node-redis).
import { buildRecall } from "@/lib/recall";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const recall = await buildRecall();
    return Response.json({ ok: true, ...recall });
  } catch (err) {
    const message = err instanceof Error ? err.message : "recall failed";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
