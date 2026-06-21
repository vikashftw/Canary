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

  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({
      maskAllText: false,
      blockAllMedia: false,
    }),
  ],

  // 100% sampling — capture every browser interaction during the demo.
  tracesSampleRate: 1.0,
  replaysSessionSampleRate: 1.0,
  replaysOnErrorSampleRate: 1.0,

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

// ---------------------------------------------------------------------------
// Demo instrumentation — agent-triggered silent-bug capture WITH the live replay.
//
// A silent logic bug throws nothing, so the browser never captures an error and
// the Session Replay (recording at 100%) stays ORPHANED — it never links to an
// issue. The Bloodhound browser agent calls this from INSIDE the recorded page
// the instant it confirms the invariant violation: capturing a client-side event
// while the replay is active stamps the event with the current `replay_id`, so
// Sentry attaches the full session replay to the issue (fingerprinted onto the
// seeded checkout issue). The app stays silent — this is the AGENT enriching
// Sentry, not the app throwing. Returns the replay id (best-effort) for a link.
// ---------------------------------------------------------------------------
interface BhSilentBugDetail {
  message: string;
  fingerprint: string;
  area: string;
  expectedTotal?: number;
  observedTotal?: number;
}

const reportSilentBug = async (
  detail: BhSilentBugDetail,
): Promise<string | null> => {
  try {
    Sentry.captureException(new Error(detail.message), {
      level: "error",
      tags: { bloodhound: "silent-bug", area: detail.area },
      fingerprint: [detail.fingerprint],
      contexts: {
        bloodhound: {
          expectedTotal: detail.expectedTotal,
          observedTotal: detail.observedTotal,
        },
      },
    });
  } catch {
    /* a capture must never break the agent run */
  }
  // Force the event + the latest replay segment to upload before the agent
  // disconnects the Browserbase session (which finalises the recording).
  let replayId: string | null = null;
  try {
    const replay = (
      Sentry as unknown as {
        getReplay?: () =>
          | { getReplayId?: () => string | undefined; flush?: () => Promise<void> }
          | undefined;
      }
    ).getReplay?.();
    replayId = replay?.getReplayId?.() ?? null;
    await replay?.flush?.();
  } catch {
    /* best-effort */
  }
  try {
    await Sentry.flush(4000);
  } catch {
    /* best-effort */
  }
  return replayId;
};

if (typeof window !== "undefined") {
  (
    window as unknown as { __bhReportSilentBug?: typeof reportSilentBug }
  ).__bhReportSilentBug = reportSilentBug;
}
