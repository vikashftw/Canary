/**
 * Shared Redis access for the memory layer.
 *
 * Mirrors the house DI idiom (see `src/sentry/trace-client.ts`,
 * `src/triage/llm.ts`): the concrete client (`node-redis`) never leaks into the
 * stores' public surface. Each store depends on a small *structural* type
 * (`RedisLike`) so tests inject a fake and CI needs no daemon — the same trick
 * Vikash uses with `fetchImpl`.
 *
 * `node-redis` is a real dependency, but it is only ever instantiated inside the
 * env-gated factories (`createSeenStore` / `createVectorIndex`). With no
 * `REDIS_URL` reachable, nothing here is constructed and the binary is never
 * needed — offline/CI stays hermetic.
 */

import { createClient, type RedisClientType } from "redis";

/**
 * The subset of the redis client surface the memory layer uses. `node-redis`'s
 * `RedisClientType` satisfies this; a hand-rolled fake in tests can too. Keeping
 * it structural (not `= RedisClientType`) is what lets CI run without the
 * package's runtime ever connecting.
 */
export interface RedisLike {
  /** SET membership add — used by `RedisSeenStore.remember`. */
  sAdd(key: string, member: string): Promise<number>;
  /** SET membership test — used by `RedisSeenStore.seen`. */
  sIsMember(key: string, member: string): Promise<boolean>;
  /** Raw command escape hatch — used by the vector index (FT.* / HSET). */
  sendCommand(args: Array<string | Buffer>): Promise<unknown>;
  /** HASH write with a field map — used to store a finding's vector + pointers. */
  hSet(key: string, fields: Record<string, string | Buffer>): Promise<number>;
}

/**
 * Lazily build + connect a node-redis client for `url`. Returns a thenable-ish
 * `RedisLike` whose first awaited op triggers the connection. We connect eagerly
 * here (the factory is only called when the caller has decided to go live) and
 * surface connection errors to the caller rather than crashing the process.
 *
 * `error` is swallowed onto a noop listener so a transient blip doesn't throw an
 * unhandled `error` event (node-redis emits these); real failures still reject
 * the awaited command.
 */
export async function connectRedis(url: string): Promise<RedisClientType> {
  const client: RedisClientType = createClient({ url });
  // Prevent unhandled 'error' from crashing the host process; awaited commands
  // still reject on a genuinely dead connection.
  client.on("error", () => {});
  await client.connect();
  return client;
}

/**
 * Best-effort reachability probe used by the env-gated factories: returns the
 * connected client if `url` answers a PING within `timeoutMs`, else null. This is
 * how "live only when REDIS_URL is *reachable*" (the brief) is enforced without
 * letting a down daemon take out the spine — a null result means "fall back to
 * the Fake."
 */
export async function tryConnectRedis(
  url: string,
  timeoutMs = 1500,
): Promise<RedisClientType | null> {
  let client: RedisClientType | null = null;
  try {
    client = createClient({ url });
    client.on("error", () => {});
    const connect = client.connect();
    await withTimeout(connect, timeoutMs);
    await withTimeout(client.ping(), timeoutMs);
    return client;
  } catch {
    if (client) {
      // Detach and drop a half-open client so it can't leak / emit later.
      try {
        await client.disconnect();
      } catch {
        /* already down */
      }
    }
    return null;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`redis timeout after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Pack a JS number[] into the little-endian Float32 buffer Redis vectors expect. */
export function toFloat32Buffer(vec: number[]): Buffer {
  return Buffer.from(new Float32Array(vec).buffer);
}
