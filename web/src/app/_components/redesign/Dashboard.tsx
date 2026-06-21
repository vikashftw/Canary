"use client";

// Bloodhound — the dashboard judges see.
//
// PRIMARY EXPERIENCE: the LIVE autonomy view. One long-horizon autonomous agent
// that monitors analytics, detects anomalies, recalls memory, investigates,
// fixes, auto-tests, and remembers — visibly, live, on its own. Driven entirely
// by useAutonomy() (polls GET /api/autonomy/status ~1s; fail-soft).
//
// Layout (all clay-monochrome "Claude Design" theme, tokens from theme.ts):
//   ┌ AutonomyTopBar — hero: live pulse, phase, tick, inject + reset ┐
//   │ TrendChart (watched analytics)   │ AgentActivityFeed (decisions) │
//   │ AutonomySpine — monitor→fix→learn progression, recall→skipped    │
//   │ AutonomyTriage (real fix)        │ AutonomyBrowser (live window) │
//   │ AutonomyMemory — long-horizon Redis history (full width)         │
//   └ DashboardFooter ────────────────────────────────────────────────┘
//
// Every panel renders sensibly at the initial monitoring state (no resolution/
// finding yet) and degrades gracefully when /api/autonomy/* is absent or
// erroring — the hook keeps the last good state and never throws.
//
// The legacy choreographed loop (useDashboardRun + its panels) remains on disk
// for reference but is no longer the rendered experience.

import { C, SANS } from "./theme";
import { useAutonomy } from "./useAutonomy";
import { AutonomyKeyframes } from "./AutonomyKeyframes";
import { AutonomyTopBar } from "./AutonomyTopBar";
import { TrendChart } from "./TrendChart";
import { AgentActivityFeed } from "./AgentActivityFeed";
import { AutonomySpine } from "./AutonomySpine";
import { AutonomyExploration } from "./AutonomyExploration";
import { AutonomyTriage } from "./AutonomyTriage";
import { AutonomyBrowser } from "./AutonomyBrowser";
import { AutonomyMemory } from "./AutonomyMemory";
import { DashboardFooter } from "./DashboardFooter";

export function Dashboard() {
  const { state, connected, inject, reset } = useAutonomy();

  return (
    <div
      style={{
        minHeight: "100vh",
        background: C.bg,
        color: C.ink,
        fontFamily: SANS,
        padding: "28px 24px 56px",
      }}
    >
      <AutonomyKeyframes />

      <div style={{ maxWidth: 1180, margin: "0 auto" }}>
        {/* HERO / TOP BAR */}
        <AutonomyTopBar
          state={state}
          connected={connected}
          onInject={inject}
          onReset={reset}
        />

        {/* LIVE ZONE — trends (the trigger) + the decision log (centerpiece) */}
        <div
          style={{
            marginTop: 16,
            display: "grid",
            gridTemplateColumns: "1fr 1.18fr",
            gap: 16,
            alignItems: "stretch",
          }}
        >
          <TrendChart trends={state.trends} />
          <AgentActivityFeed activity={state.activity} running={state.running} />
        </div>

        {/* PHASE SPINE */}
        <div style={{ marginTop: 16 }}>
          <AutonomySpine phase={state.phase} />
        </div>

        {/* THE MOAT — autonomous UI testing log (what it's asserting) + the live
            browser window (the actual browser). Side by side: the exploration log
            is always-on and reliable; the iframe lights up when a tunnel is live. */}
        <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "1.05fr 1fr", gap: 16, alignItems: "stretch" }}>
          <AutonomyExploration state={state} />
          <AutonomyBrowser
            liveViewUrl={state.liveViewUrl}
            phase={state.phase}
            running={state.running}
          />
        </div>

        {/* TRIAGE (real fix) — full width below the exploration that found it */}
        <div style={{ marginTop: 16 }}>
          <AutonomyTriage
            resolution={state.resolution}
            finding={state.currentFinding}
            liveness={state.liveness}
            phase={state.phase}
          />
        </div>

        {/* LONG-HORIZON MEMORY (full width) */}
        <div style={{ marginTop: 16 }}>
          <AutonomyMemory memory={state.memory} sentry={state.sentry} />
        </div>

        {/* FOOTER */}
        <DashboardFooter />
      </div>
    </div>
  );
}
