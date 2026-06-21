/**
 * Sentry initialization.
 *
 * This module MUST be imported at the very top of `server.ts`, before Express
 * (or anything that pulls in `http`) is imported, so Sentry can instrument the
 * runtime. See https://docs.sentry.io/platforms/javascript/guides/express/ .
 *
 * It is intentionally side-effecting: importing it runs `Sentry.init`.
 *
 * No DSN is required to run locally. With `SENTRY_DSN` unset/empty the SDK
 * initializes as a harmless no-op (nothing is sent over the network), yet the
 * propagation/tracing primitives we rely on for `X-Trace-Id` still work.
 */
import * as Sentry from '@sentry/node';

// Load `.env` (if present) BEFORE init so SENTRY_DSN is visible here.
// dotenv is optional at runtime; a missing/empty .env is fine.
import 'dotenv/config';

const dsn = process.env.SENTRY_DSN?.trim() || undefined;

Sentry.init({
  // `undefined` DSN => SDK is a no-op transport (safe with no real project).
  dsn,
  tracesSampleRate: 1.0,
  // Keep noise down locally; harmless either way.
  sendClientReports: false,
});

if (!dsn) {
  // Not an error — just a heads-up that we're in DSN-less local mode.
  // Correlation still works via the X-Trace-Id response header.
  // eslint-disable-next-line no-console
  console.log('[sentry] no SENTRY_DSN set — running in local no-op mode (X-Trace-Id still emitted).');
}

export { Sentry };
