import { C, SANS, MONO } from "./theme";
import type { DashboardView, StepVM, StepStatus } from "./types";

// ---------------------------------------------------------------------------
// Global keyframe injection (runs once per page load)
// ---------------------------------------------------------------------------
const KEYFRAMES = `
@keyframes bhPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
@keyframes bhRingPulse {
  0% { box-shadow: 0 0 0 0 rgba(204,120,92,0.40); opacity: 1; }
  70% { box-shadow: 0 0 0 7px rgba(204,120,92,0); opacity: 0; }
  100% { box-shadow: 0 0 0 0 rgba(204,120,92,0); opacity: 0; }
}
`;

function ensureKeyframes(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("bh-spine-keyframes")) return;
  const style = document.createElement("style");
  style.id = "bh-spine-keyframes";
  style.textContent = KEYFRAMES;
  document.head.appendChild(style);
}

// ---------------------------------------------------------------------------
// Per-step derived styles
// ---------------------------------------------------------------------------
interface StepStyles {
  circleStyle: React.CSSProperties;
  labelStyle: React.CSSProperties;
  connectorStyle: React.CSSProperties;
}

function getStepStyles(status: StepStatus): StepStyles {
  const circleBase: React.CSSProperties = {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: 34,
    width: 34,
    borderRadius: 999,
    border: "1px solid",
    zIndex: 1,
  };

  let circleExtra: React.CSSProperties;
  let labelColor: string;
  let connColor: string;

  switch (status) {
    case "done":
      circleExtra = {
        background: C.greenBg,
        color: C.green,
        borderColor: C.greenBorder2,
      };
      labelColor = C.ink;
      connColor = C.greenBorder2;
      break;
    case "active":
      circleExtra = {
        background: C.clayBg,
        color: C.clay,
        borderColor: C.clay,
        boxShadow: `0 0 0 3px ${C.clayRing}`,
      };
      labelColor = C.ink;
      connColor = C.border;
      break;
    case "alert":
      circleExtra = {
        background: C.clayBgStrong,
        color: C.clay,
        borderColor: C.clay,
        boxShadow: `0 0 0 3px ${C.clayRingStrong}`,
      };
      labelColor = C.clay;
      connColor = C.clayBorder2;
      break;
    case "pending":
      circleExtra = {
        background: C.card2,
        color: C.faint,
        borderColor: C.border,
      };
      labelColor = C.faint;
      connColor = C.border;
      break;
  }

  return {
    circleStyle: { ...circleBase, ...circleExtra },
    labelStyle: {
      marginTop: 11,
      font: `600 13px/1.2 ${SANS}`,
      color: labelColor,
    },
    connectorStyle: {
      position: "absolute",
      top: 17,
      left: "calc(50% + 20px)",
      right: "calc(-50% + 20px)",
      height: 1,
      background: connColor,
    },
  };
}

// ---------------------------------------------------------------------------
// Check SVG glyph
// ---------------------------------------------------------------------------
function CheckGlyph(): React.ReactElement {
  return (
    <svg
      viewBox="0 0 20 20"
      width="15"
      height="15"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5 10.5l3 3 7-7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Alert SVG glyph
// ---------------------------------------------------------------------------
function AlertGlyph(): React.ReactElement {
  return (
    <svg
      viewBox="0 0 20 20"
      width="15"
      height="15"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M10 6v5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="10" cy="14.4" r="1.1" fill="currentColor" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Single step cell
// ---------------------------------------------------------------------------
function StepCell({ sp }: { sp: StepVM }): React.ReactElement {
  const { circleStyle, labelStyle, connectorStyle } = getStepStyles(sp.status);
  const showPulseRing = sp.status === "active" || sp.status === "alert";

  return (
    <li
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
      }}
    >
      {/* connector line — only between steps, not after the last */}
      {sp.notLast && <span style={connectorStyle} />}

      {/* circle badge */}
      <span style={circleStyle}>
        {/* pulse ring — active or alert only */}
        {showPulseRing && (
          <span
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: 999,
              animation: "bhRingPulse 1.8s ease-in-out infinite",
            }}
          />
        )}

        {/* glyph */}
        {sp.status === "done" ? (
          <CheckGlyph />
        ) : sp.status === "alert" ? (
          <AlertGlyph />
        ) : (
          <span
            style={{
              font: `600 13px/1 ${MONO}`,
            }}
          >
            {sp.num}
          </span>
        )}
      </span>

      {/* label */}
      <div style={labelStyle}>{sp.title}</div>

      {/* caption */}
      <div
        style={{
          marginTop: 4,
          maxWidth: "14ch",
          font: `400 11.5px/1.35 ${SANS}`,
          color: C.muted,
        }}
      >
        {sp.caption}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// LoopSpine — the main export
// ---------------------------------------------------------------------------
export function LoopSpine({ view }: { view: DashboardView }): React.ReactElement {
  // Inject keyframes lazily (client only; safe to call on every render, guarded by id check)
  ensureKeyframes();

  // Ticker lead color
  const tickerLeadColor: string =
    view.ticker.state === "complete"
      ? C.green
      : view.ticker.state === "idle"
      ? C.ink
      : C.clay; // running | error

  const tickerLeadStyle: React.CSSProperties = {
    font: `500 12px/1 ${MONO}`,
    color: tickerLeadColor,
  };

  return (
    <div
      style={{
        background: C.card,
        border: `1px solid ${C.border}`,
        borderRadius: 16,
        padding: "24px 26px",
      }}
    >
      {/* ---- Header row ---- */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginBottom: 22,
        }}
      >
        <span
          style={{
            font: `600 11px/1 ${MONO}`,
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: C.muted,
          }}
        >
          The loop · one seeded bug
        </span>
        <span
          style={{
            flex: 1,
            height: 1,
            background: C.border,
          }}
        />
      </div>

      {/* ---- Step grid ---- */}
      <ol
        style={{
          listStyle: "none",
          margin: 0,
          padding: 0,
          display: "grid",
          gridTemplateColumns: "repeat(7, 1fr)",
        }}
      >
        {view.steps.map((sp) => (
          <StepCell key={sp.key} sp={sp} />
        ))}
      </ol>

      {/* ---- Ticker row ---- */}
      <div
        style={{
          marginTop: 22,
          paddingTop: 16,
          borderTop: `1px solid ${C.border}`,
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        {/* running pulse dot */}
        {view.running && (
          <span
            style={{
              height: 6,
              width: 6,
              borderRadius: 999,
              background: C.clay,
              animation: "bhPulse 1.8s ease-in-out infinite",
              flexShrink: 0,
            }}
          />
        )}

        {/* lead text */}
        <span style={tickerLeadStyle}>{view.ticker.lead}</span>

        {/* body text */}
        <span
          style={{
            font: `400 12px/1.5 ${SANS}`,
            color: C.muted,
          }}
        >
          {view.ticker.body}
        </span>
      </div>
    </div>
  );
}
