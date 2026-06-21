# Bloodhound — Explorer & App

This is Bloodhound's **Explorer & App** track: a tiny checkout app with a
**server-computed, SILENT total bug** (the cart sums unit prices and ignores
quantity, so 2× a $10 item rings up as $10 — no error, no exception, tests and
Sentry stay green) paired with a **browser explorer** whose oracle is an
**explicit invariant** — `cart total === sum(line item lineTotals)`. The
explorer drives the app like a user, checks that invariant, and when it's
violated emits a `Finding` JSON that carries the **Sentry trace id** for the
exact backend interaction that produced the wrong number. That trace id is what
lets downstream triage pull the full trace from Sentry and fix the bug. The
load-bearing trace id is stamped on the `X-Trace-Id` response header and is a
**real 32-hex id even with no Sentry DSN configured**, so the pipeline works
offline and "lights up" the moment a real DSN is added.

## Data flow

```
  browser action            app (Express + Sentry)              explorer (Playwright)            triage (Vikash)
  ──────────────            ──────────────────────              ─────────────────────            ───────────────
  reset → add p1 ──────►  computeTotal() returns the      ──►  read X-Trace-Id off the      ──►  pull the trace
  → add p1                 BUGGY total ($10, not $20)           same /api/cart response;          from Sentry
                           AND stamps a Sentry trace id         check invariant                   by traceId,
                           on X-Trace-Id (real 32-hex                │                             root-cause +
                           even with no DSN)                         │ total !== sum(lineTotals)   fix the bug
                                                                     ▼
                                                       write findings/find_<id>.json
                                                       + screenshot in artifacts/
                                                                     │
                                                                     ▼
                                                       print  TRIGGER_TRIAGE <id>   ───────────────┘
```

The seam to the rest of the system is exactly two things: the **finding file**
in `findings/` and the **`TRIGGER_TRIAGE <id>`** line on stdout. Everything
downstream keys off the `traceId` inside the finding.

## Run it

```bash
npm install                       # once
npx playwright install chromium   # once (browser binary for the explorer)

# Terminal 1 — the app (use 3100; 3000 is often taken):
PORT=3100 npm start               # → http://localhost:3100

# Terminal 2 — the explorer (defaults to APP_URL=http://localhost:3100):
npm run explore                   # → writes findings/find_<id>.json + artifacts/<id>.png
```

API surface (every `/api/cart/*` response carries `X-Trace-Id`):
`POST /api/cart/add {productId, qty?}` · `GET /api/cart` · `POST /api/cart/reset`.
Catalog: `p1` Widget $10, `p2` Gadget $25, `p3` Sticker $3.

### ~45-second demo script

1. **Show it's green.** `npm test` → passes (boots the app, runs the explorer,
   asserts a real Finding, tears down). Tests pass. If a DSN is set,
   `npm run verify:sentry` shows the Sentry side is live too.
2. **Open the app.** Browse to http://localhost:3100, click **Add to cart** on
   Widget twice. The cart shows **Total: $10** — visibly wrong for 2× $10, but
   nothing errors. This is the silent bug.
3. **Run the explorer.** `npm run explore`. Watch it print the declared
   invariant, drive reset → add p1 → add p1, read the wrong total + the
   `X-Trace-Id`, and emit a Finding.
4. **Show the catch.** Open the freshly written `findings/find_<id>.json` and the
   matching `artifacts/<id>.png` screenshot. Point at `traceId`, `expected`
   (`$20`), `observed` (`$10`).
5. **Narrate:** *"Tests green, Sentry green, app silently wrong — and we caught
   it anyway, with the exact Sentry trace id triage needs to pull the trace and
   fix it."*

## Activation steps (the only manual bits)

The whole pipeline runs with an **empty `.env`** (local Chromium, no-op Sentry,
real trace ids). Two optional steps make it "real":

**(a) Real Sentry**

```bash
# put the shared project DSN in .env:
echo 'SENTRY_DSN=<shared-dsn>' >> .env     # (see team-brain api-contracts § Shared infra)
PORT=3100 npm start                        # restart so the app picks up the DSN
npm run verify:sentry                      # drives a cart action, prints the trace id
# → then open Sentry and search the printed trace id to confirm the transaction uploaded.
```

(We can't confirm the upload programmatically without Sentry API read
credentials — `verify:sentry` does everything it can automatically and hands you
an honest copy-paste manual check for the last mile.)

**(b) Browserbase (cloud browser for the explorer)**

```bash
# put your key (+ project id) in .env:
echo 'BROWSERBASE_API_KEY=<key>'        >> .env
echo 'BROWSERBASE_PROJECT_ID=<project>' >> .env
npm run explore                          # now runs in the remote Browserbase browser
```

With `BROWSERBASE_API_KEY` set, `src/explorer/browser.ts` connects to Browserbase
over Playwright's built-in CDP (`chromium.connectOverCDP`) instead of launching
local Chromium — no other change, and the same `Finding` is emitted. Unset, it
stays on local Chromium (the default, smoke-tested path).

## Environment variables

| Var | Default | Purpose |
| --- | --- | --- |
| `SENTRY_DSN` | _(empty)_ | Sentry project DSN for `@sentry/node` + `@sentry/browser`. Empty ⇒ SDK is a harmless no-op; `X-Trace-Id` is still a real 32-hex id. |
| `PORT` | `3100` | Port the Express app listens on. Use **3100** locally (3000 is often taken). |
| `APP_URL` | `http://localhost:3100` | Where `npm run explore` / `npm run verify:sentry` point. Match it to `PORT`. |
| `BROWSERBASE_API_KEY` | _(empty)_ | Set ⇒ explorer runs in a remote Browserbase browser. Unset ⇒ local Chromium. |
| `BROWSERBASE_PROJECT_ID` | _(empty)_ | Browserbase project id, paired with the API key to build the CDP endpoint. |
| `BROWSERBASE_CONNECT_URL` | _(empty)_ | Optional pre-minted Browserbase CDP/WS endpoint; if set it's used verbatim, else the URL is synthesized from key + project id. |

See `.env.example` for the same list with inline comments.

## Contracts

The cross-team hand-off shapes are frozen in
[`../team-brain/reference/api-contracts.md`](../team-brain/reference/api-contracts.md):
**§1 `Finding`** (detection → triage — what this explorer emits) and
**§2 `Resolution`** (triage → dashboard — what Vikash produces).

Seams this track owns:
- **Findings** are written to `findings/find_<id>.json` (one file per run).
- **Screenshots** are written to `artifacts/<id>.png`; the finding's
  `screenshotPath` is the repo-relative path to it.
- **The trigger** is that finding file *plus* the `TRIGGER_TRIAGE <id>` line on
  stdout — downstream triage watches `findings/` and keys off the finding's
  `traceId`.

Stable sample shapes for teammates building against the contract now live in
[`samples/`](samples/): `finding.sample.json` (a real emitted Finding) and
`resolution.sample.json` (a sample Resolution with a matching `findingId`).

## Troubleshooting

- **Port 3000 occupied / `EADDRINUSE`.** Don't fight it — use `PORT=3100 npm start`
  (and keep `APP_URL=http://localhost:3100`). The smoke test (`npm test`) uses a
  separate dedicated port (3199) and kills only the process it starts.
- **`browserType.launch: Executable doesn't exist`.** Run
  `npx playwright install chromium` once.
- **No Finding emitted, explorer exits 0.** That means the invariant held — i.e.
  the bug was fixed (`computeTotal` now sums `lineTotal`). Expected behavior: the
  explorer only writes a Finding on a real violation.

## Layout

```
src/
  instrument.ts        Sentry init (no-op without a DSN); imported first
  server.ts            Express app + /api/cart routes + X-Trace-Id header
  cart.ts              catalog + cart; computeTotal() is the seeded silent bug
  trace.ts             per-request 32-hex trace id + getTraceId()
  page.ts              the single served HTML page (explorer hooks baked in)
  verify-sentry.ts     drives a cart action, prints the trace id + manual check
  explorer/
    run.ts             declares the invariant, drives the repro, emits a Finding
    finding.ts         frozen Finding schema + writer
    browser.ts         local Chromium ↔ Browserbase (CDP) seam
  test/
    smoke.ts           boots app → explorer → asserts Finding → tears down
samples/               stable fixtures for teammates (finding + resolution)
docs/                  agents-stack-block.md (paste-into-team-brain stack block)
findings/  artifacts/  run output (gitignored except .gitkeep)
```
