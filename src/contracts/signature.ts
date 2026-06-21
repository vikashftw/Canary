import { createHash } from "node:crypto";
import type { Finding } from "./finding";

/**
 * Stable dedup signature for a Finding.
 *
 * Per team-brain `api-contracts.md` #3: the signature hashes **detection-time
 * fields only** — `{area, normalized expected, normalized observed, reproSteps}`.
 * It deliberately excludes `rootCause` (triage produces that *later*, so hashing
 * on it would be circular — see red-team validation, contract fix #1).
 *
 * Normalization (case + whitespace) lets the same bug dedup across runs even
 * when the detector's wording varies slightly, without collapsing genuinely
 * different findings (numbers/structure are preserved).
 */
export function signature(finding: Finding): string {
  const payload = {
    area: normalize(finding.area),
    expected: normalize(finding.expected),
    observed: normalize(finding.observed),
    reproSteps: finding.reproSteps.map(normalize),
  };
  // JSON with a fixed key order (object literal above is already ordered) →
  // deterministic bytes → deterministic hash.
  return "sig_" + createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 32);
}

/** lowercase, trim, collapse internal whitespace runs to a single space. */
function normalize(s: string): string {
  return s.toLowerCase().trim().replace(/\s+/g, " ");
}
