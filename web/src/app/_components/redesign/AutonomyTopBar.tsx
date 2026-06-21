"use client";

// AutonomyTopBar — the hero. Makes it unmistakable that ONE agent is running on
// its own: a live pulse + "running" indicator, the current phase via
// PHASE_LABEL, the monotonic tick counter, and the PRIMARY control to inject the
// production anomaly (the demo's "go" button) plus a subtle Reset.
//
// Degrades gracefully: if the backend never connects, the pulse shows a faint
// "connecting" state instead of "running", and the controls stay clickable
// (the POSTs fail-soft in the hook).

import { C, SANS, MONO } from "./theme";
import {
  PHASE_LABEL,
  type AutonomyState,
} from "../../../lib/autonomy-types";

function BloodhoundMark() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" style={{ color: C.clay }}>
      <circle cx="12" cy="13" r="4.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="13" r="1.4" fill="currentColor" />
      <circle cx="6.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
      <circle cx="12" cy="4.5" r="1.5" fill="currentColor" opacity="0.85" />
      <circle cx="17.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
    </svg>
  );
}

export function AutonomyTopBar({
  state,
  connected,
  onInject,
  onReset,
}: {
  state: AutonomyState;
  connected: boolean;
  onInject: () => void;
  onReset: () => void;
}) {
  const running = !!state.running;
  const phase = state.phase ?? "monitoring";
  const phaseLabel = PHASE_LABEL[phase] ?? phase;
  const anomalyActive = phase !== "monitoring" && phase !== "resolved";

  // Live status dot: green pulse while running, clay while in an anomaly beat,
  // faint when not yet connected.
  const dotColor = !connected ? C.faint : anomalyActive ? C.clay : C.green;
  const dotPulse = running || anomalyActive;

  const statusText = !connected
    ? "connecting"
    : running
      ? "running"
      : "idle";

  const injectBtn: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    height: 38,
    width: 46,
    cursor: "pointer",
    border: `1px solid ${C.clayBorder3}`,
    background: C.clayBg,
    color: C.clay,
    flexShrink: 0,
  };

  const resetBtn: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    border: `1px solid ${C.border2}`,
    background: "transparent",
    borderRadius: 999,
    height: 38,
    width: 42,
    color: C.muted,
    cursor: "pointer",
    flexShrink: 0,
  };

  return (
    <header
      style={{
        display: "flex",
        alignItems: "center",
        gap: 16,
        flexWrap: "nowrap",
        background: C.card,
        border: `1px solid ${C.border}`,
        borderRadius: 16,
        padding: "16px 20px",
      }}
    >
      {/* brand + title */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: "1 1 auto" }}>
        <BloodhoundMark />
        <div
          style={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            font: `600 15px/1.2 ${SANS}`,
            letterSpacing: "0.01em",
            color: C.ink,
          }}
        >
          Canary <span style={{ color: C.muted, fontWeight: 400 }}>— autonomous QA agent · monitors, detects, investigates, fixes, verifies, remembers</span>
        </div>
      </div>

      {/* live status pill */}
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 8,
          border: `1px solid ${anomalyActive ? C.clayBorder : C.border2}`,
          background: anomalyActive ? C.clayBg : C.card2,
          borderRadius: 999,
          padding: "6px 10px",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            height: 7,
            width: 7,
            borderRadius: 999,
            background: dotColor,
            flexShrink: 0,
            ...(dotPulse ? { animation: "bhPulse 1.6s ease-in-out infinite" } : {}),
          }}
        />
        <span style={{ font: `600 11px/1 ${MONO}`, letterSpacing: "0.08em", textTransform: "uppercase", color: dotColor }}>
          {statusText}
        </span>
      </div>

      {/* current phase */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <span style={{ font: `400 10px/1 ${MONO}`, letterSpacing: "0.14em", textTransform: "uppercase", color: C.faint }}>
          phase
        </span>
        <span
          style={{
            font: `600 12px/1 ${MONO}`,
            color: anomalyActive ? C.clay : C.ink,
          }}
        >
          {phaseLabel}
        </span>
      </div>

      {/* tick counter */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <span style={{ font: `400 10px/1 ${MONO}`, letterSpacing: "0.14em", textTransform: "uppercase", color: C.faint }}>
          tick
        </span>
        <span style={{ font: `600 12px/1 ${MONO}`, color: C.ink }}>
          {String(state.tick ?? 0).padStart(3, "0")}
        </span>
      </div>

      {/* controls */}
      <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <button type="button" onClick={onInject} style={injectBtn} title="Trigger production anomaly" aria-label="Trigger production anomaly">
          <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M11 2 3 11h5l-1 7 8-9h-5z" />
          </svg>
        </button>
        <button type="button" onClick={onReset} style={resetBtn} title="Reset to monitoring baseline" aria-label="Reset to monitoring baseline">
          <svg viewBox="0 0 20 20" width="13" height="13" fill="none" aria-hidden="true">
            <path
              d="M15.5 6.5A6 6 0 1 0 16 10M15.5 3v3.5H12"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    </header>
  );
}
