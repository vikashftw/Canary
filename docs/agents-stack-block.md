# Proposed `team-brain/AGENTS.md` — §Stack & commands (Explorer & App, `../21`)

> Paste-ready block for Shashank to drop into `team-brain/AGENTS.md` under
> **## Stack & commands**. This file is just the proposed text — it does NOT
> modify any team-brain file. Covers the Explorer & App track living in `../21`.

```markdown
### Explorer & App (Shashank) — `../21`
- **Stack:** Node + TypeScript (ESM), Express 5.2.1, run via tsx 4.22.4 (no build
  step). Browser explorer on Playwright (Chromium). Sentry via
  `@sentry/node` + `@sentry/browser` 10.59.0. No new prod deps — the Browserbase
  path uses Playwright's built-in CDP connect.
- **Install:** `npm install` (then once: `npx playwright install chromium`).
- **Run the app:** `PORT=3100 npm start` → http://localhost:3100
  (API: `POST /api/cart/add {productId,qty?}`, `GET /api/cart`,
  `POST /api/cart/reset`; every `/api/cart/*` response carries `X-Trace-Id`).
- **Run the explorer:** `npm run explore` (env `APP_URL`, default
  http://localhost:3100) → writes `findings/find_<id>.json` + a screenshot in
  `artifacts/`, prints `TRIGGER_TRIAGE <id>`.
- **Smoke test (CI/stage guard):** `npm test` — boots the app on :3199, runs the
  explorer, asserts a fresh Finding with a 32-hex traceId + non-empty screenshot,
  tears down. Exits non-zero on any failure. No secrets needed.
- **Verify Sentry wiring:** `npm run verify:sentry` — drives a cart action,
  prints the trace id + a manual "search this id in Sentry" instruction.
- **Activate real Sentry:** put the shared `SENTRY_DSN` in `.env`, restart.
- **Activate Browserbase:** put `BROWSERBASE_API_KEY` (+ `BROWSERBASE_PROJECT_ID`)
  in `.env`; `npm run explore` then runs in the cloud browser.
- **Contracts:** emits `Finding` per [[api-contracts]] §1 (frozen). The seam is
  the finding file in `findings/` + the `TRIGGER_TRIAGE <id>` stdout line.
```
