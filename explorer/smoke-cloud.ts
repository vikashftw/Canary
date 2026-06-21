/**
 * Browserbase smoke test — PROVES the recorded-context fix in isolation.
 *
 * It drives the cloud browser to a PUBLIC site (no tunnel needed) so we can
 * confirm the replay is non-blank independent of whether our local app is
 * reachable. If this replay shows real page content, the context-reuse fix in
 * browser.ts is correct; any remaining blankness is purely an app-reachability
 * (tunnel/deploy) problem, not a Browserbase bug.
 *
 * Run: BROWSERBASE_API_KEY/PROJECT_ID in .env, then `npx tsx smoke-cloud.ts`.
 */
import "./env.js";
import { getBrowserSession } from "./browser.js";

const TARGET = process.env.SMOKE_URL || "https://example.com";

async function main(): Promise<void> {
  const session = await getBrowserSession();
  console.log("[smoke] cloud =", session.cloud, "| target =", TARGET);
  const { browser, page } = session;
  try {
    await page.goto(TARGET, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const title = await page.title();
    console.log("[smoke] loaded page title:", JSON.stringify(title));
    // Move the mouse + scroll so the recording has incremental events too.
    await page.mouse.move(200, 200);
    await page.mouse.move(400, 300);
    await page.evaluate(() => window.scrollTo(0, 50));
    if (session.cloud) await page.waitForTimeout(1500);
  } finally {
    try {
      await browser.close();
    } catch {
      /* best-effort */
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[smoke] fatal:", err);
    process.exit(1);
  });
