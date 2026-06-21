/**
 * Browser creation seam.
 *
 * ONE function owns how we get a Chromium browser so the local <-> Browserbase
 * swap is a single, env-driven branch (this is the Browserbase prize seam):
 *
 *   - If BROWSERBASE_API_KEY is set, connect to a remote Browserbase browser
 *     over CDP (Playwright's built-in `chromium.connectOverCDP`).
 *   - Otherwise, launch a local headless Chromium (the path that must work now,
 *     since no Browserbase key exists yet, and the path the smoke test uses).
 *
 * Nothing else in the explorer knows or cares which path was taken — everything
 * downstream works against a standard Playwright `Browser`.
 *
 * Deliberately NO new dependency: we use Playwright's built-in CDP connect
 * instead of `@browserbasehq/sdk`, so the seam stays zero-install.
 */
import { chromium, type Browser } from 'playwright';

/**
 * Build the Browserbase CDP connect URL from the environment.
 *
 * Precedence:
 *   1. BROWSERBASE_CONNECT_URL — use it verbatim (lets you paste a pre-minted
 *      session endpoint, or point at any raw CDP/WS endpoint).
 *   2. Otherwise synthesize the canonical Browserbase endpoint from the API key
 *      (+ optional project id), exactly as Browserbase documents for CDP.
 */
function browserbaseConnectUrl(apiKey: string): string {
  const explicit = process.env.BROWSERBASE_CONNECT_URL?.trim();
  if (explicit) return explicit;

  const projectId = process.env.BROWSERBASE_PROJECT_ID?.trim() ?? '';
  return `wss://connect.browserbase.com?apiKey=${apiKey}&projectId=${projectId}`;
}

/**
 * Return a ready-to-use Playwright Browser.
 *
 * BROWSERBASE SWAP POINT — to run on Browserbase instead of local Chromium,
 * set BROWSERBASE_API_KEY (and ideally BROWSERBASE_PROJECT_ID) in the
 * environment; nothing else changes. `npm run explore` then drives a cloud
 * browser and still emits the same `Finding`.
 *
 * ⚠️ The remote path below is UNTESTED in this environment because no real
 * Browserbase key exists here. It is complete and uses only Playwright's
 * built-in CDP connect (no SDK). Once a key is available:
 *     BROWSERBASE_API_KEY=... [BROWSERBASE_PROJECT_ID=...] npm run explore
 * and confirm a Finding is still written to `findings/` with a 32-hex traceId.
 */
export async function getBrowser(): Promise<Browser> {
  const browserbaseKey = process.env.BROWSERBASE_API_KEY?.trim();

  if (browserbaseKey) {
    // --- Remote: Browserbase over CDP ---------------------------------------
    const connectUrl = browserbaseConnectUrl(browserbaseKey);
    // eslint-disable-next-line no-console
    console.log('[browser] connecting to Browserbase over CDP (remote browser).');
    const browser = await chromium.connectOverCDP(connectUrl);
    // connectOverCDP yields a Browser whose default context already has the
    // remote session's page(s). run.ts calls `browser.newContext()` /
    // `newPage()`, which Playwright supports over CDP, so the rest of the
    // explorer is unchanged.
    return browser;
  }

  // --- Local: headless Chromium (the default path; runs today, smoke-tested) -
  return await chromium.launch({ headless: true });
}
