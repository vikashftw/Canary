@../team-brain/context/active.md
@../team-brain/AGENTS.md

# Bloodhound (repo: `21`)

Dual-oracle autonomous QA swarm. This repo holds the code; **team-brain** (sibling
folder) holds the shared brain — read its `context/active.md` first.

## Stack & commands
- TypeScript (ESM, Node ≥ 20), tested with Vitest.
- install: `npm ci`
- typecheck: `npm run typecheck`
- test: `npm test`

## Ownership (see team-brain `context/workstreams.md`)
- **Vikash — Triage & Fix (this code's core):** `src/contracts/` (frozen, shared),
  `src/triage/`, `src/sentry/`, `src/cache/`, plus the reference buggy app.
- Shashank — explorer + demo app (emits `Finding`).
- Prajit — dashboard + memory/persistence + e2e wiring (consumes `Resolution`).

## Conventions (only the non-obvious)
- `src/contracts/` is a **frozen interface** mirroring team-brain
  `reference/api-contracts.md`. Don't change a shape without all-three sign-off +
  a `decisions.md` entry.
- Everything that touches Anthropic or Sentry is **dependency-injected** behind an
  interface with a `Fake*` impl, so tests + CI run offline. Live impls activate
  only when the relevant env vars are present.
