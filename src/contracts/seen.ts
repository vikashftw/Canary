import type { Finding } from "./finding";
import { signature } from "./signature";

/**
 * Dedup store. Triage (Vikash) calls `seen()` BEFORE working a Finding, to skip
 * duplicates it has already resolved. Per the contract, the durable backing
 * store is Prajit's memory layer (Sentry issues); triage only needs this
 * interface. `InMemorySeenStore` is the default used in tests and local runs;
 * a Sentry-backed implementation satisfies the same interface.
 */
export interface SeenStore {
  /** Has a Finding with this signature been worked before? */
  seen(sig: string): boolean | Promise<boolean>;
  /** Record that a signature has now been worked. */
  remember(sig: string): void | Promise<void>;
}

/** Process-local dedup. Resets each run — fine for the demo + tests. */
export class InMemorySeenStore implements SeenStore {
  private readonly store = new Set<string>();

  seen(sig: string): boolean {
    return this.store.has(sig);
  }

  remember(sig: string): void {
    this.store.add(sig);
  }
}

/**
 * Convenience: compute the signature for a Finding and check the store in one
 * call. Returns the signature alongside so the caller can `remember()` it after
 * working the Finding.
 */
export async function checkSeen(
  store: SeenStore,
  finding: Finding,
): Promise<{ sig: string; seen: boolean }> {
  const sig = signature(finding);
  return { sig, seen: await store.seen(sig) };
}
