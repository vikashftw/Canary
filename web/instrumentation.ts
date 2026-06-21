// Next.js instrumentation hook (App Router).
//
// `register()` runs once per server runtime at startup and loads the matching
// Sentry init. `onRequestError` forwards server-side request errors (RSC, route
// handlers, server actions) to Sentry so backend failures become issues in our
// history DB. Both are the current @sentry/nextjs v10 convention (verified
// against node_modules/@sentry/nextjs: `captureRequestError` is exported).
import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
