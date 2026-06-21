"use client";

// AutonomyTriage — the REAL triage surface, replacing TriagePanel's hardcoded
// mock. When state.resolution exists it renders the engine's actual output:
//   • root cause prose
//   • the unified fixDiff, parsed line-by-line with +/- coloring (monospace)
//   • the regression test path + a verified ✓
//   • liveness badges (trace live/fixture · llm live/cached · seen redis/memory)
//     so judges can see how REAL this particular run was.
//
// Before a resolution exists it shows a calm "no fix yet" state keyed to the
// current phase, so it renders sensibly at the initial monitoring state and
// never crashes on missing optional fields.

import { C, SANS, MONO, cardShell, panelHeader, eyebrow } from "./theme";
import {
  PHASE_LABEL,
  type AgentPhase,
  type CurrentResolution,
  type CurrentFinding,
  type Liveness,
} from "../../../lib/autonomy-types";

// ── unified-diff line classification ──────────────────────────────────────
type DiffKind = "add" | "del" | "hunk" | "meta" | "ctx";

function classify(line: string): DiffKind {
  if (line.startsWith("+++") || line.startsWith("---")) return "meta";
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "ctx";
}

function diffLineStyle(kind: DiffKind): React.CSSProperties {
  const base: React.CSSProperties = {
    padding: "0 14px",
    whiteSpace: "pre",
    minWidth: "fit-content",
  };
  switch (kind) {
    case "add":
      return { ...base, background: C.greenBg, color: C.green };
    case "del":
      return { ...base, background: C.clayBg, color: C.clay };
    case "hunk":
      return { ...base, color: C.muted };
    case "meta":
      return { ...base, color: C.muted };
    case "ctx":
    default:
      return { ...base, color: C.ink };
  }
}

function DiffBlock({ diff }: { diff: string }) {
  const lines = (diff ?? "").replace(/\n$/, "").split("\n");
  return (
    <pre
      style={{
        margin: 0,
        overflowX: "auto",
        background: C.card2,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        padding: "10px 0",
        font: `400 12.5px/1.7 ${MONO}`,
      }}
    >
      {lines.map((ln, i) => (
        <div key={i} style={diffLineStyle(classify(ln))}>
          {ln === "" ? " " : ln}
        </div>
      ))}
    </pre>
  );
}

// ── liveness badges ───────────────────────────────────────────────────────
function LivenessBadge({
  label,
  value,
  live,
}: {
  label: string;
  value: string;
  live: boolean;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        border: `1px solid ${live ? C.greenBorder : C.border}`,
        background: live ? C.greenBg : C.card2,
        borderRadius: 999,
        padding: "4px 9px",
        font: `500 10px/1 ${MONO}`,
        color: live ? C.green : C.muted,
      }}
      title={`${label}: ${value}`}
    >
      <span
        style={{
          height: 5,
          width: 5,
          borderRadius: 999,
          background: live ? C.green : C.faint,
          flexShrink: 0,
        }}
      />
      {label} {value}
    </span>
  );
}

function LivenessRow({ liveness }: { liveness: Liveness }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
      <LivenessBadge label="trace" value={liveness.trace} live={liveness.trace === "live"} />
      <LivenessBadge label="llm" value={liveness.llm} live={liveness.llm === "live"} />
      <LivenessBadge label="seen" value={liveness.seen} live={liveness.seen === "redis"} />
      {liveness.source ? (
        <LivenessBadge
          label="source"
          value={liveness.source}
          live={liveness.source === "engine"}
        />
      ) : null}
      {liveness.duplicate ? (
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            border: `1px solid ${C.clayBorder}`,
            background: C.clayBg,
            borderRadius: 999,
            padding: "4px 9px",
            font: `500 10px/1 ${MONO}`,
            color: C.clay,
          }}
        >
          duplicate
        </span>
      ) : null}
    </div>
  );
}

function SentryEvidenceChain({
  finding,
  liveness,
  verified,
}: {
  finding?: CurrentFinding;
  liveness?: Liveness;
  verified: boolean;
}) {
  const traceLabel = finding?.traceId
    ? `trace ${finding.traceId.slice(0, 8)}…`
    : liveness?.trace === "live"
      ? "live trace linked"
      : "fixture trace fallback";
  const cards = [
    {
      title: "1 · anomaly signal",
      body: "Long-running watcher sees checkout AOV fall out of pattern; no exception is required.",
      tone: "clay" as const,
    },
    {
      title: "2 · Sentry trace",
      body: `${traceLabel} connects the browser symptom to backend checkout context.`,
      tone: liveness?.trace === "live" ? "green" as const : "muted" as const,
    },
    {
      title: "3 · issue lifecycle",
      body: verified ? "Fingerprint is resolved after the verified fix; same fingerprint later becomes regressed in Sentry." : "Fingerprint groups recurrences into one issue; resolve/regress is Sentry's state machine.",
      tone: verified ? "green" as const : "muted" as const,
    },
    {
      title: "4 · memory split",
      body: "Redis is hot recall for signatures; Sentry is the durable record of evidence, notes, and state.",
      tone: liveness?.seen === "redis" ? "green" as const : "muted" as const,
    },
  ];
  return (
    <div
      style={{
        margin: "0 0 16px",
        display: "grid",
        gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
        gap: 10,
      }}
    >
      {cards.map((card) => {
        const active = card.tone === "clay";
        const good = card.tone === "green";
        return (
          <div
            key={card.title}
            style={{
              border: `1px solid ${active ? C.clayBorder : good ? C.greenBorder : C.border}`,
              background: active ? C.clayBgSoft : good ? C.greenBgSoft : C.card2,
              borderRadius: 10,
              padding: 12,
              minHeight: 96,
            }}
          >
            <div
              style={{
                font: `700 9.5px/1 ${MONO}`,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                color: active ? C.clay : good ? C.green : C.muted,
              }}
            >
              {card.title}
            </div>
            <p style={{ margin: "8px 0 0", font: `400 11.5px/1.45 ${SANS}`, color: C.ink }}>
              {card.body}
            </p>
          </div>
        );
      })}
    </div>
  );
}

// ── pending (no resolution yet) ───────────────────────────────────────────
function PendingState({
  phase,
  finding,
}: {
  phase: AgentPhase;
  finding?: CurrentFinding;
}) {
  const investigating =
    phase === "investigating" || phase === "triaging" || phase === "fixing" || phase === "testing";
  return (
    <div style={{ padding: 18 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            border: `1px solid ${investigating ? C.clayBorder : C.border}`,
            background: investigating ? C.clayBg : C.card2,
            borderRadius: 999,
            padding: "5px 10px",
            font: `500 11px/1 ${MONO}`,
            color: investigating ? C.clay : C.muted,
          }}
        >
          {investigating ? (
            <span
              style={{
                height: 5,
                width: 5,
                borderRadius: 999,
                background: C.clay,
                animation: "bhPulse 1.6s ease-in-out infinite",
              }}
            />
          ) : null}
          {PHASE_LABEL[phase] ?? phase}
        </span>
      </div>

      {finding ? (
        <div
          style={{
            border: `1px solid ${C.border}`,
            background: C.card2,
            borderRadius: 10,
            padding: 14,
          }}
        >
          <div style={{ font: `600 10px/1 ${MONO}`, letterSpacing: "0.14em", textTransform: "uppercase", color: C.muted }}>
            Current finding · {finding.area}
          </div>
          <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 12px" }}>
            <span style={{ font: `400 11px/1.4 ${MONO}`, color: C.muted }}>expected</span>
            <span style={{ font: `400 12px/1.4 ${SANS}`, color: C.ink }}>{finding.expected}</span>
            <span style={{ font: `400 11px/1.4 ${MONO}`, color: C.muted }}>observed</span>
            <span style={{ font: `400 12px/1.4 ${SANS}`, color: C.clay }}>{finding.observed}</span>
            {finding.traceId ? (
              <>
                <span style={{ font: `400 11px/1.4 ${MONO}`, color: C.muted }}>trace</span>
                <span style={{ font: `400 11.5px/1.4 ${MONO}`, color: C.ink, wordBreak: "break-all" }}>
                  {finding.traceId}
                </span>
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <p style={{ margin: 0, font: `400 13px/1.5 ${SANS}`, color: C.muted }}>
          No active fix. The agent is{" "}
          <span style={{ color: C.ink }}>{(PHASE_LABEL[phase] ?? phase).toLowerCase()}</span>. When it
          localizes a root cause, the real diff and verified regression test land here.
        </p>
      )}
    </div>
  );
}

export function AutonomyTriage({
  resolution,
  finding,
  liveness,
  phase,
}: {
  resolution?: CurrentResolution;
  finding?: CurrentFinding;
  liveness?: Liveness;
  phase: AgentPhase;
}) {
  const verified = !!resolution?.verified;

  return (
    <div style={cardShell}>
      {/* header */}
      <div style={panelHeader}>
        <span
          style={{
            height: 6,
            width: 6,
            borderRadius: 999,
            background: resolution ? (verified ? C.green : C.clay) : C.faint,
            flexShrink: 0,
          }}
        />
        <span style={eyebrow}>Triage · root cause + fix</span>
        {resolution ? (
          <span
            style={{
              marginLeft: "auto",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              font: `500 11px/1 ${MONO}`,
              color: verified ? C.green : C.muted,
            }}
          >
            {verified ? "verified ✓" : resolution.status || "pending"}
          </span>
        ) : null}
      </div>

      {/* body */}
      {resolution ? (
        <div style={{ padding: 18 }}>
          <SentryEvidenceChain finding={finding} liveness={liveness} verified={verified} />

          {/* status chips */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                border: `1px solid ${C.clayBorder}`,
                background: C.clayBg,
                borderRadius: 999,
                padding: "5px 10px",
                font: `500 11px/1 ${MONO}`,
                color: C.clay,
              }}
            >
              confirmed real
            </span>
            {verified ? (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  border: `1px solid ${C.greenBorder}`,
                  background: C.greenBg,
                  borderRadius: 999,
                  padding: "5px 10px",
                  font: `500 11px/1 ${MONO}`,
                  color: C.green,
                }}
              >
                <span style={{ height: 5, width: 5, borderRadius: 999, background: C.green }} />
                fix verified
              </span>
            ) : (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  border: `1px solid ${C.border}`,
                  background: C.card2,
                  borderRadius: 999,
                  padding: "5px 10px",
                  font: `500 11px/1 ${MONO}`,
                  color: C.muted,
                }}
              >
                {resolution.status || "applied"}
              </span>
            )}
          </div>

          {/* root cause */}
          <div style={{ font: `600 10px/1 ${MONO}`, letterSpacing: "0.14em", textTransform: "uppercase", color: C.muted, marginBottom: 6 }}>
            Root cause
          </div>
          <p style={{ margin: "0 0 14px", font: `400 13px/1.55 ${SANS}`, color: C.ink }}>
            {resolution.rootCause || "Root cause not provided."}
          </p>

          {/* diff */}
          {resolution.fixDiff ? <DiffBlock diff={resolution.fixDiff} /> : null}

          {/* regression test path + verified */}
          {resolution.regressionTestPath ? (
            <div
              style={{
                marginTop: 14,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ font: `600 10px/1 ${MONO}`, letterSpacing: "0.14em", textTransform: "uppercase", color: C.muted }}>
                  Regression test
                </div>
                <code
                  style={{
                    display: "inline-block",
                    marginTop: 6,
                    background: C.card2,
                    border: `1px solid ${C.border}`,
                    borderRadius: 6,
                    padding: "5px 8px",
                    font: `400 12px/1 ${MONO}`,
                    color: C.ink,
                    wordBreak: "break-all",
                  }}
                >
                  {resolution.regressionTestPath}
                </code>
              </div>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  border: `1px solid ${verified ? C.greenBorder : C.border}`,
                  background: verified ? C.greenBg : C.card2,
                  borderRadius: 999,
                  padding: "5px 10px",
                  font: `500 11px/1 ${MONO}`,
                  color: verified ? C.green : C.muted,
                  flexShrink: 0,
                }}
              >
                {verified ? "✓ passing" : "pending"}
              </span>
            </div>
          ) : null}

          {/* liveness — how real this run was */}
          {liveness ? <LivenessRow liveness={liveness} /> : null}
        </div>
      ) : (
        <PendingState phase={phase} finding={finding} />
      )}
    </div>
  );
}
