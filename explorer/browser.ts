import { chromium, type Browser } from "playwright";

/**
 * getBrowser() — returns a Playwright {@link Browser} the explorer drives.
 *
 * Two modes, selected purely by env (the rest of the explorer is mode-agnostic):
 *
 *  1. Browserbase (cloud)  — active when BROWSERBASE_API_KEY is set.
 *     We connect to a remote Chromium over the Chrome DevTools Protocol via a
 *     WebSocket. Browserbase exposes a CDP endpoint at
 *     wss://connect.browserbase.com, authenticated with the API key (and the
 *     project id) as query params. `chromium.connectOverCDP(url)` attaches to
 *     that already-running remote browser instead of launching a local one —
 *     so the same page-driving code below runs unchanged in the cloud. This is
 *     the path that satisfies the Browserbase sponsor prize. The connect URL can
 *     be overridden wholesale with BROWSERBASE_CONNECT_URL (e.g. when the SDK
 *     mints a session-scoped signed URL).
 *
 *  2. Local (default)      — no Browserbase key present.
 *     Launch a local headless Chromium. Used for dev + CI / the Verify phase.
 */
export async function getBrowser(): Promise<Browser> {
  const key = process.env.BROWSERBASE_API_KEY;

  if (key) {
    // --- Browserbase over CDP ---
    // Some Browserbase setups require minting a session via the SDK first; the
    // session exposes a signed, session-scoped connect URL. Minting also yields
    // a session id, so we can print the replay URL as proof the cloud browser
    // ran. If BROWSERBASE_CONNECT_URL is provided we honor it wholesale.
    const project = process.env.BROWSERBASE_PROJECT_ID || "";

    if (process.env.BROWSERBASE_CONNECT_URL) {
      console.log("[explorer] connecting to Browserbase via BROWSERBASE_CONNECT_URL (cloud)");
      return chromium.connectOverCDP(process.env.BROWSERBASE_CONNECT_URL);
    }

    // Mint a session via the SDK (most robust across Browserbase projects).
    const { Browserbase } = await import("@browserbasehq/sdk");
    const bb = new Browserbase({ apiKey: key });
    const session = await bb.sessions.create({ projectId: project });
    console.log("[explorer] Browserbase session created (cloud): " + session.id);
    console.log(
      "[explorer] Browserbase replay: https://www.browserbase.com/sessions/" +
        session.id,
    );
    return chromium.connectOverCDP(session.connectUrl);
  }

  // --- Local headless Chromium (default / offline) ---
  return chromium.launch({ headless: true });
}
