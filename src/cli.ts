#!/usr/bin/env node
/**
 * Bloodhound triage CLI — the engine's subprocess entrypoint.
 *
 *   npx tsx src/cli.ts <finding.json> [--write] [--out <dir>]
 *   cat finding.json | npx tsx src/cli.ts --stdin
 *
 * Reads a `Finding` (JSON), runs the triage engine, prints the `Resolution` JSON
 * to stdout (exit 0). This is how the dashboard or a Band.ai adapter invokes
 * triage — pure JSON in, pure JSON out (codeband's shell-out-to-CLI pattern).
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { isFinding, type Finding } from "./contracts/index";
import { createTraceClient } from "./sentry/index";
import { createLLMClient } from "./triage/llm";
import { triage, type TriageDeps } from "./triage/engine";
import { createSeenStore } from "./memory/seen-store";
import { createVerifier, toVerifierHook } from "./triage/verifier";

const USAGE = `bloodhound-triage — run triage on a Finding

Usage:
  bloodhound-triage <finding.json> [--write] [--out <dir>]
  bloodhound-triage --stdin [--write] [--out <dir>]

Options:
  --write        persist the regression test + Resolution to disk
  --out <dir>    base dir for the written Resolution (default: .bloodhound)
  -h, --help     show this help

Output: the Resolution as JSON on stdout.
`;

export interface CliOptions {
  /** Inject engine deps (tests / custom wiring). Default: built from env. */
  deps?: TriageDeps;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  readFileFn?: (path: string) => string;
  stdinReadFn?: () => string;
  writeFileFn?: (path: string, data: string) => void;
  mkdirFn?: (path: string) => void;
}

export interface CliOutcome {
  code: number;
  stdout: string;
  stderr: string;
}

interface ParsedArgs {
  input?: string;
  stdin: boolean;
  write: boolean;
  outDir: string;
  help: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = { stdin: false, write: false, outDir: ".bloodhound", help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--stdin") args.stdin = true;
    else if (a === "--write") args.write = true;
    else if (a === "--out") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) args.outDir = next, i++;
    }
    else if (a === "-h" || a === "--help") args.help = true;
    else if (a && !a.startsWith("-")) args.input ??= a;
  }
  return args;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** True if `target` is inside (or equal to) `base` — guards against path traversal. */
function contained(base: string, target: string): boolean {
  return target === base || target.startsWith(base + sep);
}

export async function runTriageCli(argv: string[], opts: CliOptions = {}): Promise<CliOutcome> {
  const args = parseArgs(argv);
  if (args.help) return { code: 0, stdout: USAGE, stderr: "" };
  if (!args.input && !args.stdin) return { code: 2, stdout: "", stderr: USAGE };

  const cwd = opts.cwd ?? process.cwd();
  const readFileFn = opts.readFileFn ?? ((p: string) => readFileSync(p, "utf8"));
  const stdinReadFn = opts.stdinReadFn ?? (() => readFileSync(0, "utf8")); // fd 0 — portable

  let raw: string;
  try {
    raw = args.stdin ? stdinReadFn() : readFileFn(resolve(cwd, args.input!));
  } catch (e) {
    return { code: 1, stdout: "", stderr: `cannot read finding: ${msg(e)}` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return { code: 1, stdout: "", stderr: `invalid JSON: ${msg(e)}` };
  }
  if (!isFinding(parsed)) {
    return { code: 1, stdout: "", stderr: "input is not a valid Finding (see contracts)" };
  }

  const deps = opts.deps ?? (await buildDeps(opts.env ?? process.env, cwd));
  try {
    const result = await triage(parsed as Finding, deps);

    if (result.kind === "duplicate") {
      const out = { kind: "duplicate", findingId: result.findingId, signature: result.signature };
      return { code: 0, stdout: JSON.stringify(out, null, 2) + "\n", stderr: "" };
    }

    if (args.write) {
      const writeFileFn = opts.writeFileFn ?? ((p: string, d: string) => writeFileSync(p, d));
      const mkdirFn = opts.mkdirFn ?? ((p: string) => void mkdirSync(p, { recursive: true }));
      const cwdBase = resolve(cwd);
      const outBase = resolve(cwd, args.outDir);
      try {
        if (result.regressionTest) {
          // Contain inside the project — never let a derived test path escape via "..".
          const testPath = resolve(cwd, result.regressionTest.path);
          if (!contained(cwdBase, testPath)) {
            return { code: 1, stdout: "", stderr: "refusing to write a regression test outside the project" };
          }
          mkdirFn(dirname(testPath));
          writeFileFn(testPath, result.regressionTest.content);
        }
        // findingId is attacker-controlled (the contract only checks it's a string),
        // so sanitize to a basename + safe charset before using it as a filename.
        const safeId = basename(result.resolution.findingId).replace(/[^a-zA-Z0-9._-]/g, "_") || "finding";
        const resPath = resolve(outBase, `${safeId}.resolution.json`);
        if (!contained(outBase, resPath)) {
          return { code: 1, stdout: "", stderr: "refusing to write the Resolution outside the out dir" };
        }
        mkdirFn(dirname(resPath));
        writeFileFn(resPath, JSON.stringify(result.resolution, null, 2) + "\n");
      } catch (e) {
        return { code: 1, stdout: "", stderr: `write failed: ${msg(e)}` };
      }
    }

    return { code: 0, stdout: JSON.stringify(result.resolution, null, 2) + "\n", stderr: "" };
  } finally {
    // Best-effort teardown of a seen-store WE built (release a live Redis client)
    // so an in-process caller of runTriageCli doesn't leak a handle / keep the event
    // loop alive. No-op until the memory layer's store exposes close() (flagged for
    // Prajit); the CLI's own process.exit already covers the subprocess path.
    if (!opts.deps) {
      const closeable = deps.seen as { close?: () => Promise<void> };
      if (typeof closeable.close === "function") await closeable.close().catch(() => {});
    }
  }
}

export async function buildDeps(
  env: NodeJS.ProcessEnv,
  cwd: string = process.cwd(),
): Promise<TriageDeps> {
  // Verification is env-gated (BLOODHOUND_VERIFY) and OFF by default, so the
  // offline/CI/demo-spine run path is unchanged (verified:false unless proven).
  // When enabled, the engine runs the paired regression test and
  // `Resolution.verified` reflects the REAL pass/fail — closing the "verified is
  // cosmetic" seam (team verify-lane #3). Runs from `cwd` by default so a
  // repo-relative test path (and a repo-root Playwright config) resolve.
  const verifier = createVerifier({ env, cwd });
  return {
    traceClient: createTraceClient({ env }),
    llm: createLLMClient({ env }),
    // Live cross-run dedup when REDIS_URL is reachable (Prajit's memory layer),
    // else the in-memory fallback. Output is identical offline/CI; on a live-Redis
    // host this opens a connection — runTriageCli closes it (see the finally).
    seen: await createSeenStore({ env }),
    ...(verifier ? { verifier: toVerifierHook(verifier) } : {}),
  };
}

// Run as a script (but not when imported by tests).
const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  runTriageCli(process.argv.slice(2))
    .then((r) => {
      if (r.stdout) process.stdout.write(r.stdout);
      if (r.stderr) process.stderr.write(r.stderr.endsWith("\n") ? r.stderr : r.stderr + "\n");
      process.exit(r.code);
    })
    .catch((e) => {
      process.stderr.write(`fatal: ${e instanceof Error ? e.message : String(e)}\n`);
      process.exit(1);
    });
}
