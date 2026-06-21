// /api/sentry-webhook — Sentry as the TRIGGER (bidirectional: Sentry stops being
// a sink and becomes the orchestrator).
//
//   POST → Sentry's `issue` webhook (or a simulated fixture) lands here; if it's
//          an actionable issue event we record a pending trigger.
//   GET  → the dashboard polls this; it returns + CONSUMES any pending trigger,
//          so the loop auto-launches exactly once per webhook.
//
// Offline-safe: the trigger store is in-memory (no external dep). With no POST,
// GET just returns `{ trigger: null }` and the dashboard behaves normally.
//
// NOTE: a real live Sentry webhook must reach this URL — point a Sentry Internal
// Integration's webhook at `https://<ngrok>/api/sentry-webhook`. ngrok is
// permission-blocked for the build agent, so CI / the offline demo drive it with
// a POSTed fixture (curl the payload below) instead.
import {
  parseSentryWebhook,
  pushTrigger,
  consumeTrigger,
} from "@/lib/sentry-trigger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The dashboard polls this; returns + consumes any pending Sentry trigger. */
export async function GET() {
  return Response.json({ ok: true, trigger: consumeTrigger() });
}

/** Sentry's issue webhook (or a simulated fixture) lands here. */
export async function POST(request: Request) {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const resource = request.headers.get("sentry-hook-resource");
  const trigger = parseSentryWebhook(body, { resource });

  // Always 200 (Sentry retries non-2xx); just flag whether it triggered a run.
  if (!trigger) {
    return Response.json({ ok: true, triggered: false });
  }
  pushTrigger(trigger);
  return Response.json({ ok: true, triggered: true, trigger });
}
