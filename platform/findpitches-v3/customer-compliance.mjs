// Compliance jobs for the customer site, all on the existing database, the
// existing 5-minute schedule and the existing mail path (sendDirectMail: held in
// an outbox outside production, the SMTP2GO monthly cap in production).
//
//   Retention (D3): deletes expired personal data in small, bounded, repeatable
//     batches. Active sessions, unresolved cases and acceptance records are kept.
//   Inbox cases (D15): listing reports, complaints, enquiries, launch requests and
//     14-day cancellations, with a status, urgent flag, audit history and an
//     administrator notification that is retried until it is sent.
//   Subscription notices (D9): what a subscriber agreed to at checkout, a durable
//     contract confirmation email, and the 14-day cancellation.
import { stmt, hmac, rateLimitSecret, noteCustomerEvent, customerError } from './customer-security.mjs';
import { hash } from './contract.mjs';
import { sendDirectMail } from './direct-mail.mjs';
import { LEGAL_VERSIONS } from './legal-versions.mjs';
import { BUSINESS } from './business.mjs';

const DAY = 86400000;
const plus = (iso, days) => new Date(Date.parse(iso) + days * DAY).toISOString();
const ago = (iso, days) => plus(iso, -days);
const log = (db, id, actor, action, detail, now) => stmt(db, 'INSERT INTO direct_events(submission_id,actor,action,detail,at) VALUES (?,?,?,?,?)', id, actor, action, detail, now).run();

// ---------------------------------------------------------------- retention (D3)
// Periods, measured from the event that ends the need for the data.
export const RETENTION = Object.freeze({
  sign_in_link_days: 1,        // after the link expired (links last 15 minutes)
  session_days: 30,            // after the session expired or was signed out
  rate_limit_days: 30,         // after the counter was last used
  preview_access_days: 1,      // after the staging/preview access expired
  launch_request_days: 730,    // 24 months after the request, or 30 days after it was fulfilled or withdrawn
  launch_fulfilled_days: 30,
  case_days: 730,              // 2 years after a case was resolved; open cases are never deleted
  notice_mail_days: 730,       // records of non-organiser emails (no address or text is kept in production)
});
const BATCH = 500;
// Deletes in bounded batches (D1 has no DELETE … LIMIT), so a run is short and a failure is simply retried.
const purge = async (db, table, where, ...args) => (await stmt(db, `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${BATCH})`, ...args).run()).meta?.changes ?? 0;

export async function retentionTick(env, now) {
  const db = env.V3_CUSTOMER_DB, r = RETENTION, out = {};
  try {
    out.sign_in_links = await purge(db, 'login_challenges', 'expires_at<?', ago(now, r.sign_in_link_days));
    out.sessions = await purge(db, 'customer_sessions', '(expires_at<? OR (revoked_at IS NOT NULL AND revoked_at<?))', ago(now, r.session_days), ago(now, r.session_days));
    out.rate_limits = await purge(db, 'customer_rate_limits', '(seen_at IS NULL OR seen_at<?)', ago(now, r.rate_limit_days));
    out.preview_access = await purge(db, 'preview_access', 'expires_at<?', ago(now, r.preview_access_days));
    out.launch_requests = await purge(db, 'customer_inbox', "kind='waitlist' AND (created_at<? OR (status='resolved' AND resolved_at<?))", ago(now, r.launch_request_days), ago(now, r.launch_fulfilled_days));
    out.cases = await purge(db, 'customer_inbox', "kind<>'waitlist' AND status='resolved' AND resolved_at<?", ago(now, r.case_days));
    out.notice_mail = await purge(db, 'direct_outbox', 'submission_id IS NULL AND created_at<?', ago(now, r.notice_mail_days));
    const total = Object.values(out).reduce((a, b) => a + b, 0);
    await noteCustomerEvent(db, 'retention', total ? 'deleted' : 'nothing_due', now);
    return { ok: true, ...out };
  } catch (error) {
    await noteCustomerEvent(db, 'retention', 'failed', now).catch(() => {});
    return { ok: false, error: error.message, ...out };
  }
}

// ---------------------------------------------------------------- inbox cases (D15)
const ENT = /^ent_[a-f0-9]{32}$/;
export const REPORT_REASONS = Object.freeze({ dates_changed: 'Dates have changed', closed: 'Applications have closed', link_broken: 'A link is broken', wrong_place: 'Location is wrong', cancelled: 'Event cancelled',
  fraud: 'Looks like a scam or fraud', unlawful: 'Unlawful or harmful content', other: 'Something else' });
const URGENT = new Set(['fraud', 'unlawful']);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const emailOrEmpty = v => { const s = str(v, 254).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : ''; };
// Public kinds (the site's forms) and what each keeps: only the fields the form has.
const PUBLIC_KINDS = {
  listing_report: b => { const reason = REPORT_REASONS[b.reason] ? b.reason : 'other'; return { subject_id: ENT.test(b.opportunity_id ?? '') ? b.opportunity_id : null, priority: URGENT.has(reason) ? 'urgent' : 'normal',
    payload: { reason, note: str(b.note, 2000), reply_email: emailOrEmpty(b.reply_email) } }; },
  partnership_enquiry: b => ({ payload: { name: str(b.name, 120), email: emailOrEmpty(b.email), organisation: str(b.organisation, 160), message: str(b.message, 4000) } }),
  organiser_submission: b => ({ payload: Object.fromEntries(Object.entries(b).filter(([, v]) => typeof v === 'string').slice(0, 30).map(([k, v]) => [k.slice(0, 40), v.slice(0, 2000)])) }),
  waitlist: b => ({ status: 'waiting', payload: { email: emailOrEmpty(b.email), market: /^[A-Z]{2}$/.test(b.market ?? '') ? b.market : null } }),
};
export const INBOX_KINDS = Object.freeze({ listing_report: 'Listing report', partnership_enquiry: 'Enquiry', organiser_submission: 'Organiser enquiry (old form)', waitlist: 'Launch request',
  complaint: 'Complaint', cooling_off_cancel: '14-day cancellation (refund due)' });
// Who is told: organiser and listing matters to listings@, everything else to hello@.
const notifyTo = kind => (['listing_report', 'organiser_submission'].includes(kind) ? BUSINESS.email.listings : kind === 'waitlist' ? null : BUSINESS.email.hello);

async function reporterHash(env, request) {
  const ip = request?.headers?.get('CF-Connecting-IP') ?? 'local', secret = rateLimitSecret(env);
  return secret ? 'k1:' + await hmac(secret, 'reporter|' + ip) : await hash('reporter|' + ip);
}
// Stores a case from a public form. The same sender repeating the same report
// within a day gets the same reference instead of a new case (abuse protection
// on top of the per-address rate limit).
export async function createInboxItem(env, request, kind, body, now) {
  const db = env.V3_CUSTOMER_DB, shape = PUBLIC_KINDS[kind];
  if (!shape) throw customerError('not_found', 404);
  const v = shape(body ?? {}), reporter = await reporterHash(env, request);
  if (kind === 'waitlist' && !v.payload.email) throw customerError('validation');
  const dup = await stmt(db, "SELECT id FROM customer_inbox WHERE kind=? AND COALESCE(subject_id,'')=? AND reporter_hash=? AND created_at>? AND status<>'resolved' LIMIT 1", kind, v.subject_id ?? '', reporter, ago(now, 1)).first();
  if (dup) return { reference: dup.id, duplicate: true };
  const id = 'FP-' + crypto.randomUUID();
  await stmt(db, 'INSERT INTO customer_inbox(id,kind,payload_json,created_at,status,priority,subject_id,reporter_hash,notify_next_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, kind, JSON.stringify(v.payload), now, v.status ?? 'open', v.priority ?? 'normal', v.subject_id ?? null, reporter, notifyTo(kind) ? now : null).run();
  await log(db, id, 'public', 'received', kind, now);
  return { reference: id };
}
// Cases the administrator records (a complaint received by email, for example).
export async function recordCase(env, { kind = 'complaint', subject_id = null, summary, contact = '', priority = 'normal' }, actor, now) {
  const db = env.V3_CUSTOMER_DB, id = 'FP-' + crypto.randomUUID();
  if (!INBOX_KINDS[kind] || !str(summary, 4000)) throw customerError('validation');
  await stmt(db, "INSERT INTO customer_inbox(id,kind,payload_json,created_at,status,priority,subject_id,notified_at) VALUES (?,?,?,?,'open',?,?,?)",
    id, kind, JSON.stringify({ summary: str(summary, 4000), contact: str(contact, 254) }), now, priority === 'urgent' ? 'urgent' : 'normal', str(subject_id, 80) || null, now).run();
  await log(db, id, actor, 'recorded', kind, now);
  return { id };
}
export const listInbox = async db => ({
  open: (await stmt(db, "SELECT id,kind,status,priority,subject_id,created_at,notified_at,notify_attempts FROM customer_inbox WHERE status IN ('open','investigating') ORDER BY priority='urgent' DESC, created_at LIMIT 200").all()).results,
  resolved: (await stmt(db, "SELECT id,kind,priority,subject_id,created_at,resolved_at,resolution FROM customer_inbox WHERE status='resolved' ORDER BY resolved_at DESC LIMIT 30").all()).results,
  waiting: (await stmt(db, "SELECT COUNT(*) AS n FROM customer_inbox WHERE kind='waitlist' AND status='waiting'").first()).n,
});
export async function caseDetail(db, id) {
  const row = await stmt(db, 'SELECT * FROM customer_inbox WHERE id=?', id).first();
  if (!row) return null;
  const direct = row.subject_id ? await stmt(db, 'SELECT id,status FROM direct_submissions WHERE listing_id=? ORDER BY created_at DESC LIMIT 1', row.subject_id).first().catch(() => null) : null;
  return { row, payload: JSON.parse(row.payload_json || '{}'), direct, events: (await stmt(db, 'SELECT actor,action,detail,at FROM direct_events WHERE submission_id=? ORDER BY id', id).all()).results };
}
export async function caseAction(env, id, action, note, actor, now) {
  const db = env.V3_CUSTOMER_DB, row = await stmt(db, 'SELECT * FROM customer_inbox WHERE id=?', id).first();
  if (!row) throw customerError('not_found', 404);
  const text = str(note, 2000);
  if (action === 'investigate') await stmt(db, "UPDATE customer_inbox SET status='investigating' WHERE id=?", id).run();
  else if (action === 'resolve') { if (!text) throw customerError('validation'); await stmt(db, "UPDATE customer_inbox SET status='resolved',resolved_at=?,resolution=? WHERE id=?", now, text, id).run(); }
  else if (action === 'reopen') await stmt(db, "UPDATE customer_inbox SET status='open',resolved_at=NULL,resolution=NULL WHERE id=?", id).run();
  else if (action === 'urgent') await stmt(db, "UPDATE customer_inbox SET priority='urgent' WHERE id=?", id).run();
  else if (action === 'note') { if (!text) throw customerError('validation'); }
  else throw customerError('validation');
  await log(db, id, actor, action, text || null, now);
  return { ok: true };
}

// Administrator notifications: one digest email per address per run, retried with
// back-off until sent, at most INBOX_NOTIFY_DAILY_CAP digests a day (default 12)
// so a flood of reports cannot use up the shared SMTP2GO allowance. Every case is
// on the administration page whether or not its email has gone.
const BACKOFF_MINUTES = [5, 15, 60, 180, 720];
export async function inboxNotifyTick(env, now, { fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB, cap = Number(env.INBOX_NOTIFY_DAILY_CAP ?? 12);
  const due = (await stmt(db, "SELECT id,kind,priority,subject_id,payload_json,created_at,notify_attempts FROM customer_inbox WHERE notified_at IS NULL AND notify_next_at IS NOT NULL AND notify_next_at<=? AND status<>'resolved' ORDER BY priority='urgent' DESC, created_at LIMIT 50", now).all()).results;
  if (!due.length) return { sent: 0 };
  const today = (await stmt(db, "SELECT COUNT(*) AS n FROM direct_outbox WHERE template='admin_inbox' AND status IN ('sent','held') AND created_at>=?", now.slice(0, 10)).first()).n;
  const groups = {};
  for (const c of due) { const to = notifyTo(c.kind); if (to) (groups[to] ??= []).push(c); }
  let sent = 0, left = cap - today;
  for (const [to, items] of Object.entries(groups)) {
    if (left <= 0) { for (const c of items) await stmt(db, 'UPDATE customer_inbox SET notify_next_at=? WHERE id=?', new Date(Date.parse(now.slice(0, 10)) + DAY).toISOString(), c.id).run(); continue; }
    const lines = items.map(c => { const p = JSON.parse(c.payload_json || '{}'), what = c.kind === 'listing_report' ? REPORT_REASONS[p.reason] + (p.note ? ': ' + p.note.slice(0, 200) : '') : (p.summary ?? p.message ?? '').slice(0, 200);
      return `${c.priority === 'urgent' ? '[URGENT] ' : ''}${INBOX_KINDS[c.kind]}${c.subject_id ? ' – ' + c.subject_id : ''}\n  ${what}\n  ${c.id}`; });
    const r = await sendDirectMail(env, { to, template: 'admin_inbox', vars: { count: items.length, urgent: items.some(c => c.priority === 'urgent'), lines: lines.join('\n\n') }, now, fetcher, replyTo: BUSINESS.email.hello });
    left--;
    for (const c of items) {
      if (['sent', 'held'].includes(r.status)) await stmt(db, 'UPDATE customer_inbox SET notified_at=?,notify_next_at=NULL WHERE id=?', now, c.id).run();
      else { const n = c.notify_attempts + 1; await stmt(db, 'UPDATE customer_inbox SET notify_attempts=?,notify_next_at=? WHERE id=?', n, new Date(Date.parse(now) + BACKOFF_MINUTES[Math.min(n, BACKOFF_MINUTES.length) - 1] * 60000).toISOString(), c.id).run(); }
    }
    if (['sent', 'held'].includes(r.status)) sent++; else await noteCustomerEvent(db, 'inbox_notify', r.status, now);
  }
  return { sent };
}

// ---------------------------------------------------------------- subscriptions (D9)
export const COOLING_OFF_DAYS = 14;
// Before checkout the customer says whether they subscribe for their business or
// trade, or as a consumer, and ticks the terms. Consumers also ask us to start
// straight away (Consumer Contracts Regulations 2013, reg. 36); only consumers have the
// statutory 14-day right to cancel. A customer who is in fact a consumer keeps it
// whatever they chose. Recorded with the document versions and the time, before
// Stripe is called.
export const CUSTOMER_TYPES = ['business', 'consumer'];
export async function recordAcceptance(db, customer, body, now, versions = LEGAL_VERSIONS.off) {
  const type = body?.customer_type;
  if (body?.accept_terms !== true || !CUSTOMER_TYPES.includes(type) || (type === 'consumer' && body?.start_now !== true)) throw customerError('terms_required', 400);
  const id = 'ta_' + crypto.randomUUID();
  await stmt(db, "INSERT INTO terms_acceptances(id,customer_id,context,terms_version,privacy_version,start_now,currency,accepted_at,customer_type) VALUES (?,?,'checkout',?,?,?,?,?,?)",
    id, customer.id, versions.terms, versions.privacy, body.start_now === true ? 1 : 0, typeof body.currency === 'string' ? body.currency.slice(0, 3) : null, now, type).run();
  return id;
}
const PRICE_LABEL = { GBP: '£4.99', USD: 'US$6.99', EUR: '€5.99' };
const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });

// Links each new checkout acceptance to the subscription it produced and queues one
// contract confirmation. Subscriptions without an acceptance (those that existed
// before the terms) get none: nobody is recorded as accepting terms they never saw.
// The 14 days are counted from when the subscription is first seen here, which is
// never earlier than the contract, so the period is never shorter than the law's.
export async function queueContractNotices(db, now) {
  const pending = (await stmt(db, 'SELECT * FROM terms_acceptances WHERE subscription_id IS NULL AND accepted_at>? ORDER BY accepted_at LIMIT 20', ago(now, 2)).all()).results;
  for (const a of pending) {
    const s = await stmt(db, `SELECT * FROM stripe_subscriptions WHERE customer_id=? AND status IN ('trialing','active') AND id NOT IN (SELECT subscription_id FROM terms_acceptances WHERE subscription_id IS NOT NULL)
      AND id NOT IN (SELECT subscription_id FROM billing_notices) ORDER BY checked_at DESC LIMIT 1`, a.customer_id).first();
    if (!s) continue;
    await stmt(db, 'UPDATE terms_acceptances SET subscription_id=? WHERE id=? AND subscription_id IS NULL', s.id, a.id).run();
    const details = { currency: s.currency, price: PRICE_LABEL[s.currency] ?? null, trial_end: s.status === 'trialing' ? s.trial_end : null, period_end: s.period_end, start: now,
      customer_type: a.customer_type, cooling_off_until: a.customer_type === 'business' ? null : plus(now, COOLING_OFF_DAYS), terms_version: a.terms_version, privacy_version: a.privacy_version, accepted_at: a.accepted_at };
    await stmt(db, "INSERT OR IGNORE INTO billing_notices(subscription_id,kind,customer_id,details_json,status,next_at,created_at) VALUES (?,'contract_confirmation',?,?,'pending',?,?)", s.id, a.customer_id, JSON.stringify(details), now, now).run();
  }
}
export async function billingNoticeTick(env, now, { fetcher = fetch } = {}) {
  const db = env.V3_CUSTOMER_DB;
  await queueContractNotices(db, now);
  const due = (await stmt(db, "SELECT n.*, c.email FROM billing_notices n JOIN customers c ON c.id=n.customer_id WHERE n.status='pending' AND n.next_at<=? ORDER BY n.created_at LIMIT 10", now).all()).results;
  let sent = 0;
  for (const n of due) {
    const d = JSON.parse(n.details_json), vars = { ...d, trial_end: d.trial_end && day(d.trial_end), period_end: d.period_end && day(d.period_end), start: day(d.start), cooling_off_until: d.cooling_off_until && day(d.cooling_off_until), accepted_at: d.accepted_at, refund_by: d.refund_by && day(d.refund_by) };
    const r = await sendDirectMail(env, { to: n.email, template: n.kind, vars, now, fetcher, replyTo: BUSINESS.email.hello, footer: 'business' });
    if (['sent', 'held'].includes(r.status)) { await stmt(db, "UPDATE billing_notices SET status='sent',sent_at=?,next_at=NULL WHERE subscription_id=? AND kind=?", now, n.subscription_id, n.kind).run(); sent++; }
    else { const a = n.attempts + 1; await stmt(db, 'UPDATE billing_notices SET attempts=?,next_at=? WHERE subscription_id=? AND kind=?', a, new Date(Date.parse(now) + BACKOFF_MINUTES[Math.min(a, BACKOFF_MINUTES.length) - 1] * 60000).toISOString(), n.subscription_id, n.kind).run();
      await noteCustomerEvent(db, 'billing_notice', r.status, now); }
  }
  return { sent };
}
// The subscription a consumer can still cancel under the 14-day right, if any.
// Business subscriptions have no such right (cancelling renewal is always open).
export async function coolingOff(db, customer, now) {
  const n = await stmt(db, "SELECT n.subscription_id,n.details_json FROM billing_notices n JOIN stripe_subscriptions s ON s.id=n.subscription_id WHERE n.customer_id=? AND n.kind='contract_confirmation' AND s.status IN ('trialing','active') ORDER BY n.created_at DESC LIMIT 1", customer.id).first();
  if (!n) return null;
  const d = JSON.parse(n.details_json);
  if (d.customer_type === 'business' || !d.cooling_off_until) return null;
  const requested = await stmt(db, "SELECT created_at FROM billing_notices WHERE subscription_id=? AND kind='cooling_off_ack'", n.subscription_id).first();
  return { subscription_id: n.subscription_id, until: d.cooling_off_until, eligible: !requested && Date.parse(now) < Date.parse(d.cooling_off_until), requested_at: requested?.created_at ?? null };
}
// One request does everything: stops renewal through the existing cancellation
// (cancel), records a refund case for the administrator (urgent, hello@), and
// queues the customer's acknowledgement. The refund itself is made in Stripe by
// the administrator within 14 days (no new Stripe write path).
export async function coolingOffCancel(env, customer, body, { cancel, now }) {
  const db = env.V3_CUSTOMER_DB, c = await coolingOff(db, customer, now);
  if (!c || !c.eligible) throw customerError('cooling_off_unavailable', 409);
  const billing = await cancel();
  const refund_by = plus(now, 14), details = { subscription_id: c.subscription_id, requested_at: now, refund_by };
  await stmt(db, "INSERT OR IGNORE INTO billing_notices(subscription_id,kind,customer_id,details_json,status,next_at,created_at) VALUES (?,'cooling_off_ack',?,?,'pending',?,?)", c.subscription_id, customer.id, JSON.stringify(details), now, now).run();
  const id = 'FP-' + crypto.randomUUID();
  await stmt(db, "INSERT INTO customer_inbox(id,kind,payload_json,created_at,status,priority,subject_id,notify_next_at) VALUES (?,'cooling_off_cancel',?,?,'open','urgent',?,?)",
    id, JSON.stringify({ summary: `Cancelled within 14 days. Refund any payment in full by ${day(refund_by)} (Stripe dashboard: refund the payment and cancel the subscription now).`, customer_id: customer.id }), now, c.subscription_id, now).run();
  await log(db, id, 'customer', 'cooling_off_cancel', null, now);
  return { billing, cooling_off: { requested_at: now, refund_by } };
}
