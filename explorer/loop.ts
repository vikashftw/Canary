/**
 * Bloodhound explorer — CONTINUOUS LOOP.
 *
 * Wraps the explorer's single pass (`runOnce` from run.ts) so it runs forever on
 * an interval, supporting the "single long-horizon autonomous agent" pitch: the
 * explorer keeps walking the checkout's product x quantity matrix, re-discovering
 * the silent invariant violation every iteration and re-emitting a Finding +
 * TRIGGER_TRIAGE marker.
 *
 * Each iteration is fully self-contained — `runOnce()` resets cart state up front
 * and tears down its own browser in a `finally` — so re-running on an interval is
 * safe and leaks nothing across iterations.
 *
 * Cadence:
 *   - EXPLORER_LOOP_MS overrides the interval (ms).
 *   - Default ~10000ms (local headless).
 *   - When Browserbase is active (BROWSERBASE_API_KEY set) we throttle the floor
 *     to >=12000ms so we don't hammer the cloud session quota.
 *
 * The interval is measured START-to-START but never overlaps: if a pass runs
 * longer than the interval, the next one starts immediately after (no pile-up).
 * Run with `npm run loop` (tsx loop.ts). Stop with Ctrl-C.
 */
import "./env.js"; // load .env first (matches run.ts); harmless that run.ts re-imports it.
import { runOnce } from "./run.js";

const DEFAULT_LOOP_MS = 10_000;
const BROWSERBASE_FLOOR_MS = 12_000;

/** Resolve the loop interval from env, applying the Browserbase throttle floor. */
function resolveIntervalMs(): number {
  const cloud = !!process.env.BROWSERBASE_API_KEY;

  let ms = DEFAULT_LOOP_MS;
  const raw = process.env.EXPLORER_LOOP_MS;
  if (raw !== undefined) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      ms = Math.floor(parsed);
    } else {
      console.warn(
        "[loop] ignoring invalid EXPLORER_LOOP_MS=" +
          raw +
          " (must be a positive number), using " +
          DEFAULT_LOOP_MS +
          "ms",
      );
    }
  }

  if (cloud && ms < BROWSERBASE_FLOOR_MS) {
    console.warn(
      "[loop] Browserbase active — throttling interval up to the " +
        BROWSERBASE_FLOOR_MS +
        "ms floor (was " +
        ms +
        "ms) to respect the cloud session quota.",
    );
    ms = BROWSERBASE_FLOOR_MS;
  }

  return ms;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<void> {
  const intervalMs = resolveIntervalMs();
  console.log(
    "[loop] starting continuous explorer — interval " +
      intervalMs +
      "ms" +
      (process.env.BROWSERBASE_API_KEY ? " (Browserbase/cloud)" : " (local headless)") +
      ". Ctrl-C to stop.",
  );

  let iteration = 0;
  // Run forever; each iteration is independent and crash-isolated so one bad pass
  // never kills the long-horizon loop.
  for (;;) {
    iteration += 1;
    const startedAt = Date.now();
    console.log(
      "[loop] iteration " + iteration + " starting (" + new Date().toISOString() + ")",
    );

    try {
      const findingId = await runOnce();
      if (findingId) {
        console.log(
          "[loop] iteration " +
            iteration +
            " complete — emitted finding " +
            findingId,
        );
      } else {
        console.log(
          "[loop] iteration " +
            iteration +
            " complete — invariant held (no finding)",
        );
      }
    } catch (err) {
      // Isolate per-iteration failures: log and keep looping rather than exiting,
      // so a transient hiccup (e.g. the dev server briefly restarting) doesn't
      // end the autonomous run.
      console.error(
        "[loop] iteration " + iteration + " FAILED: ",
        err instanceof Error ? err.message : err,
      );
    }

    // Pace start-to-start without overlapping: subtract the elapsed time so the
    // cadence stays ~intervalMs, but if a pass overran we proceed immediately.
    const elapsed = Date.now() - startedAt;
    const wait = Math.max(0, intervalMs - elapsed);
    console.log(
      "[loop] iteration " +
        iteration +
        " took " +
        elapsed +
        "ms; next in " +
        wait +
        "ms",
    );
    await sleep(wait);
  }
}

main().catch((err) => {
  console.error("[loop] fatal:", err);
  process.exit(1);
});
