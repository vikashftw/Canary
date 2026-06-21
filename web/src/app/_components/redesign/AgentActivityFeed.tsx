"use client";

// AgentActivityFeed — the centerpiece: the autonomous agent's live decision log.
//
// Renders state.activity (oldest→newest per the contract) one row per decision:
//   [phase chip] title
//               detail
// Each row is colored by its `tone`; the latest row gets a subtle highlight and
// the newest entry auto-scrolls into view. The "anomaly" tone row reads like the
// moment the agent catches the bug. Renders a calm placeholder before any
// activity arrives, and never crashes on missing fields.

import { useEffect, useRef } from "react";
import { C, SANS, MONO } from "./theme";
import {
  PHASE_LABEL,
  type AgentActivity,
  type AgentPhase,
  type Tone,
} from "../../../lib/autonomy-types";

const toneColor: Record<Tone, string> = {
  muted: C.muted,
  ink: C.ink,
  clay: C.clay,
  green: C.green,
};

// Phase → chip palette. Clay = attention beats; green = success; grey = steady.
function phaseChip(phase: AgentPhase): { border: string; bg: string; color: string } {
  switch (phase) {
    case "anomaly":
    case "investigating":
    case "triaging":
    case "fixing":
      return { border: C.clayBorder, bg: C.clayBg, color: C.clay };
    case "resolved":
    case "testing":
      return { border: C.greenBorder, bg: C.greenBg, color: C.green };
    case "skipped":
      return { border: C.greenBorder, bg: C.greenBgSoft, color: C.green };
    case "recall":
      return { border: C.border2, bg: C.card2, color: C.ink };
    case "monitoring":
    default:
      return { border: C.border, bg: C.card2, color: C.muted };
  }
}

function Row({ e, isLast }: { e: AgentActivity; isLast: boolean }) {
  const chip = phaseChip(e.phase);
  const tone = toneColor[e.tone] ?? C.ink;
  const attention = e.tone === "clay";

  return (
    <div
      style={{
        display: "flex",
        gap: 10,
        padding: "9px 10px",
        margin: "0 -10px",
        borderRadius: 9,
        background: isLast ? (attention ? C.clayAuditBg : C.card2) : "transparent",
        border: `1px solid ${isLast ? (attention ? C.clayAuditBorder : C.border) : "transparent"}`,
        animation: "bhAuditIn .35s ease both",
      }}
    >
      {/* phase chip */}
      <span
        style={{
          flexShrink: 0,
          alignSelf: "flex-start",
          marginTop: 1,
          display: "inline-flex",
          alignItems: "center",
          border: `1px solid ${chip.border}`,
          background: chip.bg,
          borderRadius: 999,
          padding: "3px 8px",
          font: `600 9.5px/1 ${MONO}`,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          color: chip.color,
          whiteSpace: "nowrap",
        }}
      >
        {PHASE_LABEL[e.phase] ?? e.phase}
      </span>

      {/* title + detail */}
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ font: `600 13px/1.4 ${SANS}`, color: tone }}>{e.title}</div>
        {e.detail ? (
          <div style={{ marginTop: 2, font: `400 12px/1.45 ${SANS}`, color: C.muted }}>
            {e.detail}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function AgentActivityFeed({
  activity,
  running,
}: {
  activity: AgentActivity[];
  running: boolean;
}) {
  const list = Array.isArray(activity) ? activity : [];
  const bodyRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to the newest entry (newest is at the bottom).
  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [list.length]);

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
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "13px 16px",
          borderBottom: `1px solid ${C.border}`,
        }}
      >
        <span
          style={{
            height: 6,
            width: 6,
            borderRadius: 999,
            background: running ? C.green : C.faint,
            flexShrink: 0,
            ...(running ? { animation: "bhPulse 1.8s ease-in-out infinite" } : {}),
          }}
        />
        <span
          style={{
            font: `600 11px/1 ${MONO}`,
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: C.muted,
          }}
        >
          Agent activity · live decisions
        </span>
        <span style={{ marginLeft: "auto", font: `400 11px/1 ${MONO}`, color: C.faint }}>
          phase · what · why
        </span>
      </div>

      {/* body */}
      <div
        ref={bodyRef}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "10px 16px 14px",
          maxHeight: 330,
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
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
            The agent is monitoring quietly. Each decision it makes — detect,
            recall, investigate, fix, verify — streams here in real time.
          </div>
        ) : (
          list.map((e, i) => (
            <Row key={`${e.id ?? "activity"}-${e.ts ?? i}-${i}`} e={e} isLast={i === list.length - 1} />
          ))
        )}
      </div>
    </div>
  );
}
