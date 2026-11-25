// Data protection requests for FindPitches, without needing to know the database.
//
//   node operations/findpitches-v3/data-request.mjs find      <email>            what we hold (read-only)
//   node operations/findpitches-v3/data-request.mjs export    <email> [--out f]  a JSON copy for the person (read-only)
//   node operations/findpitches-v3/data-request.mjs delete    <email> [--apply]  delete the account (dry run without --apply)
//   node operations/findpitches-v3/data-request.mjs organiser <email> [--apply]  remove an organiser's contact details now
//
// It works on the production customer database through wrangler (read-only unless
// --apply). Records the law requires us to keep are kept: payment and subscription
// references and what was agreed at checkout (then the account row is anonymised
// instead of deleted, so those records still belong to "a deleted account"). Stripe
// keeps its own records: cancel or delete the customer in the Stripe dashboard if asked.
// Exports go to findpitches-private\data-requests\ by default, never into Git.
// See docs/legal/DATA-PROTECTION-REQUESTS.md for the whole procedure.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hash } from '../../platform/findpitches-v3/contract.mjs';

const DB = 'findpitches-v3-customer-production';
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const lit = v => (v == null ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'");

// q(sql) -> rows. Production: wrangler d1 execute --remote --json. Tests: a local database.
export function wranglerQuery(sql) {
  const raw = execFileSync('npx', ['wrangler@4', 'd1', 'execute', DB, '--remote', '--json', '--command', sql], { encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(raw.slice(raw.indexOf('[')))[0].results;
}

export async function find(q, email) {
  if (!EMAIL.test(email)) throw new Error('not an email address');
  const e = email.toLowerCase(), c = q(`SELECT * FROM customers WHERE lower(email)=${lit(e)}`)[0] ?? null, id = c?.id;
  const by = (table, col = 'customer_id') => (id ? q(`SELECT * FROM ${table} WHERE ${col}=${lit(id)}`) : []);
  const emailHash = await hash(e);
  return {
    account: c && { id: c.id, email: c.email, joined: c.created_at, profile: JSON.parse(c.profile_json || '{}') },
    saved_opportunities: by('saved_opportunities').map(r => ({ listing: r.entity_id, saved_at: r.saved_at })),
    alerts: by('customer_alerts').map(r => ({ name: r.name, frequency: r.frequency, created_at: r.created_at })),
    sessions: by('customer_sessions').length,
    sign_in_links: q(`SELECT COUNT(*) AS n FROM login_challenges WHERE lower(email)=${lit(e)}`)[0].n,
    stripe_customer: by('stripe_customers').map(r => ({ stripe_id: r.stripe_id, created_at: r.created_at })),
    subscriptions: by('stripe_subscriptions').map(r => ({ id: r.id, status: r.status, currency: r.currency, period_end: r.period_end, trial_end: r.trial_end, cancel_at_period_end: Boolean(r.cancel_at_period_end) })),
    agreements_at_checkout: by('terms_acceptances').map(r => ({ terms_version: r.terms_version, privacy_version: r.privacy_version, start_now: Boolean(r.start_now), accepted_at: r.accepted_at })),
    messages_and_cases: q(`SELECT id,kind,status,created_at,payload_json FROM customer_inbox WHERE lower(payload_json) LIKE ${lit('%' + e + '%')}`).map(r => ({ id: r.id, kind: r.kind, status: r.status, created_at: r.created_at, content: JSON.parse(r.payload_json || '{}') })),
    organiser_submissions: q(`SELECT id,status,created_at,redacted_at FROM direct_submissions WHERE email_hash=${lit(emailHash)}`),
  };
}

export async function deleteAccount(q, email, { apply = false, now = new Date().toISOString() } = {}) {
  const f = await find(q, email);
  if (!f.account) return { plan: ['no account with that email address'], applied: false, found: f };
  const id = f.account.id, keep = f.stripe_customer.length || f.subscriptions.length || f.agreements_at_checkout.length;
  const steps = [
    [`DELETE FROM customer_sessions WHERE customer_id=${lit(id)}`, 'sign the person out everywhere'],
    [`DELETE FROM login_challenges WHERE lower(email)=${lit(email.toLowerCase())}`, 'delete sign-in links'],
    [`DELETE FROM saved_opportunities WHERE customer_id=${lit(id)}`, 'delete saved opportunities'],
    [`DELETE FROM customer_alerts WHERE customer_id=${lit(id)}`, 'delete alerts'],
    [`DELETE FROM checkout_reservations WHERE customer_id=${lit(id)}`, 'delete checkout reservations'],
    keep
      ? [`UPDATE customers SET email=${lit('deleted+' + id + '@invalid.invalid')}, profile_json='{}' WHERE id=${lit(id)}`, 'anonymise the account (payment and agreement records must be kept, so the row stays without the email address or profile)']
      : [`DELETE FROM customers WHERE id=${lit(id)}`, 'delete the account'],
  ];
  if (apply) for (const [sql] of steps) q(sql);
  return { plan: steps.map(s => s[1]), applied: apply, kept: keep ? ['Stripe references and subscription status', 'what was agreed at checkout'] : [], also: ['messages and cases: resolve or delete them on /ops/inbox', 'Stripe: delete or anonymise the customer in the Stripe dashboard if asked (Stripe keeps records it must)'] };
}

// Removes an organiser's contact details at once, as the 12-month retention job
// would. The listing itself should be withdrawn first on /ops/submissions.
export async function redactOrganiser(q, email, { apply = false, now = new Date().toISOString() } = {}) {
  const subs = q(`SELECT * FROM direct_submissions WHERE email_hash=${lit(await hash(email.toLowerCase()))}`);
  const strip = json => { if (!json) return json; const v = JSON.parse(json); return JSON.stringify({ ...v, enquiry: { name: null, email: null, phone: null, application_url: v.enquiry?.application_url ?? null } }); };
  const stripRecord = json => { if (!json) return json; const v = JSON.parse(json); return JSON.stringify({ ...v, contact: { name: null, email: null, phone: null } }); };
  const plan = subs.map(s => ({ id: s.id, status: s.status, live: ['published', 'approved'].includes(s.status), action: ['published', 'approved'].includes(s.status) ? 'withdraw it on /ops/submissions first, then run this again' : s.redacted_at ? 'already removed' : 'remove contact details' }));
  if (apply) for (const s of subs) {
    if (['published', 'approved'].includes(s.status) || s.redacted_at) continue;
    q(`UPDATE direct_submissions SET contact_json='{"redacted":true}', submitted_json=${lit(strip(s.submitted_json))}, published_json=${lit(strip(s.published_json))}, delivery_record=${lit(stripRecord(s.delivery_record))}, redacted_at=${lit(now)}, updated_at=${lit(now)} WHERE id=${lit(s.id)}`);
    q(`DELETE FROM direct_outbox WHERE submission_id=${lit(s.id)}`);
    q(`INSERT INTO direct_events(submission_id,actor,action,detail,at) VALUES (${lit(s.id)},'admin','contact_details_deleted','data protection request',${lit(now)})`);
  }
  return { plan, applied: apply };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, email] = process.argv.slice(2), apply = process.argv.includes('--apply');
  if (!['find', 'export', 'delete', 'organiser'].includes(cmd) || !EMAIL.test(email ?? '')) { console.log('Usage: data-request.mjs find|export|delete|organiser <email> [--apply] [--out file]'); process.exit(2); }
  if (cmd === 'find') console.log(JSON.stringify(await find(wranglerQuery, email), null, 1));
  if (cmd === 'export') {
    const i = process.argv.indexOf('--out'), out = i > 0 ? process.argv[i + 1] : `C:/Users/ChrisT/findpitches-private/data-requests/${new Date().toISOString().slice(0, 10)}-${(await hash(email.toLowerCase())).slice(0, 8)}.json`;
    fs.mkdirSync(out.replace(/[\\/][^\\/]+$/, ''), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ exported_at: new Date().toISOString(), controller: 'FindPitches (Christopher Charles Tucker)', data: await find(wranglerQuery, email) }, null, 1));
    console.log('Written to ' + out + ' (send it to the person; do not commit it).');
  }
  if (cmd === 'delete') console.log(JSON.stringify(await deleteAccount(wranglerQuery, email, { apply }), null, 1) + (apply ? '' : '\nDry run: add --apply to make these changes.'));
  if (cmd === 'organiser') console.log(JSON.stringify(await redactOrganiser(wranglerQuery, email, { apply }), null, 1) + (apply ? '' : '\nDry run: add --apply to make these changes.'));
}
