import { C, SANS, MONO } from "./theme";
import type {
  DashboardView,
  DashboardActions,
  TimelineStageVM,
  IssueState,
} from "./types";

// ---------------------------------------------------------------------------
// bhPulse keyframes — injected once via a <style> tag.
// ---------------------------------------------------------------------------
const PULSE_CSS = `@keyframes bhPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.55;transform:scale(1.25)}}`;

// ---------------------------------------------------------------------------
// Per-state accent colours
// ---------------------------------------------------------------------------
const STATE_COLOR: Record<IssueState, string> = {
  unresolved: C.clay,
  resolved: C.green,
  regressed: C.clay,
};

// ---------------------------------------------------------------------------
// Style builders (return React.CSSProperties so tsc is happy)
// ---------------------------------------------------------------------------

function buildRingStyle(tl: TimelineStageVM): React.CSSProperties {
  const col = STATE_COLOR[tl.state];
  const base: React.CSSProperties = {
    position: "relative",
    zIndex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: 24,
    width: 24,
    borderRadius: 999,
    border: `2px solid ${tl.reached ? col : C.border}`,
    background: C.card,
  };
  if (tl.current) {
    base.boxShadow =
      tl.state === "resolved"
        ? `0 0 0 4px ${C.greenRing}`
        : `0 0 0 4px ${C.clayBgStrong}`;
  }
  return base;
}

function buildDotStyle(tl: TimelineStageVM): React.CSSProperties {
  const col = STATE_COLOR[tl.state];
  const base: React.CSSProperties = {
    height: 8,
    width: 8,
    borderRadius: 999,
    background: tl.reached ? col : C.faint,
  };
  if (tl.current) {
    base.animation = "bhPulse 1.8s ease-in-out infinite";
  }
  return base;
}

function buildTitleStyle(tl: TimelineStageVM): React.CSSProperties {
  const col = STATE_COLOR[tl.state];
  return {
    marginTop: 10,
    font: `600 11px/1 ${MONO}`,
    letterSpacing: "0.10em",
    textTransform: "uppercase",
    color: tl.reached ? col : C.faint,
  };
}

function buildRefireBtnStyle(
  refireDone: boolean,
  refireEnabled: boolean
): React.CSSProperties {
  const base: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    borderRadius: 999,
    padding: "7px 14px",
    font: `500 12px/1 ${MONO}`,
    border: "1px solid",
  };
  if (refireDone) {
    return {
      ...base,
      background: C.clayBg,
      borderColor: C.clayBorder2,
      color: C.clay,
      cursor: "default",
    };
  }
  if (refireEnabled) {
    return {
      ...base,
      background: C.clayBg,
      borderColor: C.clayBorder3,
      color: C.clay,
      cursor: "pointer",
    };
  }
  return {
    ...base,
    background: C.card2,
    borderColor: C.border,
    color: C.faint,
    cursor: "not-allowed",
  };
}

// ---------------------------------------------------------------------------
// SVG icons
// ---------------------------------------------------------------------------

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" width={13} height={13} fill="none">
      <path
        d="M5 10.5l3 3 7-7"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RefireIcon() {
  return (
    <svg viewBox="0 0 20 20" width={13} height={13} fill="none">
      <path
        d="M15.5 6.5A6 6 0 1 0 16 10M15.5 3v3.5H12"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg viewBox="0 0 16 16" width={11} height={11} fill="none">
      <path
        d="M6 3h7v7M13 3 7 9M9 4H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V7"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MemoryTimeline({
  view,
  actions,
}: {
  view: DashboardView;
  actions: DashboardActions;
}) {
  const regressed = view.memoryRegressed;
  const accentDot = view.memoryAccentClay ? C.clay : C.muted;

  const badgeStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    border: `1px solid ${regressed ? C.clayBorder : C.border}`,
    background: regressed ? C.clayBg : C.card2,
    borderRadius: 999,
    padding: "5px 10px",
    font: `500 11px/1 ${MONO}`,
    color: regressed ? C.clay : C.muted,
  };

  const btnStyle = buildRefireBtnStyle(view.refireDone, view.refireEnabled);

  return (
    <>
      <style>{PULSE_CSS}</style>

      {/* Card shell */}
      <div
        style={{
          background: C.card,
          border: `1px solid ${C.border}`,
          borderRadius: 14,
        }}
      >
        {/* ── Header ── */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "13px 18px",
            borderBottom: `1px solid ${C.border}`,
          }}
        >
          <span
            style={{
              display: "inline-block",
              height: 6,
              width: 6,
              borderRadius: 999,
              background: accentDot,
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
            Memory · Sentry issue timeline
          </span>
        </div>

        {/* ── Body ── */}
        <div style={{ padding: "20px 22px" }}>

          {/* Chip row */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              marginBottom: 22,
            }}
          >
            {/* Dynamic status badge */}
            <span style={badgeStyle}>{view.memoryBadgeLabel}</span>

            {/* Checkout ID */}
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
              CHECKOUT-3F2
            </span>

            {/* Issue # */}
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                font: `500 10px/1 ${MONO}`,
                color: C.muted,
              }}
            >
              issue{" "}
              <code
                style={{
                  background: C.card2,
                  border: `1px solid ${C.border}`,
                  borderRadius: 6,
                  padding: "3px 6px",
                  color: C.ink,
                }}
              >
                #4915
              </code>
            </span>

            {/* modeled · offline */}
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                border: `1px solid ${C.border}`,
                background: C.card2,
                borderRadius: 999,
                padding: "4px 10px",
                font: `500 10px/1 ${MONO}`,
                color: C.muted,
              }}
            >
              <span
                style={{
                  display: "inline-block",
                  height: 6,
                  width: 6,
                  borderRadius: 999,
                  background: C.faint,
                }}
              />
              modeled · offline
            </span>

            {/* Open in Sentry */}
            <a
              href="#"
              style={{
                marginLeft: "auto",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                border: `1px solid ${C.border2}`,
                borderRadius: 999,
                padding: "5px 10px",
                font: `500 11px/1 ${MONO}`,
                color: C.muted,
                textDecoration: "none",
              }}
            >
              Open in Sentry <ExternalLinkIcon />
            </a>
          </div>

          {/* ── Timeline stages ── */}
          <ol
            style={{
              position: "relative",
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: 8,
            }}
          >
            {/* Connector line between dots */}
            <span
              style={{
                position: "absolute",
                left: "16%",
                right: "16%",
                top: 12,
                height: 1,
                background: C.border,
              }}
            />

            {view.timelineStages.map((tl: TimelineStageVM, i: number) => (
              <li
                key={i}
                style={{
                  position: "relative",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  textAlign: "center",
                }}
              >
                {/* Ring */}
                <span style={buildRingStyle(tl)}>
                  {/* Dot */}
                  <span style={buildDotStyle(tl)} />
                </span>

                {/* Stage title */}
                <div style={buildTitleStyle(tl)}>{tl.title}</div>

                {/* Caption */}
                <p
                  style={{
                    margin: "6px auto 0",
                    maxWidth: "18rem",
                    font: `400 11.5px/1.4 ${SANS}`,
                    color: tl.reached ? C.muted : C.faint,
                  }}
                >
                  {tl.caption}
                </p>
              </li>
            ))}
          </ol>

          {/* ── Narrative + refire ── */}
          <div
            style={{
              marginTop: 22,
              paddingTop: 16,
              borderTop: `1px solid ${C.border}`,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 14,
            }}
          >
            <p
              style={{
                flex: 1,
                minWidth: 240,
                margin: 0,
                font: `400 12.5px/1.5 ${SANS}`,
                color: C.muted,
              }}
            >
              {view.memoryNarrative}
            </p>

            <button
              type="button"
              onClick={actions.refire}
              disabled={!view.refireEnabled}
              style={btnStyle}
            >
              {view.refireDone ? <CheckIcon /> : <RefireIcon />}
              {view.refireLabel}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
