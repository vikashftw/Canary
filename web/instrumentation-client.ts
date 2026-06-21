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

type LogAttributes = Record<string, string | number | boolean | undefined>;

function numericOrgId(value: string | undefined): `${number}` | undefined {
  return value && /^\d+$/.test(value) ? (value as `${number}`) : undefined;
}

function publicDsnMetadata(dsn: string | undefined) {
  try {
    if (!dsn) return { orgId: undefined, project: undefined };
    const url = new URL(dsn);
    return {
      orgId: url.hostname.match(/^o(\d+)\./)?.[1],
      project: url.pathname.replace(/^\/+/, "").split("/")[0] || undefined,
    };
  } catch {
    return { orgId: undefined, project: undefined };
  }
}

const dsnMetadata = publicDsnMetadata(process.env.NEXT_PUBLIC_SENTRY_DSN);
const orgId = numericOrgId(
  process.env.NEXT_PUBLIC_SENTRY_ORG_ID ?? dsnMetadata.orgId,
);
const appAttributes = {
  "app.name": "bloodhound-web",
  "app.surface": "next-website",
  "app.runtime": "browser",
  "sentry.org": process.env.NEXT_PUBLIC_SENTRY_ORG ?? "unset",
  "sentry.org_id": orgId ?? "dsn-derived",
  "sentry.project": process.env.NEXT_PUBLIC_SENTRY_PROJECT ?? dsnMetadata.project ?? "unset",
  "sentry.url": process.env.NEXT_PUBLIC_SENTRY_URL ?? "https://sentry.io",
};

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  orgId,

  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({
      maskAllText: false,
      blockAllMedia: false,
    }),
    Sentry.consoleLoggingIntegration({ levels: ["log", "info", "warn", "error"] }),
  ],

  // 100% sampling — capture every browser interaction during the demo.
  tracesSampleRate: 1.0,
  replaysSessionSampleRate: 1.0,
  replaysOnErrorSampleRate: 1.0,
  enableLogs: true,

  initialScope: {
    tags: {
      app: "bloodhound-web",
      surface: "next-website",
      runtime: "browser",
      sentry_org: appAttributes["sentry.org"],
      sentry_org_id: appAttributes["sentry.org_id"],
      sentry_project: appAttributes["sentry.project"],
    },
    contexts: { bloodhound_app: appAttributes },
  },

  beforeSendLog(log) {
    log.attributes = { ...appAttributes, ...log.attributes };
    return log;
  },

  beforeBreadcrumb(breadcrumb) {
    const url = String(breadcrumb.data?.url ?? "");
    if (url.includes("/monitoring") || url.includes("sentry.io")) return null;
    return breadcrumb;
  },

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

function pathOnly(value: string): string {
  try {
    const base = typeof window === "undefined" ? "http://localhost" : window.location.href;
    const url = new URL(value, base);
    return url.pathname || "/";
  } catch {
    return value.split(/[?#]/, 1)[0] || "/";
  }
}

function compact(attributes: LogAttributes): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      clean[key] = value;
    }
  }
  return clean;
}

function trackClient(message: string, attributes: LogAttributes = {}): void {
  const data = compact({
    page_path: typeof window === "undefined" ? undefined : pathOnly(window.location.href),
    ...attributes,
  });
  Sentry.addBreadcrumb({
    category: "bloodhound.web",
    level: "info",
    message,
    data,
  });
  Sentry.logger.info(message, data);
}

function transportRequest(value: string): boolean {
  try {
    const url = new URL(value, window.location.href);
    return url.pathname === "/monitoring" || url.hostname.includes("sentry.io");
  } catch {
    return value.includes("/monitoring") || value.includes("sentry.io");
  }
}

function installFetchTracking(): void {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const startedAt = performance.now();
    const rawUrl = input instanceof Request ? input.url : String(input);
    if (transportRequest(rawUrl)) return nativeFetch(input, init);
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const path = pathOnly(rawUrl);
    try {
      const response = await nativeFetch(input, init);
      trackClient("bh.fetch", {
        method,
        path,
        status: response.status,
        ok: response.ok,
        duration_ms: Math.round(performance.now() - startedAt),
      });
      return response;
    } catch (err) {
      Sentry.logger.warn("bh.fetch.error", {
        ...appAttributes,
        method,
        path,
        duration_ms: Math.round(performance.now() - startedAt),
        error_name: err instanceof Error ? err.name : "unknown",
      });
      throw err;
    }
  };
}

function installBrowserActivityTracking(): void {
  const nav = navigator as Navigator & {
    userAgentData?: { brands?: Array<{ brand?: string }> };
  };
  trackClient("bh.web.client.init", {
    visibility: document.visibilityState,
    user_agent_family: nav.userAgentData?.brands?.[0]?.brand,
  });
  installFetchTracking();
  window.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element
        ? event.target.closest("a,button,[role='button'],[data-testid]")
        : null;
      if (!target) return;
      trackClient("bh.click", {
        element: target.tagName.toLowerCase(),
        test_id: target.getAttribute("data-testid") ?? undefined,
        role: target.getAttribute("role") ?? undefined,
        aria_label: target.getAttribute("aria-label") ?? undefined,
        href: target instanceof HTMLAnchorElement ? pathOnly(target.href) : undefined,
      });
    },
    { capture: true },
  );
  document.addEventListener("visibilitychange", () => {
    trackClient("bh.visibility", { visibility: document.visibilityState });
  });
  window.addEventListener("pagehide", () => {
    trackClient("bh.pagehide", { visibility: document.visibilityState });
    void Sentry.flush(2000);
  });
  window.setInterval(() => {
    trackClient("bh.heartbeat", { visibility: document.visibilityState });
  }, 7500);
}

if (typeof window !== "undefined") installBrowserActivityTracking();

// Required for App Router navigation instrumentation (client-side route changes
// become spans, keeping the trace continuous across SPA transitions).
export function onRouterTransitionStart(url: string, navigationType: string) {
  trackClient("bh.navigation", {
    from: typeof window === "undefined" ? undefined : pathOnly(window.location.href),
    to: pathOnly(url),
    navigation_type: navigationType,
  });
  Sentry.captureRouterTransitionStart(url, navigationType);
}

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
