import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";
import path from "node:path";

const nextConfig: NextConfig = {
  // This app lives in a subdir of a repo that also has a root package-lock.json
  // (Vikash's engine). Pin the workspace root to the repo root so Next stops
  // guessing between lockfiles, and so the `@engine/*` (../src) type imports
  // stay INSIDE the root (Turbopack treats `root` as a chroot).
  turbopack: {
    root: path.join(__dirname, ".."),
  },
  // The engine's memory layer (`../src/memory/redis-client.ts`) does
  // `import "redis"` (node-redis). Keep it a RUNTIME external rather than bundling
  // it into the server output — it's only ever constructed inside the env-gated
  // `createSeenStore` factory, so offline runs never load it. `redis` is resolved
  // from the repo root's node_modules (declared in the root package.json; run
  // `npm ci` at the repo root once so the engine's own dep is present).
  serverExternalPackages: ["redis"],
};

// withSentryConfig wraps the Next config to wire up source maps, the build-time
// plugin, and tunneling. Verified against the installed @sentry/nextjs v10
// (exports `withSentryConfig<T>(config: T): T`). Build-time options below are
// optional for the hackathon; org/project + auth token would enable source-map
// upload, but the runtime tracing demo works without them.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sentryUrl: process.env.SENTRY_URL,

  // Suppresses noisy build logs. Set to false to debug the Sentry build step.
  silent: true,

  // Route Sentry requests through a Next.js rewrite to dodge ad-blockers that
  // would otherwise drop browser events during the demo.
  tunnelRoute: "/monitoring",

  reactComponentAnnotation: { enabled: true },

  // Strip Sentry logger statements from the client bundle in production.
  // (Current API — replaces the deprecated top-level `disableLogger`.)
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
  },
});
