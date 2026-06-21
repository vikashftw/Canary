// GET /api/checkout/cart — return the current cart for this session.
//
// Stable JSON shape: { items, total, currency, traceId }. The `total` is the
// server-computed roll-up from `_cart.ts`. Always emits `x-trace-id`.
import type { NextRequest } from "next/server";
import {
  buildCart,
  getTraceId,
  newSessionId,
  SESSION_COOKIE,
} from "../_cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const traceId = getTraceId();

  const existing = request.cookies.get(SESSION_COOKIE)?.value;
  const sessionId = existing ?? newSessionId();

  const cart = buildCart(sessionId, traceId);
  const res = Response.json(cart);
  res.headers.set("x-trace-id", traceId);
  if (!existing) {
    res.headers.append(
      "set-cookie",
      `${SESSION_COOKIE}=${sessionId}; Path=/; HttpOnly; SameSite=Lax`,
    );
  }
  return res;
}
