// Routes of the direct-submission workflow on the customer site:
//
//   GET  /api/v3/direct/form            form configuration and a signed form-load time
//   POST /api/v3/direct/submissions     a submission (CSRF, Turnstile, honeypot, rate limits)
//   POST /api/v3/events                 anonymous supply-side counters, and anonymous site statistics (customer-analytics.mjs)
//   GET  /ops/analytics                 administrator statistics page (magic-link sign-in + allowlist)
//   GET|POST /advertise-a-pitch/verify/ the organiser confirms their email address
//   GET|POST /advertise-a-pitch/manage/ still available, filled, withdraw
//   GET|POST /ops/submissions[/<id>]    administrator moderation (magic-link sign-in + allowlist + CSRF)
//
// Pages are server-rendered and work without JavaScript. Every value from a
// submission is escaped. GET never changes anything: email scanners open links.
import * as compliance from './customer-compliance.mjs';
import { requireCsrf, readBody, readText, rateLimit, rateLimitSecret, cookies, cookie, csrfValue, customerError, sessionCookie } from './customer-security.mjs';
import { signedCustomer } from './customer-auth.mjs';
import * as analytics from './customer-analytics.mjs';
import { analyticsPage } from './customer-analytics-report.mjs';
import * as core from './direct-core.mjs';
import { REGIONS } from '../../web/findpitches-v3-web/server/catalogue-registry.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUS = { unverified: 'Email not yet confirmed', pending_review: 'Waiting for review', approved: 'Approved, pending publication', published: 'Published (verified live)', rejected: 'Not published',
  withdrawn: 'Withdrawn', filled: 'Filled', unconfirmed: 'Paused: availability not confirmed', archived: 'Archived' };
const DELIVERY = { pending: 'Queued for the catalogue', awaiting_verification: 'Delivered, waiting to appear on the site', live: 'Matches the site', needs_review: 'Possible duplicate: decision needed', failed: 'Delivery failed: action needed' };
const CSS = `.dp{max-width:56rem;display:grid;gap:18px}.dp h1{font-size:clamp(1.6rem,3vw,2.2rem);line-height:1.1}.dp .card{padding:18px 20px}.dp form.inline{display:inline}.dp .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.dp table{width:100%;border-collapse:collapse;font-size:.92rem}.dp td,.dp th{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}.dp .warn{background:#FFF4E5;border:1px solid #F0B46B;border-radius:10px;padding:12px 14px}
.dp .private{background:#F3F0FF;border:1px solid #B7A8F0;border-radius:10px;padding:12px 14px}.dp pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.85rem;background:var(--chalk);padding:10px;border-radius:8px}
.dp label{display:block;font-weight:600;margin:10px 0 4px}.dp input[type=text],.dp input[type=email],.dp input[type=url],.dp input[type=date],.dp textarea,.dp select{width:100%;max-width:40rem}.dp textarea{min-height:6rem}.dp .tabs a{margin-right:12px}`;
const SHELL = '<script src="/assets/js/config.js"></script><script src="/assets/js/locales.js"></script><script src="/assets/js/i18n.js"></script><script src="/assets/js/routes.js"></script><script src="/assets/js/v3-api.js"></script><script src="/assets/js/api.js"></script><script src="/assets/js/shell.js"></script>';
const doc = (title, body, { shell = true } = {}) => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | FindPitches</title><meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/assets/css/fonts.css"><link rel="stylesheet" href="/assets/css/fp.css"><style>${CSS}</style></head><body data-page="advertise">${shell ? '<div id="fp-top"></div>' : ''}<main id="main"><div class="wrap section dp">${body}</div></main>${shell ? '<div id="fp-foot"></div>' + SHELL : ''}</body></html>`;
const sameOrigin = request => request.headers.get('origin') === new URL(request.url).origin;
const form = async request => { const p = new URLSearchParams(await readText(request, 65536)), out = {}; for (const k of new Set(p.keys())) { const all = p.getAll(k); out[k] = all.length > 1 || ['distinct', 'sells'].includes(k) ? all : all[0]; } return out; };
const BOTS = /bot|crawl|spider|slurp|preview|fetch|monitor|headless|python|curl|wget/i;

// Count a view of a supply-side page (not robots). Anonymous: day, page.
export async function countPageView(env, request, path, now) {
  try { if (request.method === 'GET' && !BOTS.test(request.headers.get('user-agent') ?? '')) await core.count(env.V3_CUSTOMER_DB, 'supply_page_view', path, now); } catch { /* measurement never breaks a page */ }
}

export const isDirectPath = p => p === '/ops/inbox' || p.startsWith('/ops/inbox/') || p === '/api/v3/events' || p === '/ops/analytics' || p.startsWith('/api/v3/direct/') || p === '/advertise-a-pitch/verify/' || p === '/advertise-a-pitch/manage/' || p === '/ops/submissions' || p.startsWith('/ops/submissions/');

export async function directRoute(request, env, now, { html, json, fetcher = fetch }) {
  const url = new URL(request.url), p = url.pathname, db = env.V3_CUSTOMER_DB, method = request.method;
  if (p === '/api/v3/events') {
    if (method !== 'POST' || !sameOrigin(request)) throw customerError('not_found', 404);
    await rateLimit(db, 'events/ip/' + (request.headers.get('CF-Connecting-IP') ?? 'local'), { limit: 60, seconds: 60, now , secret: rateLimitSecret(env)});
    const b = await readBody(request), rule = core.CLIENT_EVENTS[b.event], dim = typeof b.dim === 'string' ? b.dim : '';
    if (rule && rule.test(dim)) await core.count(db, b.event, dim, now);
    else if (Object.hasOwn(analytics.EVENTS, b.event)) await analytics.recordBrowserEvent(env, request, b, now, { isAdmin: async r => {
      if (!cookies(r)[sessionCookie]) return false; const c = await signedCustomer(r, db, now); return !!c && analytics.internalEmail(env, c.email); } });
    return json({ ok: true }, 202);
  }
  // Organiser routes need the switch; the administration pages (/ops/…) work either way (cases, reports).
  if (!core.directEnabled(env) && !p.startsWith('/ops/')) throw customerError('not_found', 404);

  if (p === '/api/v3/direct/form' && method === 'GET')
    return json({ enabled: true, form_token: await core.formToken(env, now), turnstile_site_key: env.TURNSTILE_SITE_KEY ?? null, markets: core.marketsForForm(),
      categories: core.CATEGORIES.map(([value, label]) => ({ value, label })), arrangements: core.ARRANGEMENTS.map(([value, label]) => ({ value, label })),
      terms_version: core.TERMS_VERSION, privacy_version: core.PRIVACY_VERSION });
  if (p === '/api/v3/direct/submissions' && method === 'POST') {
    await requireCsrf(request, env);
    const r = await core.createSubmission(env, request, await readBody(request), now, { fetcher });
    return json(r.body, r.status);
  }

  // ---- organiser links
  if (p === '/advertise-a-pitch/verify/') {
    if (method === 'GET') {
      const t = url.searchParams.get('t');
      if (!await core.peekToken(db, t, 'verify', now)) return html(doc('Link expired', `<h1>This link has expired or has already been used</h1><p>If you have already confirmed your email address, there is nothing more to do: we will email you once your listing has been reviewed.</p><p>Otherwise, <a href="/advertise-a-pitch/submit/">submit your listing again</a>.</p>`), 410);
      return html(doc('Confirm your email address', `<h1>Confirm your email address</h1><p>Press the button to confirm your email address and send your listing for review.</p><form method="post"><input type="hidden" name="t" value="${esc(t)}"><button class="btn btn-turf" type="submit">Confirm and send for review</button></form>`));
    }
    if (method === 'POST') {
      if (!sameOrigin(request)) throw customerError('forbidden', 403);
      const r = await core.verifySubmission(env, (await form(request)).t, now, { fetcher });
      if (!r.ok) return html(doc('Link expired', '<h1>This link has expired or has already been used</h1><p>If you have already confirmed, there is nothing more to do.</p>'), 410);
      return html(doc('Thank you', `<h1>Thank you: your listing is with us</h1><p>We review every listing before it is published, usually within two working days. We will email you when it is live.</p><p>Advertising on FindPitches is free. We do not collect pitch fees, deposits or other payments on your behalf.</p><p><a href="/advertise-a-pitch/">Back to advertising on FindPitches</a></p>`));
    }
  }
  if (p === '/advertise-a-pitch/manage/') {
    const t = method === 'GET' ? url.searchParams.get('t') : null;
    if (method === 'GET') {
      const tok = await core.peekToken(db, t, 'manage', now);
      if (!tok) return html(doc('Link expired', `<h1>This link has expired</h1><p>Reply to any email from us and we will help you update your listing.</p>`), 410);
      const sub = (await core.submissionDetail(db, tok.submission_id)).sub, f = core.publicFields(sub), open = ['published', 'approved', 'unconfirmed'].includes(sub.status), url2 = sub.status === 'published' ? core.listingUrl(env, sub) : null;
      const button = (action, label, cls = 'btn-line') => `<form method="post" class="inline"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="action" value="${action}"><button class="btn ${cls}" type="submit">${label}</button></form>`;
      return html(doc('Your listing', `<h1>${esc(f.title)}</h1><p>Status: <b>${esc(STATUS[sub.status] ?? sub.status)}</b>${url2 ? ` · <a href="${esc(url2)}">View it on FindPitches</a>` : ''}</p>` +
        (open ? `<div class="card"><h2>Is the ${esc(f.category === 'market' ? 'stall' : 'pitch')} still available?</h2><div class="row">${button('available', 'Yes, it is still available', 'btn-turf')}${button('filled', 'It has been filled')}${button('withdraw', 'Withdraw the listing')}</div></div>` : '<p>This listing is closed. To advertise again, <a href="/advertise-a-pitch/submit/">submit a new listing</a>.</p>') +
        `<p class="muted">To change the details, reply to any email from us.</p><p class="muted">Your listing is covered by our <a href="/submission-terms/">terms for advertising an opportunity</a>. See the <a href="/organiser-privacy/">organiser privacy notice</a> for how we use your details.</p>`));
    }
    if (method === 'POST') {
      if (!sameOrigin(request)) throw customerError('forbidden', 403);
      const f = await form(request), r = await core.organiserAction(env, f.t, f.action, now, { fetcher });
      if (!r.ok && r.reason === 'invalid_link') return html(doc('Link expired', '<h1>This link has expired</h1><p>Reply to any email from us and we will help.</p>'), 410);
      const msg = !r.ok ? 'This listing is already closed.' : { available: 'Thank you. Your listing stays live, and we will check with you again in a few weeks.', filled: 'Thank you. We have removed the listing: traders will no longer be sent to it.', withdraw: 'Your listing has been withdrawn.' }[f.action];
      return html(doc('Thank you', `<h1>${esc(msg)}</h1><p><a href="/advertise-a-pitch/">Advertise another pitch</a></p>`));
    }
  }

  // ---- administration
  if (p === '/ops/submissions' || p.startsWith('/ops/submissions/') || p === '/ops/inbox' || p.startsWith('/ops/inbox/') || p === '/ops/analytics') {
    const who = await core.adminOf(request, env, now);
    // The normal FindPitches sign-in (an emailed one-time link, no password). Signing in from this page brings
    // the administrator straight back here. No subscription is needed or created: access is the allowlist only.
    if (!who.signed_in) return html(doc('Sign in', `<h1>Sign in to review submissions</h1><p>Use <b>Sign in</b> at the top of this page and enter your email address. We will email you a one-time link that brings you back here.</p><p class="muted">This page is for FindPitches administrators. It does not need a subscription.</p>`, { shell: true }), 401);
    if (!who.admin) return html(doc('Not available', '<h1>This page is for FindPitches administrators</h1>', { shell: false }), 403);
    const actor = 'admin:' + who.email;
    const existing = cookies(request).fp_csrf, csrf = existing && existing.length === 129 ? existing : await csrfValue(env);
    const extra = existing === csrf ? {} : { 'Set-Cookie': cookie('fp_csrf', csrf, 604800, false) };
    const page = (title, body, status = 200) => html(doc(title, body, { shell: false }), status, extra);
    const hidden = `<input type="hidden" name="csrf" value="${esc(csrf)}">`;
    if (p === '/ops/analytics') { if (method !== 'GET') throw customerError('not_found', 404); return page('Statistics', await analyticsPage(env, now, new URL(request.url).searchParams)); }
    if (p === '/ops/inbox' || p.startsWith('/ops/inbox/')) return inboxAdmin({ request, env, now, method, p, actor, page, hidden, extra });
    if (method === 'POST') {
      const f = await form(request);
      if (!await core.formCsrfOk(request, env, f)) throw customerError('csrf_failed', 403);
      const id = p.split('/')[3] ?? null;
      let r;
      if (!id) {
        if (f.action === 'republish_all') r = { ok: true, result: await core.republishAll(env, actor, now) };
        else if (f.action === 'reconcile' || f.action === 'reconcile_repair') r = { ok: true, result: await core.reconcile(env, now, { repair: f.action === 'reconcile_repair', actor }) };
        else r = { ok: false, error: 'unknown_action' };
        return page('Result', `<h1>${esc(f.action)}</h1><pre>${esc(JSON.stringify(r, null, 1))}</pre><p><a href="/ops/submissions">Back to submissions</a></p>`);
      }
      const action = f.action;
      if (action === 'save') r = await core.adminSave(env, id, f, actor, now);
      else if (action === 'approve') r = await core.adminApprove(env, id, { takeover: [].concat(f.takeover ?? []).find(v => v && v !== 'none') ?? null, distinct: [].concat(f.distinct ?? []), acceptText: f.accept_text === 'on', checked: f.checked === 'on' }, actor, now);
      else if (action === 'confirm') r = await core.adminConfirm(env, id, actor, now);
      else if (action === 'reject') r = await core.adminReject(env, id, { reason: f.reason ?? '', notify: f.notify === 'on' }, actor, now, { fetcher });
      else if (action === 'withdraw' || action === 'filled') r = await core.adminClose(env, id, action === 'filled' ? 'filled' : 'withdrawn', actor, now);
      else if (action === 'retry') r = await core.adminRetry(env, id, actor, now);
      else if (action === 'resend_verification') r = await core.adminResendVerification(env, id, actor, now, { fetcher });
      else r = { ok: false, error: 'unknown_action' };
      return html('', 303, { ...extra, Location: '/ops/submissions/' + encodeURIComponent(id) + '?result=' + encodeURIComponent(r.ok ? 'ok:' + action : (r.error ?? 'failed') + (r.flags ? ':' + r.flags.map(x => x.field + ' ' + x.kind).join(', ') : '') + (r.fields ? ':' + Object.values(r.fields).join('; ') : '')) });
    }
    if (method !== 'GET') throw customerError('not_found', 404);
    const id = p.split('/')[3];
    if (!id) {
      const view = url.searchParams.get('view') ?? 'review', rows = await core.listSubmissions(db, view), fun = await core.funnel(db, now, 30);
      const tabs = ['review', 'publishing', 'live', 'paused', 'closed', 'unverified'].map(v => v === view ? `<b>${v}</b>` : `<a href="?view=${v}">${v}</a>`).join(' · ');
      return page('Submissions', `<h1>Direct submissions</h1><p class="tabs">${tabs} · <a href="/ops/inbox">Inbox</a></p>
        <table><tr><th>Submitted</th><th>Title</th><th>Market</th><th>Status</th><th>Catalogue</th><th>Warnings</th></tr>${rows.map(r => { const f = JSON.parse(r.published_json ?? r.submitted_json), w = JSON.parse(r.flags_json);
          return `<tr><td>${esc(r.created_at.slice(0, 16).replace('T', ' '))}</td><td><a href="/ops/submissions/${esc(r.id)}">${esc(f.title)}</a><br><small>${esc(f.organisation)}</small></td><td>${esc(r.market)}</td><td>${esc(STATUS[r.status] ?? r.status)}</td><td>${esc(DELIVERY[r.delivery_state] ?? '–')}${r.delivery_attempts >= 3 ? ' (failing)' : ''}</td><td>${w.length ? '⚠ ' + w.length : ''}</td></tr>`; }).join('') || '<tr><td colspan="6">Nothing here.</td></tr>'}</table>
        <div class="card"><h2>Last 30 days</h2><pre>${esc(JSON.stringify(fun, null, 1))}</pre></div>
        <div class="card"><h2>After a catalogue rollback</h2><p>Check that the catalogue and the site match every submission, and deliver any that do not again. <b>Republish all</b> delivers every direct listing again under a new revision.</p>
        <div class="row"><form method="post" class="inline">${hidden}<input type="hidden" name="action" value="reconcile"><button class="btn btn-line" type="submit">Check (no changes)</button></form>
        <form method="post" class="inline">${hidden}<input type="hidden" name="action" value="reconcile_repair"><button class="btn btn-line" type="submit">Check and repair mismatches</button></form>
        <form method="post" class="inline">${hidden}<input type="hidden" name="action" value="republish_all"><button class="btn btn-line" type="submit">Republish all</button></form></div></div>`);
    }
    const d = await core.submissionDetail(db, id);
    if (!d) return page('Not found', '<h1>No such submission</h1>', 404);
    const { sub, events, outbox } = d, f = core.publicFields(sub), original = JSON.parse(sub.submitted_json), contact = JSON.parse(sub.contact_json), consent = JSON.parse(sub.consent_json);
    const flags = core.contactExposure(f), result = url.searchParams.get('result');
    const reviewable = sub.status === 'pending_review' || (sub.status === 'approved' && ['needs_review', 'failed'].includes(sub.delivery_state));
    let candidates = [];
    if (reviewable) { const c = sub.delivery_state === 'needs_review' && sub.delivery_detail ? { candidates: JSON.parse(sub.delivery_detail) } : await core.candidatesFor(env, sub, now); candidates = c.candidates ?? []; if (c.error) candidates.error = c.error; }
    const field = (name, label, value, type = 'text') => `<label for="f_${name}">${esc(label)}</label>` + (type === 'textarea' ? `<textarea id="f_${name}" name="${name}">${esc(value)}</textarea>` : `<input id="f_${name}" type="${type}" name="${name}" value="${esc(value)}">`);
    const select = (name, label, value, options) => `<label for="f_${name}">${esc(label)}</label><select id="f_${name}" name="${name}">${options.map(([v, l]) => `<option value="${esc(v)}"${v === (value ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const yna = [['', 'Not stated'], ['yes', 'Yes'], ['no', 'No'], ['ask', 'Ask the organiser']];
    const actionForm = (action, label, inner = '', cls = 'btn-line') => `<form method="post" class="inline">${hidden}<input type="hidden" name="action" value="${action}">${inner}<button class="btn ${cls}" type="submit">${esc(label)}</button></form>`;
    const listing = sub.listing_id ? core.listingUrl(env, sub) : null, inbox = core.inboxOf(sub);
    const regionList = `<datalist id="regions">${Object.values(REGIONS[sub.market] ?? {}).map(r => `<option value="${esc(r.name)}">`).join('')}</datalist>`;
    return page(f.title || 'Draft listing', `<p><a href="/ops/submissions">← All submissions</a></p><h1>${esc(f.title || 'Draft listing')}</h1>
      ${result ? `<p class="${result.startsWith('ok:') ? '' : 'warn'}">${esc(result)}</p>` : ''}
      ${inbox ? `<div class="warn"><b>From an organiser enquiry (old form):</b> <a href="/ops/inbox/${esc(inbox.inbox_id)}">inbox case ${esc(inbox.inbox_id)}</a>. The organiser has not accepted the submission terms or confirmed their email address. Check every field against the organiser’s own page, complete and <b>save</b> the version below, then approve. Nothing is emailed to the organiser from here: reply to them yourself.${sub.published_json ? '' : ' <b>Not yet saved.</b>'}</div>` : ''}
      <p><b>${esc(STATUS[sub.status] ?? sub.status)}</b> · ${esc(sub.market)} · submitted ${esc(sub.created_at.slice(0, 16).replace('T', ' '))}${sub.delivery_state ? ` · catalogue: ${esc(DELIVERY[sub.delivery_state])}${sub.delivery_attempts >= 3 ? ' (failing, ' + sub.delivery_attempts + ' attempts)' : ''}${sub.delivery_detail && sub.delivery_state !== 'needs_review' ? ' – ' + esc(sub.delivery_detail) : ''}` : ''}</p>
      ${listing ? `<p>Listing: <a href="${esc(listing)}">${esc(listing)}</a>${sub.takeover ? ' (takes over an existing listing, keeping its URL)' : ''}${sub.status === 'approved' ? ' – <b>not live until verified on the site</b>' : ''}</p>` : ''}
      ${flags.length ? `<div class="warn"><b>Contact details may be in public text.</b> These fields are shown to everyone, not just subscribers: ${esc(flags.map(x => x.field + ' (' + x.kind.replace('_', ' ') + ')').join(', '))}. Edit them out below, or tick “accept” when approving if they are intended.</div>` : ''}
      ${reviewable ? `<div class="card"><h2>Review</h2>${candidates.error ? `<p class="warn">Duplicate check unavailable: ${esc(candidates.error)}</p>` : ''}
        ${candidates.length ? `<p>Listings that may be the same opportunity. Take one over to keep its URL, or confirm they are different.</p><table><tr><th>Take over</th><th>Different</th><th>Listing</th><th>Match</th></tr>${candidates.map(c => `<tr><td><input form="approve" type="radio" name="takeover" value="${esc(c.id)}"></td><td><input form="approve" type="checkbox" name="distinct" value="${esc(c.id)}"></td><td>${esc(c.title)}<br><small>${esc([c.organiser, c.location, c.origin, c.status].filter(Boolean).join(' · '))} · ${esc(c.id)}</small></td><td>${esc(c.level)}: ${esc(c.reasons.join(', '))}</td></tr>`).join('')}</table>` : '<p>No likely duplicates found.</p>'}
        <form method="post" id="approve">${hidden}<input type="hidden" name="action" value="approve"><input type="hidden" name="takeover" value="none">
        ${flags.length ? '<label><input type="checkbox" name="accept_text"> I accept the public text as it is</label>' : ''}${inbox ? `<label><input type="checkbox" name="checked" required> I have checked this listing against the organiser’s own page</label>${sub.published_json ? '' : '<p class="muted">Save the checked version below first.</p>'}` : ''}<button class="btn btn-turf" type="submit">Approve and publish</button></form>
        <form method="post">${hidden}<input type="hidden" name="action" value="reject"><label for="reason">Reason (optional)</label><input id="reason" type="text" name="reason">${inbox ? '' : '<label><input type="checkbox" name="notify"> Email the organiser</label>'}<button class="btn btn-line" type="submit">${inbox ? 'Do not publish' : 'Reject'}</button></form></div>` : ''}
      <div class="row">${inbox && ['published', 'approved'].includes(sub.status) ? actionForm('confirm', 'Confirm still available') : ''}${['published', 'approved', 'unconfirmed'].includes(sub.status) ? actionForm('withdraw', 'Withdraw listing') + actionForm('filled', 'Mark as filled') : ''}${sub.delivery_record && ['failed', 'pending', 'awaiting_verification'].includes(sub.delivery_state) ? actionForm('retry', 'Retry delivery now') : ''}${sub.status === 'unverified' ? actionForm('resend_verification', 'Resend verification email') : ''}</div>
      <details class="card"${['pending_review', 'published'].includes(sub.status) ? ' open' : ''}><summary><b>Edit the published version</b> (the original stays below)</summary><form method="post">${hidden}<input type="hidden" name="action" value="save">
        ${field('organisation', 'Organiser name (public)', f.organisation)}${field('title', 'Title (public)', f.title)}${field('description', 'Description (public)', f.description, 'textarea')}
        ${select('category', 'Kind of opportunity', f.category, core.CATEGORIES)}${select('arrangement', 'How long it runs', f.arrangement, core.ARRANGEMENTS)}
        ${field('address', 'Address', f.address)}${field('town', 'Town or city', f.town)}${field('region', 'Region / county / state', f.region).replace('<input ', '<input list="regions" ')}${regionList}${field('postcode', sub.market === 'US' ? 'ZIP Code' : 'Postcode', f.postcode)}
        <label><input type="checkbox" name="show_address" value="yes"${f.show_address ? ' checked' : ''}> Show the street address and postcode publicly</label>
        ${field('event_start', 'First trading day', f.event_start, 'date')}${field('event_end', 'Last trading day', f.event_end, 'date')}${field('application_deadline', 'Application deadline', f.application_deadline, 'date')}
        ${field('rent_text', 'Pitch fee or terms (public)', f.rent_text)}<label><input type="checkbox" name="free_pitch"${f.free_pitch ? ' checked' : ''}> Free pitch</label>
        ${field('trading', 'Trading days and hours (public)', f.trading, 'textarea')}${field('busiest_times', 'Busiest times (public)', f.busiest_times)}
        ${select('electricity', 'Electricity', f.electricity, yna)}${select('water', 'Water', f.water, yna)}${select('toilets', 'Toilets', f.toilets, [...yna, ['arranged', 'Can be arranged']])}
        ${field('facilities_other', 'Other facilities (public)', f.facilities_other, 'textarea')}${field('requirements', 'Requirements (public)', f.requirements, 'textarea')}${field('trader_types', 'Traders wanted (public)', f.trader_types, 'textarea')}
        <fieldset><legend>Sells</legend>${[['food', 'Food and drink'], ['craft', 'Crafts and makers'], ['market', 'Produce'], ['general', 'General retail']].map(([v, l]) => `<label><input type="checkbox" name="sells" value="${v}"${(f.sells ?? []).includes(v) ? ' checked' : ''}> ${l}</label>`).join('')}</fieldset>
        ${field('website', 'Organiser website (shown to subscribers)', f.website, 'url')}
        <h3>Enquiry route (shown to FindPitches subscribers only)</h3>${field('enquiry_name', 'Contact name', f.enquiry?.name)}${field('enquiry_email', 'Email', f.enquiry?.email, 'email')}${field('enquiry_phone', 'Phone', f.enquiry?.phone)}${field('enquiry_url', 'Application or enquiry page', f.enquiry?.application_url, 'url')}
        <p><button class="btn btn-turf" type="submit">Save${sub.status === 'published' ? ' and republish' : ''}</button></p></form></details>
      <div class="private"><b>PRIVATE: administrative contact, never published</b><br>${esc(contact.name)} · ${esc(contact.email)}${contact.phone ? ' · ' + esc(contact.phone) : ''}<br><small>${inbox ? `Old-form enquiry received ${esc(String(consent.received_at ?? '').slice(0, 16).replace('T', ' '))}: no submission terms accepted, email address not confirmed. Use these details only to reply to the organiser.` : `Consent: authorised to advertise ${consent.authorised ? 'yes' : 'no'}; terms ${esc(consent.terms_version)}; privacy ${esc(consent.privacy_version)}; ${esc(consent.accepted_at)}`}</small></div>
      <details class="card"><summary><b>Original submission</b></summary><pre>${esc(JSON.stringify(original, null, 1))}</pre></details>
      <div class="card"><h2>History</h2><table>${events.map(e => `<tr><td>${esc(e.at.slice(0, 19).replace('T', ' '))}</td><td>${esc(e.actor)}</td><td>${esc(e.action)}</td><td>${esc(e.detail)}</td></tr>`).join('')}</table></div>
      <div class="card"><h2>Emails</h2>${outbox.length ? outbox.map(m => `<details><summary>${esc(m.created_at.slice(0, 16).replace('T', ' '))} · ${esc(m.template)} · ${esc(m.status)}${m.detail ? ' (' + esc(m.detail) + ')' : ''}${m.recipient ? ' · to ' + esc(m.recipient) : ''}</summary>${m.body_text ? `<pre>${esc(m.subject)}\n\n${esc(m.body_text)}</pre>` : ''}</details>`).join('') : '<p>None.</p>'}</div>`);
  }
  throw customerError('not_found', 404);
}

// ---- inbox cases (D15): listing reports, complaints, enquiries and 14-day cancellations.
// Same sign-in, allowlist, CSRF and page frame as the submissions pages.
const when = iso => (iso ? esc(String(iso).slice(0, 16).replace('T', ' ')) : '–');
async function inboxAdmin({ request, env, now, method, p, actor, page, hidden, extra }) {
  const db = env.V3_CUSTOMER_DB, id = p.split('/')[3] || null;
  if (method === 'POST') {
    const f = await form(request);
    if (!await core.formCsrfOk(request, env, f)) throw customerError('csrf_failed', 403);
    const go = to => new Response('', { status: 303, headers: { Location: to, 'Cache-Control': 'private, no-store', ...extra } });
    if (!id && f.action === 'record') return go('/ops/inbox/' + (await compliance.recordCase(env, { kind: f.kind, subject_id: f.subject_id, summary: f.summary, contact: f.contact, priority: f.priority }, actor, now)).id);
    // An organiser enquiry becomes a draft listing in the submissions workflow (checked, saved and approved there).
    if (id && f.action === 'create_listing') {
      const r = await core.createFromInbox(env, id, actor, now);
      if (!r.ok) return page('Not possible', `<h1>A listing can’t be created from this case</h1><p>${esc(r.error)}</p><p><a href="/ops/inbox/${esc(id)}">Back to the case</a></p>`, 400);
      return go('/ops/submissions/' + r.id);
    }
    if (id) { await compliance.caseAction(env, id, f.action, f.note, actor, now); return go('/ops/inbox/' + id); }
    throw customerError('validation');
  }
  const nav = '<p class="tabs"><a href="/ops/submissions">Submissions</a> · <b>Inbox</b></p>';
  if (!id) {
    const l = await compliance.listInbox(db);
    const rows = l.open.map(r => `<tr><td>${r.priority === 'urgent' ? '<b>URGENT</b>' : ''}</td><td>${when(r.created_at)}</td><td><a href="/ops/inbox/${esc(r.id)}">${esc(compliance.INBOX_KINDS[r.kind] ?? r.kind)}</a></td><td>${esc(r.subject_id ?? '')}</td><td>${esc(r.status)}</td><td>${r.notified_at ? 'emailed ' + when(r.notified_at) : r.notify_attempts ? `not yet (${r.notify_attempts} tries)` : 'not needed'}</td></tr>`).join('');
    const done = l.resolved.map(r => `<li><a href="/ops/inbox/${esc(r.id)}">${esc(compliance.INBOX_KINDS[r.kind] ?? r.kind)}</a> ${esc(r.subject_id ?? '')}, resolved ${when(r.resolved_at)}: ${esc((r.resolution ?? '').slice(0, 120))}</li>`).join('');
    return page('Inbox', `<h1>Inbox</h1>${nav}<p>${l.open.length} open · ${l.waiting} launch requests waiting</p>
      ${rows ? `<table><tr><th></th><th>Received</th><th>Type</th><th>About</th><th>Status</th><th>Email to you</th></tr>${rows}</table>` : '<p>Nothing open.</p>'}
      <div class="card"><h2>Record a complaint or case</h2><form method="post">${hidden}<input type="hidden" name="action" value="record">
        <label>Type</label><select name="kind"><option value="complaint">Complaint (about us, a decision or a listing)</option><option value="listing_report">Listing report (received by email)</option><option value="partnership_enquiry">Enquiry</option></select>
        <label>Listing id (ent_…), if any</label><input type="text" name="subject_id"><label>Summary</label><textarea name="summary" required></textarea>
        <label>Their contact (email), if they want a reply</label><input type="text" name="contact"><label><input type="checkbox" name="priority" value="urgent"> Urgent (possible fraud or unlawful content)</label>
        <p><button class="btn btn-turf" type="submit">Record</button></p></form></div>
      ${done ? `<h2>Recently resolved</h2><ul>${done}</ul>` : ''}`);
  }
  const d = await compliance.caseDetail(db, id);
  if (!d) return page('Not found', '<h1>No such case</h1>', 404);
  const r = d.row, fields = Object.entries(d.payload).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(k === 'reason' ? compliance.REPORT_REASONS[v] ?? v : v)}</td></tr>`).join('');
  const act = (a, label, cls = 'btn-line') => `<button class="btn ${cls}" type="submit" name="action" value="${a}">${label}</button> `;
  const draft = r.kind === 'organiser_submission' ? await core.inboxDraft(db, id) : null;
  const listingCard = r.kind !== 'organiser_submission' ? '' : draft
    ? `<div class="card"><h2>Listing</h2><p><a href="/ops/submissions/${esc(draft.id)}">${esc(core.publicFields(draft).title || 'Draft listing')}</a>: ${esc({ pending_review: 'draft, waiting for your check', approved: 'approved, publishing', published: 'published', rejected: 'not published', withdrawn: 'withdrawn', filled: 'filled', archived: 'archived' }[draft.status] ?? draft.status)}</p></div>`
    : `<div class="card"><h2>Create a listing from this enquiry</h2><p>Opens a draft, filled in from the enquiry, in the submissions workflow. Check and complete it against the organiser’s own page, save, then approve. Nothing is published until you approve, and nothing is emailed to the organiser.</p><form method="post">${hidden}<button class="btn btn-turf" type="submit" name="action" value="create_listing">Create listing</button></form></div>`;
  const urgentHelp = r.subject_id && /^ent_/.test(r.subject_id) ? (d.direct ? `<p>This listing was submitted by its organiser: <a href="/ops/submissions/${esc(d.direct.id)}">open the submission</a> (status ${esc(d.direct.status)}) to withdraw or edit it now.</p>`
    : `<p>This is a discovered listing. To take it down at once, reject it in the catalogue (it stays withdrawn whatever is delivered later), then rebuild the snapshot or wait for the next run:<br><code>CATALOGUE_URL=&lt;catalogue&gt; CATALOGUE_OPERATOR_TOKEN=… node operations/findpitches-catalogue/apply-review.mjs --file &lt;csv: id,decision = ${esc(r.subject_id)},reject&gt; --apply</code></p>`) : '';
  return page(compliance.INBOX_KINDS[r.kind] ?? 'Case', `<h1>${esc(compliance.INBOX_KINDS[r.kind] ?? r.kind)}${r.priority === 'urgent' ? ' (urgent)' : ''}</h1>${nav}
    <p>Received ${when(r.created_at)} · status <b>${esc(r.status)}</b>${r.subject_id ? ` · about ${/^ent_/.test(r.subject_id) ? `<a href="/opportunity.html?id=${esc(r.subject_id)}">${esc(r.subject_id)}</a>` : esc(r.subject_id)}` : ''} · ${esc(r.id)}</p>
    ${fields ? `<table>${fields}</table>` : ''}${urgentHelp}${listingCard}${r.resolution ? `<p><b>Resolution:</b> ${esc(r.resolution)}</p>` : ''}
    <form method="post">${hidden}<label>Note (required to resolve)</label><textarea name="note"></textarea><p>${act('note', 'Add note')}${r.status !== 'investigating' && r.status !== 'resolved' ? act('investigate', 'Investigating') : ''}${r.status !== 'resolved' ? act('resolve', 'Resolve', 'btn-turf') : act('reopen', 'Reopen')}${r.priority !== 'urgent' ? act('urgent', 'Mark urgent') : ''}</p></form>
    <h2>History</h2><ul>${d.events.map(e => `<li>${when(e.at)} ${esc(e.actor)}: ${esc(e.action)}${e.detail ? ' – ' + esc(e.detail) : ''}</li>`).join('')}</ul>`);
}
