// MUST be imported before anything pulls in `@browserbasehq/sdk` (and before
// `@sentry/node`, which the breadcrumb log lazy-loads): the SDK's shim layer
// auto-detects its runtime at first import, and once @sentry/node patches Node
// globals that detection throws "you must import '@browserbasehq/sdk/shims/node'
// before importing anything else". Registering the node shim up-front fixes it so
// detection + Sentry can coexist (the explorer-on-Browserbase shim clash).
import "@browserbasehq/sdk/shims/node";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";

/**
 * A ready-to-drive session: the browser PLUS the exact context+page the explorer
 * must use. We hand back the context/page (rather than letting callers create
 * their own) because *which* context you drive is load-bearing for Browserbase —
 * see the ⚠️ note in {@link getBrowserSession}.
 */
export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  /** True when driving a Browserbase cloud browser (the session is recorded). */
  cloud: boolean;
  /** Browserbase replay URL, when known (cloud + SDK-minted session). */
  replayUrl?: string;
}

/**
 * getBrowserSession() — returns the browser and the exact context/page to drive.
 *
 * Two modes, selected purely by env (callers stay mode-agnostic):
 *
 *  1. Browserbase (cloud) — active when BROWSERBASE_API_KEY is set.
 *     Attach to a remote Chromium over the Chrome DevTools Protocol via a
 *     WebSocket (`chromium.connectOverCDP`). Browserbase mints the session and
 *     records it for replay. BROWSERBASE_CONNECT_URL overrides the endpoint
 *     wholesale (e.g. a session-scoped signed URL).
 *
 *     ⚠️ CRITICAL — why we reuse the DEFAULT context/page:
 *     Browserbase records the context/page the remote browser ALREADY has when
 *     you connect. If you call `browser.newContext()` / `context.newPage()` you
 *     drive a *fresh* context the recorder isn't watching — so the replay sits on
 *     the original about:blank page for the whole run → a blank white video
 *     (exactly the symptom we hit). We therefore reuse `browser.contexts()[0]` +
 *     `context.pages()[0]` so the page we drive IS the page being recorded.
 *
 *  2. Local (default) — no Browserbase key.
 *     Launch a local headless Chromium. A fresh launch has no context/page yet,
 *     so here we DO create them.
 */
export async function getBrowserSession(): Promise<BrowserSession> {
  const key = process.env.BROWSERBASE_API_KEY;

  if (key) {
    const { browser, replayUrl } = await connectBrowserbase(key);

    // Reuse the recorded default context+page (see ⚠️ above). The `?? newX()`
    // fallbacks are defensive: a Browserbase session always arrives with one
    // context holding one page, but if that ever changes we still get a usable
    // page instead of crashing.
    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = context.pages()[0] ?? (await context.newPage());

    return { browser, context, page, cloud: true, replayUrl };
  }

  // --- Local headless Chromium (default / offline / CI / Verify phase) ---
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  return { browser, context, page, cloud: false };
}

/**
 * Connect to a Browserbase cloud browser, returning the Playwright Browser and
 * (when we minted the session ourselves) its replay URL.
 */
async function connectBrowserbase(
  apiKey: string,
): Promise<{ browser: Browser; replayUrl?: string }> {
  // An explicit connect URL wins (signed / session-scoped). No session id to
  // derive a replay URL from in this path.
  const override = process.env.BROWSERBASE_CONNECT_URL;
  if (override) {
    console.log(
      "[explorer] connecting to Browserbase via BROWSERBASE_CONNECT_URL (cloud)",
    );
    return { browser: await chromium.connectOverCDP(override) };
  }

  // Mint a session via the SDK (most robust across projects). The session id
  // gives us a replay URL to print as proof the cloud browser ran.
  const projectId = process.env.BROWSERBASE_PROJECT_ID;
  if (!projectId) {
    throw new Error(
      "[explorer] BROWSERBASE_PROJECT_ID is required to mint a Browserbase " +
        "session. Set it in 21/.env (grab it from the Browserbase dashboard → " +
        "Settings → Project ID), or set BROWSERBASE_CONNECT_URL to skip minting.",
    );
  }

  const { Browserbase } = await import("@browserbasehq/sdk");
  const bb = new Browserbase({ apiKey });
  const session = await bb.sessions.create({ projectId });

  const replayUrl = "https://www.browserbase.com/sessions/" + session.id;
  console.log("[explorer] Browserbase session created (cloud): " + session.id);
  console.log("[explorer] Browserbase replay: " + replayUrl);

  return {
    browser: await chromium.connectOverCDP(session.connectUrl),
    replayUrl,
  };
}
