"use client";

// Case1Invariant — the UI-invariant test demo view (Case 1 of 2).
//
// An agent drives checkout, asserts cart.total === Σ lineTotals, catches the
// silent $26 ≠ $52 bug, and re-verifies the fix in a fresh Browserbase sandbox.
//
// LOGIC: ported directly from LiveAgentPanel.tsx — two independent run/poll
// pairs, same AbortController + setInterval pattern. Only the rendering layer
// is replaced: all UI uses theme.ts inline styles (C, SANS, MONO, cardShell,
// panelHeader, eyebrow) matching the rest of the redesign. No Tailwind.
//
// REACT 19 HOOK SAFETY: state is never set synchronously in a useEffect body.
// The poll async function runs inside a setInterval callback; state updates
// live only inside .then/.catch continuations — exactly as LiveAgentPanel does.

import { useCallback, useEffect, useRef, useState } from "react";
import { C, SANS, MONO, cardShell, panelHeader, eyebrow } from "./theme";
import { AutonomyKeyframes } from "./AutonomyKeyframes";

// ---------------------------------------------------------------------------
// Types (mirrored from LiveAgentPanel)
// ---------------------------------------------------------------------------

type AgentStatus = "starting" | "live" | "caught" | "clean" | "error";

interface AgentRun {
  runId: string;
  status: AgentStatus;
  sessionId?: string;
  liveViewUrl?: string;
  replayUrl?: string;
  expected?: string;
  observed?: string;
  traceId?: string;
  findingId?: string;
  error?: string;
  startedAt: string;
  log: string[];
}

const TERMINAL: Set<AgentStatus> = new Set(["caught", "clean", "error"]);

// ---------------------------------------------------------------------------
// Fullscreen browser overlay
// ---------------------------------------------------------------------------

/**
 * FullscreenBrowser — wraps any browser-chrome content in a fixed overlay.
 * Triggered by a small expand icon on the chrome bar; dismissed by the ✕
 * button or Esc key. The Esc listener lives in a useEffect with cleanup so
 * no synchronous setState ever fires inside the effect body.
 */
function FullscreenBrowser({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // Esc closes — safe pattern: listener registered in effect, cleanup returns.
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: C.bg,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Fullscreen close bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          padding: "8px 14px",
          borderBottom: `1px solid ${C.border}`,
          background: C.card2,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Exit fullscreen"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "5px 12px",
            borderRadius: 999,
            border: `1px solid ${C.border2}`,
            background: C.card,
            color: C.muted,
            font: `500 11px/1 ${MONO}`,
            cursor: "pointer",
          }}
        >
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden>
            <path
              d="M10 3h3v3M6 13H3v-3M3 3l4 4M13 13l-4-4"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Exit fullscreen · Esc
        </button>
      </div>
      {/* Content fills the rest */}
      <div style={{ flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }}>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Static checkout body — REAL catalog: Team Seat $26 × qty 2 → should be $52
// ---------------------------------------------------------------------------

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
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none">
              <rect x="3" y="8" width="18" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
              <path d="M8 8V6a4 4 0 0 1 8 0v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              <circle cx="9.5" cy="13.5" r="1" fill="currentColor" />
              <circle cx="14.5" cy="13.5" r="1" fill="currentColor" />
            </svg>
          </div>

          {/* Product info */}
          <div style={{ flex: 1 }}>
            <div style={{ font: `600 13.5px/1.2 ${SANS}`, color: C.ink }}>Team Seat</div>
            <div style={{ marginTop: 3, font: `400 12px/1 ${MONO}`, color: C.muted }}>
              $26.00 each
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
          Same seat added twice — line quantity is 2.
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
          <span style={{ fontFamily: MONO }}>$26.00</span>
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
          <span style={totalStyle}>$26.00</span>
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
            <svg viewBox="0 0 20 20" width="13" height="13" fill="none" style={{ color: C.clay, flexShrink: 0 }}>
              <path d="M10 6v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <circle cx="10" cy="14.4" r="1.1" fill="currentColor" />
            </svg>
            <span style={{ font: `500 12px/1.3 ${SANS}`, color: C.clay }}>
              Invariant broken — expected{" "}
              <b style={{ fontFamily: MONO }}>$52.00</b>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ChromeWindow — browser-chrome frame with optional fullscreen toggle
// ---------------------------------------------------------------------------

function ChromeWindow({
  liveViewUrl,
  isLive,
  caught,
  isIdle,
  onIdleRun,
  accentColor,
  label,
}: {
  liveViewUrl?: string;
  isLive: boolean;
  caught: boolean;
  isIdle: boolean;
  onIdleRun?: () => void;
  accentColor: string;
  label: string;
}) {
  const [fullscreen, setFullscreen] = useState(false);
  const handleClose = useCallback(() => setFullscreen(false), []);

  const liveDotColor = isLive ? accentColor : C.faint;
  const liveDotAnim: React.CSSProperties = isLive
    ? { animation: "bhPulse 1.8s ease-in-out infinite" }
    : {};

  const chromeBar = (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "11px 14px",
        borderBottom: `1px solid ${C.border}`,
        background: C.card2,
        flexShrink: 0,
      }}
    >
      {/* Traffic lights */}
      <span style={{ display: "flex", gap: 6 }}>
        <span style={{ height: 11, width: 11, borderRadius: 999, background: C.border2 }} />
        <span style={{ height: 11, width: 11, borderRadius: 999, background: C.border2 }} />
        <span style={{ height: 11, width: 11, borderRadius: 999, background: C.border2 }} />
      </span>

      {/* Address pill */}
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

      {/* Live badge dot */}
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          font: `500 10px/1 ${MONO}`,
          color: liveDotColor,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            height: 6,
            width: 6,
            borderRadius: 999,
            background: liveDotColor,
            ...liveDotAnim,
          }}
        />
        {isLive ? "LIVE" : "IDLE"}
      </span>

      {/* Fullscreen toggle */}
      <button
        type="button"
        onClick={() => setFullscreen(true)}
        aria-label={`Expand ${label} to fullscreen`}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          height: 24,
          width: 24,
          borderRadius: 6,
          border: `1px solid ${C.border2}`,
          background: "transparent",
          color: C.muted,
          cursor: "pointer",
          flexShrink: 0,
          padding: 0,
        }}
      >
        <svg viewBox="0 0 16 16" width="11" height="11" fill="none" aria-hidden>
          <path
            d="M10 2h4v4M6 14H2v-4M2 2l5 5M14 14l-5-5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );

  const body = (
    <div style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", minHeight: 0 }}>
      {liveViewUrl ? (
        <iframe
          src={liveViewUrl}
          title={`Browserbase live view — ${label}`}
          allow="fullscreen"
          allowFullScreen
          style={{ flex: 1, width: "100%", border: 0, display: "block", background: C.card }}
        />
      ) : (
        <StaticCheckoutBody caught={caught} />
      )}

      {/* Idle overlay */}
      {isIdle && (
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
            onClick={onIdleRun}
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
            <svg viewBox="0 0 20 20" width="22" height="22" fill="currentColor">
              <path d="M6 4.5l9 5.5-9 5.5z" />
            </svg>
          </button>
          <div style={{ font: `500 13px/1 ${MONO}`, color: C.muted }}>
            Press Run to start the live session
          </div>
        </div>
      )}
    </div>
  );

  const frameStyle: React.CSSProperties = {
    position: "relative",
    background: C.card,
    border: `1px solid ${C.border}`,
    borderRadius: 16,
    overflow: "hidden",
    boxShadow: "0 24px 60px -18px rgba(40,30,20,0.22)",
    minHeight: 380,
    display: "flex",
    flexDirection: "column",
  };

  return (
    <>
      {/* Inline frame */}
      <div style={frameStyle}>
        {chromeBar}
        {body}
      </div>

      {/* Fullscreen overlay */}
      <FullscreenBrowser open={fullscreen} onClose={handleClose}>
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            background: C.card,
            overflow: "hidden",
          }}
        >
          {chromeBar}
          {body}
        </div>
      </FullscreenBrowser>
    </>
  );
}

// ---------------------------------------------------------------------------
// AgentAuditLog — right-column panel driven by run status
// ---------------------------------------------------------------------------

interface AuditEntry {
  id: string;
  lead: string;
  detail?: string;
  caught?: boolean;
  tone: "muted" | "ink" | "clay" | "green";
}

const toneColor: Record<AuditEntry["tone"], string> = {
  muted: C.muted,
  ink: C.ink,
  clay: C.clay,
  green: C.green,
};

function AuditRow({ e }: { e: AuditEntry }) {
  const rowStyle: React.CSSProperties = e.caught
    ? {
        display: "flex",
        flexDirection: "column",
        gap: 3,
        margin: "6px -12px",
        padding: "11px 12px",
        borderRadius: 9,
        background: C.clayAuditBg,
        border: `1px solid ${C.clayAuditBorder}`,
        animation: "bhAuditIn .35s ease both",
      }
    : {
        display: "flex",
        flexDirection: "column",
        gap: 2,
        padding: "9px 0",
        borderBottom: `1px solid ${C.hair}`,
        animation: "bhAuditIn .35s ease both",
      };

  const leadStyle: React.CSSProperties = e.caught
    ? { font: `600 15px/1.35 ${SANS}`, color: C.clay }
    : { font: `600 13px/1.35 ${SANS}`, color: toneColor[e.tone] };

  return (
    <div style={rowStyle}>
      <span style={leadStyle}>{e.lead}</span>
      {e.detail && (
        <span style={{ font: `400 12px/1.4 ${SANS}`, color: C.muted }}>{e.detail}</span>
      )}
    </div>
  );
}

function buildAuditEntries(
  status: AgentStatus | null,
  launching: boolean,
  run: AgentRun | null,
  isPhase2: boolean,
): AuditEntry[] {
  if (!status && !launching) return [];
  const entries: AuditEntry[] = [];

  // Step 1 — always shown once started
  entries.push({
    id: "spawn",
    lead: "Agent spawned · Browserbase session",
    detail: run?.sessionId ? `session ${run.sessionId.slice(0, 8)}…` : "initializing…",
    tone: "ink",
  });

  if (status === "starting" || status === "live" || status === "caught" || status === "clean" || status === "error") {
    entries.push({
      id: "drive",
      lead: isPhase2
        ? "Driving checkout · add Team Seat ×2 (fix applied)"
        : "Driving checkout · add Team Seat ×2",
      detail: "navigating cart → asserting invariant",
      tone: "ink",
    });
  }

  if (status === "caught") {
    entries.push({
      id: "caught",
      lead: "CAUGHT — total $26 ≠ line items $52",
      detail: "computeTotal ignores quantity · off by $26",
      caught: true,
      tone: "clay",
    });
    if (run?.findingId) {
      entries.push({
        id: "filed",
        lead: `Finding filed · trace ${run.findingId.slice(0, 10)}…`,
        detail: run.replayUrl ? "replay available" : "logged to Sentry",
        tone: "clay",
      });
    }
  }

  if (status === "clean") {
    entries.push({
      id: "clean",
      lead: "FIX VERIFIED — total $52 matches line items",
      detail: "invariant holds · cart.total === Σ lineItems",
      tone: "green",
    });
  }

  if (status === "error") {
    entries.push({
      id: "error",
      lead: `Error — ${run?.error ?? "agent failed"}`,
      detail: "check logs",
      tone: "clay",
    });
  }

  return entries;
}

function AgentAuditLog({
  status,
  launching,
  run,
  accentColor,
  isPhase2,
  isIdle,
}: {
  status: AgentStatus | null;
  launching: boolean;
  run: AgentRun | null;
  accentColor: string;
  isPhase2: boolean;
  isIdle: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const entries = buildAuditEntries(status, launching, run, isPhase2);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length]);

  const dotColor = isIdle ? C.faint : accentColor;
  const dotAnim: React.CSSProperties = (!isIdle && (status === "live" || launching))
    ? { animation: "bhPulse 1.8s ease-in-out infinite" }
    : {};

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
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "13px 16px",
          borderBottom: `1px solid ${C.border}`,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            height: 6,
            width: 6,
            borderRadius: 999,
            background: dotColor,
            flexShrink: 0,
            ...dotAnim,
          }}
        />
        <span style={eyebrow}>Agent Activity</span>
        <span style={{ marginLeft: "auto", font: `400 11px/1 ${MONO}`, color: C.faint }}>
          action · step
        </span>
      </div>

      {/* Body */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "8px 16px 14px",
        }}
      >
        {isIdle || (!launching && !status) ? (
          <div
            style={{
              minHeight: 280,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              font: `400 12.5px/1.5 ${SANS}`,
              color: C.faint,
              padding: "0 18px",
            }}
          >
            Press Run to start the live session
          </div>
        ) : (
          entries.map((e) => <AuditRow key={e.id} e={e} />)
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Case1Invariant
// ---------------------------------------------------------------------------

export function Case1Invariant() {
  // --- Run 1 state ---
  const [run1Id, setRun1Id] = useState<string | null>(null);
  const [run1, setRun1] = useState<AgentRun | null>(null);
  const [launching1, setLaunching1] = useState(false);
  const [launchError1, setLaunchError1] = useState<string | null>(null);

  // --- Run 2 state ---
  const [run2Id, setRun2Id] = useState<string | null>(null);
  const [run2, setRun2] = useState<AgentRun | null>(null);
  const [launching2, setLaunching2] = useState(false);
  const [launchError2, setLaunchError2] = useState<string | null>(null);

  // Two independent interval + abort ref pairs (same as LiveAgentPanel).
  const interval1Ref = useRef<ReturnType<typeof setInterval> | null>(null);
  const abort1Ref = useRef<AbortController | null>(null);
  const interval2Ref = useRef<ReturnType<typeof setInterval> | null>(null);
  const abort2Ref = useRef<AbortController | null>(null);

  const stopPolling1 = useCallback(() => {
    if (interval1Ref.current !== null) {
      clearInterval(interval1Ref.current);
      interval1Ref.current = null;
    }
    abort1Ref.current?.abort();
  }, []);

  const stopPolling2 = useCallback(() => {
    if (interval2Ref.current !== null) {
      clearInterval(interval2Ref.current);
      interval2Ref.current = null;
    }
    abort2Ref.current?.abort();
  }, []);

  // Cleanup on unmount.
  useEffect(
    () => () => {
      stopPolling1();
      stopPolling2();
    },
    [stopPolling1, stopPolling2],
  );

  // --- Polling effect for run 1 ---
  // Safe: async fetch is launched via void inside setInterval — no synchronous
  // setState in the effect body.
  useEffect(() => {
    if (!run1Id) return;

    stopPolling1();
    const ctrl = new AbortController();
    abort1Ref.current = ctrl;

    const poll = () => {
      void fetch(`/api/agent/status?runId=${run1Id}`, { signal: ctrl.signal })
        .then((r) => r.json() as Promise<AgentRun>)
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setRun1(data);
          if (TERMINAL.has(data.status)) stopPolling1();
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          console.error("[Case1Invariant] run1 poll error", err);
        });
    };

    poll();
    interval1Ref.current = setInterval(poll, 1500);
    return () => stopPolling1();
  }, [run1Id, stopPolling1]);

  // --- Polling effect for run 2 ---
  useEffect(() => {
    if (!run2Id) return;

    stopPolling2();
    const ctrl = new AbortController();
    abort2Ref.current = ctrl;

    const poll = () => {
      void fetch(`/api/agent/status?runId=${run2Id}`, { signal: ctrl.signal })
        .then((r) => r.json() as Promise<AgentRun>)
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setRun2(data);
          if (TERMINAL.has(data.status)) stopPolling2();
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          console.error("[Case1Invariant] run2 poll error", err);
        });
    };

    poll();
    interval2Ref.current = setInterval(poll, 1500);
    return () => stopPolling2();
  }, [run2Id, stopPolling2]);

  // --- Phase 1: enable bug, start run 1 ---
  const handleStartRun1 = useCallback(async () => {
    if (launching1) return;
    setLaunching1(true);
    setLaunchError1(null);
    setRun1(null);
    setRun1Id(null);
    stopPolling1();
    setRun2(null);
    setRun2Id(null);
    stopPolling2();
    try {
      await fetch("/api/checkout/bug", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      const res = await fetch("/api/agent/start", { method: "POST" });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) {
        throw new Error(data.error ?? `start failed (${res.status})`);
      }
      setRun1Id(data.runId);
    } catch (err) {
      setLaunchError1(err instanceof Error ? err.message : "failed to start agent");
    } finally {
      setLaunching1(false);
    }
  }, [launching1, stopPolling1, stopPolling2]);

  // --- Phase 2: disable bug (apply fix), start run 2 ---
  const handleStartRun2 = useCallback(async () => {
    if (launching2) return;
    setLaunching2(true);
    setLaunchError2(null);
    setRun2(null);
    setRun2Id(null);
    stopPolling2();
    try {
      await fetch("/api/checkout/bug", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      });
      const res = await fetch("/api/agent/start", { method: "POST" });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) {
        throw new Error(data.error ?? `start failed (${res.status})`);
      }
      setRun2Id(data.runId);
    } catch (err) {
      setLaunchError2(err instanceof Error ? err.message : "failed to start verification");
    } finally {
      setLaunching2(false);
    }
  }, [launching2, stopPolling2]);

  // --- Derived ---
  const status1 = run1?.status ?? null;
  const status2 = run2?.status ?? null;
  const run1Caught = status1 === "caught";
  const run1Errored = status1 === "error" || !!launchError1;
  const run1Running = launching1 || status1 === "starting" || status1 === "live";
  const run2Clean = status2 === "clean";
  const run2Errored = status2 === "error" || !!launchError2;
  const run2Running = launching2 || status2 === "starting" || status2 === "live";
  const canStartRun2 = run1Caught && !run2Running && !run2Clean && !run2Errored;
  const phase2Started = !!run2Id || launching2;
  const run1Idle = !run1Id && !launching1;
  const run1IsLive = status1 === "live";
  const run2IsLive = status2 === "live";

  return (
    <div
      style={{
        minHeight: "100vh",
        background: C.bg,
        color: C.ink,
        fontFamily: SANS,
        padding: "28px 24px 56px",
      }}
    >
      <AutonomyKeyframes />

      <div style={{ maxWidth: 1180, margin: "0 auto" }}>

        {/* PAGE HEADER */}
        <div
          style={{
            background: C.card,
            border: `1px solid ${C.border}`,
            borderRadius: 16,
            padding: "20px 24px",
            display: "flex",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <BloodhoundMark />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div
              style={{
                font: `600 11px/1 ${MONO}`,
                letterSpacing: "0.16em",
                textTransform: "uppercase",
                color: C.clay,
                marginBottom: 5,
              }}
            >
              Case 1 · UI-Invariant Test
            </div>
            <div style={{ font: `600 16px/1.2 ${SANS}`, color: C.ink }}>
              Bloodhound{" "}
              <span style={{ color: C.muted, fontWeight: 400 }}>
                — an agent drives checkout and catches a silent bug existing tests pass right over.
              </span>
            </div>
          </div>
          {/* Status pill showing overall run state */}
          <StatusPill
            run1Running={run1Running}
            run1Caught={run1Caught}
            run2Running={run2Running}
            run2Clean={run2Clean}
            hasStarted={!!run1Id || launching1}
          />
        </div>

        {/* INVARIANT EXPLANATION */}
        <div
          style={{
            marginTop: 16,
            background: C.card,
            border: `1px solid ${C.border}`,
            borderRadius: 14,
            overflow: "hidden",
          }}
        >
          <div style={panelHeader}>
            <span
              style={{
                height: 7,
                width: 7,
                borderRadius: 999,
                background: C.clay,
                flexShrink: 0,
              }}
            />
            <span style={eyebrow}>Invariant</span>
          </div>
          <div style={{ padding: "14px 18px" }}>
            <p style={{ font: `400 13px/1.6 ${SANS}`, color: C.ink, margin: 0 }}>
              The agent asserts{" "}
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 12,
                  background: C.card2,
                  border: `1px solid ${C.border}`,
                  borderRadius: 5,
                  padding: "1px 6px",
                  color: C.clay,
                }}
              >
                cart.total === Σ lineItems
              </span>{" "}
              on every checkout state. A qty=2 pricing bug makes the order total $26 while line items sum to $52 —
              no existing test covers this, but the invariant catches it immediately.
            </p>
          </div>
        </div>

        {/* ================================================================ */}
        {/* PHASE 1 — DETECT                                                 */}
        {/* ================================================================ */}
        <div style={{ marginTop: 16 }}>
          <div style={{ ...cardShell, overflow: "hidden" }}>
            {/* Phase 1 header */}
            <div style={{ ...panelHeader, background: C.card2 }}>
              <span
                style={{
                  height: 20,
                  width: 20,
                  borderRadius: 999,
                  background: C.clayBg,
                  border: `1px solid ${C.clayBorder}`,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  font: `700 10px/1 ${MONO}`,
                  color: C.clay,
                  flexShrink: 0,
                }}
              >
                1
              </span>
              <span
                style={{
                  font: `600 11px/1 ${MONO}`,
                  letterSpacing: "0.14em",
                  textTransform: "uppercase",
                  color: C.clay,
                }}
              >
                Detect the bug
              </span>
              {/* Phase 1 run button in header row */}
              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
                {(run1Running || status1) && (
                  <RunStatusBadge
                    launching={launching1}
                    status={status1}
                    launchError={launchError1}
                    accentColor={C.clay}
                    accentBg={C.clayBg}
                    accentBorder={C.clayBorder}
                    terminalLabel="CAUGHT"
                    terminalColor={C.clay}
                    terminalBg={C.clayBg}
                    terminalBorder={C.clayBorder}
                  />
                )}
                <RunButton
                  isRunning={run1Running}
                  onClick={() => { void handleStartRun1(); }}
                  label="Run live agent"
                  color={C.clay}
                  colorBg={C.clayBg}
                  colorBorder={C.clayBorder3}
                />
              </div>
            </div>

            {/* Phase 1 live zone — 2-col grid */}
            <div style={{ padding: "16px 18px" }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1.62fr 1fr",
                  gap: 16,
                  alignItems: "stretch",
                }}
              >
                {/* LEFT — browser chrome window */}
                <ChromeWindow
                  liveViewUrl={run1?.liveViewUrl}
                  isLive={run1IsLive}
                  caught={run1Caught}
                  isIdle={run1Idle}
                  onIdleRun={() => { void handleStartRun1(); }}
                  accentColor={C.clay}
                  label="run 1"
                />

                {/* RIGHT — audit log */}
                <AgentAuditLog
                  status={status1}
                  launching={launching1}
                  run={run1}
                  accentColor={C.clay}
                  isPhase2={false}
                  isIdle={run1Idle}
                />
              </div>

              {/* Error */}
              {run1Errored && (
                <div style={{ marginTop: 14 }}>
                  <ErrorBanner message={launchError1 ?? run1?.error ?? "agent error"} />
                </div>
              )}

              {/* CAUGHT detail banner */}
              {run1Caught && (
                <div style={{ marginTop: 14 }}>
                  <CaughtBanner
                    expected={run1?.expected}
                    observed={run1?.observed}
                    findingId={run1?.findingId}
                    replayUrl={run1?.replayUrl}
                  />
                </div>
              )}

              {/* Log tail */}
              {run1 && run1.log.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <LogTail lines={run1.log} done={TERMINAL.has(run1.status)} />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* THEN divider */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            margin: "16px 0",
          }}
        >
          <span style={{ height: 1, flex: 1, background: C.border }} />
          <span
            style={{
              font: `500 10px/1 ${MONO}`,
              letterSpacing: "0.18em",
              textTransform: "uppercase",
              color: C.faint,
            }}
          >
            then
          </span>
          <span style={{ height: 1, flex: 1, background: C.border }} />
        </div>

        {/* ================================================================ */}
        {/* PHASE 2 — VERIFY                                                 */}
        {/* ================================================================ */}
        <div style={{ ...cardShell, overflow: "hidden" }}>
          {/* Phase 2 header */}
          <div style={{ ...panelHeader, background: C.card2 }}>
            <span
              style={{
                height: 20,
                width: 20,
                borderRadius: 999,
                background: C.greenBg,
                border: `1px solid ${C.greenBorder}`,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                font: `700 10px/1 ${MONO}`,
                color: C.green,
                flexShrink: 0,
              }}
            >
              2
            </span>
            <span
              style={{
                font: `600 11px/1 ${MONO}`,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                color: C.green,
              }}
            >
              Verify the fix
            </span>
            {/* Phase 2 controls in header */}
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
              {phase2Started && (
                <RunStatusBadge
                  launching={launching2}
                  status={status2}
                  launchError={launchError2}
                  accentColor={C.green}
                  accentBg={C.greenBg}
                  accentBorder={C.greenBorder}
                  terminalLabel="CLEAN"
                  terminalColor={C.green}
                  terminalBg={C.greenBg}
                  terminalBorder={C.greenBorder}
                />
              )}
              <VerifyButton
                isRunning={run2Running}
                enabled={canStartRun2}
                onClick={() => { void handleStartRun2(); }}
              />
            </div>
          </div>

          {/* Phase 2 live zone */}
          <div style={{ padding: "16px 18px" }}>
            {/* Hint when phase 1 not complete */}
            {!phase2Started && !run1Caught && (
              <p style={{ font: `400 12px/1.5 ${MONO}`, color: C.muted, margin: "0 0 14px" }}>
                Complete Phase 1 (catch the bug) to unlock this step.
              </p>
            )}

            {/* 2-col grid — shown when phase 2 has started */}
            {phase2Started && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1.62fr 1fr",
                  gap: 16,
                  alignItems: "stretch",
                }}
              >
                {/* LEFT — browser chrome (green accent) */}
                <ChromeWindow
                  liveViewUrl={run2?.liveViewUrl}
                  isLive={run2IsLive}
                  caught={false}
                  isIdle={false}
                  accentColor={C.green}
                  label="run 2"
                />

                {/* RIGHT — audit log (green accent) */}
                <AgentAuditLog
                  status={status2}
                  launching={launching2}
                  run={run2}
                  accentColor={C.green}
                  isPhase2={true}
                  isIdle={false}
                />
              </div>
            )}

            {/* FIX VERIFIED banner */}
            {run2Clean && (
              <div style={{ marginTop: 14 }}>
                {/* Green verified banner */}
                <div
                  style={{
                    borderRadius: 12,
                    border: `1px solid ${C.greenBorder2}`,
                    background: C.greenBg,
                    padding: "16px 18px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      marginBottom: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <span
                      style={{
                        font: `700 13px/1 ${MONO}`,
                        letterSpacing: "0.18em",
                        textTransform: "uppercase",
                        color: C.green,
                      }}
                    >
                      FIX VERIFIED — $52
                    </span>
                    <span
                      style={{
                        font: `500 10px/1 ${MONO}`,
                        letterSpacing: "0.1em",
                        textTransform: "uppercase",
                        color: C.green,
                        background: C.greenBgSoft,
                        border: `1px solid ${C.greenBorder}`,
                        borderRadius: 999,
                        padding: "3px 8px",
                      }}
                    >
                      invariant holds
                    </span>
                  </div>
                  <p style={{ margin: 0, font: `400 14px/1.6 ${SANS}`, color: C.ink }}>
                    Order total{" "}
                    <span style={{ fontFamily: MONO, fontWeight: 600, color: C.green }}>
                      ${run2?.observed ?? "52"}
                    </span>{" "}
                    matches line items{" "}
                    <span style={{ fontFamily: MONO, fontWeight: 600, color: C.green }}>
                      ${run2?.expected ?? "52"}
                    </span>{" "}
                    — verified in a fresh Browserbase sandbox.
                  </p>
                  {run2?.replayUrl && (
                    <a
                      href={run2.replayUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        marginTop: 12,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        borderRadius: 999,
                        border: `1px solid ${C.greenBorder2}`,
                        background: C.greenBgSoft,
                        padding: "7px 13px",
                        font: `500 11px/1 ${MONO}`,
                        color: C.green,
                        textDecoration: "none",
                      }}
                    >
                      Watch verification replay
                      <ExternalLinkIcon />
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* Error */}
            {run2Errored && (
              <div style={{ marginTop: 14 }}>
                <ErrorBanner message={launchError2 ?? run2?.error ?? "agent error"} />
              </div>
            )}

            {/* Log tail */}
            {run2 && run2.log.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <LogTail lines={run2.log} done={TERMINAL.has(run2.status)} />
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components — all use theme.ts inline styles
// ---------------------------------------------------------------------------

function BloodhoundMark() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" style={{ color: C.clay, flexShrink: 0 }}>
      <circle cx="12" cy="13" r="4.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="13" r="1.4" fill="currentColor" />
      <circle cx="6.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
      <circle cx="12" cy="4.5" r="1.5" fill="currentColor" opacity="0.85" />
      <circle cx="17.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
    </svg>
  );
}

function StatusPill({
  run1Running,
  run1Caught,
  run2Running,
  run2Clean,
  hasStarted,
}: {
  run1Running: boolean;
  run1Caught: boolean;
  run2Running: boolean;
  run2Clean: boolean;
  hasStarted: boolean;
}) {
  let color: string = C.faint;
  let bg: string = C.card2;
  let border: string = C.border2;
  let label = "idle";
  let pulse = false;

  if (!hasStarted) {
    color = C.faint; label = "idle";
  } else if (run2Clean) {
    color = C.green; bg = C.greenBg; border = C.greenBorder; label = "verified"; pulse = false;
  } else if (run2Running) {
    color = C.green; bg = C.greenBg; border = C.greenBorder; label = "verifying"; pulse = true;
  } else if (run1Caught) {
    color = C.clay; bg = C.clayBg; border = C.clayBorder; label = "caught"; pulse = false;
  } else if (run1Running) {
    color = C.clay; bg = C.clayBg; border = C.clayBorder; label = "running"; pulse = true;
  }

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        border: `1px solid ${border}`,
        background: bg,
        borderRadius: 999,
        padding: "6px 12px",
        flexShrink: 0,
      }}
    >
      <span
        style={{
          height: 7,
          width: 7,
          borderRadius: 999,
          background: color,
          flexShrink: 0,
          ...(pulse ? { animation: "bhPulse 1.6s ease-in-out infinite" } : {}),
        }}
      />
      <span
        style={{
          font: `600 11px/1 ${MONO}`,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color,
        }}
      >
        {label}
      </span>
    </div>
  );
}

function RunButton({
  isRunning,
  onClick,
  label,
  color,
  colorBg,
  colorBorder,
}: {
  isRunning: boolean;
  onClick: () => void;
  label: string;
  color: string;
  colorBg: string;
  colorBorder: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isRunning}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        borderRadius: 999,
        padding: "8px 16px",
        font: `500 13px/1 ${MONO}`,
        cursor: isRunning ? "not-allowed" : "pointer",
        border: `1px solid ${colorBorder}`,
        background: colorBg,
        color,
        opacity: isRunning ? 0.7 : 1,
      }}
    >
      {isRunning ? (
        <span
          style={{
            height: 12,
            width: 12,
            borderRadius: 999,
            border: `1.5px solid ${colorBg}`,
            borderTopColor: color,
            display: "inline-block",
            animation: "bhSpin 0.7s linear infinite",
          }}
        />
      ) : (
        <svg viewBox="0 0 20 20" width="11" height="11" fill="currentColor" aria-hidden>
          <path d="M6 4.5l9 5.5-9 5.5z" />
        </svg>
      )}
      {isRunning ? "Running…" : label}
    </button>
  );
}

function VerifyButton({
  isRunning,
  enabled,
  onClick,
}: {
  isRunning: boolean;
  enabled: boolean;
  onClick: () => void;
}) {
  const active = enabled && !isRunning;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!active}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        borderRadius: 999,
        padding: "8px 16px",
        font: `500 13px/1 ${MONO}`,
        cursor: active ? "pointer" : "not-allowed",
        border: `1px solid ${active || isRunning ? C.greenBorder : C.border2}`,
        background: active || isRunning ? C.greenBg : "transparent",
        color: active || isRunning ? C.green : C.muted,
        opacity: !active && !isRunning ? 0.5 : 1,
      }}
    >
      {isRunning ? (
        <span
          style={{
            height: 12,
            width: 12,
            borderRadius: 999,
            border: `1.5px solid ${C.green}`,
            borderTopColor: "transparent",
            display: "inline-block",
            animation: "bhSpin 0.7s linear infinite",
          }}
        />
      ) : (
        <svg viewBox="0 0 20 20" width="12" height="12" fill="none" aria-hidden>
          <path
            d="M10 2 3 5.5v5C3 14 6.5 17.5 10 18.5 13.5 17.5 17 14 17 10.5v-5L10 2z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M7 10l2 2 4-4"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {isRunning ? "Verifying…" : "Verify fix in a fresh sandbox"}
    </button>
  );
}

function RunStatusBadge({
  launching,
  status,
  launchError,
  accentColor,
  accentBg,
  accentBorder,
  terminalLabel,
  terminalColor,
  terminalBg,
  terminalBorder,
}: {
  launching: boolean;
  status: AgentStatus | null;
  launchError: string | null;
  accentColor: string;
  accentBg: string;
  accentBorder: string;
  terminalLabel: string;
  terminalColor: string;
  terminalBg: string;
  terminalBorder: string;
}) {
  if (launchError) {
    return (
      <InlineBadge color={C.clay} bg={C.clayBg} border={C.clayBorder}>
        launch error
      </InlineBadge>
    );
  }
  if (launching) {
    return (
      <InlineBadge color={accentColor} bg={accentBg} border={accentBorder}>
        launching…
      </InlineBadge>
    );
  }
  if (!status) {
    return (
      <InlineBadge color={C.muted} bg={C.card2} border={C.border2}>
        idle
      </InlineBadge>
    );
  }
  if (status === "starting") {
    return (
      <InlineBadge color={accentColor} bg={accentBg} border={accentBorder}>
        starting…
      </InlineBadge>
    );
  }
  if (status === "live") {
    return (
      <InlineBadge color={accentColor} bg={accentBg} border={accentBorder}>
        <span
          style={{
            height: 6,
            width: 6,
            borderRadius: 999,
            background: accentColor,
            display: "inline-block",
            marginRight: 5,
            animation: "bhPulse 1.6s ease-in-out infinite",
          }}
        />
        live
      </InlineBadge>
    );
  }
  if (status === "caught" || status === "clean") {
    return (
      <InlineBadge color={terminalColor} bg={terminalBg} border={terminalBorder}>
        {terminalLabel}
      </InlineBadge>
    );
  }
  if (status === "error") {
    return (
      <InlineBadge color={C.clay} bg={C.clayBg} border={C.clayBorder}>
        error
      </InlineBadge>
    );
  }
  return null;
}

function InlineBadge({
  color,
  bg,
  border,
  children,
}: {
  color: string;
  bg: string;
  border: string;
  children: React.ReactNode;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        borderRadius: 999,
        padding: "4px 9px",
        font: `600 10px/1 ${MONO}`,
        letterSpacing: "0.1em",
        textTransform: "uppercase",
        color,
        background: bg,
        border: `1px solid ${border}`,
      }}
    >
      {children}
    </span>
  );
}

function CaughtBanner({
  expected,
  observed,
  findingId,
  replayUrl,
}: {
  expected?: string;
  observed?: string;
  findingId?: string;
  replayUrl?: string;
}) {
  const diff =
    expected && observed
      ? String(Number(expected) - Number(observed))
      : "26";
  return (
    <div
      style={{
        borderRadius: 12,
        border: `1px solid ${C.clayBorder2}`,
        background: C.clayBg,
        padding: "16px 18px",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          marginBottom: 10,
          flexWrap: "wrap",
        }}
      >
        <span
          style={{
            font: `700 12px/1 ${MONO}`,
            letterSpacing: "0.18em",
            textTransform: "uppercase",
            color: C.clay,
          }}
        >
          CAUGHT
        </span>
        <span
          style={{
            font: `500 10px/1 ${MONO}`,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: C.clay,
            background: C.clayBgStrong,
            border: `1px solid ${C.clayBorder}`,
            borderRadius: 999,
            padding: "3px 8px",
          }}
        >
          order total ≠ line items sum
        </span>
      </div>
      <p style={{ margin: 0, font: `400 13px/1.6 ${SANS}`, color: C.ink }}>
        Order total{" "}
        <span style={{ fontFamily: MONO, fontWeight: 600, color: C.clay }}>
          ${observed ?? "26"}
        </span>{" "}
        but line items sum to{" "}
        <span style={{ fontFamily: MONO, fontWeight: 600, color: C.green }}>
          ${expected ?? "52"}
        </span>{" "}
        — the checkout silently under-charges by{" "}
        <span style={{ fontFamily: MONO, color: C.clay }}>${diff}</span>.
      </p>
      {findingId && (
        <p style={{ marginTop: 8, font: `400 11px/1 ${MONO}`, color: C.muted }}>
          findingId:{" "}
          <span style={{ color: C.ink }}>{findingId}</span>
        </p>
      )}
      {replayUrl && (
        <a
          href={replayUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            marginTop: 12,
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            borderRadius: 999,
            border: `1px solid ${C.clayBorder2}`,
            background: C.clayBgStrong,
            padding: "7px 13px",
            font: `500 11px/1 ${MONO}`,
            color: C.clay,
            textDecoration: "none",
          }}
        >
          Watch replay
          <ExternalLinkIcon />
        </a>
      )}
    </div>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div
      style={{
        borderRadius: 10,
        border: `1px solid ${C.clayBorder}`,
        background: C.clayBgSoft,
        padding: "10px 14px",
      }}
    >
      <p style={{ margin: 0, font: `400 12px/1.4 ${MONO}`, color: C.clay }}>
        {message}
      </p>
    </div>
  );
}

function LogTail({ lines, done }: { lines: string[]; done: boolean }) {
  const display = done ? lines : lines.slice(-5);
  return (
    <div
      style={{
        borderRadius: 10,
        border: `1px solid ${C.border}`,
        background: C.card2,
        padding: "10px 14px",
      }}
    >
      <div
        style={{
          marginBottom: 6,
          font: `500 10px/1 ${MONO}`,
          letterSpacing: "0.16em",
          textTransform: "uppercase",
          color: C.muted,
        }}
      >
        agent log {done ? `(${lines.length} lines)` : "(last 5 lines)"}
      </div>
      <pre
        style={{
          margin: 0,
          overflowX: "auto",
          whiteSpace: "pre-wrap",
          wordBreak: "break-all",
          font: `400 11px/1.6 ${MONO}`,
          color: C.ink,
          opacity: 0.75,
        }}
      >
        {display.join("\n")}
      </pre>
    </div>
  );
}

function ExternalLinkIcon() {
  return (
    <svg viewBox="0 0 16 16" width="11" height="11" fill="none" aria-hidden>
      <path
        d="M6 3h7v7M13 3 7 9M9 4H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V7"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
