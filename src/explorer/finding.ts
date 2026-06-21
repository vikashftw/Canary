/**
 * The `Finding` — deliverable D, and the integration contract between this
 * browser explorer and the downstream triage + dashboard slices.
 *
 * The field names/types below are FROZEN. Triage watches the `findings/` dir
 * and parses this exact shape; the dashboard renders it. Do NOT rename fields
 * or add required ones — additive optional fields only, if ever.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface Finding {
  /** "find_" + uuid. */
  id: string;
  /** ISO-8601 instant the finding was emitted. */
  timestamp: string;
  /** Which agent produced it. */
  source: 'browser-agent';
  /** 32-hex Sentry trace id for the interaction that exposed the bug. */
  traceId: string;
  /** Product area. */
  area: string;
  /** Human description of what the invariant says SHOULD be true. */
  expected: string;
  /** Human description of what was actually observed (the violation). */
  observed: string;
  /** Ordered, replayable steps that reproduce the issue. */
  reproSteps: string[];
  /** RELATIVE path (from repo root) to the full-page screenshot. */
  screenshotPath: string;
  /** Triage priority hint. */
  severityHint: 'low' | 'medium' | 'high';
}

/** Repo root = two levels up from this file (src/explorer -> src -> 21/). */
export const REPO_ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..', '..');
export const FINDINGS_DIR = join(REPO_ROOT, 'findings');
export const ARTIFACTS_DIR = join(REPO_ROOT, 'artifacts');

/** Generate a fresh finding id: `find_<uuid>`. */
export function newFindingId(): string {
  return `find_${randomUUID()}`;
}

/**
 * Persist a Finding to `findings/<id>.json`.
 *
 * Writing this file IS the integration seam: triage watches `findings/` and
 * picks the finding up from disk. Returns the absolute path written.
 */
export function writeFinding(finding: Finding): string {
  mkdirSync(FINDINGS_DIR, { recursive: true });
  const outPath = join(FINDINGS_DIR, `${finding.id}.json`);
  writeFileSync(outPath, JSON.stringify(finding, null, 2) + '\n', 'utf8');
  return outPath;
}
