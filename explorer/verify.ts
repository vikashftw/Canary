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
 * (The engine appends the regression test path as a trailing arg; this runner
 * ignores it — it drives the live app directly, which is what actually proves the
 * fix. The path is logged for traceability.)
 *
 * Browser selection is IDENTICAL to the detection explorer (`getBrowser`):
 * Browserbase cloud when BROWSERBASE_API_KEY is set — the same `connectOverCDP`
 * the detect oracle uses (the sponsor path) — else local Chromium. So BOTH
 * oracles, detect and verify, run on Browserbase.
 *
 * Oracle = the silent bug's own invariant: the order total equals the sum of the
 * line totals. Adding the Team Seat plan twice (qty 2) exposes it — the seeded
 * bug sums unitPrice once and shows $26 while the lines sum to $52. We assert the
 * INVARIANT (catalog-agnostic), never a hard-coded number, so it survives a
 * catalog re-base; it fails on the bug and passes once `_cart.ts` uses lineTotal.
 * Mirrors the cached artifact `tests/regression/checkout_total.spec.ts`.
 */
import { getBrowser } from "./browser";

/** Parse a "$52" / "USD 52" cell into a number. */
const money = (s: string | null): number => Number((s ?? "").replace(/[^0-9.]/g, ""));

async function main(): Promise<void> {
  const base = (process.env.APP_URL ?? process.env.BASE_URL ?? "http://localhost:3100").replace(/\/+$/, "");
  const passedPath = process.argv[2]; // optional regression-test path (engine appends it)
  console.log(`[verify] target ${base}/checkout` + (passedPath ? `  (spec: ${passedPath})` : ""));

  const browser = await getBrowser();
  try {
    // connectOverCDP exposes the remote browser's existing context; reuse it.
    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = await context.newPage();
    await page.goto(`${base}/checkout`, { waitUntil: "domcontentloaded" });

    // Drive the cart through the app's OWN API from the page context (same session
    // cookie), then render and assert on the real DOM. This exercises the server
    // compute under test (the bug) AND the rendered total, and is robust over a
    // cloud->tunnel hop where Next dev's HMR socket can't upgrade and button-handler
    // hydration lags (a behaviour specific to dev-over-tunnel; a built app clicks
    // fine). reset -> add the Team Seat plan ($26) twice -> one line, qty 2 -> $52.
    // Passed as a STRING (not a function) so tsx/esbuild's `__name` helper isn't
    // injected into code that runs in the browser, where it's undefined.
    const primeScript = `(async () => {
      const post = (url, body) => fetch(url, body === undefined
        ? { method: "POST" }
        : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      await post("/api/checkout/reset");
      await post("/api/checkout/add", { productId: "p1", qty: 1 });
      await post("/api/checkout/add", { productId: "p1", qty: 1 });
      return await (await fetch("/api/checkout/cart", { cache: "no-store" })).json();
    })()`;
    const primed = (await page.evaluate(primeScript)) as { items: Array<{ qty: number }> };
    if (!primed.items.some((i) => i.qty >= 2)) {
      throw new Error("could not prime the cart to qty>=2 (app unreachable?)");
    }

    // Render the primed cart and read the totals from the REAL DOM.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("line-total").first().waitFor({ timeout: 20_000 });
    const lineTotals = await page.getByTestId("line-total").allTextContents();
    const sumOfLines = lineTotals.reduce((acc, s) => acc + money(s), 0);
    const cartTotal = money(await page.getByTestId("cart-total").textContent());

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
