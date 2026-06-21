// Sentry — Edge runtime init (proxy / edge route handlers).
//
// Loaded by `instrumentation.ts` -> register() when NEXT_RUNTIME === "edge".
// Kept symmetric with sentry.server.config.ts so traces are continuous no matter
// which runtime serves the request.
import * as Sentry from "@sentry/nextjs";

function numericOrgId(value: string | undefined): `${number}` | undefined {
  return value && /^\d+$/.test(value) ? (value as `${number}`) : undefined;
}

const orgId = numericOrgId(process.env.SENTRY_ORG_ID);
const appAttributes = {
  "app.name": "bloodhound-web",
  "app.surface": "next-website",
  "app.runtime": "edge",
  "sentry.org": process.env.SENTRY_ORG ?? "unset",
  "sentry.org_id": orgId ?? "dsn-derived",
  "sentry.project": process.env.SENTRY_PROJECT ?? "unset",
  "sentry.url": process.env.SENTRY_URL ?? "https://sentry.io",
};

Sentry.init({
  dsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,
  orgId,
  tracesSampleRate: 1.0,
  enableLogs: true,
  initialScope: {
    tags: {
      app: "bloodhound-web",
      surface: "next-website",
      runtime: "edge",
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
  debug: false,
  environment: process.env.NODE_ENV,
});

Sentry.logger.info("bh.web.edge.init", appAttributes);
