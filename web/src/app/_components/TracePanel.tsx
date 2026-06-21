// Sentry trace panel — renders the correlated backend transaction the triage
// agent pulled. The span waterfall surfaces the smoking gun: `computeCartTotal`
// reports total_quantity=2 yet subtotal=$10. Driven by the real trace fixture.
import { Panel, Badge, Code } from "./ui";
import { spanDurationMs, type Trace } from "@/lib/demo-data";

function opTone(op: string) {
  if (op.startsWith("http")) return "bg-violet";
  if (op === "function") return "bg-accent";
  return "bg-muted";
}

/** The judged diagnosis pinned onto the Sentry issue, surfaced before the fix. */
export interface RootCausePinView {
  /** The judged root cause text (also written onto the real Sentry issue). */
  text: string;
  /** True once it's been written back to the live Sentry issue (real run). */
  pinned?: boolean;
}

export function TracePanel({
  trace,
  traceUrl,
  rootCause,
}: {
  trace: Trace;
  /** Deep-link to the REAL Sentry trace (Rec 3). Renders the "Open in Sentry"
   *  affordance ONLY when present — i.e. for a live trace, never the fixture. */
  traceUrl?: string | null;
  /** Root-Cause Pin (Rec 3b): the diagnosis the agent pinned onto the issue. */
  rootCause?: RootCausePinView | null;
}) {
  const total = trace.spans.length
    ? Math.max(...trace.spans.map((s) => s.endTimestamp)) -
      Math.min(...trace.spans.map((s) => s.startTimestamp))
    : 0;
  const t0 = trace.spans.length
    ? Math.min(...trace.spans.map((s) => s.startTimestamp))
    : 0;

  return (
    <Panel label="Sentry trace · history DB" accent="violet">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone="violet">traceId</Badge>
        <Code>{trace.traceId}</Code>
        <Badge tone="neutral">{trace.errors.length} errors</Badge>
        {/* Real-trace deep-link (Rec 3): only rendered for a live Sentry pull. */}
        {traceUrl && <OpenInSentry href={traceUrl} />}
        <span className="ml-auto font-mono text-[11px] text-muted">
          {Math.round(total * 1000)}ms total
        </span>
      </div>

      {/* Root-Cause Pin: the agent's diagnosis, pinned to THIS issue, shown
          before the fix diff renders. */}
      {rootCause && <RootCausePinned pin={rootCause} />}

      {/* span waterfall */}
      <div className="space-y-2.5">
        {trace.spans.map((span) => {
          const dur = spanDurationMs(span);
          const offsetPct = total > 0 ? ((span.startTimestamp - t0) / total) * 100 : 0;
          const widthPct = total > 0 ? Math.max((dur / 1000 / total) * 100, 3) : 100;
          const indent = span.parentSpanId ? "pl-4" : "";
          return (
            <div key={span.spanId} className={indent}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 truncate">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-sm ${opTone(span.op)}`}
                  />
                  <span className="truncate font-mono text-[12px] text-foreground/90">
                    {span.description}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-muted">
                    {span.op}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
                  {dur}ms
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-panel-2">
                <div
                  className={`h-full rounded-full ${opTone(span.op)} opacity-80`}
                  style={{ marginLeft: `${offsetPct}%`, width: `${widthPct}%` }}
                />
              </div>
              {/* smoking-gun span data for the compute function */}
              {span.data && span.op === "function" && (
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-accent/20 bg-accent/[0.04] px-3 py-2 sm:grid-cols-3">
                  {Object.entries(span.data).map(([k, v]) => {
                    const smoking =
                      k === "cart.subtotal" || k === "cart.total_quantity";
                    return (
                      <div key={k} className="min-w-0">
                        <dt className="truncate font-mono text-[10px] text-muted">
                          {k}
                        </dt>
                        <dd
                          className={`font-mono text-[12px] tabular-nums ${
                            smoking ? "font-semibold text-accent" : "text-foreground/90"
                          }`}
                        >
                          {String(v)}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </div>
          );
        })}
      </div>

      <p className="mt-4 border-t border-border pt-3 text-[12px] leading-snug text-muted">
        The span shows{" "}
        <span className="font-mono text-accent">total_quantity = 2</span> yet{" "}
        <span className="font-mono text-accent">subtotal = 10</span> — quantity
        was never multiplied in. Nothing threw, so this trace is the only durable
        evidence of the silent bug.
      </p>
    </Panel>
  );
}

/** Pull the most specific `path/file.ext(:line)` mention out of a diagnosis. */
function suspectFromText(text: string): string | null {
  const m = text.match(/[\w./-]+\.(?:tsx?|jsx?|mjs|cjs)(?::\d+)?/g);
  return m && m.length ? m[m.length - 1]! : null;
}

/**
 * Root-Cause Pin card — the agent's diagnosis, pinned to the Sentry issue. Shown
 * inside the Sentry panel (next to "Open in Sentry") so the same diagnosis the
 * judge wrote onto the real issue is visible here BEFORE the fix diff renders.
 */
function RootCausePinned({ pin }: { pin: RootCausePinView }) {
  const suspect = suspectFromText(pin.text);
  return (
    <div className="mb-4 rounded-lg border border-violet/30 bg-violet/[0.06] px-3.5 py-3">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span aria-hidden>📌</span>
        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-violet">
          Root cause pinned to Sentry
        </span>
        {pin.pinned && <Badge tone="violet">on the issue</Badge>}
      </div>
      {suspect && (
        <div className="mb-1 font-mono text-[12px] font-medium text-violet">
          {suspect}
        </div>
      )}
      <p className="text-[12.5px] leading-snug text-foreground/90">{pin.text}</p>
    </div>
  );
}

/** "Open in Sentry" deep-link to the real trace waterfall (live traces only). */
function OpenInSentry({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title="Open this trace in Sentry"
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
