import assert from 'node:assert/strict';
import test from 'node:test';

import { onRequestPost as checkout, checkoutAgreement } from '../functions/api/billing/checkout.js';
import { contractConfirmation, welcomeEmail } from '../functions/_lib/email.mjs';
import { TERMS_VERSION } from '../functions/_lib/legal-versions.mjs';

function env() {
  const records = new Map();
  return {
    STRIPE_SECRET_KEY: 'sk_test_x',
    STRIPE_PRICE_ID: 'price_test',
    PITCHLIST_ACCESS_KV: {
      async get(key) { return records.has(key) ? JSON.stringify(records.get(key)) : null; },
      async put(key, value) { records.set(key, JSON.parse(value)); }
    }
  };
}

async function post(body) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), body: new URLSearchParams(options.body || '') });
    return new Response(JSON.stringify({ id: 'cs_test', url: 'https://checkout.stripe.com/c/pay/cs_test' }), { status: 200 });
  };
  try {
    const response = await checkout({
      request: new Request('https://pitchlist.uk/api/billing/checkout', { method: 'POST', body: JSON.stringify(body) }),
      env: env()
    });
    return { status: response.status, data: await response.json(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

test('checkout needs business or consumer, the terms, and start-now from consumers', () => {
  assert.equal(checkoutAgreement({}), null);
  assert.equal(checkoutAgreement({ accept_terms: true }), null);
  assert.equal(checkoutAgreement({ accept_terms: true, customer_type: 'consumer' }), null, 'consumers must ask to start now');
  assert.equal(checkoutAgreement({ accept_terms: false, customer_type: 'business' }), null);
  assert.equal(checkoutAgreement({ accept_terms: true, customer_type: 'other' }), null);
  assert.equal(checkoutAgreement({ accept_terms: true, customer_type: 'business' }).start_now, 'no');
  assert.equal(checkoutAgreement({ accept_terms: true, customer_type: 'consumer', start_now: true }).start_now, 'yes');
});

test('checkout is refused before Stripe without the agreement', async () => {
  const r = await post({ email: 'trader@example.com' });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'terms_required');
  assert.equal(r.calls.length, 0, 'Stripe is not called');
});

test('the agreement is kept with the subscription at Stripe; trial and price unchanged', async () => {
  const r = await post({ email: 'trader@example.com', customer_type: 'business', accept_terms: true });
  assert.equal(r.status, 200);
  const stripe = r.calls.find(c => c.url.endsWith('/checkout/sessions')).body;
  assert.equal(stripe.get('subscription_data[metadata][customer_type]'), 'business');
  assert.equal(stripe.get('subscription_data[metadata][terms_version]'), TERMS_VERSION);
  assert.equal(stripe.get('metadata[start_now]'), 'no');
  assert.match(stripe.get('subscription_data[metadata][accepted_at]'), /^\d{4}-\d\d-\d\dT/);
  assert.equal(stripe.get('subscription_data[trial_period_days]'), '7');
  assert.equal(stripe.get('line_items[0][price]'), 'price_test');
});

test('the welcome email confirms the contract, with the 14-day right for consumers only', () => {
  const now = new Date('2026-12-01T10:00:00Z'), trial_end = Date.parse('2026-12-08T10:00:00Z') / 1000;
  const consumer = contractConfirmation({ customer_type: 'consumer', trial_end, terms_version: '1.0' }, now).join('\n');
  assert.match(consumer, /£4\.99 a month/);
  assert.match(consumer, /until 8 December 2026/);
  assert.match(consumer, /14-day right to cancel/);
  assert.match(consumer, /until 15 December 2026/);
  assert.match(consumer, /80 Cedar Drive/);
  const business = contractConfirmation({ customer_type: 'business', trial_end }, now).join('\n');
  assert.match(business, /does not apply/);
  assert.doesNotMatch(business, /refund any payment you have made in full/);
  const unknown = contractConfirmation({}, now).join('\n');
  assert.match(unknown, /14-day right to cancel/, 'no recorded choice: treated as a consumer');
  const mail = welcomeEmail('https://pitchlist.uk/find-pitches?access_token=x', { customer_type: 'business' });
  assert.match(mail.subject, /confirmation/);
  assert.match(mail.text, /access_token=x[\s\S]*confirms your contract/);
  assert.match(mail.html, /confirms your contract/);
  assert.doesNotMatch(welcomeEmail('https://x').text, /confirms your contract/);
});
