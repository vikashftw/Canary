/**
 * Cached canonical fixes — the demo's guaranteed fallback (Vikash). Keyed by the
 * Finding dedup signature; plugs into the engine via `CachedFixStrategy`.
 */
export type { CachedEntry } from "./canonical";
export {
  SEEDED_SIGNATURE,
  REAL_SIGNATURE,
  REAL_CHECKOUT_DETECTION,
  EXPLORER_LIVE_SIGNATURE,
  cachedEntryFor,
  cachedRegressionTestFor,
  checkoutTotalCanonicalFix,
  CachedFixStrategy,
} from "./canonical";
