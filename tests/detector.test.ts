import { describe, it, expect } from "vitest";

import {
  detectAnomaly,
  DETECTOR_LABEL,
  type AnomalyVerdict,
} from "../web/src/lib/detector";

/**
 * Case-2 anomaly detector — robust median/MAD z-score + minimum %-drop gate.
 *
 * These tests pin the *contract* the dashboard relies on: an alert means a real,
 * material AOV collapse, not statistical noise. We cover the happy path (a real
 * drop), both suppression mechanisms (the %-gate and the warm-up guard), and the
 * degenerate flat-history branch where the z-score is undefined.
 */

/** A stable-but-noisy AOV baseline that wiggles a few % around ~1000. */
const stableNoisy: number[] = [
  1000, 1015, 985, 1008, 992, 1003, 997, 1012, 988, 1006,
  994, 1009, 991, 1001, 999, 1004, 996, 1011, 989, 1007,
];

describe("detectAnomaly", () => {
  it("(a) flat / stable-noisy history → no anomaly", () => {
    const v = detectAnomaly(stableNoisy);
    expect(v.anomaly).toBe(false);
    // sanity: the latest point is near baseline, so the score is small.
    expect(Math.abs(v.z)).toBeLessThan(3);
    expect(v.median).toBeGreaterThan(0);
  });

  it("(b) ~50% drop on the latest point → anomaly (z ≤ −3 AND deltaPct ≤ −25)", () => {
    const history = [...stableNoisy.slice(0, -1), 500]; // last point collapses ~50%
    const v: AnomalyVerdict = detectAnomaly(history);
    expect(v.anomaly).toBe(true);
    expect(v.z).toBeLessThanOrEqual(-3);
    expect(v.deltaPct).toBeLessThanOrEqual(-25);
    expect(Number.isFinite(v.z)).toBe(true);
    expect(v.deltaPct).toBeCloseTo(-50, 0);
  });

  it("(c) ~5% dip → no anomaly (the %-drop gate suppresses small wiggles)", () => {
    const history = [...stableNoisy.slice(0, -1), 950]; // ~5% below baseline
    const v = detectAnomaly(history);
    expect(v.anomaly).toBe(false);
    // The gate is what blocks it: deltaPct is well short of −25%.
    expect(v.deltaPct).toBeGreaterThan(-25);
  });

  it("(d) MAD === 0 (perfectly flat) then a drop → still flags via the %-gate", () => {
    const history = [1000, 1000, 1000, 1000, 1000, 1000, 700]; // flat, then −30%
    const v = detectAnomaly(history);
    expect(v.mad).toBe(0);
    expect(v.z).toBe(0); // z undefined on flat data → reported as 0, not NaN
    expect(v.deltaPct).toBeCloseTo(-30, 0);
    expect(v.anomaly).toBe(true);
  });

  it("(d') MAD === 0 but only a tiny dip → gate still blocks it", () => {
    const history = [1000, 1000, 1000, 1000, 1000, 1000, 950]; // flat, then −5%
    const v = detectAnomaly(history);
    expect(v.mad).toBe(0);
    expect(v.anomaly).toBe(false);
  });

  it("(e) short / warm-up history → no anomaly", () => {
    expect(detectAnomaly([]).anomaly).toBe(false);
    expect(detectAnomaly([1000]).anomaly).toBe(false);
    // 4 samples < MIN_HISTORY(5): warming up even with a huge apparent drop.
    expect(detectAnomaly([1000, 1000, 1000, 10]).anomaly).toBe(false);
  });

  it("never returns NaN and never throws on degenerate input", () => {
    const inputs: number[][] = [
      [],
      [0, 0, 0, 0, 0, 0],
      [NaN, Infinity, -Infinity, 1000, 1000, 1000, 1000, 1000],
      [5, 5, 5, 5, 5],
    ];
    for (const h of inputs) {
      const v = detectAnomaly(h);
      expect(Number.isFinite(v.z)).toBe(true);
      expect(Number.isFinite(v.deltaPct)).toBe(true);
      expect(Number.isFinite(v.median)).toBe(true);
      expect(Number.isFinite(v.mad)).toBe(true);
      expect(typeof v.anomaly).toBe("boolean");
    }
  });

  it("respects custom thresholds (looser dropPct lets a 5% dip through)", () => {
    const history = [...stableNoisy.slice(0, -1), 950];
    const strict = detectAnomaly(history, { dropPct: 25, zThreshold: 3 });
    const loose = detectAnomaly(history, { dropPct: 3, zThreshold: 2 });
    expect(strict.anomaly).toBe(false);
    expect(loose.anomaly).toBe(true);
  });

  it("DETECTOR_LABEL is an accurate, non-empty one-liner (no false EWMA claim)", () => {
    expect(DETECTOR_LABEL.length).toBeGreaterThan(0);
    expect(DETECTOR_LABEL.toLowerCase()).toContain("median/mad");
    expect(DETECTOR_LABEL.toLowerCase()).not.toContain("ewma");
  });
});
