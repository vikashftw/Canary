/**
 * verify.ts — the Verify oracle's runner (Vikash, verify-lane #3).
 *
 * Runs the seeded checkout-total regression check against a RUNNING checkout app
 * and exits 0 (pass) / 1 (fail) — the contract the engine's `CommandVerifier`
 * maps onto `Resolution.verified`. Wire the engine's verifier at it with:
 *
 *   BLOODHOUND_VERIFY=1 \
 *   BLOODHOUND_VERIFY_CMD="npx tsx explorer/verify.ts" \
 *   APP_URL=<public url>   npx tsx src/cli.ts <finding.json>
 *
 * Browser = the detection explorer's getBrowser(): Browserbase cloud over
 * `connectOverCDP` when BROWSERBASE_API_KEY is set (the sponsor path, the SAME
 * cloud browser the detect oracle uses), else local Chromium. It DRIVES THE REAL
 * UI with clicks — Reset, then Add to cart twice — so the Browserbase session
 * replay shows the interaction, not just a page load.
 *
 * Oracle = the silent bug's own invariant: the order total equals the sum of the
 * line totals. Adding the Team Seat plan twice (qty 2) exposes it — the seeded
 * bug sums unitPrice once and shows $26 while the lines sum to $52. Asserts the
 * INVARIANT (catalog-agnostic), never a hard-coded number, so it survives a
 * catalog re-base; red on the bug, green once `_cart.ts` uses lineTotal. Mirrors
 * the cached artifact `tests/regression/checkout_total.spec.ts`.
 *
 * NB: point this at a BUILT app (`next build && next start`), not `next dev`
 * behind a tunnel — dev's HMR websocket can't upgrade over a tunnel, so client
 * hydration never completes and the button handlers wouldn't fire.
 */
import { getBrowser } from "./browser";

/** Parse a "$52" / "USD 52" cell into a number. */
const money = (s: string | null): number => Number((s ?? "").replace(/[^0-9.]/g, ""));

async function main(): Promise<void> {
  const base = (process.env.APP_URL ?? process.env.BASE_URL ?? "http://localhost:3100").replace(/\/+$/, "");
  const passedPath = process.argv[2]; // optional regression-test path (engine appends it); informational
  console.log(`[verify] target ${base}/checkout` + (passedPath ? `  (spec: ${passedPath})` : ""));

  const browser = await getBrowser();
  try {
    // IMPORTANT for Browserbase: drive the session's EXISTING context+page. A
    // connectOverCDP session records its original page; `newContext()`/`newPage()`
    // open a fresh tab the replay never films (looks blank) even though the
    // automation works. Reuse pages()[0] so the recording shows the interaction.
    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(`${base}/checkout`, { waitUntil: "domcontentloaded" });

    // Gate on hydration: the order summary flips from "loading cart…" to "cart
    // empty" once the client mounted and the initial cart fetch resolved — only
    // then are the button handlers live and clickable.
    await page.getByText(/cart empty/i).waitFor({ timeout: 30_000 });

    // Drive the REAL UI with clicks (visible in the Browserbase replay): clear the
    // cart, then add the Team Seat plan ($26) twice -> one line, qty 2 -> $52.
    await page.getByTestId("reset").click();
    await page.getByTestId("add-p1").click();
    await page.getByTestId("add-p1").click();
    // Each add re-renders off the server response; wait until the qty reflects 2.
    await page.getByTestId("line-qty").filter({ hasText: "2" }).waitFor({ timeout: 30_000 });

    // Read the totals from the rendered DOM and assert the invariant.
    const lineTotals = await page.getByTestId("line-total").allTextContents();
    const sumOfLines = lineTotals.reduce((acc, s) => acc + money(s), 0);
    const cartTotal = money(await page.getByTestId("cart-total").textContent());

    // Optional evidence: capture what the cloud browser actually rendered.
    const shot = process.env.BLOODHOUND_VERIFY_SHOT;
    if (shot) {
      await page.screenshot({ path: shot, fullPage: true });
      console.log(`[verify] screenshot -> ${shot}`);
    }

    // Invariant: the rolled-up total must equal the sum of the per-line totals,
    // and there must actually be lines (so a blank page isn't a false pass).
    const pass = sumOfLines > 0 && cartTotal === sumOfLines;
    console.log(
      `[verify] cart-total=$${cartTotal}  sum(line-totals)=$${sumOfLines}  ` +
        `${pass ? "PASS — invariant holds" : "FAIL — total != sum(line totals)"}`,
    );
    process.exitCode = pass ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[verify] error:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
