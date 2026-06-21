"use client";

// Bloodhound redesign — top-level composition. Owns the page scaffold, the
// layout grids, and the progressive-reveal wrappers; each leaf panel renders only
// its own card. Pixel-mirrors `Bloodhound Dashboard.dc.html`.
import { C, SANS, reveal } from "./theme";
import { useDashboardRun } from "./useDashboardRun";
import { TopBar } from "./TopBar";
import { BrowserPlayback } from "./BrowserPlayback";
import { AuditLog } from "./AuditLog";
import { LoopSpine } from "./LoopSpine";
import { TriagePanel } from "./TriagePanel";
import { RegressionPanel } from "./RegressionPanel";
import { MemoryTimeline } from "./MemoryTimeline";
import { RedisRecall } from "./RedisRecall";
import { DashboardFooter } from "./DashboardFooter";

export function Dashboard() {
  const { view, actions } = useDashboardRun();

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
      <div style={{ maxWidth: 1180, margin: "0 auto" }}>
        {/* TOP BAR */}
        <TopBar view={view} actions={actions} />

        {/* LIVE ZONE */}
        <div
          style={{
            marginTop: 16,
            display: "grid",
            gridTemplateColumns: "1.62fr 1fr",
            gap: 16,
            alignItems: "stretch",
          }}
        >
          <BrowserPlayback view={view} actions={actions} />
          <AuditLog view={view} />
        </div>

        {/* LOOP SPINE */}
        <div style={{ marginTop: 16 }}>
          <LoopSpine view={view} />
        </div>

        {/* FORENSIC GRID */}
        <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div style={reveal(view.revealTriage.shown, view.revealTriage.dim)}>
            <TriagePanel view={view} />
          </div>
          <div style={reveal(view.revealTest.shown, view.revealTest.dim)}>
            <RegressionPanel view={view} />
          </div>
        </div>

        {/* MEMORY (full width) */}
        <div style={{ marginTop: 16, ...reveal(view.revealMemory.shown, view.revealMemory.dim) }}>
          <MemoryTimeline view={view} actions={actions} />
        </div>

        {/* REDIS RECALL (full width) */}
        <div style={{ marginTop: 16, ...reveal(view.revealRecall.shown, view.revealRecall.dim) }}>
          <RedisRecall view={view} />
        </div>

        {/* FOOTER */}
        <DashboardFooter />
      </div>
    </div>
  );
}
