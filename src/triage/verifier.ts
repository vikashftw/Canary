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
  opts: { cwd?: string; timeoutMs: number },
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
  private readonly run: RunFn;

  constructor(opts: CommandVerifierOptions) {
    this.command = opts.command;
    const a = opts.args ?? [];
    this.argsFor = typeof a === "function" ? a : () => a;
    this.cwd = opts.cwd;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.maxOutputChars = opts.maxOutputChars ?? 16_000;
    this.run = opts.run ?? defaultRunFn;
  }

  async verify(ctx: VerifyContext): Promise<VerifyOutcome> {
    let result: RunResult;
    try {
      result = await this.run(this.command, this.argsFor(ctx), {
        cwd: this.cwd,
        timeoutMs: this.timeoutMs,
      });
    } catch (err) {
      // An injected RunFn rejected (the default one never does) — report, don't throw.
      return { passed: false, output: truncateOutput(`verifier run error: ${errMessage(err)}`, this.maxOutputChars) };
    }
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
export const defaultRunFn: RunFn = async (command, args, opts) => {
  // Lazy import: this is the only `node:` core dependency in the triage barrel,
  // which `web/` consumes as `@engine`. Deferring it keeps the barrel importable
  // in a browser/edge bundle — the node module loads only when a CommandVerifier
  // actually runs (always server-side).
  const { execFile } = await import("node:child_process");
  return new Promise<RunResult>((resolve) => {
    try {
      execFile(
        command,
        args,
        { cwd: opts.cwd, timeout: opts.timeoutMs, maxBuffer: 16 * 1024 * 1024 },
        (error, stdout, stderr) => {
          let code: number | null;
          if (error == null) code = 0;
          else if (typeof (error as { code?: unknown }).code === "number") code = (error as { code: number }).code;
          else code = null; // spawn failure (string code) or kill/timeout (no code) → fail
          resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
        },
      );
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
