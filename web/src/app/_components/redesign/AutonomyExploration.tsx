"use client";

// AutonomyExploration — THE MOAT, made visible.
//
// The autonomous agent doesn't replay a scripted test. It DRIVES the checkout UI
// like a chaos-user, walking product×quantity combos nobody wrote a test for, and
// asserting one general business invariant on each:
//
//     order total === Σ line totals
//
// This panel renders that walk live: every combo it tried, the observed total vs
// the Σ it expected, and a ✓/✗ marker. The combo where the invariant breaks is
// highlighted clay with a "CAUGHT — silent bug" badge — the agent found the silent
// bug ITSELF, in a state no test covers, and emits the regression test as output.
//
// Driven entirely by state.exploration (the frozen Exploration contract). Renders
// gracefully across all states:
//   • undefined / empty steps → a calm, intentional "agent idle" panel
//   • active with steps       → combos animate in, "driving…" pulse
//   • caughtIndex set         → the violating combo is the clay punchline
// Never crashes on a missing field.

import { C, SANS, MONO } from "./theme";
import type {
  AutonomyState,
  Exploration,
  ExplorationStep,
} from "../../../lib/autonomy-types";

const DEFAULT_INVARIANT = "order total === Σ line totals";
const DEFAULT_TARGET = "checkout";

function money(n: number): string {
  if (typeof n !== "number" || Number.isNaN(n)) return "$—";
  // Whole dollars stay tight ($26); cents show two places ($26.50).
  const whole = Math.round(n) === n;
  return `$${whole ? n.toLocaleString() : n.toFixed(2)}`;
}

// ── one combo row ──────────────────────────────────────────────────────────
function StepRow({
  step,
  index,
  caught,
}: {
  step: ExplorationStep;
  index: number;
  caught: boolean;
}) {
  const ok = !!step.ok && !caught;
  const accent = ok ? C.green : C.clay;

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "auto 1fr auto auto",
        alignItems: "center",
        gap: 12,
        padding: "9px 12px",
        borderRadius: 10,
        border: `1px solid ${caught ? C.clayBorder2 : C.border}`,
        background: caught ? C.clayBgStrong : C.card2,
        animation: "bhAuditIn .35s ease both",
      }}
    >
      {/* index pill */}
      <span
        style={{
          flexShrink: 0,
          minWidth: 22,
          textAlign: "center",
          font: `600 10px/1 ${MONO}`,
          color: C.faint,
        }}
      >
        {String(index + 1).padStart(2, "0")}
      </span>

      {/* combo label */}
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            font: `600 13px/1.3 ${SANS}`,
            color: caught ? C.clay : C.ink,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {step.combo || `${step.productId ?? "item"} × ${step.qty ?? 1}`}
        </div>
        {caught ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              marginTop: 5,
              border: `1px solid ${C.clayBorder3}`,
              background: C.clayBg,
              borderRadius: 999,
              padding: "3px 8px",
              font: `700 9.5px/1 ${MONO}`,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: C.clay,
            }}
          >
            <span
              style={{
                height: 5,
                width: 5,
                borderRadius: 999,
                background: C.clay,
                animation: "bhPulse 1.5s ease-in-out infinite",
              }}
            />
            Caught — silent bug
          </span>
        ) : null}
      </div>

      {/* observed (vs) expected — the invariant, evaluated */}
      <div
        style={{
          justifySelf: "end",
          display: "flex",
          alignItems: "center",
          gap: 7,
          font: `600 12px/1 ${MONO}`,
          whiteSpace: "nowrap",
        }}
      >
        <span style={{ color: caught ? C.clay : C.ink }}>{money(step.observedTotal)}</span>
        <span style={{ color: C.faint, fontWeight: 400 }}>{ok ? "=" : "✕"}</span>
        <span style={{ color: C.muted, fontWeight: 400 }}>Σ {money(step.expectedTotal)}</span>
      </div>

      {/* ✓ / ✗ marker */}
      <span
        style={{
          flexShrink: 0,
          height: 20,
          width: 20,
          borderRadius: 999,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          border: `1px solid ${ok ? C.greenBorder : C.clayBorder2}`,
          background: ok ? C.greenBg : C.clayBg,
          color: accent,
          font: `700 11px/1 ${MONO}`,
        }}
        title={ok ? "invariant held" : "invariant violated"}
        aria-label={ok ? "ok" : "violation"}
      >
        {ok ? "✓" : "✗"}
      </span>
    </div>
  );
}

// ── idle / empty state ─────────────────────────────────────────────────────
function IdleState({ invariant, target }: { invariant: string; target: string }) {
  return (
    <div style={{ padding: 18 }}>
      <div
        style={{
          minHeight: 132,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          gap: 12,
          padding: "8px 16px",
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            border: `1px solid ${C.border2}`,
            background: C.card2,
            borderRadius: 999,
            padding: "5px 11px",
            font: `500 10px/1 ${MONO}`,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: C.muted,
          }}
        >
          <span style={{ height: 5, width: 5, borderRadius: 999, background: C.faint }} />
          Agent idle
        </span>
        <p style={{ margin: 0, font: `400 13px/1.55 ${SANS}`, color: C.muted, maxWidth: 380 }}>
          Will drive <span style={{ color: C.ink }}>{target}</span> and assert the invariant
          across product × quantity combos on the next pass — including states no test covers.
        </p>
        <code
          style={{
            display: "inline-block",
            background: C.card2,
            border: `1px solid ${C.border}`,
            borderRadius: 8,
            padding: "6px 10px",
            font: `500 11.5px/1 ${MONO}`,
            color: C.ink,
          }}
        >
          {invariant}
        </code>
      </div>
    </div>
  );
}

export function AutonomyExploration({
  state,
  exploration: explorationProp,
}: {
  state?: AutonomyState;
  exploration?: Exploration;
}) {
  const exploration = explorationProp ?? state?.exploration;
  const steps: ExplorationStep[] = Array.isArray(exploration?.steps)
    ? exploration!.steps
    : [];
  const invariant = exploration?.invariant || DEFAULT_INVARIANT;
  const target = exploration?.target || DEFAULT_TARGET;
  const active = !!exploration?.active;
  const caughtIndex =
    typeof exploration?.caughtIndex === "number" ? exploration.caughtIndex : -1;
  const caught = caughtIndex >= 0;

  const hasSteps = steps.length > 0;
  const headerDot = caught ? C.clay : hasSteps ? C.green : C.faint;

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
          padding: "13px 18px",
          borderBottom: `1px solid ${C.border}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              height: 6,
              width: 6,
              borderRadius: 999,
              background: headerDot,
              flexShrink: 0,
              ...(active || caught ? { animation: "bhPulse 1.8s ease-in-out infinite" } : {}),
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
            Autonomous UI testing
          </span>

          {/* live "driving…" pulse */}
          {active ? (
            <span
              style={{
                marginLeft: "auto",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                border: `1px solid ${C.clayBorder}`,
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
                  animation: "bhPulse 1.4s ease-in-out infinite",
                }}
              />
              driving…
            </span>
          ) : (
            <span
              style={{
                marginLeft: "auto",
                font: `400 11px/1 ${MONO}`,
                color: C.faint,
              }}
            >
              {caught ? "caught" : hasSteps ? "asserting" : "idle"}
            </span>
          )}
        </div>

        {/* subline: the invariant being asserted on the target */}
        <div
          style={{
            marginTop: 9,
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            font: `400 12px/1.3 ${SANS}`,
            color: C.muted,
          }}
        >
          <span>asserting</span>
          <code
            style={{
              background: C.card2,
              border: `1px solid ${C.border}`,
              borderRadius: 6,
              padding: "3px 7px",
              font: `600 11.5px/1 ${MONO}`,
              color: C.ink,
            }}
          >
            {invariant}
          </code>
          <span>
            on <span style={{ color: C.ink }}>{target}</span>
          </span>
        </div>
      </div>

      {/* body */}
      {hasSteps ? (
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            maxHeight: 330,
            padding: "12px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {/* column legend */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "auto 1fr auto auto",
              gap: 12,
              padding: "0 12px 2px",
              font: `600 9px/1 ${MONO}`,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              color: C.faint,
            }}
          >
            <span>#</span>
            <span>combo driven</span>
            <span style={{ justifySelf: "end" }}>observed · Σ expected</span>
            <span aria-hidden="true" style={{ width: 20 }} />
          </div>

          {steps.map((step, i) => (
            <StepRow
              key={`${step.combo ?? step.productId ?? "step"}-${i}`}
              step={step}
              index={i}
              caught={i === caughtIndex}
            />
          ))}
        </div>
      ) : (
        <IdleState invariant={invariant} target={target} />
      )}

      {/* footer — reinforce the moat */}
      <div
        style={{
          padding: "11px 18px",
          borderTop: `1px solid ${C.border}`,
          font: `400 11.5px/1.5 ${SANS}`,
          color: C.muted,
        }}
      >
        {caught ? (
          <>
            Caught a <span style={{ color: C.clay }}>silent bug</span> in a state no test
            covers — and emits the regression test as output.
          </>
        ) : (
          <>
            Asserts a general invariant across states no test covers — and emits the
            regression test as output.
          </>
        )}
      </div>
    </div>
  );
}
