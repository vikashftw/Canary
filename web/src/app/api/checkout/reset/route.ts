// POST /api/checkout/reset — clear this session's cart, return the empty cart.
//
// Stable JSON shape. Always emits `x-trace-id`. The explorer calls this first to
// start every run from a known-empty state.
import type { NextRequest } from "next/server";
import {
  buildCart,
  getTraceId,
  newSessionId,
  resetCart,
  SESSION_COOKIE,
} from "../_cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const traceId = getTraceId();

  const existing = request.cookies.get(SESSION_COOKIE)?.value;
  const sessionId = existing ?? newSessionId();

  resetCart(sessionId);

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
