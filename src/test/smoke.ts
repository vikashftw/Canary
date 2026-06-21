/**
 * End-to-end smoke test — the spine's "must-not-fail-on-stage" guard.
 *
 * Boots the real checkout app on a dedicated TEST port, runs the real explorer
 * against it, then asserts the full detection contract held:
 *   - a FRESH findings/find_*.json was written during this run,
 *   - it carries a 32-hex Sentry traceId,
 *   - its screenshot exists on disk and is non-empty,
 *   - the explorer printed the `TRIGGER_TRIAGE <id>` hand-off line.
 *
 * Tears the app down at the end (kills ONLY the child it started — never :3000).
 * Exits non-zero with a clear message on any failure.
 *
 * Run:  npm test
 *
 * This does NOT touch the app's bug or the explorer's detection logic; it only
 * exercises them exactly as the demo will.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { FINDINGS_DIR, REPO_ROOT } from '../explorer/finding.js';

// ---------------------------------------------------------------------------
// Config — a dedicated test port so we never collide with :3000 or the dev
// :3100. We start (and therefore own + kill) exactly this one process.
// ---------------------------------------------------------------------------
const TEST_PORT = Number(process.env.SMOKE_PORT) || 3199;
const APP_URL = `http://localhost:${TEST_PORT}`;
const BOOT_TIMEOUT_MS = 30_000;
const EXPLORE_TIMEOUT_MS = 90_000;
const TRACE_ID_RE = /^[0-9a-f]{32}$/;

function log(...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.log('[smoke]', ...args);
}

function fail(msg: string): never {
  // eslint-disable-next-line no-console
  console.error(`\n[smoke] FAIL: ${msg}\n`);
  process.exit(1);
}

/** List the finding files currently on disk, as a Set of basenames. */
function listFindingFiles(): Set<string> {
  try {
    return new Set(
      readdirSync(FINDINGS_DIR).filter((f) => f.startsWith('find_') && f.endsWith('.json')),
    );
  } catch {
    return new Set();
  }
}

/**
 * SIGKILL an entire process GROUP we started with `detached: true`.
 *
 * `tsx` runs the actual script in a child `node` process, so killing the spawn
 * handle alone leaves the real server (or Chromium) orphaned and the port held.
 * Spawning detached makes the child a group leader; `kill(-pid)` reaps the whole
 * tree. Negative pid = "signal the process group". Never used on :3000 — only on
 * groups THIS test created.
 */
function killGroup(child: ChildProcess | undefined): void {
  if (!child?.pid || child.killed) return;
  try {
    process.kill(-child.pid, 'SIGKILL'); // whole group
  } catch {
    // Group already gone, or single-process fallback.
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/** Resolve once nothing is listening on the test port (best-effort, bounded). */
async function waitForPortFree(port: number, deadlineMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    const inUse = await new Promise<boolean>((res) => {
      const sock = createConnection({ host: '127.0.0.1', port });
      sock.once('connect', () => {
        sock.destroy();
        res(true);
      });
      sock.once('error', () => res(false));
    });
    if (!inUse) return true;
    await sleep(200);
  }
  return false;
}

/** Poll the app's page until it serves HTTP 200, or time out. */
async function waitForApp(deadlineMs: number): Promise<void> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(`${APP_URL}/`, { method: 'GET' });
      if (res.ok) {
        log(`app is up at ${APP_URL} (HTTP ${res.status})`);
        return;
      }
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err;
    }
    await sleep(300);
  }
  throw new Error(`app did not become ready at ${APP_URL} within ${deadlineMs}ms (last: ${String(lastErr)})`);
}

/** Run a tsx entrypoint as a child process; resolve with exit code + captured stdout. */
function runNode(
  scriptRelToRepo: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [tsxBin(), scriptRelToRepo], {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // own process group so a timeout can reap tsx + Chromium
    });
    let stdout = '';
    const timer = setTimeout(() => {
      killGroup(child); // whole group, not just the tsx launcher
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => {
      const s = d.toString();
      stdout += s;
      process.stdout.write(s); // surface explorer logs live
    });
    child.stderr.on('data', (d: Buffer) => process.stderr.write(d.toString()));
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolvePromise({ code, stdout });
    });
  });
}

/** Resolve the local tsx CLI entrypoint inside this repo's node_modules. */
function tsxBin(): string {
  // tsx ships a CLI at dist/cli.mjs; the bin shim node_modules/.bin/tsx points here.
  return join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
}

async function main(): Promise<void> {
  log(`starting smoke test on port ${TEST_PORT}`);

  // Snapshot existing findings so we can detect the one THIS run produces.
  const before = listFindingFiles();

  // -------------------------------------------------------------------------
  // 1. Boot the app on the test port (child process we own).
  // -------------------------------------------------------------------------
  const appEnv: NodeJS.ProcessEnv = { ...process.env, PORT: String(TEST_PORT) };
  // Don't inherit a real DSN into the test (trace ids work without one).
  delete appEnv.SENTRY_DSN;

  log(`booting app: PORT=${TEST_PORT} tsx src/server.ts`);
  // detached:true => the app + the node child tsx spawns share a process group
  // we can reap in one shot. Without this, killing the launcher orphans the real
  // server and the port stays held (would break a second `npm test`).
  const app: ChildProcess = spawn(process.execPath, [tsxBin(), 'src/server.ts'], {
    cwd: REPO_ROOT,
    env: appEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  app.stdout?.on('data', (d: Buffer) => process.stdout.write(`[app] ${d.toString()}`));
  app.stderr?.on('data', (d: Buffer) => process.stderr.write(`[app] ${d.toString()}`));

  let shuttingDown = false;
  let appExitedEarly = false;
  app.on('exit', (code) => {
    if (!shuttingDown) {
      appExitedEarly = true;
      // eslint-disable-next-line no-console
      console.error(`[smoke] app process exited unexpectedly (code ${code})`);
    }
  });

  const killApp = () => {
    shuttingDown = true;
    // Reap the WHOLE group we started. We never signal :3000 — only this group.
    killGroup(app);
  };

  try {
    // ---------------------------------------------------------------------
    // 2. Wait for readiness.
    // ---------------------------------------------------------------------
    await waitForApp(BOOT_TIMEOUT_MS);
    if (appExitedEarly) fail('app exited during boot — see [app] logs above');

    // ---------------------------------------------------------------------
    // 3. Run the real explorer against the test app.
    // ---------------------------------------------------------------------
    log(`running explorer: APP_URL=${APP_URL} tsx src/explorer/run.ts`);
    const exploreEnv: NodeJS.ProcessEnv = { ...process.env, APP_URL };
    delete exploreEnv.SENTRY_DSN;
    delete exploreEnv.BROWSERBASE_API_KEY; // force the local-Chromium path
    const { code, stdout } = await runNode('src/explorer/run.ts', exploreEnv, EXPLORE_TIMEOUT_MS);

    if (code !== 0) fail(`explorer exited with code ${code} (expected 0)`);

    // ---------------------------------------------------------------------
    // 4. Assert a FRESH finding file was produced this run.
    // ---------------------------------------------------------------------
    const after = listFindingFiles();
    const fresh = [...after].filter((f) => !before.has(f));
    if (fresh.length === 0) {
      fail('no fresh findings/find_*.json was produced by this run');
    }
    // Newest, if more than one slipped in.
    fresh.sort();
    const findingFile = fresh[fresh.length - 1];
    const findingPath = join(FINDINGS_DIR, findingFile);
    log(`fresh finding: ${findingPath}`);

    // ---------------------------------------------------------------------
    // 5. Validate the Finding contract: id, 32-hex traceId, real screenshot.
    // ---------------------------------------------------------------------
    let finding: Record<string, unknown>;
    try {
      finding = JSON.parse(readFileSync(findingPath, 'utf8'));
    } catch (err) {
      return fail(`finding file is not valid JSON: ${String(err)}`);
    }

    const id = finding.id;
    if (typeof id !== 'string' || !id.startsWith('find_')) {
      fail(`finding.id missing or malformed: ${JSON.stringify(id)}`);
    }

    const traceId = finding.traceId;
    if (typeof traceId !== 'string' || !TRACE_ID_RE.test(traceId)) {
      fail(`finding.traceId is not a 32-hex string: ${JSON.stringify(traceId)}`);
    }
    log(`traceId OK (32-hex): ${traceId}`);

    const screenshotPath = finding.screenshotPath;
    if (typeof screenshotPath !== 'string' || screenshotPath.length === 0) {
      fail(`finding.screenshotPath missing: ${JSON.stringify(screenshotPath)}`);
    }
    const shotAbs = isAbsolute(screenshotPath) ? screenshotPath : join(REPO_ROOT, screenshotPath);
    let shotBytes = 0;
    try {
      shotBytes = statSync(shotAbs).size;
    } catch {
      fail(`screenshot does not exist on disk: ${shotAbs}`);
    }
    if (shotBytes <= 0) fail(`screenshot exists but is empty (0 bytes): ${shotAbs}`);
    log(`screenshot OK: ${shotAbs} (${shotBytes} bytes)`);

    // ---------------------------------------------------------------------
    // 6. The triage hand-off marker must have been printed.
    // ---------------------------------------------------------------------
    if (!new RegExp(`TRIGGER_TRIAGE\\s+${id}`).test(stdout)) {
      fail(`explorer did not print "TRIGGER_TRIAGE ${id}" hand-off line`);
    }
    log(`TRIGGER_TRIAGE ${id} OK`);
  } finally {
    // -----------------------------------------------------------------------
    // 7. Tear down: reap the app's whole process group and CONFIRM the port is
    //    released (a half-killed server holding :3199 would break the next run).
    // -----------------------------------------------------------------------
    killApp();
    const freed = await waitForPortFree(TEST_PORT, 8_000);
    if (freed) {
      log(`teardown OK — port ${TEST_PORT} released`);
    } else {
      // Don't leave a zombie even if something went sideways; report clearly.
      // eslint-disable-next-line no-console
      console.error(`[smoke] WARNING: port ${TEST_PORT} still held after teardown.`);
    }
  }

  // Reached only if every assertion above passed (fail() exits non-zero).
  // eslint-disable-next-line no-console
  console.log('\n[smoke] PASS — app booted -> explorer -> Finding with real traceId -> torn down.\n');
}

// Hard self-identify so a stray run is obvious in logs.
const __self = fileURLToPath(import.meta.url);
log(`entry: ${__self}`);

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[smoke] fatal:', err);
  process.exit(1);
});
