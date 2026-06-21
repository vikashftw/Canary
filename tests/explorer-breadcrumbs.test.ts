import { describe, it, expect } from "vitest";

import {
  BreadcrumbReasoningLog,
  BufferSink,
  SentrySink,
  createReasoningLog,
  type SentryLike,
} from "../explorer/sentry-breadcrumbs";

/**
 * A fake @sentry/node surface that records calls — lets us prove the live-path
 * wiring (breadcrumb shape, capture level) without the real SDK or a DSN.
 */
function fakeSentry() {
  const breadcrumbs: Array<Record<string, unknown>> = [];
  const captured: Array<{ message: string; level?: string }> = [];
  const sentry: SentryLike = {
    addBreadcrumb: (b) => {
      breadcrumbs.push(b as Record<string, unknown>);
    },
    captureMessage: (message, level) => {
      captured.push({ message, level });
      return "evt_fake";
    },
  };
  return { sentry, breadcrumbs, captured };
}

describe("BreadcrumbReasoningLog", () => {
  it("records EXPECT/ACTION/OBSERVED/MISMATCH steps in order, carrying data", () => {
    const sink = new BufferSink();
    const log = new BreadcrumbReasoningLog(sink, false);

    log.expect("cart total === sum(lineTotals)", { expectedTotal: 20 });
    log.action("click add-p1 x2");
    log.observed("cart.total = 10", { observedTotal: 10 });
    log.mismatch("total reused the first item's price");

    expect(sink.breadcrumbs.map((b) => b.kind)).toEqual([
      "expect",
      "action",
      "observed",
      "mismatch",
    ]);
    expect(sink.breadcrumbs[0]!.data).toEqual({ expectedTotal: 20 });
    // The log also keeps its own ordered, inspectable trail.
    expect(log.trail).toHaveLength(4);
    expect(log.trail[3]!.kind).toBe("mismatch");
  });

  it("concludes a violation as an error capture and a clean run as info", () => {
    const bad = new BufferSink();
    new BreadcrumbReasoningLog(bad, false).conclude("MISMATCH cart total", true);
    expect(bad.captured).toEqual([{ summary: "MISMATCH cart total", level: "error" }]);

    const good = new BufferSink();
    new BreadcrumbReasoningLog(good, false).conclude("invariant holds", false);
    expect(good.captured).toEqual([{ summary: "invariant holds", level: "info" }]);
  });
});

describe("SentrySink (live-path wiring against a fake SDK)", () => {
  it("forwards each step as a labeled, categorized Sentry breadcrumb", () => {
    const { sentry, breadcrumbs } = fakeSentry();
    const log = new BreadcrumbReasoningLog(new SentrySink(sentry), false);

    log.expect("total $20", { expectedTotal: 20 });
    log.mismatch("observed $10");

    expect(breadcrumbs[0]).toMatchObject({
      category: "bloodhound.reasoning",
      level: "info",
      message: "EXPECT total $20",
      data: { expectedTotal: 20 },
    });
    // A MISMATCH is elevated to error level so it stands out in the timeline.
    expect(breadcrumbs[1]).toMatchObject({
      level: "error",
      message: "MISMATCH observed $10",
    });
  });

  it("captures the concluding event with summary + level on the same issue", () => {
    const { sentry, captured } = fakeSentry();
    new BreadcrumbReasoningLog(new SentrySink(sentry), false).conclude(
      "silent cart-total bug",
      true,
    );
    expect(captured).toEqual([{ message: "silent cart-total bug", level: "error" }]);
  });
});

describe("flush (deliver the event before the short-lived explorer exits)", () => {
  it("SentrySink.flush awaits the SDK flush so process.exit can't drop the event", async () => {
    let flushed = false;
    const sentry: SentryLike = {
      addBreadcrumb: () => {},
      captureMessage: () => "evt_fake",
      flush: async () => {
        flushed = true;
        return true;
      },
    };
    await new BreadcrumbReasoningLog(new SentrySink(sentry), false).flush();
    expect(flushed).toBe(true);
  });

  it("BufferSink.flush is a no-op that never throws", async () => {
    await expect(
      new BreadcrumbReasoningLog(new BufferSink(), false).flush(),
    ).resolves.toBeUndefined();
  });
});

describe("createReasoningLog factory", () => {
  it("returns a buffering log (no Sentry, never throws) when SENTRY_DSN is absent", async () => {
    const log = await createReasoningLog({}, false);
    log.expect("x");
    expect(log.trail.map((b) => b.kind)).toEqual(["expect"]);
  });
});
