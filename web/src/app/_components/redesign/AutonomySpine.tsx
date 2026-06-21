"use client";

// AutonomySpine — the phase spine, adapted from LoopSpine to walk PHASE_ORDER
// and highlight the agent's CURRENT phase live.
//
// Two narrative beats are called out explicitly:
//   • normal run — steps before the current phase are "done" (green check),
//     the current one is "active"/"alert" (clay pulse), the rest "pending".
//   • known recurrence — when phase === "skipped" (internal name), the spine tells
//     the knowledge-base story: recall lights up, the agent matches the signature in
//     its Redis-backed knowledge base, reuses the prior root cause/fix (the heavy
//     investigate→fix→test middle isn't re-run), and resolved lands green.

import { C, SANS, MONO } from "./theme";
import {
  PHASE_ORDER,
  PHASE_LABEL,
  type AgentPhase,
} from "../../../lib/autonomy-types";

// Short captions per phase (the spine is compact; one line each).
const PHASE_CAPTION: Record<AgentPhase, string> = {
  monitoring: "Watching analytics",
  anomaly: "Out of pattern",
  recall: "Seen this before?",
  investigating: "Reproduce + localize",
  triaging: "Trace · judge · root-cause",
  fixing: "Minimal diff emitted",
  testing: "Regression test runs",
  resolved: "Verified + learned",
  skipped: "Known recurrence",
};

type StepStatus = "done" | "active" | "alert" | "pending" | "skipped";

interface SpineStep {
  phase: AgentPhase;
  num: number;
  title: string;
  caption: string;
  status: StepStatus;
  notLast: boolean;
}

// The phases the recall short-circuit makes redundant.
const SKIPPED_BY_RECALL = new Set<AgentPhase>([
  "investigating",
  "triaging",
  "fixing",
  "testing",
]);

function deriveSteps(phase: AgentPhase): SpineStep[] {
  const skippedRun = phase === "skipped";
  // For the skipped run, treat the "effective" position as recall (the last real
  // beat before the short-circuit), so everything up to recall reads as done.
  const curIdx = skippedRun
    ? PHASE_ORDER.indexOf("recall")
    : PHASE_ORDER.indexOf(phase);

  return PHASE_ORDER.map((p, i) => {
    let status: StepStatus;
    if (skippedRun) {
      if (p === "resolved") status = "done";
      else if (SKIPPED_BY_RECALL.has(p)) status = "skipped";
      else if (i < curIdx) status = "done";
      else if (i === curIdx) status = "done"; // recall completed → resolved
      else status = "pending";
    } else if (curIdx < 0) {
      status = i === 0 ? "active" : "pending";
    } else if (i < curIdx) {
      status = "done";
    } else if (i === curIdx) {
      status = p === "anomaly" ? "alert" : p === "resolved" ? "done" : "active";
    } else {
      status = "pending";
    }
    return {
      phase: p,
      num: i + 1,
      title: PHASE_LABEL[p],
      caption: PHASE_CAPTION[p],
      status,
      notLast: i < PHASE_ORDER.length - 1,
    };
  });
}

function stepStyles(status: StepStatus): {
  circle: React.CSSProperties;
  label: React.CSSProperties;
  connector: React.CSSProperties;
} {
  const circleBase: React.CSSProperties = {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: 32,
    width: 32,
    borderRadius: 999,
    // Non-shorthand border so per-status `borderStyle` (e.g. skipped → "dashed")
    // is always present and never "removed across rerenders" alongside a `border`
    // shorthand (that mix triggers React's styling-bug console warning).
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: C.border,
    zIndex: 1,
  };
  let extra: React.CSSProperties;
  let labelColor: string;
  let connColor: string;
  switch (status) {
    case "done":
      extra = { background: C.greenBg, color: C.green, borderColor: C.greenBorder2 };
      labelColor = C.ink;
      connColor = C.greenBorder2;
      break;
    case "active":
      extra = { background: C.clayBg, color: C.clay, borderColor: C.clay, boxShadow: `0 0 0 3px ${C.clayRing}` };
      labelColor = C.ink;
      connColor = C.border;
      break;
    case "alert":
      extra = { background: C.clayBgStrong, color: C.clay, borderColor: C.clay, boxShadow: `0 0 0 3px ${C.clayRingStrong}` };
      labelColor = C.clay;
      connColor = C.clayBorder2;
      break;
    case "skipped":
      extra = { background: C.card2, color: C.faint, borderColor: C.border, borderStyle: "dashed", opacity: 0.7 };
      labelColor = C.faint;
      connColor = C.border;
      break;
    case "pending":
    default:
      extra = { background: C.card2, color: C.faint, borderColor: C.border };
      labelColor = C.faint;
      connColor = C.border;
      break;
  }
  return {
    circle: { ...circleBase, ...extra },
    label: { marginTop: 10, font: `600 12px/1.2 ${SANS}`, color: labelColor },
    connector: {
      position: "absolute",
      top: 16,
      left: "calc(50% + 19px)",
      right: "calc(-50% + 19px)",
      height: 1,
      background: connColor,
    },
  };
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true">
      <path d="M5 10.5l3 3 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function AlertGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" aria-hidden="true">
      <path d="M10 6v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="10" cy="14.4" r="1.1" fill="currentColor" />
    </svg>
  );
}
function SkipGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" fill="none" aria-hidden="true">
      <path d="M6 6l5 4-5 4M12 6v8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Cell({ sp }: { sp: SpineStep }) {
  const { circle, label, connector } = stepStyles(sp.status);
  const showRing = sp.status === "active" || sp.status === "alert";
  return (
    <li style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
      {sp.notLast && <span style={connector} />}
      <span style={circle}>
        {showRing && (
          <span
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: 999,
              animation: "bhRingPulse 1.8s ease-in-out infinite",
            }}
          />
        )}
        {sp.status === "done" ? (
          <CheckGlyph />
        ) : sp.status === "alert" ? (
          <AlertGlyph />
        ) : sp.status === "skipped" ? (
          <SkipGlyph />
        ) : (
          <span style={{ font: `600 12px/1 ${MONO}` }}>{sp.num}</span>
        )}
      </span>
      <div style={label}>{sp.title}</div>
      <div style={{ marginTop: 4, maxWidth: "13ch", font: `400 11px/1.35 ${SANS}`, color: C.muted }}>
        {sp.caption}
      </div>
    </li>
  );
}

export function AutonomySpine({ phase }: { phase: AgentPhase }) {
  const steps = deriveSteps(phase);
  const skippedRun = phase === "skipped";

  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 16, padding: "22px 24px" }}>
      {/* header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
        <span
          style={{
            font: `600 11px/1 ${MONO}`,
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: C.muted,
          }}
        >
          Autonomy loop · monitor → fix → learn
        </span>
        <span style={{ flex: 1, height: 1, background: C.border }} />
        {skippedRun && (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              border: `1px solid ${C.greenBorder}`,
              background: C.greenBgSoft,
              borderRadius: 999,
              padding: "4px 10px",
              font: `600 10px/1 ${MONO}`,
              color: C.green,
            }}
          >
            knowledge-base hit · known recurrence
          </span>
        )}
      </div>

      {/* step grid */}
      <ol
        style={{
          listStyle: "none",
          margin: 0,
          padding: 0,
          display: "grid",
          gridTemplateColumns: `repeat(${PHASE_ORDER.length}, 1fr)`,
        }}
      >
        {steps.map((sp) => (
          <Cell key={sp.phase} sp={sp} />
        ))}
      </ol>

      {/* skipped-beat narrative */}
      {skippedRun && (
        <div
          style={{
            marginTop: 20,
            paddingTop: 14,
            borderTop: `1px solid ${C.border}`,
            font: `400 12.5px/1.5 ${SANS}`,
            color: C.muted,
          }}
        >
          The agent matched this signature in its{" "}
          <span style={{ color: C.green, fontWeight: 600 }}>Redis-backed bug knowledge base</span> — it had already
          root-caused, fixed, and verified this exact regression. It{" "}
          <span style={{ color: C.ink, fontWeight: 600 }}>classified it as a known recurrence</span>{" "}
          and reused the prior root cause and fix, updating the recurrence count — escalating only if new evidence differed.
        </div>
      )}
    </div>
  );
}
