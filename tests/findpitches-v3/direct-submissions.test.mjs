// Direct submissions phase 2: the organiser form, verification, moderation,
// durable delivery to the catalogue, the availability lifecycle, rollback
// reconciliation, retention, measurement, the supply-side pages and the
// guarantee that private and subscriber-only details never reach the public.
import * as compliance from '../../platform/findpitches-v3/customer-compliance.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import customerWorker from '../../platform/findpitches-v3/customer-worker.mjs';
import catalogueWorker, { rebuild } from '../../platform/findpitches-catalogue/worker.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';
import { openCatalogue } from '../../operations/findpitches-catalogue/local.mjs';
import { issueChallenge, consumeChallenge, grantPreview } from '../../platform/findpitches-v3/customer-auth.mjs';
import { csrfValue } from '../../platform/findpitches-v3/customer-security.mjs';
import * as core from '../../platform/findpitches-v3/direct-core.mjs';
import { SUPPLY_PAGES } from '../../platform/findpitches-v3/customer-worker.mjs';
import { readCatalogue, present } from '../../platform/findpitches-v3/customer-catalogue.mjs';

const SITE = 'https://findpitches.com', DIRECT = 'direct-token-fixture-0123456789', INGEST = 'ingest-token-fixture-0123456789', OPERATOR = 'operator-token-fixture-0123456789';
const SECRET = 'fixture'.repeat(10), ADMIN = 'admin@example.com';
const PRIVATE = ['owner.private@example.org', '07700 900123', 'Pat Owner'];
const ENQUIRY = ['enquiries@riverside-hub.example.org', '+44 20 7946 0000'];

// Network stubs: Cloudflare Turnstile and SMTP2GO. Nothing leaves the test.
const realFetch = globalThis.fetch;
const sent = [];
test.before(() => { globalThis.fetch = async (url, init) => {
  if (String(url).includes('turnstile/v0/siteverify')) return new Response(JSON.stringify({ success: String(init.body).includes('response=ok-token') }));
  if (String(url).includes('api.smtp2go.com')) { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ data: { succeeded: 1 } })); }
  throw new Error('unexpected network call ' + url);
}; });
test.after(() => { globalThis.fetch = realFetch; });

function stack(t, { mode = 'restricted_shadow_preview', extra = {} } = {}) {
  const catDb = openCatalogue(), store = new Map();
  const kv = { put: async (k, v) => { store.set(k, v); }, get: async (k, o) => { const v = store.get(k); return v === undefined ? null : o?.type === 'json' ? JSON.parse(v) : v; } };
  const catEnv = { CATALOGUE_DB: catDb, CATALOGUE_KV: kv, CATALOGUE_INGEST_TOKEN: INGEST, CATALOGUE_OPERATOR_TOKEN: OPERATOR, CATALOGUE_DIRECT_TOKEN: DIRECT };
  const migrations = mode === 'production_public' ? 'customer-production-migrations' : 'customer-migrations';
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/' + migrations + '/', import.meta.url) });
  t.after(() => { db.close(); catDb.close(); });
  let catalogueUp = true;
  const env = {
    V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: mode, V3_STRIPE_MODE: mode === 'production_public' ? 'live' : 'unconfigured', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_ACCOUNT_RECOVERY_ENABLED: 'true',
    V3_PUBLIC_ORIGIN: SITE, V3_SESSION_SECRET: SECRET, V3_PRODUCTION_OPERATOR_TOKEN: 'operator_fixture'.repeat(5), V3_STAGING_TOKEN: 'fixture',
    V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000', CATALOGUE_KV: kv,
    ASSETS: { fetch: async u => { try { return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + new URL(u).pathname.slice(1), import.meta.url))); } catch { return new Response('', { status: 404 }); } } },
    V3_DIRECT_SUBMISSIONS: 'staging', V3_DIRECT_MAIL: 'outbox', TURNSTILE_SECRET: 'test-secret', TURNSTILE_SITE_KEY: '1x00000000000000000000AA', V3_ADMIN_EMAILS: ADMIN,
    CATALOGUE: { fetch: async (u, init) => { if (!catalogueUp) throw new Error('catalogue down'); return catalogueWorker.fetch(new Request(u, init), catEnv); } }, CATALOGUE_DIRECT_TOKEN: DIRECT,
    ...extra,
  };
  const jar = {};
  const take = r => { for (const c of r.headers.getSetCookie?.() ?? []) { const [nv] = c.split(';'); const i = nv.indexOf('='); jar[nv.slice(0, i)] = nv.slice(i + 1); } return r; };
  const cookieHeader = () => Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
  const call = async (path, { method = 'GET', json, form, headers = {}, ua } = {}) => {
    const h = { cookie: cookieHeader(), origin: SITE, ...(ua ? { 'user-agent': ua } : {}), ...headers };
    let body;
    if (json !== undefined) { h['content-type'] = 'application/json'; h['x-csrf-token'] = jar.fp_csrf ?? ''; body = JSON.stringify(json); }
    if (form !== undefined) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    return take(await customerWorker.fetch(new Request(SITE + path, { method, headers: h, body, redirect: 'manual' }), env));
  };
  const signIn = async email => { const token = await issueChallenge(db, { email, next: '/ops/submissions', now: new Date().toISOString() }); const { cookie } = await consumeChallenge(db, token, new Date().toISOString()); take({ headers: { getSetCookie: () => [cookie] } }); };
  const signOut = () => { delete jar['__Host-fp_v3_session']; };
  return { env, catEnv, db, catDb, kv, store, call, jar, signIn, signOut, setCatalogue: up => { catalogueUp = up; } };
}
async function preview(s) { const c = await grantPreview(s.db, new Date().toISOString()); const [nv] = c.split(';'); const i = nv.indexOf('='); s.jar[nv.slice(0, i)] = nv.slice(i + 1); await s.call('/api/v3/session'); }
const minutes = (iso, m) => new Date(Date.parse(iso) + m * 60000).toISOString();
async function submission(s, extra = {}) {
  const form_token = await core.formToken(s.env, new Date(Date.now() - 10000).toISOString());
  return s.call('/api/v3/direct/submissions', { method: 'POST', json: {
    form_token, turnstile_token: 'ok-token', country: 'GB', title: 'Free coffee van pitch at Riverside charging hub', category: 'concession', arrangement: 'permanent',
    description: 'A free pitch beside eight rapid chargers.\n\nDrivers usually wait twenty minutes or more.', sells: ['food'], trader_types: 'Coffee van or breakfast trader',
    address: 'Unit 4, Riverside Business Park', town: 'Abergele', region: 'Wales', postcode: 'LL22 7ZZ', free_pitch: true, electricity: 'yes', water: 'no', toilets: 'arranged',
    trading: 'Every day, 7am to 7pm', organisation: 'Riverside Charging Ltd', contact_name: 'Pat Owner', contact_email: 'owner.private@example.org', contact_phone: '07700 900123',
    enquiry_mode: 'separate', enquiry_name: 'Site team', enquiry_email: ENQUIRY[0], enquiry_phone: ENQUIRY[1], authorised: true, accept_terms: true, ...extra } });
}
// One discovered listing, so withdrawing a direct one never empties the catalogue (the rebuild refuses that).
async function seed(s) {
  await catalogueWorker.fetch(new Request('https://c/ingest', { method: 'POST', headers: { authorization: 'Bearer ' + INGEST }, body: JSON.stringify({ records: [{ schema_version: 'findpitches-discovery-export-v1', opportunity_id: 'fdx1_' + '9'.repeat(20), channel: 'current', lifecycle_event: 'UNCHANGED', export_readiness: 'READY', country_code: 'GB', event_name: 'Leeds Makers Market', organiser: 'Makers', location: 'Leeds', application_state: 'ROLLING', source_url: 'https://makers.example.org.uk/leeds', last_checked: new Date().toISOString() }] }) }), s.catEnv);
  await rebuild(s.catEnv, new Date().toISOString());
}
const outbox = (s, template) => s.db.sqlite.prepare('SELECT * FROM direct_outbox WHERE template=? ORDER BY id DESC').get(template);
const tokenFrom = (s, template) => outbox(s, template).body_text.match(/\?t=([a-f0-9]{64})/)[1];
const subRow = (s, id) => s.db.sqlite.prepare('SELECT * FROM direct_submissions WHERE id=?').get(id);
const onlySub = s => s.db.sqlite.prepare('SELECT * FROM direct_submissions ORDER BY created_at DESC').get();
async function adminPost(s, path, form) { const page = await s.call(path); await page.text(); return s.call(path, { method: 'POST', form: { csrf: s.jar.fp_csrf, ...form } }); }
async function verifyAndApprove(s) {
  const t = tokenFrom(s, 'verify');
  assert.equal((await s.call('/advertise-a-pitch/verify/', { method: 'POST', form: { t } })).status, 200);
  const sub = onlySub(s);
  await s.signIn(ADMIN);
  const r = await adminPost(s, '/ops/submissions/' + sub.id, { action: 'approve', takeover: 'none' });
  assert.equal(r.status, 303);
  return subRow(s, sub.id);
}

test('supply pages are server-rendered, indexable, canonical, linked and in the sitemap; the organisers page redirects; the form is not indexed', async t => {
  const s = stack(t, { mode: 'production_public' });
  // A catalogue snapshot so the site can serve.
  await catalogueWorker.fetch(new Request('https://c/ingest', { method: 'POST', headers: { authorization: 'Bearer ' + INGEST }, body: JSON.stringify({ records: [{ schema_version: 'findpitches-discovery-export-v1', opportunity_id: 'fdx1_' + '1'.repeat(20), channel: 'current', lifecycle_event: 'UNCHANGED', export_readiness: 'READY', country_code: 'GB', event_name: 'Makers Market', organiser: 'Makers', location: 'Leeds', application_state: 'ROLLING', source_url: 'https://makers.example.org.uk/a', last_checked: new Date().toISOString() }] }) }), s.catEnv);
  await rebuild(s.catEnv, new Date().toISOString());
  for (const [path, file] of Object.entries(SUPPLY_PAGES)) {
    const r = await s.call(path), html = await r.text();
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.get('x-robots-tag'), 'index,follow', path);
    assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}${path}">`), path);
    assert.equal((html.match(/rel="canonical"/g) ?? []).length, 1, path + ' one canonical');
    assert.match(html, /<h1>[^<]{10,}<\/h1>/, path);
    assert.match(html, /application\/ld\+json[\s\S]*"FAQPage"/, path);
    assert.match(html, /href="\/advertise-a-pitch\/submit\/"/, path + ' links to the form without JavaScript');
    assert.ok(html.includes('No commission'), path);
    assert.ok(fs.existsSync(new URL('../../web/findpitches-v3-web/public/' + file, import.meta.url)));
  }
  const titles = await Promise.all(Object.keys(SUPPLY_PAGES).map(async p => (await (await s.call(p)).text()).match(/<title>([^<]*)<\/title>/)[1]));
  assert.equal(new Set(titles).size, titles.length, 'unique titles');
  assert.equal(titles[0], 'Advertise Your Street Food Pitch for Free | FindPitches');
  const hub = await (await s.call('/advertise-a-pitch/')).text();
  assert.match(hub, /<h1>Advertise Your Street Food Pitch – Completely Free<\/h1>/);
  for (const word of ['market stall', 'craft', 'coffee van', 'festival']) assert.ok(hub.toLowerCase().includes(word), 'not only food: ' + word);
  assert.match(hub, /hreflang="en-US" href="https:\/\/findpitches.com\/us\/advertise-vendor-space\/"/);
  const sitemap = await (await s.call('/sitemap.xml')).text();
  for (const p of Object.keys(SUPPLY_PAGES)) assert.ok(sitemap.includes(`<loc>${SITE}${p}</loc>`), 'sitemap ' + p);
  assert.ok(!sitemap.includes('organisers') && !sitemap.includes('/submit/'));
  for (const p of ['/organisers.html', '/organisers/']) { const r = await s.call(p); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), '/advertise-a-pitch/'); }
  const form = await s.call('/advertise-a-pitch/submit/');
  assert.equal(form.status, 200);
  assert.equal(form.headers.get('x-robots-tag'), 'noindex,follow');
  assert.match(form.headers.get('content-security-policy'), /script-src 'self' https:\/\/challenges.cloudflare.com/);
  assert.doesNotMatch((await s.call('/advertise-a-pitch/')).headers.get('content-security-policy'), /challenges/, 'Turnstile is allowed on the form only');
  // Country and region pages carry the advertise band in their server-rendered HTML.
  assert.match(await (await s.call('/uk/')).text(), /Have a pitch to fill\?[\s\S]*href="\/advertise-a-pitch\/"/);
});

test('a submission is protected: CSRF, form timing, Turnstile, honeypot, validation and rate limits', async t => {
  const s = stack(t); await preview(s);
  // A wrong CSRF value: refused before anything is read.
  assert.equal((await s.call('/api/v3/direct/submissions', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': 'wrong' } })).status, 403);
  const fresh = await core.formToken(s.env, new Date().toISOString());
  assert.equal((await (await submission(s, { form_token: fresh })).json()).error, 'too_fast');
  assert.equal((await (await submission(s, { form_token: '1700000000000.forged' })).json()).error, 'form_invalid');
  assert.equal((await (await submission(s, { turnstile_token: 'bad' })).json()).error, 'verification_failed');
  const bad = await submission(s, { title: '', contact_email: 'nope', authorised: false, sells: [], trader_types: '' });
  assert.equal(bad.status, 422);
  assert.deepEqual(Object.keys((await bad.json()).fields).sort(), ['authorised', 'contact_email', 'sells', 'title']);
  // The honeypot looks like success and stores nothing.
  const pot = await submission(s, { company_website: 'http://spam.example' });
  assert.equal(pot.status, 201);
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM direct_submissions').get().n, 0);
  // Five attempts an hour from one address: the five above used them up.
  assert.equal((await submission(s, { contact_email: 'owner6@example.org' })).status, 429);
  // Every attempt was refused: nothing stored, nothing sent.
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM direct_submissions').get().n, 0);
  assert.equal(sent.length, 0);
});

test('the whole path: verify by POST only, approve, pending is not live, delivery and the rebuild make it live, and only then is the organiser told', async t => {
  const s = stack(t); await preview(s);
  const r = await submission(s);
  assert.equal(r.status, 201);
  const sub0 = onlySub(s);
  assert.equal(sub0.status, 'unverified');
  // Outside production every email is held in the outbox, never sent.
  assert.equal(outbox(s, 'verify').status, 'held');
  assert.equal(outbox(s, 'verify').recipient, 'owner.private@example.org');
  assert.equal(sent.length, 0);
  // Opening the link (as an email scanner would) changes nothing.
  const t0 = tokenFrom(s, 'verify');
  const look = await s.call('/advertise-a-pitch/verify/?t=' + t0);
  assert.equal(look.status, 200);
  assert.equal(subRow(s, sub0.id).status, 'unverified');
  // A POST from another site is refused.
  assert.equal((await s.call('/advertise-a-pitch/verify/', { method: 'POST', form: { t: t0 }, headers: { origin: 'https://evil.example' } })).status, 403);
  const sub = await verifyAndApprove(s);
  assert.equal(sub.status, 'approved');
  assert.equal(sub.delivery_state, 'pending');
  assert.ok(outbox(s, 'admin_new'), 'administrator told about the verified submission');
  // The verify link works once.
  assert.equal((await s.call('/advertise-a-pitch/verify/', { method: 'POST', form: { t: t0 } })).status, 410);
  let now = new Date().toISOString();
  await core.directTick(s.env, now);
  assert.equal(subRow(s, sub.id).delivery_state, 'awaiting_verification');
  assert.equal(outbox(s, 'live'), undefined, 'not told it is live before the site serves it');
  // Not on the site until the catalogue rebuilds.
  now = minutes(now, 6); await core.directTick(s.env, now);
  assert.equal(subRow(s, sub.id).status, 'approved');
  await rebuild(s.catEnv, now);
  now = minutes(now, 6); await core.directTick(s.env, now);
  const live = subRow(s, sub.id);
  assert.equal(live.status, 'published'); assert.equal(live.delivery_state, 'live');
  assert.ok(outbox(s, 'live').body_text.includes('/uk/opportunity/' + live.listing_id + '/'));
  // The public listing: rich details, no private or subscriber-only values.
  const page = await (await s.call('/uk/opportunity/' + live.listing_id + '/')).text();
  assert.ok(page.includes('A free pitch beside eight rapid chargers.'));
  assert.ok(page.includes('Submitted directly by the organiser'));
  assert.ok(page.includes('does not collect pitch fees, deposits or other payments'));
  for (const v of [...PRIVATE, ...ENQUIRY]) assert.ok(!page.includes(v), 'page leaks ' + v);
  const api = await (await s.call('/api/v3/opportunities/' + live.listing_id)).text();
  for (const v of [...PRIVATE, ...ENQUIRY]) assert.ok(!api.includes(v), 'API leaks ' + v);
  const row = (await readCatalogue({ ...s.env, CATALOGUE_KV: { get: s.kv.get } }, now, { ids: [live.listing_id] })).rows[0];
  assert.deepEqual(present(row, { tier: 'pro', scope: 'global' }).access.contact, { name: 'Site team', email: ENQUIRY[0], phone: ENQUIRY[1] });
  assert.equal(present(row).access.contact, undefined);
  for (const v of PRIVATE) assert.ok(!JSON.stringify(present(row, { tier: 'pro', scope: 'global' })).includes(v), 'administrative contact never published: ' + v);
});

test('administration needs a signed-in administrator and CSRF on every action', async t => {
  const s = stack(t); await preview(s);
  await submission(s);
  const id = onlySub(s).id;
  assert.equal((await s.call('/ops/submissions')).status, 401);
  await s.signIn('someone@example.com');
  assert.equal((await s.call('/ops/submissions')).status, 403);
  assert.equal((await s.call('/ops/submissions/' + id, { method: 'POST', form: { action: 'approve' } })).status, 403);
  s.signOut(); await s.signIn(ADMIN);
  const list = await s.call('/ops/submissions?view=unverified');
  assert.equal(list.status, 200);
  assert.ok((await list.text()).includes('Free coffee van pitch'));
  // Wrong CSRF value, or a cross-site origin: refused.
  assert.equal((await s.call('/ops/submissions/' + id, { method: 'POST', form: { csrf: 'x'.repeat(129), action: 'reject' } })).status, 403);
  assert.equal((await s.call('/ops/submissions/' + id, { method: 'POST', form: { csrf: s.jar.fp_csrf, action: 'reject' }, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal(subRow(s, id).status, 'unverified');
  const detail = await (await s.call('/ops/submissions/' + id)).text();
  assert.ok(detail.includes('PRIVATE: administrative contact'), 'private details are labelled');
  assert.ok(!detail.includes('<script>'), 'no script in admin pages');
});

test('contact details typed into public text are flagged and block approval until edited out or accepted', async t => {
  const s = stack(t); await preview(s);
  await submission(s, { description: 'Call 07700 900456 or email me at bookings@example.org. More at www.example.org' });
  const res = onlySub(s);
  assert.deepEqual(JSON.parse(res.flags_json).map(f => f.kind).sort(), ['email', 'phone', 'web_address']);
  await s.call('/advertise-a-pitch/verify/', { method: 'POST', form: { t: tokenFrom(s, 'verify') } });
  await s.signIn(ADMIN);
  const blocked = await adminPost(s, '/ops/submissions/' + res.id, { action: 'approve', takeover: 'none' });
  assert.match(decodeURIComponent(blocked.headers.get('location')), /contact_details_in_public_text/);
  assert.equal(subRow(s, res.id).status, 'pending_review');
  // The administrator edits it out; the original stays as submitted.
  const f = JSON.parse(res.submitted_json);
  const saved = await adminPost(s, '/ops/submissions/' + res.id, { action: 'save', ...Object.fromEntries(Object.entries({ ...f, description: 'A free pitch beside eight rapid chargers.', enquiry_name: f.enquiry.name, enquiry_email: f.enquiry.email, enquiry_phone: f.enquiry.phone, enquiry_url: '', free_pitch: 'on', show_address: 'yes' }).filter(([k, v]) => typeof v === 'string' || Array.isArray(v))), sells: 'food' });
  assert.match(decodeURIComponent(saved.headers.get('location')), /ok:save/);
  assert.equal(JSON.parse(subRow(s, res.id).submitted_json).description, f.description, 'original kept');
  assert.match(decodeURIComponent((await adminPost(s, '/ops/submissions/' + res.id, { action: 'approve', takeover: 'none' })).headers.get('location')), /ok:approve/);
});

test('deliveries survive failures: retried with back-off, shown as failing, and applied exactly once', async t => {
  const s = stack(t); await preview(s); await seed(s);
  await submission(s);
  const sub = await verifyAndApprove(s);
  s.setCatalogue(false);
  let now = new Date().toISOString();
  for (let i = 0; i < 3; i++) { await core.processDeliveries(s.env, now); now = minutes(now, 400); }
  let row = subRow(s, sub.id);
  assert.equal(row.delivery_state, 'pending'); assert.equal(row.delivery_attempts, 3);
  assert.ok(row.delivery_next_at > now.slice(0, 10), 'next attempt is scheduled, not lost');
  const list = await (await s.call('/ops/submissions?view=publishing')).text();
  assert.ok(list.includes('(failing)'));
  s.setCatalogue(true);
  await core.processDeliveries(s.env, minutes(now, 400));
  row = subRow(s, sub.id);
  assert.equal(row.delivery_state, 'awaiting_verification');
  // The same stored record again (as after a timeout): the catalogue applies it once.
  const again = await s.env.CATALOGUE.fetch('https://catalogue.internal/ingest', { method: 'POST', headers: { authorization: 'Bearer ' + DIRECT }, body: JSON.stringify({ records: [JSON.parse(row.delivery_record)] }) });
  assert.equal((await again.json()).results[0].outcome, 'unchanged');
  assert.equal(s.catDb.sqlite.prepare("SELECT COUNT(*) AS n FROM listings WHERE origin='direct'").get().n, 1);
  // A delivery that never shows up on the site is failed, visibly, and can be retried.
  const late = minutes(now, 400 + 200);
  await core.verifyDeliveries(s.env, late);
  assert.equal(subRow(s, sub.id).delivery_state, 'failed');
  assert.match(decodeURIComponent((await adminPost(s, '/ops/submissions/' + sub.id, { action: 'retry' })).headers.get('location')), /ok:retry/);
});

test('the availability lifecycle: confirmation, reminder, pause off the site, revival, filled; at most two emails per cycle', async t => {
  const s = stack(t, { extra: { DIRECT_CONFIRM_DAYS: '60', DIRECT_REMINDER_DAYS: '7', DIRECT_GRACE_DAYS: '14', DIRECT_REVIVE_DAYS: '30' } }); await preview(s); await seed(s);
  await submission(s);
  const sub = await verifyAndApprove(s);
  let now = new Date().toISOString();
  await core.directTick(s.env, now); await rebuild(s.catEnv, now); now = minutes(now, 10); await core.directTick(s.env, now);
  assert.equal(subRow(s, sub.id).status, 'published');
  const at = (days, hour = 10) => { const d = new Date(Date.parse(subRow(s, sub.id).published_at) + days * 86400000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
  await core.runLifecycle(s.env, at(59)); assert.equal(subRow(s, sub.id).confirmation_sent_at, null, 'not before 60 days');
  await core.runLifecycle(s.env, at(61, 3)); assert.equal(subRow(s, sub.id).confirmation_sent_at, null, 'not at night');
  await core.runLifecycle(s.env, at(61)); assert.ok(subRow(s, sub.id).confirmation_sent_at);
  await core.runLifecycle(s.env, at(62)); await core.runLifecycle(s.env, at(65));
  assert.equal(s.db.sqlite.prepare("SELECT COUNT(*) AS n FROM direct_outbox WHERE template IN ('confirm','reminder')").get().n, 1, 'no repeats');
  await core.runLifecycle(s.env, at(69)); assert.ok(subRow(s, sub.id).reminder_sent_at);
  await core.runLifecycle(s.env, at(84)); assert.equal(subRow(s, sub.id).status, 'unconfirmed');
  assert.equal(s.db.sqlite.prepare("SELECT COUNT(*) AS n FROM direct_outbox WHERE template IN ('confirm','reminder')").get().n, 2);
  // Withdrawn from the catalogue and the site.
  await core.processDeliveries(s.env, at(84, 11)); await rebuild(s.catEnv, at(84, 11)); await core.verifyDeliveries(s.env, at(84, 12));
  assert.equal(s.catDb.sqlite.prepare("SELECT status_reason FROM listings WHERE origin='direct'").get().status_reason, 'direct_unconfirmed');
  const catRow = () => JSON.stringify(s.catDb.sqlite.prepare("SELECT * FROM listings WHERE origin='direct'").get());
  for (const v of ENQUIRY) assert.ok(!catRow().includes(v), 'a paused listing leaves no enquiry contact in the catalogue (D5)');
  assert.equal(subRow(s, sub.id).delivery_state, 'live');
  // The organiser brings it back from the link in the pause email.
  const manage = tokenFrom(s, 'paused');
  assert.ok((await (await s.call('/advertise-a-pitch/manage/?t=' + manage)).text()).includes('still available'));
  assert.equal(subRow(s, sub.id).status, 'unconfirmed', 'opening the link changes nothing');
  const r = await core.organiserAction(s.env, manage, 'available', at(90));
  assert.equal(r.ok, true); assert.equal(subRow(s, sub.id).status, 'approved');
  await core.processDeliveries(s.env, at(90, 11)); await rebuild(s.catEnv, at(90, 11)); await core.verifyDeliveries(s.env, at(90, 12));
  assert.equal(subRow(s, sub.id).status, 'published');
  assert.equal(s.catDb.sqlite.prepare("SELECT status FROM listings WHERE origin='direct'").get().status, 'published');
  assert.ok(catRow().includes(ENQUIRY[0]), 'reactivation restores the enquiry contact for subscribers');
  // Filled: withdrawn, the administrator is told.
  await core.organiserAction(s.env, manage, 'filled', at(95));
  assert.equal(subRow(s, sub.id).status, 'filled');
  assert.ok(outbox(s, 'admin_filled'));
  await core.processDeliveries(s.env, at(95, 11));
  assert.equal(s.catDb.sqlite.prepare("SELECT status_reason FROM listings WHERE origin='direct'").get().status_reason, 'direct_filled');
  for (const v of ENQUIRY) assert.ok(!catRow().includes(v), 'a filled listing leaves no enquiry contact in the catalogue (D5)');
  assert.equal(s.catDb.sqlite.prepare("SELECT COUNT(*) AS n FROM listings WHERE origin='direct'").get().n, 1, 'same listing id throughout');
  // A year after closing, the submission keeps no contact details anywhere, including its stored delivery copy.
  await core.runLifecycle(s.env, at(95 + 366));
  const kept = JSON.stringify(subRow(s, sub.id));
  assert.ok(subRow(s, sub.id).redacted_at);
  for (const v of [...PRIVATE, ...ENQUIRY]) assert.ok(!kept.includes(v), 'redacted submission keeps no contact: ' + v);
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM direct_outbox WHERE submission_id=?').get(sub.id).n, 0);
});

test('after a catalogue rollback, reconciliation finds every mismatch and republishing repairs it', async t => {
  const s = stack(t); await preview(s);
  await submission(s);
  const sub = await verifyAndApprove(s);
  let now = new Date().toISOString();
  await core.directTick(s.env, now); await rebuild(s.catEnv, now); now = minutes(now, 10); await core.directTick(s.env, now);
  assert.equal((await core.reconcile(s.env, minutes(now, 2))).mismatches.length, 0);
  // What an earlier catalogue version can do: hide the listing and overwrite its title.
  s.catDb.sqlite.prepare("UPDATE listings SET status='suppressed', status_reason='missing_route', title='Overwritten', origin_revision=0 WHERE origin='direct'").run();
  await rebuild(s.catEnv, minutes(now, 3));
  const check = await core.reconcile(s.env, minutes(now, 5));
  assert.equal(check.mismatches.length, 1);
  assert.ok(check.mismatches[0].problems.some(p => p.startsWith('catalogue_revision')));
  const page = await adminPost(s, '/ops/submissions', { action: 'reconcile_repair' });
  assert.equal(page.status, 200);
  now = minutes(now, 10); await core.processDeliveries(s.env, now); await rebuild(s.catEnv, now); await core.verifyDeliveries(s.env, minutes(now, 6));
  const listing = s.catDb.sqlite.prepare("SELECT * FROM listings WHERE origin='direct'").get();
  assert.equal(listing.title, 'Free coffee van pitch at Riverside charging hub'); assert.equal(listing.status, 'published');
  assert.equal((await core.reconcile(s.env, minutes(now, 8))).mismatches.length, 0);
  // Republish all: every direct listing delivered again under a new revision.
  const before = subRow(s, sub.id).revision;
  assert.deepEqual(await core.republishAll(s.env, 'admin:test', minutes(now, 9)), { published: 1, withdrawn: 0 });
  assert.equal(subRow(s, sub.id).revision, before + 1);
});

test('retention: unverified submissions are deleted after 7 days; contact details of rejected and closed listings are removed', async t => {
  const s = stack(t); await preview(s);
  await submission(s);
  const id = onlySub(s).id, created = subRow(s, id).created_at;
  await core.runLifecycle(s.env, minutes(created, 6 * 1440));
  assert.ok(subRow(s, id));
  await core.runLifecycle(s.env, minutes(created, 8 * 1440));
  assert.equal(subRow(s, id), undefined);
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM direct_tokens WHERE submission_id=?').get(id).n, 0);
  assert.ok(s.db.sqlite.prepare("SELECT 1 FROM direct_events WHERE submission_id=? AND action='deleted_unverified'").get(id));
  for (const e of s.db.sqlite.prepare('SELECT detail FROM direct_events WHERE submission_id=?').all(id)) for (const v of [...PRIVATE, ...ENQUIRY]) assert.ok(!String(e.detail).includes(v), 'audit history holds no contact data');
  // Rejected: contact details removed after 90 days.
  await submission(s, { contact_email: 'second@example.org' });
  const two = onlySub(s).id;
  await core.adminReject(s.env, two, { reason: 'test' }, 'admin:test', new Date().toISOString());
  await core.runLifecycle(s.env, minutes(subRow(s, two).updated_at, 91 * 1440));
  const red = subRow(s, two);
  assert.equal(red.contact_json, '{"redacted":true}');
  assert.equal(JSON.parse(red.submitted_json).enquiry.email, null);
});

test('measurement: supply page views (not robots), allowlisted browser events and the funnel; no personal data', async t => {
  const s = stack(t); await preview(s);
  await s.call('/advertise-a-pitch/'); await s.call('/advertise-a-pitch/', { ua: 'Googlebot/2.1' });
  assert.equal(s.db.sqlite.prepare("SELECT n FROM supply_daily_counts WHERE event='supply_page_view' AND dim='/advertise-a-pitch/'").get().n, 1);
  assert.equal((await s.call('/api/v3/events', { method: 'POST', json: { event: 'advertise_cta_clicked', dim: 'nav' } })).status, 202);
  assert.equal((await s.call('/api/v3/events', { method: 'POST', json: { event: 'anything_else', dim: 'x' } })).status, 202);
  assert.equal((await s.call('/api/v3/events', { method: 'POST', json: { event: 'advertise_cta_clicked', dim: 'nav' }, headers: { origin: 'https://evil.example' } })).status, 404);
  const counts = Object.fromEntries(s.db.sqlite.prepare('SELECT event, SUM(n) AS n FROM supply_daily_counts GROUP BY event').all().map(r => [r.event, r.n]));
  assert.equal(counts.advertise_cta_clicked, 1); assert.equal(counts.anything_else, undefined);
  await submission(s); await s.call('/advertise-a-pitch/verify/', { method: 'POST', form: { t: tokenFrom(s, 'verify') } });
  const funnel = await core.funnel(s.db, new Date().toISOString());
  assert.equal(funnel.submission_completed, 1); assert.equal(funnel.submission_verified, 1);
  assert.deepEqual(Object.keys(s.db.sqlite.prepare('SELECT * FROM supply_daily_counts LIMIT 1').get()), ['day', 'event', 'dim', 'n']);
});

test('a likely duplicate of a discovered listing waits for the administrator, who can take it over and keep its URL', async t => {
  const s = stack(t); await preview(s);
  await catalogueWorker.fetch(new Request('https://c/ingest', { method: 'POST', headers: { authorization: 'Bearer ' + INGEST }, body: JSON.stringify({ records: [{ schema_version: 'findpitches-discovery-export-v1', opportunity_id: 'fdx1_' + '2'.repeat(20), channel: 'current', lifecycle_event: 'UNCHANGED', export_readiness: 'READY', country_code: 'GB', event_name: 'Free coffee van pitch at Riverside charging hub', organiser: 'Riverside Charging', location: 'Riverside Business Park, Abergele', application_state: 'ROLLING', source_url: 'https://riverside-hub.example.org.uk/pitch', last_checked: new Date().toISOString() }] }) }), s.catEnv);
  const discovered = s.catDb.sqlite.prepare("SELECT id FROM listings WHERE origin='producer'").get().id;
  await submission(s, { website: 'https://riverside-hub.example.org.uk/pitch' });
  const id = onlySub(s).id;
  await s.call('/advertise-a-pitch/verify/', { method: 'POST', form: { t: tokenFrom(s, 'verify') } });
  await s.signIn(ADMIN);
  const detail = await (await s.call('/ops/submissions/' + id)).text();
  assert.ok(detail.includes(discovered), 'the candidate is shown before approval');
  await adminPost(s, '/ops/submissions/' + id, { action: 'approve', takeover: discovered });
  await core.processDeliveries(s.env, new Date().toISOString());
  assert.equal(subRow(s, id).listing_id, discovered);
  const held = s.catDb.sqlite.prepare('SELECT * FROM listings WHERE id=?').get(discovered);
  assert.equal(held.origin, 'direct'); assert.equal(held.imported_from, 'producer:fdx1_' + '2'.repeat(20));
});

test('email stays inside the shared SMTP2GO allowance, and a held-back confirmation is retried rather than counted', async t => {
  const s = stack(t, { extra: { V3_DIRECT_MAIL: 'send', V3_DIRECT_MAIL_ALLOW: '@example.org', V3_DIRECT_MAIL_MONTHLY_CAP: '2', V3_EMAIL_API_KEY: 'api-fixture', V3_EMAIL_FROM: 'noreply@findpitches.com', V3_DIRECT_REPLY_TO: 'listings@findpitches.com' } });
  await preview(s); await seed(s);
  const before = sent.length;
  await submission(s); // verify email: sent (1 of 2)
  assert.equal(sent.length, before + 1);
  assert.deepEqual(sent.at(-1).custom_headers, [{ header: 'Reply-To', value: 'listings@findpitches.com' }]);
  const { sendDirectMail } = await import('../../platform/findpitches-v3/direct-mail.mjs');
  const now = new Date().toISOString();
  assert.equal((await sendDirectMail(s.env, { to: 'someone@gmail.com', template: 'verify', vars: { name: 'x', title: 'x', link: 'x' }, now })).status, 'blocked', 'outside production only allowlisted recipients');
  assert.equal((await sendDirectMail(s.env, { to: 'a@example.org', template: 'verify', vars: { name: 'x', title: 'x', link: 'x' }, now })).status, 'sent'); // 2 of 2
  assert.equal((await sendDirectMail(s.env, { to: 'b@example.org', template: 'verify', vars: { name: 'x', title: 'x', link: 'x' }, now })).status, 'blocked');
  assert.equal(outbox(s, 'verify').detail, 'monthly_cap');
  assert.match(outbox(s, 'verify').body_text, /confirm your email address/, 'outside production the text is kept for the administrator');
  // A published listing whose confirmation is capped: not marked as sent, so it is retried, and never paused for silence.
  const id = onlySub(s).id;
  s.db.sqlite.prepare("UPDATE direct_submissions SET status='published', published_at=?, next_confirmation_at=?, verified_at=? WHERE id=?").run(now, now, now, id);
  const day = new Date(); day.setUTCHours(10, 0, 0, 0);
  await core.runLifecycle(s.env, day.toISOString());
  assert.equal(subRow(s, id).confirmation_sent_at, null);
});

test('in production an allowlisted free account reaches the administration pages through the normal sign-in, with no subscription and no Stripe call or record', async t => {
  const s = stack(t, { mode: 'production_public', extra: { V3_ADMIN_EMAILS: 'Owner.Admin@example.org' } });
  // Signed out: told to use the normal sign-in, which returns here.
  const out = await s.call('/ops/submissions');
  assert.equal(out.status, 401);
  assert.match(await out.text(), /Use <b>Sign in<\/b> at the top of this page/);
  // The normal magic-link flow: the first sign-in creates a free account (no password, no payment).
  // In production the token arrives by email (POST /api/v3/session/link); here it is issued directly.
  const token = await issueChallenge(s.db, { email: 'owner.admin@example.org', next: '/ops/submissions', now: new Date().toISOString() });
  const verified = await s.call('/api/v3/session/verify?token=' + token);
  assert.equal(verified.status, 303);
  assert.equal(verified.headers.get('location'), '/ops/submissions', 'the link brings the administrator back to the admin page');
  const admin = await s.call('/ops/submissions');
  assert.equal(admin.status, 200, 'allowlisted (case-insensitive), no subscription needed');
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM customers').get().n, 1);
  for (const table of ['stripe_customers', 'stripe_subscriptions', 'checkout_attempts']) assert.equal(s.db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  // The network stub throws on anything but Turnstile and SMTP2GO, so no Stripe request was made.
  const session = await (await s.call('/api/v3/session')).json();
  assert.equal(session.signed_in, true); assert.equal(session.access.tier, 'free');
});

test('listing reports and complaints: stored durably, urgent ones flagged, repeats ignored, the administrator told and able to resolve them, with the switch on or off (D15)', async t => {
  for (const direct of ['staging', 'off']) {
    const s = stack(t, { extra: { V3_DIRECT_SUBMISSIONS: direct } }); await preview(s);
    const listing = 'ent_' + 'a'.repeat(32), report = { opportunity_id: listing, reason: 'fraud', note: 'Asked for a deposit to a personal account', reply_email: 'Trader@Example.org', extra_field: 'dropped' };
    const r1 = await s.call('/api/v3/inbox/listing_report', { method: 'POST', json: report });
    assert.equal(r1.status, 201); const ref = (await r1.json()).reference;
    const r2 = await s.call('/api/v3/inbox/listing_report', { method: 'POST', json: report });
    assert.equal((await r2.json()).reference, ref, 'the same report again is not a new case');
    const row = s.db.sqlite.prepare('SELECT * FROM customer_inbox WHERE id=?').get(ref);
    assert.equal(row.priority, 'urgent'); assert.equal(row.subject_id, listing); assert.equal(row.status, 'open');
    assert.deepEqual(JSON.parse(row.payload_json), { reason: 'fraud', note: report.note, reply_email: 'trader@example.org' }, 'only the form fields are kept');
    assert.ok(row.reporter_hash && !row.reporter_hash.includes('.'), 'a code, not an address');
    // The administrator is told by a digest to listings@ (held in the outbox outside production).
    await compliance.inboxNotifyTick(s.env, new Date().toISOString());
    assert.equal(outbox(s, 'admin_inbox').recipient, 'listings@findpitches.com');
    assert.ok(s.db.sqlite.prepare('SELECT notified_at FROM customer_inbox WHERE id=?').get(ref).notified_at);
    // Only an allowlisted administrator sees it.
    assert.ok(!(await (await s.call('/ops/inbox')).text()).includes(ref));
    await s.signIn(ADMIN);
    const list = await (await s.call('/ops/inbox')).text();
    assert.ok(list.includes(ref) && list.includes('URGENT'));
    assert.ok((await (await s.call('/ops/inbox/' + ref)).text()).includes('discovered listing'), 'shows how to take a discovered listing down at once');
    assert.equal((await adminPost(s, '/ops/inbox/' + ref, { action: 'resolve', note: '' })).status, 400, 'resolving needs a note');
    assert.equal((await adminPost(s, '/ops/inbox/' + ref, { action: 'investigate', note: 'Asked the organiser' })).status, 303);
    assert.equal((await adminPost(s, '/ops/inbox/' + ref, { action: 'resolve', note: 'Listing withdrawn' })).status, 303);
    assert.equal(s.db.sqlite.prepare('SELECT status FROM customer_inbox WHERE id=?').get(ref).status, 'resolved');
    assert.deepEqual(s.db.sqlite.prepare('SELECT actor,action FROM direct_events WHERE submission_id=? ORDER BY id').all(ref).map(e => e.actor.split(':')[0] + ' ' + e.action), ['public received', 'admin investigate', 'admin resolve']);
    // A complaint received by email is recorded the same way.
    const rec = await adminPost(s, '/ops/inbox', { action: 'record', kind: 'complaint', summary: 'Organiser disputes a rejection', contact: 'org@example.org' });
    assert.equal(rec.status, 303); assert.equal(s.db.sqlite.prepare("SELECT COUNT(*) AS n FROM customer_inbox WHERE kind='complaint'").get().n, 1);
    if (direct === 'off') assert.equal((await s.call('/api/v3/direct/form')).status, 404, 'organiser routes stay off');
  }
  const opp = fs.readFileSync(new URL('../../web/findpitches-v3-web/public/assets/js/pages/opportunity.js', import.meta.url), 'utf8');
  assert.ok(opp.includes('value="fraud"') && opp.includes('value="unlawful"') && opp.includes('id="rpE"'));
});

// The link in the administrator email (…/ops/inbox) must open in production, where every other /ops/ path needs the
// operator token: it asks a person to sign in, then shows the case to an allowlisted administrator only (18 Dec fix).
test('production: the inbox link in administrator emails opens the sign-in page, then the case for an allowlisted administrator; other /ops/ tools still need the operator token', async t => {
  const s = stack(t, { mode: 'production_public' }); await seed(s);
  await s.call('/api/v3/session');
  const r1 = await s.call('/api/v3/inbox/organiser_submission', { method: 'POST', json: { event_name: 'Riverside Night Market', organiser_name: 'Pat Organiser', email: 'pat@example.org', market: 'GB', location: 'Riverside Park, Abergele', application_url: 'https://example.org/apply' } });
  assert.equal(r1.status, 201); const ref = (await r1.json()).reference;
  for (const path of ['/ops/inbox', '/ops/inbox/' + ref]) {
    const r = await s.call(path), html = await r.text();
    assert.equal(r.status, 401, path + ' asks a person to sign in (not the operator-token refusal)');
    assert.match(html, /Sign in/, path); assert.ok(!html.includes('Riverside Night Market'), path + ' shows nothing before sign-in');
  }
  await s.signIn('someone@example.org');
  assert.equal((await s.call('/ops/inbox/' + ref)).status, 403, 'a signed-in customer who is not on the allowlist is refused');
  s.signOut(); await s.signIn(ADMIN);
  assert.ok((await (await s.call('/ops/inbox')).text()).includes(ref));
  const detail = await s.call('/ops/inbox/' + ref); assert.equal(detail.status, 200); assert.ok((await detail.text()).includes('Riverside Night Market'));
  assert.equal((await adminPost(s, '/ops/inbox/' + ref, { action: 'resolve', note: 'Listed and replied' })).status, 303);
  assert.equal(s.db.sqlite.prepare('SELECT status FROM customer_inbox WHERE id=?').get(ref).status, 'resolved');
  for (const path of ['/ops/preflight', '/ops/inboxes', '/ops/'])
    assert.equal((await s.call(path)).status, 403, path + ' still needs the operator token, even for a signed-in administrator');
});

// Old-form organiser enquiries become listings (approved by Chris, 18 Dec 2026): a draft from the inbox case, checked,
// saved and approved by the administrator in the submissions workflow, delivered with the organiser form OFF, and
// never an email to the organiser (they accepted no terms); the enquiry email stays private.
test('production, organiser form off: an old-form enquiry becomes a listing only after the administrator saves and approves a checked draft; delivered and verified; the case is resolved; nothing is emailed to the organiser', async t => {
  const s = stack(t, { mode: 'production_public', extra: { V3_DIRECT_SUBMISSIONS: 'off' } }); await seed(s);
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10), loc = r => decodeURIComponent(r.headers.get('location') ?? '');
  await s.call('/api/v3/session');
  const enquiry = { event_name: 'Riverside Night Market', organiser_name: 'Riverside Events', email: 'Organiser@Example.org', market: 'GB', location: 'Riverside Park, Abergele LL22 7ZZ',
    start: day(30), end: day(31), application_url: 'https://example.org/apply', fee: '£40 a pitch', deadline: '', notes: 'Twenty stalls for street food and craft traders.' };
  const ref = (await (await s.call('/api/v3/inbox/organiser_submission', { method: 'POST', json: enquiry })).json()).reference;
  await s.signIn(ADMIN);
  assert.match(await (await s.call('/ops/inbox/' + ref)).text(), /Create listing/);
  const created = await adminPost(s, '/ops/inbox/' + ref, { action: 'create_listing' }), draftPath = loc(created);
  assert.equal(created.status, 303); assert.match(draftPath, /^\/ops\/submissions\/ds_[a-f0-9]{32}$/);
  assert.equal(loc(await adminPost(s, '/ops/inbox/' + ref, { action: 'create_listing' })), draftPath, 'the same draft again, not a second one');
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM direct_submissions').get().n, 1);
  const id = draftPath.split('/').pop(), row = subRow(s, id), draft = JSON.parse(row.submitted_json);
  assert.equal(row.status, 'pending_review'); assert.equal(draft.title, 'Riverside Night Market'); assert.equal(draft.organisation, 'Riverside Events');
  assert.equal(draft.postcode, 'LL22 7ZZ', 'the postcode the organiser wrote'); assert.equal(draft.category, null, 'nothing guessed'); assert.equal(draft.town, '');
  assert.deepEqual(draft.enquiry, { name: null, email: null, phone: null, application_url: 'https://example.org/apply' }, 'the enquiry email stays private');
  assert.equal(JSON.parse(row.contact_json).email, 'organiser@example.org');
  assert.equal(s.db.sqlite.prepare('SELECT status FROM customer_inbox WHERE id=?').get(ref).status, 'investigating');
  assert.match(await (await s.call('/ops/inbox/' + ref)).text(), /draft, waiting for your check/);
  const page1 = await (await s.call(draftPath)).text();
  assert.match(page1, /From an organiser enquiry \(old form\)/); assert.match(page1, /Not yet saved/); assert.ok(!page1.includes('name="notify"'), 'no option to email the organiser');
  // Not approvable before a saved version, and a save validates every field.
  assert.match(loc(await adminPost(s, draftPath, { action: 'approve', checked: 'on' })), /save_the_checked_version_first/);
  const save = { organisation: 'Riverside Events', title: 'Riverside Night Market', description: 'Twenty stalls for street food and craft traders.', arrangement: 'one_off',
    address: 'Riverside Park', town: 'Abergele', region: 'Wales', postcode: 'LL22 7ZZ', show_address: 'yes', event_start: day(30), event_end: day(31), rent_text: '£40 a pitch', sells: 'food', trader_types: 'Street food and craft traders',
    website: 'https://example.org/apply', enquiry_url: 'https://example.org/apply' };
  assert.match(loc(await adminPost(s, draftPath, { action: 'save', ...save })), /validation:.*kind of opportunity/, 'the category must be chosen');
  assert.match(loc(await adminPost(s, draftPath, { action: 'save', ...save, category: 'market', website: '', enquiry_url: '', enquiry_email: 'stalls@example.org' })), /validation:Give a web address/, 'a web address is kept');
  assert.equal(subRow(s, id).published_json, null);
  assert.match(loc(await adminPost(s, draftPath, { action: 'save', ...save, category: 'market' })), /ok:save/);
  assert.match(loc(await adminPost(s, draftPath, { action: 'approve' })), /confirm_you_checked_the_organiser_page/);
  assert.match(loc(await adminPost(s, draftPath, { action: 'approve', checked: 'on' })), /ok:approve/);
  assert.equal(subRow(s, id).next_confirmation_at, null, 'no organiser availability lifecycle');
  // Delivered with the organiser form off, then verified on the site.
  let now = new Date().toISOString();
  await core.directTick(s.env, now); await rebuild(s.catEnv, now); now = minutes(now, 10); await core.directTick(s.env, now);
  const done = subRow(s, id);
  assert.equal(done.status, 'published'); assert.equal(done.delivery_state, 'live');
  const cat = s.catDb.sqlite.prepare('SELECT origin,status,title,application_url FROM listings WHERE id=?').get(done.listing_id);
  assert.deepEqual({ origin: cat.origin, status: cat.status, title: cat.title }, { origin: 'direct', status: 'published', title: 'Riverside Night Market' });
  const kase = s.db.sqlite.prepare('SELECT status,resolution FROM customer_inbox WHERE id=?').get(ref);
  assert.equal(kase.status, 'resolved'); assert.ok(kase.resolution.includes(done.listing_id), 'resolved with the live link');
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM direct_outbox').get().n, 0, 'nothing emailed to the organiser');
  assert.ok(!JSON.stringify(s.store.get('catalogue:current') ?? '').includes('organiser@example.org'), 'the private enquiry email is not in the catalogue snapshot');
  // Confirmed still available by the administrator: a new revision; then withdrawn.
  assert.match(loc(await adminPost(s, draftPath, { action: 'confirm' })), /ok:confirm/);
  assert.equal(subRow(s, id).revision, 2);
  assert.match(loc(await adminPost(s, draftPath, { action: 'withdraw' })), /ok:withdraw/);
  now = minutes(now, 6); await core.directTick(s.env, now); await rebuild(s.catEnv, now);
  assert.notEqual(s.catDb.sqlite.prepare('SELECT status FROM listings WHERE id=?').get(done.listing_id).status, 'published');
  // A second enquiry that is not published: never an email, even if asked; the case gets a note and stays open.
  await s.call('/api/v3/session');
  const ref2 = (await (await s.call('/api/v3/inbox/organiser_submission', { method: 'POST', json: { ...enquiry, event_name: 'Spam Fair' } })).json()).reference;
  const draft2 = loc(await adminPost(s, '/ops/inbox/' + ref2, { action: 'create_listing' }));
  assert.match(loc(await adminPost(s, draft2, { action: 'reject', reason: 'Not a trader opportunity', notify: 'on' })), /ok:reject/);
  assert.equal(s.db.sqlite.prepare('SELECT COUNT(*) AS n FROM direct_outbox').get().n, 0);
  assert.equal(s.db.sqlite.prepare('SELECT status FROM customer_inbox WHERE id=?').get(ref2).status, 'investigating');
  // Other kinds of case offer no listing; the organiser form stays off.
  assert.ok(!(await (await s.call('/ops/inbox')).text()).includes('create_listing'));
  assert.equal((await s.call('/api/v3/direct/form')).status, 404);
});
