/**
 * Bloodhound memory / persistence layer (Prajit's lane). The agent's memory:
 *
 *  - `SeenStore`     — hot exact-match dedup (Vikash's frozen contract; Redis or
 *                      in-memory). Live behind `REDIS_URL`.
 *  - `FindingStore`  — durable narrative + regression state (Sentry). Live behind
 *                      `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` + a project.
 *  - `VectorIndex` + `Embedder` — semantic dedup + clustering (Redis vector
 *                      search + Voyage `voyage-3.5`). Live behind `REDIS_URL` /
 *                      `VOYAGE_API_KEY`.
 *
 * Redis stores POINTERS (signature / findingId / issueId) + vectors that *point
 * at* Sentry — never the canonical payload. Every external dep is behind an
 * interface with a `Fake*` impl; live impls activate only when their env vars are
 * present (and, for Redis, only when the daemon is reachable). Offline/CI runs
 * fully hermetic with no daemon and no keys. Imports the frozen contracts
 * one-way; nothing here is imported back by the engine.
 */

/* --- Redis access (structural client + connectors) ----------------- */
export type { RedisLike } from "./redis-client";
export { connectRedis, tryConnectRedis, toFloat32Buffer } from "./redis-client";

/* --- Seen store (exact dedup) -------------------------------------- */
export type { SeenStore, CreateSeenStoreOptions } from "./seen-store";
export { RedisSeenStore, InMemorySeenStore, createSeenStore, SEEN_KEY } from "./seen-store";

/* --- Finding store (durable history + regression) ------------------ */
export type {
  FindingStore,
  MemoryRecord,
  IssueState,
  RootCausePin,
  SentryFindingStoreOptions,
  CreateFindingStoreOptions,
} from "./finding-store";
export {
  FakeFindingStore,
  SentryFindingStore,
  createFindingStore,
  formatRootCauseNote,
  issueIdForSignature,
  mapSentryIssues,
  parseDsn,
} from "./finding-store";

/* --- Embedder (text → vector) -------------------------------------- */
export type { Embedder, VoyageOptions, CreateEmbedderOptions } from "./embedder";
export {
  FakeEmbedder,
  VoyageEmbedder,
  createEmbedder,
  embedText,
  EMBED_DIM,
  DEFAULT_EMBED_MODEL,
} from "./embedder";

/* --- Vector index (semantic dedup + clustering) -------------------- */
export type {
  VectorIndex,
  VectorRecord,
  VectorHit,
  NearDup,
  RedisVectorIndexOptions,
  CreateVectorIndexOptions,
} from "./vector-index";
export {
  FakeVectorIndex,
  RedisVectorIndex,
  createVectorIndex,
  findNearDuplicate,
  cosineSimilarity,
  parseFtSearch,
  similarityPercent,
  DEDUP_THRESHOLD,
  RECALL_K,
  RECALL_THRESHOLD,
} from "./vector-index";

/* --- Redis Recall (k-NN "have we seen this bug?") ------------------ */
export type {
  SimilarFinding,
  RecallResult,
  RecallOptions,
} from "./similar-findings";
export { recallSimilar } from "./similar-findings";
