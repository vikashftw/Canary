// Small presentational primitives for the dashboard. Server components (no
// client JS) — everything here is static, driven by typed demo data.
import type { ReactNode } from "react";

/** A bordered panel with an optional eyebrow label + accent dot. Clay-monochrome. */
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
  // clay = attention/brand (crimson/violet/amber all map to clay in light palette)
  // green = verified/healthy
  const dot =
    accent === "emerald"
      ? "bg-emerald"
      : accent === "neutral"
        ? "bg-muted"
        : "bg-accent"; /* clay for crimson / violet / amber */
  return (
    <section
      className={`rounded-xl border border-border bg-panel ${className}`}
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

/** A pill badge. Clay-monochrome: clay=attention, green=verified, muted=neutral. */
export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "emerald" | "crimson" | "violet" | "amber" | "neutral";
  children: ReactNode;
}) {
  // In the light clay palette: crimson/violet/amber all collapse to clay (accent).
  const tones: Record<string, string> = {
    emerald: "border-emerald/30 bg-emerald/10 text-emerald",
    crimson: "border-accent/30 bg-accent/10 text-accent",
    violet: "border-accent/30 bg-accent/10 text-accent",
    amber:   "border-accent/30 bg-accent/10 text-accent",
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

/** A headline stat chip for the hero. Clay-monochrome. */
export function Stat({
  value,
  label,
  tone = "neutral",
}: {
  value: ReactNode;
  label: string;
  tone?: "emerald" | "crimson" | "violet" | "neutral";
}) {
  // violet → clay (accent) in the light palette
  const valueTone: Record<string, string> = {
    emerald: "text-emerald",
    crimson: "text-accent",
    violet:  "text-accent",
    neutral: "text-foreground",
  };
  return (
    <div className="rounded-lg border border-border bg-panel-2 px-4 py-3">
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
    <code className="rounded border border-border bg-panel-2 px-1.5 py-0.5 font-mono text-[12px] text-foreground">
      {children}
    </code>
  );
}
