# AGENTS.md — Bloodhound code repo (`21`)

> Shared brain is the sibling **team-brain** repo. Read `../team-brain/context/active.md`
> first, then `../team-brain/AGENTS.md`. This file is repo-local conventions only.

## Commands
- install: `npm ci`
- typecheck: `npm run typecheck`
- test: `npm test` (Vitest, runs offline)

## Layout
- `src/contracts/` — FROZEN hand-off shapes (`Finding`, `Resolution`, `signature`,
  `SeenStore`). Mirror of team-brain `reference/api-contracts.md`. Don't break
  without all-three sign-off + a `decisions.md` entry.
- `src/triage/`, `src/sentry/`, `src/cache/` — the triage & fix engine (Vikash).
- `fixtures/` — sample `Finding` / `Resolution` so teammates aren't blocked.
- `tests/` — Vitest unit/e2e (`*.test.ts`); Playwright regression specs land as
  `*.spec.ts` (written by the engine).

## Rules
- External services (Anthropic, Sentry, browser) are injected behind interfaces
  with `Fake*` impls. Tests must never need network or secrets.
- Live impls read env vars (`ANTHROPIC_API_KEY`, `SENTRY_AUTH_TOKEN`, …) and are
  selected at the edge; the core stays pure and testable.
- Keep CI green: `npm run typecheck && npm test` must pass before every merge.
