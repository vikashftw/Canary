// metrics.ts — the PURE trend engine the autonomy loop watches.
//
// CLIENT-SAFE BY CONSTRUCTION, but treated as server-only (the runner is the only
// importer): no node imports, no @engine/* imports, no Math.random in a way that
// breaks determinism — a fixed index-based sine wiggle keeps ticks reproducible.
//
// The agent monitors analytics SERIES for out-of-pattern movement. The primary
// series is `revenue_per_checkout` ("Revenue / checkout", "$"). Its baseline is
// the CORRECT order total for the seeded scenario (2× Team Seat @ $26 ⇒ $52). When
// the checkout bug is active the REAL buggy total is ~$26 (the cart sums unitPrice
// once, ignoring qty) ⇒ deltaPct ≈ -50% ⇒ anomaly. Normal ticks jitter ~±1.5%
// around baseline so the chart looks alive without ever tripping the anomaly gate.
//
// Two supporting series ride along for texture:
//   • "Invariant pass-rate" (%) — 100 when healthy, collapses to ~50 when buggy.
//   • "AOV" ($) — average order value, tracks the primary but with its own wiggle.
//
// Everything here is a pure function over (series, tick, buggy?) → series. The
// runner owns the TrendSeries[] array in its singleton state and calls advance().

import type { MetricPoint, TrendSeries } from "./autonomy-types";

/** Rolling-window length kept per series (oldest→newest). */
export const WINDOW = 32;

/** Out-of-pattern cutoff: |deltaPct| ≥ this (in %) flags an anomaly. */
export const ANOMALY_DELTA_PCT = 15;

/** Series keys the runner references by name. */
export const PRIMARY_KEY = "revenue_per_checkout";
export const INVARIANT_KEY = "invariant_pass_rate";
export const AOV_KEY = "aov";

// ---------------------------------------------------------------------------
// Seeded scenario baselines — derived from the REAL catalog (see _cart.ts):
//   Team Seat (p1) @ $26 × qty 2 ⇒ correct order total $52.
// The buggy compute sums unitPrice once ⇒ ~$26 ⇒ -50% vs baseline.
// ---------------------------------------------------------------------------
/** The one line item the seeded scenario buys, qty 2, from the real catalog. */
export const SCENARIO_UNIT_PRICE = 26; // CATALOG p1 "Team Seat"
export const SCENARIO_QTY = 2;
/** Correct order total = unitPrice × qty. The primary series' baseline. */
export const REVENUE_BASELINE = SCENARIO_UNIT_PRICE * SCENARIO_QTY; // 52
/** Buggy order total = unitPrice once (qty ignored). What the bug actually yields. */
export const REVENUE_BUGGY = SCENARIO_UNIT_PRICE; // 26

const INVARIANT_BASELINE = 100; // % of checkouts whose total === Σ lineTotals
const INVARIANT_BUGGY = 50; // half the checkouts (qty≥2) now violate the invariant
const AOV_BASELINE = REVENUE_BASELINE; // average order value mirrors the primary
const AOV_BUGGY = REVENUE_BUGGY;

/**
 * Deterministic, bounded wiggle in [-amp, +amp] as a function of the tick index
 * and a per-series phase offset. Pure (no Math.random): identical ticks reproduce
 * identical charts across HMR / restarts, so the demo never "jumps".
 */
function wiggle(tick: number, amp: number, phase: number): number {
  // Two incommensurate sines → a non-repeating-looking but fully deterministic path.
  const a = Math.sin(tick * 0.7 + phase);
  const b = Math.sin(tick * 0.23 + phase * 1.7);
  return ((a * 0.6 + b * 0.4)) * amp;
}

/** Signed % deviation of `current` from `baseline` (e.g. -50). 0 when baseline 0. */
export function deltaPct(current: number, baseline: number): number {
  if (baseline === 0) return 0;
  return ((current - baseline) / baseline) * 100;
}

/** Out-of-pattern test: |deltaPct| ≥ ANOMALY_DELTA_PCT. */
export function isAnomalous(current: number, baseline: number): boolean {
  return Math.abs(deltaPct(current, baseline)) >= ANOMALY_DELTA_PCT;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Build one series with a single seeded point at its baseline. */
function seedSeries(
  key: string,
  label: string,
  unit: string,
  baseline: number,
): TrendSeries {
  const points: MetricPoint[] = [{ t: 0, value: baseline }];
  return {
    key,
    label,
    unit,
    points,
    baseline,
    current: baseline,
    anomaly: false,
    deltaPct: 0,
  };
}

/** The initial set of series the agent watches, all healthy at baseline. */
export function initialTrends(): TrendSeries[] {
  return [
    seedSeries(PRIMARY_KEY, "Revenue / checkout", "$", REVENUE_BASELINE),
    seedSeries(INVARIANT_KEY, "Invariant pass-rate", "%", INVARIANT_BASELINE),
    seedSeries(AOV_KEY, "AOV", "$", AOV_BASELINE),
  ];
}

/** The target ("true") value of a series at the given health, before wiggle. */
function targetFor(key: string, buggy: boolean): number {
  switch (key) {
    case PRIMARY_KEY:
      return buggy ? REVENUE_BUGGY : REVENUE_BASELINE;
    case INVARIANT_KEY:
      return buggy ? INVARIANT_BUGGY : INVARIANT_BASELINE;
    case AOV_KEY:
      return buggy ? AOV_BUGGY : AOV_BASELINE;
    default:
      return 0;
  }
}

/** Per-series wiggle amplitude (absolute units) + phase, for visual texture. */
function ampPhaseFor(key: string): { amp: number; phase: number } {
  switch (key) {
    case PRIMARY_KEY:
      return { amp: REVENUE_BASELINE * 0.015, phase: 0 }; // ~±1.5% of $52
    case INVARIANT_KEY:
      return { amp: 0.4, phase: 1.3 }; // ±0.4% — pass-rate sits ~100
    case AOV_KEY:
      return { amp: AOV_BASELINE * 0.02, phase: 2.6 }; // ~±2% of $52
    default:
      return { amp: 0, phase: 0 };
  }
}

/**
 * Advance ONE series by a tick: push a fresh point (target ± deterministic wiggle),
 * cap the rolling window, and recompute current / deltaPct / anomaly. Pure: returns
 * a NEW series object, never mutates the input.
 *
 * `buggy` is the runner's signal that the checkout bug is live — when true the
 * primary series collapses to the buggy total and its |deltaPct| trips the gate.
 */
export function advanceSeries(
  series: TrendSeries,
  tick: number,
  buggy: boolean,
): TrendSeries {
  const target = targetFor(series.key, buggy);
  const { amp, phase } = ampPhaseFor(series.key);
  let value = target + wiggle(tick, amp, phase);

  // Clamp percentages into [0, 100] so the pass-rate never reads >100 / <0.
  if (series.unit === "%") value = Math.max(0, Math.min(100, value));
  value = round2(value);

  const points = [...series.points, { t: tick, value }];
  if (points.length > WINDOW) points.splice(0, points.length - WINDOW);

  const current = value;
  const dPct = round2(deltaPct(current, series.baseline));
  return {
    ...series,
    points,
    current,
    deltaPct: dPct,
    anomaly: isAnomalous(current, series.baseline),
  };
}

/** Advance EVERY series for a tick. Pure: returns a new array of new series. */
export function advanceTrends(
  trends: TrendSeries[],
  tick: number,
  buggy: boolean,
): TrendSeries[] {
  return trends.map((s) => advanceSeries(s, tick, buggy));
}

/** The primary series the anomaly beat keys off, or undefined if absent. */
export function primarySeries(trends: TrendSeries[]): TrendSeries | undefined {
  return trends.find((s) => s.key === PRIMARY_KEY);
}

/** True iff ANY watched series is currently out of pattern. */
export function anyAnomaly(trends: TrendSeries[]): boolean {
  return trends.some((s) => s.anomaly);
}
