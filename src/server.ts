// IMPORTANT: import Sentry instrumentation FIRST, before express / anything
// that pulls in `http`, so the SDK can instrument the runtime.
import { Sentry } from './instrument.js';

import express from 'express';
import type { Request, Response, NextFunction } from 'express';

import { addToCart, getCart, resetCart, ProductNotFoundError } from './cart.js';
import { getTraceId, traceMiddleware } from './trace.js';
import { renderPage } from './page.js';

const app = express();
app.use(express.json());

// Permissive CORS for localhost so page JS (and the explorer) can read headers,
// including the all-important X-Trace-Id.
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type,sentry-trace,baggage');
  res.setHeader('Access-Control-Expose-Headers', 'X-Trace-Id');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Per-request Sentry trace (continues browser traces; fresh id otherwise).
app.use(traceMiddleware);

// Stamp the active Sentry trace id on every cart API response.
// Uses res hooks so it lands on the response regardless of how the route ends.
app.use('/api/cart', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Trace-Id', getTraceId());
  next();
});

// ---- The page ----
app.get('/', (_req: Request, res: Response) => {
  // Browser SDK DSN injected from env (empty => no-op in the browser).
  const browserDsn = process.env.SENTRY_DSN?.trim() ?? '';
  res.type('html').send(renderPage(browserDsn));
});

// ---- Cart API ----
app.post('/api/cart/add', (req: Request, res: Response) => {
  const { productId, qty } = (req.body ?? {}) as { productId?: unknown; qty?: unknown };
  if (typeof productId !== 'string' || productId.length === 0) {
    res.status(400).json({ error: 'productId (string) is required' });
    return;
  }
  try {
    const cart = addToCart(productId, qty === undefined ? 1 : Number(qty));
    res.json(cart);
  } catch (err) {
    if (err instanceof ProductNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    throw err;
  }
});

app.get('/api/cart', (_req: Request, res: Response) => {
  res.json(getCart());
});

app.post('/api/cart/reset', (_req: Request, res: Response) => {
  res.json(resetCart());
});

// Sentry's Express error handler must be registered after routes.
Sentry.setupExpressErrorHandler(app);

// Fallback error handler (keeps JSON shape if something throws).
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  // eslint-disable-next-line no-console
  console.error('[error]', err);
  if (!res.headersSent) {
    res.status(500).json({ error: 'internal_error' });
  }
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`Bloodhound checkout listening on http://localhost:${port}`);
});
