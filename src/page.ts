/**
 * The single HTML page served at GET /.
 *
 * Designed to be driven by the downstream browser explorer:
 *  - product "Add to cart" buttons carry data-product-id + data-testid="add-<id>"
 *  - cart total at [data-testid="cart-total"]
 *  - each line at [data-testid="line-item"] with line-name / line-qty / line-total
 *  - reset button at [data-testid="reset"]
 *
 * Correlation note: the load-bearing trace id comes from the server's
 * `X-Trace-Id` response header (works with no DSN). The browser Sentry SDK is
 * best-effort — initialized from a server-injected DSN, a harmless no-op when
 * that DSN is empty.
 */
import { CATALOG } from './cart.js';

export function renderPage(browserDsn: string): string {
  // Only inject a string literal we control; CATALOG/dsn are not user input.
  const dsnLiteral = JSON.stringify(browserDsn ?? '');

  // Server-render the product cards so the explorer's hooks
  // (data-product-id + data-testid="add-<id>") exist in the INITIAL HTML,
  // not only after client JS runs. Catalog values are trusted (not user input).
  const productCards = CATALOG.map(
    (p) =>
      `      <div class="product">
        <div><strong>${p.name}</strong></div>
        <div class="price">$${p.unitPrice}</div>
        <button data-product-id="${p.productId}" data-testid="add-${p.productId}">Add to cart</button>
      </div>`,
  ).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Bloodhound Checkout</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 2rem; max-width: 720px; }
    h1 { font-size: 1.4rem; }
    .muted { color: #888; font-size: 0.85rem; }
    .products { display: flex; flex-wrap: wrap; gap: 0.75rem; margin: 1rem 0 1.5rem; }
    .product { border: 1px solid #8884; border-radius: 8px; padding: 0.75rem 1rem; }
    .product .price { color: #888; }
    button { cursor: pointer; border-radius: 6px; border: 1px solid #8886; padding: 0.4rem 0.7rem; background: #8881; }
    button:hover { background: #8882; }
    table { border-collapse: collapse; width: 100%; margin-top: 0.5rem; }
    th, td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid #8883; }
    td.num, th.num { text-align: right; }
    .total-row td { font-weight: 600; border-top: 2px solid #8886; border-bottom: none; }
    .bar { display: flex; align-items: center; gap: 1rem; margin-top: 1rem; }
    #trace { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8rem; }
  </style>
</head>
<body>
  <h1>Bloodhound Checkout</h1>
  <p class="muted">Demo checkout. Prices in USD. Server emits an <code>X-Trace-Id</code> on every cart API response.</p>

  <h2>Products</h2>
  <div class="products" id="products">
${productCards}
  </div>

  <h2>Cart</h2>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Unit</th>
        <th class="num">Qty</th>
        <th class="num">Line total</th>
      </tr>
    </thead>
    <tbody id="cart-body"></tbody>
    <tfoot>
      <tr class="total-row">
        <td colspan="3">Total</td>
        <td class="num" data-testid="cart-total" id="cart-total">$0</td>
      </tr>
    </tfoot>
  </table>

  <div class="bar">
    <button data-testid="reset" id="reset">Reset</button>
    <span class="muted">last trace: <span id="trace">—</span></span>
  </div>

  <script type="module">
    // Best-effort browser Sentry. Empty DSN => harmless no-op.
    const SENTRY_DSN = ${dsnLiteral};
    if (SENTRY_DSN) {
      try {
        const Sentry = await import('https://esm.sh/@sentry/browser@10.59.0');
        Sentry.init({ dsn: SENTRY_DSN, tracesSampleRate: 1.0 });
        window.__sentry = Sentry;
      } catch (e) {
        console.warn('browser Sentry init skipped:', e);
      }
    }

    const money = (n) => '$' + n;

    // Product buttons are server-rendered; just wire up their clicks.
    for (const btn of document.querySelectorAll('#products button[data-product-id]')) {
      btn.addEventListener('click', () => addToCart(btn.dataset.productId));
    }

    function noteTrace(res) {
      const t = res.headers.get('X-Trace-Id');
      if (t) document.getElementById('trace').textContent = t;
      return res;
    }

    async function addToCart(productId) {
      const res = await fetch('/api/cart/add', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ productId }),
      });
      noteTrace(res);
      render(await res.json());
    }

    async function resetCart() {
      const res = await fetch('/api/cart/reset', { method: 'POST' });
      noteTrace(res);
      render(await res.json());
    }

    async function loadCart() {
      const res = await fetch('/api/cart');
      noteTrace(res);
      render(await res.json());
    }

    function render(cart) {
      const body = document.getElementById('cart-body');
      body.innerHTML = '';
      for (const line of cart.items) {
        const tr = document.createElement('tr');
        tr.setAttribute('data-testid', 'line-item');
        tr.dataset.productId = line.productId;
        tr.innerHTML =
          '<td data-testid="line-name">' + line.name + '</td>' +
          '<td class="num">' + money(line.unitPrice) + '</td>' +
          '<td class="num" data-testid="line-qty">' + line.qty + '</td>' +
          '<td class="num" data-testid="line-total">' + money(line.lineTotal) + '</td>';
        body.appendChild(tr);
      }
      document.getElementById('cart-total').textContent = money(cart.total);
    }

    document.getElementById('reset').addEventListener('click', resetCart);
    loadCart();
  </script>
</body>
</html>`;
}
