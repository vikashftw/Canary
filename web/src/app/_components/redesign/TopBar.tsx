import { C, SANS, MONO } from "./theme";
import type { DashboardView, DashboardActions } from "./types";

export function TopBar({ view, actions }: { view: DashboardView; actions: DashboardActions }) {
  const runBtnBase: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    borderRadius: 999,
    padding: "8px 16px",
    font: `500 13px/1 ${MONO}`,
    cursor: view.running ? "not-allowed" : "pointer",
    border: "1px solid",
    background: view.running ? "rgba(204,120,92,0.08)" : "rgba(204,120,92,0.10)",
    borderColor: view.running ? "rgba(204,120,92,0.4)" : "rgba(204,120,92,0.5)",
    color: C.clay,
  };

  return (
    <header style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" style={{ color: C.clay }}>
        <circle cx="12" cy="13" r="4.5" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="12" cy="13" r="1.4" fill="currentColor" />
        <circle cx="6.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
        <circle cx="12" cy="4.5" r="1.5" fill="currentColor" opacity="0.85" />
        <circle cx="17.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
      </svg>
      <span style={{ font: `600 13px/1 ${SANS}`, letterSpacing: "0.04em", color: C.ink }}>
        Bloodhound
      </span>
      <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 }}>
        {view.showTrigger && (
          <button
            type="button"
            onClick={actions.sentryRun}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              border: `1px solid ${C.border2}`,
              background: "transparent",
              borderRadius: 999,
              padding: "6px 12px",
              font: `500 12px/1 ${MONO}`,
              color: C.muted,
              cursor: "pointer",
            }}
          >
            ⚡ Trigger via Sentry
          </button>
        )}
        <button
          type="button"
          onClick={actions.run}
          disabled={view.running}
          style={runBtnBase}
        >
          {view.running ? (
            <span
              style={{
                height: 12,
                width: 12,
                borderRadius: 999,
                border: "1.5px solid rgba(204,120,92,0.35)",
                borderTopColor: C.clay,
                animation: "bhSpin .7s linear infinite",
                display: "inline-block",
                flexShrink: 0,
              }}
            />
          ) : (
            <svg viewBox="0 0 20 20" width="12" height="12" fill="currentColor">
              <path d="M6 4.5l9 5.5-9 5.5z" />
            </svg>
          )}
          {view.runLabel}
        </button>
      </span>
    </header>
  );
}
