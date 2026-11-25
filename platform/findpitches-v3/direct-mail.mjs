// Emails of the direct-submission workflow: templates and delivery.
//
// Delivery modes (V3_DIRECT_MAIL):
//   outbox  (default)  nothing is sent; the message is held in direct_outbox for
//                      an administrator to read. Staging always runs this way.
//   send               sent through the existing SMTP2GO account. Outside
//                      production only to recipients in V3_DIRECT_MAIL_ALLOW.
// In production only the template, status and a hash of the recipient are kept.
import { stmt } from './customer-security.mjs';
import { hash } from './contract.mjs';

const production = env => env.V3_CUSTOMER_MODE === 'production_public';
const site = env => (env.V3_PUBLIC_ORIGIN || 'https://findpitches.com').replace(/\/$/, '');
const FOOTER = '\n\n—\nFindPitches · https://findpitches.com\nFindPitches does not collect pitch fees, deposits or other payments on behalf of organisers.';

// Every template returns {subject, text}. Values are inserted as plain text.
export const TEMPLATES = {
  verify: v => ({ subject: 'Confirm your listing on FindPitches', text:
`Hello ${v.name},

Thank you for advertising "${v.title}" on FindPitches. Please confirm your email address so we can review your listing:

${v.link}

The link works once and expires in 24 hours. If you did not submit this listing, ignore this email and nothing will be published.` }),
  admin_new: v => ({ subject: `New listing to review (${v.market})`, text:
`A verified submission is waiting for review:

"${v.title}" (${v.market})${v.flags ? '\nWarnings: ' + v.flags : ''}

Review it: ${v.link}` }),
  live: v => ({ subject: 'Your listing is live on FindPitches', text:
`Hello ${v.name},

"${v.title}" is now live on FindPitches:

${v.url}

We will email you every few weeks to check the pitch is still available. When it is filled, or you want to withdraw it, use this link at any time:

${v.manage}

Advertising on FindPitches is free. Your enquiry details are shown to FindPitches subscribers so that traders can contact you directly.` }),
  rejected: v => ({ subject: 'About your FindPitches listing', text:
`Hello ${v.name},

Thank you for submitting "${v.title}". We are not able to publish it on FindPitches${v.reason ? ' because ' + v.reason : ''}.

If you have any questions, reply to this email.` }),
  confirm: v => ({ subject: 'Is your pitch still available?', text:
`Hello ${v.name},

Is "${v.title}" still available? Please let us know:

${v.manage}

The page lets you confirm it is still available, tell us it has been filled, or withdraw it. If we do not hear from you, we will pause the listing so traders are not sent to a pitch that is no longer free.` }),
  reminder: v => ({ subject: 'Reminder: is your pitch still available?', text:
`Hello ${v.name},

A quick reminder to confirm whether "${v.title}" is still available:

${v.manage}

If we do not hear from you within ${v.grace_days} days, we will pause the listing. You can bring it back at any time from the same link.` }),
  paused: v => ({ subject: 'We have paused your FindPitches listing', text:
`Hello ${v.name},

We have not been able to confirm that "${v.title}" is still available, so it is no longer shown to traders.

If it is still available, bring it back here within ${v.revive_days} days:

${v.manage}` }),
  admin_filled: v => ({ subject: `Organiser reported a listing ${v.what}`, text:
`"${v.title}" (${v.market}) was reported ${v.what} by its organiser.

Details: ${v.link}` }),
};

function allowed(env, to) {
  if (production(env)) return true;
  const list = String(env.V3_DIRECT_MAIL_ALLOW ?? '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return list.some(a => (a.startsWith('@') ? to.endsWith(a) : to === a));
}

// Never throws: a failed email is recorded, the workflow carries on.
export async function sendDirectMail(env, { to, template, vars, submissionId = null, now = new Date().toISOString(), fetcher = fetch }) {
  const db = env.V3_CUSTOMER_DB, recipient = String(to ?? '').trim().toLowerCase();
  const { subject, text } = TEMPLATES[template]({ ...vars, site: site(env) });
  const body = text + FOOTER, mode = env.V3_DIRECT_MAIL === 'send' ? 'send' : 'outbox';
  const record = async (status, detail = null) => {
    const keep = !production(env);
    await stmt(db, 'INSERT INTO direct_outbox(submission_id,template,recipient_hash,recipient,subject,body_text,status,detail,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      submissionId, template, await hash(recipient), keep ? recipient : null, keep ? subject : null, keep ? body : null, status, detail, now).run();
    return { status };
  };
  try {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return await record('failed', 'invalid_recipient');
    if (mode === 'outbox') return await record('held');
    if (!allowed(env, recipient)) return await record('blocked', 'recipient_not_allowed_outside_production');
    if (!env.V3_EMAIL_API_KEY || !env.V3_EMAIL_FROM) return await record('failed', 'mail_not_configured');
    // The SMTP2GO account (1,000 emails a month, 25 November 2026) also sends
    // subscribers' sign-in links. This workflow stops below a monthly cap so it
    // can never use them up; anything held back is retried next month.
    const cap = Number(env.V3_DIRECT_MAIL_MONTHLY_CAP ?? 700);
    const used = (await stmt(db, "SELECT COUNT(*) AS n FROM direct_outbox WHERE status='sent' AND created_at>=?", now.slice(0, 7) + '-01').first()).n;
    if (!(used < cap)) return await record('blocked', 'monthly_cap');
    const response = await fetcher('https://api.smtp2go.com/v3/email/send', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: env.V3_EMAIL_API_KEY, sender: env.V3_EMAIL_FROM, to: [recipient], subject, text_body: body,
        ...(env.V3_DIRECT_REPLY_TO ? { custom_headers: [{ header: 'Reply-To', value: env.V3_DIRECT_REPLY_TO }] } : {}) }), signal: AbortSignal.timeout(20000) });
    const result = await response.json().catch(() => ({}));
    return await record(response.ok && result.data?.succeeded === 1 ? 'sent' : 'failed', response.ok ? null : 'http_' + response.status);
  } catch (error) {
    try { return await record('failed', error?.name === 'TimeoutError' ? 'timeout' : 'error'); } catch { return { status: 'failed' }; }
  }
}
