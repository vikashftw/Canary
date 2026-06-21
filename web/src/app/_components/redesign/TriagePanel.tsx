import { C, SANS, MONO, cardShell, panelHeader, eyebrow } from "./theme";
import type { DashboardView } from "./types";

export function TriagePanel({ view }: { view: DashboardView }) {
  void view;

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
        <span style={eyebrow}>Triage · root cause + fix</span>
      </div>

      {/* body */}
      <div style={{ padding: 18 }}>
        {/* chip row */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 14,
          }}
        >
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
            fix → find_2f1c9a7e…
          </span>
        </div>

        {/* prose */}
        <p
          style={{
            margin: "0 0 14px",
            font: `400 13px/1.5 ${SANS}`,
            color: C.ink,
          }}
        >
          computeTotal sums each line&apos;s unitPrice once instead of the full
          line cost (unitPrice × qty) in{" "}
          <span
            style={{
              fontFamily: MONO,
              fontSize: 12,
            }}
          >
            api/checkout/_cart.ts
          </span>
          .
        </p>

        {/* diff block */}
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
          <div style={{ padding: "0 14px", color: C.muted }}>
            --- a/web/src/app/api/checkout/_cart.ts
          </div>
          <div style={{ padding: "0 14px", color: C.muted }}>
            +++ b/web/src/app/api/checkout/_cart.ts
          </div>
          <div style={{ padding: "0 14px", color: C.muted }}>@@</div>
          <div
            style={{
              padding: "0 14px",
              background: C.clayBg,
              color: C.clay,
            }}
          >
            -{"    "}total += line.unitPrice;
          </div>
          <div
            style={{
              padding: "0 14px",
              background: C.greenBg,
              color: C.green,
            }}
          >
            +{"    "}total += line.lineTotal;
          </div>
        </pre>
      </div>
    </div>
  );
}
