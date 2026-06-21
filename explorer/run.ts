/**
 * Bloodhound browser explorer.
 *
 * INVARIANT (declared up front, asserted authoritatively below):
 *
 *     cart total === sum(line item lineTotals)
 *
 * The explorer drives the real checkout UI to mutate cart state, then reads the
 * cart authoritatively from the server API (not the DOM) so the oracle is exact.
 * On violation it screenshots, builds a Finding (frozen shared contract), POSTs
 * it to the findings seam, mirrors it to disk, and prints TRIGGER_TRIAGE <id> —
 * the marker the orchestrator watches to kick off triage.
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { getBrowser } from "./browser.js";
import { createReasoningLog } from "./sentry-breadcrumbs.js";

// TYPE-ONLY import — we never edit or redefine the frozen contract, we just
// construct a plain object that conforms to it.
import type { Finding } from "../src/contracts/finding";

const APP_URL = process.env.APP_URL || "http://localhost:3000";

/** Server cart JSON shape (STABLE — produced by /api/checkout/*). */
interface CartLine {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
}
interface Cart {
  items: CartLine[];
  total: number;
  currency: string;
  traceId?: string;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  console.log(
    "[explorer] invariant: cart total === sum(line item lineTotals)",
  );
  console.log("[explorer] target: " + APP_URL + "/checkout");

  // Reasoning breadcrumbs: the oracle's expect->act->observe trail, recorded
  // INSIDE the Sentry event (buffers + echoes when SENTRY_DSN is unset).
  // Purely additive — never alters the explorer's control flow or the Finding.
  const reasoning = await createReasoningLog(process.env);
  reasoning.expect("cart total === sum(line item lineTotals)");

  const browser = await getBrowser();
  // Reuse the session's EXISTING context+page. For a Browserbase connectOverCDP
  // session the replay records the ORIGINAL page; newContext()/newPage() open a
  // fresh tab the replay never films (a blank recording) even though the run
  // works. pages()[0] keeps the detection visible in the Browserbase replay; the
  // `??` fallbacks cover local Chromium (launch() starts with no context/page).
  const context = browser.contexts()[0] ?? (await browser.newContext());
  const page = context.pages()[0] ?? (await context.newPage());

  try {
    // --- Drive the UI deterministically: reset -> add p1 -> add p1 -> read ---
    await page.goto(APP_URL + "/checkout", { waitUntil: "networkidle" });

    await page.click("[data-testid=reset]");
    reasoning.action("reset cart to empty");
    // Cart should be empty after reset before we add.
    await page.waitForSelector("[data-testid=cart-total]");

    await page.click("[data-testid=add-p1]");
    await page.click("[data-testid=add-p1]");
    reasoning.action("add Team Seat x2 (qty -> 2)");

    // Wait for the cart to re-render: p1 line present with qty 2.
    await page.waitForFunction(() => {
      const line = document.querySelector('[data-testid="line-item"]');
      if (!line) return false;
      const qty = line.querySelector('[data-testid="line-qty"]');
      return !!qty && (qty.textContent || "").includes("2");
    });

    // --- Authoritative read: the SERVER cart is the oracle, not the DOM. ---
    // Use the page's request context so we share the bh_sid cookie/session that
    // the UI established (same in-memory cart singleton).
    const res = await page.request.get(APP_URL + "/api/checkout/cart");
    const traceId = res.headers()["x-trace-id"]; // server-provided Sentry trace
    const cart = (await res.json()) as Cart;

    const expectedTotal = cart.items.reduce(
      (sum, item) => sum + item.lineTotal,
      0,
    );
    const observedTotal = cart.total;

    console.log(
      "[explorer] expected (sum of lineTotals) = " +
        expectedTotal +
        ", observed (cart.total) = " +
        observedTotal +
        ", traceId = " +
        (traceId ?? "<none>"),
    );

    reasoning.observed(
      "cart.total = $" +
        observedTotal +
        " (sum of lineTotals = $" +
        expectedTotal +
        ")",
      { expectedTotal, observedTotal, traceId: traceId ?? null },
    );

    if (expectedTotal === observedTotal) {
      console.log(
        "[explorer] INVARIANT HOLDS: cart total === sum(lineTotals). No Finding emitted.",
      );
      reasoning.ok("invariant holds: cart total === sum(lineTotals)");
      reasoning.conclude(
        "Bloodhound: checkout invariant holds (no silent bug)",
        false,
      );
      await reasoning.flush();
      return;
    }

    // --- Violation: build evidence + a Finding, file it. ---
    reasoning.mismatch(
      "cart.total ($" +
        observedTotal +
        ") != sum(lineTotals) ($" +
        expectedTotal +
        ") — silent bug",
      { expectedTotal, observedTotal },
    );
    const id = "find_" + crypto.randomUUID();
    const screenshotRel = "explorer/artifacts/" + id + ".png";
    const screenshotAbs = path.join(HERE, "artifacts", id + ".png");
    await page.screenshot({ path: screenshotAbs, fullPage: true });

    // Human-readable expected/observed grounded in the actual cart contents.
    const p1 = cart.items.find((i) => i.productId === "p1") ?? cart.items[0];
    const expectedStr = p1
      ? "Cart total should equal sum of line items: " +
        p1.qty +
        "x " +
        p1.name +
        " @ $" +
        p1.unitPrice +
        " = $" +
        expectedTotal
      : "Cart total should equal sum of line items: $" + expectedTotal;
    const observedStr = "Cart total shows $" + observedTotal;

    const finding: Finding = {
      id,
      timestamp: new Date().toISOString(),
      source: "browser-agent",
      traceId,
      area: "checkout",
      expected: expectedStr,
      observed: observedStr,
      reproSteps: [
        "Open " + APP_URL + "/checkout",
        "Click reset to clear the cart",
        "Click add-p1 (add Team Seat)",
        "Click add-p1 again (qty becomes 2)",
        "Read GET /api/checkout/cart",
        "Compare cart.total against the sum of each line's lineTotal",
      ],
      screenshotPath: screenshotRel,
      severityHint: "high",
    };

    // POST to the findings seam (best-effort: still mirror to disk + print marker).
    try {
      const post = await page.request.post(APP_URL + "/api/checkout/findings", {
        headers: { "content-type": "application/json" },
        data: finding,
      });
      console.log(
        "[explorer] POST /api/checkout/findings -> " + post.status(),
      );
    } catch (err) {
      console.error(
        "[explorer] POST /api/checkout/findings failed: " + String(err),
      );
    }

    // Mirror to disk so the Finding survives even if the POST seam is down.
    const findingPath = path.join(HERE, "findings", id + ".json");
    await writeFile(findingPath, JSON.stringify(finding, null, 2) + "\n");
    console.log("[explorer] wrote " + findingPath);

    // Seal the reasoning trail into the Sentry event that carries this Finding.
    reasoning.conclude(
      "Bloodhound silent bug [" + id + "]: " + observedStr + " — " + expectedStr,
      true,
    );
    await reasoning.flush();

    // The marker the orchestrator greps for to trigger triage.
    console.log("TRIGGER_TRIAGE " + id);
  } finally {
    await context.close();
    await browser.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[explorer] fatal:", err);
    process.exit(1);
  });
