/**
 * `Embedder` — text → vector, the input to the semantic dedup / clustering index.
 *
 * Two impls, same house DI shape as `src/triage/llm.ts`:
 *  - `FakeEmbedder` — deterministic hash-bucketed pseudo-vector. No network,
 *    reproducible across runs, so CI + the demo never depend on an API. Crucially
 *    it is *similarity-preserving enough* to test the dedup gate: identical text
 *    → identical vector (cosine 1.0); shared tokens → higher cosine than disjoint
 *    text. (It is NOT a real semantic model — it's the offline stand-in, mirroring
 *    `FakeLLMClient`.)
 *  - `VoyageEmbedder` — live Voyage AI `voyage-3.5` via raw `fetch` (no SDK dep),
 *    injectable `fetchImpl`, `AbortSignal.timeout`. Anthropic ships no embeddings
 *    API and officially recommends Voyage; default output dim is 1024 (= the
 *    Redis index `DIM`). Gated on `VOYAGE_API_KEY`.
 */

import { createHash } from "node:crypto";
import type { Finding } from "../contracts";

/** Output dimensionality. Voyage `voyage-3.5` default = 1024 (= Redis index DIM). */
export const EMBED_DIM = 1024;

/** Voyage's recommended general-purpose model (see lanes/redis-spike.md §5). */
export const DEFAULT_EMBED_MODEL = "voyage-3.5";

export interface Embedder {
  /** Embed one text into a fixed-length vector (length === EMBED_DIM). */
  embed(text: string): Promise<number[]>;
}

/**
 * The detection text the index embeds — the SAME fields `signature()` reads
 * (area / expected / observed / repro), so the vector neighbours the dedup key.
 * Exported so the engine embeds findings identically on the write + query paths.
 */
export function embedText(f: Finding): string {
  return `${f.area}\n${f.expected}\n${f.observed}\n${f.reproSteps.join(" ")}`;
}

/* ------------------------------------------------------------------ *
 * Fake — offline, deterministic, similarity-preserving (token bag-of-hashes).
 * ------------------------------------------------------------------ */

/**
 * Deterministic embedder for CI/demo. Builds an L2-normalized bag-of-token-hashes
 * vector: each normalized token is hashed to a bucket and accumulated. So:
 *   - identical text → identical vector (cosine 1.0),
 *   - text sharing tokens → positive cosine that rises with overlap,
 *   - fully disjoint text → ~0 cosine.
 * Enough to exercise + test the KNN-1 + cosine>=0.93 dedup gate without a network.
 */
export class FakeEmbedder implements Embedder {
  constructor(private readonly dim: number = EMBED_DIM) {}

  async embed(text: string): Promise<number[]> {
    const vec = new Float64Array(this.dim);
    const tokens = text
      .toLowerCase()
      .split(/[^a-z0-9.]+/)
      .filter((t) => t.length > 0);
    for (const tok of tokens) {
      const h = createHash("sha256").update(tok).digest();
      // Two independent buckets per token + a sign bit → spreads mass, avoids
      // every token landing positive in one slot (which would make all vectors
      // near-parallel and break the threshold test).
      const b1 = h.readUInt32BE(0) % this.dim;
      const b2 = h.readUInt32BE(4) % this.dim;
      const sign = (h[8]! & 1) === 0 ? 1 : -1;
      vec[b1]! += sign;
      vec[b2]! += sign * 0.5;
    }
    return l2normalize(vec);
  }
}

function l2normalize(vec: Float64Array): number[] {
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm);
  const out = new Array<number>(vec.length);
  if (norm === 0) {
    // Degenerate (empty text): return a deterministic unit vector so cosine is
    // defined and two empty texts still match.
    out.fill(0);
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < vec.length; i++) out[i] = vec[i]! / norm;
  return out;
}

/* ------------------------------------------------------------------ *
 * Live — Voyage AI embeddings (raw fetch, no SDK dep).
 * ------------------------------------------------------------------ */

export interface VoyageOptions {
  apiKey: string;
  /** Defaults to voyage-3.5. */
  model?: string;
  /** Defaults to https://api.voyageai.com */
  baseUrl?: string;
  /** Abort after this many ms (default 15000) so the index build never hangs. */
  timeoutMs?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export class VoyageEmbedder implements Embedder {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: VoyageOptions) {
    this.baseUrl = (opts.baseUrl ?? "https://api.voyageai.com").replace(/\/$/, "");
    this.model = opts.model ?? DEFAULT_EMBED_MODEL;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async embed(text: string): Promise<number[]> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.opts.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: this.model, input: text }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
    });

    if (!res.ok) {
      // Never echo the API key.
      const detail = await res.text().catch(() => "");
      throw new Error(`Voyage embeddings ${res.status}: ${detail.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      data?: Array<{ embedding?: number[] }>;
    };
    const embedding = data.data?.[0]?.embedding;
    if (!Array.isArray(embedding)) {
      throw new Error("Voyage embeddings: missing data[0].embedding in response");
    }
    return embedding;
  }
}

/* ------------------------------------------------------------------ *
 * Factory — live when VOYAGE_API_KEY is set, else the deterministic Fake.
 * ------------------------------------------------------------------ */

export interface CreateEmbedderOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** Fake vector dim when falling back (default EMBED_DIM). */
  dim?: number;
}

/**
 * Returns a `VoyageEmbedder` iff `VOYAGE_API_KEY` is set; otherwise a
 * `FakeEmbedder` (deterministic, offline). Unlike the LLM factory we never
 * return null — the index always needs *some* embedder, and the Fake is a valid
 * offline one (the vector half degrades to deterministic pseudo-vectors, not
 * "no vectors").
 */
export function createEmbedder(opts: CreateEmbedderOptions = {}): Embedder {
  const env = opts.env ?? process.env;
  const apiKey = env.VOYAGE_API_KEY;
  if (apiKey) {
    return new VoyageEmbedder({
      apiKey,
      model: env.VOYAGE_MODEL,
      baseUrl: env.VOYAGE_BASE_URL,
      fetchImpl: opts.fetchImpl,
    });
  }
  return new FakeEmbedder(opts.dim ?? EMBED_DIM);
}
