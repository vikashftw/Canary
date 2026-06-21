/**
 * Case-2 Anomaly Detector — robust sudden-drop detector for AOV (Average Order Value).
 *
 * METHOD
 * ------
 * Baseline  : rolling MEDIAN of the last `window` samples.
 * Spread    : MAD (Median Absolute Deviation) of those same samples.
 * Score     : robust z-score of the latest point x:
 *                 z = (x − median) / (1.4826 × MAD)
 *             (1.4826 makes MAD a consistent estimator of the standard
 *              deviation for normally-distributed data, so this z is on the
 *              same scale as a classic z-score but far harder to fool.)
 * Magnitude : deltaPct = 100 × (x − median) / median   (signed % change vs baseline)
 *
 * An anomaly fires only when BOTH conditions hold:
 *     z ≤ −zThreshold   AND   deltaPct ≤ −dropPct
 *
 * WHY ROBUST (median / MAD instead of mean / stddev + EWMA/3σ)
 * ------------------------------------------------------------
 * The mean and standard deviation are themselves dragged by the very anomaly
 * we want to catch: one big drop inflates the stddev and pulls the mean down,
 * which *masks* the event (the z-score shrinks). The median and MAD have a
 * ~50% breakdown point — up to half the window can be garbage before the
 * baseline moves — so a single sudden drop stands out cleanly instead of
 * poisoning its own detector.
 *
 * WHY THE %-DROP GATE
 * -------------------
 * A pure z-test flags anything statistically far from baseline. On very quiet
 * traffic (tiny MAD), a trivial few-dollar wiggle can be many sigma yet be
 * operationally meaningless. The minimum %-drop gate (default −25%) suppresses
 * those "statistically significant but who-cares" blips, so an alert means a
 * real, material collapse in AOV — not noise.
 *
 * EDGE CASES (never throws, never returns NaN)
 * --------------------------------------------
 *  - MAD === 0 (perfectly flat history): the z-score is undefined, so we fall
 *    back to a %-drop-only test (deltaPct ≤ −dropPct).
 *  - median === 0 (degenerate baseline): deltaPct is undefined → not an anomaly.
 *  - fewer than MIN_HISTORY (5) usable samples: still "warming up" → anomaly false.
 *
 * Pure TypeScript, zero imports — safe to consume from the API, a worker, or the UI.
 */

export interface AnomalyVerdict {
  /** True only when the robust z-test AND the %-drop gate both trip. */
  anomaly: boolean;
  /** Robust z-score of the latest point (0 when it cannot be computed). */
  z: number;
  /** Signed % change of the latest point vs the rolling median. */
  deltaPct: number;
  /** Rolling median baseline used as the reference. */
  median: number;
  /** Median Absolute Deviation (spread) of the window. */
  mad: number;
}

export interface DetectorOptions {
  /** Minimum robust z magnitude to consider anomalous. Default 3. */
  zThreshold?: number;
  /** Minimum % drop (positive number) required to fire. Default 25. */
  dropPct?: number;
  /** Number of trailing samples used for the baseline. Default 20. */
  window?: number;
}

/** Scale factor making MAD a consistent estimator of σ for Gaussian data. */
const MAD_TO_SIGMA = 1.4826;

/** Below this many usable samples the detector is still "warming up". */
const MIN_HISTORY = 5;

/** Accurate, UI-ready description of what this detector actually does. */
export const DETECTOR_LABEL = "robust z-score · median/MAD · −25% drop gate";

/** Median of a numeric array. Assumes non-empty; callers guard length. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

/**
 * Robust anomaly verdict for the most recent point in `history`.
 *
 * Uses the last `window` values; the latest element is the point under test.
 * Returns a fully-populated verdict with finite numbers in every branch.
 */
export function detectAnomaly(
  history: number[],
  opts: DetectorOptions = {},
): AnomalyVerdict {
  const zThreshold = opts.zThreshold ?? 3;
  const dropPct = opts.dropPct ?? 25;
  const window = opts.window ?? 20;

  // Keep only finite samples; drop NaN/Infinity so the math stays clean.
  const clean = history.filter((v) => Number.isFinite(v));

  // Warming up: not enough signal to judge anything.
  if (clean.length < MIN_HISTORY) {
    return { anomaly: false, z: 0, deltaPct: 0, median: 0, mad: 0 };
  }

  // Last `window` samples; the final one is the point under test.
  const win = clean.slice(-Math.max(1, Math.floor(window)));
  const x = win[win.length - 1]!;

  const med = median(win);
  const deviations = win.map((v) => Math.abs(v - med));
  const mad = median(deviations);

  // Signed % change vs baseline. Guard a zero/!finite median.
  const deltaPct = med !== 0 ? (100 * (x - med)) / med : 0;
  const safeDeltaPct = Number.isFinite(deltaPct) ? deltaPct : 0;

  // Drop gate: must be a material decline regardless of statistical score.
  const dropGate = safeDeltaPct <= -dropPct;

  // Flat history (MAD === 0): z is undefined → fall back to %-drop-only.
  if (mad === 0) {
    return {
      anomaly: dropGate,
      z: 0,
      deltaPct: safeDeltaPct,
      median: med,
      mad: 0,
    };
  }

  const z = (x - med) / (MAD_TO_SIGMA * mad);
  const safeZ = Number.isFinite(z) ? z : 0;

  const anomaly = safeZ <= -zThreshold && dropGate;

  return { anomaly, z: safeZ, deltaPct: safeDeltaPct, median: med, mad };
}
