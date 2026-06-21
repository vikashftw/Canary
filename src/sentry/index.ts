/**
 * Sentry trace access for triage — pull a trace by id to correlate the browser
 * symptom (Finding) with the backend cause. Offline `Fake*` + live API impls.
 */
export type { TraceData, TraceSpan, TraceError } from "./trace";
export { traceHasErrors, findSpan, findSpansByKeyword, summarizeTrace } from "./trace";

export type { TraceClient, SentryApiOptions, CreateTraceClientOptions } from "./trace-client";
export {
  FakeTraceClient,
  SentryApiTraceClient,
  mapSentryTraceResponse,
  createTraceClient,
} from "./trace-client";
