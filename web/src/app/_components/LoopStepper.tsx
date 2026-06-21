// The loop spine: green → broken → CAUGHT → trace → fix → test ✓ → regressed.
// Pure render over typed `LoopStep[]` so it can later be fed live.
import type { LoopStep, StepStatus } from "@/lib/demo-data";

const STYLE: Record<
  StepStatus,
  { node: string; ring: string; label: string; line: string }
> = {
  done: {
    node: "bg-emerald/15 text-emerald border-emerald/40",
    ring: "",
    label: "text-foreground",
    line: "bg-emerald/40",
  },
  active: {
    node: "bg-violet/15 text-violet border-violet/50",
    ring: "ring-2 ring-violet/30",
    label: "text-foreground",
    line: "bg-border",
  },
  alert: {
    node: "bg-accent/15 text-accent border-accent/50",
    ring: "ring-2 ring-accent/30",
    label: "text-accent",
    line: "bg-accent/40",
  },
  pending: {
    node: "bg-panel-2 text-muted border-border",
    ring: "",
    label: "text-muted",
    line: "bg-border",
  },
};

function Glyph({ status, n }: { status: StepStatus; n: number }) {
  if (status === "done")
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" aria-hidden>
        <path
          d="M5 10.5l3 3 7-7"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  if (status === "alert")
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" aria-hidden>
        <path
          d="M10 6v5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="10" cy="14.5" r="1.1" fill="currentColor" />
      </svg>
    );
  return <span className="font-mono text-xs font-semibold tabular-nums">{n}</span>;
}

export function LoopStepper({ steps }: { steps: LoopStep[] }) {
  return (
    <ol className="grid grid-cols-1 gap-y-6 sm:grid-cols-2 lg:grid-cols-7 lg:gap-y-0">
      {steps.map((step, i) => {
        const s = STYLE[step.status];
        const last = i === steps.length - 1;
        return (
          <li
            key={step.key}
            className="bh-rise relative flex gap-3 lg:flex-col lg:gap-0"
            style={{ animationDelay: `${i * 70}ms` }}
          >
            {/* connector line (horizontal on lg, hidden on the last node) */}
            {!last && (
              <span
                className={`hidden lg:block absolute top-4 left-[calc(50%+1.25rem)] right-[calc(-50%+1.25rem)] h-px ${s.line}`}
                aria-hidden
              />
            )}
            <div className="flex flex-col items-start lg:items-center">
              <span
                className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${s.node} ${s.ring}`}
              >
                {step.status === "alert" && (
                  <span className="bh-pulse absolute inset-0 rounded-full bg-accent/20" />
                )}
                <Glyph status={step.status} n={i + 1} />
              </span>
            </div>
            <div className="lg:mt-3 lg:px-2 lg:text-center">
              <div
                className={`text-sm font-semibold leading-tight ${s.label}`}
              >
                {step.title}
              </div>
              <p className="mt-1 text-[12px] leading-snug text-muted lg:mx-auto lg:max-w-[15ch]">
                {step.caption}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
