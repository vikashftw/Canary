"use client";

// useAutonomy — the LIVE seam for Bloodhound's long-horizon autonomous agent.
//
// Polls GET /api/autonomy/status every ~1000ms and exposes the whole
// `AutonomyState` plus the three controls the demo drives:
//   • start()  — begin the autonomous loop (also called once on mount: auto-run)
//   • inject() — trigger the production anomaly (the demo's primary "go" button)
//   • reset()  — wipe back to a calm monitoring state
//
// FAIL-SOFT BY DESIGN: the backend routes may not exist yet (another agent owns
// them) or may transiently error. On ANY fetch/parse failure we keep the last
// good state — initialized to emptyAutonomyState() — and never throw. The UI
// therefore renders sensibly from the very first frame (calm "monitoring",
// trends flat at baseline) whether or not /api/autonomy/* is up.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  type AutonomyState,
  emptyAutonomyState,
} from "../../../lib/autonomy-types";

const STATUS_URL = "/api/autonomy/status";
const START_URL = "/api/autonomy/start";
const INJECT_URL = "/api/autonomy/inject";
const RESET_URL = "/api/autonomy/reset";
const POLL_MS = 1000;

export interface UseAutonomy {
  /** Latest known autonomy state. Falls back to the last good value on error. */
  state: AutonomyState;
  /** True once at least one status poll has resolved successfully. */
  connected: boolean;
  /** Begin the autonomous loop (also auto-invoked on mount). */
  start: () => void;
  /** Trigger the production anomaly — the primary demo control. */
  inject: () => void;
  /** Reset back to a calm monitoring baseline. */
  reset: () => void;
}

/** Defensively coerce an unknown JSON payload into a usable AutonomyState. */
function coerceState(raw: unknown): AutonomyState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Partial<AutonomyState>;
  const base = emptyAutonomyState();
  return {
    ...base,
    ...o,
    // Guard the array fields the panels iterate so a malformed payload can never
    // crash a `.map`. Optional scalar/object fields pass through untouched.
    trends: Array.isArray(o.trends) ? o.trends : base.trends,
    activity: Array.isArray(o.activity) ? o.activity : base.activity,
    redisLog: Array.isArray(o.redisLog) ? o.redisLog : base.redisLog,
    memory: Array.isArray(o.memory) ? o.memory : base.memory,
    phase: o.phase ?? base.phase,
    tick: typeof o.tick === "number" ? o.tick : base.tick,
    running: typeof o.running === "boolean" ? o.running : base.running,
  };
}

export function useAutonomy(): UseAutonomy {
  const [state, setState] = useState<AutonomyState>(emptyAutonomyState);
  const [connected, setConnected] = useState(false);

  // Refs so the polling effect never re-subscribes and the controls stay stable.
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  const pollOnce = useCallback(async () => {
    if (inFlight.current) return; // skip overlap on a slow network
    inFlight.current = true;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch(STATUS_URL, {
        signal: ctrl.signal,
        cache: "no-store",
      });
      if (!res.ok) return; // keep last good state (e.g. 404 before backend is up)
      const json: unknown = await res.json();
      const next = coerceState(json);
      if (next && mounted.current) {
        setState(next);
        setConnected(true);
      }
    } catch {
      /* fail-soft: keep the last good state, never throw */
    } finally {
      inFlight.current = false;
    }
  }, []);

  // Fire-and-forget control POSTs. Never throw; the next poll reflects the result.
  const post = useCallback(
    (url: string) => {
      void fetch(url, { method: "POST", cache: "no-store" })
        .then(() => {
          void pollOnce(); // optimistic refresh so the UI feels instant
        })
        .catch(() => {
          /* fail-soft */
        });
    },
    [pollOnce],
  );

  const start = useCallback(() => post(START_URL), [post]);
  const inject = useCallback(() => post(INJECT_URL), [post]);
  const reset = useCallback(() => post(RESET_URL), [post]);

  useEffect(() => {
    mounted.current = true;
    // Auto-run: kick the loop, then begin polling. The first poll is deferred to
    // a macrotask so the effect body itself stays free of synchronous setState
    // (the polling cadence is unaffected — POLL_MS dominates).
    void fetch(START_URL, { method: "POST", cache: "no-store" }).catch(() => {});
    const kickoff = setTimeout(() => {
      void pollOnce();
    }, 0);
    pollRef.current = setInterval(() => {
      void pollOnce();
    }, POLL_MS);

    return () => {
      mounted.current = false;
      clearTimeout(kickoff);
      if (pollRef.current !== null) clearInterval(pollRef.current);
      pollRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [pollOnce]);

  return { state, connected, start, inject, reset };
}
