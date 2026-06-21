/**
 * Breadcrumb Reasoning Log — the browser oracle's expect→act→observe reasoning,
 * recorded INSIDE the Sentry event as a typed breadcrumb timeline (not a side
 * JSON file). When the explorer flags a silent bug, opening the Sentry issue
 * reads like a detective novel:
 *
 *     EXPECT   cart total === sum(lineTotals)  ($20)
 *     ACTION   click add-p1 x2
 *     OBSERVED cart.total = 10
 *     MISMATCH total reused the first item's price
 *
 * Offline-safe by construction: this file imports NOTHING at module load. The
 * `@sentry/node` SDK is lazy-loaded only when SENTRY_DSN is set (see
 * {@link createReasoningLog}); with no DSN it buffers in memory + echoes to the
 * console, so CI and the no-secret demo path keep working. The lazy import uses
 * an indirected specifier so `tsc` never needs the SDK's types installed.
 */

/** The typed reasoning steps the oracle emits, one per breadcrumb. */
export type ReasoningKind = "expect" | "action" | "observed" | "mismatch" | "ok";

/** Human label rendered into the Sentry breadcrumb message + console echo. */
const KIND_LABEL: Record<ReasoningKind, string> = {
  expect: "EXPECT",
  action: "ACTION",
  observed: "OBSERVED",
  mismatch: "MISMATCH",
  ok: "OK",
};

export interface ReasoningBreadcrumb {
  kind: ReasoningKind;
  message: string;
  data?: Record<string, unknown>;
}

/**
 * The slice of `@sentry/node` we depend on. Declared locally so we can wire the
 * live SDK without a compile-time dependency on it (CI never installs it).
 */
export interface SentryLike {
  addBreadcrumb(crumb: {
    type?: string;
    category?: string;
    level?: string;
    message?: string;
    data?: Record<string, unknown>;
  }): void;
  captureMessage(message: string, level?: string): string;
  /** Best-effort delivery of buffered events; the explorer exits right after. */
  flush?(timeout?: number): Promise<boolean>;
}

/** Where reasoning breadcrumbs go. Fake = buffer; live = Sentry. */
export interface BreadcrumbSink {
  add(crumb: ReasoningBreadcrumb): void;
  capture(summary: string, level: "info" | "error"): void;
  /** Deliver anything buffered before the process exits. */
  flush(): Promise<void>;
}

/**
 * Offline / Fake sink: records everything in memory. Used in CI, in tests, and
 * as the graceful no-DSN fallback. Inspectable so the reasoning trail is still
 * a visible artifact even when nothing reaches Sentry.
 */
export class BufferSink implements BreadcrumbSink {
  readonly breadcrumbs: ReasoningBreadcrumb[] = [];
  readonly captured: Array<{ summary: string; level: "info" | "error" }> = [];

  add(crumb: ReasoningBreadcrumb): void {
    this.breadcrumbs.push(crumb);
  }

  capture(summary: string, level: "info" | "error"): void {
    this.captured.push({ summary, level });
  }

  async flush(): Promise<void> {
    /* nothing to deliver — everything is already in memory */
  }
}

/**
 * Live sink: forwards each reasoning step to Sentry as a categorized breadcrumb
 * and emits the concluding `captureMessage` event that carries the whole trail.
 * A MISMATCH is elevated to `error` level so it pops in the issue timeline.
 */
export class SentrySink implements BreadcrumbSink {
  constructor(private readonly sentry: SentryLike) {}

  add(crumb: ReasoningBreadcrumb): void {
    const level = crumb.kind === "mismatch" ? "error" : "info";
    this.sentry.addBreadcrumb({
      type: crumb.kind === "mismatch" ? "error" : "default",
      category: "bloodhound.reasoning",
      level,
      message: `${KIND_LABEL[crumb.kind]} ${crumb.message}`,
      ...(crumb.data ? { data: crumb.data } : {}),
    });
  }

  capture(summary: string, level: "info" | "error"): void {
    this.sentry.captureMessage(summary, level);
  }

  async flush(): Promise<void> {
    await this.sentry.flush?.(2000);
  }
}

/**
 * Records the oracle's reasoning as a typed breadcrumb trail and (on a live
 * sink) ships it into the correlated Sentry event. Additive + side-effect-free
 * apart from the sink + an optional console echo, so call-sites can be sprinkled
 * through the explorer without changing its control flow.
 */
export class BreadcrumbReasoningLog {
  readonly trail: ReasoningBreadcrumb[] = [];

  constructor(
    private readonly sink: BreadcrumbSink = new BufferSink(),
    private readonly echo: boolean = true,
  ) {}

  private record(
    kind: ReasoningKind,
    message: string,
    data?: Record<string, unknown>,
  ): void {
    const crumb: ReasoningBreadcrumb = data
      ? { kind, message, data }
      : { kind, message };
    this.trail.push(crumb);
    this.sink.add(crumb);
    if (this.echo) console.log(`[breadcrumb] ${KIND_LABEL[kind]} ${message}`);
  }

  /** "What should be true." */
  expect(message: string, data?: Record<string, unknown>): void {
    this.record("expect", message, data);
  }

  /** "What the oracle did to the app." */
  action(message: string, data?: Record<string, unknown>): void {
    this.record("action", message, data);
  }

  /** "What the app actually reported." */
  observed(message: string, data?: Record<string, unknown>): void {
    this.record("observed", message, data);
  }

  /** "Expectation broke" — the silent bug, flagged. */
  mismatch(message: string, data?: Record<string, unknown>): void {
    this.record("mismatch", message, data);
  }

  /** "Invariant held" — a clean pass. */
  ok(message: string, data?: Record<string, unknown>): void {
    this.record("ok", message, data);
  }

  /**
   * Emit the Sentry event that carries the whole breadcrumb trail. A violation
   * is captured at `error` level; a clean run at `info`.
   */
  conclude(summary: string, violation: boolean): void {
    this.sink.capture(summary, violation ? "error" : "info");
  }

  /** Flush buffered events to Sentry before the explorer process exits. */
  async flush(): Promise<void> {
    await this.sink.flush();
  }
}

/**
 * Build a reasoning log wired to the right sink: a live Sentry sink iff
 * SENTRY_DSN is set, otherwise an in-memory buffer. Never throws — if the SDK
 * is missing or init fails, it falls back to buffering so the explorer keeps
 * running. The `@sentry/node` import is indirected so the type-checker doesn't
 * require the SDK to be installed.
 */
export async function createReasoningLog(
  env: Record<string, string | undefined> = process.env,
  echo: boolean = true,
): Promise<BreadcrumbReasoningLog> {
  const dsn = env.SENTRY_DSN;
  if (!dsn) return new BreadcrumbReasoningLog(new BufferSink(), echo);

  try {
    const specifier = "@sentry/node";
    const Sentry = (await import(specifier)) as unknown as SentryLike & {
      init(opts: { dsn: string; tracesSampleRate?: number }): void;
    };
    Sentry.init({ dsn, tracesSampleRate: 0 });
    return new BreadcrumbReasoningLog(new SentrySink(Sentry), echo);
  } catch (err) {
    console.error(
      "[breadcrumb] Sentry SDK unavailable, buffering only: " + String(err),
    );
    return new BreadcrumbReasoningLog(new BufferSink(), echo);
  }
}
