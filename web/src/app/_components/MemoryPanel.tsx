"use client";

// MemoryPanel — the REGRESSION BEAT (the demo's holy-shit moment).
//
// "Sentry IS the memory." This panel renders one Sentry issue's lifecycle as a
// three-stage timeline — `unresolved → resolved → regressed` — with the REAL issue
// id, driven by Sentry's own native state machine:
//
//   Run demo        → the issue is filed (`unresolved`) then resolved on the
//                     verified fix (`resolved`).
//   Re-fire explorer→ re-posts the SAME signature/fingerprint → Sentry auto-flips
//                     the resolved issue to `regressed`, live, on screen.
//
// It reads `/api/memory` (live Sentry by issue id, or the Fake-modeled timeline
// offline) and POSTs `{action:"refire"}` to flip it. The pre-seeded resolved issue
// keeps the resolved→regressed beat off the live-ingest critical path.
import { useCallback, useEffect, useRef, useState } from "react";
import { Panel, Badge, Code } from "./ui";

type IssueState = "unresolved" | "resolved" | "regressed";

interface TimelineRecord {
  issueId: string;
  shortId?: string;
  signature: string;
  area: string;
  title: string;
  issueState: IssueState;
  firstSeen: string;
  lastSeen: string;
  permalink?: string;
}

interface MemoryResponse {
  ok: true;
  regression: TimelineRecord;
  history: TimelineRecord[];
  source: "sentry" | "fake";
  live: boolean;
  fired?: boolean;
}

/** The ordered lifecycle stages the timeline renders. */
const STAGES: { state: IssueState; title: string; caption: string }[] = [
  { state: "unresolved", title: "Unresolved", caption: "Filed as a Sentry issue, fingerprinted by signature." },
  { state: "resolved", title: "Resolved", caption: "Fix verified — issue marked resolved, regression-armed." },
  { state: "regressed", title: "Regressed", caption: "Same signature re-fired — Sentry re-opens it itself." },
];

const STAGE_INDEX: Record<IssueState, number> = {
  unresolved: 0,
  resolved: 1,
  regressed: 2,
};

export function MemoryPanel({ active }: { active: boolean }) {
  const [data, setData] = useState<MemoryResponse | null>(null);
  const [refiring, setRefiring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Load the snapshot once the run reaches the regression beat. Only the fetch
  // runs in the effect; state is updated inside `load`'s async continuation
  // (never synchronously in the effect body), so no cascading render.
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    abortRef.current = controller;
    fetch("/api/memory", { signal: controller.signal })
      .then((res) => res.json() as Promise<MemoryResponse | { ok: false; error: string }>)
      .then((json) => {
        if (controller.signal.aborted) return;
        if (json.ok !== true) {
          setError("error" in json ? json.error : "memory read failed");
          return;
        }
        setData(json);
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "memory read failed");
      });
    return () => controller.abort();
  }, [active]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const handleRefire = useCallback(async () => {
    if (refiring) return;
    setRefiring(true);
    setError(null);
    try {
      const res = await fetch("/api/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refire" }),
      });
      const json = (await res.json()) as MemoryResponse | { ok: false; error: string };
      if (json.ok !== true) throw new Error("error" in json ? json.error : "re-fire failed");
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "re-fire failed");
    } finally {
      setRefiring(false);
    }
  }, [refiring]);

  const record = data?.regression;
  // Armed once the snapshot has loaded (the run reached the regression beat). The
  // displayed stage follows the issue's REAL state from the snapshot; before it
  // loads, the timeline previews `unresolved` (the lifecycle's start).
  const armed = data !== null;
  const displayState: IssueState = armed
    ? (record?.issueState ?? "resolved")
    : "unresolved";
  const reachedIndex = STAGE_INDEX[displayState];
  const regressed = displayState === "regressed";
  const source = data?.source ?? "fake";

  return (
    <Panel label="Memory · Sentry issue timeline" accent={regressed ? "amber" : "violet"}>
      {/* Header: real issue identity + provenance + deep-link */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Badge tone={regressed ? "amber" : "violet"}>
          {regressed ? "regression detected" : "regression-armed"}
        </Badge>
        {record?.shortId ? (
          <Badge tone="neutral">{record.shortId}</Badge>
        ) : null}
        {record?.issueId ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              issue
            </span>
            <Code>#{record.issueId}</Code>
          </span>
        ) : null}
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-medium ${
            source === "sentry"
              ? "border-emerald/30 bg-emerald/10 text-emerald"
              : "border-border bg-panel-2 text-muted"
          }`}
          title={
            source === "sentry"
              ? "Read live from Sentry by issue id"
              : "Modeled offline (Fake store) — no token configured"
          }
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              source === "sentry" ? "bg-emerald" : "bg-muted"
            }`}
          />
          {source === "sentry" ? "live · Sentry" : "modeled · offline"}
        </span>
        {record?.permalink ? <OpenIssue href={record.permalink} /> : null}
      </div>

      {/* The three-stage lifecycle timeline */}
      <ol className="relative grid grid-cols-3 gap-2">
        {/* connecting rail behind the nodes */}
        <span
          aria-hidden
          className="pointer-events-none absolute left-[16%] right-[16%] top-[11px] h-px bg-border"
        />
        {STAGES.map((stage, i) => {
          const reached = i <= reachedIndex;
          const isCurrent = i === reachedIndex;
          const tone = stageTone(stage.state, reached);
          return (
            <li key={stage.state} className="relative flex flex-col items-center text-center">
              <span
                className={`relative z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors duration-500 ${tone.ring} ${
                  isCurrent ? tone.glow : ""
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full transition-colors duration-500 ${
                    reached ? tone.dot : "bg-muted/40"
                  } ${isCurrent ? "bh-pulse" : ""}`}
                />
              </span>
              <div
                className={`mt-2.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] transition-colors duration-500 ${
                  reached ? tone.text : "text-muted/60"
                }`}
              >
                {stage.title}
              </div>
              <p
                className={`mt-1 max-w-[16rem] text-[11px] leading-snug transition-colors duration-500 ${
                  reached ? "text-foreground/70" : "text-muted/50"
                }`}
              >
                {stage.caption}
              </p>
            </li>
          );
        })}
      </ol>

      {/* Re-fire control + the one-line narrative */}
      <div className="mt-6 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
        <p className="flex-1 text-[12px] leading-snug text-muted">
          {regressed ? (
            <>
              The same fingerprint{" "}
              <span className="font-mono text-amber">{shortSig(record?.signature)}</span>{" "}
              re-fired — Sentry re-opened the resolved issue as{" "}
              <span className="text-amber">regressed</span>, all on its own. The QA
              loop closes inside Sentry.
            </>
          ) : (
            <>
              One logical bug → one Sentry issue (fingerprint{" "}
              <span className="font-mono text-violet">{shortSig(record?.signature)}</span>
              ). Resolved on the verified fix. Re-fire the explorer to watch Sentry
              catch the recurrence itself.
            </>
          )}
        </p>
        <RefireButton
          disabled={!armed || refiring || regressed}
          refiring={refiring}
          done={regressed}
          onClick={handleRefire}
        />
      </div>

      {error ? (
        <p className="mt-3 font-mono text-[11px] text-accent">re-fire error — {error}</p>
      ) : null}
    </Panel>
  );
}

/** "Re-fire explorer" — re-posts the same Finding to trigger the regression. */
function RefireButton({
  disabled,
  refiring,
  done,
  onClick,
}: {
  disabled: boolean;
  refiring: boolean;
  done: boolean;
  onClick: () => void;
}) {
  const label = done ? "Regressed ✓" : refiring ? "Re-firing…" : "Re-fire explorer";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-busy={refiring}
      className={`group inline-flex shrink-0 items-center gap-2 rounded-full border px-4 py-1.5 font-mono text-[12px] font-medium transition-colors ${
        done
          ? "cursor-default border-amber/40 bg-amber/10 text-amber"
          : disabled
            ? "cursor-not-allowed border-border bg-panel-2 text-muted/60"
            : "border-amber/50 bg-amber/10 text-amber hover:border-amber hover:bg-amber/20"
      }`}
    >
      {refiring ? (
        <span className="bh-spin h-3 w-3 rounded-full border-[1.5px] border-amber/40 border-t-amber" />
      ) : (
        <RefireGlyph />
      )}
      {label}
    </button>
  );
}

/** Deep-link to the issue in Sentry (live snapshots carry a permalink). */
function OpenIssue({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title="Open this issue in Sentry"
      className="inline-flex items-center gap-1.5 rounded-full border border-violet/50 bg-violet/10 px-2.5 py-1 font-mono text-[11px] font-medium text-violet transition-colors hover:border-violet hover:bg-violet/20"
    >
      Open in Sentry
      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" aria-hidden>
        <path
          d="M6 3h7v7M13 3 7 9M9 4H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V7"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </a>
  );
}

function stageTone(state: IssueState, reached: boolean) {
  if (!reached) {
    return { ring: "border-border", dot: "bg-muted/40", glow: "", text: "text-muted" };
  }
  switch (state) {
    case "unresolved":
      return { ring: "border-accent/60", dot: "bg-accent", glow: "shadow-[0_0_0_4px_rgba(225,29,72,0.12)]", text: "text-accent" };
    case "resolved":
      return { ring: "border-emerald/60", dot: "bg-emerald", glow: "shadow-[0_0_0_4px_rgba(52,211,153,0.12)]", text: "text-emerald" };
    case "regressed":
      return { ring: "border-amber/70", dot: "bg-amber", glow: "shadow-[0_0_0_4px_rgba(251,191,36,0.16)]", text: "text-amber" };
  }
}

/** Abbreviate `sig_4abca42faac8…` → `sig_4abca42…` for the inline mention. */
function shortSig(sig?: string): string {
  if (!sig) return "sig_…";
  return sig.length > 12 ? `${sig.slice(0, 12)}…` : sig;
}

function RefireGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="h-3 w-3" fill="none" aria-hidden>
      <path
        d="M15.5 6.5A6 6 0 1 0 16 10M15.5 3v3.5H12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
