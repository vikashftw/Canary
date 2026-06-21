// Bloodhound — dashboard (the screen judges see).
//
// Server component. Everything is driven by typed demo data (`@/lib/demo-data`),
// which is sourced from Vikash's frozen contracts (`@engine/contracts`) + the
// real fixtures in `21/fixtures/`. Nothing here is hard-coded prose duplicated
// from the data — swap the fixtures (or feed it live) and the screen updates.
import { finding, resolution, trace, loopSteps, stats } from "@/lib/demo-data";
import { Panel, Badge, Stat, Code } from "./_components/ui";
import { LoopStepper } from "./_components/LoopStepper";
import { TracePanel } from "./_components/TracePanel";
import { DiffView } from "./_components/DiffView";

export default function Dashboard() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8 sm:py-14">
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <header className="bh-rise">
        <div className="flex items-center gap-2.5">
          <BloodhoundMark />
          <span className="font-mono text-[13px] font-semibold tracking-[0.2em] text-foreground">
            BLOODHOUND
          </span>
          <span className="ml-1 inline-flex items-center gap-1.5 rounded-full border border-emerald/30 bg-emerald/10 px-2 py-0.5 font-mono text-[10px] text-emerald">
            <span className="bh-pulse h-1.5 w-1.5 rounded-full bg-emerald" />
            LIVE
          </span>
          <span className="ml-auto hidden font-mono text-[11px] text-muted sm:inline">
            dual-oracle autonomous QA swarm
          </span>
        </div>

        <h1 className="mt-7 max-w-3xl text-3xl font-semibold leading-[1.15] tracking-tight text-foreground sm:text-[2.7rem]">
          Your tests are green. Sentry is green.
          <br />
          Your app is{" "}
          <span className="text-accent">still silently broken.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted">
          Two oracles hunt the bugs your suite and your error monitoring miss —
          Sentry catches what <em className="not-italic text-foreground/80">throws</em>,
          the browser agent catches what&apos;s{" "}
          <em className="not-italic text-foreground/80">silently wrong</em>. Every
          bug found is root-caused from its Sentry trace, fixed, and locked behind
          a regression test it writes itself.
        </p>

        <div className="mt-7 grid grid-cols-2 gap-3 sm:max-w-2xl sm:grid-cols-4">
          <Stat value={stats.oraclesActive} label="oracles active" tone="violet" />
          <Stat value={stats.bugsCaught} label="silent bugs caught" tone="crimson" />
          <Stat
            value={stats.testsManufactured}
            label="tests manufactured"
            tone="emerald"
          />
          <Stat
            value={
              <span className="capitalize">
                {stats.status.replace(/-/g, " ")}
              </span>
            }
            label="loop status"
            tone="emerald"
          />
        </div>
      </header>

      {/* ── The loop ─────────────────────────────────────────────────────── */}
      <section className="mt-12">
        <div className="mb-5 flex items-center gap-2">
          <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
            The loop · one seeded bug
          </h2>
          <span className="h-px flex-1 bg-border" />
        </div>
        <div className="rounded-xl border border-border bg-panel/60 px-5 py-7 sm:px-8">
          <LoopStepper steps={loopSteps} />
        </div>
      </section>

      {/* ── Detail grid ──────────────────────────────────────────────────── */}
      <section className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Invariant: expected vs observed */}
        <Panel label={`Caught · ${finding.area}`} accent="crimson">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Badge tone="crimson">observed ≠ expected</Badge>
            <Badge tone="neutral">source: {finding.source}</Badge>
            {finding.severityHint && (
              <Badge tone="amber">severity: {finding.severityHint}</Badge>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-emerald/25 bg-emerald/[0.05] p-4">
              <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-emerald">
                Expected
              </div>
              <p className="mt-1.5 text-sm leading-snug text-foreground">
                {finding.expected}
              </p>
            </div>
            <div className="rounded-lg border border-accent/30 bg-accent/[0.06] p-4">
              <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-accent">
                Observed
              </div>
              <p className="mt-1.5 text-sm leading-snug text-foreground">
                {finding.observed}
              </p>
            </div>
          </div>
          <div className="mt-4">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              Repro steps
            </div>
            <ol className="space-y-1.5">
              {finding.reproSteps.map((step, i) => (
                <li
                  key={i}
                  className="flex items-center gap-2.5 text-[13px] text-foreground/85"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-panel-2 font-mono text-[10px] text-muted">
                    {i + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </div>
        </Panel>

        {/* Sentry trace waterfall */}
        <TracePanel trace={trace} />

        {/* Root cause + fix diff */}
        <Panel label="Triage · root cause + fix" accent="emerald">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge tone={resolution.confirmed ? "crimson" : "neutral"}>
              {resolution.confirmed ? "confirmed real" : "false positive"}
            </Badge>
            <Badge tone="violet">
              fix → finding {finding.id.slice(0, 18)}…
            </Badge>
          </div>
          <p className="mb-4 text-[13px] leading-relaxed text-foreground/85">
            {resolution.rootCause}
          </p>
          <DiffView diff={resolution.fixDiff} />
        </Panel>

        {/* Regression test + watch */}
        <Panel label="Regression · test + watch" accent="emerald">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Manufactured test
              </div>
              <div className="mt-1.5">
                <Code>{resolution.regressionTestPath}</Code>
              </div>
            </div>
            <Badge tone={resolution.verified ? "emerald" : "amber"}>
              {resolution.verified ? "✓ passing" : "pending"}
            </Badge>
          </div>

          <p className="mt-4 text-[13px] leading-relaxed text-muted">
            The fix lands and the test locks it in — the suite grows into the
            case nobody tested. The Sentry issue is marked{" "}
            <span className="text-emerald">resolved</span>; if the bug ever
            recurs, Sentry flags it{" "}
            <span className="text-amber">regressed</span> and it resurfaces here.
          </p>

          <div className="mt-5 grid grid-cols-3 gap-2">
            <MiniState label="confirmed" on={resolution.confirmed} />
            <MiniState label="verified" on={resolution.verified} />
            <MiniState
              label={resolution.status}
              on={resolution.status === "fixed"}
            />
          </div>
        </Panel>
      </section>

      {/* ── Footer ───────────────────────────────────────────────────────── */}
      <footer className="mt-12 flex flex-col items-start gap-2 border-t border-border pt-6 text-[12px] text-muted sm:flex-row sm:items-center">
        <span>
          Sentry is the live oracle <em className="not-italic">and</em> the
          history DB the whole loop runs on.
        </span>
        <span className="font-mono text-[11px] sm:ml-auto">
          contracts: <span className="text-foreground/70">@engine/contracts</span>{" "}
          · data: <span className="text-foreground/70">21/fixtures</span>
        </span>
      </footer>
    </main>
  );
}

function MiniState({ label, on }: { label: string; on: boolean }) {
  return (
    <div
      className={`rounded-lg border px-3 py-2 ${
        on
          ? "border-emerald/25 bg-emerald/[0.05]"
          : "border-border bg-panel-2"
      }`}
    >
      <div className="flex items-center gap-1.5">
        <span
          className={`h-1.5 w-1.5 rounded-full ${on ? "bg-emerald" : "bg-muted"}`}
        />
        <span
          className={`truncate font-mono text-[11px] capitalize ${
            on ? "text-emerald" : "text-muted"
          }`}
        >
          {label.replace(/-/g, " ")}
        </span>
      </div>
    </div>
  );
}

/** Minimal bloodhound/scent mark — a paw-ish target glyph. */
function BloodhoundMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-6 w-6 text-accent"
      fill="none"
      aria-hidden
    >
      <circle cx="12" cy="13" r="4.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="13" r="1.4" fill="currentColor" />
      <circle cx="6.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
      <circle cx="12" cy="4.5" r="1.5" fill="currentColor" opacity="0.85" />
      <circle cx="17.5" cy="7" r="1.5" fill="currentColor" opacity="0.85" />
    </svg>
  );
}
