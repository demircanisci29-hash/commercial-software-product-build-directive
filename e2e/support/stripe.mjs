import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { APP, PRICES, STRIPE, WEBHOOK_SECRET } from './settings.mjs';

/*
  A stand-in for Stripe. It answers the calls that Obelus makes, shows a payment page and a customer page, and sends
  signed messages like the real one. No money and no card is involved anywhere.
*/
const sessions = new Map();
const subscriptions = new Map();
const customers = new Map();
let counter = 0;
const next = (prefix) => `${prefix}_${(counter += 1)}`;
const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:3rem"><h1>${title}</h1>${body}</body></html>`;

function subscription(id, account, customer, price) {
  return {
    id,
    object: 'subscription',
    status: 'active',
    customer,
    cancel_at_period_end: false,
    cancel_at: null,
    metadata: { billing_account: account },
    items: { object: 'list', data: [{ id: next('si'), object: 'subscription_item', price: { id: price, object: 'price' }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86_400 }] },
  };
}

async function tell(type, object) {
  const payload = JSON.stringify({ id: next(`evt_${Date.now()}`), object: 'event', type, data: { object } });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', WEBHOOK_SECRET).update(`${time}.${payload}`).digest('hex');
  const answer = await fetch(`${APP}/api/webhooks/stripe`, { method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${time},v1=${signature}` } });
  if (!answer.ok) throw new Error(`Obelus refused the message: ${answer.status} ${await answer.text()}`);
}

const routes = {
  'POST /v1/checkout/sessions': (_id, form) => {
    const id = next('cs_test');
    sessions.set(id, { account: form.get('client_reference_id'), price: form.get('line_items[0][price]'), success: form.get('success_url'), cancel: form.get('cancel_url') });
    return { json: { id, object: 'checkout.session', url: `${STRIPE}/pay/${id}` } };
  },
  'POST /v1/billing_portal/sessions': (_id, form) => ({ json: { id: next('bps'), object: 'billing_portal.session', url: `${STRIPE}/portal/${form.get('customer')}?return=${encodeURIComponent(form.get('return_url'))}` } }),
  'GET /v1/subscriptions/:id': (id) => (subscriptions.has(id) ? { json: subscriptions.get(id) } : { status: 404, json: { error: { type: 'invalid_request_error', message: 'No such subscription' } } }),
  'GET /pay/:id': (id) => {
    const session = sessions.get(id);
    return { html: page('Test payment', `<p>Price: <b>${session.price}</b></p><form method="post"><button>Pay</button></form><p><a href="${session.cancel}">Back</a></p>`) };
  },
  'POST /pay/:id': async (id) => {
    const session = sessions.get(id);
    const customer = next('cus');
    const sub = subscription(next('sub'), session.account, customer, session.price);
    subscriptions.set(sub.id, sub);
    customers.set(customer, sub.id);
    await tell('checkout.session.completed', { id, object: 'checkout.session', client_reference_id: session.account, customer, subscription: sub.id });
    return { to: session.success };
  },
  'GET /portal/:id': (id, _form, url) => {
    const back = url.searchParams.get('return');
    const sub = subscriptions.get(customers.get(id));
    const options = Object.values(PRICES).map((price) => `<option ${price === sub.items.data[0].price.id ? 'selected' : ''}>${price}</option>`).join('');
    return { html: page('Test customer page', `<form method="post"><input type="hidden" name="back" value="${back}"><label>Plan <select name="price">${options}</select></label> <button name="do" value="switch">Switch plan</button> <button name="do" value="cancel">Cancel plan</button></form><p><a href="${back}">Return to Obelus</a></p>`) };
  },
  'POST /portal/:id': async (id, form) => {
    const sub = subscriptions.get(customers.get(id));
    if (form.get('do') === 'cancel') sub.cancel_at_period_end = true;
    else sub.items.data[0].price.id = form.get('price');
    await tell('customer.subscription.updated', { id: sub.id });
    return { to: form.get('back') };
  },
};

export function startStripe() {
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', async () => {
      const url = new URL(request.url, STRIPE);
      const parts = url.pathname.split('/');
      const id = parts.at(-1);
      const route = routes[`${request.method} ${url.pathname}`] ?? routes[`${request.method} ${[...parts.slice(0, -1), ':id'].join('/')}`];
      try {
        const answer = route ? await route(id, new URLSearchParams(Buffer.concat(chunks).toString()), url) : { status: 404, json: { error: { message: 'Unknown address' } } };
        if (answer.to) response.writeHead(303, { location: answer.to }).end();
        else response.writeHead(answer.status ?? 200, { 'content-type': answer.html ? 'text/html' : 'application/json' }).end(answer.html ?? JSON.stringify(answer.json));
      } catch (error) {
        console.error(error);
        response.writeHead(500).end(String(error));
      }
    });
  });
  server.listen(Number(new URL(STRIPE).port), 'localhost');
  return server;
}
