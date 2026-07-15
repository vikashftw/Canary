# Canary

**A dual-oracle autonomous QA agent: it drives a real app like a chaos-user, catches bugs that never throw an exception, root-causes them against a correlated Sentry trace, and writes the regression test that locks the fix in.**

Status: Hackathon project (built at the UC Berkeley AI Hackathon 2026, June 20-21 2026; a `demo/autonomy` extension continued for a second day). Not deployed; no production usage.

> **Naming note (for the repo owner):** this repository is named `Canary` on GitHub, but `main` still titles the project **Bloodhound** everywhere (README, `package.json`, `AGENTS.md`, `CLAUDE.md`, the `.bloodhound/` runtime findings directory). Git history shows a full rename commit, `Rename project Bloodhound -> Canary` (`5679fcb`), sitting on the unmerged branch `origin/rename/canary`, so the rename was started but never landed on `main`. This README documents the project as **Canary** (the current repo name and the evidently-intended final name) and calls out `Bloodhound` where it still appears in code, so a reader isn't confused by the mismatch. Merging (or reviving) `rename/canary` would resolve this for good, flagged in the PR body.

## The problem

Two failure modes slip past a normal test + monitoring setup:

1. **Silent logic/UI bugs.** Nothing throws, no error hits Sentry, CI stays green. The code just computes the wrong answer (e.g. a cart total that doesn't match the sum of its line items). Nobody notices until a user or a support ticket does.
2. **Slow triage.** When something *does* throw, someone still has to read the stack trace, find the correlated request, guess the root cause, write a fix, and remember to write a regression test so it doesn't come back.

Canary is built around one specific, deliberately narrow demonstration of both: a seeded checkout app where the server computes an order total by summing each line's unit price once, ignoring quantity, so two `$26` seats silently total `$26` instead of `$52`. Per-line math is correct; only the rolled-up total is wrong. That's the invariant violation the whole pipeline below exists to catch, explain, and fix.

## Core functionality

- **Two oracles, one hand-off shape.** A Sentry SDK catches what *throws*. A headless-browser agent catches what's *silently wrong*, by declaring an invariant up front (`cart.total === sum(line.lineTotal)`), driving the app, and comparing observed vs. expected. Both funnel into the same frozen `Finding` contract.
- **Deterministic exploration, not fuzzing.** The browser explorer walks a small, ordered `products x quantities` matrix and asserts the invariant against the **server's own JSON response** (never the DOM) for each combination, so the demo always finds the same first violation and the oracle can never be fooled by a rendering glitch.
- **Trace correlation.** Every cart computation runs inside a named Sentry span (`checkout.compute_total`) carrying `cart.computed_total`, `cart.sum_line_totals`, and `cart.invariant_ok` as span attributes (the unprefixed names appear in the accompanying breadcrumb data payload). Because nothing throws, this span is the *only* durable evidence of the bug; triage pulls it by `traceId` to correlate the browser symptom with the backend cause.
- **A reasoning log inside Sentry.** The explorer's expect -> act -> observe trail is written as typed Sentry breadcrumbs (`EXPECT` / `ACTION` / `OBSERVED` / `MISMATCH`), and the concluding event is fingerprinted with the same dedup signature as the `Finding`, so the reasoning trail and the filed bug land on one Sentry issue.
- **Triage engine.** Dedup -> pull the trace -> LLM judge (confirm real vs. false positive, with a confidence floor) -> produce a fix -> author a Playwright regression test -> optionally verify it by actually running the test -> `Resolution`.
- **A guaranteed fallback path.** Every fix strategy tries a live LLM first, then falls back to a pre-verified "cached canonical" fix + regression test keyed by the same dedup signature, so a missing API key or a bad model response never breaks the demo spine.
- **Memory as two layers, not one.** Sentry's own issue state machine (`unresolved` / `resolved` / `regressed`) is the durable history and the regression *detector*, no extra infrastructure. Redis sits on top as an index: a `SET` for O(1) dedup and an HNSW vector index for k-NN "have we seen this bug before?" recall. Redis stores pointers only; losing it loses nothing durable.
- **Everything degrades gracefully offline.** Anthropic, Sentry, and Redis are all dependency-injected behind small interfaces with `Fake*` implementations. The full test suite (221 tests, 20 files) runs with no network access and no secrets.

## Architecture

```mermaid
flowchart TB
    subgraph Browser["explorer/ - Playwright/Stagehand"]
        LOOP["loop.ts\n(continuous interval)"]
        RUN["run.ts: runOnce()\nstate-walk matrix"]
        SESSION["browser.ts\nlocal Chromium or\nBrowserbase cloud"]
        BREAD["sentry-breadcrumbs.ts\nreasoning log"]
        LOOP --> RUN
        RUN --> SESSION
        RUN --> BREAD
    end

    subgraph WebApp["web/ - Next.js checkout + dashboard"]
        CART["/api/checkout/*\nin-memory cart\nseeded total bug (togglable)"]
        FINDAPI["/api/checkout/findings\nFinding hand-off seam"]
        RUNAPI["/api/run\nlive dashboard driver"]
        WEBHOOK["/api/sentry-webhook\nSentry-triggered run"]
        DASH["Dashboard (React)\nstepper + panels, driven\nby run-machine.ts"]
    end

    subgraph Engine["src/ - the triage and fix engine (root package)"]
        CONTRACTS["contracts/\nFinding + Resolution\n(frozen, shared)"]
        TRIAGE["triage/engine.ts\ndedup -> judge -> fix -> test -> verify"]
        JUDGE["triage/judge.ts\nLLM confirm + root-cause"]
        FIXER["triage/fixer.ts\nlive LLM fix strategy"]
        CACHE["cache/canonical.ts\nverified fallback fix + test"]
        REGRESSION["triage/regression.ts\nauthor Playwright spec"]
        VERIFIER["triage/verifier.ts\nrun the test, flip verified"]
        CLI["cli.ts\nFinding JSON in ->\nResolution JSON out"]
    end

    subgraph SentryEx["Sentry (external)"]
        SPAN["checkout.compute_total span\n+ invariant attributes"]
        ISSUE["Issue state machine\nunresolved/resolved/regressed"]
        TRACEAPI["events-trace API"]
    end

    subgraph Memory["src/memory/ - Redis (optional, live iff reachable)"]
        SEEN["RedisSeenStore\nSET dedup"]
        VEC["RedisVectorIndex\nHNSW k-NN recall"]
        FSTORE["SentryFindingStore\nread/write issues"]
    end

    subgraph LLM["Anthropic (optional, live iff key set)"]
        CLAUDE["Claude (Opus)\njudge / fixer / regression author"]
    end

    RUN -->|"POST Finding"| FINDAPI
    CART --> SPAN
    RUN -->|"reads cart JSON, incl. traceId"| CART
    FINDAPI --> RUNAPI
    WEBHOOK --> RUNAPI
    RUNAPI --> TRIAGE
    CLI --> TRIAGE
    TRIAGE --> CONTRACTS
    TRIAGE --> JUDGE
    TRIAGE --> FIXER
    TRIAGE --> CACHE
    TRIAGE --> REGRESSION
    TRIAGE --> VERIFIER
    JUDGE --> CLAUDE
    FIXER --> CLAUDE
    REGRESSION --> CLAUDE
    TRIAGE -->|"getTrace(traceId)"| TRACEAPI
    TRACEAPI --> SPAN
    TRIAGE --> SEEN
    TRIAGE --> VEC
    TRIAGE --> FSTORE
    FSTORE --> ISSUE
    VERIFIER -->|"runs the regression test\nagainst a live app"| SESSION
    RUNAPI --> DASH
    BREAD --> ISSUE
```

**Uncertainty note:** the `src/memory/` Redis + Sentry-as-database layer and the `explorer/` Stagehand-driven live agent are wired to be called from the CLI/dashboard seam (`src/cli.ts`, `web/src/app/api/run/route.ts`), but I did not find a single process that runs `explorer/loop.ts` and the web dashboard together in one command; they're started separately (see Usage below). The `band/` Python adapter visible on `origin/vikash/band-integration` (an orchestrator-facing CLI wrapper) is **not merged into `main`** and is out of scope for this diagram.

## Browser QA execution lifecycle

How one exploration pass (`explorer/run.ts: runOnce()`) turns into a filed, correlated bug report.

```mermaid
flowchart TD
    A["loop.ts fires runOnce()\non an interval"] --> B["reasoning.expect\ncart.total == sum(lineTotals)"]
    B --> C["getBrowserSession()\nlocal headless, or\nBrowserbase cloud"]
    C --> D["GET /checkout\n(loads the UI so a cloud\nreplay isn't blank)"]
    D --> E["For each (productId, qty)\nin the deterministic matrix:"]
    E --> F["POST /api/checkout/reset,\nthen /add (productId, qty)"]
    F --> G["GET /api/checkout/cart\n(server-authoritative read,\nnever the DOM)"]
    G --> H{"expectedTotal\n(sum of lineTotal)\n== cart.total ?"}
    H -->|"holds"| I["reasoning.ok(...)\nadvance to next (product, qty)"]
    I --> E
    H -->|"violated\n(first hit wins)"| J["reasoning.observed / mismatch;\nbreak out of the matrix walk"]
    E -->|"matrix exhausted,\nno violation"| K["reasoning.conclude\n(invariant holds, no Finding)"]
    K --> L["return null to loop.ts\n(no TRIGGER_TRIAGE)"]
    J --> M["replay the UI clicks for\nthat combo (evidence only)\n+ screenshot()"]
    M --> N["build a Finding record:\nexpected, observed,\nreproSteps, traceId"]
    N --> O["POST /api/checkout/findings\n(best-effort)"]
    N --> P["mirror to disk:\nfindings directory / id.json"]
    O --> Q["reasoning.conclude(...),\nfingerprinted with\nsignature(finding)"]
    P --> Q
    Q --> R["print TRIGGER_TRIAGE id;\nreturn findingId to loop.ts"]
    L --> S["browser.close()\n(finalizes the Browserbase\nreplay when cloud)"]
    R --> S
```

Two details worth calling out because they're the kind of thing that only shows up from reading the code, not the pitch:

- **The oracle reads the server response, not the DOM.** UI clicks only happen *after* a violation is already proven via the API, purely to make the recorded replay show the real interaction. This means the browser-agent oracle can't be fooled by a CSS/rendering bug that happens to display the right number.
- **Browserbase context reuse is load-bearing.** `explorer/browser.ts` deliberately reuses `browser.contexts()[0]` / `context.pages()[0]` instead of calling `newContext()`, because Browserbase records whatever context/page the session already has when you connect: creating a fresh one drives a page the recorder isn't watching, producing a blank replay video. This is documented in the source as a bug the team actually hit.

## Invariant-detection and trace-correlation flow

How a *silent* (no-throw) bug still leaves a trail that triage can root-cause.

```mermaid
flowchart LR
    A["Browser oracle declares\nthe invariant up front:\ncart.total == sum(lineTotal)"] --> B["Drive the app;\nread cart.total from\nthe SERVER response"]
    B --> C{"observed == expected?"}
    C -->|yes| D["No Finding.\nSentry stays quiet."]
    C -->|"no, silent violation"| E["Finding filed:\nexpected, observed,\nreproSteps, traceId"]

    subgraph Backend["Same request, backend side"]
        F["computeTotal() runs\ninside a named Sentry span\ncheckout.compute_total"]
        F --> G["span attributes:\ncomputed_total,\nsum_line_totals,\ninvariant_ok=false"]
        G --> H["Sentry.logger.warn\nbh.checkout.invariant_mismatch"]
    end

    E -->|"traceId correlates\nbrowser symptom to\nbackend cause"| I["Triage pulls the trace\nby traceId (events-trace API)"]
    F -.->|"same traceId"| I
    I --> J["LLM judge reads the\nspan attributes + Finding,\nconfirms real vs. false-positive"]
    J --> K["Root cause: computeTotal\nsums unitPrice once,\nnot unitPrice times qty"]
```

The key idea: because nothing throws, the *only* evidence a silent bug ever produces is span data. `computeTotal` therefore emits both the (wrong) computed total and the invariant target on the same span, specifically so a trace reader (human or LLM judge) can see `computed_total=26` next to `sum_line_totals=52` and immediately understand what broke, rather than staring at an opaque "POST 42ms" transaction.

## Finding-to-regression workflow

What happens once a `Finding` reaches the triage engine (`src/triage/engine.ts`).

```mermaid
flowchart TD
    START["Finding arrives\n(via CLI, /api/run, or webhook)"] --> DEDUP{"seen(signature)?"}
    DEDUP -->|yes| DUP["Return: duplicate\n(skip, already worked)"]
    DEDUP -->|no| TRACE["Pull the correlated\nSentry trace by traceId\n(null if unavailable, non-fatal)"]
    TRACE --> JUDGE{"LLM available?"}
    JUDGE -->|yes| JCALL["judge(finding, trace, llm)\n-> confirmed / falsePositive / rootCause / confidence"]
    JUDGE -->|no| CACHECHECK
    JCALL --> CACHECHECK{"cached canonical\nentry for this\nsignature?"}
    CACHECHECK -->|"judged false-positive\nAND no cached entry"| REJECT["Resolution:\nrejected-false-positive"]
    CACHECHECK -->|"confirmed by judge\n(above confidence threshold)\nOR a cached entry exists"| FIXCHAIN["Fix strategy chain:\n1) live LLM fix (if available)\n2) cached canonical fix (fallback)"]
    CACHECHECK -->|neither| NOHUMAN1["Resolution: needs-human\n(can't safely auto-fix)"]
    FIXCHAIN --> STRATEGY{"which strategy won?"}
    STRATEGY -->|"seer-handoff\n(opt-in, no local diff)"| SEER["Resolution: needs-human\n+ regression test as repro\n+ hand-off note"]
    STRATEGY -->|"live-llm or\ncached-canonical"| REGEN["Author/select the\nregression test\n(LLM-authored, or the\npaired cached test)"]
    REGEN --> HASTEST{"test produced?"}
    HASTEST -->|no| NOHUMAN2["Resolution: needs-human\n(fix exists, no test yet)"]
    HASTEST -->|yes| VERIFY{"verifier configured?\n(BLOODHOUND_VERIFY=1)"}
    VERIFY -->|yes| RUNTEST["Run the regression test\nagainst a live app instance"]
    RUNTEST --> RESOLVED["Resolution: fixed\nverified true/false\nper the actual run"]
    VERIFY -->|no| RESOLVED2["Resolution: fixed\nverified = false\n(not yet proven)"]
    RESOLVED --> REMEMBER["remember(signature)\n(future duplicates skip)"]
    RESOLVED2 --> REMEMBER
    SEER --> REMEMBER
    NOHUMAN1 --> REMEMBER
    NOHUMAN2 --> REMEMBER
    REJECT --> REMEMBER
```

Notable engineering decisions visible in this path:

- **A low-confidence LLM confirmation is not trusted alone.** `judgeConfirms` requires `judgment.confidence >= confidenceThreshold` (default `0.5`); below that, the engine falls through to the cached entry or `needs-human` rather than auto-fixing on a shaky judgment.
- **A cached entry can override a false-positive judgment.** It's treated as curated ground truth for a known bug, so a judge mistake doesn't suppress a real, already-verified fix.
- **The fix and the diff both apply.** `Resolution.fixDiff` carries the unified diff inline (so the dashboard and the Sentry payload have it without a disk read) *and* the same diff is applied to the working tree, an explicit artifact-location decision recorded in the code comments.

## Key technical decisions

- **Dependency injection over every external call.** Anthropic, Sentry (trace pull + issue store), and Redis are each behind a small interface (`LLMClient`, `TraceClient`, `FindingStore`, `SeenStore`, `VectorIndex`) with a `Fake*` implementation. Live implementations activate only when the relevant env var is present and (for Redis) actually reachable, probed with a short timeout, not just "is the URL set". This is what lets 221 tests run in CI with zero secrets and zero daemons.
- **"Live best-effort, cached guaranteed."** Every stage that can call an LLM has a deterministic, pre-verified fallback keyed by the same dedup signature, so a missing API key, a rate limit, or a bad model response degrades the demo instead of breaking it.
- **The dedup signature deliberately excludes `rootCause`.** `signature()` hashes only detection-time fields (`area`, normalized `expected`/`observed`, `reproSteps`), never the triage-produced root cause, because hashing on something triage computes *after* dedup would be circular.
- **Redis is a pointer index, never the record of truth.** The vector index stores `{findingId, signature, issueId}` plus the embedding, never the Finding or Resolution content. Sentry's issue is the durable record; losing Redis means re-indexing, not data loss.
- **A pooled, shared Redis connection.** `sharedRedis()` memoizes one connected client per URL so repeated per-request callers (e.g. the dashboard's "Run demo" button) reuse a connection instead of leaking a new one each call, a real regression the team fixed mid-hackathon (`fix(memory): pool the Redis client so createSeenStore can't leak per call`).
- **Regression PREVENTION vs. regression DETECTION are two different mechanisms, on purpose.** Prevention is a Playwright test authored per fix (`triage/regression.ts`). Detection is Sentry's own issue lifecycle (`unresolved -> resolved -> regressed`): if a fixed bug's fingerprint fires again, Sentry flips the issue state and the dashboard reads that, with no bespoke tracking of its own.

## Setup

Requires Node >= 20.

```bash
# Root package: the triage & fix engine + frozen contracts
npm ci
npm run typecheck
npm test              # 221 tests, fully offline - no keys required

# Web app: checkout demo + dashboard
cd web
npm install
cp .env.example .env.local   # fill in real values, see below
npm run dev                  # http://localhost:3000

# Browser explorer (separate process)
cd explorer
npm install
```

Environment variables (all optional, every integration falls back to an offline `Fake*` implementation when unset):

| Variable | Used for | Fallback when unset |
|---|---|---|
| `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN` | web app error/trace reporting | Sentry SDK is inert |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` | triage pulls a live trace by id | `FakeTraceClient` seeded from `fixtures/traces/` |
| `ANTHROPIC_API_KEY` | judge / fix / regression-test authoring (`claude-opus-4-8`) | engine uses the cached canonical fix + test only |
| `REDIS_URL` | cross-run dedup + vector recall | `InMemorySeenStore` (resets per process) |
| `BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID` | explorer drives a recorded cloud browser | local headless Chromium |
| `APP_URL` | which checkout instance the explorer/verifier drives | `http://localhost:3000` |
| `BLOODHOUND_VERIFY`, `BLOODHOUND_VERIFY_CMD` | actually run the regression test and set `Resolution.verified` truthfully | `verified` stays `false` (unproven) |

**PLACEHOLDER values only.** Do not put real tokens in `.env.local`; the tracked example ships variable names only, and `.env.local` is gitignored.

## Usage

```bash
# Run triage on one Finding, print the Resolution:
npx tsx src/cli.ts fixtures/sample-finding.json

# Or from stdin, and persist the regression test + Resolution to disk:
cat fixtures/sample-finding.json | npx tsx src/cli.ts --stdin --write

# Run one exploration pass against a running checkout app:
cd explorer && APP_URL=http://localhost:3000 npx tsx run.ts

# Run the explorer continuously (the "long-horizon autonomous agent" mode):
cd explorer && npx tsx loop.ts   # EXPLORER_LOOP_MS to override the interval
```

`web/src/app/api/run/route.ts` is the seam the dashboard's "Run" button calls; it wires a real `Finding` (posted by the explorer, or the seeded fixture) through the real triage engine and returns a `Resolution` the UI renders live, phase by phase, via `run-machine.ts`.

## Testing

```bash
npm run typecheck   # tsc --noEmit, strict mode
npm test            # vitest run
```

Verified locally for this refresh: **20 test files, 221 tests passing, 2 skipped**, `tsc --noEmit` clean, both with no network access and no environment secrets set, matching the project's stated "tests must never need network or secrets" rule (`AGENTS.md`). Coverage spans the contracts, the triage engine end-to-end, the cache fallback, the Sentry trace client (fake + live-mapping), the memory layer (dedup, similarity, Redis integration paths), the Case-2 anomaly detector, and explorer breadcrumb behavior. The web app has its own path-filtered CI (build + typecheck + lint) but no test suite of its own in this snapshot.

## CI

Three GitHub Actions workflows exist for this project:

- **`CI`** (`.github/workflows/ci.yml`, on `main`): `npm run typecheck && npm test` for the root engine package. Runs on every push/PR to `main`.
- **`Web CI`** (`.github/workflows/web-ci.yml`, on `main`): path-filtered to `web/**`: build, typecheck, lint.
- **`Band CI`**: exists **only** on the unmerged branch `origin/vikash/band-integration` (a Python adapter, `band/`, wrapping the engine for an external agent orchestrator). Not part of `main`; not exercised by default.

## Deployment

No deployment configuration (no Dockerfile, no hosting config, no `homepageUrl` set on the repo) and no live demo link found in the repository or its metadata. This is a local/CI-only project as of this snapshot, flagged as a manual followup below rather than assumed.

## Known limitations

- **One seeded bug drives the guaranteed demo path.** The cached-canonical fallback is keyed to a single dedup signature (the checkout-total bug). The live-LLM path can in principle triage other findings, but the "never fails" spine only covers this one.
- **The checkout app has no durable storage.** Carts live in an in-memory `Map` keyed by a session cookie, scoped to one server process: correct for a demo, not for anything real.
- **Redis is best-effort by design.** A down or unset `REDIS_URL` silently degrades to in-memory dedup and no vector recall: good for demo resilience, but it means cross-run dedup and "have we seen this before" are not guaranteed outside a live Redis.
- **Browserbase cloud mode cannot reach `localhost`.** Driving a cloud browser at a local dev server produces a blank replay; the code detects and warns on this, but it requires a public tunnel to actually use cloud mode against a local app.
- **`Resolution.verified` is not truthful by default.** It's `false` unless the optional verifier is explicitly enabled (`BLOODHOUND_VERIFY=1`) and actually runs the regression test, worth knowing before trusting a `fixed` status at face value.
- **No license file** is present in the repository.
- **The Bloodhound/Canary naming split** described at the top of this document is unresolved on `main`.

## Personal contribution (Prajit Viswanadha)

Per git history (`git shortlog`, `git log --author`), my work on this repository centered on the **dashboard, the memory/persistence layer, and end-to-end wiring**, matching the ownership split recorded in the repo's own `AGENTS.md`/`CLAUDE.md`. Concretely, commits under my name include:

- The memory layer: `RedisSeenStore` + `FindingStore` (Sentry-backed) + vector dedup (`src/memory/`).
- Making Sentry load-bearing: real issues, live-trace deep-links, and the Breadcrumb Reasoning Log that writes the explorer's expect/act/observe trail into the Sentry event.
- Redis Recall: the k-NN "have we seen this bug before?" surfacing the known fix from a prior resolution.
- Root-Cause Pin: writing the judged diagnosis back onto the real Sentry issue.
- The real `/api/run` seam (live triage + live Sentry trace pull + Redis dedup) and the live-driven dashboard state machine.
- Sentry-Triggered Run: a webhook path where Sentry itself can kick off a triage run.
- The second-day `demo/autonomy` extension: a long-horizon continuous-loop framing, the Case-2 seeded-traffic AOV anomaly detector (`web/src/lib/detector.ts`, robust median/MAD z-score with a percent-drop gate), and reframing the Redis layer as a recurrence/novelty index rather than a plain dedup cache.

**A note on git identity, for transparency:** several commits in this history (author string `SSKYAJI <sxy8501@mavs.uta.edu>`) share an email address with commits authored as `Prajit <sxy8501@mavs.uta.edu>`, almost certainly a shared-machine/pairing artifact from the hackathon (a teammate committing from the same environment without updating `git config user.name`), not a misattribution I can fully untangle from history alone. I've attributed work above based on commit *content* (message + diff) matching the ownership table in the repo's own docs, not on author string alone, and flagged this for the repo owner to confirm.

## Team

Built by three people in one weekend, against a set of contracts frozen up front so three workstreams could build in parallel without blocking each other:

| Area | Path |
|---|---|
| Triage & fix engine, Sentry trace client, canonical-fix cache, verify oracle | `src/contracts/`, `src/triage/`, `src/sentry/`, `src/cache/` (**Vikash Mall**) |
| Browser explorer, checkout demo app, dashboard visual redesign | `explorer/`, `web/src/app/checkout/`, `web/src/app/_components/redesign/` (**Shashank (SSKYAJI)**) |
| Dashboard wiring, memory/persistence layer, Sentry-as-database, autonomy loop | `web/src/lib/`, `src/memory/`, `web/src/app/api/run/`, `web/src/app/api/sentry-webhook/` (**Prajit Viswanadha**) |

## License

No `LICENSE` file is present in this repository. Recommended: the repo owner (`vikashftw`) add one; see the PR body for a suggested next step.
