// POST /api/checkout/add — add or increment ONE line for a product.
//
// Body: { productId: string, qty?: number = 1 }. Returns the full cart (stable
// shape) plus the `x-trace-id` header so a browser action ties to this backend
// span. The total is computed in `_cart.ts` (server-side) — never on the client.
import type { NextRequest } from "next/server";
import {
  addToCart,
  buildCart,
  findProduct,
  getTraceId,
  newSessionId,
  SESSION_COOKIE,
} from "../_cart";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const traceId = getTraceId();

  // Session: reuse the bh_sid cookie, or mint one and set it on the response.
  const existing = request.cookies.get(SESSION_COOKIE)?.value;
  const sessionId = existing ?? newSessionId();

  let productId = "";
  let qty = 1;
  try {
    const body = (await request.json()) as {
      productId?: unknown;
      qty?: unknown;
    };
    if (typeof body.productId === "string") productId = body.productId;
    if (typeof body.qty === "number" && Number.isFinite(body.qty)) {
      qty = Math.max(1, Math.floor(body.qty));
    }
  } catch {
    // Empty/invalid body → fall through to the validation below.
  }

  if (!findProduct(productId)) {
    const res = Response.json(
      { error: "unknown productId", productId },
      { status: 400 },
    );
    res.headers.set("x-trace-id", traceId);
    return res;
  }

  addToCart(sessionId, productId, qty);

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
