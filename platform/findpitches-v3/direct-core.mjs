// Direct submissions: organisers advertising an opportunity on FindPitches for
// free. Intake and verification, moderation, durable delivery to the catalogue
// (the "direct" pipeline), the availability lifecycle, reconciliation after a
// catalogue rollback, retention and anonymous measurement.
//
// Every state lives in the customer database (direct_submissions and friends),
// so a Worker restart, a failed or timed-out delivery or a skipped scheduled run
// loses nothing: the next run carries on from what is stored.
//
// Submission status (what the organiser and the administrator see):
//   unverified -> pending_review -> approved (pending publication) -> published (verified live)
//   any open status -> rejected | withdrawn | filled; published -> unconfirmed -> archived
// Delivery state (whether the catalogue and the site reflect the status):
//   pending -> awaiting_verification -> live | needs_review | failed
import { LEGAL_VERSIONS } from './legal-versions.mjs';
import { stmt, opaqueToken, hmac, same, rateLimit, rateLimitSecret, cookies } from './customer-security.mjs';
import { signedCustomer } from './customer-auth.mjs';
import { hash } from './contract.mjs';
import { MARKETS, REGIONS } from '../../web/findpitches-v3-web/server/catalogue-registry.mjs';
import { routes } from '../../web/findpitches-v3-web/server/seo-edge.mjs';
import { directListingId, deliver, deliveryStep, verifyLive, FAILING_AFTER_ATTEMPTS } from '../findpitches-catalogue/direct.mjs';
import { DIRECT_SCHEMA } from '../findpitches-catalogue/importers.mjs';
import { publicUrl } from '../findpitches-catalogue/model.mjs';
import { readCatalogue } from './customer-catalogue.mjs';
import { sendDirectMail } from './direct-mail.mjs';
import { caseAction } from './customer-compliance.mjs';

// The versions of the submission terms (accepted) and the organiser privacy notice
// (shown, not consented to) recorded with each submission; generated from docs/legal/.
export const TERMS_VERSION = LEGAL_VERSIONS.on['submission-terms'], PRIVACY_VERSION = LEGAL_VERSIONS.on['organiser-privacy'];
const DAY = 86400000;
const iso = ms => new Date(ms).toISOString();
const plus = (now, days) => iso(Date.parse(now) + days * DAY);
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
export const directEnabled = env => ['staging', 'live'].includes(env.V3_DIRECT_SUBMISSIONS);
export const lifecycle = env => ({ confirm: num(env.DIRECT_CONFIRM_DAYS, 60), reminder: num(env.DIRECT_REMINDER_DAYS, 7), grace: num(env.DIRECT_GRACE_DAYS, 14), revive: num(env.DIRECT_REVIVE_DAYS, 30) });
// Links in emails point at the site the organiser used (staging links never go to production).
export const linkOrigin = env => (env.V3_DIRECT_LINK_ORIGIN || env.V3_PUBLIC_ORIGIN || 'https://findpitches.com').replace(/\/$/, '');
const link = (env, path, token) => linkOrigin(env) + path + (token ? '?t=' + token : '');

// ---------------------------------------------------------------------------
// The form.
export const CATEGORIES = [
  ['concession', 'A pitch at a business or private site (car park, forecourt, retail or business park, pub, charging hub)'],
  ['market', 'Market stalls'], ['street_trading', 'A street trading pitch'], ['festival', 'A festival'], ['food_festival', 'A food or drink festival'],
  ['christmas_market', 'A Christmas market'], ['show', 'A show, fair or craft fair'], ['event', 'Another event'], ['sport', 'A sports or stadium event'],
];
export const ARRANGEMENTS = [['permanent', 'Ongoing or long-term'], ['recurring', 'Regular, for example every Saturday'], ['temporary', 'For a limited period'], ['one_off', 'A one-off event']];
const SELLS = ['food', 'craft', 'market', 'general'], FACILITY = ['yes', 'no', 'ask'], TOILETS = ['yes', 'no', 'arranged', 'ask'];
const text = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const line = (v, max) => text(v, max).replace(/\s*\n\s*/g, ' ');
const checked = v => v === true || v === 'on' || v === 'true' || v === 'yes';
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/, PHONE = /^\+?[0-9 ().-]{6,30}$/, DATE = /^\d{4}-\d{2}-\d{2}$/;

export function marketsForForm() {
  return MARKETS.map(m => ({ code: m.code, name: m.name, live: m.launch_status === 'live', postal: m.postal?.label ?? 'Postcode', pitch: m.vocab?.pitch ?? 'pitch',
    regions: Object.values(REGIONS[m.code] ?? {}).map(r => ({ name: r.name, level: r.level })) }));
}

export function validateSubmission(b) {
  const e = {}, need = (k, v, msg) => { if (!v) e[k] = msg; return v; };
  const market = MARKETS.find(m => m.code === b.country)?.code ?? null;
  if (!market) e.country = 'Choose a country';
  const date = v => (typeof v === 'string' && DATE.test(v) ? v : null);
  const f = {
    organisation: need('organisation', line(b.organisation, 150), 'Enter the name of your organisation or business'),
    title: need('title', line(b.title, 140), 'Give the opportunity a short title'),
    description: need('description', text(b.description, 2000), 'Describe the opportunity'),
    category: CATEGORIES.some(([v]) => v === b.category) ? b.category : null,
    arrangement: ARRANGEMENTS.some(([v]) => v === b.arrangement) ? b.arrangement : null,
    country: market, address: line(b.address, 200), town: need('town', line(b.town, 100), 'Enter the town or city'), region: line(b.region, 100), postcode: line(b.postcode, 20),
    show_address: !(b.show_address === false || b.show_address === 'false' || b.show_address === 'no'),
    website: b.website ? publicUrl(line(b.website, 500)) : null,
    rent_text: line(b.rent_text, 200), free_pitch: checked(b.free_pitch),
    trading: text(b.trading, 300), busiest_times: line(b.busiest_times, 200),
    electricity: FACILITY.includes(b.electricity) ? b.electricity : null, water: FACILITY.includes(b.water) ? b.water : null, toilets: TOILETS.includes(b.toilets) ? b.toilets : null,
    facilities_other: text(b.facilities_other, 300), requirements: text(b.requirements, 600), trader_types: text(b.trader_types, 300),
    sells: [...new Set((Array.isArray(b.sells) ? b.sells : [b.sells]).filter(s => SELLS.includes(s)))],
    event_start: date(b.event_start), event_end: date(b.event_end), application_deadline: date(b.application_deadline),
  };
  if (!f.category) e.category = 'Choose the kind of opportunity';
  if (!f.arrangement) e.arrangement = 'Choose how long it runs';
  if (b.website && !f.website) e.website = 'Enter a full web address starting with https://';
  if (['temporary', 'one_off'].includes(f.arrangement) && !f.event_start) e.event_start = 'Enter the first trading day';
  if (f.event_start && f.event_end && f.event_end < f.event_start) e.event_end = 'The last day cannot be before the first';
  if (!f.sells.length && !f.trader_types) e.sells = 'Tell traders who you are looking for';
  const email = line(b.contact_email, 254).toLowerCase(), phone = line(b.contact_phone, 40);
  const contact = { name: need('contact_name', line(b.contact_name, 120), 'Enter your name'), email: EMAIL.test(email) ? email : null, phone: phone || null };
  if (!contact.email) e.contact_email = 'Enter an email address like name@example.com';
  if (phone && !PHONE.test(phone)) e.contact_phone = 'Enter a phone number using digits';
  // How traders reach the organiser. Shown to FindPitches subscribers only.
  let enquiry;
  if (b.enquiry_mode === 'separate') {
    const em = line(b.enquiry_email, 254).toLowerCase(), ph = line(b.enquiry_phone, 40), url = b.enquiry_url ? publicUrl(line(b.enquiry_url, 500)) : null;
    enquiry = { name: line(b.enquiry_name, 120) || null, email: EMAIL.test(em) ? em : null, phone: ph && PHONE.test(ph) ? ph : null, application_url: url };
    if (em && !enquiry.email) e.enquiry_email = 'Enter an email address like name@example.com';
    if (ph && !enquiry.phone) e.enquiry_phone = 'Enter a phone number using digits';
    if (b.enquiry_url && !url) e.enquiry_url = 'Enter a full web address starting with https://';
    if (!enquiry.email && !enquiry.phone && !enquiry.application_url && !e.enquiry_email) e.enquiry_email = 'Give traders at least one way to contact you';
  } else enquiry = { name: contact.name, email: contact.email, phone: contact.phone, application_url: null };
  if (!checked(b.authorised)) e.authorised = 'Confirm you are authorised to advertise this opportunity';
  if (!checked(b.accept_terms)) e.accept_terms = 'Accept the submission terms and privacy notice';
  return { errors: e, fields: f, contact, enquiry };
}

// Contact details typed into text that is published to everyone would bypass
// the subscriber-only enquiry route and expose personal data. Flagged, never
// silently removed: the organiser is warned and the administrator must edit or
// explicitly accept the text before it is published.
const PUBLIC_TEXT = ['title', 'description', 'rent_text', 'trading', 'busiest_times', 'facilities_other', 'requirements', 'trader_types', 'organisation', 'address'];
export function contactExposure(fields) {
  const found = [];
  for (const field of PUBLIC_TEXT) {
    const v = String(fields?.[field] ?? '');
    if (!v) continue;
    const add = kind => { if (!found.some(f => f.field === field && f.kind === kind)) found.push({ field, kind }); };
    if (/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/i.test(v) || /\b[a-z0-9._-]+\s*[([]\s*at\s*[)\]]\s*[a-z0-9-]+/i.test(v)) add('email');
    for (const m of v.matchAll(/(?:\+|\b)[\d(][\d\s().-]{7,}\d/g)) if ((m[0].match(/\d/g) ?? []).length >= (m[0].startsWith('+') ? 9 : 10)) add('phone');
    if (/\bhttps?:\/\/|\bwww\.[a-z0-9-]+|\b[a-z0-9-]{2,}\.(?:co\.uk|org\.uk|com|org|net|uk|io|biz|info|ie|com\.au|co\.nz|ca|fr)\b/i.test(v)) add('web_address');
    if (/(?:^|\s)@[a-z0-9_.]{3,}\b/i.test(v.replace(/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi, ''))) add('social_handle');
    if (/\b(?:whats\s?app|telegram|signal|call|ring|text|dm|message)\s+(?:me|us)\b/i.test(v)) add('contact_instruction');
  }
  return found;
}

// ---------------------------------------------------------------------------
// Spam protection: a signed form-load time (no instant submissions, no stale
// forms), Cloudflare Turnstile verified server-side, a honeypot field and rate limits.
export async function formToken(env, now) { const t = String(Date.parse(now)); return t + '.' + (await hmac(env.V3_SESSION_SECRET, 'direct-form|' + t)); }
async function formTokenProblem(env, token, now) {
  const [t, sig] = String(token ?? '').split('.');
  if (!/^\d{13}$/.test(t ?? '') || !same(sig ?? '', await hmac(env.V3_SESSION_SECRET, 'direct-form|' + t))) return 'form_invalid';
  const age = Date.parse(now) - Number(t);
  return age < 3000 ? 'too_fast' : age > DAY ? 'form_expired' : null;
}
export async function verifyTurnstile(env, token, ip, fetcher = fetch) {
  if (!env.TURNSTILE_SECRET || typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const r = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, ...(ip && ip !== 'local' ? { remoteip: ip } : {}) }), signal: AbortSignal.timeout(10000) });
    return (await r.json()).success === true;
  } catch { return false; }
}

// ---------------------------------------------------------------------------
// Storage helpers.
const get = (db, id) => stmt(db, 'SELECT * FROM direct_submissions WHERE id=?', id).first();
export async function logEvent(db, id, actor, action, detail, now) { await stmt(db, 'INSERT INTO direct_events(submission_id,actor,action,detail,at) VALUES (?,?,?,?,?)', id, actor, action, detail ?? null, now).run(); }
export async function count(db, event, dim, now) { await stmt(db, 'INSERT INTO supply_daily_counts(day,event,dim,n) VALUES (?,?,?,1) ON CONFLICT(day,event,dim) DO UPDATE SET n=n+1', now.slice(0, 10), event, dim ?? '').run(); }
const set = async (db, id, fields, now) => { const keys = Object.keys(fields); await stmt(db, `UPDATE direct_submissions SET ${keys.map(k => k + '=?').join(',')},updated_at=? WHERE id=?`, ...keys.map(k => fields[k]), now, id).run(); };
async function issueToken(db, id, purpose, days, now) { const t = opaqueToken(); await stmt(db, 'INSERT INTO direct_tokens VALUES (?,?,?,?,NULL,?)', await hash(t), id, purpose, plus(now, days), now).run(); return t; }
// A token that is valid now, without using it up (to show the page a link opens).
export async function peekToken(db, token, purpose, now) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  return stmt(db, 'SELECT submission_id FROM direct_tokens WHERE token_hash=? AND purpose=? AND consumed_at IS NULL AND expires_at>?', await hash(token), purpose, now).first();
}
async function consumeToken(db, token, purpose, now) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  return stmt(db, 'UPDATE direct_tokens SET consumed_at=? WHERE token_hash=? AND purpose=? AND consumed_at IS NULL AND expires_at>? RETURNING submission_id', now, await hash(token), purpose, now).first();
}
const admins = env => String(env.V3_DIRECT_ADMIN_NOTIFY || env.V3_ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
export const publicFields = sub => JSON.parse(sub.published_json ?? sub.submitted_json);
const contactOf = sub => JSON.parse(sub.contact_json);
export const listingUrl = (env, sub) => (sub.listing_id ? linkOrigin(env) + routes.opportunityPath(sub.market, sub.listing_id) : null);

// ---------------------------------------------------------------------------
// Intake.
export async function createSubmission(env, request, body, now, { fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB, ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  await rateLimit(db, 'direct/submit/ip/' + ip, { limit: 5, now , secret: rateLimitSecret(env)});
  // A filled honeypot looks like success to the robot that filled it; nothing is stored.
  if (typeof body.company_website === 'string' && body.company_website.trim()) return { status: 201, body: { reference: crypto.randomUUID().slice(0, 8).toUpperCase(), verification: 'sent', warnings: [] } };
  const problem = await formTokenProblem(env, body.form_token, now);
  if (problem) return { status: 400, body: { ok: false, error: problem } };
  if (!await verifyTurnstile(env, body.turnstile_token, ip, fetcher)) return { status: 400, body: { ok: false, error: 'verification_failed' } };
  const { errors, fields, contact, enquiry } = validateSubmission(body);
  if (Object.keys(errors).length) return { status: 422, body: { ok: false, error: 'validation', fields: errors } };
  const emailHash = await hash(contact.email);
  await rateLimit(db, 'direct/submit/email/' + emailHash, { limit: 3, seconds: 86400, now , secret: rateLimitSecret(env)});
  const id = 'ds_' + crypto.randomUUID().replace(/-/g, ''), flags = contactExposure(fields);
  await stmt(db, `INSERT INTO direct_submissions(id,status,market,contact_json,email_hash,submitted_json,consent_json,flags_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    id, 'unverified', fields.country, JSON.stringify(contact), emailHash, JSON.stringify({ ...fields, enquiry }),
    JSON.stringify({ authorised: true, terms_version: TERMS_VERSION, privacy_version: PRIVACY_VERSION, accepted_at: now }), JSON.stringify(flags), now, now).run();
  const token = await issueToken(db, id, 'verify', 1, now);
  await sendDirectMail(env, { to: contact.email, template: 'verify', vars: { name: contact.name, title: fields.title, link: link(env, '/advertise-a-pitch/verify/', token) }, submissionId: id, now, fetcher });
  await logEvent(db, id, 'organiser', 'submitted', flags.length ? 'warnings: ' + flags.map(f => f.field + ' ' + f.kind).join(', ') : null, now);
  await count(db, 'submission_completed', fields.country, now);
  return { status: 201, body: { reference: id.slice(3, 11).toUpperCase(), verification: 'sent', warnings: flags } };
}

export async function verifySubmission(env, token, now, { fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB, used = await consumeToken(db, token, 'verify', now);
  if (!used) return { ok: false };
  const sub = await get(db, used.submission_id);
  if (!sub || sub.status !== 'unverified') return { ok: true, sub };
  await set(db, sub.id, { status: 'pending_review', verified_at: now }, now);
  await logEvent(db, sub.id, 'organiser', 'email_verified', null, now);
  await count(db, 'submission_verified', sub.market, now);
  const p = publicFields(sub), flags = JSON.parse(sub.flags_json);
  for (const to of admins(env)) await sendDirectMail(env, { to, template: 'admin_new', vars: { title: p.title, market: sub.market, flags: flags.map(f => f.field + ' ' + f.kind).join(', '), link: link(env, '/ops/submissions/' + sub.id) }, submissionId: sub.id, now, fetcher });
  return { ok: true, sub: await get(db, sub.id) };
}

// ---------------------------------------------------------------------------
// Organiser enquiries from the old form (/organisers/, inbox kind organiser_submission) become listings through
// the same moderation and delivery as submissions (approved by Chris, 18 Dec 2026). The administrator creates a
// draft from the enquiry, checks and completes every field against the organiser's own page, saves, then approves
// with an explicit tick. The organiser accepted no submission terms and confirmed no email address, so nothing is
// ever emailed to them from here (no verification, "live", reminder or rejection emails, and no availability
// lifecycle); the administrator replies personally. The enquiry email stays private: traders are sent to the
// organiser's own application page unless the administrator adds another route.
const POSTCODE_GB = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i, ZIP_US = /\b\d{5}(?:-\d{4})?\b/;
export const inboxOf = sub => { try { const c = JSON.parse(sub?.consent_json ?? '{}'); return c.source === 'inbox' && c.inbox_id ? c : null; } catch { return null; } };
export const inboxDraftId = async caseId => 'ds_' + (await hash('inbox-draft|' + caseId)).slice(0, 32);
export async function inboxDraft(db, caseId) { return get(db, await inboxDraftId(caseId)); }
// Notes on the inbox case are a courtesy record; a missing case (retention) never blocks a listing action.
const caseNote = async (env, caseId, action, note, actor, now) => { try { await caseAction(env, caseId, action, note, actor, now); } catch { /* case gone */ } };

export async function createFromInbox(env, caseId, actor, now) {
  const db = env.V3_CUSTOMER_DB, row = await stmt(db, 'SELECT * FROM customer_inbox WHERE id=?', caseId).first();
  if (!row) return { ok: false, error: 'not_found' };
  if (row.kind !== 'organiser_submission') return { ok: false, error: 'not_an_organiser_enquiry' };
  const id = await inboxDraftId(caseId), existing = await get(db, id);
  if (existing) return { ok: true, id, existing: true };
  let b; try { b = JSON.parse(row.payload_json || '{}'); } catch { b = {}; }
  const market = MARKETS.find(m => m.code === b.market)?.code ?? null;
  if (!market) return { ok: false, error: 'unknown_market' };
  const date = v => (typeof v === 'string' && DATE.test(v) ? v : null);
  const location = line(b.location, 200), start = date(b.event_start ?? b.start), end = date(b.event_end ?? b.end);
  // A postcode or ZIP Code the organiser wrote in their own location text, nothing inferred.
  const gb = market === 'GB' ? location.match(POSTCODE_GB) : null, postcode = gb ? (gb[1] + ' ' + gb[2]).toUpperCase() : market === 'US' ? location.match(ZIP_US)?.[0] ?? '' : '';
  const url = b.application_url ? publicUrl(line(b.application_url, 500)) : null, email = line(b.email, 254).toLowerCase();
  const fields = {
    organisation: line(b.organiser_name, 150), title: line(b.event_name, 140), description: text(b.notes, 2000),
    category: null, arrangement: start ? 'one_off' : null, country: market, address: location, town: '', region: '', postcode, show_address: true,
    website: url, rent_text: line(b.fee, 200), free_pitch: false, trading: '', busiest_times: '', electricity: null, water: null, toilets: null,
    facilities_other: '', requirements: '', trader_types: '', sells: [], event_start: start, event_end: end, application_deadline: date(b.application_deadline ?? b.deadline),
    enquiry: { name: null, email: null, phone: null, application_url: url },
  };
  const contact = { name: line(b.organiser_name, 120) || null, email: EMAIL.test(email) ? email : null, phone: null };
  await stmt(db, `INSERT INTO direct_submissions(id,status,market,contact_json,email_hash,submitted_json,consent_json,flags_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    id, 'pending_review', market, JSON.stringify(contact), await hash(contact.email ?? 'inbox-draft|' + caseId), JSON.stringify(fields),
    JSON.stringify({ source: 'inbox', inbox_id: caseId, form: 'organisers (old form)', received_at: row.created_at, authorised: false, terms_version: null, privacy_version: null, accepted_at: null }),
    JSON.stringify(contactExposure(fields)), row.created_at ?? now, now).run();
  await logEvent(db, id, actor, 'created_from_inbox', caseId, now);
  await caseNote(env, caseId, 'investigate', 'Draft listing created: /ops/submissions/' + id, actor, now);
  return { ok: true, id };
}

// ---------------------------------------------------------------------------
// Delivery to the catalogue. The record is built once per revision and stored,
// so every retry resends exactly the same content (the catalogue applies a
// revision once and refuses different content under the same revision).
const CLOSED = { filled: 'filled', withdrawn: 'withdrawn', unconfirmed: 'unconfirmed', rejected: 'rejected', archived: 'withdrawn' };
export function buildRecord(sub, expect, revision, now) {
  const p = publicFields(sub), enquiry = p.enquiry ?? {}, regs = Object.values(REGIONS[sub.market] ?? {});
  const region = regs.find(r => r.name.toLowerCase() === String(p.region ?? '').toLowerCase());
  return {
    schema: DIRECT_SCHEMA, submission_id: sub.id, revision, listing_id: sub.listing_id, distinct_from: JSON.parse(sub.distinct_from || '[]'),
    availability: expect === 'published' ? 'available' : CLOSED[sub.status] ?? 'withdrawn',
    confirmed_at: sub.last_confirmed_at ?? sub.reviewed_at ?? now, arrangement: p.arrangement, verified_email: Boolean(sub.verified_at),
    country: sub.market, title: p.title, type: p.category, organiser: p.organisation,
    location: [p.show_address ? p.address : null, p.town, p.region, p.show_address ? p.postcode : null].filter(Boolean).join(', '),
    locality: p.town || null, region: region?.name ?? (p.region || null), region_code: region?.code ? region.code.split('-')[1] : null,
    lat: Number.isFinite(p.lat) ? p.lat : null, lng: Number.isFinite(p.lng) ? p.lng : null,
    event_start: p.event_start, event_end: p.event_end, application_deadline: p.application_deadline, sells: p.sells ?? [],
    website: p.website || null, application_url: enquiry.application_url || null,
    details: { description: p.description, rent_text: p.rent_text || (p.free_pitch ? 'Free' : null), free_pitch: p.free_pitch === true, trading: p.trading, busiest_times: p.busiest_times,
      facilities: { electricity: p.electricity, water: p.water, toilets: p.toilets, other: p.facilities_other }, requirements: p.requirements, trader_types: p.trader_types },
    // A closed listing is not shown, so its enquiry contact is not sent on: the
    // catalogue's copy is cleared when it is filled, withdrawn or paused (D5).
    // Reactivation sends a new published record with the contact again.
    contact: expect === 'published' ? { name: enquiry.name ?? null, email: enquiry.email ?? null, phone: enquiry.phone ?? null } : { name: null, email: null, phone: null },
  };
}
async function queueDelivery(db, sub, expect, now) {
  const revision = (sub.revision ?? 0) + 1;
  await set(db, sub.id, { revision, delivery_state: 'pending', delivery_expect: expect, delivery_attempts: 0, delivery_next_at: now, delivery_at: null, delivery_detail: null,
    delivery_record: JSON.stringify(buildRecord(sub, expect, revision, now)) }, now);
}

export async function processDeliveries(env, now, { limit = 10 } = {}) {
  const db = env.V3_CUSTOMER_DB;
  if (!env.CATALOGUE || !env.CATALOGUE_DIRECT_TOKEN) return { delivered: 0, skipped: 'catalogue_not_configured' };
  const due = (await stmt(db, "SELECT * FROM direct_submissions WHERE delivery_state='pending' AND delivery_next_at<=? ORDER BY delivery_next_at LIMIT ?", now, limit).all()).results;
  for (const sub of due) {
    const result = await deliver(JSON.parse(sub.delivery_record), { fetcher: (u, init) => env.CATALOGUE.fetch(u, init), url: 'https://catalogue.internal/ingest', token: env.CATALOGUE_DIRECT_TOKEN });
    const step = deliveryStep({ state: sub.delivery_state, attempts: sub.delivery_attempts, delivered_at: sub.delivery_at }, result, now);
    const detail = step.state === 'needs_review' ? JSON.stringify(result.candidates ?? []) : step.detail ?? null;
    await set(db, sub.id, { delivery_state: step.state, delivery_attempts: step.attempts, delivery_next_at: step.next_attempt_at ?? null, delivery_at: step.delivered_at ?? sub.delivery_at, delivery_detail: detail }, now);
    if (step.state !== 'pending' || step.attempts === FAILING_AFTER_ATTEMPTS) await logEvent(db, sub.id, 'system', 'delivery_' + step.state, step.state === 'needs_review' ? 'possible duplicates' : step.detail ?? null, now);
  }
  return { delivered: due.length };
}

// "Live" is what the site itself serves, read from the same snapshot pages use.
export async function verifyDeliveries(env, now, { limit = 25, fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB;
  const due = (await stmt(db, "SELECT * FROM direct_submissions WHERE delivery_state='awaiting_verification' AND delivery_next_at<=? ORDER BY delivery_next_at LIMIT ?", now, limit).all()).results;
  if (!due.length) return { verified: 0 };
  let rows;
  try { rows = (await readCatalogue(env, now, { ids: due.map(s => s.listing_id).filter(Boolean) })).rows; } catch { return { verified: 0, skipped: 'catalogue_unavailable' }; }
  const byId = new Map(rows.map(r => [r.id, r]));
  let live = 0;
  for (const sub of due) {
    const verified = verifyLive(byId.get(sub.listing_id) ?? null, { id: sub.listing_id, revision: sub.revision, expect: sub.delivery_expect });
    const step = deliveryStep({ state: sub.delivery_state, attempts: sub.delivery_attempts, delivered_at: sub.delivery_at }, { verified }, now);
    await set(db, sub.id, { delivery_state: step.state, delivery_next_at: step.next_attempt_at ?? null, delivery_detail: step.detail ?? null }, now);
    if (step.state === 'failed') await logEvent(db, sub.id, 'system', 'delivery_failed', step.detail, now);
    if (step.state !== 'live') continue;
    live++;
    if (sub.delivery_expect === 'published' && sub.status === 'approved') {
      const first = !sub.published_at;
      await set(db, sub.id, { status: 'published', published_at: sub.published_at ?? now }, now);
      await logEvent(db, sub.id, 'system', 'published_live', 'revision ' + sub.revision, now);
      if (first) {
        await count(db, 'direct_published', sub.market, now);
        const inbox = inboxOf(sub);
        // From an old-form enquiry: no email to the organiser; the inbox case is resolved with the live link.
        if (inbox) {
          const open = await stmt(db, "SELECT status FROM customer_inbox WHERE id=?", inbox.inbox_id).first().catch(() => null);
          await caseNote(env, inbox.inbox_id, open && open.status !== 'resolved' ? 'resolve' : 'note', 'Published: ' + listingUrl(env, sub), 'system', now);
        } else {
          const c = contactOf(sub), manage = await issueToken(db, sub.id, 'manage', 180, now);
          await sendDirectMail(env, { to: c.email, template: 'live', vars: { name: c.name, title: publicFields(sub).title, url: listingUrl(env, sub), manage: link(env, '/advertise-a-pitch/manage/', manage) }, submissionId: sub.id, now, fetcher });
        }
      }
    } else await logEvent(db, sub.id, 'system', sub.delivery_expect === 'published' ? 'republished_live' : 'withdrawn_live', 'revision ' + sub.revision, now);
  }
  return { verified: due.length, live };
}

// ---------------------------------------------------------------------------
// Organiser actions through the manage link (confirm, filled, withdraw).
export async function organiserAction(env, token, action, now, { fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB, t = await peekToken(db, token, 'manage', now);
  if (!t) return { ok: false, reason: 'invalid_link' };
  const sub = await get(db, t.submission_id), cfg = lifecycle(env);
  if (!sub) return { ok: false, reason: 'invalid_link' };
  if (action === 'available') {
    const revivable = sub.status === 'unconfirmed' && Date.parse(now) - Date.parse(sub.unconfirmed_at) <= cfg.revive * DAY;
    if (!['published', 'approved'].includes(sub.status) && !revivable) return { ok: false, reason: 'not_open', sub };
    await set(db, sub.id, { status: revivable ? 'approved' : sub.status, last_confirmed_at: now, next_confirmation_at: plus(now, cfg.confirm), confirmation_sent_at: null, reminder_sent_at: null, unconfirmed_at: null }, now);
    await queueDelivery(db, await get(db, sub.id), 'published', now);
    await logEvent(db, sub.id, 'organiser', revivable ? 'revived' : 'confirmed_available', null, now);
    await count(db, 'availability_confirmed', sub.market, now);
    return { ok: true, sub: await get(db, sub.id) };
  }
  if (action === 'filled' || action === 'withdraw') {
    if (!['published', 'approved', 'unconfirmed', 'pending_review'].includes(sub.status)) return { ok: false, reason: 'not_open', sub };
    const status = action === 'filled' ? 'filled' : 'withdrawn';
    await set(db, sub.id, { status, closed_at: now }, now);
    if (sub.revision > 0) await queueDelivery(db, await get(db, sub.id), 'withdrawn', now);
    await logEvent(db, sub.id, 'organiser', status, null, now);
    await count(db, 'organiser_' + status, sub.market, now);
    for (const to of admins(env)) await sendDirectMail(env, { to, template: 'admin_filled', vars: { title: publicFields(sub).title, market: sub.market, what: status, link: link(env, '/ops/submissions/' + sub.id) }, submissionId: sub.id, now, fetcher });
    return { ok: true, sub: await get(db, sub.id) };
  }
  return { ok: false, reason: 'unknown_action', sub };
}

// ---------------------------------------------------------------------------
// The availability lifecycle, retention and the delivery loop: one bounded
// pass per scheduled run.
export async function runLifecycle(env, now, { limit = 10, fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB, cfg = lifecycle(env), hour = new Date(now).getUTCHours(), daytime = hour >= 8 && hour < 18, out = { confirmations: 0, reminders: 0, paused: 0, archived: 0, purged: 0, redacted: 0 };
  const today = now.slice(0, 10);
  // A confirmation or reminder counts only if it actually went (or, outside
  // production, was held in the outbox); otherwise the next run tries again.
  const mailTo = async (sub, template, extra = {}) => { const c = contactOf(sub), manage = await issueToken(db, sub.id, 'manage', 180, now);
    const r = await sendDirectMail(env, { to: c.email, template, vars: { name: c.name, title: publicFields(sub).title, manage: link(env, '/advertise-a-pitch/manage/', manage), grace_days: cfg.grace, revive_days: cfg.revive, ...extra }, submissionId: sub.id, now, fetcher });
    return ['sent', 'held'].includes(r.status); };
  if (daytime) {
    for (const sub of (await stmt(db, "SELECT * FROM direct_submissions WHERE status='published' AND next_confirmation_at<=? AND confirmation_sent_at IS NULL LIMIT ?", now, limit).all()).results) {
      const p = publicFields(sub);
      // A dated listing that has ended needs no confirmation: it is closed.
      if ((p.event_end ?? p.event_start) && (p.event_end ?? p.event_start) < today) { await set(db, sub.id, { status: 'archived', closed_at: now }, now); await logEvent(db, sub.id, 'system', 'archived', 'event ended', now); out.archived++; continue; }
      if (!await mailTo(sub, 'confirm')) continue;
      await set(db, sub.id, { confirmation_sent_at: now }, now); await logEvent(db, sub.id, 'system', 'confirmation_sent', null, now); await count(db, 'confirmation_sent', sub.market, now); out.confirmations++;
    }
    for (const sub of (await stmt(db, "SELECT * FROM direct_submissions WHERE status='published' AND reminder_sent_at IS NULL AND confirmation_sent_at<=? LIMIT ?", plus(now, -cfg.reminder), limit).all()).results) {
      if (!await mailTo(sub, 'reminder')) continue;
      await set(db, sub.id, { reminder_sent_at: now }, now); await logEvent(db, sub.id, 'system', 'reminder_sent', null, now); out.reminders++;
    }
  }
  for (const sub of (await stmt(db, "SELECT * FROM direct_submissions WHERE status='published' AND reminder_sent_at<=? LIMIT ?", plus(now, -cfg.grace), limit).all()).results) {
    await set(db, sub.id, { status: 'unconfirmed', unconfirmed_at: now }, now);
    await queueDelivery(db, await get(db, sub.id), 'withdrawn', now);
    await mailTo(sub, 'paused'); await logEvent(db, sub.id, 'system', 'paused_unconfirmed', null, now); await count(db, 'listing_paused', sub.market, now); out.paused++;
  }
  for (const sub of (await stmt(db, "SELECT id FROM direct_submissions WHERE status='unconfirmed' AND unconfirmed_at<=? LIMIT ?", plus(now, -cfg.revive), limit).all()).results) {
    await set(db, sub.id, { status: 'archived', closed_at: now }, now); await logEvent(db, sub.id, 'system', 'archived', 'not confirmed', now); out.archived++;
  }
  // Retention (approved by Chris in principle): unverified submissions are
  // deleted after 7 days; contact details of rejected submissions after 90 days
  // and of closed listings after 12 months. The audit history keeps no contact data.
  for (const sub of (await stmt(db, "SELECT id FROM direct_submissions WHERE status='unverified' AND created_at<=? LIMIT ?", plus(now, -7), limit * 5).all()).results) {
    await stmt(db, 'DELETE FROM direct_tokens WHERE submission_id=?', sub.id).run();
    await stmt(db, 'DELETE FROM direct_outbox WHERE submission_id=?', sub.id).run();
    await stmt(db, 'DELETE FROM direct_submissions WHERE id=?', sub.id).run();
    await logEvent(db, sub.id, 'system', 'deleted_unverified', null, now); out.purged++;
  }
  for (const sub of (await stmt(db, "SELECT * FROM direct_submissions WHERE redacted_at IS NULL AND ((status='rejected' AND updated_at<=?) OR (status IN ('filled','withdrawn','archived') AND closed_at<=?)) LIMIT ?", plus(now, -90), plus(now, -365), limit).all()).results) {
    const strip = json => { if (!json) return json; const v = JSON.parse(json); return JSON.stringify({ ...v, enquiry: { name: null, email: null, phone: null, application_url: v.enquiry?.application_url ?? null } }); };
    // The stored delivery copy loses its contact too (it is never resent once closed).
    const stripRecord = json => { if (!json) return json; const v = JSON.parse(json); return JSON.stringify({ ...v, contact: { name: null, email: null, phone: null } }); };
    await set(db, sub.id, { contact_json: '{"redacted":true}', submitted_json: strip(sub.submitted_json), published_json: strip(sub.published_json), delivery_record: stripRecord(sub.delivery_record), redacted_at: now }, now);
    await stmt(db, 'DELETE FROM direct_outbox WHERE submission_id=?', sub.id).run();
    await logEvent(db, sub.id, 'system', 'contact_details_deleted', null, now); out.redacted++;
  }
  return out;
}

// With the organiser form switched off, listings an administrator approved from inbox enquiries are still
// delivered and verified once the catalogue is connected; the availability lifecycle (organiser emails) never runs.
export const catalogueConnected = env => Boolean(env.CATALOGUE && env.CATALOGUE_DIRECT_TOKEN);
export async function directTick(env, now, options = {}) {
  if (directEnabled(env)) return { deliveries: await processDeliveries(env, now, options), verification: await verifyDeliveries(env, now, options), lifecycle: await runLifecycle(env, now, options) };
  if (catalogueConnected(env)) return { deliveries: await processDeliveries(env, now, options), verification: await verifyDeliveries(env, now, options) };
  return { skipped: 'disabled' };
}

// ---------------------------------------------------------------------------
// Administration. Every privileged action is checked here, server-side.
export async function adminOf(request, env, now) {
  const customer = await signedCustomer(request, env.V3_CUSTOMER_DB, now);
  if (!customer) return { signed_in: false };
  const allow = String(env.V3_ADMIN_EMAILS ?? '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return allow.includes(String(customer.email).toLowerCase()) ? { signed_in: true, admin: true, email: customer.email } : { signed_in: true, admin: false };
}
// HTML forms carry the CSRF value as a hidden field; it must match the signed cookie, and the request must come from this site.
export async function formCsrfOk(request, env, form) {
  const origin = new URL(request.url).origin, c = cookies(request).fp_csrf, v = form.csrf;
  if (request.headers.get('origin') !== origin || typeof c !== 'string' || c.length !== 129 || !same(c, v ?? '')) return false;
  const [nonce, sig] = c.split('.');
  return same(sig, await hmac(env.V3_SESSION_SECRET, nonce));
}

export async function listSubmissions(db, view) {
  const where = { review: "status='pending_review' OR delivery_state='needs_review'", publishing: "status='approved' OR delivery_state IN ('pending','awaiting_verification','failed')",
    live: "status='published'", paused: "status='unconfirmed'", closed: "status IN ('rejected','withdrawn','filled','archived')", unverified: "status='unverified'" }[view] ?? "status='pending_review' OR delivery_state='needs_review'";
  return (await stmt(db, `SELECT id,status,market,listing_id,submitted_json,published_json,flags_json,delivery_state,delivery_attempts,delivery_detail,created_at,updated_at FROM direct_submissions WHERE ${where} ORDER BY updated_at DESC LIMIT 200`).all()).results;
}
export async function submissionDetail(db, id) {
  const sub = await get(db, id);
  if (!sub) return null;
  return { sub, events: (await stmt(db, 'SELECT actor,action,detail,at FROM direct_events WHERE submission_id=? ORDER BY id', id).all()).results,
    outbox: (await stmt(db, 'SELECT template,recipient,subject,body_text,status,detail,created_at FROM direct_outbox WHERE submission_id=? ORDER BY id', id).all()).results };
}
export async function funnel(db, now, days = 30) {
  const rows = (await stmt(db, 'SELECT event, SUM(n) AS n FROM supply_daily_counts WHERE day>=? GROUP BY event ORDER BY event', plus(now, -days).slice(0, 10)).all()).results;
  return Object.fromEntries(rows.map(r => [r.event, r.n]));
}
export async function candidatesFor(env, sub, now) {
  if (!env.CATALOGUE || !env.CATALOGUE_DIRECT_TOKEN) return { error: 'catalogue_not_configured' };
  try {
    const record = buildRecord({ ...sub, listing_id: null }, 'published', Math.max(1, sub.revision + 1), now);
    const r = await env.CATALOGUE.fetch('https://catalogue.internal/direct/candidates', { method: 'POST', headers: { authorization: 'Bearer ' + env.CATALOGUE_DIRECT_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ records: [record] }) });
    return r.ok ? await r.json() : { error: 'http_' + r.status };
  } catch { return { error: 'catalogue_unavailable' }; }
}

// Administrator edits replace the published version; the original submission stays as it was.
export async function adminSave(env, id, form, actor, now) {
  const db = env.V3_CUSTOMER_DB, sub = await get(db, id);
  if (!sub) return { ok: false, error: 'not_found' };
  const original = JSON.parse(sub.submitted_json), contact = contactOf(sub);
  // An unticked checkbox is simply absent from a submitted form.
  const { errors, fields, enquiry } = validateSubmission({ ...form, show_address: form.show_address === 'yes' ? 'yes' : 'no', country: sub.market, contact_name: contact.name ?? 'redacted', contact_email: contact.email ?? 'redacted@example.invalid', authorised: true, accept_terms: true, enquiry_mode: 'separate' });
  if (Object.keys(errors).length) return { ok: false, error: 'validation', fields: errors };
  // A listing from an old-form enquiry always keeps a web address (the organiser's site or application page): traders
  // need a route, and the catalogue refuses a later withdrawal of a direct listing that has none.
  if (inboxOf(sub) && !fields.website && !enquiry.application_url) return { ok: false, error: 'validation', fields: { website: 'Give a web address: the organiser’s website or application page' } };
  const next = { ...fields, enquiry, lat: original.lat, lng: original.lng };
  await set(db, id, { published_json: JSON.stringify(next), flags_json: JSON.stringify(contactExposure(next)) }, now);
  await logEvent(db, id, actor, 'edited', null, now);
  if (sub.status === 'published') await queueDelivery(db, await get(db, id), 'published', now);
  return { ok: true };
}

export async function adminApprove(env, id, { takeover = null, distinct = [], acceptText = false, checked: checkedPage = false }, actor, now) {
  const db = env.V3_CUSTOMER_DB, sub = await get(db, id), cfg = lifecycle(env);
  if (!sub) return { ok: false, error: 'not_found' };
  if (!(sub.status === 'pending_review' || (sub.status === 'approved' && ['needs_review', 'failed'].includes(sub.delivery_state)))) return { ok: false, error: 'not_reviewable' };
  // An old-form enquiry was never validated as a listing: only a version the administrator saved (which validates
  // every field) can be approved, and only with the explicit check against the organiser's own page.
  const inbox = inboxOf(sub);
  if (inbox && !sub.published_json) return { ok: false, error: 'save_the_checked_version_first' };
  if (inbox && !checkedPage) return { ok: false, error: 'confirm_you_checked_the_organiser_page' };
  const exposure = contactExposure(publicFields(sub));
  if (exposure.length && !acceptText) return { ok: false, error: 'contact_details_in_public_text', flags: exposure };
  if (takeover && !/^ent_[a-f0-9]{32}$/.test(takeover)) return { ok: false, error: 'invalid_listing' };
  const listing_id = takeover ?? await directListingId(id), p = publicFields(sub);
  const firstDue = p.event_start ? new Date(Math.min(Date.parse(plus(now, cfg.confirm)), Math.max(Date.parse(now), Date.parse(p.event_start + 'T12:00:00Z') - 14 * DAY))).toISOString() : plus(now, cfg.confirm);
  await set(db, id, { status: 'approved', listing_id, takeover: takeover ? 1 : 0, distinct_from: JSON.stringify(distinct.filter(d => /^ent_[a-f0-9]{32}$/.test(d))), reviewed_at: now,
    last_confirmed_at: sub.last_confirmed_at ?? now, next_confirmation_at: inbox ? null : firstDue, confirmation_sent_at: null, reminder_sent_at: null }, now);
  await queueDelivery(db, await get(db, id), 'published', now);
  await logEvent(db, id, actor, 'approved', [inbox ? 'old-form enquiry ' + inbox.inbox_id + ', checked against the organiser page' : null, takeover ? 'takes over ' + takeover : null, distinct.length ? 'distinct from ' + distinct.join(' ') : null, exposure.length ? 'public text accepted with warnings' : null].filter(Boolean).join('; ') || null, now);
  await count(db, 'submission_approved', sub.market, now);
  if (inbox) await caseNote(env, inbox.inbox_id, 'note', 'Listing approved, publishing: ' + linkOrigin(env) + routes.opportunityPath(sub.market, listing_id), actor, now);
  return { ok: true };
}

// An administrator confirms that a listing from an old-form enquiry is still available (it has no organiser
// lifecycle): the catalogue keeps an organiser listing for 120 days after its last confirmation.
export async function adminConfirm(env, id, actor, now) {
  const db = env.V3_CUSTOMER_DB, sub = await get(db, id);
  if (!sub || !inboxOf(sub) || !['published', 'approved'].includes(sub.status)) return { ok: false, error: 'not_confirmable' };
  await set(db, id, { last_confirmed_at: now }, now);
  await queueDelivery(db, await get(db, id), 'published', now);
  await logEvent(db, id, actor, 'confirmed_available', 'by the administrator', now);
  return { ok: true };
}

export async function adminReject(env, id, { reason = '', notify = false }, actor, now, { fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB, sub = await get(db, id);
  if (!sub || !['unverified', 'pending_review', 'approved'].includes(sub.status)) return { ok: false, error: 'not_rejectable' };
  await set(db, id, { status: 'rejected', closed_at: now }, now);
  if (sub.revision > 0) await queueDelivery(db, await get(db, id), 'withdrawn', now);
  await logEvent(db, id, actor, 'rejected', line(reason, 300) || null, now);
  const inbox = inboxOf(sub);
  if (inbox) await caseNote(env, inbox.inbox_id, 'note', 'Draft listing not published' + (line(reason, 300) ? ': ' + line(reason, 300) : ''), actor, now);
  // Never an email to the organiser of an old-form enquiry (they accepted no terms); the administrator replies personally.
  if (notify && sub.status !== 'unverified' && !inbox) { const c = contactOf(sub); await sendDirectMail(env, { to: c.email, template: 'rejected', vars: { name: c.name, title: publicFields(sub).title, reason: line(reason, 300) }, submissionId: id, now, fetcher }); }
  return { ok: true };
}

export async function adminClose(env, id, status, actor, now) {
  const db = env.V3_CUSTOMER_DB, sub = await get(db, id);
  if (!sub || !['published', 'approved', 'unconfirmed'].includes(sub.status) || !['withdrawn', 'filled'].includes(status)) return { ok: false, error: 'not_open' };
  await set(db, id, { status, closed_at: now }, now);
  if (sub.revision > 0) await queueDelivery(db, await get(db, id), 'withdrawn', now);
  await logEvent(db, id, actor, status, null, now);
  return { ok: true };
}

export async function adminRetry(env, id, actor, now) {
  const db = env.V3_CUSTOMER_DB, sub = await get(db, id);
  if (!sub || !sub.delivery_record || !['failed', 'pending', 'awaiting_verification'].includes(sub.delivery_state)) return { ok: false, error: 'nothing_to_retry' };
  await set(db, id, { delivery_state: 'pending', delivery_attempts: 0, delivery_next_at: now, delivery_detail: null }, now);
  await logEvent(db, id, actor, 'delivery_retry', null, now);
  return { ok: true };
}

export async function adminResendVerification(env, id, actor, now, { fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB, sub = await get(db, id);
  if (!sub || sub.status !== 'unverified') return { ok: false, error: 'not_unverified' };
  const c = contactOf(sub), token = await issueToken(db, id, 'verify', 1, now);
  await sendDirectMail(env, { to: c.email, template: 'verify', vars: { name: c.name, title: publicFields(sub).title, link: link(env, '/advertise-a-pitch/verify/', token) }, submissionId: id, now, fetcher });
  await logEvent(db, id, actor, 'verification_resent', null, now);
  return { ok: true };
}

// After a catalogue rollback (or any doubt), every direct listing is delivered
// again under a new revision, so the catalogue matches the submissions exactly.
export async function republishAll(env, actor, now) {
  const db = env.V3_CUSTOMER_DB, out = { published: 0, withdrawn: 0 };
  for (const sub of (await stmt(db, 'SELECT * FROM direct_submissions WHERE revision>0').all()).results) {
    const expect = ['published', 'approved'].includes(sub.status) ? 'published' : 'withdrawn';
    await queueDelivery(db, sub, expect, now);
    await logEvent(db, sub.id, actor, 'republish_queued', expect, now);
    out[expect]++;
  }
  return out;
}

// Compare what each submission should look like with what the catalogue holds
// and the site serves. With repair, every mismatch is delivered again.
export async function reconcile(env, now, { repair = false, actor = 'system' } = {}) {
  const db = env.V3_CUSTOMER_DB, subs = (await stmt(db, "SELECT * FROM direct_submissions WHERE revision>0 AND listing_id IS NOT NULL AND delivery_state IN ('live','failed')").all()).results;
  if (!env.CATALOGUE || !env.CATALOGUE_DIRECT_TOKEN) return { error: 'catalogue_not_configured' };
  const status = new Map();
  for (let i = 0; i < subs.length; i += 100) {
    const ids = subs.slice(i, i + 100).map(s => s.listing_id);
    try { const r = await env.CATALOGUE.fetch('https://catalogue.internal/direct/status?ids=' + ids.join(','), { headers: { authorization: 'Bearer ' + env.CATALOGUE_DIRECT_TOKEN } }); if (!r.ok) return { error: 'catalogue_http_' + r.status };
      for (const l of (await r.json()).listings) status.set(l.id, l); } catch { return { error: 'catalogue_unavailable' }; }
  }
  let rows; try { rows = new Map((await readCatalogue(env, now, { ids: subs.map(s => s.listing_id) })).rows.map(r => [r.id, r])); } catch { return { error: 'site_snapshot_unavailable' }; }
  const mismatches = [];
  for (const sub of subs) {
    const want = ['published', 'approved'].includes(sub.status), c = status.get(sub.listing_id), problems = [];
    if (!c?.found) problems.push('not_in_catalogue');
    else {
      if (c.origin !== 'direct' || c.submission_id !== sub.id) problems.push('not_held_by_this_submission');
      if (c.revision !== sub.revision) problems.push('catalogue_revision_' + c.revision + '_expected_' + sub.revision);
      if (want && c.status !== 'published') problems.push('catalogue_not_published:' + c.reason);
      if (!want && c.status === 'published') problems.push('catalogue_still_published');
    }
    if (want && !rows.has(sub.listing_id)) problems.push('not_on_site');
    if (!want && rows.has(sub.listing_id)) problems.push('still_on_site');
    if (sub.delivery_state === 'failed') problems.push('delivery_failed');
    if (problems.length) mismatches.push({ id: sub.id, listing_id: sub.listing_id, status: sub.status, problems });
  }
  if (repair) for (const m of mismatches) { const sub = await get(db, m.id); await queueDelivery(db, sub, ['published', 'approved'].includes(sub.status) ? 'published' : 'withdrawn', now); await logEvent(db, m.id, actor, 'reconcile_requeued', m.problems.join(', '), now); }
  return { checked: subs.length, mismatches, repaired: repair ? mismatches.length : 0 };
}

// Anonymous measurement from the browser: a short allowlist, nothing per visitor.
export const CLIENT_EVENTS = { advertise_cta_clicked: /^[a-z_]{2,30}$/, submission_form_started: /^[A-Z]{2}$|^$/ };
