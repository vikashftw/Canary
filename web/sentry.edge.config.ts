// Sentry — Edge runtime init (proxy / edge route handlers).
//
// Loaded by `instrumentation.ts` -> register() when NEXT_RUNTIME === "edge".
// Kept symmetric with sentry.server.config.ts so traces are continuous no matter
// which runtime serves the request.
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 1.0,
  debug: false,
  environment: process.env.NODE_ENV,
});
