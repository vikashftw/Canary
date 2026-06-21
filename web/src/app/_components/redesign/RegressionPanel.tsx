import { C, SANS, MONO, cardShell, panelHeader, eyebrow } from "./theme";
import type { DashboardView, MiniStateVM } from "./types";

export function RegressionPanel({ view }: { view: DashboardView }) {
  const { testPassing, miniStates } = view;

  const testBadgeStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    border: `1px solid ${testPassing ? C.greenBorder : C.border}`,
    background: testPassing ? C.greenBg : C.card2,
    borderRadius: 999,
    padding: "5px 10px",
    font: `500 11px/1 ${MONO}`,
    color: testPassing ? C.green : C.muted,
    flexShrink: 0,
  };

  const testBadgeLabel = testPassing ? "✓ passing" : "pending";

  return (
    <div style={cardShell}>
      {/* header */}
      <div style={panelHeader}>
        <span
          style={{
            height: 6,
            width: 6,
            borderRadius: 999,
            background: C.green,
            flexShrink: 0,
          }}
        />
        <span style={eyebrow}>Regression · test + watch</span>
      </div>

      {/* body */}
      <div style={{ padding: 18 }}>
        {/* top row: manufactured test + badge */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 14,
          }}
        >
          <div>
            <div
              style={{
                font: `600 10px/1 ${MONO}`,
                letterSpacing: "0.16em",
                textTransform: "uppercase",
                color: C.muted,
              }}
            >
              Manufactured test
            </div>
            <code
              style={{
                display: "inline-block",
                marginTop: 8,
                background: C.card2,
                border: `1px solid ${C.border}`,
                borderRadius: 6,
                padding: "5px 8px",
                font: `400 12px/1 ${MONO}`,
                color: C.ink,
              }}
            >
              tests/regression/checkout_total.spec.ts
            </code>
          </div>
          <span style={testBadgeStyle}>{testBadgeLabel}</span>
        </div>

        {/* narrative */}
        <p
          style={{
            margin: "16px 0 0",
            font: `400 13px/1.5 ${SANS}`,
            color: C.muted,
          }}
        >
          The fix lands and the test locks it in — the suite grows into the case
          nobody tested. The Sentry issue is marked{" "}
          <span style={{ color: C.green }}>resolved</span>; if the bug ever
          recurs, Sentry flags it{" "}
          <span style={{ color: C.clay }}>regressed</span> and it resurfaces
          here.
        </p>

        {/* mini-state grid */}
        <div
          style={{
            marginTop: 18,
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 8,
          }}
        >
          {miniStates.map((m: MiniStateVM, i: number) => (
            <div
              key={i}
              style={{
                border: `1px solid ${m.on ? C.greenBorderSoft : C.border}`,
                background: m.on ? C.greenBgSoft : C.card2,
                borderRadius: 9,
                padding: "9px 11px",
              }}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <span
                  style={{
                    height: 6,
                    width: 6,
                    borderRadius: 999,
                    background: m.on ? C.green : C.faint,
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    font: `500 11px/1 ${MONO}`,
                    textTransform: "capitalize",
                    color: m.on ? C.green : C.muted,
                  }}
                >
                  {m.label}
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
