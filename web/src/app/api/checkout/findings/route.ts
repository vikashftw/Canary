// /api/checkout/findings — the detection → triage hand-off seam.
//
//   POST  body = a Finding (frozen contract) -> store it + append a JSONL line
//         to web/.bloodhound/findings.jsonl; returns { ok: true, count }.
//   GET   -> { findings: Finding[] }.
//
// The explorer POSTs here on an invariant violation; the dashboard reads via GET.
import type { NextRequest } from "next/server";
import { isFinding } from "@engine/contracts/finding";
import { getTraceId, listFindings, recordFinding } from "../_cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const traceId = getTraceId();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    const res = Response.json({ error: "invalid JSON body" }, { status: 400 });
    res.headers.set("x-trace-id", traceId);
    return res;
  }

  if (!isFinding(body)) {
    const res = Response.json(
      { error: "body is not a valid Finding" },
      { status: 400 },
    );
    res.headers.set("x-trace-id", traceId);
    return res;
  }

  const count = await recordFinding(body);
  const res = Response.json({ ok: true, count });
  res.headers.set("x-trace-id", traceId);
  return res;
}

export async function GET() {
  const traceId = getTraceId();
  const res = Response.json({ findings: listFindings() });
  res.headers.set("x-trace-id", traceId);
  return res;
}
