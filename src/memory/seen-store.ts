/**
 * `RedisSeenStore` — the live, cross-run dedup backing for Vikash's FROZEN
 * `SeenStore` interface (no contract change; see `src/contracts/seen.ts`).
 *
 * The seam already exists: triage calls `seen(sig)` before working a Finding,
 * and the contract's own doc-comment says "the durable backing store is Prajit's
 * memory layer." `InMemorySeenStore` (Vikash's, re-exported here) stays the
 * default/Fake; `RedisSeenStore` is the live swap, a Redis SET keyed on the
 * signature. Dependency points ONE way: memory → contracts, never back.
 */

import type { SeenStore } from "../contracts";
import { InMemorySeenStore } from "../contracts";
import {
  type RedisLike,
  sharedRedis,
} from "./redis-client";

/** Default Redis SET key holding every worked signature. */
export const SEEN_KEY = "bh:seen";

/**
 * Live impl: Redis SET membership on the signature. Satisfies `SeenStore` 1:1
 * (async, which the interface already tolerates). Persists across runs so
 * re-running the swarm doesn't re-file the same bug — the dedup-at-scale story.
 */
export class RedisSeenStore implements SeenStore {
  constructor(
    private readonly redis: RedisLike,
    private readonly key: string = SEEN_KEY,
  ) {}

  async seen(sig: string): Promise<boolean> {
    return this.redis.sIsMember(this.key, sig);
  }

  async remember(sig: string): Promise<void> {
    await this.redis.sAdd(this.key, sig);
  }
}

/* ------------------------------------------------------------------ *
 * Factory — Vikash's exact pattern: live iff configured + reachable,
 * else his InMemorySeenStore (offline / CI / demo-spine default).
 * ------------------------------------------------------------------ */

export interface CreateSeenStoreOptions {
  env?: NodeJS.ProcessEnv;
  /** Inject a client (real or fake) to bypass env/connection — used by tests. */
  redis?: RedisLike;
  /** Override the SET key (default `bh:seen`). */
  key?: string;
  /** Reachability probe budget; default 1500ms. */
  timeoutMs?: number;
}

/**
 * Returns a `RedisSeenStore` iff a client is injected OR `REDIS_URL`
 * (default `redis://localhost:6379`) is *reachable*; otherwise the in-memory
 * fallback. "Reachable" — not merely "set" — so a down daemon at showtime
 * degrades to `InMemorySeenStore` instead of taking out the must-not-fail spine.
 *
 * Note: when `env.REDIS_URL` is explicitly set we treat live-Redis as requested
 * and probe `localhost:6379` by default; when it is *unset* we stay offline (CI
 * default) and never touch the network.
 */
export async function createSeenStore(
  opts: CreateSeenStoreOptions = {},
): Promise<SeenStore> {
  const env = opts.env ?? process.env;
  if (opts.redis) return new RedisSeenStore(opts.redis, opts.key);

  if (env.REDIS_URL !== undefined) {
    const url = env.REDIS_URL || "redis://localhost:6379";
    // SHARED, pooled connection: per-request callers (the dashboard's runEngine on
    // every "Run demo") reuse ONE client instead of leaking a new one each call.
    const client = await sharedRedis(url, opts.timeoutMs);
    if (client) return new RedisSeenStore(client as unknown as RedisLike, opts.key);
  }
  return new InMemorySeenStore();
}

// Re-export the Fake so callers can grab the whole seen-store surface from
// `src/memory` without reaching into contracts (the Fake *is* the contract's).
export { InMemorySeenStore } from "../contracts";
export type { SeenStore } from "../contracts";
