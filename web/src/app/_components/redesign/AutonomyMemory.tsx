"use client";

// AutonomyMemory — the agent's long-horizon history, adapted from MemoryTimeline
// to render REAL state.memory rows (the persistent Redis store). Each row is one
// logical bug the agent has ever seen: signature, status (open/resolved/
// regressed), timesSeen, lastSeen, and the known fix.
//
// Emphasizes Redis as the company's durable bug knowledge base — what lets the
// agent classify a finding as novel or a known recurrence and reuse prior fixes.
//
// FIXES the broken "Open in Sentry" link: it uses state.sentry.issueUrl ||
// state.sentry.traceUrl (real). If neither is present it renders NO link at all
// (never an href="#").

import { C, SANS, MONO } from "./theme";
import {
  type MemoryRecord,
  type RedisLogEntry,
  type SentryLinks,
} from "../../../lib/autonomy-types";

type Status = MemoryRecord["status"];

const SENTRY_PURPLE = "#362D59";
const SENTRY_PURPLE_BG = "rgba(54,45,89,0.10)";
const SENTRY_PURPLE_BORDER = "rgba(54,45,89,0.38)";

const STATUS_TOKENS: Record<Status, { border: string; bg: string; color: string }> = {
  open: { border: C.clayBorder, bg: C.clayBg, color: C.clay },
  resolved: { border: C.greenBorder, bg: C.greenBg, color: C.green },
  regressed: { border: C.clayBorder2, bg: C.clayBgStrong, color: C.clay },
};

const REDIS_STATUS_TOKENS: Record<RedisLogEntry["status"], { border: string; bg: string; color: string }> = {
  pending: { border: C.border, bg: C.card2, color: C.faint },
  hit: { border: C.greenBorder, bg: C.greenBg, color: C.green },
  miss: { border: C.clayBorder, bg: C.clayBgSoft, color: C.clay },
  ok: { border: C.greenBorder, bg: C.greenBg, color: C.green },
  fallback: { border: C.border2, bg: C.card2, color: C.muted },
  error: { border: C.clayBorder2, bg: C.clayBgStrong, color: C.clay },
};

function ExternalLinkIcon() {
  return (
    <svg viewBox="0 0 16 16" width={11} height={11} fill="none" aria-hidden="true">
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

function short(sig: string): string {
  if (!sig) return "—";
  if (sig.length <= 16) return sig;
  return `${sig.slice(0, 13)}…`;
}

function relTime(iso?: string): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const diff = Date.now() - t;
  const s = Math.round(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

function MemoryRow({ rec }: { rec: MemoryRecord }) {
  const tok = STATUS_TOKENS[rec.status] ?? STATUS_TOKENS.open;
  const recurring = rec.novelty === "recurring" || (rec.timesSeen ?? 1) > 1;
  const recurrence = rec.recurrenceCount ?? Math.max(0, (rec.timesSeen ?? 1) - 1);
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(0,1.6fr) auto minmax(0,1.3fr) auto",
        alignItems: "center",
        gap: 14,
        padding: "11px 14px",
        border: `1px solid ${C.border}`,
        borderRadius: 10,
        background: C.card2,
      }}
    >
      {/* label + signature */}
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            font: `600 13px/1.3 ${SANS}`,
            color: C.ink,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {rec.label || "Unlabeled finding"}
        </div>
        <code
          style={{
            display: "inline-block",
            marginTop: 3,
            font: `400 10.5px/1 ${MONO}`,
            color: C.muted,
          }}
          title={rec.signature}
        >
          {short(rec.signature)}
        </code>
      </div>

      {/* status badge */}
      <span
        style={{
          justifySelf: "start",
          display: "inline-flex",
          alignItems: "center",
          border: `1px solid ${tok.border}`,
          background: tok.bg,
          borderRadius: 999,
          padding: "4px 9px",
          font: `500 10px/1 ${MONO}`,
          color: tok.color,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        {rec.status}
      </span>

      {/* known fix */}
      <div
        style={{
          minWidth: 0,
          font: `400 11.5px/1.4 ${SANS}`,
          color: rec.knownFix ? C.muted : C.faint,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        title={rec.knownFix}
      >
        {rec.knownFix ? rec.knownFix : "no fix yet"}
      </div>

      {/* novelty · recurrence · lastSeen */}
      <div style={{ justifySelf: "end", textAlign: "right", whiteSpace: "nowrap" }}>
        <div style={{ font: `600 11px/1 ${MONO}`, color: recurring ? C.green : C.ink }}>
          {recurring ? `recurring ×${recurrence}` : "novel"}
        </div>
        <div style={{ marginTop: 3, font: `400 10px/1 ${MONO}`, color: C.faint }}>
          {rec.timesSeen ?? 1}× seen · {relTime(rec.lastSeen)}
        </div>
      </div>
    </div>
  );
}

function RedisLogRow({ entry }: { entry: RedisLogEntry }) {
  const tok = REDIS_STATUS_TOKENS[entry.status] ?? REDIS_STATUS_TOKENS.pending;
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "92px minmax(0, 1fr) auto",
        gap: 10,
        alignItems: "center",
        padding: "8px 10px",
        borderRadius: 9,
        border: `1px solid ${C.border}`,
        background: C.card2,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
        <code style={{ font: `700 10px/1 ${MONO}`, color: C.ink }}>{entry.op}</code>
        <span style={{ font: `400 10px/1 ${MONO}`, color: C.faint }}>{relTime(entry.ts)}</span>
      </div>
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
            font: `400 11px/1.35 ${MONO}`,
            color: C.muted,
          }}
        >
          <span style={{ color: C.ink }}>{entry.key}</span>
          {entry.signature ? <span title={entry.signature}>{short(entry.signature)}</span> : null}
        </div>
        <div
          style={{
            marginTop: 3,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            font: `400 11.5px/1.35 ${SANS}`,
            color: C.muted,
          }}
          title={entry.detail}
        >
          {entry.detail}
        </div>
      </div>
      <span
        style={{
          justifySelf: "end",
          display: "inline-flex",
          alignItems: "center",
          border: `1px solid ${tok.border}`,
          background: tok.bg,
          borderRadius: 999,
          padding: "4px 8px",
          font: `600 9.5px/1 ${MONO}`,
          color: tok.color,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
        }}
      >
        {entry.status}
      </span>
    </div>
  );
}

export function AutonomyMemory({
  memory,
  redisLog,
  sentry,
}: {
  memory: MemoryRecord[];
  redisLog: RedisLogEntry[];
  sentry?: SentryLinks;
}) {
  const list = Array.isArray(memory) ? memory : [];
  const logs = Array.isArray(redisLog) ? redisLog.slice(-8) : [];
  // FIX: only a REAL Sentry URL — never href="#".
  const sentryHref = sentry?.issueUrl || sentry?.traceUrl || null;

  const resolvedCount = list.filter((m) => m.status === "resolved").length;

  return (
    <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 14 }}>
      {/* header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "13px 18px",
          borderBottom: `1px solid ${C.border}`,
        }}
      >
        <span style={{ height: 6, width: 6, borderRadius: 999, background: C.clay, flexShrink: 0 }} />
        <span
          style={{
            font: `600 11px/1 ${MONO}`,
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: C.muted,
          }}
        >
          Company bug knowledge base · Redis-backed
        </span>

        {/* persistent-memory chip */}
        <span
          style={{
            marginLeft: "auto",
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
          {list.length} signature{list.length === 1 ? "" : "s"} · {resolvedCount} resolved
        </span>

        {/* Open in Sentry — rendered ONLY when a real URL exists */}
        {sentryHref ? (
          <a
            href={sentryHref}
            target="_blank"
            rel="noreferrer"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              border: `1px solid ${SENTRY_PURPLE_BORDER}`,
              background: SENTRY_PURPLE_BG,
              borderRadius: 999,
              padding: "5px 10px",
              font: `600 11px/1 ${MONO}`,
              color: SENTRY_PURPLE,
              textDecoration: "none",
            }}
          >
            Open in Sentry <ExternalLinkIcon />
          </a>
        ) : null}
      </div>

      {/* body */}
      <div style={{ padding: 18 }}>
        {list.length === 0 ? (
          <div
            style={{
              minHeight: 110,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
              font: `400 12.5px/1.5 ${SANS}`,
              color: C.faint,
              padding: "0 18px",
            }}
          >
            No confirmed bugs yet. Canary fingerprints each finding and stores root
            cause, fix, Sentry context, and recurrence history here.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {/* column legend */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0,1.6fr) auto minmax(0,1.3fr) auto",
                gap: 14,
                padding: "0 14px",
                font: `600 9.5px/1 ${MONO}`,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                color: C.faint,
              }}
            >
              <span>signature</span>
              <span>status</span>
              <span>known fix</span>
              <span style={{ justifySelf: "end" }}>novelty</span>
            </div>
            {list.map((rec, i) => (
              <MemoryRow key={rec.signature || i} rec={rec} />
            ))}
          </div>
        )}

        <div
          style={{
            marginTop: 16,
            paddingTop: 15,
            borderTop: `1px solid ${C.border}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <span style={{ height: 6, width: 6, borderRadius: 999, background: C.faint, flexShrink: 0 }} />
            <span
              style={{
                font: `600 10px/1 ${MONO}`,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                color: C.muted,
              }}
            >
              Redis wire log · exact memory ops
            </span>
            <span style={{ marginLeft: "auto", font: `400 10.5px/1 ${MONO}`, color: C.faint }}>
              SISMEMBER · SADD · SREM
            </span>
          </div>
          {logs.length === 0 ? (
            <div
              style={{
                border: `1px dashed ${C.border2}`,
                borderRadius: 10,
                padding: "12px 14px",
                font: `400 12px/1.45 ${SANS}`,
                color: C.faint,
                background: C.card2,
              }}
            >
              Waiting for recall/write traffic. Inject the anomaly to show Redis lookup and remember ops here.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {logs.map((entry) => (
                <RedisLogRow key={entry.id} entry={entry} />
              ))}
            </div>
          )}
        </div>

        {/* footer note */}
        <p
          style={{
            margin: "16px 0 0",
            paddingTop: 13,
            borderTop: `1px solid ${C.border}`,
            font: `400 12px/1.5 ${SANS}`,
            color: C.muted,
          }}
        >
          Redis is Canary&rsquo;s long-horizon institutional memory — not a cache. It lets the
          agent classify a finding as novel or recurring, attach prior root-cause and fix context,
          and escalate only when new evidence differs.
        </p>
      </div>
    </div>
  );
}
