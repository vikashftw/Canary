import { describe, it, expect } from "vitest";
import type { RedisClientType } from "redis";

import { sharedRedis } from "../src/memory/redis-client";

// A minimal stand-in for a connected client (only `.on` is touched by the pool).
const fakeClient = () => ({ on: () => {} }) as unknown as RedisClientType;

describe("sharedRedis — connection pool of one (fixes the per-request leak)", () => {
  it("connects once per URL and reuses the client across calls", async () => {
    let connects = 0;
    const client = fakeClient();
    const connect = async () => {
      connects++;
      return client;
    };
    const url = "redis://pool-test-reuse:6379";

    const a = await sharedRedis(url, 100, connect);
    const b = await sharedRedis(url, 100, connect);

    expect(a).toBe(client);
    expect(b).toBe(a); // reused, not reconnected
    expect(connects).toBe(1); // one connection for many calls → no leak
  });

  it("shares a single in-flight connect among concurrent first-callers", async () => {
    let connects = 0;
    const client = fakeClient();
    const connect = async () => {
      connects++;
      await Promise.resolve(); // make the connect genuinely async
      return client;
    };
    const url = "redis://pool-test-concurrent:6379";

    const [a, b] = await Promise.all([sharedRedis(url, 100, connect), sharedRedis(url, 100, connect)]);

    expect(a).toBe(b);
    expect(connects).toBe(1); // both concurrent callers shared one connect
  });

  it("does NOT cache an unreachable miss — retries next time", async () => {
    let connects = 0;
    const connect = async () => {
      connects++;
      return null;
    };
    const url = "redis://pool-test-miss:6379";

    expect(await sharedRedis(url, 100, connect)).toBeNull();
    expect(await sharedRedis(url, 100, connect)).toBeNull();
    expect(connects).toBe(2); // a down daemon isn't cached, so it can recover later
  });

  it("does NOT cache a thrown connect — degrades to null and retries", async () => {
    let connects = 0;
    const connect = async () => {
      connects++;
      throw new Error("boom");
    };
    const url = "redis://pool-test-throw:6379";

    expect(await sharedRedis(url, 100, connect)).toBeNull(); // throw → degrade, don't reject
    expect(await sharedRedis(url, 100, connect)).toBeNull();
    expect(connects).toBe(2);
  });

  it("keys the pool by URL — different URLs get distinct clients (not memoized globally)", async () => {
    let connects = 0;
    const clients = [fakeClient(), fakeClient()];
    const connect = async () => clients[connects++]!;

    const a = await sharedRedis("redis://pool-test-url-a:6379", 100, connect);
    const b = await sharedRedis("redis://pool-test-url-b:6379", 100, connect);

    expect(a).not.toBe(b); // one client PER URL — not a single global client
    expect(connects).toBe(2);
  });
});
