/**
 * LIVE Redis integration — runs against a real `redis:8` at REDIS_URL
 * (default redis://localhost:6379) IF reachable, else skips gracefully. This is
 * the only test that touches a daemon; offline/CI (no Redis) skips the whole
 * suite, keeping the spine hermetic.
 *
 * Exercises the real surfaces the Fakes stand in for: RedisSeenStore SET dedup
 * and RedisVectorIndex (FT.CREATE … VECTOR HNSW COSINE DIM 1024 → add → KNN
 * search → cosine threshold). Uses a unique key namespace per run and cleans up.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { RedisClientType } from "redis";

import {
  RedisSeenStore,
  RedisVectorIndex,
  FakeEmbedder,
  findNearDuplicate,
  embedText,
  tryConnectRedis,
  type RedisLike,
} from "../src/memory/index";
import type { Finding } from "../src/contracts";
import { signature } from "../src/contracts";

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const suffix = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const SEEN_KEY = `bh:test:seen:${suffix}`;
const INDEX_NAME = `idx:test:findings:${suffix}`;
const PREFIX = `test:finding:${suffix}:`;

let client: RedisClientType | null = null;

beforeAll(async () => {
  // Short probe: if no daemon, `client` stays null and every test below skips.
  client = await tryConnectRedis(REDIS_URL, 1500);
});

afterAll(async () => {
  if (!client) return;
  try {
    await client.del(SEEN_KEY);
    try {
      await client.sendCommand(["FT.DROPINDEX", INDEX_NAME, "DD"]);
    } catch {
      /* index may not have been created */
    }
  } finally {
    await client.quit().catch(() => {});
  }
});

function finding(over: Partial<Finding> = {}): Finding {
  return {
    id: "find_live_1",
    timestamp: "2026-06-21T10:00:00Z",
    source: "browser-agent",
    area: "checkout",
    expected: "Total for 2x $10 item == $20",
    observed: "Total shows $10",
    reproSteps: ["add item A", "add item A again", "open cart"],
    ...over,
  };
}

describe("LIVE Redis — RedisSeenStore", () => {
  it("persists + reads a signature across instances (skips if no Redis)", async ({ skip }) => {
    if (!client) return skip();
    const sig = signature(finding());

    const writer = new RedisSeenStore(client as unknown as RedisLike, SEEN_KEY);
    expect(await writer.seen(sig)).toBe(false);
    await writer.remember(sig);

    // A SEPARATE store instance over the same Redis must see it (cross-run dedup).
    const reader = new RedisSeenStore(client as unknown as RedisLike, SEEN_KEY);
    expect(await reader.seen(sig)).toBe(true);
  });
});

describe("LIVE Redis — RedisVectorIndex (FT.CREATE HNSW COSINE)", () => {
  it("creates the index, adds findings, and KNN-searches by cosine (skips if no Redis)", async ({
    skip,
  }) => {
    if (!client) return skip();

    const embedder = new FakeEmbedder(); // deterministic vectors, no Voyage key needed
    const index = new RedisVectorIndex({
      redis: client as unknown as RedisLike,
      indexName: INDEX_NAME,
      prefix: PREFIX,
    });
    await index.ensureIndex();
    // ensureIndex is idempotent — a second call must not throw.
    await index.ensureIndex();

    const original = finding({ id: "live_orig" });
    const unrelated = finding({
      id: "live_other",
      area: "login",
      expected: "Login redirects to dashboard",
      observed: "Login loops back to the login page",
      reproSteps: ["enter credentials", "submit"],
    });

    for (const f of [original, unrelated]) {
      const sig = signature(f);
      const vector = await embedder.embed(embedText(f));
      await index.add({ findingId: f.id, signature: sig, issueId: "iss_" + f.id, vector });
    }

    // Query with the original's exact vector → nearest is itself at cosine ~1.
    const qVector = await embedder.embed(embedText(original));
    const hits = await index.search(qVector, 2);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]!.findingId).toBe("live_orig");
    expect(hits[0]!.score).toBeGreaterThan(0.99);
    expect(hits[0]!.issueId).toBe("iss_live_orig");

    // The full dedup gate over LIVE Redis: exact re-embed is a duplicate.
    const dedup = await findNearDuplicate(index, qVector);
    expect(dedup.isDuplicate).toBe(true);
    expect(dedup.nearest!.findingId).toBe("live_orig");
  });
});
