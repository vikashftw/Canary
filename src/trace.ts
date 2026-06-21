/**
 * Trace-id correlation helpers.
 *
 * The whole Bloodhound pipeline correlates a browser action -> backend request
 * -> Sentry trace via a single 32-hex trace id surfaced on the `X-Trace-Id`
 * response header. This must hold EVEN WITH NO DSN, so downstream slices always
 * have a real id to key on.
 *
 * Why we don't rely on Sentry's automatic Express/http span creation:
 * with no DSN, no tracing client is active, so `getActiveSpan()` returns
 * undefined inside requests and the propagation-context trace id is a single
 * process-wide constant (not per-request, and it ignores incoming headers).
 * To keep correlation working we explicitly, per request:
 *   - open a fresh isolation scope,
 *   - continue an incoming `sentry-trace`/`baggage` (browser-initiated trace)
 *     if present, else seed a fresh random 32-hex trace id, and
 *   - run the handler inside a forced transaction span.
 * That gives per-request unique ids AND honors browser-initiated traces with
 * or without a DSN.
 */
import { randomBytes } from 'node:crypto';
import type { RequestHandler } from 'express';
import { Sentry } from './instrument.js';

/** Read the active trace id, falling back to the propagation context. */
export function getTraceId(): string {
  const fromSpan = Sentry.getActiveSpan()?.spanContext().traceId;
  const traceId = fromSpan ?? Sentry.getCurrentScope().getPropagationContext().traceId;
  // Defensive: should always be 32-hex, but never emit a malformed header.
  return isTraceId(traceId) ? traceId : randomTraceId();
}

export function isTraceId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
}

function randomTraceId(): string {
  return randomBytes(16).toString('hex');
}

/**
 * Express middleware: make every request its own Sentry trace.
 *
 * Continues an incoming browser trace when `sentry-trace` is present, otherwise
 * seeds a fresh trace id, then runs the rest of the request inside a forced
 * transaction span. Works identically with or without a DSN.
 */
export const traceMiddleware: RequestHandler = (req, res, next) => {
  const sentryTrace = headerValue(req.headers['sentry-trace']);
  const baggage = headerValue(req.headers['baggage']);
  const txName = `${req.method} ${req.path}`;

  Sentry.withIsolationScope(() => {
    const run = () =>
      Sentry.startSpan({ name: txName, forceTransaction: true }, () => next());

    if (sentryTrace) {
      // Continue the browser-initiated trace into this backend request.
      Sentry.continueTrace({ sentryTrace, baggage }, run);
    } else {
      // No upstream trace: seed a fresh per-request 32-hex id so the
      // X-Trace-Id header is unique even in DSN-less no-op mode.
      Sentry.getCurrentScope().setPropagationContext({
        traceId: randomTraceId(),
        sampleRand: Math.random(),
      });
      run();
    }
  });
};

function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}
