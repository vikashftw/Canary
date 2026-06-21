// GET  /api/checkout/bug        → { enabled: boolean }  — current bug state
// POST /api/checkout/bug        → { enabled: boolean }  — flip at runtime (no restart)
//
// Body (POST): { "enabled": boolean }
// Returns 400 on missing / invalid body, leaving state unchanged.
// Always emits x-trace-id for correlation with backend spans.
import type { NextRequest } from "next/server";
import { getTraceId, isBugEnabled, setBugEnabled } from "../_cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const traceId = getTraceId();
  const res = Response.json({ enabled: isBugEnabled() });
  res.headers.set("x-trace-id", traceId);
  return res;
}

export async function POST(request: NextRequest) {
  const traceId = getTraceId();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    const res = Response.json(
      { error: "Invalid or empty JSON body" },
      { status: 400 },
    );
    res.headers.set("x-trace-id", traceId);
    return res;
  }

  if (
    typeof body !== "object" ||
    body === null ||
    typeof (body as Record<string, unknown>)["enabled"] !== "boolean"
  ) {
    const res = Response.json(
      { error: 'Body must be { "enabled": boolean }' },
      { status: 400 },
    );
    res.headers.set("x-trace-id", traceId);
    return res;
  }

  setBugEnabled((body as { enabled: boolean }).enabled);

  const res = Response.json({ enabled: isBugEnabled() });
  res.headers.set("x-trace-id", traceId);
  return res;
}
