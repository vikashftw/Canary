import { C, SANS, MONO } from "./theme";
import type { DashboardView, SimilarMatchVM, IssueState } from "./types";

// ---------------------------------------------------------------------------
// Badge style builder
// ---------------------------------------------------------------------------

type BadgeTokens = [string, string, string]; // [border, bg, color]

const STATE_BADGE_TOKENS: Record<IssueState, BadgeTokens> = {
  resolved: [C.greenBorder, C.greenBg, C.green],
  regressed: [C.clayBorder, C.clayBg, C.clay],
  unresolved: [C.clayBorder, C.clayBg, C.clay],
};

function stateBadgeStyle(state: IssueState): React.CSSProperties {
  const [borderColor, background, color] = STATE_BADGE_TOKENS[state];
  return {
    display: "inline-flex",
    alignItems: "center",
    flex: "none",
    border: `1px solid ${borderColor}`,
    background,
    borderRadius: 999,
    padding: "3px 8px",
    font: `500 10px/1 ${MONO}`,
    color,
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function RedisRecall({ view }: { view: DashboardView }) {
  return (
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
            background: C.clay,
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
          Redis recall · agent memory
        </span>
      </div>

      {/* ── Body ── */}
      <div style={{ padding: 18 }}>

        {/* Chip row */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
            marginBottom: 16,
          }}
        >
          {/* k-NN badge */}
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
            k-NN vector search
          </span>

          {/* cosine chip */}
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
            in-memory cosine
          </span>

          {/* Query label */}
          <span
            style={{
              marginLeft: "auto",
              font: `400 11px/1 ${MONO}`,
              color: C.muted,
            }}
          >
            &ldquo;have we seen this bug before?&rdquo;
          </span>
        </div>

        {/* ── 2-col grid ── */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 16,
          }}
        >
          {/* Left — 95% highlight card */}
          <div
            style={{
              border: `1px solid ${C.clayBorder}`,
              background: C.clayBgSoft,
              borderRadius: 10,
              padding: 14,
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span
                style={{
                  font: `600 18px/1 ${MONO}`,
                  color: C.clay,
                }}
              >
                95%
              </span>
              <span
                style={{
                  font: `400 13px/1.3 ${SANS}`,
                  color: C.ink,
                }}
              >
                similar to a bug Bloodhound already
              </span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  border: `1px solid ${C.greenBorder}`,
                  background: C.greenBg,
                  borderRadius: 999,
                  padding: "4px 9px",
                  font: `500 11px/1 ${MONO}`,
                  color: C.green,
                }}
              >
                resolved
              </span>
            </div>

            <div
              style={{
                marginTop: 12,
                font: `600 10px/1 ${MONO}`,
                letterSpacing: "0.16em",
                textTransform: "uppercase",
                color: C.green,
              }}
            >
              Skip to the known fix
            </div>

            <p
              style={{
                margin: "7px 0 0",
                font: `400 12.5px/1.45 ${SANS}`,
                color: C.ink,
              }}
            >
              Order total ignored quantity — fixed by multiplying unitPrice ×
              qty in computeTotal. Re-use it instead of re-triaging.
            </p>
          </div>

          {/* Right — similar matches list */}
          <div>
            <ol
              style={{
                listStyle: "none",
                margin: 0,
                padding: 0,
                display: "flex",
                flexDirection: "column",
                gap: 11,
              }}
            >
              {view.similarMatches.map((sm: SimilarMatchVM, i: number) => (
                <li
                  key={i}
                  style={{ display: "flex", alignItems: "center", gap: 11 }}
                >
                  {/* Percent */}
                  <span
                    style={{
                      width: 38,
                      flex: "none",
                      textAlign: "right",
                      font: `400 12px/1 ${MONO}`,
                      color: C.ink,
                    }}
                  >
                    {sm.percent}
                  </span>

                  {/* Bar track */}
                  <span
                    style={{
                      height: 6,
                      width: 72,
                      flex: "none",
                      borderRadius: 999,
                      background: C.card2,
                      overflow: "hidden",
                    }}
                  >
                    <span
                      style={{
                        display: "block",
                        height: "100%",
                        borderRadius: 999,
                        background: "rgba(204,120,92,0.7)",
                        width: sm.barWidth,
                      }}
                    />
                  </span>

                  {/* Observed label */}
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      font: `400 12.5px/1.3 ${SANS}`,
                      color: C.ink,
                    }}
                  >
                    {sm.observed}
                  </span>

                  {/* State badge */}
                  <span style={stateBadgeStyle(sm.state)}>{sm.state}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* Footer note */}
        <p
          style={{
            margin: "16px 0 0",
            paddingTop: 13,
            borderTop: `1px solid ${C.border}`,
            font: `400 12px/1.5 ${SANS}`,
            color: C.muted,
          }}
        >
          Redis isn&rsquo;t just a cache here — it&rsquo;s the agent&rsquo;s
          semantic memory. The nearest past finding (by embedding cosine) lets
          triage reuse a known fix instead of re-deriving it.
        </p>
      </div>
    </div>
  );
}
