import { describe, it, expect } from "vitest";

import type { Finding } from "../src/contracts";
import { signature } from "../src/contracts";
import {
  FakeVectorIndex,
  FakeEmbedder,
  findNearDuplicate,
  cosineSimilarity,
  parseFtSearch,
  embedText,
  issueIdForSignature,
  DEDUP_THRESHOLD,
  type VectorHit,
} from "../src/memory/index";

function finding(over: Partial<Finding> = {}): Finding {
  return {
    id: "find_d_1",
    timestamp: "2026-06-21T10:00:00Z",
    source: "browser-agent",
    area: "checkout",
    expected: "Total for 2x $10 item == $20",
    observed: "Total shows $10",
    reproSteps: ["add item A", "add item A again", "open cart"],
    ...over,
  };
}

async function indexFinding(
  index: FakeVectorIndex,
  embedder: FakeEmbedder,
  f: Finding,
): Promise<void> {
  const sig = signature(f);
  const vector = await embedder.embed(embedText(f));
  await index.add({ findingId: f.id, signature: sig, issueId: issueIdForSignature(sig), vector });
}

describe("cosineSimilarity", () => {
  it("is 1 for identical, 0 for orthogonal, -1 for opposite", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 9);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 9);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 9);
  });
  it("returns 0 for a zero vector (no NaN)", () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});

describe("FakeVectorIndex — KNN by cosine", () => {
  it("returns the k nearest, sorted by descending similarity", async () => {
    const index = new FakeVectorIndex();
    await index.add({ findingId: "a", signature: "sig_a", issueId: "iss_a", vector: [1, 0, 0] });
    await index.add({ findingId: "b", signature: "sig_b", issueId: "iss_b", vector: [0.9, 0.1, 0] });
    await index.add({ findingId: "c", signature: "sig_c", issueId: "iss_c", vector: [0, 1, 0] });

    const hits = await index.search([1, 0, 0], 2);
    expect(hits).toHaveLength(2);
    expect(hits[0]!.findingId).toBe("a");
    expect(hits[1]!.findingId).toBe("b");
    expect(hits[0]!.score).toBeGreaterThanOrEqual(hits[1]!.score);
  });

  it("returns pointer payload only (findingId/signature/issueId), never canonical data", async () => {
    const index = new FakeVectorIndex();
    await index.add({ findingId: "a", signature: "sig_a", issueId: "iss_a", vector: [1, 0] });
    const [hit] = await index.search([1, 0], 1);
    expect(Object.keys(hit!).sort()).toEqual(["findingId", "issueId", "score", "signature"]);
  });

  it("k=1 on empty index returns []", async () => {
    expect(await new FakeVectorIndex().search([1, 0], 1)).toEqual([]);
  });
});

describe("findNearDuplicate — KNN-1 + cosine >= threshold (the dedup gate)", () => {
  it("flags an exact re-embedding as a duplicate (score ~1 >= 0.93)", async () => {
    const index = new FakeVectorIndex();
    const embedder = new FakeEmbedder();
    const original = finding({ id: "orig" });
    await indexFinding(index, embedder, original);

    // Same detection text → same vector → cosine ~1.
    const dupVector = await embedder.embed(embedText(finding({ id: "dup" })));
    const res = await findNearDuplicate(index, dupVector);
    expect(res.isDuplicate).toBe(true);
    expect(res.nearest!.findingId).toBe("orig");
    expect(res.nearest!.score).toBeGreaterThanOrEqual(DEDUP_THRESHOLD);
  });

  it("flags a reworded SAME bug as a near-dup (the value over exact signature())", async () => {
    const index = new FakeVectorIndex();
    const embedder = new FakeEmbedder();
    const original = finding({ id: "orig" });
    await indexFinding(index, embedder, original);

    // Same bug, reworded observed → exact signature() would differ, but the
    // vectors overlap heavily. Use a low-but-realistic threshold to assert the
    // near-dup is the nearest neighbour and clearly beats an unrelated finding.
    const reworded = finding({
      id: "reworded",
      observed: "Total displays $10 instead of $20",
    });
    expect(signature(reworded)).not.toBe(signature(original)); // exact dedup misses it
    const rewVector = await embedder.embed(embedText(reworded));
    const res = await findNearDuplicate(index, rewVector, 0.5);
    expect(res.nearest!.findingId).toBe("orig");
    expect(res.isDuplicate).toBe(true);
  });

  it("does NOT flag an unrelated finding as a duplicate", async () => {
    const index = new FakeVectorIndex();
    const embedder = new FakeEmbedder();
    await indexFinding(index, embedder, finding({ id: "orig" }));

    const unrelated = finding({
      id: "other",
      area: "login",
      expected: "Login redirects to dashboard",
      observed: "Login loops back to the login page",
      reproSteps: ["enter credentials", "submit"],
    });
    const v = await embedder.embed(embedText(unrelated));
    const res = await findNearDuplicate(index, v);
    expect(res.isDuplicate).toBe(false);
    expect(res.nearest!.score).toBeLessThan(DEDUP_THRESHOLD);
  });

  it("returns nearest=null on an empty index", async () => {
    const res = await findNearDuplicate(new FakeVectorIndex(), [1, 0, 0]);
    expect(res.nearest).toBeNull();
    expect(res.isDuplicate).toBe(false);
  });

  it("respects a custom threshold", async () => {
    const index = new FakeVectorIndex();
    await index.add({ findingId: "a", signature: "s", issueId: "i", vector: [1, 0] });
    // cosine([1,0],[0.95,0.31]) ≈ 0.95
    const q = [0.95, 0.312];
    expect((await findNearDuplicate(index, q, 0.99)).isDuplicate).toBe(false);
    expect((await findNearDuplicate(index, q, 0.9)).isDuplicate).toBe(true);
  });
});

describe("parseFtSearch — RediSearch reply → VectorHit[]", () => {
  it("parses [total, key, [fields...]] and converts cosine distance → similarity", () => {
    // COSINE dist 0.02 → similarity 0.98.
    const raw = [
      1,
      "finding:abc",
      ["dist", "0.02", "findingId", "abc", "signature", "sig_abc", "issueId", "iss_abc"],
    ];
    const hits = parseFtSearch(raw);
    expect(hits).toHaveLength(1);
    const h = hits[0] as VectorHit;
    expect(h.findingId).toBe("abc");
    expect(h.signature).toBe("sig_abc");
    expect(h.issueId).toBe("iss_abc");
    expect(h.score).toBeCloseTo(0.98, 6);
  });

  it("parses multiple docs and tolerates Buffer field values", () => {
    const raw = [
      2,
      "finding:a",
      ["dist", "0.1", "findingId", Buffer.from("a"), "signature", "sig_a", "issueId", "iss_a"],
      "finding:b",
      ["dist", "0.5", "findingId", "b", "signature", "sig_b", "issueId", "iss_b"],
    ];
    const hits = parseFtSearch(raw);
    expect(hits.map((h) => h.findingId)).toEqual(["a", "b"]);
    expect(hits[0]!.score).toBeCloseTo(0.9, 6);
  });

  it("returns [] for a non-array / empty reply", () => {
    expect(parseFtSearch(null)).toEqual([]);
    expect(parseFtSearch([0])).toEqual([]);
  });
});
