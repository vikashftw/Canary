// Case-2 traffic generator tests.
//
// The traffic generator is SIMULATED, SEEDED, reproducible checkout traffic that
// feeds the AOV time-series. It is INDEPENDENT of the anomaly detector — these
// tests assert ONLY generator properties (determinism, the modeled bug's effect
// on AOV, and the steady baseline). They make no detection call.
//
// The module under test is a PURE TypeScript file in the Next.js app
// (web/src/lib/traffic.ts). The repo's `vitest run` (root vitest.config.ts,
// include: tests/**) transpiles TS directly, so this cross-dir relative import
// resolves with no path alias / bundler step.
import { describe, it, expect } from "vitest";

import {
  simulateTraffic,
  BASELINE_AOV,
  type TrafficWindow,
} from "../web/src/lib/traffic";

describe("Case-2 traffic generator", () => {
  // (a) DETERMINISM — same (tick, buggy) must yield an identical window.
  it("is deterministic: same tick reproduces the identical window", () => {
    for (const tick of [0, 1, 7, 42, 123, 999]) {
      const a = simulateTraffic(tick, false);
      const b = simulateTraffic(tick, false);
      expect(b).toEqual(a); // deep-equal whole TrafficWindow

      const ba = simulateTraffic(tick, true);
      const bb = simulateTraffic(tick, true);
      expect(bb).toEqual(ba);
    }
  });

  it("produces a plausible window shape (orders ~30-60, positive revenue/aov)", () => {
    for (const tick of [0, 3, 17, 88, 250]) {
      const w: TrafficWindow = simulateTraffic(tick, false);
      expect(w.tick).toBe(tick);
      expect(w.orders).toBeGreaterThanOrEqual(30);
      expect(w.orders).toBeLessThanOrEqual(60);
      expect(w.revenue).toBeGreaterThan(0);
      expect(w.aov).toBeCloseTo(w.revenue / w.orders, 6);
    }
  });

  // (b) BUG EFFECT — bug-on AOV is measurably LOWER than bug-off, every tick,
  // and the average dip across many ticks sits in the realistic ~12-25% band
  // (a partial drop, NOT a 50% cliff).
  it("bug-on AOV is lower than bug-off AOV on every sampled tick", () => {
    for (let tick = 0; tick < 40; tick++) {
      const off = simulateTraffic(tick, false);
      const on = simulateTraffic(tick, true);
      // Same seed ⇒ identical order/line/qty structure; the bug only removes
      // revenue from multi-qty lines, so on.aov < off.aov whenever any multi-qty
      // line exists (true for every realistic window of 30-60 orders).
      expect(on.aov).toBeLessThan(off.aov);
    }
  });

  it("mean AOV dip across many ticks is a realistic partial drop (~12-25%)", () => {
    const N = 400;
    let sumOff = 0;
    let sumOn = 0;
    for (let tick = 0; tick < N; tick++) {
      sumOff += simulateTraffic(tick, false).aov;
      sumOn += simulateTraffic(tick, true).aov;
    }
    const meanOff = sumOff / N;
    const meanOn = sumOn / N;
    const dipPct = (1 - meanOn / meanOff) * 100;

    // Clearly NOT a 50% cliff, and a clear, credible margin below baseline.
    expect(dipPct).toBeGreaterThan(12);
    expect(dipPct).toBeLessThan(25);
  });

  // (c) BASELINE — the steady bug-off AOV. Per-window AOV is noisy (30-60
  // orders), so the steady value is the MEAN over many windows; it must match
  // BASELINE_AOV within a small band.
  it("bug-off AOV averages to BASELINE_AOV within a small band", () => {
    expect(BASELINE_AOV).toBeGreaterThan(0);

    const N = 400;
    let sum = 0;
    for (let tick = 0; tick < N; tick++) sum += simulateTraffic(tick, false).aov;
    const meanOff = sum / N;

    // Mean of the exact generator over many ticks ≈ the documented baseline.
    const relErr = Math.abs(meanOff - BASELINE_AOV) / BASELINE_AOV;
    expect(relErr).toBeLessThan(0.02); // within 2%
  });
});
