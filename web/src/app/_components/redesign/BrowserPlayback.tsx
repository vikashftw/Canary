import { C, SANS, MONO } from "./theme";
import type { DashboardView, DashboardActions } from "./types";

const globalKeyframes = `
@keyframes bhPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.78); }
}
@keyframes bhFlash {
  0% { opacity: 0.55; }
  100% { opacity: 0; }
}
`;

function GlobalStyles() {
  return <style>{globalKeyframes}</style>;
}

function StaticCheckoutBody({ caught }: { caught: boolean }) {
  const totalStyle: React.CSSProperties = caught
    ? { font: `600 16px/1 ${MONO}`, color: C.clay }
    : { font: `600 16px/1 ${MONO}`, color: C.ink };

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
      {/* Left column — cart */}
      <div>
        <div style={{ font: `600 15px/1 ${SANS}`, color: C.ink }}>
          Your cart
        </div>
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
          {/* Product image placeholder */}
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
            <svg
              viewBox="0 0 24 24"
              width="26"
              height="26"
              fill="none"
            >
              <rect
                x="3"
                y="6"
                width="18"
                height="12"
                rx="2"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </div>

          {/* Product info */}
          <div style={{ flex: 1 }}>
            <div
              style={{ font: `600 13.5px/1.2 ${SANS}`, color: C.ink }}
            >
              Mechanical Keyboard
            </div>
            <div
              style={{
                marginTop: 3,
                font: `400 12px/1 ${MONO}`,
                color: C.muted,
              }}
            >
              $10.00 each
            </div>
          </div>

          {/* Qty pill */}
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
            <span style={{ font: `400 12px/1 ${MONO}`, color: C.muted }}>
              qty
            </span>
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

        <div
          style={{
            marginTop: 14,
            font: `400 12px/1.5 ${SANS}`,
            color: C.muted,
          }}
        >
          Same item added twice — line quantity is 2.
        </div>
      </div>

      {/* Right column — order summary */}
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
          <span style={{ fontFamily: MONO }}>$10.00</span>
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
          <span style={{ font: `600 14px/1 ${SANS}`, color: C.ink }}>
            Total
          </span>
          <span style={totalStyle}>$10.00</span>
        </div>

        {/* Invariant-broken alert — only when caught */}
        {caught && (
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
            <svg
              viewBox="0 0 20 20"
              width="13"
              height="13"
              fill="none"
              style={{ color: C.clay }}
            >
              <path
                d="M10 6v5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="10" cy="14.4" r="1.1" fill="currentColor" />
            </svg>
            <span
              style={{
                font: `500 12px/1.3 ${SANS}`,
                color: C.clay,
              }}
            >
              Invariant broken —{" "}
              <span>expected </span>
              <b style={{ fontFamily: MONO }}>$20.00</b>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function BrowserPlayback({
  view,
  actions,
}: {
  view: DashboardView;
  actions: DashboardActions;
}) {
  const liveDotColor: string = view.liveDotIdle ? C.faint : C.green;

  const liveDotAnimStyle: React.CSSProperties = view.liveDotIdle
    ? {}
    : { animation: "bhPulse 1.8s ease-in-out infinite" };

  return (
    <>
      <GlobalStyles />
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
        {/* Chrome bar */}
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
          {/* Traffic lights */}
          <span style={{ display: "flex", gap: 6 }}>
            <span
              style={{
                height: 11,
                width: 11,
                borderRadius: 999,
                background: C.border2,
              }}
            />
            <span
              style={{
                height: 11,
                width: 11,
                borderRadius: 999,
                background: C.border2,
              }}
            />
            <span
              style={{
                height: 11,
                width: 11,
                borderRadius: 999,
                background: C.border2,
              }}
            />
          </span>

          {/* Address bar */}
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
            <svg
              viewBox="0 0 16 16"
              width="11"
              height="11"
              fill="none"
              style={{ color: C.muted }}
            >
              <rect
                x="3"
                y="7"
                width="10"
                height="6.5"
                rx="1.4"
                stroke="currentColor"
                strokeWidth="1.2"
              />
              <path
                d="M5.2 7V5.4a2.8 2.8 0 0 1 5.6 0V7"
                stroke="currentColor"
                strokeWidth="1.2"
              />
            </svg>
            checkout.acme.store/cart
          </span>

          {/* Live status badge */}
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              font: `500 10px/1 ${MONO}`,
              color: liveDotColor,
            }}
          >
            <span
              style={{
                height: 6,
                width: 6,
                borderRadius: 999,
                background: liveDotColor,
                ...liveDotAnimStyle,
              }}
            />
            {view.browserStatus}
          </span>
        </div>

        {/* Body: live iframe or static checkout */}
        {view.liveViewUrl ? (
          <iframe
            src={view.liveViewUrl}
            title="Browserbase live view"
            allow="fullscreen"
            allowFullScreen
            style={{
              flex: 1,
              width: "100%",
              border: 0,
              display: "block",
              background: C.card,
            }}
          />
        ) : (
          <StaticCheckoutBody caught={view.caught} />
        )}

        {/* Idle overlay — only when idle */}
        {view.idle && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: "rgba(240,238,230,0.82)",
              backdropFilter: "blur(2px)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 14,
            }}
          >
            <button
              type="button"
              onClick={actions.run}
              style={{
                height: 60,
                width: 60,
                borderRadius: 999,
                border: `1px solid ${C.clayBorder2}`,
                background: C.clayRing,
                color: C.clay,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <svg
                viewBox="0 0 20 20"
                width="22"
                height="22"
                fill="currentColor"
              >
                <path d="M6 4.5l9 5.5-9 5.5z" />
              </svg>
            </button>
            <div
              style={{ font: `500 13px/1 ${MONO}`, color: C.muted }}
            >
              Press Run to start the live session
            </div>
          </div>
        )}

        {/* Caught flash overlay — only when flash */}
        {view.flash && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: C.clay,
              pointerEvents: "none",
              animation: "bhFlash .7s ease-out forwards",
            }}
          />
        )}
      </div>
    </>
  );
}
