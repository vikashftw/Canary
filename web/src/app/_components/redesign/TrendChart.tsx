"use client";

// TrendChart — the analytics the autonomous agent watches, drawn as compact
// pure-SVG area sparklines (no new deps). One card per TrendSeries:
//   • a dashed baseline reference line (expected normal value)
//   • a filled area + line for the rolling window of points
//   • when the latest point is out of pattern, the line/fill turn clay and a
//     "−50% out of pattern" alert badge appears — this visualizes the trigger.
//
// Renders sensibly at the initial monitoring state: flat at baseline, calm grey,
// no badge. Never crashes on an empty/short series.

import { C, SANS, MONO, eyebrow } from "./theme";
import type { TrendSeries, MetricPoint } from "../../../lib/autonomy-types";

const W = 260; // viewBox width
const H = 64; // viewBox height
const PAD_Y = 8; // vertical breathing room so peaks/dips aren't clipped

function fmt(value: number, unit: string): string {
  const v = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 100) / 100;
  if (unit === "$") return `$${v.toLocaleString()}`;
  if (unit === "%") return `${v}%`;
  return `${v}${unit ? ` ${unit}` : ""}`;
}

function median(values: number[]): number {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function displayedBaseline(series: TrendSeries): number {
  const points = Array.isArray(series.points) ? series.points : [];
  const recent = points.slice(-12).map((p) => p.value);
  return recent.length >= 5 ? median(recent) : (series.baseline ?? 0);
}

interface Geom {
  linePath: string;
  areaPath: string;
  baselineY: number;
  lastX: number;
  lastY: number;
  hasPoints: boolean;
}

function geometry(points: MetricPoint[], baseline: number): Geom {
  const vals = points.map((p) => p.value);
  // Always include the baseline in the domain so the reference line is on-canvas.
  const domain = [...vals, baseline];
  const min = Math.min(...domain);
  const max = Math.max(...domain);
  const span = max - min || 1;

  const xOf = (i: number) =>
    points.length <= 1 ? W / 2 : (i / (points.length - 1)) * W;
  const yOf = (v: number) =>
    H - PAD_Y - ((v - min) / span) * (H - PAD_Y * 2);

  const baselineY = yOf(baseline);

  if (points.length === 0) {
    return { linePath: "", areaPath: "", baselineY, lastX: W, lastY: baselineY, hasPoints: false };
  }

  const pts = points.map((p, i) => [xOf(i), yOf(p.value)] as const);
  const linePath = pts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const first = pts[0];
  const last = pts[pts.length - 1];
  const areaPath = `${linePath} L${last[0].toFixed(1)},${H} L${first[0].toFixed(1)},${H} Z`;

  return {
    linePath,
    areaPath,
    baselineY,
    lastX: last[0],
    lastY: last[1],
    hasPoints: true,
  };
}

function Sparkline({ series }: { series: TrendSeries }) {
  const anomaly = !!series.anomaly;
  const points = Array.isArray(series.points) ? series.points : [];
  const g = geometry(points, displayedBaseline(series));

  const stroke = anomaly ? C.clay : C.muted;
  const fillId = `bh-trend-${series.key.replace(/[^a-z0-9]/gi, "")}`;
  const fillStop = anomaly ? "rgba(204,120,92,0.20)" : "rgba(131,127,116,0.14)";

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      preserveAspectRatio="none"
      style={{ display: "block" }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={fillStop} />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </linearGradient>
      </defs>

      {/* baseline reference line (expected normal) */}
      <line
        x1={0}
        y1={g.baselineY}
        x2={W}
        y2={g.baselineY}
        stroke={C.border2}
        strokeWidth={1}
        strokeDasharray="3 3"
      />

      {g.hasPoints && (
        <>
          <path d={g.areaPath} fill={`url(#${fillId})`} stroke="none" />
          <path
            d={g.linePath}
            fill="none"
            stroke={stroke}
            strokeWidth={1.8}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {/* latest point marker */}
          <circle
            cx={g.lastX}
            cy={g.lastY}
            r={anomaly ? 3.4 : 2.6}
            fill={anomaly ? C.clay : C.card}
            stroke={stroke}
            strokeWidth={1.6}
          />
        </>
      )}
    </svg>
  );
}

function SeriesCard({ series }: { series: TrendSeries }) {
  const anomaly = !!series.anomaly;
  const baseline = displayedBaseline(series);
  const delta = typeof series.deltaPct === "number" ? series.deltaPct : 0;
  const deltaSign = delta > 0 ? "+" : "";

  return (
    <div
      style={{
        border: `1px solid ${anomaly ? C.clayBorder : C.border}`,
        background: anomaly ? C.clayBgSoft : C.card2,
        borderRadius: 10,
        padding: "11px 12px 8px",
        transition: "border-color .4s ease, background .4s ease",
      }}
    >
      {/* label + current value */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={{ font: `600 12px/1.2 ${SANS}`, color: C.ink, flex: 1, minWidth: 0 }}>
          {series.label}
        </span>
        <span
          style={{
            font: `600 13px/1 ${MONO}`,
            color: anomaly ? C.clay : C.ink,
            flexShrink: 0,
          }}
        >
          {fmt(series.current ?? series.baseline ?? 0, series.unit ?? "")}
        </span>
      </div>

      {/* baseline caption */}
      <div style={{ marginTop: 3, font: `400 10.5px/1 ${MONO}`, color: C.muted }}>
        baseline {fmt(baseline, series.unit ?? "")}
      </div>

      {/* sparkline */}
      <div style={{ marginTop: 8 }}>
        <Sparkline series={series} />
      </div>

      {/* alert badge or steady chip */}
      <div style={{ marginTop: 6, display: "flex" }}>
        {anomaly ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              border: `1px solid ${C.clayBorder2}`,
              background: C.clayBg,
              borderRadius: 999,
              padding: "3px 9px",
              font: `600 10px/1 ${MONO}`,
              color: C.clay,
            }}
          >
            <span
              style={{
                height: 5,
                width: 5,
                borderRadius: 999,
                background: C.clay,
                animation: "bhPulse 1.6s ease-in-out infinite",
              }}
            />
            {deltaSign}
            {Math.round(delta)}% out of pattern
          </span>
        ) : (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              font: `500 10px/1 ${MONO}`,
              color: C.muted,
            }}
          >
            <span style={{ height: 5, width: 5, borderRadius: 999, background: C.green }} />
            within pattern
          </span>
        )}
      </div>
    </div>
  );
}

export function TrendChart({ trends }: { trends: TrendSeries[] }) {
  const list = Array.isArray(trends) ? trends : [];
  const anyAnomaly = list.some((t) => t.anomaly);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        background: C.card,
        border: `1px solid ${C.border}`,
        borderRadius: 16,
        overflow: "hidden",
        minHeight: 380,
      }}
    >
      {/* header */}
      <div
        style={{
          padding: "13px 16px",
          borderBottom: `1px solid ${C.border}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              height: 6,
              width: 6,
              borderRadius: 999,
              background: anyAnomaly ? C.clay : C.green,
              flexShrink: 0,
              ...(anyAnomaly ? { animation: "bhPulse 1.8s ease-in-out infinite" } : {}),
            }}
          />
          <span style={eyebrow}>Analytics · watched trends</span>
          <span style={{ marginLeft: "auto", font: `400 11px/1 ${MONO}`, color: C.faint }}>
            {anyAnomaly ? "anomaly" : "monitoring"}
          </span>
        </div>
        {/* the real detector behind the anomaly flag — a label, not the impl */}
        <div
          style={{
            marginTop: 7,
            font: `400 10px/1.2 ${MONO}`,
            letterSpacing: "0.02em",
            color: C.faint,
          }}
          title="Out-of-pattern detection: EWMA-smoothed AOV scored by a robust median/MAD z-score, flagged ≥25% below the healthy baseline"
        >
          EWMA · robust z-score (median/MAD) · −25% baseline gate
        </div>
      </div>

      {/* body */}
      <div style={{ flex: 1, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
        {list.length === 0 ? (
          <div
            style={{
              flex: 1,
              minHeight: 280,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              font: `400 12.5px/1.5 ${SANS}`,
              color: C.faint,
              padding: "0 18px",
            }}
          >
            The agent is connecting to the analytics stream. Watched trends appear
            here the moment the loop begins.
          </div>
        ) : (
          list.map((s) => <SeriesCard key={s.key} series={s} />)
        )}
      </div>
    </div>
  );
}
