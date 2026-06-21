// Sentry — server-side (Node.js runtime) init for the Bloodhound web app.
//
// Loaded by `instrumentation.ts` -> register() when NEXT_RUNTIME === "nodejs".
// SDK: @sentry/nextjs v10 (App Router). See team-brain reference/api-contracts.md
// § Shared infra: one Sentry project, one DSN — Sentry is our history DB.
//
// DISTRIBUTED TRACING is the whole point of the demo: a browser action must tie
// to a backend transaction so triage can pull one correlated trace
// (browser = symptom, Sentry = cause). Hence tracesSampleRate: 1.0.
import * as Sentry from "@sentry/nextjs";

function numericOrgId(value: string | undefined): `${number}` | undefined {
  return value && /^\d+$/.test(value) ? (value as `${number}`) : undefined;
}

const orgId = numericOrgId(process.env.SENTRY_ORG_ID);
const appAttributes = {
  "app.name": "bloodhound-web",
  "app.surface": "next-website",
  "app.runtime": "nodejs",
  "sentry.org": process.env.SENTRY_ORG ?? "unset",
  "sentry.org_id": orgId ?? "dsn-derived",
  "sentry.project": process.env.SENTRY_PROJECT ?? "unset",
  "sentry.url": process.env.SENTRY_URL ?? "https://sentry.io",
};

Sentry.init({
  dsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,
  orgId,

  integrations: [Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] })],

  // Capture 100% of transactions — we want every demo interaction traced.
  tracesSampleRate: 1.0,
  enableLogs: true,

  initialScope: {
    tags: {
      app: "bloodhound-web",
      surface: "next-website",
      runtime: "nodejs",
      sentry_org: appAttributes["sentry.org"],
      sentry_org_id: appAttributes["sentry.org_id"],
      sentry_project: appAttributes["sentry.project"],
    },
    contexts: { bloodhound_app: appAttributes },
  },

  beforeSendLog(log) {
    log.attributes = { ...appAttributes, ...log.attributes };
    return log;
  },

  // Surface useful debug output only when explicitly asked for.
  debug: false,

  // Tag every server event so the dashboard / history DB can filter by app.
  environment: process.env.NODE_ENV,
});

Sentry.logger.info("bh.web.server.init", appAttributes);
