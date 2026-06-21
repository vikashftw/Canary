import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import type { Finding, Resolution } from "../src/contracts";
import { signature, InMemorySeenStore } from "../src/contracts";
import {
  RedisSeenStore,
  createSeenStore,
  SEEN_KEY,
  type RedisLike,
  FakeFindingStore,
  SentryFindingStore,
  createFindingStore,
  issueIdForSignature,
  FakeEmbedder,
  VoyageEmbedder,
  createEmbedder,
  embedText,
  EMBED_DIM,
} from "../src/memory/index";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureFinding = join(here, "..", "fixtures", "sample-finding.json");

function finding(over: Partial<Finding> = {}): Finding {
  return {
    id: "find_test_1",
    timestamp: "2026-06-21T10:00:00Z",
    source: "browser-agent",
    area: "checkout",
    expected: "Total for 2x $10 item == $20",
    observed: "Total shows $10",
    reproSteps: ["add item A", "add item A again", "open cart"],
    ...over,
  };
}

function resolution(over: Partial<Resolution> = {}): Resolution {
  return {
    findingId: "find_test_1",
    confirmed: true,
    rootCause: "qty not multiplied into line total",
    fixDiff: "--- a\n+++ b\n",
    regressionTestPath: "tests/checkout_total.spec.ts",
    verified: true,
    status: "fixed",
    ...over,
  };
}

/* ----- a tiny in-memory RedisLike stand-in for the SET path ------- */
class FakeRedisSet implements RedisLike {
  readonly sets = new Map<string, Set<string>>();
  async sAdd(key: string, member: string): Promise<number> {
    const s = this.sets.get(key) ?? new Set<string>();
    const had = s.has(member);
    s.add(member);
    this.sets.set(key, s);
    return had ? 0 : 1;
  }
  async sIsMember(key: string, member: string): Promise<boolean> {
    return this.sets.get(key)?.has(member) ?? false;
  }
  async sendCommand(): Promise<unknown> {
    throw new Error("not used in SET tests");
  }
  async hSet(): Promise<number> {
    throw new Error("not used in SET tests");
  }
}

/* ================================================================= */
describe("RedisSeenStore (injected fake redis)", () => {
  it("remembers + reports a signature as seen via SET membership", async () => {
    const redis = new FakeRedisSet();
    const store = new RedisSeenStore(redis);
    const sig = signature(finding());

    expect(await store.seen(sig)).toBe(false);
    await store.remember(sig);
    expect(await store.seen(sig)).toBe(true);
    // wrote to the default key
    expect(redis.sets.get(SEEN_KEY)?.has(sig)).toBe(true);
  });

  it("is idempotent on repeated remember()", async () => {
    const redis = new FakeRedisSet();
    const store = new RedisSeenStore(redis);
    await store.remember("sig_x");
    await store.remember("sig_x");
    expect(redis.sets.get(SEEN_KEY)?.size).toBe(1);
  });
});

describe("createSeenStore factory", () => {
  it("returns InMemorySeenStore when REDIS_URL is unset (offline/CI default)", async () => {
    const store = await createSeenStore({ env: {} as NodeJS.ProcessEnv });
    expect(store).toBeInstanceOf(InMemorySeenStore);
  });

  it("returns RedisSeenStore when a client is injected (no env needed)", async () => {
    const store = await createSeenStore({ redis: new FakeRedisSet() });
    expect(store).toBeInstanceOf(RedisSeenStore);
  });

  it("falls back to InMemory when REDIS_URL points nowhere reachable", async () => {
    // Unroutable port → tryConnectRedis returns null fast, factory degrades.
    const store = await createSeenStore({
      env: { REDIS_URL: "redis://127.0.0.1:6399" } as NodeJS.ProcessEnv,
      timeoutMs: 300,
    });
    expect(store).toBeInstanceOf(InMemorySeenStore);
  });
});

/* ================================================================= */
describe("FakeFindingStore — regression state machine", () => {
  it("records a finding as an unresolved issue keyed by signature", async () => {
    const store = new FakeFindingStore();
    const f = finding();
    const sig = signature(f);
    const { issueId } = await store.recordFinding(f);
    expect(issueId).toBe(issueIdForSignature(sig));
    expect(store.issueState(sig)).toBe("unresolved");

    const [rec] = await store.history();
    expect(rec!.issueState).toBe("unresolved");
    expect(rec!.area).toBe("checkout");
    expect(rec!.signature).toBe(sig);
  });

  it("resolves the issue on a verified fix", async () => {
    const store = new FakeFindingStore();
    const f = finding();
    const sig = signature(f);
    await store.recordFinding(f);
    await store.recordResolution(resolution({ findingId: f.id }));
    expect(store.issueState(sig)).toBe("resolved");
    const [rec] = await store.history();
    expect(rec!.status).toBe("fixed");
    expect(rec!.verified).toBe(true);
  });

  it("does NOT resolve on an unverified or non-fixed resolution", async () => {
    const store = new FakeFindingStore();
    const f = finding();
    const sig = signature(f);
    await store.recordFinding(f);
    await store.recordResolution(resolution({ findingId: f.id, verified: false }));
    expect(store.issueState(sig)).toBe("unresolved");
    await store.recordResolution(
      resolution({ findingId: f.id, status: "needs-human", verified: true }),
    );
    expect(store.issueState(sig)).toBe("unresolved");
  });

  it("flips resolved → regressed when the same signature recurs (the demo beat)", async () => {
    const store = new FakeFindingStore();
    const f = finding();
    const sig = signature(f);

    await store.recordFinding(f);
    await store.recordResolution(resolution({ findingId: f.id }));
    expect(store.issueState(sig)).toBe("resolved");

    // Same bug seen again later (new finding id, SAME signature) → regressed.
    await store.recordFinding(finding({ id: "find_test_2", timestamp: "2026-06-22T09:00:00Z" }));
    expect(store.issueState(sig)).toBe("regressed");
    expect(store.regressionCount(sig)).toBe(1);

    const [rec] = await store.history();
    expect(rec!.issueState).toBe("regressed");
    expect(rec!.lastSeen).toBe("2026-06-22T09:00:00Z");
  });

  it("collapses many instances of one bug onto ONE issue (fingerprint = signature)", async () => {
    const store = new FakeFindingStore();
    const a = await store.recordFinding(finding({ id: "f1" }));
    const b = await store.recordFinding(finding({ id: "f2" }));
    expect(a.issueId).toBe(b.issueId);
    expect(await store.history()).toHaveLength(1);
  });

  it("filters + limits history by area", async () => {
    const store = new FakeFindingStore();
    await store.recordFinding(finding({ id: "f1", area: "checkout" }));
    await store.recordFinding(finding({ id: "f2", area: "search", expected: "x", observed: "y" }));
    const checkout = await store.history({ area: "checkout" });
    expect(checkout).toHaveLength(1);
    expect(checkout[0]!.area).toBe("checkout");
    expect(await store.history({ limit: 1 })).toHaveLength(1);
  });

  it("seeds from a fixture Finding file", async () => {
    const store = FakeFindingStore.fromFixtureFinding(fixtureFinding);
    const hist = await store.history();
    expect(hist).toHaveLength(1);
    expect(hist[0]!.area).toBe("checkout");
    expect(hist[0]!.issueState).toBe("unresolved");
  });
});

describe("createFindingStore factory", () => {
  it("returns FakeFindingStore with no Sentry env", () => {
    const store = createFindingStore({ env: {} as NodeJS.ProcessEnv });
    expect(store).toBeInstanceOf(FakeFindingStore);
  });

  it("returns SentryFindingStore when token + org + project present", () => {
    const store = createFindingStore({
      env: {
        SENTRY_AUTH_TOKEN: "t",
        SENTRY_ORG: "o",
        SENTRY_PROJECT_SLUG: "p",
      } as NodeJS.ProcessEnv,
    });
    expect(store).toBeInstanceOf(SentryFindingStore);
  });

  it("stays Fake when org/project is missing even if a token is set", () => {
    const store = createFindingStore({
      env: { SENTRY_AUTH_TOKEN: "t" } as NodeJS.ProcessEnv,
    });
    expect(store).toBeInstanceOf(FakeFindingStore);
  });
});

/* ================================================================= */
describe("FakeEmbedder — deterministic, similarity-preserving", () => {
  it("produces a fixed-length, deterministic, unit-norm vector", async () => {
    const e = new FakeEmbedder();
    const v1 = await e.embed("hello world");
    const v2 = await e.embed("hello world");
    expect(v1).toHaveLength(EMBED_DIM);
    expect(v1).toEqual(v2); // deterministic
    const norm = Math.sqrt(v1.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 6);
  });

  it("identical text → cosine 1.0; shared tokens > disjoint", async () => {
    const e = new FakeEmbedder();
    const cos = (a: number[], b: number[]) =>
      a.reduce((s, x, i) => s + x * b[i]!, 0); // both unit-norm → dot == cosine

    const base = await e.embed("checkout total wrong for two items");
    const same = await e.embed("checkout total wrong for two items");
    const overlap = await e.embed("checkout total broken for two items");
    const disjoint = await e.embed("login page redirect loops forever");

    expect(cos(base, same)).toBeCloseTo(1, 6);
    expect(cos(base, overlap)).toBeGreaterThan(cos(base, disjoint));
    expect(cos(base, disjoint)).toBeLessThan(0.5);
  });

  it("handles empty text without NaN", async () => {
    const v = await new FakeEmbedder().embed("");
    expect(v).toHaveLength(EMBED_DIM);
    expect(v.some(Number.isNaN)).toBe(false);
  });
});

describe("embedText", () => {
  it("includes the same fields signature() reads (area/expected/observed/repro)", () => {
    const t = embedText(finding());
    expect(t).toContain("checkout");
    expect(t).toContain("Total for 2x $10 item == $20");
    expect(t).toContain("Total shows $10");
    expect(t).toContain("open cart");
  });
});

describe("createEmbedder factory", () => {
  it("returns FakeEmbedder with no VOYAGE_API_KEY", () => {
    expect(createEmbedder({ env: {} as NodeJS.ProcessEnv })).toBeInstanceOf(FakeEmbedder);
  });

  it("returns VoyageEmbedder when VOYAGE_API_KEY is set", () => {
    const e = createEmbedder({ env: { VOYAGE_API_KEY: "vk" } as NodeJS.ProcessEnv });
    expect(e).toBeInstanceOf(VoyageEmbedder);
  });
});

describe("VoyageEmbedder (injected fetch, no network)", () => {
  it("posts to the embeddings endpoint with bearer auth + returns data[0].embedding", async () => {
    let url = "";
    let auth = "";
    let bodyModel = "";
    const fetchImpl = (async (u: string | URL | Request, init?: RequestInit) => {
      url = String(u);
      auth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      bodyModel = JSON.parse(String(init?.body)).model;
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ embedding: [0.1, 0.2, 0.3] }] }),
        text: async () => "",
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const e = new VoyageEmbedder({ apiKey: "vk_123", fetchImpl });
    const vec = await e.embed("some finding text");
    expect(url).toContain("/v1/embeddings");
    expect(auth).toBe("Bearer vk_123");
    expect(bodyModel).toBe("voyage-3.5");
    expect(vec).toEqual([0.1, 0.2, 0.3]);
  });

  it("throws (without leaking the key) on a non-OK response", async () => {
    const fetchImpl = (async () =>
      ({
        ok: false,
        status: 401,
        json: async () => ({}),
        text: async () => "unauthorized",
      }) as unknown as Response) as unknown as typeof fetch;
    const e = new VoyageEmbedder({ apiKey: "secret_key", fetchImpl });
    await expect(e.embed("x")).rejects.toThrow(/Voyage embeddings 401/);
    await expect(e.embed("x")).rejects.not.toThrow(/secret_key/);
  });
});
