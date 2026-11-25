// End-to-end subscription test for the STAGING customer site, in Stripe TEST
// mode only. It never runs against production and cannot touch live billing:
//   - the site address must be the exact isolated staging origin;
//   - the Stripe key must start with sk_test_ (a live or restricted key is refused);
//   - every Stripe answer is checked, and a live-mode object stops the run;
//   - only made-up @example.com accounts are used (the site's operator-only
//     test sign-in accepts nothing else), so no real customer or email is involved.
//
// Step 1, once: create the test-mode price, billing portal and webhook endpoint.
//   STRIPE_TEST_KEY=sk_test_... SITE_URL=https://<staging site> \
//     node operations/findpitches-catalogue/staging-subscription-check.mjs --setup --state <private dir>
//   It writes <private dir>/stripe-test-private.json and prints the ids (never
//   the webhook secret). Then set the four Worker values listed in its output.
//
// Step 2: run the journey.
//   STRIPE_TEST_KEY=sk_test_... SITE_URL=https://<staging site> SITE_OPERATOR_TOKEN=... \
//     node operations/findpitches-catalogue/staging-subscription-check.mjs --run --state <private dir> [--out report.json] [--keep]
//   Unless --keep is given, the test customers it created in Stripe test mode
//   are deleted at the end.
//
// Step 3, afterwards: --teardown removes the test-mode webhook endpoint and
// archives the test price and product.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2), flag = name => args.includes(name), value = name => (flag(name) ? args[args.indexOf(name) + 1] : null);
const site = process.env.SITE_URL?.replace(/\/$/, ''), key = process.env.STRIPE_TEST_KEY, operator = process.env.SITE_OPERATOR_TOKEN, dir = value('--state'), outFile = value('--out');
const stop = message => { console.error(message); process.exit(2); };
if (!site || !key || !dir || !(flag('--setup') || flag('--run') || flag('--teardown'))) stop('usage: STRIPE_TEST_KEY=sk_test_... SITE_URL=https://<staging site> [SITE_OPERATOR_TOKEN=...] staging-subscription-check.mjs --setup|--run|--teardown --state <private dir>');
if (site !== 'https://findpitches-catalogue-staging-site.ctucker.workers.dev') stop('refusing: this test only runs against the exact isolated staging site');
if (['--setup', '--run', '--teardown'].filter(flag).length !== 1) stop('refusing: select exactly one operation');
if (!key.startsWith('sk_test_')) stop('refusing: STRIPE_TEST_KEY must be a Stripe test-mode secret key (sk_test_...)');
if (flag('--run') && !operator) stop('SITE_OPERATOR_TOKEN is required for --run');
fs.mkdirSync(dir, { recursive: true });
const stateFile = path.join(dir, 'stripe-test-private.json');
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { generation: crypto.randomUUID(), site };
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
if (state.site !== site) stop('refusing: this state directory belongs to a different site');
if (!flag('--teardown') && (state.price_archived || state.product_archived)) stop('refusing: this state was torn down; use a fresh private state directory');

// Stripe, test mode only, and only the object types this test needs.
const STRIPE_ROUTES = /^\/(products|prices|customers|payment_methods|subscriptions|webhook_endpoints|billing_portal\/configurations)(\/|$)/;
async function stripe(route, { method = 'GET', params = {}, idempotency } = {}) {
  if (!STRIPE_ROUTES.test(route)) throw new Error('stripe_route_not_allowed');
  const form = new URLSearchParams(params);
  const response = await fetch('https://api.stripe.com/v1' + route + (method === 'GET' && form.size ? '?' + form : ''), {
    method, signal: AbortSignal.timeout(30000),
    headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': '2024-06-20', ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(idempotency ? { 'Idempotency-Key': idempotency } : {}) },
    ...(method === 'POST' ? { body: form.toString() } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (data.livemode === true || data.data?.some?.(o => o.livemode === true)) throw new Error('live_stripe_object_refused');
  if (!response.ok) throw new Error('stripe_test_http_' + response.status + '_' + String(data.error?.code ?? data.error?.type ?? 'failed').replace(/[^a-z_]/g, ''));
  return data;
}

if (flag('--setup')) {
  const g = state.generation;
  if (!state.product_id) { state.product_id = (await stripe('/products', { method: 'POST', idempotency: 'fp-staging-product-' + g, params: { name: 'FindPitches Pro (staging test)', 'metadata[purpose]': 'findpitches_catalogue_staging' } })).id; save(); }
  if (!state.price_id) { state.price_id = (await stripe('/prices', { method: 'POST', idempotency: 'fp-staging-price-' + g, params: { product: state.product_id, currency: 'gbp', unit_amount: '499', 'recurring[interval]': 'month', 'metadata[purpose]': 'findpitches_catalogue_staging' } })).id; save(); }
  if (!state.portal_id) {
    try {
      state.portal_id = (await stripe('/billing_portal/configurations', { method: 'POST', idempotency: 'fp-staging-portal-' + g, params: { 'business_profile[headline]': 'FindPitches staging test', 'features[subscription_cancel][enabled]': 'true', 'features[subscription_cancel][mode]': 'at_period_end', 'features[invoice_history][enabled]': 'true', 'features[payment_method_update][enabled]': 'true', 'metadata[purpose]': 'findpitches_catalogue_staging' } })).id;
      delete state.portal_error;
    } catch (error) { state.portal_error = error.message; save(); stop('portal_setup_failed: state preserved for cleanup; no validation pass is possible'); }
    save();
  }
  if (!state.webhook_id) {
    const endpoint = await stripe('/webhook_endpoints', { method: 'POST', idempotency: 'fp-staging-webhook-' + g, params: { url: site + '/api/v3/stripe/webhook', 'enabled_events[0]': 'customer.subscription.updated', 'enabled_events[1]': 'customer.subscription.deleted', 'enabled_events[2]': 'checkout.session.completed', 'enabled_events[3]': 'invoice.payment_failed', 'enabled_events[4]': 'invoice.payment_succeeded', description: 'FindPitches catalogue staging (test mode)' } });
    state.webhook_id = endpoint.id; state.webhook_secret = endpoint.secret; save();
    fs.writeFileSync(path.join(dir, 'webhook-secret.txt'), endpoint.secret, { mode: 0o600 });
  }
  console.log(JSON.stringify({ test_mode: true, product_id: state.product_id, price_id: state.price_id, portal_id: state.portal_id ?? null, portal_error: state.portal_error ?? null, webhook_endpoint_id: state.webhook_id, webhook_secret_file: path.join(dir, 'webhook-secret.txt'),
    worker_values_to_set: { STRIPE_SECRET_KEY: 'your sk_test_ key', STRIPE_PRICE_ID: state.price_id, STRIPE_PORTAL_CONFIGURATION_ID: state.portal_id ?? '(not created)', STRIPE_WEBHOOK_SECRET: 'contents of the webhook secret file' } }, null, 2));
  process.exit(0);
}

if (flag('--teardown')) {
  const done = {};
  if (state.webhook_id) { await stripe('/webhook_endpoints/' + state.webhook_id, { method: 'DELETE' }); done.webhook_endpoint = 'deleted'; delete state.webhook_id; delete state.webhook_secret; save(); fs.rmSync(path.join(dir, 'webhook-secret.txt'), { force: true }); }
  const cleanup = await cleanupCustomers();
  if (cleanup.length) stop('customer_cleanup_failed: retry teardown with retained private state');
  if (state.portal_id && !state.portal_deactivated && !state.portal_neutralized) {
    const route='/billing_portal/configurations/' + state.portal_id, portal=await stripe(route);
    if (portal.is_default) {
      // Stripe cannot deactivate a sandbox's default configuration. Do not
      // replace account defaults; disable every feature on this run-owned one.
      const neutral=await stripe(route,{method:'POST',params:{'features[customer_update][enabled]':'false','features[invoice_history][enabled]':'false','features[payment_method_update][enabled]':'false','features[subscription_cancel][enabled]':'false','features[subscription_update][enabled]':'false','login_page[enabled]':'false'}});
      if(neutral.login_page?.enabled!==false||Object.values(neutral.features??{}).some(feature=>feature.enabled!==false))stop('default_portal_neutralization_unconfirmed');
      state.portal_neutralized=true;done.portal='default_retained_all_features_disabled';
    } else {await stripe(route,{method:'POST',params:{active:'false'}});state.portal_deactivated=true;done.portal='deactivated';}
    save();
  }
  if (state.price_id && !state.price_archived) { await stripe('/prices/' + state.price_id, { method: 'POST', params: { active: 'false' } }); state.price_archived = true; done.price = 'archived'; save(); }
  if (state.product_id && !state.product_archived) { await stripe('/products/' + state.product_id, { method: 'POST', params: { active: 'false' } }); state.product_archived = true; done.product = 'archived'; save(); }
  save(); console.log(JSON.stringify(done)); process.exit(0);
}

// --run
if (!state.price_id || !state.portal_id || !state.webhook_id || !state.webhook_secret) stop('run a complete --setup first (price, portal and webhook required)');
const checks = [], report = { site, started_at: new Date().toISOString(), test_mode_only: true, checks, notes: [] };
const check = (name, condition, detail) => { checks.push({ name, pass: Boolean(condition), ...(detail !== undefined ? { detail } : {}) }); console.log((condition ? 'PASS ' : 'FAIL ') + name); if (!condition) throw new Error('check_failed_' + name); };
function client() {
  const jar = new Map();
  return async function call(route, { method = 'GET', body, asOperator = false, raw = false } = {}) {
    const response = await fetch(site + route, { method, redirect: 'manual', signal: AbortSignal.timeout(60000),
      headers: { ...(asOperator ? { Authorization: 'Bearer ' + operator } : {}), Cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '), Origin: site, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'x-csrf-token': jar.get('fp_csrf') ?? '' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(';')[0], i = first.indexOf('='); jar.set(first.slice(0, i), first.slice(i + 1)); }
    const data = await response.json().catch(() => null);
    if (!raw && response.status >= 400) throw Object.assign(new Error('site_http_' + response.status + '_' + (data?.error ?? 'request_failed')), { route });
    return { status: response.status, data };
  };
}
async function signIn(kind) {
  const call = client();
  await call('/preview/access', { method: 'POST', asOperator: true });
  await call('/api/v3/session');
  const email = 'fp-staging-' + kind + '-' + state.generation.slice(0, 8) + '-' + Date.now().toString(36) + '@example.com';
  const link = (await call('/preview/test-login', { method: 'POST', asOperator: true, body: { email } })).data.dev_link;
  check(kind + '_sign_in_link_accepted', (await call(link)).status === 303);
  check(kind + '_signed_in', (await call('/api/v3/session')).data.signed_in === true);
  (state.accounts ??= {})[kind] = { email }; save();
  return call;
}
const locked = r => r.access?.locked === true && !r.access.source_url && !r.access.application_url;
const session = async call => (await call('/api/v3/session')).data;
// Tell the site that something changed for this customer, as Stripe would, with a correctly signed test event.
let eventNumber = 0;
async function signedEvent(customerId, { secret = state.webhook_secret, type = 'customer.subscription.updated' } = {}) {
  const payload = JSON.stringify({ id: 'evt_fpstaging_' + state.generation.replaceAll('-', '') + '_' + Date.now().toString(36) + (eventNumber++), type, livemode: false, data: { object: { customer: customerId } } });
  const t = Math.floor(Date.now() / 1000), v1 = crypto.createHmac('sha256', secret).update(t + '.' + payload).digest('hex');
  const send = async () => { const r = await fetch(site + '/api/v3/stripe/webhook', { method: 'POST', headers: { 'Stripe-Signature': `t=${t},v1=${v1}` }, body: payload, signal: AbortSignal.timeout(30000) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  return { first: await send(), send };
}
// The site re-reads Stripe on a signed event, or by itself once its copy is a minute old.
async function tierBecomes(call, customerId, wanted) {
  if (state.webhook_secret) await signedEvent(customerId);
  for (let attempt = 0; attempt < 9; attempt++) {
    const s = await session(call);
    if (s.access?.tier === wanted) return s;
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
  return session(call);
}

try {
  // Configuration: the site itself confirms it is talking to Stripe test mode with the right price.
  const admin = client();
  const price = (await admin('/preview/stripe/validate', { method: 'POST', asOperator: true })).data;
  check('site_uses_stripe_test_mode', price.test_mode === true);
  check('price_is_gbp_4_99_monthly', price.price_valid === true && price.currency === 'gbp' && price.unit_amount === 499 && price.interval === 'month');

  // A signed-in visitor without a subscription: listings are visible, application details are not.
  const free = await signIn('free');
  const list = (await free('/api/v3/opportunities?market=GB&page_size=5')).data;
  check('uk_listings_served', list.total > 0 && list.results.length > 0, { total: list.total });
  check('free_account_sees_no_application_details', list.results.every(locked));
  const id = list.results[0].id;
  check('free_account_detail_page_redacted', locked((await free('/api/v3/opportunities/' + id)).data.opportunity));
  check('free_account_tier', (await session(free)).access?.tier === 'free');

  // Checkout: the site creates a Stripe Checkout page in test mode; asking twice returns the same one.
  const paying = await signIn('subscriber'), account = state.accounts.subscriber;
  const first = (await paying('/api/v3/billing/checkout', { method: 'POST', body: { market: 'GB', plan_id: 'pro_monthly', accept_terms: true, customer_type: 'consumer', start_now: true } })).data;
  const again = (await paying('/api/v3/billing/checkout', { method: 'POST', body: { market: 'GB', plan_id: 'pro_monthly', accept_terms: true, customer_type: 'consumer', start_now: true } })).data;
  check('checkout_page_created', String(first.checkout_url).startsWith('https://checkout.stripe.com/'));
  check('checkout_repeat_is_same_page', first.checkout_url === again.checkout_url);
  report.notes.push('The Checkout page itself is not driven by this script. To see it, open the checkout URL in a browser while signed in and pay with the Stripe test card 4242 4242 4242 4242.');

  // The Stripe customer the site created for this account.
  const owners = (await stripe('/customers', { params: { email: account.email, limit: '3' } })).data;
  check('one_test_mode_stripe_customer', owners.length === 1 && owners[0].livemode === false && /^cusv3_/.test(owners[0].metadata?.findpitches_v3_customer_id ?? ''));
  const owner = owners[0]; account.stripe_customer_id = owner.id; save();

  // Start the subscription with the 7-day trial, as Checkout would, using Stripe's test card.
  const card = await stripe('/payment_methods', { method: 'POST', idempotency: 'fp-staging-card-' + owner.id, params: { type: 'card', 'card[token]': 'tok_visa' } });
  await stripe('/payment_methods/' + card.id + '/attach', { method: 'POST', idempotency: 'fp-staging-attach-' + owner.id, params: { customer: owner.id } });
  const sub = await stripe('/subscriptions', { method: 'POST', idempotency: 'fp-staging-sub-' + owner.id, params: { customer: owner.id, 'items[0][price]': state.price_id, default_payment_method: card.id, 'metadata[findpitches_v3_customer_id]': owner.metadata.findpitches_v3_customer_id, trial_period_days: '7' } });
  account.subscription_id = sub.id; save();
  check('stripe_subscription_is_trialing', sub.status === 'trialing' && sub.livemode === false);
  check('stripe_trial_is_exactly_seven_days', sub.trial_end - sub.trial_start === 7 * 86400);

  const trial = await tierBecomes(paying, owner.id, 'trial');
  check('trial_recognised_by_site', trial.access?.tier === 'trial', { status: trial.access?.status });
  const duplicateCheckout = await paying('/api/v3/billing/checkout', { method: 'POST', body: { market: 'GB', plan_id: 'pro_monthly', accept_terms: true, customer_type: 'consumer', start_now: true }, raw: true });
  check('subscribed_account_cannot_start_second_trial', duplicateCheckout.status === 409 && duplicateCheckout.data?.error === 'subscription_exists');
  const open = (await paying('/api/v3/opportunities/' + id)).data.opportunity;
  check('trial_unlocks_application_details', open.access?.locked === false && /^https:\/\//.test(open.access.application_url ?? ''));
  const listOpen = (await paying('/api/v3/opportunities?market=GB&page_size=5')).data;
  check('trial_unlocks_listing_results', listOpen.results.every(r => r.access?.locked === false));
  // The other account, at the same moment, still sees nothing: access is per customer, decided by the server.
  check('free_account_still_redacted', locked((await free('/api/v3/opportunities/' + id)).data.opportunity));
  const us = (await paying('/api/v3/opportunities?market=US&page_size=1')).data;
  check('test_subscription_does_not_unlock_us', us.results.length > 0 && us.results.every(locked));
  report.notes.push('Test-mode subscriptions are UK-scoped by the site (live subscriptions are global). US result for the test subscriber locked: ' + (us.results.length ? us.results[0].access?.locked : 'no US results'));

  // Trial ends: Stripe charges the test card and the subscription becomes active.
  const ended = await stripe('/subscriptions/' + sub.id, { method: 'POST', params: { trial_end: 'now' } });
  check('stripe_subscription_active_after_trial', ended.status === 'active');
  const pro = await tierBecomes(paying, owner.id, 'pro');
  check('paid_subscription_recognised', pro.access?.tier === 'pro');

  // Cancel at period end: access continues until the paid period is over.
  await stripe('/subscriptions/' + sub.id, { method: 'POST', params: { cancel_at_period_end: 'true' } });
  if (state.webhook_secret) await signedEvent(owner.id); else await new Promise(resolve => setTimeout(resolve, 65000));
  const cancelling = await session(paying);
  check('cancelled_keeps_access_until_period_end', cancelling.access?.tier === 'pro' && cancelling.access.cancel_at_period_end === true);

  // Billing portal (manage or cancel), if a portal configuration was created.
  if (state.portal_id) {
    const portal = await paying('/api/v3/billing/portal', { method: 'POST', body: {}, raw: true });
    check('billing_portal_session_created', portal.status === 200 && String(portal.data?.url).startsWith('https://billing.stripe.com/'));
    report.notes.push('Billing portal request: HTTP ' + portal.status + (portal.data?.portal_url || portal.data?.url ? ' with a Stripe test-mode portal link' : ''));
  }

  // Webhook handling: a wrong signature is refused, a replay is recognised.
  if (state.webhook_secret) {
    const forged = await signedEvent(owner.id, { secret: 'whsec_' + 'x'.repeat(32) });
    check('forged_webhook_refused', forged.first.status === 403);
    const genuine = await signedEvent(owner.id);
    check('signed_webhook_accepted', genuine.first.status === 200 && genuine.first.data?.received === true);
    const replay = await genuine.send();
    check('webhook_replay_recognised', replay.status === 200 && replay.data?.duplicate === true);
    report.notes.push('Stripe also sends its own test events to the registered endpoint; see the endpoint in the Stripe test dashboard for their delivery results.');
  } else report.notes.push('No webhook secret in the state file: signed-event checks skipped, changes were picked up by the site\'s own one-minute refresh.');

  // Subscription ends: access is removed and the details are redacted again.
  await stripe('/subscriptions/' + sub.id, { method: 'DELETE' });
  const lapsed = await tierBecomes(paying, owner.id, 'free');
  check('ended_subscription_loses_access', lapsed.access?.tier === 'free');
  check('ended_subscription_redacted_again', locked((await paying('/api/v3/opportunities/' + id)).data.opportunity));

  await paying('/api/v3/session/logout', { method: 'POST' });
  check('sign_out_ends_session', (await session(paying)).signed_in === false);
  report.result = 'passed';
} catch (error) {
  report.result = 'failed'; report.error = /^[a-z0-9_]+$/.test(error.message) ? error.message : 'unexpected_error'; report.error_route = error.route ?? null;
  process.exitCode = 1;
} finally {
  if (!flag('--keep')) {
    report.cleanup_failures = await cleanupCustomers();
    if (report.cleanup_failures.length) { report.result = 'failed'; report.error ??= 'customer_cleanup_failed'; process.exitCode = 1; }
  }
  save();
  report.finished_at = new Date().toISOString(); report.passed = checks.filter(c => c.pass).length; report.failed = checks.filter(c => !c.pass).length;
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, passed: report.passed, failed: report.failed, error: report.error ?? null, notes: report.notes }, null, 2));
}

async function cleanupCustomers() {
  const failures = [];
  for (const [kind, account] of Object.entries(state.accounts ?? {})) if (account.stripe_customer_id) {
    try {
      const deleted = await stripe('/customers/' + account.stripe_customer_id, { method: 'DELETE' });
      if (deleted.deleted !== true) throw new Error('customer_delete_not_confirmed');
      account.stripe_customer_deleted = true;
      delete account.stripe_customer_id;
      delete account.cleanup_error;
    } catch { account.cleanup_error = 'customer_delete_failed'; failures.push(kind); }
    save();
  }
  return failures;
}
