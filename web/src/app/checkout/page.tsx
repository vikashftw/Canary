// Placeholder so the app runs and the route exists.
//
// TODO(Shashank): real buggy checkout + server-computed bug + Sentry backend
// instrumentation goes here. The seeded silent bug (line total ignores qty) must
// be COMPUTED ON THE SERVER and traced via sentry-trace propagation, so a silent
// logic bug still produces a real Sentry trace for triage to pull. See
// team-brain reference/api-contracts.md § Shared infra (trace correlation).
//
// Prajit's lane (dashboard + Sentry SDK wiring) is intentionally hands-off here.
import Link from "next/link";

export default function CheckoutPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">
      <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
        checkout · placeholder
      </span>
      <h1 className="text-2xl font-semibold text-foreground">
        Checkout route stub
      </h1>
      <p className="max-w-md text-sm leading-relaxed text-muted">
        Owned by Shashank: the real buggy checkout, the server-computed silent
        bug, and the backend Sentry instrumentation land here. This stub only
        keeps the route resolvable.
      </p>
      <Link
        href="/"
        className="mt-2 rounded-full border border-border bg-panel-2 px-4 py-2 font-mono text-[12px] text-foreground/80 transition-colors hover:border-accent/40 hover:text-foreground"
      >
        ← back to dashboard
      </Link>
    </main>
  );
}
