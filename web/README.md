## Web app (dashboard)

Bloodhound's Next.js app shell + Sentry instrumentation + the demo **dashboard**
(Prajit's lane). Lives in this isolated `web/` subdir; the repo root is Vikash's
TypeScript engine and is untouched.

**Run it (from `web/`):**

```bash
npm install        # first time only
npm run dev        # dashboard at http://localhost:3000
```

The home route `/` is the dashboard: a state-driven stepper rendering the
autonomous loop on the seeded checkout bug — tests green → explore → **caught**
(expected vs observed) → Sentry trace (traceId + span waterfall) → triage + fix
(unified diff) → regression test ✓ → regression watch.

- **Contract types** come from the engine via the `@engine/*` tsconfig alias
  (`../src`), imported with `import type` — the frozen `Finding` / `Resolution`
  shapes are never redefined.
- **Sample data** is the real repo fixtures, mirrored into
  `src/lib/fixtures/*.json` (source of truth: `../fixtures/`).
- **Sentry** (`@sentry/nextjs`, App Router) is wired with distributed tracing
  (`tracesSampleRate: 1.0` + `tracePropagationTargets`) so a browser action ties
  to a backend transaction. Config: `instrumentation.ts`,
  `instrumentation-client.ts`, `sentry.server.config.ts`, `sentry.edge.config.ts`,
  and `withSentryConfig` in `next.config.ts`. Set `NEXT_PUBLIC_SENTRY_DSN` +
  `SENTRY_DSN` in `.env.local` (see `.env.example`).
- `/checkout` is a placeholder — the real buggy checkout + server-computed bug +
  backend Sentry instrumentation are Shashank's.

Production build: `npm run build`.

---

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
