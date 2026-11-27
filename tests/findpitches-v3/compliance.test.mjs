// Compliance fixes (25 November 2026): keyed rate-limit identifiers and their
// transition (D2), retention clean-up (D3), checkout acceptance, contract
// confirmation and the 14-day cancellation (D9), and the direct-submissions
// switch that keeps today's site unchanged until Phase 2 is live.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker, { withoutSupplyLinks } from '../../platform/findpitches-v3/customer-worker.mjs';
import { rateLimit, rateLimitSecret } from '../../platform/findpitches-v3/customer-security.mjs';
import { requestLogin, issueChallenge, consumeChallenge } from '../../platform/findpitches-v3/customer-auth.mjs';
import { retentionTick, recordAcceptance, queueContractNotices, billingNoticeTick, coolingOff, coolingOffCancel, createInboxItem, inboxNotifyTick } from '../../platform/findpitches-v3/customer-compliance.mjs';
import { LEGAL_VERSIONS } from '../../platform/findpitches-v3/legal-versions.mjs';
import { BUSINESS, ADDRESS_LINE } from '../../platform/findpitches-v3/business.mjs';
import { hash } from '../../platform/findpitches-v3/contract.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';

const SECRET = 'r'.repeat(40), DAY = 86400000;
const at = (iso, days) => new Date(Date.parse(iso) + days * DAY).toISOString();
function env(t, extra = {}) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  return { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com',
    V3_SESSION_SECRET: 'fixture'.repeat(10), V3_RATE_LIMIT_SECRET: SECRET, V3_DIRECT_MAIL: 'outbox', V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000',
    CATALOGUE_KV: { get: async () => null }, ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } }, ...extra };
}
const MAIL = { V3_DIRECT_MAIL: 'send', V3_EMAIL_API_KEY: 'api-' + 'k'.repeat(30), V3_EMAIL_FROM: BUSINESS.email.hello };
function mailbox() { const sent = []; return { sent, fetcher: async (url, init) => { const b = JSON.parse(init.body); sent.push({ to: b.to[0], subject: b.subject, text: b.text_body, replyTo: b.custom_headers?.[0]?.value }); return new Response(JSON.stringify({ data: { succeeded: 1 } }), { status: 200 }); } }; }
const rows = (db, sql, ...a) => db.sqlite.prepare(sql).all(...a);
const one = (db, sql, ...a) => db.sqlite.prepare(sql).get(...a);
const customer = (db, email = 'trader@example.org') => { const id = 'cusv3_' + crypto.randomUUID(); db.sqlite.prepare('INSERT INTO customers(id,email,created_at) VALUES (?,?,?)').run(id, email, new Date().toISOString()); return { id, email }; };

// ---------------------------------------------------------------- D2
test('rate limits use keyed identifiers (never the address or its plain hash) and still limit', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), secret = rateLimitSecret(e);
  for (let i = 0; i < 3; i++) await rateLimit(db, 'login/ip/203.0.113.9', { limit: 3, now, secret });
  await assert.rejects(rateLimit(db, 'login/ip/203.0.113.9', { limit: 3, now, secret }), /rate_limited/);
  const keys = rows(db, 'SELECT key,seen_at FROM customer_rate_limits');
  assert.equal(keys.length, 1); assert.match(keys[0].key, /^k1:[a-f0-9]{64}$/);
  assert.notEqual(keys[0].key.slice(3), await hash('login/ip/203.0.113.9'), 'not the guessable unkeyed hash');
  assert.ok(!JSON.stringify(keys).includes('203.0.113.9')); assert.equal(keys[0].seen_at, now);
  assert.equal(rateLimitSecret({ V3_RATE_LIMIT_SECRET: 'short' }), null, 'a weak secret is not used');
  // Without the secret, limiting continues on the old identifier rather than switching off.
  for (let i = 0; i < 2; i++) await rateLimit(db, 'x', { limit: 2, now });
  await assert.rejects(rateLimit(db, 'x', { limit: 2, now }), /rate_limited/);
});

test('switching identifiers opens no gap: an old counter in the same window carries over, and old counters expire after 2 days', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), window = String(Math.floor(Date.parse(now) / 1000 / 3600));
  // As the migration leaves an existing counter: old unkeyed hash, seen 28 days ago, already at the limit in this window.
  db.sqlite.prepare('INSERT INTO customer_rate_limits(key,window,count,seen_at) VALUES (?,?,?,?)').run(await hash('login/email/a@example.org'), window, 5, at(now, -28));
  await assert.rejects(rateLimit(db, 'login/email/a@example.org', { limit: 5, now, secret: SECRET }), /rate_limited/, 'the limit holds across the change');
  await retentionTick(e, at(now, 1)); assert.equal(rows(db, 'SELECT * FROM customer_rate_limits WHERE key NOT LIKE ?', 'k1:%').length, 1, 'kept for now');
  await retentionTick(e, at(now, 3)); assert.equal(rows(db, 'SELECT * FROM customer_rate_limits WHERE key NOT LIKE ?', 'k1:%').length, 0, 'gone after two days');
});

test('the migration gives existing counters a time two days short of expiry', () => {
  const sql = fs.readFileSync(new URL('../../operations/findpitches-v3/customer-production-migrations/0005_compliance.sql', import.meta.url), 'utf8');
  assert.match(sql, /ALTER TABLE customer_rate_limits ADD COLUMN seen_at TEXT;/);
  assert.match(sql, /SET seen_at = strftime\('%Y-%m-%dT%H:%M:%fZ', 'now', '-28 days'\) WHERE seen_at IS NULL/);
  assert.ok(!/\bDROP\b|\bDELETE\b/i.test(sql.replace(/--.*$/gm, '')), 'additive only');
  assert.equal(sql, fs.readFileSync(new URL('../../operations/findpitches-v3/customer-migrations/0006_compliance.sql', import.meta.url), 'utf8'), 'preview and production migrations match');
});

test('sign-in links still work with keyed limits: five per address an hour, then refused, with nothing readable stored', async t => {
  const sent = [];
  const e = env(t, { V3_EMAIL_API_KEY: 'api-' + 'k'.repeat(30), V3_EMAIL_FROM: BUSINESS.email.hello }), now = new Date().toISOString();
  const fetcher = async (url, init) => { sent.push(JSON.parse(init.body).to[0]); return new Response(JSON.stringify({ data: { succeeded: 1 } }), { status: 200 }); };
  const req = () => new Request('https://findpitches.com/api/v3/session/login', { method: 'POST', headers: { 'CF-Connecting-IP': '198.51.100.7' } });
  for (let i = 0; i < 5; i++) await requestLogin(req(), e, { email: 'trader@example.org', next: '/' }, { now, fetcher });
  await assert.rejects(requestLogin(req(), e, { email: 'trader@example.org', next: '/' }, { now, fetcher }), /rate_limited/);
  assert.equal(sent.length, 5);
  assert.ok(rows(e.V3_CUSTOMER_DB, 'SELECT key FROM customer_rate_limits').every(r => r.key.startsWith('k1:')));
  assert.ok(!JSON.stringify(rows(e.V3_CUSTOMER_DB, 'SELECT * FROM customer_rate_limits')).match(/trader@|198\.51/));
});

// ---------------------------------------------------------------- D3
test('retention deletes only what is due, keeps active sessions, open cases and recent data, and is repeatable', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), c = customer(db);
  const ins = (sql, ...a) => db.sqlite.prepare(sql).run(...a);
  ins('INSERT INTO login_challenges VALUES (?,?,?,?,NULL,?)', 'old', 'a@example.org', '/', at(now, -2), at(now, -2));
  ins('INSERT INTO login_challenges VALUES (?,?,?,?,NULL,?)', 'new', 'b@example.org', '/', at(now, 0.01), now);
  ins('INSERT INTO customer_sessions VALUES (?,?,?,NULL,?)', 'expired', c.id, at(now, -31), at(now, -38));
  ins('INSERT INTO customer_sessions VALUES (?,?,?,NULL,?)', 'active', c.id, at(now, 6), now);
  ins('INSERT INTO customer_sessions VALUES (?,?,?,?,?)', 'revoked', c.id, at(now, 5), at(now, -31), at(now, -33));
  ins('INSERT INTO customer_rate_limits(key,window,count,seen_at) VALUES (?,?,?,?)', 'k1:old', '1', 1, at(now, -31));
  ins('INSERT INTO customer_rate_limits(key,window,count,seen_at) VALUES (?,?,?,?)', 'k1:new', '1', 1, at(now, -1));
  const inbox = (id, kind, status, created, resolved = null) => ins('INSERT INTO customer_inbox(id,kind,payload_json,created_at,status,resolved_at) VALUES (?,?,?,?,?,?)', id, kind, '{}', created, status, resolved);
  inbox('case-old-resolved', 'listing_report', 'resolved', at(now, -900), at(now, -731));
  inbox('case-old-open', 'complaint', 'open', at(now, -900));
  inbox('case-recent-resolved', 'listing_report', 'resolved', at(now, -100), at(now, -10));
  inbox('wait-old', 'waitlist', 'waiting', at(now, -731));
  inbox('wait-fulfilled', 'waitlist', 'resolved', at(now, -60), at(now, -31));
  inbox('wait-recent', 'waitlist', 'waiting', at(now, -10));
  ins("INSERT INTO direct_outbox(submission_id,template,recipient_hash,status,created_at) VALUES (NULL,'admin_inbox','h','sent',?)", at(now, -731));
  ins("INSERT INTO direct_outbox(submission_id,template,recipient_hash,status,created_at) VALUES ('ds_x','verify','h','sent',?)", at(now, -731));
  const r = await retentionTick(e, now);
  assert.equal(r.ok, true);
  assert.deepEqual(rows(db, 'SELECT token_hash FROM login_challenges').map(x => x.token_hash), ['new']);
  assert.deepEqual(rows(db, 'SELECT token_hash FROM customer_sessions ORDER BY token_hash').map(x => x.token_hash), ['active']);
  assert.deepEqual(rows(db, 'SELECT key FROM customer_rate_limits').map(x => x.key), ['k1:new']);
  assert.deepEqual(rows(db, 'SELECT id FROM customer_inbox ORDER BY id').map(x => x.id), ['case-old-open', 'case-recent-resolved', 'wait-recent']);
  assert.deepEqual(rows(db, 'SELECT submission_id FROM direct_outbox').map(x => x.submission_id), ['ds_x'], 'organiser email records follow their own retention');
  assert.deepEqual(await retentionTick(e, now), { ok: true, sign_in_links: 0, sessions: 0, rate_limits: 0, preview_access: 0, launch_requests: 0, cases: 0, notice_mail: 0 }, 'repeatable');
  assert.ok(one(db, "SELECT 1 FROM customer_operation_events WHERE kind='retention'"), 'observable');
  // A fresh sign-in link still works.
  const token = await issueChallenge(db, { email: 'c@example.org', next: '/', now });
  assert.ok((await consumeChallenge(db, token, now)).customer.id);
});

test('retention works in bounded batches and records a failure instead of throwing', async t => {
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString();
  const stmtIns = db.sqlite.prepare('INSERT INTO login_challenges VALUES (?,?,?,?,NULL,?)');
  for (let i = 0; i < 620; i++) stmtIns.run('t' + i, 'a@example.org', '/', at(now, -2), at(now, -2));
  assert.equal((await retentionTick(e, now)).sign_in_links, 500);
  assert.equal((await retentionTick(e, now)).sign_in_links, 120);
  const broken = { ...e, V3_CUSTOMER_DB: { prepare: () => { throw new Error('d1 down'); } } };
  const r = await retentionTick(broken, now);
  assert.equal(r.ok, false);
});

// ---------------------------------------------------------------- D9
test('checkout refuses to start without the business or consumer choice and the tick boxes, before Stripe is called, and records them when given', async t => {
  let stripeCalls = 0; const realFetch = globalThis.fetch; globalThis.fetch = async () => { stripeCalls++; return new Response('{}', { status: 500 }); }; t.after(() => { globalThis.fetch = realFetch; });
  const e = env(t), db = e.V3_CUSTOMER_DB, c = customer(db), now = new Date().toISOString();
  await assert.rejects(recordAcceptance(db, c, { accept_terms: true }, now), /terms_required/);
  await assert.rejects(recordAcceptance(db, c, { start_now: true }, now), /terms_required/);
  await assert.rejects(recordAcceptance(db, c, { accept_terms: true, start_now: true }, now), /terms_required/, 'business or consumer is required');
  await assert.rejects(recordAcceptance(db, c, { accept_terms: true, customer_type: 'consumer' }, now), /terms_required/, 'consumers ask to start now');
  await assert.rejects(recordAcceptance(db, c, { accept_terms: true, customer_type: 'charity', start_now: true }, now), /terms_required/);
  const id = await recordAcceptance(db, c, { accept_terms: true, start_now: true, customer_type: 'consumer', currency: 'GBP' }, now, LEGAL_VERSIONS.off);
  const a = one(db, 'SELECT * FROM terms_acceptances WHERE id=?', id);
  assert.deepEqual([a.terms_version, a.privacy_version, a.start_now, a.currency, a.accepted_at, a.customer_type], [LEGAL_VERSIONS.off.terms, LEGAL_VERSIONS.off.privacy, 1, 'GBP', now, 'consumer']);
  const b = one(db, 'SELECT * FROM terms_acceptances WHERE id=?', await recordAcceptance(db, c, { accept_terms: true, customer_type: 'business' }, now));
  assert.deepEqual([b.customer_type, b.start_now], ['business', 0], 'businesses are not asked to start now');
  // Through the site: no acceptance, no checkout (and no Stripe call).
  const token = await issueChallenge(db, { email: c.email, next: '/', now }), { cookie } = await consumeChallenge(db, token, now);
  const r0 = await worker.fetch(new Request('https://findpitches.com/api/v3/session'), e); const csrf = r0.headers.getSetCookie().find(x => x.startsWith('fp_csrf='))?.split(';')[0];
  const r = await worker.fetch(new Request('https://findpitches.com/api/v3/billing/checkout', { method: 'POST', headers: { origin: 'https://findpitches.com', cookie: cookie.split(';')[0] + '; ' + csrf, 'x-csrf-token': csrf.split('=')[1], 'content-type': 'application/json' }, body: JSON.stringify({ plan_id: 'pro_monthly', currency: 'GBP' }) }), e);
  assert.equal(r.status, 400); assert.equal((await r.json()).error, 'terms_required'); assert.equal(stripeCalls, 0);
});

function subscription(db, c, { id = 'sub_' + crypto.randomUUID().slice(0, 8), status = 'trialing', currency = 'GBP', now }) {
  const owner = one(db, 'SELECT stripe_id FROM stripe_customers WHERE customer_id=?', c.id)?.stripe_id ?? 'cus_' + c.id.slice(-12);
  db.sqlite.prepare('INSERT OR IGNORE INTO stripe_customers(customer_id,stripe_id,livemode,created_at) VALUES (?,?,1,?)').run(c.id, owner, now);
  db.sqlite.prepare("INSERT INTO stripe_subscriptions(id,customer_id,stripe_customer_id,price_id,market,status,period_end,trial_end,cancel_at_period_end,livemode,checked_at,currency,stripe_product_id) VALUES (?,?,?,?,'GLOBAL',?,?,?,0,1,?,?,?)")
    .run(id, c.id, owner, 'price_' + currency, status, at(now, 7), status === 'trialing' ? at(now, 7) : null, now, currency, 'prod_x');
  return id;
}

test('a new subscription gets one durable contract confirmation; earlier subscriptions get none', async t => {
  const e = env(t, MAIL), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), m = mailbox();
  const old = customer(db, 'existing@example.org'); subscription(db, old, { now });
  const c = customer(db); await recordAcceptance(db, c, { accept_terms: true, start_now: true, customer_type: 'consumer', currency: 'GBP' }, now);
  const sub = subscription(db, c, { now });
  await billingNoticeTick(e, now, m); await billingNoticeTick(e, at(now, 0.01), m);
  const notices = rows(db, 'SELECT * FROM billing_notices');
  assert.equal(notices.length, 1, 'only the subscription with an acceptance'); assert.equal(notices[0].subscription_id, sub); assert.equal(notices[0].status, 'sent');
  assert.equal(m.sent.length, 1, 'never twice');
  const body = m.sent[0].text;
  assert.equal(m.sent[0].to, c.email); assert.equal(m.sent[0].replyTo, BUSINESS.email.hello);
  for (const s of ['£4.99 a month (GBP)', 'Free trial: until', 'renews automatically every month', 'Cancel renewal', 'within 14 days', 'refund any payment you have made in full', 'Cancel within 14 days', 'I hereby give notice',
    `(version ${LEGAL_VERSIONS.off.terms})`, BUSINESS.legal_name, ADDRESS_LINE, BUSINESS.email.hello]) assert.ok(body.includes(s), s);
});

test('a confirmation that cannot be sent is retried with back-off, and sent once', async t => {
  const e = env(t, { V3_DIRECT_MAIL: 'send', V3_EMAIL_API_KEY: 'api-' + 'k'.repeat(30), V3_EMAIL_FROM: BUSINESS.email.hello }), db = e.V3_CUSTOMER_DB, now = new Date().toISOString();
  const c = customer(db); await recordAcceptance(db, c, { accept_terms: true, start_now: true, customer_type: 'consumer' }, now); subscription(db, c, { now });
  let ok = false; const fetcher = async () => new Response(JSON.stringify({ data: { succeeded: ok ? 1 : 0 } }), { status: ok ? 200 : 500 });
  await billingNoticeTick(e, now, { fetcher });
  let n = one(db, 'SELECT * FROM billing_notices'); assert.equal(n.status, 'pending'); assert.equal(n.attempts, 1); assert.ok(n.next_at > now);
  await billingNoticeTick(e, now, { fetcher }); assert.equal(one(db, 'SELECT attempts FROM billing_notices').attempts, 1, 'waits for its retry time');
  ok = true; await billingNoticeTick(e, n.next_at, { fetcher });
  n = one(db, 'SELECT * FROM billing_notices'); assert.equal(n.status, 'sent');
  assert.equal(rows(db, "SELECT * FROM direct_outbox WHERE template='contract_confirmation' AND status='sent'").length, 1);
  assert.ok(rows(db, "SELECT recipient,body_text FROM direct_outbox").every(r => r.recipient === null && r.body_text === null), 'production keeps no address or text');
});

test('the 14-day cancellation: one request stops renewal, records the refund for the administrator and tells the customer; then it is used up', async t => {
  const e = env(t, MAIL), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), m = mailbox();
  const c = customer(db); await recordAcceptance(db, c, { accept_terms: true, start_now: true, customer_type: 'consumer' }, now); const sub = subscription(db, c, { now }); await billingNoticeTick(e, now, m);
  assert.equal((await coolingOff(db, c, at(now, 13.9))).eligible, true);
  assert.equal((await coolingOff(db, c, at(now, 14.1))).eligible, false, 'not after 14 days');
  let cancels = 0;
  const r = await coolingOffCancel(e, c, { revision: 'r1' }, { now: at(now, 3), cancel: async () => { cancels++; return { subscription: { cancel_at_period_end: true } }; } });
  assert.equal(cancels, 1); assert.ok(r.cooling_off.refund_by);
  const kase = one(db, "SELECT * FROM customer_inbox WHERE kind='cooling_off_cancel'");
  assert.equal(kase.priority, 'urgent'); assert.equal(kase.subject_id, sub); assert.ok(kase.notify_next_at, 'the administrator is told');
  await billingNoticeTick(e, at(now, 3), m);
  assert.ok(m.sent.at(-1).subject === 'We have received your cancellation' && m.sent.at(-1).text.includes('refund any payment you have made in full'));
  await assert.rejects(coolingOffCancel(e, c, {}, { now: at(now, 4), cancel: async () => { cancels++; } }), /cooling_off_unavailable/);
  assert.equal(cancels, 1);
  await inboxNotifyTick(e, at(now, 3), m);
  const digest = m.sent.at(-1);
  assert.equal(digest.to, BUSINESS.email.hello); assert.match(digest.subject, /^URGENT/); assert.match(digest.text, /14-day cancellation/);
});

test('business subscribers: confirmation without the consumer 14-day right, and no 14-day cancellation online', async t => {
  const e = env(t, MAIL), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), m = mailbox();
  const c = customer(db); await recordAcceptance(db, c, { accept_terms: true, customer_type: 'business', currency: 'GBP' }, now); subscription(db, c, { now });
  await billingNoticeTick(e, now, m);
  const body = m.sent[0].text;
  assert.ok(body.includes('does not apply') && body.includes('not refunded') && body.includes('Cancel renewal'));
  assert.ok(!body.includes('refund any payment you have made in full') && !body.includes('I hereby give notice'));
  assert.equal(await coolingOff(db, c, at(now, 1)), null);
  await assert.rejects(coolingOffCancel(e, c, {}, { now: at(now, 1), cancel: async () => { throw new Error('must not cancel'); } }), /cooling_off_unavailable/);
});

// ---------------------------------------------------------------- the direct-submissions switch
test('with the switch off the site is today\'s site: organisers page, no supply pages or form, marked for the stylesheet', async t => {
  const off = env(t), on = env(t, { V3_DIRECT_SUBMISSIONS: 'live' });
  const get = async (e, p) => worker.fetch(new Request('https://findpitches.com' + p, { redirect: 'manual' }), e);
  assert.equal((await get(off, '/organisers.html')).status, 200);
  for (const p of ['/advertise-a-pitch/', '/advertise-a-pitch/submit/', '/us/advertise-vendor-space/']) assert.equal((await get(off, p)).status, 404, p);
  assert.match(await (await get(off, '/pricing/')).text(), /<html lang="en"[^>]* data-supply="off">/);
  assert.equal((await get(on, '/organisers.html')).status, 301);
  assert.equal((await get(on, '/advertise-a-pitch/')).status, 200);
  assert.ok(!(await (await get(on, '/pricing/')).text()).includes('data-supply="off"'));
  const css = fs.readFileSync(new URL('../../web/findpitches-v3-web/public/assets/css/fp.css', import.meta.url), 'utf8');
  assert.match(css, /\[data-supply="off"\] \.supply-only,\[data-supply="off"\] \[data-track="advertise_cta"\],\[data-supply="off"\] \.advertise-band\{display:none!important\}/);
  assert.match(css, /html:not\(\[data-supply="off"\]\) \.supply-off\{display:none!important\}/);
  const home = fs.readFileSync(new URL('../../web/findpitches-v3-web/public/index.html', import.meta.url), 'utf8');
  assert.match(home, /<div class="supply-off"[^>]*><a class="btn btn-flag" href="organisers.html">List your event<\/a>/, 'the original organiser section is kept for the off state');
  // While off, no served page links to a page that is not there: the links keep their place (hidden) without an
  // address. With the switch on they are links again, with nothing removed.
  const supplyLink = /href="(?:\/lang\/(?:de|fr))?\/(?:advertise-a-pitch\/|us\/advertise-vendor-space\/|submission-terms\/|organiser-privacy\/)/;
  for (const p of ['/', '/pricing/', '/organisers.html', '/privacy/', '/terms/']) { const r = await get(off, p); assert.equal(r.status, 200, p); assert.doesNotMatch(await r.text(), supplyLink, p); }
  const homeOn = await (await get(on, '/')).text();
  for (const p of ['/advertise-a-pitch/', '/advertise-a-pitch/markets-and-events/', '/advertise-a-pitch/hosting-traders-on-your-site/', '/advertise-a-pitch/ev-charging-stations/',
    '/advertise-a-pitch/car-parks-retail-and-business-parks/', '/advertise-a-pitch/pubs-and-hospitality/']) assert.ok(homeOn.includes(`href="${p}"`), 'on: ' + p);
  assert.equal(withoutSupplyLinks('<a href="/advertise-a-pitch/markets-and-events/" class="x">a</a><a href="/terms/">t</a><a href="/lang/de/submission-terms/">s</a><a href="/advertise-a-pitch/submit/?x=1">f</a>'),
    '<a class="x">a</a><a href="/terms/">t</a><a>s</a><a>f</a>');
  // Links the browser draws (navigation, footer, listing and SEO pages) carry an address only while the pages exist.
  for (const file of ['shell.js', 'pages/opportunity.js', 'pages/seo.js']) {
    const js = fs.readFileSync(new URL('../../web/findpitches-v3-web/public/assets/js/' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(js, /href="\/(?:advertise-a-pitch|submission-terms|organiser-privacy|us\/advertise-vendor-space)/, file);
    if (file === 'shell.js') assert.ok(js.includes("const supplyHref = FP.supplyHref = path => document.documentElement?.dataset?.supply === 'off' ? '' : ` href=\"${path}\"`;"));
    else assert.match(js, /\$\{FP\.supplyHref\(/, file);
  }
});

test('report notifications survive mail failures (retried, never lost) and respect the daily cap', async t => {
  const e = env(t, { ...MAIL, INBOX_NOTIFY_DAILY_CAP: '1' }), db = e.V3_CUSTOMER_DB, now = new Date().toISOString();
  const req = ip => new Request('https://findpitches.com/api/v3/inbox/listing_report', { method: 'POST', headers: { 'CF-Connecting-IP': ip } });
  const a = await createInboxItem(e, req('192.0.2.1'), 'listing_report', { opportunity_id: 'ent_' + 'b'.repeat(32), reason: 'closed' }, now);
  const b = await createInboxItem(e, req('192.0.2.2'), 'partnership_enquiry', { name: 'Sam', email: 'sam@example.org', message: 'Hello' }, now);
  let ok = false; const sent = [];
  const fetcher = async (url, init) => { if (!ok) return new Response('{}', { status: 503 }); sent.push(JSON.parse(init.body).to[0]); return new Response(JSON.stringify({ data: { succeeded: 1 } }), { status: 200 }); };
  await inboxNotifyTick(e, now, { fetcher });
  const failed = one(db, 'SELECT * FROM customer_inbox WHERE id=?', a.reference);
  assert.equal(failed.notified_at, null); assert.equal(failed.notify_attempts, 1); assert.ok(failed.notify_next_at > now, 'retried later');
  ok = true; await inboxNotifyTick(e, failed.notify_next_at, { fetcher });
  assert.deepEqual(sent, [BUSINESS.email.listings], "the retry is sent; a failed attempt does not use up that day's allowance");
  assert.ok(one(db, 'SELECT notify_next_at FROM customer_inbox WHERE id=?', b.reference).notify_next_at > now.slice(0, 10) + 'T23', 'over the daily cap: waits until tomorrow');
  const tomorrow = new Date(Date.parse(now.slice(0, 10)) + DAY + 60000).toISOString();
  await inboxNotifyTick(e, tomorrow, { fetcher }); await inboxNotifyTick(e, new Date(Date.parse(tomorrow) + DAY).toISOString(), { fetcher });
  assert.deepEqual(sent.sort(), [BUSINESS.email.hello, BUSINESS.email.listings].sort(), 'each case reaches the right address in the end');
  for (const id of [a.reference, b.reference]) assert.ok(one(db, 'SELECT notified_at FROM customer_inbox WHERE id=?', id).notified_at);
});

// ---------------------------------------------------------------- data protection requests
test('data protection requests: find and export what we hold, delete an account (anonymise when records must be kept), dry run by default', async t => {
  const { find, deleteAccount } = await import('../../operations/findpitches-v3/data-request.mjs');
  const e = env(t), db = e.V3_CUSTOMER_DB, now = new Date().toISOString(), q = sql => db.sqlite.prepare(sql).all();
  const free = customer(db, 'free@example.org'), paid = customer(db, 'paid@example.org');
  db.sqlite.prepare('INSERT INTO saved_opportunities VALUES (?,?,?)').run(free.id, 'ent_' + 'a'.repeat(32), now);
  db.sqlite.prepare('INSERT INTO customer_sessions VALUES (?,?,?,NULL,?)').run('s1', free.id, at(now, 7), now);
  await recordAcceptance(db, paid, { accept_terms: true, start_now: true, customer_type: 'consumer' }, now); subscription(db, paid, { now });
  await createInboxItem(e, new Request('https://findpitches.com/x', { headers: { 'CF-Connecting-IP': '192.0.2.9' } }), 'listing_report', { opportunity_id: 'ent_' + 'b'.repeat(32), reason: 'other', reply_email: 'free@example.org' }, now);
  const f = await find(q, 'Free@Example.org');
  assert.equal(f.account.email, 'free@example.org'); assert.equal(f.saved_opportunities.length, 1); assert.equal(f.sessions, 1); assert.equal(f.messages_and_cases.length, 1);
  const dry = await deleteAccount(q, 'free@example.org');
  assert.equal(dry.applied, false); assert.ok(one(db, 'SELECT 1 FROM customers WHERE id=?', free.id), 'dry run changes nothing');
  await deleteAccount(q, 'free@example.org', { apply: true });
  assert.equal(one(db, 'SELECT 1 FROM customers WHERE id=?', free.id), undefined);
  assert.equal(one(db, 'SELECT COUNT(*) AS n FROM customer_sessions WHERE customer_id=?', free.id).n, 0);
  const r = await deleteAccount(q, 'paid@example.org', { apply: true });
  assert.deepEqual(r.kept, ['Stripe references and subscription status', 'what was agreed at checkout']);
  const row = one(db, 'SELECT * FROM customers WHERE id=?', paid.id);
  assert.match(row.email, /^deleted\+.+@invalid\.invalid$/); assert.equal(row.profile_json, '{}');
  assert.equal(one(db, 'SELECT COUNT(*) AS n FROM terms_acceptances WHERE customer_id=?', paid.id).n, 1, 'agreement record kept');
  await assert.rejects(find(q, "x' OR 1=1 --"), /not an email address/);
});
