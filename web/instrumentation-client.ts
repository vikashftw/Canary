// Sentry — browser/client init (App Router).
//
// This file is the current @sentry/nextjs v10 convention for client-side setup
// (replaces the old sentry.client.config.ts). Next.js loads it automatically on
// the client. See node_modules/@sentry/nextjs (references "instrumentation-client.ts").
//
// DISTRIBUTED TRACING — the demo's whole point:
//   • tracesSampleRate: 1.0          -> trace every interaction
//   • tracePropagationTargets        -> attach the `sentry-trace` / `baggage`
//     headers to same-origin + /api/* requests so a browser action (e.g. the
//     buggy checkout POST) continues into the backend transaction and produces
//     ONE correlated trace for triage to pull (browser symptom -> server cause).
//   • browserTracingIntegration()    -> auto-instrument page loads, navigations
//     and outgoing fetch/XHR as spans.
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  integrations: [Sentry.browserTracingIntegration()],

  // 100% sampling — capture every browser interaction during the demo.
  tracesSampleRate: 1.0,

  // Propagate trace headers to our own origin + API routes so the browser action
  // links to the server transaction. Localhost covers the demo; relative paths
  // cover same-origin requests in any environment.
  tracePropagationTargets: [
    "localhost",
    /^\//, // same-origin requests (e.g. /api/cart)
  ],

  debug: false,
  environment: process.env.NODE_ENV,
});

// Required for App Router navigation instrumentation (client-side route changes
// become spans, keeping the trace continuous across SPA transitions).
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
