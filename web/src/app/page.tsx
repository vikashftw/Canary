// Bloodhound — dashboard (the screen judges see).
//
// Server component shell: it renders the static framing (hero copy, footer) and
// hands the SEEDED scenario down to <RunController> (client), which LIVE-DRIVES
// the loop from a real run — the "Run demo" button POSTs /api/run (seed →
// Finding → Resolution via the engine seam) and walks the dashboard through
// green → broken → CAUGHT → Sentry trace → fix → test ✓ → regression-detected.
//
// Seed data comes from Vikash's frozen contracts (`@engine/contracts`) + the
// real fixtures in `21/fixtures/` (mirrored under `lib/fixtures`). Before any
// run, the controller shows this seeded preview, so the page is fully populated
// on first paint; the run then drives every panel live.
import { finding, resolution, trace } from "@/lib/demo-data";
import { RunController } from "./_components/RunController";
import { LiveAgentPanel } from "./_components/LiveAgentPanel";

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

        {/* Hero stats + the loop + detail panels are all live-driven below. */}
      </header>

      {/* ── Live Stagehand agent + Browserbase live view ─────────────────── */}
      <section className="mt-10">
        <LiveAgentPanel />
      </section>

      {/* ── Live, run-driven loop + detail grid ──────────────────────────── */}
      <RunController seed={{ finding, resolution, trace }} />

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
