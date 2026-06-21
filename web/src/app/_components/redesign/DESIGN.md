# Bloodhound Dashboard — Design System Handoff

> **Read this before adding or editing any component in `web/src/app/_components/redesign/`.**
> It is the single source of truth for the **light clay-monochrome** look. Every value
> below was extracted directly from the shipped code (not from memory). All `redesign/*`
> components — both the original choreographed panels (`TopBar`, `BrowserPlayback`,
> `AuditLog`, `LoopSpine`, `TriagePanel`, `RegressionPanel`, `MemoryTimeline`,
> `RedisRecall`) **and** the autonomy surface (`AutonomyTopBar`, `TrendChart`,
> `AgentActivityFeed`, `AutonomySpine`, `AutonomyExploration`, `AutonomyTriage`,
> `AutonomyBrowser`, `AutonomyMemory`) — consume the **same tokens from `./theme`**.

---

## 0. Golden rules (do these, in order)

1. **Tokens, never raw hex.** Import `{ C, SANS, MONO }` from `./theme` and use `C.clay`,
   `C.card`, etc. Do **not** paste `#CC785C` or `rgba(204,120,92,…)` inline. (A handful of
   legacy literals exist — `rgba(204,120,92,0.7)` for the recall progress-bar fill, the idle
   overlay's `rgba(240,238,230,0.82)`; treat those as bugs to migrate, not patterns to copy.)
2. **Inline styles only.** No Tailwind classes, no shadcn, no CSS modules, no new UI deps.
   Everything is `style={{ … }}` objects. This is a pixel-perfect port of a Claude Design
   prototype; match it exactly.
3. **All-Geist, no serif.** `SANS` for everything human-readable, `MONO` for code / numbers /
   eyebrow labels / status pills.
4. **Two signal colors only.** `C.clay` = brand + attention + caught-bug. `C.green` =
   verified / healthy / resolved. Everything else is warm greyscale. **No red, amber, or
   violet** — if you reach for one, you're off-system.
5. **Shared shells.** Use `cardShell`, `panelHeader`, `eyebrow`, and `reveal()` from `./theme`
   for new panels so headers/cards stay identical.

---

## 1. Color system — clay-monochrome (`C.*` in `theme.ts`)

### Surfaces & text (warm greyscale)
| Token | Value | Use |
|---|---|---|
| `C.bg` | `#F0EEE6` | page background (cream) |
| `C.card` | `#FBFAF7` | panel / card background |
| `C.card2` | `#F2EFE7` | inset, chips, code bg, pending states |
| `C.border` | `#E4DFD3` | hairline border (the default everywhere) |
| `C.border2` | `#D8D2C4` | stronger divider, outline-button border, traffic-light dots |
| `C.hair` | `#EFEBE0` | faint row divider inside the browser body |
| `C.ink` | `#1A1915` | primary text |
| `C.muted` | `#837F74` | secondary / label text |
| `C.faint` | `#B7AE9C` | tertiary / disabled / "not reached" |

### Clay — brand + attention + caught-bug
| Token | Value | Use |
|---|---|---|
| `C.clay` | `#CC785C` | brand, active/alert, caught total, removed diff line |
| `C.clayBg` | `rgba(204,120,92,0.10)` | tinted fill (badges, active step, diff `-`) |
| `C.clayBgSoft` | `rgba(204,120,92,0.06)` | known-match card fill |
| `C.clayBgStrong` | `rgba(204,120,92,0.14)` | alert step fill, current-glow (clay) |
| `C.clayBorder` | `rgba(204,120,92,0.30)` | clay badge/alert border |
| `C.clayBorder2` | `rgba(204,120,92,0.40)` | stronger clay border (idle play btn, refire-done) |
| `C.clayBorder3` | `rgba(204,120,92,0.50)` | strongest (idle Run/refire-enabled border) |
| `C.clayRing` | `rgba(204,120,92,0.12)` | active-step ring shadow, idle play-button fill |
| `C.clayRingStrong` | `rgba(204,120,92,0.16)` | alert-step ring shadow |
| `C.clayAuditBg` | `rgba(204,120,92,0.08)` | caught audit-row fill |
| `C.clayAuditBorder` | `rgba(204,120,92,0.18)` | caught audit-row border |

### Green — verified / healthy / resolved
| Token | Value | Use |
|---|---|---|
| `C.green` | `#3F7D52` | verified, passing, resolved, added diff line |
| `C.greenBg` | `rgba(63,125,82,0.10)` | done-step fill, pass badge, diff `+` |
| `C.greenBgSoft` | `rgba(63,125,82,0.06)` | mini-state "on" fill |
| `C.greenBorder` | `rgba(63,125,82,0.30)` | green badge border |
| `C.greenBorder2` | `rgba(63,125,82,0.40)` | done-step circle + connector border |
| `C.greenBorderSoft` | `rgba(63,125,82,0.25)` | mini-state "on" border |
| `C.greenRing` | `rgba(63,125,82,0.12)` | resolved current-glow shadow |

### Signal semantics (memorize this mapping)
- **Anything that needs attention, is the brand, or is "the bug" → clay.**
- **Anything verified / healthy / resolved → green.**
- **Issue lifecycle:** `unresolved → clay`, `resolved → green`, `regressed → clay`
  (regressed and unresolved share clay — regression is an alarm, not a new color).
- **Neutral / pending / secondary → greyscale** (`C.card2` fill + `C.border` + `C.muted`/`C.faint` text).

---

## 2. Typography

- **Families:** `SANS = var(--font-geist-sans), system-ui, sans-serif` ·
  `MONO = var(--font-geist-mono), ui-monospace, monospace`. Wired by `next/font` in
  `layout.tsx`; `SANS`/`MONO` are plain strings you drop into the `font` shorthand.
- **Pattern:** prefer the CSS `font` shorthand as a template literal:
  `font: \`600 13px/1 ${SANS}\``. Map prototype `'Geist'`→`${SANS}`, `'Geist Mono'`→`${MONO}`.

### Type scale per role (px, exact)
| Role | Spec |
|---|---|
| Wordmark | `600 13/1 SANS`, letter-spacing `0.04em`, `C.ink` |
| Run / Trigger button | `500 13/1` & `500 12/1 MONO` |
| **Eyebrow** (panel label) | `600 11/1 MONO`, ls `0.16em`, UPPERCASE, `C.muted` |
| Micro-eyebrow ("Manufactured test") | `600 10/1 MONO`, ls `0.16em`, UPPERCASE, `C.muted` |
| Badge / status pill | `500 11/1 MONO` (small pills `500 10/1 MONO`) |
| Audit line — normal | `600 13/1.35 SANS` (color = tone) |
| Audit line — **caught** | `600 15/1.35 SANS`, `C.clay` |
| Audit detail (2nd line) | `400 12/1.4 SANS`, `C.muted` |
| Step title / caption | `600 13/1.2 SANS` · `400 11.5/1.35 SANS` (`maxWidth: 14ch`) |
| Ticker lead / body | `500 12/1 MONO` · `400 12/1.5 SANS` |
| Panel prose | `400 13/1.5 SANS`, `C.ink` |
| Diff block | `400 12.5/1.7 MONO` |
| Browser total value | `600 16/1 MONO` (`C.ink`, → `C.clay` when caught) |
| Cart header / product / price | `600 15/1 SANS` · `600 13.5/1.2 SANS` · `400 12/1 MONO` |
| Timeline title / caption | `600 11/1 MONO` ls `0.10em` UPPERCASE · `400 11.5/1.4 SANS` |
| Recall % (known card / rows) | `600 18/1 MONO` · `400 12/1 MONO` |
| Footer | `400 12/1.5 SANS`; contracts label `11px MONO` |

---

## 3. Spacing · radii · borders · shadow

- **Borders:** always `1px solid C.border` unless calling out attention (`C.clayBorder*`) or
  verified (`C.greenBorder*`). Outline buttons / "Open in Sentry" use `C.border2`.
- **Radii:** pills/dots `999` · panel cards `14` · the **browser frame `16`** · loop-spine &
  audit-rail cards `16` · order-summary card `12` · diff block & known-match card `10` ·
  mini-state & caught-audit-row `9` · alert box `8` · code chips `6` · product thumb `10`.
- **Card body padding:** `18px` (forensic panels) · `20px 22px` (MemoryTimeline) ·
  `24px 26px` (LoopSpine) · `22px 24px` (browser checkout body).
- **panelHeader padding:** `13px 18px` (note: not a 4-pt multiple — keep it exact).
- **Section rhythm:** every top-level section is `marginTop: 16` in `Dashboard`.
- **Shadow (browser frame only):** `boxShadow: "0 24px 60px -18px rgba(40,30,20,0.22)"`.
  No other component uses a shadow — cards are flat with a hairline border.

---

## 4. Motion

- **Easing/durations:** reveals `.5s ease`; entrance `bhAuditIn .35s ease`; flash `.7s ease-out`;
  pulses `1.8s ease-in-out infinite`; spinner `.7s linear infinite`. Keep it smooth/standard —
  no bespoke cinematic motion.
- **Keyframes** are injected via inline `<style>` tags (and the legacy `globals.css` `.bh-*`
  utility classes). For the **autonomy view**, `AutonomyKeyframes.tsx` is the canonical
  injector (mount once at the top of the dashboard):

| Keyframe | Definition (canonical) |
|---|---|
| `bhPulse` | `0%,100% {opacity:1;scale(1)}  50% {opacity:.45;scale(.82)}` |
| `bhRingPulse` | `0% {shadow 0 0 0 0 clay.40;op1}  70% {shadow 0 0 0 7px clay.0;op0}  100% {…op0}` |
| `bhAuditIn` | `from {op0;translateY(6px)}  to {op1;translateY(0)}` |
| `bhSpin` | `to {rotate(360deg)}` |
| `bhFlash` | `0% {op0} 18% {op.5} 100% {op0}` (globals) / `0%{op.55}→100%{op0}` (BrowserPlayback) |

> ⚠️ **Known inconsistency — do not add to it.** `@keyframes bhPulse` is currently defined in
> **5 files** (`AutonomyKeyframes`, `AuditLog`, `BrowserPlayback`, `LoopSpine`, `MemoryTimeline`)
> with **slightly different** 50%-step values (scale `.82`/`.78`/`.72`/`1.25`, opacity
> `.45`/`.4`/`.35`/`.55`). CSS keyframe names are global, so whichever `<style>` mounts last
> wins. There's also a parallel kebab set in `globals.css` (`.bh-pulse` `.bh-spin` `.bh-rise`).
> **New code:** reference `bhPulse`/`bhRingPulse`/`bhAuditIn`/`bhSpin` by name and rely on
> `AutonomyKeyframes` (or `globals.css`) to define them — don't inject a fifth variant. Cleanup
> opportunity: consolidate all keyframes into `globals.css` and delete the per-component `<style>` tags.

---

## 5. Reusable recipes (copy these exactly)

### Card + header + eyebrow (every panel)
```ts
// from ./theme
cardShell    // { background: C.card, border: `1px solid ${C.border}`, borderRadius: 14 }
panelHeader  // { display:'flex', alignItems:'center', gap:8, padding:'13px 18px', borderBottom:`1px solid ${C.border}` }
eyebrow      // { font:`600 11px/1 ${MONO}`, letterSpacing:'0.16em', textTransform:'uppercase', color:C.muted }
```
Header = `<div style={panelHeader}>` → a 6×6 `borderRadius:999` accent dot
(`C.green` for "good" panels, `C.clay` for attention) → `<span style={eyebrow}>LABEL</span>`.
Body = `<div style={{ padding:18 }}>`.

### Reveal wrapper (progressive disclosure)
```ts
reveal(shown, dim)
// hidden:  { transition:'opacity .5s ease, transform .5s ease', opacity:0, transform:'translateY(10px)', pointerEvents:'none' }
// shown:   { …, opacity: dim ? 0.6 : 1, transform:'none' }
```
Spread onto the wrapper `<div>` of a section that appears as the run progresses.

### Buttons
| Button | Spec |
|---|---|
| **Run — idle** | inline-flex, gap 7, radius 999, pad `8px 16`, `500 13/1 MONO`, border `1px ${C.clayBorder3}`, bg `C.clayBg`, color `C.clay`, cursor pointer |
| **Run — running** | same, cursor not-allowed, border `1px ${C.clayBorder2}`, bg `C.clayAuditBg`; spinner = 12×12 dot, border `1.5px ${C.clayBg}` w/ `borderTopColor C.clay`, `animation: bhSpin .7s linear infinite` |
| **Trigger via Sentry** | inline-flex gap 6, transparent bg, border `1px ${C.border2}`, radius 999, pad `6px 12`, `500 12/1 MONO`, `C.muted`; prefix ⚡ |
| **Idle play (browser)** | 60×60 circle, border `1px ${C.clayBorder2}`, bg `C.clayRing`, color `C.clay` |
| **Refire — enabled / done / disabled** | radius 999, pad `7px 14`, `500 12/1 MONO`; enabled border `C.clayBorder3` bg `C.clayBg` clay pointer · done border `C.clayBorder2` clay default · disabled border `C.border` bg `C.card2` `C.faint` not-allowed |

### Badges & chips (all `inline-flex`, radius 999, `500 11/1 MONO`, pad `5px 10`)
- **Clay/attention:** border `C.clayBorder`, bg `C.clayBg`, text `C.clay`.
- **Green/verified:** border `C.greenBorder`, bg `C.greenBg`, text `C.green`.
- **Neutral:** border `C.border`, bg `C.card2`, text `C.muted`.
- **Small variant** (state pills, `issue #id`): `500 10/1 MONO`, pad `3px 8`–`4px 10`.
- **Inline code chip:** bg `C.card2`, border `1px ${C.border}`, radius 6, pad `3px 6`/`5px 8`, `MONO`, `C.ink`.

### Unified-diff block
- `<pre>`: bg `C.card2`, border `1px ${C.border}`, radius 10, pad `10px 0`, `400 12.5/1.7 MONO`, `overflowX:auto`.
- Each line is a `<div style={{ padding:'0 14px' }}>`: `---`/`+++`/`@@` → `C.muted` (no bg);
  `-` line → bg `C.clayBg`, text `C.clay`; `+` line → bg `C.greenBg`, text `C.green`.

### Mini-state cell (3-up grid, gap 8)
- **On:** border `C.greenBorderSoft`, bg `C.greenBgSoft`, radius 9, pad `9px 11`; 6×6 dot `C.green`; label `500 11/1 MONO` capitalize `C.green`.
- **Off:** border `C.border`, bg `C.card2`; dot `C.faint`; label `C.muted`.

### Audit-log row
- **Normal:** column, gap 2, pad `9px 0`, `borderBottom:1px ${C.hair}`, `animation: bhAuditIn .35s ease both`.
  Lead `600 13/1.35 SANS` colored by tone (`muted→C.muted, ink→C.ink, clay→C.clay, green→C.green`); detail `400 12/1.4 SANS C.muted`.
- **Caught (highlight):** `margin:6px -12px` (bleeds to rail edge), pad `11px 12`, radius 9,
  bg `C.clayAuditBg`, border `1px ${C.clayAuditBorder}`; lead **`600 15/1.35 SANS C.clay`**.

### Loop-stepper circle (34×34, radius 999, border 1px, base)
| Status | bg / color / border / ring |
|---|---|
| done | `C.greenBg` / `C.green` / `C.greenBorder2` / — (glyph = check) |
| active | `C.clayBg` / `C.clay` / `C.clay` / `0 0 0 3px C.clayRing` (glyph = number; pulse ring) |
| alert | `C.clayBgStrong` / `C.clay` / `C.clay` / `0 0 0 3px C.clayRingStrong` (glyph = alert; pulse ring) |
| pending | `C.card2` / `C.faint` / `C.border` / — (glyph = number) |

Connector: `top:17px; left:calc(50% + 20px); right:calc(-50% + 20px); height:1px`, colored
`C.greenBorder2` (after done) / `C.clayBorder2` (alert) / `C.border` (active/pending), rendered
only when `notLast`. Label `600 13/1.2 SANS` (`C.ink`, or `C.clay` for alert, `C.faint` for
pending). Ticker lead `500 12/1 MONO`: idle→`C.ink`, running/error→`C.clay`, complete→`C.green`.

### Issue-timeline node (24×24 ring, 2px border, radius 999, bg `C.card`)
- Reached border = state color (`C.clay`/`C.green`); not-reached = `C.border`.
- Current glow: `+ boxShadow:0 0 0 4px` (`C.greenRing` for resolved, `C.clayBgStrong` otherwise).
- Inner 8×8 dot: reached = state color, not = `C.faint`; current = `animation: bhPulse …`.
- Title `600 11/1 MONO` ls `0.10em` UPPERCASE colored by reached/state; connector
  `left:16%; right:16%; top:12px; height:1px; background:C.border`.

### Recall match-row
`38px` right-aligned `%` (`400 12/1 MONO C.ink`) · `72×6` track (`C.card2`, radius 999,
overflow hidden) with fill `rgba(204,120,92,0.7)` width `barWidth` · observed
(`400 12.5/1.3 SANS C.ink`, ellipsis) · state badge (clay/green per state). Known-match card:
border `C.clayBorder`, bg `C.clayBgSoft`, radius 10, pad 14; `%` = `600 18/1 MONO C.clay`.

### Browser-chrome frame (the centerpiece)
Outer: `position:relative`, bg `C.card`, border `1px ${C.border}`, radius **16**, overflow
hidden, the signature shadow, `minHeight:380`, flex column. Chrome bar: pad `11px 14`, bg
`C.card2`, bottom border; 3× `11×11` `C.border2` dots; centered `maxWidth:340` address pill
(`400 12/1 MONO C.muted`); live badge dot 6×6 (`C.faint` idle / `C.green` + `bhPulse` live).
Body = `view.liveViewUrl ? <iframe flex:1 width:100% border:0> : <StaticCheckoutBody>`. Idle
overlay = `inset:0`, `rgba(240,238,230,0.82)` + `backdropFilter:blur(2px)` + play button. Flash
overlay = `inset:0` bg `C.clay` + `bhFlash`.

---

## 6. Layout system

- **Scaffold:** root `minHeight:100vh; background:C.bg; color:C.ink; fontFamily:SANS;
  padding:'28px 24px 56px'` → inner `maxWidth:1180; margin:0 auto`.
- **Grids** (each `display:grid; gap:16; alignItems:stretch; marginTop:16`):
  - Original redesign live zone: `1.62fr 1fr` (browser | audit).
  - Autonomy live zone: `1fr 1.18fr` (TrendChart | AgentActivityFeed).
  - Autonomy moat row: `1.05fr 1fr` (AutonomyExploration | AutonomyBrowser).
  - Forensic grid: `1fr 1fr`. Memory & Recall: full-width.
- **Body:** `globals.css` forces `html`/`body { background:#f0eee6 }`; the legacy dark `:root`
  vars (`--background:#07090e`, `--accent:#e11d48`, …) are **not** used by `redesign/*` — ignore them.

---

## 7. Gotchas & don'ts

- **`.next` stale-cache trap:** after editing `globals.css`, a running dev server can keep
  serving the old dark `body` rule (page still looks cream because the root div paints over it,
  but `getComputedStyle(body)` reads dark, and below-the-fold screenshots go dark/black).
  Fix: `rm -rf web/.next` and restart. Always verify with a clean rebuild.
- **Don't reintroduce dark tokens / signal colors.** No `--accent` crimson, no emerald-neon,
  no amber, no violet. Clay + green + greys only.
- **Don't inject another `bhPulse` variant** (see §4). Reference by name.
- **`AutonomyBrowser` placeholder is wrong on purpose-pending-fix:** it shows
  `$10/$20` + "Mechanical Keyboard" but the real catalog is **$26 Team Seat → $52** (and the
  "LIVE" label needs the `PUBLIC_APP_URL` tunnel to be true). Relabel/align when you touch it
  — that's a known review item, not the system.
- **Keep new panels presentational.** Logic lives in the hooks (`useDashboardRun`,
  `useAutonomy`); panels take a typed view object and render. Add `"use client"` only when a
  component itself uses hooks (e.g. auto-scroll).
- **Strict TS + ESLint must stay green** (`next build` runs both; React-19 hooks lint is
  enforced in CI).

---

_Current branch: `demo/autonomy-ui` — the active dashboard composition is the **autonomy** set
(`Dashboard.tsx` → `Autonomy*`); the original choreographed panels remain in this folder and
share these exact tokens/recipes. Extracted from code on 2026-06-21 via a 7-way parallel audit._
