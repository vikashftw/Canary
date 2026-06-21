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

export function TracePanel({
  trace,
  traceUrl,
}: {
  trace: Trace;
  /** Deep-link to the REAL Sentry trace (Rec 3). Renders the "Open in Sentry"
   *  affordance ONLY when present — i.e. for a live trace, never the fixture. */
  traceUrl?: string | null;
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
