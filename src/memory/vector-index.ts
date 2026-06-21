/**
 * `VectorIndex` — semantic dedup + clustering over Findings (the Redis "beyond
 * caching" centerpiece; design §2c). This is the one query neither Sentry nor a
 * `Set` can serve: k-nearest findings by cosine similarity.
 *
 * Pointers ONLY. The payload is `{ findingId, signature, issueId }` — never the
 * canonical Finding. The canonical record lives in Sentry (the §1 seam, enforced
 * by the type). Lose Redis → FLUSHDB + replay findings to rebuild; lose nothing
 * durable.
 *
 * Two impls, same DI shape as the rest of the layer:
 *  - `FakeVectorIndex` — in-RAM brute-force cosine over the indexed set. Offline,
 *    deterministic, enough to demo + test the miner / dedup math with no daemon.
 *  - `RedisVectorIndex` — RediSearch `FT.CREATE … VECTOR HNSW COSINE DIM 1024`
 *    over HASH docs; `FT.SEARCH … =>[KNN k @vec $q]`. Pointers stored as TAG
 *    fields alongside the vector. Live behind `REDIS_URL`.
 */

import { type RedisLike, toFloat32Buffer, sharedRedis } from "./redis-client";
import { EMBED_DIM } from "./embedder";

/** The pointer payload + vector stored per finding. NO canonical data. */
export interface VectorRecord {
  findingId: string;
  signature: string;
  /** Sentry issue id this finding rolls up into (the durable record's address). */
  issueId: string;
  vector: number[];
}

/** A KNN hit: a pointer back to the durable record + its cosine similarity. */
export interface VectorHit {
  findingId: string;
  signature: string;
  issueId: string;
  /** Cosine similarity in [-1, 1]; 1 == identical direction. Higher = nearer. */
  score: number;
}

export interface VectorIndex {
  /** Index a finding's embedding with its pointer payload (idempotent on findingId). */
  add(rec: VectorRecord): Promise<void>;
  /** k nearest indexed findings by cosine similarity — the query Sentry can't serve. */
  search(vector: number[], k: number): Promise<VectorHit[]>;
}

/* ------------------------------------------------------------------ *
 * Dedup gate — KNN-1 + cosine >= threshold (lanes/redis-spike.md §3b).
 * ------------------------------------------------------------------ */

/**
 * Default cosine-similarity duplicate threshold. Per the spike: true-duplicate
 * findings scored ~0.99, unrelated ~0.18–0.25 on real Voyage vectors, so the gap
 * is wide. 0.93 is the agreed starting point (tune on ~20 real findings —
 * OPEN ITEM for Prajit, see spike §"Open items").
 */
export const DEDUP_THRESHOLD = 0.93;

export interface NearDup {
  isDuplicate: boolean;
  /** The nearest existing finding, or null if the index is empty. */
  nearest: VectorHit | null;
  threshold: number;
}

/**
 * Semantic dedup: is `vector` a near-duplicate of something already indexed?
 * KNN top-1; duplicate iff the nearest cosine similarity >= `threshold`. Catches
 * reworded instances of the same bug that the exact `signature()` would miss.
 */
export async function findNearDuplicate(
  index: VectorIndex,
  vector: number[],
  threshold: number = DEDUP_THRESHOLD,
): Promise<NearDup> {
  const [nearest = null] = await index.search(vector, 1);
  return {
    nearest,
    threshold,
    isDuplicate: nearest !== null && nearest.score >= threshold,
  };
}

/** Plain cosine similarity of two equal-length vectors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const av = a[i]!;
    const bv = b[i]!;
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/* ------------------------------------------------------------------ *
 * Recall — "have we seen this bug before?" k-NN over the SAME index.
 * Dedup (above) asks "is this an exact dup, suppress it?"; recall asks
 * "what are the nearest PAST findings, so the judge can reuse their fix?"
 * ------------------------------------------------------------------ */

/** Default number of nearest past findings to recall. */
export const RECALL_K = 3;

/**
 * Recall match threshold: a nearest cosine >= this means "we've effectively seen
 * this bug before" → surface (and offer to short-circuit to) the known fix.
 * Looser than {@link DEDUP_THRESHOLD} (0.93) because recall WANTS reworded-but-
 * related prior bugs, not only exact duplicates.
 */
export const RECALL_THRESHOLD = 0.9;

/** Cosine in [-1, 1] → a whole-percent similarity in [0, 100] for display. */
export function similarityPercent(score: number): number {
  return Math.round(Math.max(0, Math.min(1, score)) * 100);
}

/* ------------------------------------------------------------------ *
 * Fake — in-RAM brute-force cosine. Offline, deterministic, miner-demo-able.
 * ------------------------------------------------------------------ */

export class FakeVectorIndex implements VectorIndex {
  private readonly records = new Map<string, VectorRecord>();

  async add(rec: VectorRecord): Promise<void> {
    this.records.set(rec.findingId, { ...rec, vector: [...rec.vector] });
  }

  async search(vector: number[], k: number): Promise<VectorHit[]> {
    const hits: VectorHit[] = [];
    for (const rec of this.records.values()) {
      hits.push({
        findingId: rec.findingId,
        signature: rec.signature,
        issueId: rec.issueId,
        score: cosineSimilarity(vector, rec.vector),
      });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, Math.max(0, k));
  }

  /** Test/introspection helper — number of indexed findings. */
  size(): number {
    return this.records.size;
  }
}

/* ------------------------------------------------------------------ *
 * Live — RediSearch HNSW vector index over HASH docs.
 * ------------------------------------------------------------------ */

export interface RedisVectorIndexOptions {
  redis: RedisLike;
  /** Index name (default `idx:findings`). */
  indexName?: string;
  /** HASH key prefix (default `finding:`). */
  prefix?: string;
  /** Vector dimensionality (default EMBED_DIM = 1024). */
  dim?: number;
}

/**
 * RediSearch-backed vector index. Call `ensureIndex()` once at boot (idempotent —
 * swallows "Index already exists"). HASH docs at `<prefix><findingId>` hold the
 * Float32 `vector` plus `findingId`/`signature`/`issueId` TAG pointers.
 */
export class RedisVectorIndex implements VectorIndex {
  private readonly redis: RedisLike;
  private readonly indexName: string;
  private readonly prefix: string;
  private readonly dim: number;
  private indexReady = false;

  constructor(opts: RedisVectorIndexOptions) {
    this.redis = opts.redis;
    this.indexName = opts.indexName ?? "idx:findings";
    this.prefix = opts.prefix ?? "finding:";
    this.dim = opts.dim ?? EMBED_DIM;
  }

  /**
   * Create the RediSearch index if absent. Idempotent: a second call (or a
   * pre-existing index from a prior run) is a no-op. Must run before add/search.
   */
  async ensureIndex(): Promise<void> {
    if (this.indexReady) return;
    try {
      await this.redis.sendCommand([
        "FT.CREATE",
        this.indexName,
        "ON",
        "HASH",
        "PREFIX",
        "1",
        this.prefix,
        "SCHEMA",
        "findingId",
        "TAG",
        "signature",
        "TAG",
        "issueId",
        "TAG",
        "vector",
        "VECTOR",
        "HNSW",
        "6",
        "TYPE",
        "FLOAT32",
        "DIM",
        String(this.dim),
        "DISTANCE_METRIC",
        "COSINE",
      ]);
    } catch (e) {
      // "Index already exists" is the expected idempotent case; rethrow anything else.
      const msg = e instanceof Error ? e.message : String(e);
      if (!/already exists/i.test(msg)) throw e;
    }
    this.indexReady = true;
  }

  async add(rec: VectorRecord): Promise<void> {
    await this.ensureIndex();
    await this.redis.hSet(`${this.prefix}${rec.findingId}`, {
      findingId: rec.findingId,
      signature: rec.signature,
      issueId: rec.issueId,
      vector: toFloat32Buffer(rec.vector),
    });
  }

  async search(vector: number[], k: number): Promise<VectorHit[]> {
    await this.ensureIndex();
    const raw = await this.redis.sendCommand([
      "FT.SEARCH",
      this.indexName,
      `*=>[KNN ${k} @vector $q AS dist]`,
      "PARAMS",
      "2",
      "q",
      toFloat32Buffer(vector),
      "RETURN",
      "4",
      "dist",
      "findingId",
      "signature",
      "issueId",
      "SORTBY",
      "dist",
      "DIALECT",
      "2",
    ]);
    return parseFtSearch(raw);
  }
}

/**
 * Parse an `FT.SEARCH` reply (RESP2 array form) into VectorHits. The reply is
 * `[total, key1, [f1, v1, f2, v2, …], key2, [...], …]`. COSINE `dist` ∈ [0,2];
 * similarity = 1 - dist.
 */
export function parseFtSearch(raw: unknown): VectorHit[] {
  if (!Array.isArray(raw)) return [];
  const hits: VectorHit[] = [];
  // raw[0] is the total count; pairs follow as (docKey, fieldsArray).
  for (let i = 1; i + 1 < raw.length; i += 2) {
    const fields = raw[i + 1];
    const map = fieldArrayToMap(fields);
    const dist = Number(map.dist ?? "NaN");
    hits.push({
      findingId: map.findingId ?? "",
      signature: map.signature ?? "",
      issueId: map.issueId ?? "",
      score: Number.isNaN(dist) ? 0 : 1 - dist,
    });
  }
  return hits;
}

function fieldArrayToMap(fields: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(fields)) return out;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const key = bufToStr(fields[i]);
    const val = bufToStr(fields[i + 1]);
    if (key) out[key] = val;
  }
  return out;
}

function bufToStr(v: unknown): string {
  if (typeof v === "string") return v;
  if (v instanceof Buffer) return v.toString("utf8");
  if (v == null) return "";
  return String(v);
}

/* ------------------------------------------------------------------ *
 * Factory — live RediSearch iff REDIS_URL reachable, else the Fake.
 * ------------------------------------------------------------------ */

export interface CreateVectorIndexOptions {
  env?: NodeJS.ProcessEnv;
  /** Inject a client (real or fake) to bypass env/connection — used by tests. */
  redis?: RedisLike;
  indexName?: string;
  prefix?: string;
  dim?: number;
  timeoutMs?: number;
}

/**
 * Returns a `RedisVectorIndex` iff a client is injected OR `REDIS_URL`
 * (default `redis://localhost:6379`) is reachable; otherwise a `FakeVectorIndex`
 * (in-RAM brute-force cosine — enough to demo the miner offline). Mirrors
 * `createSeenStore`: a down daemon degrades gracefully, never breaks the spine.
 */
export async function createVectorIndex(
  opts: CreateVectorIndexOptions = {},
): Promise<VectorIndex> {
  const env = opts.env ?? process.env;
  if (opts.redis) {
    return new RedisVectorIndex({
      redis: opts.redis,
      indexName: opts.indexName,
      prefix: opts.prefix,
      dim: opts.dim,
    });
  }
  if (env.REDIS_URL !== undefined) {
    const url = env.REDIS_URL || "redis://localhost:6379";
    // Pooled, shared client (same as createSeenStore) — no per-call leak.
    const client = await sharedRedis(url, opts.timeoutMs);
    if (client) {
      return new RedisVectorIndex({
        redis: client as unknown as RedisLike,
        indexName: opts.indexName,
        prefix: opts.prefix,
        dim: opts.dim,
      });
    }
  }
  return new FakeVectorIndex();
}
