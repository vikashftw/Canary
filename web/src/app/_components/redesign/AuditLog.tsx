"use client";

import { useRef, useEffect } from "react";
import { C, SANS, MONO } from "./theme";
import type { DashboardView, AuditVM, AuditTone } from "./types";

const toneColor: Record<AuditTone, string> = {
  muted: C.muted,   // #837F74
  ink:   C.ink,     // #1A1915
  clay:  C.clay,    // #CC785C
  green: C.green,   // #3F7D52
};

const KEYFRAMES = `
@keyframes bhPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50%       { opacity: 0.45; transform: scale(0.72); }
}
@keyframes bhAuditIn {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: translateY(0); }
}
`;

function AuditRow({ e }: { e: AuditVM }) {
  const rowStyle: React.CSSProperties = e.caught
    ? {
        display: "flex",
        flexDirection: "column",
        gap: 3,
        margin: "6px -12px",
        padding: "11px 12px",
        borderRadius: 9,
        background: C.clayAuditBg,
        border: `1px solid ${C.clayAuditBorder}`,
        animation: "bhAuditIn .35s ease both",
      }
    : {
        display: "flex",
        flexDirection: "column",
        gap: 2,
        padding: "9px 0",
        borderBottom: `1px solid ${C.hair}`,
        animation: "bhAuditIn .35s ease both",
      };

  const leadStyle: React.CSSProperties = e.caught
    ? { font: `600 15px/1.35 ${SANS}`, color: C.clay }
    : { font: `600 13px/1.35 ${SANS}`, color: toneColor[e.tone] };

  const detailStyle: React.CSSProperties = {
    font: `400 12px/1.4 ${SANS}`,
    color: C.muted,
  };

  return (
    <div style={rowStyle}>
      <span style={leadStyle}>{e.lead}</span>
      <span style={detailStyle}>{e.detail}</span>
    </div>
  );
}

export function AuditLog({ view }: { view: DashboardView }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view.audit.length]);

  const liveDotColor = view.liveDotIdle ? C.faint : C.green;
  const liveDotStyle: React.CSSProperties = {
    height: 6,
    width: 6,
    borderRadius: 999,
    background: liveDotColor,
    flexShrink: 0,
    ...(view.liveDotIdle ? {} : { animation: "bhPulse 1.8s ease-in-out infinite" }),
  };

  return (
    <>
      <style>{KEYFRAMES}</style>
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
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "13px 16px",
            borderBottom: `1px solid ${C.border}`,
          }}
        >
          <span style={liveDotStyle} />
          <span
            style={{
              font: `600 11px/1 ${MONO}`,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              color: C.muted,
            }}
          >
            Audit log
          </span>
          <span
            style={{
              marginLeft: "auto",
              font: `400 11px/1 ${MONO}`,
              color: C.faint,
            }}
          >
            action · why
          </span>
        </div>

        {/* Body */}
        <div
          ref={ref}
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "8px 16px 14px",
            maxHeight: 330,
          }}
        >
          {view.idle ? (
            <div
              style={{
                height: "100%",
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
              The agent&apos;s reasoning streams here, one line per action, as the run plays.
            </div>
          ) : (
            view.audit.map((e: AuditVM) => <AuditRow key={e.id} e={e} />)
          )}
        </div>
      </div>
    </>
  );
}
