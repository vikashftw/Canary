/**
 * Verification — actually RUN the regression test and report whether the fix holds
 * (Vikash, PR #7). The engine produces a `fixed` Resolution with `verified:false`;
 * a `Verifier` is what flips `verified` to true by executing the paired regression
 * test and observing it pass.
 *
 * Same house idiom as the rest of the engine (see `src/sentry/trace-client.ts`,
 * `src/triage/llm.ts`): the side-effecting bit (spawning a process) sits behind a
 * small injectable seam (`RunFn`) with a `Fake*` impl, so tests and CI run with no
 * child processes and the engine stays pure + dependency-injected. The live
 * `CommandVerifier` activates only when a caller wires it in.
 */

import type { Resolution } from "../contracts/resolution";
import type { RegressionTest } from "./regression";

/**
 * What a verifier is handed. Structurally identical to the engine's `verifier?`
 * hook input (`src/triage/engine.ts`) — `toVerifierHook` bridges the two — so the
 * two never drift: the engine imports this type for its hook signature.
 */
export interface VerifyContext {
  /** The draft Resolution under verification (status `fixed`, `verified:false`). */
  resolution: Resolution;
  /** The regression test paired with the winning fix — what gets run. */
  regressionTest: RegressionTest;
}

/** The result of running a verification: pass/fail plus the (bounded) output. */
export interface VerifyOutcome {
  /** true once the regression test ran and passed (exit 0). */
  passed: boolean;
  /** Combined stdout+stderr from the run, truncated for storage/logging. */
  output: string;
}

/** Runs a regression test for a Resolution and reports the outcome. */
export interface Verifier {
  verify(ctx: VerifyContext): Promise<VerifyOutcome>;
}

/**
 * Offline stand-in: returns a canned outcome without touching a process, so the
 * engine's verification path is exercised in CI. Accepts a bare boolean (the
 * common case — `new FakeVerifier(true)`), a full `VerifyOutcome`, or a function
 * of the context for finer-grained tests. Records the calls it received so tests
 * can assert it was (or wasn't) invoked.
 */
export class FakeVerifier implements Verifier {
  private readonly impl: (ctx: VerifyContext) => VerifyOutcome;
  /** Contexts passed to `verify`, in order — for `wasCalled` / argument assertions. */
  readonly calls: VerifyContext[] = [];

  constructor(result: boolean | VerifyOutcome | ((ctx: VerifyContext) => VerifyOutcome) = true) {
    if (typeof result === "boolean") {
      this.impl = () => ({ passed: result, output: `fake-verifier: ${result ? "pass" : "fail"}` });
    } else if (typeof result === "function") {
      this.impl = result;
    } else {
      this.impl = () => result;
    }
  }

  get wasCalled(): boolean {
    return this.calls.length > 0;
  }

  async verify(ctx: VerifyContext): Promise<VerifyOutcome> {
    this.calls.push(ctx);
    return this.impl(ctx);
  }
}

/* --- live: run a command ------------------------------------------------- */

/** Normalized result of running a process: an exit code (null if killed/failed) + streams. */
export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** The single side-effecting seam: spawn a command and resolve its result. Injectable. */
export type RunFn = (
  command: string,
  args: string[],
  opts: { cwd?: string; timeoutMs: number; maxBufferBytes?: number },
) => Promise<RunResult>;

export interface CommandVerifierOptions {
  /** Executable to run, e.g. `process.execPath` (node) or `"npx"`. */
  command: string;
  /**
   * Arguments — either static, or built from the context so a real verifier can
   * target the regression test it was handed,
   * e.g. `(ctx) => ["playwright", "test", ctx.regressionTest.path]`.
   */
  args?: string[] | ((ctx: VerifyContext) => string[]);
  /** Working directory for the run (defaults to the process cwd). */
  cwd?: string;
  /** Kill + fail the run after this many ms (default 120s). */
  timeoutMs?: number;
  /** Cap stored output length (default 16k chars); head+tail kept. */
  maxOutputChars?: number;
  /**
   * Cap a single captured stream in bytes (default 16 MB). Reaching it fails the
   * run rather than reporting a truncated pass — see `classifyExitCode`.
   */
  maxBufferBytes?: number;
  /** Process runner — defaults to a `node:child_process` `execFile` wrapper. */
  run?: RunFn;
}

/**
 * Live verifier: runs a configured command (typically the regression test) and
 * treats **exit 0 as pass**. Output is captured and truncated. A timeout, a
 * spawn failure (e.g. command not found), or any non-zero exit all read as a
 * fail rather than throwing — verification reports, it never crashes the engine.
 */
export class CommandVerifier implements Verifier {
  private readonly command: string;
  private readonly argsFor: (ctx: VerifyContext) => string[];
  private readonly cwd?: string;
  private readonly timeoutMs: number;
  private readonly maxOutputChars: number;
  private readonly maxBufferBytes: number;
  private readonly run: RunFn;

  constructor(opts: CommandVerifierOptions) {
    this.command = opts.command;
    const a = opts.args ?? [];
    this.argsFor = typeof a === "function" ? a : () => a;
    this.cwd = opts.cwd;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.maxOutputChars = opts.maxOutputChars ?? 16_000;
    this.maxBufferBytes = opts.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
    this.run = opts.run ?? defaultRunFn;
  }

  async verify(ctx: VerifyContext): Promise<VerifyOutcome> {
    let result: RunResult;
    try {
      result = await this.run(this.command, this.argsFor(ctx), {
        cwd: this.cwd,
        timeoutMs: this.timeoutMs,
        maxBufferBytes: this.maxBufferBytes,
      });
    } catch (err) {
      // An injected RunFn rejected (the default one never does) — report, don't throw.
      return { passed: false, output: truncateOutput(`verifier run error: ${errMessage(err)}`, this.maxOutputChars) };
    }
    // stdout then stderr as two blocks; with execFile their relative chronology
    // isn't preserved — fine for a pass/fail verdict (the code is the verdict; the
    // captured text is diagnostic).
    const combined = [result.stdout, result.stderr].filter((s) => s.length > 0).join("\n");
    return { passed: result.code === 0, output: truncateOutput(combined, this.maxOutputChars) };
  }
}

/**
 * Default `RunFn`: a promisified `execFile`. Resolves (never rejects) with a
 * normalized `RunResult` so the verifier's pass/fail logic is the single source
 * of truth. `execFile` reports a non-zero exit as a numeric `error.code`; a
 * spawn failure as a string code (e.g. `ENOENT`); a timeout via SIGTERM with a
 * null code — only a numeric 0 is a pass, everything else is a fail.
 */
/** Default cap (16 MB) on a single captured stream before a run is failed as truncated. */
export const DEFAULT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/**
 * Map an `execFile` callback result to an exit code, or `null` = fail. Pure +
 * exported so the verdict logic is unit-tested in isolation. The exit code is the
 * verdict:
 *  - clean callback (no error)             → 0 (pass)…
 *  - …UNLESS a stream already reached `maxBuffer` → null (fail): output was capped,
 *    so we won't trust a pass we couldn't fully observe (defends the maxBuffer race
 *    even if Node surfaces no error). Sub-cap truncation from a child's own early
 *    exit stays a pass — exit 0 is still the verdict.
 *  - genuine non-zero exit (numeric `code`) → that code (fail)
 *  - spawn failure / kill / timeout (non-numeric `code`) → null (fail)
 */
export function classifyExitCode(
  error: unknown,
  stdout: string,
  stderr: string,
  maxBuffer: number,
): number | null {
  if (error != null) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "number" ? code : null;
  }
  if (Buffer.byteLength(stdout) >= maxBuffer || Buffer.byteLength(stderr) >= maxBuffer) {
    return null;
  }
  return 0;
}

export const defaultRunFn: RunFn = async (command, args, opts) => {
  // Lazy import: keep verifier.ts free of any EAGER `node:` import so importing the
  // triage barrel doesn't force `node:child_process` to load — it loads only when a
  // CommandVerifier actually runs (always server-side). (The aggregate barrel does
  // already pull `node:crypto` eagerly via cache→contracts/signature, so `web/`
  // consumes the granular `@engine/contracts` / `@engine/cache` subpaths, not this
  // barrel; this lazy import keeps verifier.ts from adding to that node footprint.)
  const maxBuffer = opts.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
  const { execFile } = await import("node:child_process");
  return new Promise<RunResult>((resolve) => {
    try {
      execFile(command, args, { cwd: opts.cwd, timeout: opts.timeoutMs, maxBuffer }, (error, stdout, stderr) => {
        const out = String(stdout ?? "");
        const err = String(stderr ?? "");
        resolve({ code: classifyExitCode(error, out, err, maxBuffer), stdout: out, stderr: err });
      });
    } catch (err) {
      // execFile can throw synchronously on a malformed invocation — still resolve a fail.
      resolve({ code: null, stdout: "", stderr: `spawn error: ${errMessage(err)}` });
    }
  });
};

/* --- adapter + helpers --------------------------------------------------- */

/**
 * Adapt a rich `Verifier` to the engine's boolean hook
 * (`verifier?: (ctx) => Promise<boolean>`). The engine only records pass/fail
 * into `Resolution.verified`; for the full `VerifyOutcome` (including captured
 * `output`), call `verifier.verify()` directly (e.g. the CLI logging a run).
 */
export function toVerifierHook(verifier: Verifier): (ctx: VerifyContext) => Promise<boolean> {
  return async (ctx) => (await verifier.verify(ctx)).passed;
}

/**
 * Bound a captured-output string for storage, keeping the **head and tail** (a
 * test runner prints what it ran at the top and the failure summary at the
 * bottom — both matter) with an elision marker between. Result length ≤ `max`.
 */
export function truncateOutput(s: string, max = 16_000): string {
  if (s.length <= max) return s;
  if (max <= 0) return "";
  const marker = `\n…[output truncated: ${s.length} chars total, showing ${max}]…\n`;
  if (marker.length >= max) return s.slice(0, max);
  const keep = max - marker.length;
  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  return s.slice(0, head) + marker + s.slice(s.length - tail);
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/* --- factory: env-gated live verifier ------------------------------------ */

export interface CreateVerifierOptions {
  env?: NodeJS.ProcessEnv;
  /** Default working dir for the run (the CLI passes its process cwd). */
  cwd?: string;
  /** Injectable process runner (tests). Defaults to the real execFile wrapper. */
  run?: RunFn;
}

/**
 * Build the live verifier from the environment, or null when verification is not
 * enabled. Mirrors `createLLMClient` / `createTraceClient` / `createSeenStore`:
 * the live impl activates ONLY when its env var is present, so an offline/CI run
 * (no `BLOODHOUND_VERIFY`) leaves `Resolution.verified` exactly as before — false
 * unless a verifier actually ran the regression test and it passed. This is the
 * seam that makes `verified` honest in the real run paths (CLI + dashboard),
 * rather than a field nothing ever sets (team verify-lane #3).
 *
 *   BLOODHOUND_VERIFY             truthy (1/true/yes/on) → enable; else null.
 *   BLOODHOUND_VERIFY_CMD         command + base args, whitespace-split
 *                                 (default "npx playwright test"); the paired
 *                                 regression test path is appended as the last arg.
 *   BLOODHOUND_VERIFY_CWD         working dir for the run (default `opts.cwd`).
 *   BLOODHOUND_VERIFY_TIMEOUT_MS  per-run timeout (default CommandVerifier's 120s).
 *
 * Fails closed: a timeout, a non-zero exit, or a spawn error all read as
 * not-verified (see `CommandVerifier` + `classifyExitCode`), so a broken or
 * absent test runner can never manufacture a false `verified:true`.
 */
export function createVerifier(opts: CreateVerifierOptions = {}): Verifier | null {
  // Optional-chain `env` rather than defaulting to `{}`: under Next's augmented
  // `NodeJS.ProcessEnv` (NODE_ENV required) `{}` isn't assignable, and indexing a
  // bare `{}` isn't allowed — `env?.X` works the same under the engine's and the
  // web app's tsconfigs (the web build type-checks this file via `@engine/*`).
  const env = opts.env;
  if (!isEnabledFlag(env?.BLOODHOUND_VERIFY)) return null;

  const spec = (env?.BLOODHOUND_VERIFY_CMD ?? "npx playwright test").trim();
  const tokens = spec.split(/\s+/).filter(Boolean);
  const command = tokens[0];
  if (!command) return null; // BLOODHOUND_VERIFY_CMD blank → misconfigured, treat as disabled
  const baseArgs = tokens.slice(1);

  const timeoutMs = parsePositiveInt(env?.BLOODHOUND_VERIFY_TIMEOUT_MS);
  return new CommandVerifier({
    command,
    // Target the regression test the engine paired with this fix.
    args: (ctx) => [...baseArgs, ctx.regressionTest.path],
    cwd: env?.BLOODHOUND_VERIFY_CWD || opts.cwd,
    ...(timeoutMs !== null ? { timeoutMs } : {}),
    run: opts.run,
  });
}

/** Truthy env flag: `1`/`true`/`yes`/`on` (case-insensitive); anything else is off. */
function isEnabledFlag(raw: string | undefined): boolean {
  return raw !== undefined && /^(1|true|yes|on)$/i.test(raw.trim());
}

/** A positive integer from an env string, or null if absent/blank/invalid. */
function parsePositiveInt(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}
