// Sentry — server-side (Node.js runtime) init for the Bloodhound web app.
//
// Loaded by `instrumentation.ts` -> register() when NEXT_RUNTIME === "nodejs".
// SDK: @sentry/nextjs v10 (App Router). See team-brain reference/api-contracts.md
// § Shared infra: one Sentry project, one DSN — Sentry is our history DB.
//
// DISTRIBUTED TRACING is the whole point of the demo: a browser action must tie
// to a backend transaction so triage can pull one correlated trace
// (browser = symptom, Sentry = cause). Hence tracesSampleRate: 1.0.
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.SENTRY_DSN,

  // Capture 100% of transactions — we want every demo interaction traced.
  tracesSampleRate: 1.0,

  // Surface useful debug output only when explicitly asked for.
  debug: false,

  // Tag every server event so the dashboard / history DB can filter by app.
  environment: process.env.NODE_ENV,
});
