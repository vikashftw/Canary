/**
 * Redis Recall — "have we seen this bug before?" Embeds an incoming Finding and
 * k-NN-queries the SAME HNSW index the dedup gate uses, then joins each pointer
 * hit back to its durable record (issue state, area, observed) and, when known,
 * the prior FIX. If the nearest match clears {@link RECALL_THRESHOLD}, it's a
 * known bug — the caller can short-circuit straight to that fix instead of
 * re-triaging from scratch.
 *
 * Pure + dependency-injected: embedder / index / store / resolutions are all
 * passed in, so this runs hermetically offline (Fake* impls) and live (Voyage +
 * RediSearch + Sentry) with no code change. The vector index stores POINTERS
 * only; the canonical record + the fix come from the joined stores.
 */

import type { Finding, Resolution } from "../contracts";
import { type Embedder, embedText } from "./embedder";
import type { FindingStore, IssueState } from "./finding-store";
import {
  type VectorIndex,
  RECALL_K,
  RECALL_THRESHOLD,
  similarityPercent,
} from "./vector-index";

/** One recalled past finding: the pointer hit + its joined durable context. */
export interface SimilarFinding {
  findingId: string;
  issueId: string;
  signature: string;
  /** Cosine similarity clamped to [0, 1]; higher = nearer. */
  similarity: number;
  /** Whole-percent similarity for display (e.g. 92). */
  percent: number;
  /** Joined from the finding store when provided. */
  issueState?: IssueState;
  area?: string;
  observed?: string;
  lastSeen?: string;
  /** The known fix / diagnosis from the prior resolution, when provided. */
  rootCause?: string;
}

export interface RecallResult {
  /** The incoming finding we recalled against. */
  queryFindingId: string;
  /** Nearest past findings, nearest first (≤ k, self excluded). */
  matches: SimilarFinding[];
  /**
   * The nearest match IF it clears the threshold — i.e. "we've seen this bug
   * before, here's the known fix". null when nothing is near enough.
   */
  knownMatch: SimilarFinding | null;
  threshold: number;
}

export interface RecallOptions {
  finding: Finding;
  embedder: Embedder;
  index: VectorIndex;
  /** Optional join: issue state / area / observed / lastSeen, by issueId. */
  store?: FindingStore;
  /** Optional join: the known fix (rootCause) per findingId. */
  resolutions?: Map<string, Resolution>;
  /** How many neighbours to recall (default {@link RECALL_K}). */
  k?: number;
  /** "Known bug" cutoff (default {@link RECALL_THRESHOLD}). */
  threshold?: number;
}

/**
 * Recall the k nearest past findings to `finding` and join their durable context
 * + known fixes. Excludes the query finding itself (so re-recalling an already-
 * indexed finding never matches itself).
 */
export async function recallSimilar(opts: RecallOptions): Promise<RecallResult> {
  const k = opts.k ?? RECALL_K;
  const threshold = opts.threshold ?? RECALL_THRESHOLD;

  const vector = await opts.embedder.embed(embedText(opts.finding));
  // Over-fetch by one so excluding a possible self-hit still yields up to k.
  const hits = (await opts.index.search(vector, k + 1)).filter(
    (h) => h.findingId !== opts.finding.id,
  );

  // Optional joins, indexed for O(1) lookup.
  const history = opts.store ? await opts.store.history() : [];
  const byIssue = new Map(history.map((r) => [r.issueId, r]));

  const matches: SimilarFinding[] = hits.slice(0, k).map((h) => {
    const rec = byIssue.get(h.issueId);
    const res = opts.resolutions?.get(h.findingId);
    const similarity = Math.max(0, Math.min(1, h.score));
    return {
      findingId: h.findingId,
      issueId: h.issueId,
      signature: h.signature,
      similarity,
      percent: similarityPercent(h.score),
      ...(rec?.issueState ? { issueState: rec.issueState } : {}),
      ...(rec?.area ? { area: rec.area } : {}),
      ...(rec?.observed ? { observed: rec.observed } : {}),
      ...(rec?.lastSeen ? { lastSeen: rec.lastSeen } : {}),
      ...(res?.rootCause ? { rootCause: res.rootCause } : {}),
    };
  });

  const top = matches[0] ?? null;
  const knownMatch = top && top.similarity >= threshold ? top : null;
  return { queryFindingId: opts.finding.id, matches, knownMatch, threshold };
}
