/**
 * Bloodhound browser explorer (deliverables C + D).
 *
 * Acts like a chaos-user against the already-built checkout app, but with an
 * EXPLICIT INVARIANT as its oracle (not "it understands the app"). It drives
 * the seeded repro deterministically, reads the wrong total + the load-bearing
 * Sentry trace id from the SAME backend interaction, checks the invariant, and
 * on violation emits a `Finding` (which is what triggers downstream triage).
 *
 * Run:  npm run explore        (APP_URL defaults to http://localhost:3100)
 *
 * The invariant is the whole point of the "oracle" thesis, so it is declared
 * and logged up front, kept in a variable, and threaded into the Finding's
 * `expected` string + the violation check.
 */
import { relative } from 'node:path';
import { statSync } from 'node:fs';
import type { Browser, Page, APIResponse } from 'playwright';

import { getBrowser } from './browser.js';
import {
  type Finding,
  ARTIFACTS_DIR,
  REPO_ROOT,
  newFindingId,
  writeFinding,
} from './finding.js';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const APP_URL = (process.env.APP_URL?.trim() || 'http://localhost:3100').replace(/\/$/, '');

// ---------------------------------------------------------------------------
// 1. Declare the invariant explicitly, BEFORE acting. This is the oracle.
// ---------------------------------------------------------------------------
const INVARIANT = 'cart total === sum(line item lineTotals)';

// Shape of the cart API JSON we depend on.
interface CartLine {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
}
interface CartResponse {
  items: CartLine[];
  total: number;
  currency: string;
}

const TRACE_ID_RE = /^[0-9a-f]{32}$/;

function log(...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.log(...args);
}

/** Locator-based settle: wait for the cart line for `productId` to show `qty`. */
async function waitForLineQty(page: Page, productId: string, qty: number): Promise<void> {
  const line = page.locator(`[data-testid="line-item"][data-product-id="${productId}"]`);
  await line.waitFor({ state: 'visible', timeout: 10_000 });
  await line
    .locator('[data-testid="line-qty"]')
    .filter({ hasText: new RegExp(`^\\s*${qty}\\s*$`) })
    .waitFor({ state: 'visible', timeout: 10_000 });
}

async function main(): Promise<number> {
  log(`INVARIANT: ${INVARIANT}`);
  log(`[explorer] target APP_URL = ${APP_URL}`);

  let browser: Browser | undefined;
  try {
    browser = await getBrowser();
    const context = await browser.newContext();
    const page = await context.newPage();

    // Backup source for the trace id: sniff the header off any cart response.
    // (The authoritative read is the explicit page.request.get below, but this
    // listener guarantees we still have a real trace id even if that read's
    // header plumbing ever changes.)
    let sniffedTraceId = '';
    page.on('response', (res) => {
      if (/\/api\/cart\b/.test(res.url())) {
        const t = res.headers()['x-trace-id'];
        if (t && TRACE_ID_RE.test(t)) sniffedTraceId = t;
      }
    });

    // -----------------------------------------------------------------------
    // 2. Act like a chaos-user on the seeded path (deterministic demo spine):
    //    open -> reset -> add Widget (p1) twice -> wait for re-render.
    // -----------------------------------------------------------------------
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });

    log('[explorer] reset cart');
    await page.locator('[data-testid="reset"]').click();

    log('[explorer] add Widget (p1) x2');
    await page.locator('[data-testid="add-p1"]').click();
    await waitForLineQty(page, 'p1', 1);
    await page.locator('[data-testid="add-p1"]').click();
    await waitForLineQty(page, 'p1', 2);

    // Confirm the DOM total rendered too (belt-and-suspenders on re-render).
    const domTotalText = (
      await page.locator('[data-testid="cart-total"]').textContent()
    )?.trim();
    log(`[explorer] DOM cart-total reads: ${domTotalText}`);

    // -----------------------------------------------------------------------
    // 3. Observe + get the trace id AUTHORITATIVELY from one backend call:
    //    issue GET /api/cart in the same browser context, then read BOTH the
    //    JSON body (items[] + total) and the X-Trace-Id header off THAT
    //    response — so the wrong total and the trace id are the same interaction.
    // -----------------------------------------------------------------------
    const apiRes: APIResponse = await page.request.get(`${APP_URL}/api/cart`);
    const cart = (await apiRes.json()) as CartResponse;
    const headerTraceId = apiRes.headers()['x-trace-id'] ?? '';

    const traceId = TRACE_ID_RE.test(headerTraceId)
      ? headerTraceId
      : sniffedTraceId; // backup from the response listener

    log(`[explorer] GET /api/cart -> total=${cart.total}, items=${cart.items.length}`);
    log(`[explorer] X-Trace-Id (authoritative) = ${headerTraceId || '(none)'}`);
    if (!TRACE_ID_RE.test(headerTraceId) && sniffedTraceId) {
      log(`[explorer] fell back to sniffed X-Trace-Id = ${sniffedTraceId}`);
    }

    // -----------------------------------------------------------------------
    // 4. Check the invariant: expected = sum(lineTotal), observed = total.
    // -----------------------------------------------------------------------
    const expectedTotal = cart.items.reduce((sum, l) => sum + l.lineTotal, 0);
    const observedTotal = cart.total;
    log(
      `[explorer] invariant check — expected sum(lineTotals)=${expectedTotal}, ` +
        `observed total=${observedTotal}`,
    );

    if (observedTotal === expectedTotal) {
      // Invariant holds: no bug. Do NOT write a Finding.
      log(
        `[explorer] INVARIANT HOLDS (${observedTotal} === ${expectedTotal}). ` +
          'No violation, no Finding emitted.',
      );
      return 0;
    }

    // -----------------------------------------------------------------------
    // 5. VIOLATION → emit the Finding (deliverable D).
    // -----------------------------------------------------------------------
    log(
      `[explorer] INVARIANT VIOLATED — expected ${expectedTotal} but observed ` +
        `${observedTotal}. Emitting Finding...`,
    );

    const id = newFindingId();

    // Full-page screenshot -> artifacts/<id>.png ; store the RELATIVE path.
    const screenshotAbs = `${ARTIFACTS_DIR}/${id}.png`;
    await page.screenshot({ path: screenshotAbs, fullPage: true });
    const screenshotRel = relative(REPO_ROOT, screenshotAbs);

    // Build human strings from the (real) observed cart + the declared invariant.
    const widgetLine = cart.items.find((l) => l.productId === 'p1');
    const unit = widgetLine?.unitPrice ?? 10;
    const qty = widgetLine?.qty ?? 2;
    const expectedStr =
      `Cart total should equal sum of line items (invariant: ${INVARIANT}): ` +
      `${qty}× Widget @ $${unit} = $${expectedTotal}`;
    const observedStr = `Cart total shows $${observedTotal}`;

    const finding: Finding = {
      id,
      timestamp: new Date().toISOString(),
      source: 'browser-agent',
      traceId, // captured 32-hex Sentry trace id (or '' only if none surfaced)
      area: 'checkout',
      expected: expectedStr,
      observed: observedStr,
      reproSteps: [
        'reset cart',
        'add Widget (p1)',
        'add Widget (p1) again',
        'read cart total',
      ],
      screenshotPath: screenshotRel,
      severityHint: 'high',
    };

    const writtenPath = writeFinding(finding);

    // Verify the screenshot really landed (non-empty) — fail loudly otherwise,
    // since a Finding that points at a missing artifact breaks downstream.
    const shotBytes = statSync(screenshotAbs).size;
    if (shotBytes <= 0) {
      throw new Error(`screenshot ${screenshotAbs} is empty (0 bytes)`);
    }

    log(`[explorer] wrote Finding -> ${writtenPath}`);
    log(`[explorer] screenshot -> ${screenshotAbs} (${shotBytes} bytes)`);
    if (!TRACE_ID_RE.test(traceId)) {
      log('[explorer] WARNING: no 32-hex X-Trace-Id captured for this finding.');
    }

    // Trigger triage: the file write above is the seam; this stdout line is the
    // explicit hand-off marker.
    log(`TRIGGER_TRIAGE ${id}`);
    return 0;
  } finally {
    await browser?.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[explorer] fatal:', err);
    process.exit(1);
  });
