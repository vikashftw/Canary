/**
 * Sentry DSN verify helper — the "is the real DSN wired?" manual-check guide.
 *
 * What it does:
 *   1. Ensures the checkout app is reachable at APP_URL. If nothing is
 *      listening there, it boots the app itself on that port (child process it
 *      owns and tears down). If the app is already running, it just uses it.
 *   2. Drives the seeded cart action against the backend: reset -> add p1 twice.
 *   3. Reads the `X-Trace-Id` response header from that backend interaction.
 *   4. Prints whether a DSN is configured, the captured trace id, and the exact
 *      manual step to confirm the transaction reached Sentry.
 *
 * Why manual: confirming a transaction actually landed in Sentry requires the
 * Sentry *read* API (org/project auth token) which we don't have here. So this
 * helper does everything it CAN automatically and hands you an honest,
 * copy-paste manual check for the last mile.
 *
 * Run:  npm run verify:sentry
 * Env:  SENTRY_DSN (the thing under test), APP_URL (default http://localhost:3100),
 *       PORT (used only if this helper has to boot the app itself).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { REPO_ROOT } from './explorer/finding.js';

const APP_URL = (process.env.APP_URL?.trim() || 'http://localhost:3100').replace(/\/$/, '');
const BOOT_PORT = Number(new URL(APP_URL).port) || Number(process.env.PORT) || 3100;
const BOOT_TIMEOUT_MS = 30_000;
const TRACE_ID_RE = /^[0-9a-f]{32}$/;

function log(...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.log('[verify:sentry]', ...args);
}

/** tsx CLI entrypoint inside this repo (so we can boot the server as a child). */
function tsxBin(): string {
  return join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
}

/** True if something already answers HTTP at APP_URL. */
async function appIsUp(): Promise<boolean> {
  try {
    const res = await fetch(`${APP_URL}/`, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

/** Poll APP_URL until it serves 200, or throw on timeout. */
async function waitForApp(deadlineMs: number): Promise<void> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < deadlineMs) {
    if (await appIsUp()) {
      log(`app is up at ${APP_URL}`);
      return;
    }
    lastErr = 'not ready';
    await sleep(300);
  }
  throw new Error(`app never became ready at ${APP_URL} (last: ${String(lastErr)})`);
}

async function main(): Promise<void> {
  const dsn = process.env.SENTRY_DSN?.trim();
  log(dsn ? 'SENTRY_DSN is SET — verifying upload path.' : 'SENTRY_DSN is NOT set (local no-op mode).');

  // ---------------------------------------------------------------------------
  // 1. Make sure the app is reachable; boot it ourselves only if it isn't.
  // ---------------------------------------------------------------------------
  let booted: ChildProcess | undefined;
  if (await appIsUp()) {
    log(`reusing already-running app at ${APP_URL}`);
  } else {
    log(`no app at ${APP_URL} — booting one on PORT=${BOOT_PORT}`);
    booted = spawn(process.execPath, [tsxBin(), 'src/server.ts'], {
      cwd: REPO_ROOT,
      // Pass SENTRY_DSN through unchanged so the booted app uses the real DSN
      // when one is set; PORT is forced to match APP_URL.
      env: { ...process.env, PORT: String(BOOT_PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // own the whole process group so we can reap tsx cleanly
    });
    booted.stdout?.on('data', (d: Buffer) => process.stdout.write(`[app] ${d.toString()}`));
    booted.stderr?.on('data', (d: Buffer) => process.stderr.write(`[app] ${d.toString()}`));
  }

  try {
    if (booted) await waitForApp(BOOT_TIMEOUT_MS);

    // -------------------------------------------------------------------------
    // 2. Drive the seeded backend interaction: reset -> add p1 -> add p1.
    //    The LAST response's X-Trace-Id is the id triage would key on.
    // -------------------------------------------------------------------------
    log('reset cart');
    await fetch(`${APP_URL}/api/cart/reset`, { method: 'POST' });

    log('add Widget (p1) x2');
    await fetch(`${APP_URL}/api/cart/add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ productId: 'p1' }),
    });
    const last = await fetch(`${APP_URL}/api/cart/add`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ productId: 'p1' }),
    });

    const traceId = last.headers.get('x-trace-id') ?? '';
    const cart = (await last.json()) as { total?: number; items?: unknown[] };

    // -------------------------------------------------------------------------
    // 3. Report: DSN state, trace id, and the honest manual confirmation step.
    // -------------------------------------------------------------------------
    log(`backend cart total (buggy, expected $20): $${cart.total}`);
    if (!TRACE_ID_RE.test(traceId)) {
      // The header should always be 32-hex (even with no DSN). If not, the app
      // isn't wired right — fail loudly so this can't hide a broken pipeline.
      // eslint-disable-next-line no-console
      console.error(`[verify:sentry] FAIL: X-Trace-Id was not 32-hex: ${JSON.stringify(traceId)}`);
      process.exitCode = 1;
      return;
    }

    // eslint-disable-next-line no-console
    console.log('\n========================================================================');
    // eslint-disable-next-line no-console
    console.log(`DSN configured : ${dsn ? 'YES' : 'NO (running in local no-op mode)'}`);
    // eslint-disable-next-line no-console
    console.log(`Trace id       : ${traceId}`);
    // eslint-disable-next-line no-console
    console.log('------------------------------------------------------------------------');
    if (dsn) {
      // eslint-disable-next-line no-console
      console.log(
        'Open your Sentry project and search this trace id to confirm the ' +
          `transaction uploaded: ${traceId}`,
      );
      // eslint-disable-next-line no-console
      console.log(
        '  Sentry → Traces (or Performance) → search:  trace:' + traceId + '\n' +
          '  (We cannot confirm the upload programmatically without Sentry API ' +
          'read credentials — this is the honest manual last mile.)',
      );
    } else {
      // eslint-disable-next-line no-console
      console.log(
        'No DSN set, so nothing was uploaded to Sentry — but the trace id above ' +
          'is real and the correlation pipeline still works. To verify a real ' +
          'upload: put the shared SENTRY_DSN in .env, restart, and re-run ' +
          '`npm run verify:sentry`, then search the printed trace id in Sentry.',
      );
    }
    // eslint-disable-next-line no-console
    console.log('========================================================================\n');
  } finally {
    // Tear down ONLY an app we booted ourselves (never an app that was already
    // running, and never :3000). Negative pid signals the whole process group.
    if (booted?.pid) {
      try {
        process.kill(-booted.pid, 'SIGKILL');
      } catch {
        try {
          booted.kill('SIGKILL');
        } catch {
          /* already gone */
        }
      }
    }
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[verify:sentry] fatal:', err);
  process.exit(1);
});
