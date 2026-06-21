/**
 * Bloodhound browser explorer.
 *
 * INVARIANT (declared up front, asserted authoritatively below):
 *
 *     cart total === sum(line item lineTotals)
 *
 * The explorer drives the real checkout UI to mutate cart state, then reads the
 * cart authoritatively from the server API (not the DOM) so the oracle is exact.
 *
 * Rather than hard-coding "the buggy product at the buggy quantity", it walks a
 * small DETERMINISTIC matrix of products x quantities and asserts the invariant
 * for EACH combination, DISCOVERING the first violation parametrically. The walk
 * is ordered (catalog order, ascending qty), so the demo always lands on the
 * same first violation (Team Seat @ qty 2): the line reads $52 while the rolled-up
 * total reads $26 — a silent server-computed bug nothing throws on.
 *
 * On the first violation it screenshots, builds a Finding (frozen shared
 * contract), POSTs it to the findings seam, mirrors it to disk, and prints
 * TRIGGER_TRIAGE <id> — the marker the orchestrator watches to kick off triage.
 *
 * `runOnce()` is exported so the continuous loop (loop.ts) can re-run a single
 * pass on an interval; executing this file directly still runs exactly one pass.
 */
import "./env.js"; // MUST be first: loads .env into process.env before any read.
import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { getBrowserSession } from "./browser.js";
import { createReasoningLog } from "./sentry-breadcrumbs.js";

// TYPE-ONLY import — we never edit or redefine the frozen contract, we just
// construct a plain object that conforms to it.
import type { Finding } from "../src/contracts/finding";
// The frozen dedup signature: we stamp it onto the concluding breadcrumb so the
// Sentry event carrying this Finding shares the triage engine's fingerprint.
import { signature } from "../src/contracts/signature";

const APP_URL = process.env.APP_URL || "http://localhost:3000";

/**
 * Hosts the Browserbase CLOUD browser cannot reach: there, "localhost" is the
 * Browserbase container, not your laptop. Driving such a URL from the cloud
 * loads nothing → blank replay. Used to warn before we waste a session.
 */
function isLocalHost(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "0.0.0.0" ||
      h === "::1" ||
      h.endsWith(".local")
    );
  } catch {
    return false;
  }
}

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

/**
 * The deterministic state-walk matrix. Products come from the catalog (read off
 * the server cart at runtime when possible, else this known fallback); each is
 * probed at ascending quantities. The first (product, qty) whose server cart
 * violates total === sum(lineTotals) is the discovered bug. The known catalog is
 * $26 / $29 / $5 (see web/src/app/api/checkout/_cart.ts).
 */
const FALLBACK_PRODUCT_IDS = ["p1", "p2", "p3"] as const;
const QUANTITIES = [1, 2, 3] as const;

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** One probe of the server cart for a single (productId, qty) combination. */
interface Probe {
  productId: string;
  qty: number;
  cart: Cart;
  traceId?: string;
  expectedTotal: number; // sum of lineTotals (the oracle)
  observedTotal: number; // cart.total (what the server reported)
  violated: boolean;
}

/**
 * Reset the cart, set a single product to exactly `qty`, then read the SERVER
 * cart (the oracle — never the DOM) and compute the invariant for that combo.
 * Uses the page's request context so we share the bh_sid session the UI uses.
 */
async function probeCombo(
  page: import("playwright").Page,
  productId: string,
  qty: number,
): Promise<Probe> {
  // Drive the cart through the app's OWN API from the CLOUD browser (page.evaluate),
  // NOT page.request: page.request runs from THIS node process, which can't resolve a
  // Browserbase tunnel host (ENOTFOUND), whereas the cloud browser can — and it shares
  // the bh_sid session the UI uses. Relative URLs hit the same origin the page is on.
  const probe = (await page.evaluate(
    `(async () => {
      await fetch('/api/checkout/reset', { method: 'POST' });
      await fetch('/api/checkout/add', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ productId: ${JSON.stringify(productId)}, qty: ${qty} }),
      });
      const r = await fetch('/api/checkout/cart', { cache: 'no-store' });
      const cart = await r.json();
      return { cart, traceId: r.headers.get('x-trace-id') || cart.traceId || null };
    })()`,
  )) as { cart: Cart; traceId: string | null };

  const cart = probe.cart;
  const traceId = probe.traceId ?? undefined;
  const expectedTotal = cart.items.reduce((sum, it) => sum + it.lineTotal, 0);
  const observedTotal = cart.total;

  return {
    productId,
    qty,
    cart,
    ...(traceId ? { traceId } : {}),
    expectedTotal,
    observedTotal,
    violated: expectedTotal !== observedTotal,
  };
}

/**
 * Run a SINGLE exploration pass: drive the UI, walk the matrix, and on the first
 * discovered invariant violation emit a Finding (POST + disk) and print the
 * TRIGGER_TRIAGE marker. Safe to re-run (each call resets cart state up front and
 * tears its own browser down in `finally`). Returns the emitted Finding id, or
 * null when the invariant held across the whole matrix.
 */
export async function runOnce(): Promise<string | null> {
  console.log(
    "[explorer] invariant: cart total === sum(line item lineTotals)",
  );
  console.log("[explorer] target: " + APP_URL + "/checkout");

  // Reasoning breadcrumbs: the oracle's expect->act->observe trail, recorded
  // INSIDE the Sentry event (buffers + echoes when SENTRY_DSN is unset).
  // Purely additive — never alters the explorer's control flow or the Finding.
  const reasoning = await createReasoningLog(process.env);
  reasoning.expect("cart total === sum(line item lineTotals)");

  const session = await getBrowserSession();
  const { browser, context, page } = session;

  // Optional extra HTTP headers (JSON), applied to every request in the context.
  // Free tunnels gate real browsers behind an interstitial that has none of our
  // testids — this skips them: pinggy → {"X-Pinggy-No-Screen":"true"},
  // ngrok → {"ngrok-skip-browser-warning":"true"}. No-op when unset.
  const extraHeadersRaw = process.env.EXPLORER_EXTRA_HEADERS;
  if (extraHeadersRaw) {
    try {
      const headers = JSON.parse(extraHeadersRaw) as Record<string, string>;
      await context.setExtraHTTPHeaders(headers);
      console.log(
        "[explorer] applied EXPLORER_EXTRA_HEADERS: " +
          Object.keys(headers).join(", "),
      );
    } catch (err) {
      console.warn(
        "[explorer] ignoring invalid EXPLORER_EXTRA_HEADERS (must be JSON): " +
          String(err),
      );
    }
  }

  // Catch the #1 cause of a blank Browserbase replay before we burn the session:
  // a cloud browser pointed at a localhost APP_URL can't reach your machine.
  if (session.cloud && isLocalHost(APP_URL)) {
    console.warn(
      "[explorer] ⚠️  APP_URL is " +
        APP_URL +
        " but this is a CLOUD browser — it cannot reach your machine's " +
        "localhost. Expose the app with a tunnel (e.g. `cloudflared tunnel " +
        "--url http://localhost:" +
        (process.env.PORT || "3100") +
        "`) and set APP_URL to the public https URL, or the replay will be blank.",
    );
  }

  try {
    // --- Load the checkout UI (so the Browserbase replay shows the app), then
    // walk the matrix authoritatively against the SERVER cart. ---
    // domcontentloaded (not networkidle): under `next dev` the HMR websocket
    // keeps the network perpetually "busy", so networkidle never settles and the
    // nav hangs until timeout. We assert readiness explicitly via the reset
    // control instead — and on failure (typically an unreachable cloud URL) we
    // throw with actionable guidance rather than dying on an opaque timeout.
    try {
      await page.goto(APP_URL + "/checkout", {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      await page.waitForSelector("[data-testid=reset]", { timeout: 20_000 });
    } catch (err) {
      if (session.cloud) {
        throw new Error(
          "[explorer] cloud browser could not load " +
            APP_URL +
            "/checkout — it almost certainly can't reach that host. Point " +
            "APP_URL at a PUBLIC tunnel URL, not localhost." +
            (session.replayUrl ? " Replay: " + session.replayUrl + "." : "") +
            " Cause: " +
            String(err),
        );
      }
      throw err;
    }

    // Discover the real catalog from the server: add one of each fallback id,
    // read the cart, and keep the ids the server actually accepted (in cart
    // order). If anything goes sideways we fall back to the known ids. This keeps
    // the walk honest against a re-based catalog without hard-coding prices.
    let productIds: string[] = [...FALLBACK_PRODUCT_IDS];
    try {
      // Cloud-side (page.evaluate) for the same tunnel-DNS reason as probeCombo.
      const catalogCart = (await page.evaluate(
        `(async () => {
          await fetch('/api/checkout/reset', { method: 'POST' });
          for (const id of ${JSON.stringify([...FALLBACK_PRODUCT_IDS])}) {
            await fetch('/api/checkout/add', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ productId: id, qty: 1 }),
            });
          }
          const r = await fetch('/api/checkout/cart', { cache: 'no-store' });
          return await r.json();
        })()`,
      )) as Cart;
      const ids = catalogCart.items.map((i) => i.productId);
      if (ids.length > 0) productIds = ids;
      console.log(
        "[explorer] catalog (from server cart): " +
          catalogCart.items
            .map((i) => i.productId + "=$" + i.unitPrice)
            .join(", "),
      );
    } catch (err) {
      console.warn(
        "[explorer] could not read catalog from server, using fallback ids [" +
          FALLBACK_PRODUCT_IDS.join(", ") +
          "]: " +
          String(err),
      );
    }

    console.log(
      "[explorer] walking matrix: products [" +
        productIds.join(", ") +
        "] x quantities [" +
        QUANTITIES.join(", ") +
        "] (deterministic; first violation wins)",
    );

    // --- Deterministic state-walk: discover the FIRST violation. ---
    let hit: Probe | null = null;
    outer: for (const productId of productIds) {
      for (const qty of QUANTITIES) {
        const probe = await probeCombo(page, productId, qty);
        const line = probe.cart.items.find((i) => i.productId === productId);
        const name = line?.name ?? productId;
        reasoning.action(
          "set " + name + " (" + productId + ") to qty " + qty,
        );
        console.log(
          "[explorer] probe " +
            productId +
            " x" +
            qty +
            ": expected (sum lineTotals) = $" +
            probe.expectedTotal +
            ", observed (cart.total) = $" +
            probe.observedTotal +
            (probe.violated ? "  <-- VIOLATION" : "  ok"),
        );
        if (probe.violated) {
          reasoning.observed(
            "cart.total = $" +
              probe.observedTotal +
              " (sum of lineTotals = $" +
              probe.expectedTotal +
              ") for " +
              name +
              " x" +
              qty,
            {
              productId,
              qty,
              expectedTotal: probe.expectedTotal,
              observedTotal: probe.observedTotal,
              traceId: probe.traceId ?? null,
            },
          );
          hit = probe;
          break outer;
        }
        reasoning.ok(
          "invariant holds for " + name + " x" + qty + " ($" + probe.observedTotal + ")",
        );
      }
    }

    // --- No violation anywhere in the matrix: clean pass, no Finding. ---
    if (!hit) {
      console.log(
        "[explorer] INVARIANT HOLDS across the whole matrix. No Finding emitted.",
      );
      reasoning.ok("invariant holds across the full product x quantity matrix");
      reasoning.conclude(
        "Bloodhound: checkout invariant holds (no silent bug)",
        false,
      );
      await reasoning.flush();
      return null;
    }

    // --- Violation discovered: drive the UI for this combo so the replay shows
    // the real interaction, then build evidence + a Finding and file it. ---
    reasoning.mismatch(
      "cart.total ($" +
        hit.observedTotal +
        ") != sum(lineTotals) ($" +
        hit.expectedTotal +
        ") — silent bug at " +
        hit.productId +
        " x" +
        hit.qty,
      { expectedTotal: hit.expectedTotal, observedTotal: hit.observedTotal },
    );

    const addTestId = "[data-testid=add-" + hit.productId + "]";
    try {
      await page.click("[data-testid=reset]");
      for (let i = 0; i < hit.qty; i++) {
        await page.click(addTestId);
      }
      // Best-effort: let the cart line re-render to qty before we screenshot.
      await page
        .waitForFunction(
          (q: number) => {
            const el = document.querySelector('[data-testid="line-qty"]');
            return !!el && (el.textContent || "").includes(String(q));
          },
          hit.qty,
          { timeout: 5_000 },
        )
        .catch(() => {
          /* the screenshot is supplementary evidence; the oracle is the API */
        });
    } catch {
      // The add-<id> testid may not exist for every product; the server-side
      // probe already proved the violation, so a UI-drive miss is non-fatal.
    }

    const id = "find_" + crypto.randomUUID();
    const screenshotRel = "explorer/artifacts/" + id + ".png";
    const screenshotAbs = path.join(HERE, "artifacts", id + ".png");
    try {
      await page.screenshot({ path: screenshotAbs, fullPage: true });
    } catch {
      /* screenshot is supplementary — never block the Finding on it */
    }

    // Human-readable expected/observed grounded in the actual cart contents.
    const line =
      hit.cart.items.find((i) => i.productId === hit.productId) ??
      hit.cart.items[0];
    const expectedStr = line
      ? "Cart total should equal sum of line items: " +
        line.qty +
        "x " +
        line.name +
        " @ $" +
        line.unitPrice +
        " = $" +
        hit.expectedTotal
      : "Cart total should equal sum of line items: $" + hit.expectedTotal;
    const observedStr = "Cart total shows $" + hit.observedTotal;

    const finding: Finding = {
      id,
      timestamp: new Date().toISOString(),
      source: "browser-agent",
      traceId: hit.traceId,
      area: "checkout",
      expected: expectedStr,
      observed: observedStr,
      reproSteps: [
        // APP_URL-free on purpose: the dedup signature() hashes reproSteps, so
        // embedding the live URL here made the SAME bug hash differently per host
        // (localhost vs :3100 vs a Browserbase tunnel) and miss the canonical cache.
        // Keep this host-independent — it's pinned by @engine/cache EXPLORER_LIVE_SIGNATURE.
        "Open the checkout page",
        "Click reset to clear the cart",
        "Add " + (line?.name ?? hit.productId) + " (" + hit.productId + ") x" + hit.qty,
        "Read GET /api/checkout/cart",
        "Compare cart.total against the sum of each line's lineTotal",
      ],
      screenshotPath: screenshotRel,
      severityHint: "high",
    };

    // The frozen dedup fingerprint for this Finding — shared with triage, and
    // (below) stamped onto the concluding Sentry breadcrumb event.
    const sig = signature(finding);
    console.log("[explorer] finding signature: " + sig);

    // POST to the findings seam (best-effort: still mirror to disk + print marker).
    try {
      const status = (await page.evaluate(
        `(async () => {
          const r = await fetch('/api/checkout/findings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: ${JSON.stringify(JSON.stringify(finding))},
          });
          return r.status;
        })()`,
      )) as number;
      console.log("[explorer] POST /api/checkout/findings -> " + status);
    } catch (err) {
      console.error(
        "[explorer] POST /api/checkout/findings failed: " + String(err),
      );
    }

    // Mirror to disk so the Finding survives even if the POST seam is down.
    const findingPath = path.join(HERE, "findings", id + ".json");
    await mkdir(path.dirname(findingPath), { recursive: true });
    await writeFile(findingPath, JSON.stringify(finding, null, 2) + "\n");
    console.log("[explorer] wrote " + findingPath);

    // Seal the reasoning trail into the Sentry event that carries this Finding,
    // stamped with the finding's dedup signature (agreed 3rd arg).
    reasoning.conclude(
      "Bloodhound silent bug [" + id + "]: " + observedStr + " — " + expectedStr,
      true,
      sig,
    );
    await reasoning.flush();

    // The marker the orchestrator greps for to trigger triage.
    console.log("TRIGGER_TRIAGE " + id);
    return id;
  } finally {
    // Cloud only: give the recorder a beat to capture the final cart state so the
    // replay doesn't cut off mid-action. Harmless if the page is already gone.
    if (session.cloud) {
      try {
        await page.waitForTimeout(1500);
      } catch {
        /* page already closed */
      }
    }
    // browser.close() tears down all contexts/pages in both modes; for
    // Browserbase it disconnects, which ends the session and finalizes the replay.
    try {
      await browser.close();
    } catch {
      /* best-effort */
    }
  }
}

/**
 * Direct-execution entrypoint: `npm run explore` (tsx run.ts) runs exactly ONE
 * pass and exits with its status. Importing this module (e.g. from loop.ts) does
 * NOT trigger this — only running the file directly does.
 */
const INVOKED_DIRECTLY =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (INVOKED_DIRECTLY) {
  runOnce()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[explorer] fatal:", err);
      process.exit(1);
    });
}
