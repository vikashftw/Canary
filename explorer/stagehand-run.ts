/**
 * Bloodhound Stagehand agent — Slice 2 (live Browserbase cloud run).
 *
 * INVARIANT (declared up front, asserted authoritatively below):
 *
 *     cart total === sum(line item lineTotals)
 *
 * This agent drives the REAL checkout UI in a Browserbase CLOUD browser
 * (watchable via the Live View URL printed below), then an authoritative
 * DETERMINISTIC oracle reads the server
 * cart API and catches the silent cart-total bug. Reasoning is recorded into
 * Sentry as breadcrumbs. On violation, a Finding is filed EXACTLY like the
 * deterministic explorer (run.ts) does.
 *
 * Usage (from explorer/):
 *   APP_URL=https://<tunnel> EXPLORER_EXTRA_HEADERS='{"ngrok-skip-browser-warning":"true"}' npm run agent
 */
import "./env.js"; // MUST be first: loads .env into process.env before any read.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createReasoningLog } from "./sentry-breadcrumbs.js";

// TYPE-ONLY import — we never edit or redefine the frozen contract.
import type { Finding } from "../src/contracts/finding";

// ---------------------------------------------------------------------------
// Env validation — fail fast with a clear message so the user knows exactly
// what secret is missing before a Browserbase session is even created.
// ---------------------------------------------------------------------------
function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) {
    console.error(
      "[agent] FATAL: " +
        name +
        " is not set. Add it to 21/.env or export it in your shell before " +
        "running `npm run agent`.",
    );
    process.exit(1);
  }
  return val;
}

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  work.catch(() => undefined);
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function waitForClickable(page: any, selector: string): Promise<void> {
  await page.waitForSelector(selector, { timeout: 10_000 });
  for (let i = 0; i < 60; i++) {
    const ready = await page.evaluate((sel: string) => {
      const el = document.querySelector(sel);
      if (!(el instanceof HTMLElement)) return false;
      if (el instanceof HTMLButtonElement && el.disabled) return false;
      return true;
    }, selector);
    if (ready) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`clickable timeout ${selector}`);
}

async function clickSelector(
  page: any,
  stagehand: any,
  selector: string,
  observeInstruction: string,
  actInstruction: string,
): Promise<void> {
  await waitForClickable(page, selector);
  try {
    await withTimeout(
      (async () => {
        const actions = await stagehand.observe(observeInstruction);
        const action = Array.isArray(actions) ? actions[0] : undefined;
        if (action) await stagehand.act(action);
        else await stagehand.act(actInstruction);
      })(),
      8_000,
      `stagehand action ${selector}`,
    );
  } catch (err) {
    console.warn(`[agent] Stagehand action fallback for ${selector}: ${String(err)}`);
    await page.locator(selector).click();
  }
  await page.waitForTimeout(350);
}

// ---- LLM model + key (provider-agnostic) ------------------------------------
// Stagehand routes by the "provider/model" prefix. Choose the model via the
// STAGEHAND_MODEL env var; default to the cheapest strong DOM model we have a
// key for. Cheapest: google/gemini-2.5-flash (free Google AI-Studio tier).
// Alternatives: openai/gpt-4o-mini, anthropic/claude-haiku-4-5 (or -sonnet-4-6).
function keyForProvider(provider: string): string | undefined {
  const e = process.env;
  switch (provider) {
    case "anthropic":
      return e.ANTHROPIC_API_KEY;
    case "openai":
      return e.OPENAI_API_KEY;
    case "google":
      return (
        e.GEMINI_API_KEY ?? e.GOOGLE_API_KEY ?? e.GOOGLE_GENERATIVE_AI_API_KEY
      );
    case "groq":
      return e.GROQ_API_KEY;
    case "cerebras":
      return e.CEREBRAS_API_KEY;
    default:
      return undefined;
  }
}

function defaultModel(): string {
  const e = process.env;
  if (e.GEMINI_API_KEY ?? e.GOOGLE_API_KEY ?? e.GOOGLE_GENERATIVE_AI_API_KEY)
    return "google/gemini-2.5-flash";
  if (e.OPENAI_API_KEY) return "openai/gpt-4o-mini";
  if (e.ANTHROPIC_API_KEY) return e.ANTHROPIC_MODEL ? `anthropic/${e.ANTHROPIC_MODEL}` : "anthropic/claude-haiku-4-5";
  return "google/gemini-2.5-flash"; // fails the key check below with guidance
}

const STAGEHAND_MODEL = process.env.STAGEHAND_MODEL ?? defaultModel();
const MODEL_PROVIDER = STAGEHAND_MODEL.includes("/")
  ? STAGEHAND_MODEL.slice(0, STAGEHAND_MODEL.indexOf("/"))
  : "openai";
const LLM_KEY = keyForProvider(MODEL_PROVIDER);
if (!LLM_KEY) {
  console.error(
    "[agent] FATAL: no API key for model '" +
      STAGEHAND_MODEL +
      "' (provider '" +
      MODEL_PROVIDER +
      "'). Set the matching key in 21/.env — GEMINI_API_KEY (google), " +
      "OPENAI_API_KEY (openai), or ANTHROPIC_API_KEY (anthropic) — or pick a " +
      "model with STAGEHAND_MODEL=google/gemini-2.5-flash (free AI-Studio tier).",
  );
  process.exit(1);
}

const BROWSERBASE_API_KEY = requireEnv("BROWSERBASE_API_KEY");
const BROWSERBASE_PROJECT_ID = requireEnv("BROWSERBASE_PROJECT_ID");
const APP_URL = process.env.APP_URL ?? "http://localhost:3000";

/** Same isLocalHost guard used in run.ts — warns before burning a session. */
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

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  console.log(
    "[agent] invariant: cart total === sum(line item lineTotals)",
  );
  console.log("[agent] target: " + APP_URL + "/checkout");
  console.log("[agent] model: " + STAGEHAND_MODEL);

  if (isLocalHost(APP_URL)) {
    console.warn(
      "[agent] WARNING: APP_URL is " +
        APP_URL +
        " but this is a CLOUD Browserbase session — the remote browser cannot " +
        "reach your machine's localhost. Expose the app with a tunnel (e.g. " +
        "`cloudflared tunnel --url http://localhost:" +
        (process.env.PORT ?? "3100") +
        "`) and re-run with APP_URL=https://<tunnel>.",
    );
  }

  // ModelConfiguration object form: the model + its provider key, both resolved
  // above from STAGEHAND_MODEL's "provider/model" prefix.
  const modelConfig = { modelName: STAGEHAND_MODEL, apiKey: LLM_KEY };

  // Lazy import so `tsc --noEmit` (which runs offline) doesn't need the module
  // to be reachable at type-check time — only at runtime.
  const { Stagehand } = await import("@browserbasehq/stagehand");
  const { Browserbase } = await import("@browserbasehq/sdk");

  // Confirmed from V3Options type:
  //   env: "BROWSERBASE" | "LOCAL"
  //   apiKey?: string          (Browserbase API key)
  //   projectId?: string       (Browserbase project id)
  //   model?: ModelConfiguration  (string | { modelName, apiKey, ... })
  // There is NO top-level `modelClientOptions` or `modelName` field — those
  // exist only inside the ModelConfiguration object form.
  const stagehand = new Stagehand({
    env: "BROWSERBASE",
    apiKey: BROWSERBASE_API_KEY,
    projectId: BROWSERBASE_PROJECT_ID,
    model: modelConfig,
    verbose: 0, // suppress Stagehand's internal log noise; we log our own trail
    disablePino: true, // silence the pino JSON logger in the terminal
  });

  try {
    // --- Init: boots the Browserbase session and the LLM client. ---
    // IMPORTANT: init() imports Stagehand's bundled `openai` SDK. It MUST run
    // BEFORE createReasoningLog() loads `@sentry/node` below — Sentry's
    // OpenTelemetry import-hooks otherwise wrap openai and throw
    // "you must import 'openai/shims/node' before importing anything else".
    await stagehand.init();

    // Reasoning breadcrumbs — created AFTER init for the import-order reason above
    // (buffers + echoes when SENTRY_DSN is unset; ships to Sentry when set).
    const reasoning = await createReasoningLog(process.env);
    reasoning.expect("cart total === sum(line item lineTotals)");

    // Session + Live View
    // Confirmed from sessions.d.ts:
    //   bb.sessions.debug(id) → Promise<SessionLiveURLs>
    //   SessionLiveURLs.debuggerFullscreenUrl  ← full-screen live view
    //   SessionLiveURLs.debuggerUrl            ← normal-size live view
    // stagehand.browserbaseSessionID is a getter on V3 that returns string | undefined.
    const sessionId = stagehand.browserbaseSessionID;
    if (sessionId) {
      console.log("SESSION_ID " + sessionId);
      console.log(
        "REPLAY_URL https://www.browserbase.com/sessions/" + sessionId,
      );
      // Obtain the Live View URL via the Browserbase SDK (confirmed from type defs).
      try {
        const bb = new Browserbase({ apiKey: BROWSERBASE_API_KEY });
        const dbg = await bb.sessions.debug(sessionId);
        console.log("LIVE_VIEW_URL " + dbg.debuggerFullscreenUrl);
      } catch (err) {
        // Non-fatal: the session is running; live view URL is just for convenience.
        console.warn(
          "[agent] could not retrieve live view URL: " + String(err),
        );
      }
    } else {
      console.warn("[agent] no Browserbase session ID available after init");
    }

    // The Stagehand V3 page — stagehand.context.pages()[0] is the recorded page.
    // Confirmed from the quickstart docs example (stagehand.context.pages()[0]).
    // stagehand.context is a V3Context; V3Context.pages() returns the internal
    // Page[] (NOT Playwright Page). We keep our own reference typed as the V3 Page.
    const page = stagehand.context.pages()[0];
    if (!page) {
      throw new Error("[agent] stagehand.context.pages() returned no page");
    }

    // Apply tunnel interstitial-bypass headers to the context (same as run.ts).
    const extraHeadersRaw = process.env.EXPLORER_EXTRA_HEADERS;
    if (extraHeadersRaw) {
      try {
        const headers = JSON.parse(extraHeadersRaw) as Record<string, string>;
        // V3Context.setExtraHTTPHeaders is confirmed in context.d.ts.
        await stagehand.context.setExtraHTTPHeaders(headers);
        console.log(
          "[agent] applied EXPLORER_EXTRA_HEADERS: " +
            Object.keys(headers).join(", "),
        );
      } catch (err) {
        console.warn(
          "[agent] ignoring invalid EXPLORER_EXTRA_HEADERS (must be JSON): " +
            String(err),
        );
      }
    }

    // --- Navigate to checkout ---
    // V3 page.goto: waitUntil is LoadState ("domcontentloaded" | "load" | "networkidle")
    // The timeout option is `timeoutMs` in V3 (NOT `timeout` like Playwright).
    await page.goto(APP_URL + "/checkout", {
      waitUntil: "domcontentloaded",
      timeoutMs: 45_000,
    });

    // Assert readiness via the reset control testid (same as run.ts).
    // V3 waitForSelector uses `timeout` (ms), confirmed in page.d.ts.
    await page.waitForSelector("[data-testid=reset]", { timeout: 20_000 });

    try {
      await page.evaluate(() => {
        document.documentElement.style.setProperty("zoom", "0.9");
        document.body.style.setProperty("zoom", "0.9");
      });
    } catch {
    }

    // --- Agent actions with reasoning breadcrumbs ---
    // Prefer Stagehand act() for the "wow" factor; deterministic fallback on
    // failure so the oracle always runs regardless of LLM quirks.

    // 1. Reset the cart.
    reasoning.action("reset cart to empty");
    await clickSelector(
      page,
      stagehand,
      '[data-testid="reset"]',
      "find the Reset button that clears the cart",
      "click the Reset button",
    );
    // Wait for cart-total to be present (reset complete).
    await page.waitForSelector("[data-testid=cart-total]", { timeout: 10_000 });

    // 2. Add Team Seat twice.
    reasoning.action("add Team Seat x2 (qty -> 2)");
    for (let i = 0; i < 2; i++) {
      await clickSelector(
        page,
        stagehand,
        '[data-testid="add-p1"]',
        "find the Add to cart button for the Team Seat plan",
        "click the Add to cart button for the Team Seat plan",
      );
    }

    // Wait for the cart to reflect qty=2: line-item present with "2" in line-qty.
    await page.waitForSelector("[data-testid=line-item]", { timeout: 15_000 });
    // Poll via evaluate until qty text includes "2", mirroring run.ts's waitForFunction.
    const qtyReflected = await page.evaluate(() => {
      const line = document.querySelector('[data-testid="line-item"]');
      if (!line) return false;
      const qty = line.querySelector('[data-testid="line-qty"]');
      return !!qty && (qty.textContent ?? "").includes("2");
    });
    if (!qtyReflected) {
      // Give the UI one more beat — not a hard fail, the API is the oracle.
      await page.waitForTimeout(1500);
    }

    // --- Authoritative oracle: the SERVER cart is the source of truth. ---
    // CRITICAL: the cart is keyed by the `bh_sid` cookie the BROWSER established
    // (see _cart.ts SESSIONS map). We MUST read it from INSIDE the page so that
    // same-origin fetch sends that cookie — a cookieless Node fetch would hit a
    // fresh, empty session and the silent bug would never surface (0 === 0).
    // Same-origin also lets us read the custom x-trace-id response header.
    const oracle = (await page.evaluate(async () => {
      const r = await fetch("/api/checkout/cart", {
        headers: { accept: "application/json" },
      });
      return {
        cart: await r.json(),
        traceId: r.headers.get("x-trace-id"),
      };
    })) as { cart: Cart; traceId: string | null };
    const traceId = oracle.traceId ?? undefined;
    const cart = oracle.cart;

    const expectedTotal = cart.items.reduce(
      (sum, item) => sum + item.lineTotal,
      0,
    );
    const observedTotal = cart.total;

    console.log(
      "[agent] expected (sum of lineTotals) = " +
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
        "[agent] INVARIANT HOLDS: cart total === sum(lineTotals). No Finding emitted.",
      );
      reasoning.ok("invariant holds: cart total === sum(lineTotals)");
      reasoning.conclude(
        "Bloodhound agent: checkout invariant holds (no silent bug)",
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

    // page.screenshot() is confirmed in page.d.ts; accepts { path?, fullPage? }.
    await page.screenshot({ path: screenshotAbs, fullPage: true });

    // Human-readable expected/observed grounded in the actual cart contents.
    const p1 =
      cart.items.find((i) => i.productId === "p1") ?? cart.items[0];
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
        "Click Reset to clear the cart",
        "Click Add to cart (Team Seat) in the Browserbase session",
        "Click Add to cart (Team Seat) again — qty becomes 2",
        "Read GET /api/checkout/cart",
        "Compare cart.total against the sum of each line's lineTotal",
      ],
      screenshotPath: screenshotRel,
      severityHint: "high",
    };

    // POST to the findings seam (best-effort: still mirror to disk + print marker).
    try {
      const post = await fetch(APP_URL + "/api/checkout/findings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(finding),
      });
      console.log("[agent] POST /api/checkout/findings -> " + post.status);
    } catch (err) {
      console.error(
        "[agent] POST /api/checkout/findings failed: " + String(err),
      );
    }

    // Mirror to disk so the Finding survives even if the POST seam is down.
    const findingPath = path.join(HERE, "findings", id + ".json");
    await writeFile(findingPath, JSON.stringify(finding, null, 2) + "\n");
    console.log("[agent] wrote " + findingPath);

    // Seal the reasoning trail into the Sentry event that carries this Finding.
    reasoning.conclude(
      "Bloodhound silent bug [" +
        id +
        "]: " +
        observedStr +
        " — " +
        expectedStr,
      true,
    );
    await reasoning.flush();

    // --- Attach the live Sentry Session Replay to the issue. ---
    // The silent bug threw nothing, so the 100%-sampled Session Replay recorded
    // but never linked to an issue. Fire a client-side capture from INSIDE the
    // recorded page (fingerprinted to the seeded checkout issue) so Sentry stamps
    // the active replay onto that issue — now "Open in Sentry" shows the agent's
    // session replay next to the breadcrumb reasoning. Best-effort: the helper is
    // injected by web/instrumentation-client.ts on page load; never breaks a run.
    try {
      const replayId = await page.evaluate(
        (d) => {
          const w = window as unknown as {
            __bhReportSilentBug?: (x: typeof d) => Promise<string | null>;
          };
          return w.__bhReportSilentBug
            ? w.__bhReportSilentBug(d)
            : Promise.resolve(null);
        },
        {
          message: "Bloodhound silent bug: " + observedStr + " — " + expectedStr,
          fingerprint: "sig_4abca42faac87b06485e2c52b6a06529",
          area: "checkout",
          expectedTotal,
          observedTotal,
        },
      );
      if (replayId) console.log("SENTRY_REPLAY_ID " + replayId);
      else console.log("[agent] Sentry replay capture fired (no id returned)");
    } catch (err) {
      console.warn(
        "[agent] client Sentry replay capture skipped: " + String(err),
      );
    }

    // The marker the orchestrator greps for to trigger triage.
    console.log("TRIGGER_TRIAGE " + id);
  } finally {
    // Give the Browserbase recorder a beat to capture the final cart state so
    // the replay doesn't cut off mid-action.
    try {
      const page = stagehand.context.pages()[0];
      if (page) await page.waitForTimeout(1500);
    } catch {
      /* page already gone */
    }
    // stagehand.close() disconnects the CDP session and finalises the replay.
    try {
      await stagehand.close();
    } catch {
      /* best-effort */
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error("[agent] fatal:", err);
    process.exit(1);
  });
