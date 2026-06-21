"use client";

// AutonomyBrowser — the optional "wow" live window. Mirrors BrowserPlayback's
// chrome frame + Browserbase iframe seam, but driven by the autonomy state:
//   • state.liveViewUrl present → embed the live agent view.
//   • otherwise → a tasteful static checkout placeholder. When the agent is in
//     an anomaly beat the order total turns clay + an "invariant broken" note
//     shows, so even the placeholder tells the story.
//
// Never crashes on missing fields; renders calmly at the monitoring baseline.

import { C, SANS, MONO } from "./theme";
import type { AgentPhase } from "../../../lib/autonomy-types";

function StaticCheckout({ anomaly }: { anomaly: boolean }) {
  const totalStyle: React.CSSProperties = {
    font: `600 16px/1 ${MONO}`,
    color: anomaly ? C.clay : C.ink,
  };
  return (
    <div
      style={{
        flex: 1,
        display: "grid",
        gridTemplateColumns: "1.25fr 1fr",
        gap: 18,
        padding: "22px 24px",
      }}
    >
      {/* cart */}
      <div>
        <div style={{ font: `600 15px/1 ${SANS}`, color: C.ink }}>Your cart</div>
        <div
          style={{
            marginTop: 16,
            display: "flex",
            gap: 13,
            alignItems: "center",
            paddingBottom: 16,
            borderBottom: `1px solid ${C.hair}`,
          }}
        >
          <div
            style={{
              height: 54,
              width: 54,
              borderRadius: 10,
              background: C.card2,
              border: `1px solid ${C.border}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: C.faint,
            }}
          >
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none">
              <rect x="3" y="6" width="18" height="12" rx="2" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ font: `600 13.5px/1.2 ${SANS}`, color: C.ink }}>Mechanical Keyboard</div>
            <div style={{ marginTop: 3, font: `400 12px/1 ${MONO}`, color: C.muted }}>$10.00 each</div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              border: `1px solid ${C.border}`,
              borderRadius: 999,
              padding: "4px 4px 4px 12px",
            }}
          >
            <span style={{ font: `400 12px/1 ${MONO}`, color: C.muted }}>qty</span>
            <span
              style={{
                height: 24,
                width: 24,
                borderRadius: 999,
                background: C.card2,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                font: `600 13px/1 ${MONO}`,
                color: C.ink,
              }}
            >
              2
            </span>
          </div>
        </div>
        <div style={{ marginTop: 14, font: `400 12px/1.5 ${SANS}`, color: C.muted }}>
          Same item added twice — line quantity is 2.
        </div>
      </div>

      {/* order summary */}
      <div
        style={{
          background: C.card2,
          border: `1px solid ${C.border}`,
          borderRadius: 12,
          padding: 16,
          alignSelf: "start",
        }}
      >
        <div
          style={{
            font: `500 11px/1 ${MONO}`,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: C.muted,
          }}
        >
          Order summary
        </div>
        <div
          style={{
            marginTop: 14,
            display: "flex",
            justifyContent: "space-between",
            font: `400 13px/1 ${SANS}`,
            color: C.ink,
          }}
        >
          <span>Subtotal</span>
          <span style={{ fontFamily: MONO }}>{anomaly ? "$10.00" : "$20.00"}</span>
        </div>
        <div
          style={{
            marginTop: 10,
            display: "flex",
            justifyContent: "space-between",
            font: `400 13px/1 ${SANS}`,
            color: C.muted,
          }}
        >
          <span>Shipping</span>
          <span style={{ fontFamily: MONO }}>Free</span>
        </div>
        <div
          style={{
            marginTop: 14,
            paddingTop: 14,
            borderTop: `1px solid ${C.border}`,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span style={{ font: `600 14px/1 ${SANS}`, color: C.ink }}>Total</span>
          <span style={totalStyle}>{anomaly ? "$10.00" : "$20.00"}</span>
        </div>

        {anomaly && (
          <div
            style={{
              marginTop: 10,
              display: "flex",
              alignItems: "center",
              gap: 7,
              background: C.clayBg,
              border: `1px solid ${C.clayBorder}`,
              borderRadius: 8,
              padding: "7px 10px",
            }}
          >
            <svg viewBox="0 0 20 20" width="13" height="13" fill="none" style={{ color: C.clay }}>
              <path d="M10 6v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <circle cx="10" cy="14.4" r="1.1" fill="currentColor" />
            </svg>
            <span style={{ font: `500 12px/1.3 ${SANS}`, color: C.clay }}>
              Invariant broken — expected <b style={{ fontFamily: MONO }}>$20.00</b>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function AutonomyBrowser({
  liveViewUrl,
  phase,
  running,
}: {
  liveViewUrl?: string;
  phase: AgentPhase;
  running: boolean;
}) {
  const anomaly = phase !== "monitoring" && phase !== "resolved" && phase !== "skipped";
  const live = !!liveViewUrl;
  const dotColor = !running ? C.faint : live ? C.green : anomaly ? C.clay : C.green;

  return (
    <div
      style={{
        position: "relative",
        background: C.card,
        border: `1px solid ${C.border}`,
        borderRadius: 16,
        overflow: "hidden",
        boxShadow: "0 24px 60px -18px rgba(40,30,20,0.22)",
        minHeight: 380,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* chrome bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "11px 14px",
          borderBottom: `1px solid ${C.border}`,
          background: C.card2,
        }}
      >
        <span style={{ display: "flex", gap: 6 }}>
          <span style={{ height: 11, width: 11, borderRadius: 999, background: C.border2 }} />
          <span style={{ height: 11, width: 11, borderRadius: 999, background: C.border2 }} />
          <span style={{ height: 11, width: 11, borderRadius: 999, background: C.border2 }} />
        </span>
        <span
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            gap: 7,
            justifyContent: "center",
            background: C.card,
            border: `1px solid ${C.border}`,
            borderRadius: 999,
            padding: "5px 12px",
            maxWidth: 340,
            margin: "0 auto",
            font: `400 12px/1 ${MONO}`,
            color: C.muted,
          }}
        >
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none" style={{ color: C.muted }}>
            <rect x="3" y="7" width="10" height="6.5" rx="1.4" stroke="currentColor" strokeWidth="1.2" />
            <path d="M5.2 7V5.4a2.8 2.8 0 0 1 5.6 0V7" stroke="currentColor" strokeWidth="1.2" />
          </svg>
          checkout.acme.store/cart
        </span>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            font: `500 10px/1 ${MONO}`,
            color: dotColor,
          }}
        >
          <span
            style={{
              height: 6,
              width: 6,
              borderRadius: 999,
              background: dotColor,
              ...(running ? { animation: "bhPulse 1.8s ease-in-out infinite" } : {}),
            }}
          />
          {live ? "LIVE" : running ? "WATCHING" : "IDLE"}
        </span>
      </div>

      {/* body: live iframe or static checkout */}
      {live ? (
        <iframe
          src={liveViewUrl}
          title="Browserbase live view"
          allow="fullscreen"
          allowFullScreen
          style={{ flex: 1, width: "100%", border: 0, display: "block", background: C.card }}
        />
      ) : (
        <StaticCheckout anomaly={anomaly} />
      )}
    </div>
  );
}
