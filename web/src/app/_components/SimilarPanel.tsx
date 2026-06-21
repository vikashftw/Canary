"use client";

// SimilarPanel — Redis Recall on screen. When a bug is caught, the agent asks
// its semantic memory "have we seen this before?": embed the incoming Finding,
// k-NN it against PAST findings (real RediSearch HNSW when REDIS_URL is set), and
// surface the nearest resolved match + its known fix. The holy-grail beat: a
// reworded recurrence lights up "95% similar to a bug RESOLVED" and we skip
// straight to the known fix instead of re-triaging.
import { useEffect, useState } from "react";
import { Panel, Badge, Code } from "./ui";

type IssueState = "unresolved" | "resolved" | "regressed";

interface SimilarMatch {
  findingId: string;
  issueId: string;
  signature: string;
  similarity: number;
  percent: number;
  issueState?: IssueState;
  area?: string;
  observed?: string;
  lastSeen?: string;
  rootCause?: string;
}

interface RecallData {
  ok: boolean;
  queryFindingId: string;
  matches: SimilarMatch[];
  knownMatch: SimilarMatch | null;
  threshold: number;
  live: boolean;
}

const stateTone: Record<IssueState, "emerald" | "amber" | "crimson"> = {
  resolved: "emerald",
  regressed: "amber",
  unresolved: "crimson",
};

export function SimilarPanel({ active = true }: { active?: boolean }) {
  const [data, setData] = useState<RecallData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    fetch("/api/similar", { signal: ctrl.signal })
      .then((r) => r.json() as Promise<RecallData>)
      .then((d) => {
        if (d.ok) setData(d);
        else setError("recall unavailable");
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) {
          setError(e instanceof Error ? e.message : "recall failed");
        }
      });
    return () => ctrl.abort();
  }, [active]);

  const known = data?.knownMatch ?? null;

  return (
    <Panel label="Redis recall · agent memory" accent="crimson">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone="crimson">k-NN vector search</Badge>
        <Badge tone="neutral">{data?.live ? "RediSearch HNSW" : "in-memory cosine"}</Badge>
        <span className="ml-auto font-mono text-[11px] text-muted">
          “have we seen this bug before?”
        </span>
      </div>

      {error && (
        <p className="font-mono text-[12px] text-muted">recall unavailable — {error}</p>
      )}

      {!data && !error && (
        <p className="font-mono text-[12px] text-muted">
          <span className="bh-pulse mr-2 inline-block h-1.5 w-1.5 rounded-full bg-accent align-middle" />
          embedding the finding + querying the index…
        </p>
      )}

      {known && (
        <div className="mb-4 rounded-lg border border-accent/30 bg-accent/[0.06] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold tabular-nums text-accent">
              {known.percent}%
            </span>
            <span className="text-[13px] text-foreground/90">
              similar to a bug Bloodhound already
            </span>
            {known.issueState && (
              <Badge tone={stateTone[known.issueState]}>{known.issueState}</Badge>
            )}
          </div>
          {known.rootCause && (
            <div className="mt-2.5">
              <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.16em] text-emerald">
                skip to the known fix
              </div>
              <p className="text-[12.5px] leading-snug text-foreground/85">
                {known.rootCause}
              </p>
            </div>
          )}
        </div>
      )}

      {data && data.matches.length > 0 && (
        <ol className="space-y-2.5">
          {data.matches.map((m) => (
            <li key={m.findingId} className="flex items-center gap-3">
              <span className="w-10 shrink-0 text-right font-mono text-[12px] tabular-nums text-foreground/80">
                {m.percent}%
              </span>
              <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-panel-2">
                <div
                  className="h-full rounded-full bg-accent/70"
                  style={{ width: `${m.percent}%` }}
                />
              </div>
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground/85">
                {m.observed || m.findingId}
              </span>
              {m.issueState && (
                <Badge tone={stateTone[m.issueState]}>{m.issueState}</Badge>
              )}
            </li>
          ))}
        </ol>
      )}

      {data && data.matches.length === 0 && !error && (
        <p className="font-mono text-[12px] text-muted">
          no prior findings in memory yet — <Code>NOVEL</Code>
        </p>
      )}

      <p className="mt-4 border-t border-border pt-3 text-[12px] leading-snug text-muted">
        Redis isn’t just a cache here — it’s the agent’s semantic memory. The
        nearest past finding (by embedding cosine) lets triage reuse a known fix
        instead of re-deriving it.
      </p>
    </Panel>
  );
}
