// Small presentational primitives for the dashboard. Server components (no
// client JS) — everything here is static, driven by typed demo data.
import type { ReactNode } from "react";

/** A bordered console panel with an optional eyebrow label + accent. */
export function Panel({
  label,
  accent,
  children,
  className = "",
}: {
  label?: string;
  accent?: "crimson" | "emerald" | "violet" | "amber" | "neutral";
  children: ReactNode;
  className?: string;
}) {
  const dot =
    accent === "crimson"
      ? "bg-accent"
      : accent === "emerald"
        ? "bg-emerald"
        : accent === "violet"
          ? "bg-violet"
          : accent === "amber"
            ? "bg-amber"
            : "bg-muted";
  return (
    <section
      className={`rounded-xl border border-border bg-panel/80 backdrop-blur-sm shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset] ${className}`}
    >
      {label && (
        <header className="flex items-center gap-2 border-b border-border px-5 py-3">
          <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
          <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
            {label}
          </h2>
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

/** A pill badge. */
export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "emerald" | "crimson" | "violet" | "amber" | "neutral";
  children: ReactNode;
}) {
  const tones: Record<string, string> = {
    emerald: "border-emerald/30 bg-emerald/10 text-emerald",
    crimson: "border-accent/30 bg-accent/10 text-accent",
    violet: "border-violet/30 bg-violet/10 text-violet",
    amber: "border-amber/30 bg-amber/10 text-amber",
    neutral: "border-border bg-panel-2 text-muted",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium leading-none ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

/** A headline stat chip for the hero. */
export function Stat({
  value,
  label,
  tone = "neutral",
}: {
  value: ReactNode;
  label: string;
  tone?: "emerald" | "crimson" | "violet" | "neutral";
}) {
  const valueTone: Record<string, string> = {
    emerald: "text-emerald",
    crimson: "text-accent",
    violet: "text-violet",
    neutral: "text-foreground",
  };
  return (
    <div className="rounded-lg border border-border bg-panel-2/60 px-4 py-3">
      <div className={`text-2xl font-semibold tabular-nums ${valueTone[tone]}`}>
        {value}
      </div>
      <div className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
        {label}
      </div>
    </div>
  );
}

/** Inline mono code chip. */
export function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[12px] text-foreground/90">
      {children}
    </code>
  );
}
