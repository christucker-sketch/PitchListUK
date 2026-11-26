// Listing pages: "Pro isn't available" only when the plans say so. Runs the real browser scripts
// (locales, i18n, routes, shell, listing page) in a sandbox with a stub API whose plan requests
// the test answers late, answers, fails or answers with no buyable Pro.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { markets } from '../../platform/findpitches-v3/customer-catalogue.mjs';

const source = name => fs.readFileSync(new URL('../../web/findpitches-v3-web/public/assets/js/' + name, import.meta.url), 'utf8');
const SCRIPTS = ['locales.js', 'i18n.js', 'routes.js', 'shell.js'].map(name => [name, source(name)]);
const PAGE = source('pages/opportunity.js');
const ID = 'ent_' + '1'.repeat(32);
const NOT_AVAILABLE = /isn’t available in/;
const UNLOCK = /data-unlock="apply"/;

const pro = (over = {}) => ({ id: 'pro_monthly', name: 'Pro', scope: 'global', currency: 'GBP', price: 5, interval: 'month', trial_days: 7, card_required: true, checkout_enabled: true, ...over });
const free = { id: 'free', name: 'Free', scope: 'global', price: 0 };
const deferred = () => { let resolve, reject; const promise = new Promise((y, n) => { resolve = y; reject = n; }); return { promise, resolve, reject }; };
const listing = (over = {}) => ({
  id: ID, market: 'GB', title: 'Test Christmas Market', type: 'christmas_market', type_label: 'Christmas market',
  dates: { start: '2026-12-12', end: null }, location: { label: 'Maidstone, Kent', region_name: 'Kent', region_id: null, precision: 'place', lat: null, lng: null },
  organiser: { name: null }, access: { locked: true, source_domain_hint: null }, application: { status: 'unknown' },
  checked: { last_checked: '2026-09-20' }, offerings: [], fee: null, similar: [], notes: null,
  canonical_path: `/uk/opportunity/${ID}/`, region_path: [], source_title: null, ...over
});

// The page root keeps its markup as a string; its two Pro parts are found and replaced in it as the DOM would.
function pageRoot() {
  const root = { innerHTML: '' };
  const find = cls => {
    const open = new RegExp(`<div class="${cls}\\b[^>]*>`).exec(root.innerHTML); if (!open) return null;
    const tags = /<div\b|<\/div>/g; tags.lastIndex = open.index; let depth = 0, t;
    while ((t = tags.exec(root.innerHTML))) { depth += t[0] === '</div>' ? -1 : 1; if (!depth) return { start: open.index, open: open[0], end: tags.lastIndex }; }
    throw new Error('unbalanced markup for ' + cls);
  };
  const splice = (from, to, text) => { root.innerHTML = root.innerHTML.slice(0, from) + text + root.innerHTML.slice(to); };
  root.querySelector = selector => {
    const cls = selector.slice(1); if (!find(cls)) return null;
    return {
      set outerHTML(v) { const a = find(cls); splice(a.start, a.end, v); },
      get innerHTML() { const a = find(cls); return root.innerHTML.slice(a.start + a.open.length, a.end - 6); },
      set innerHTML(v) { const a = find(cls); splice(a.start + a.open.length, a.end - 6, v); },
      get hidden() { return / hidden(?=[ >])/.test(find(cls).open); },
      set hidden(v) { const a = find(cls); splice(a.start, a.start + a.open.length, a.open.replace(/ hidden(?=[ >])/, '').replace(/>$/, v ? ' hidden>' : '>')); }
    };
  };
  return root;
}
const part = (html, cls) => { const r = pageRoot(); r.innerHTML = html; const el = r.querySelector('.' + cls); return el && { html: el.innerHTML, hidden: el.hidden }; };

// Anything else the page touches (share button, map, structured data) is an inert stand-in.
const inert = () => new Proxy(function () {}, { get: (_, k) => k === Symbol.toPrimitive ? () => '' : inert(), set: () => true, apply: () => inert() });

async function openListing({ plans, item = listing() }) {
  const P = pageRoot();
  const api = {
    live: true,
    meta: { markets: async () => markets([]), home: null },
    session: { get: async () => ({ signed_in: false, access: { tier: 'free' } }) },
    saved: { ids: async () => [] },
    billing: { plans: ({ market }) => plans(market) },
    opportunities: { get: async () => item },
    analytics: { track() {} },
    feedback: { report: async () => ({}) }
  };
  const document = {
    title: '', body: { dataset: { page: 'opportunity' } }, documentElement: {}, head: inert(),
    querySelector: () => null, querySelectorAll: () => [], getElementById: id => id === 'page' ? P : inert(),
    createElement: () => inert(), createTreeWalker: () => ({ nextNode: () => false }), addEventListener() {}
  };
  const ctx = vm.createContext({
    document, location: { pathname: `/uk/opportunity/${ID}/`, search: '?id=' + ID, origin: 'https://findpitches.com', href: 'https://findpitches.com/uk/opportunity/' + ID + '/' },
    URL, URLSearchParams, Intl, console, setTimeout, clearTimeout, NodeFilter: { SHOW_TEXT: 4 },
    matchMedia: () => ({ matches: false }), addEventListener() {}, navigator: inert(), FP_GEO: {}
  });
  ctx.window = ctx;
  // Same order as opportunity.html: the API is in place before the shell starts.
  for (const [name, code] of SCRIPTS) { if (name === 'shell.js') ctx.FP.api = api; vm.runInContext(code, ctx, { filename: name }); }
  await vm.runInContext(PAGE, ctx, { filename: 'pages/opportunity.js' });
  return { P, FP: ctx.FP, settled: async () => { await ctx.FP.plansReady; await new Promise(r => setImmediate(r)); } };
}

test('delayed plans: the listing shows a neutral Pro line, then the Pro call to action once the plans arrive', async () => {
  const gb = deferred(), us = deferred();
  const page = await openListing({ plans: m => (m === 'GB' ? gb : us).promise });
  assert.equal(page.FP.state.proStatus('GB'), 'loading');
  const box = part(page.P.innerHTML, 'applybox').html;
  assert.match(box, /Where to apply is part of Pro\.<\/b> Everything else on this listing is free\./);
  assert.doesNotMatch(page.P.innerHTML, NOT_AVAILABLE, 'loading is never shown as "not available"');
  assert.doesNotMatch(page.P.innerHTML, UNLOCK);
  assert.equal(part(page.P.innerHTML, 'm-cta').hidden, true, 'the phone call to action waits, hidden');

  gb.resolve([free, pro()]); us.resolve([free, pro({ currency: 'USD' })]);
  await page.settled();
  assert.equal(page.FP.state.proStatus('GB'), 'yes');
  assert.match(part(page.P.innerHTML, 'applybox').html, UNLOCK);
  assert.match(part(page.P.innerHTML, 'applybox').html, /See where to apply/);
  const phone = part(page.P.innerHTML, 'm-cta');
  assert.equal(phone.hidden, false); assert.match(phone.html, UNLOCK);
  assert.doesNotMatch(page.P.innerHTML, NOT_AVAILABLE);
  assert.equal((page.P.innerHTML.match(/class="applybox/g) || []).length, 1, 'redrawn in place, not added');
});

test('plans already answered: the listing renders with the Pro call to action', async () => {
  const page = await openListing({ plans: async () => [free, pro()] });
  await page.settled();
  assert.equal(page.FP.state.proStatus('GB'), 'yes');
  assert.equal(page.FP.state.proIn('GB'), true);
  assert.match(part(page.P.innerHTML, 'applybox').html, UNLOCK);
  assert.match(part(page.P.innerHTML, 'm-cta').html, UNLOCK);
  assert.doesNotMatch(page.P.innerHTML, NOT_AVAILABLE);
});

test('failed plan requests: "couldn’t load" with Try again, never "not available"', async () => {
  const rateLimited = () => Promise.reject(Object.assign(new Error('rate_limited'), { status: 429, code: 'rate_limited' }));
  const page = await openListing({ plans: rateLimited });
  await page.settled();
  assert.equal(page.FP.state.proStatus('GB'), 'failed');
  assert.equal(page.FP.state.proIn('GB'), false, 'nothing that depends on Pro being buyable switches on');
  const box = part(page.P.innerHTML, 'applybox').html;
  assert.match(box, /We couldn’t load the Pro details just now\./);
  assert.match(box, /data-reload>Try again<\/button>/);
  assert.doesNotMatch(page.P.innerHTML, NOT_AVAILABLE);
  assert.doesNotMatch(page.P.innerHTML, UNLOCK);
  assert.equal(part(page.P.innerHTML, 'm-cta').hidden, true);
});

test('one country failing: the global plan from the other answer still settles every country', async () => {
  const page = await openListing({ plans: async m => { if (m === 'GB') throw Object.assign(new Error('rate_limited'), { status: 429 }); return [free, pro({ currency: 'USD' })]; } });
  await page.settled();
  assert.equal(page.FP.state.proStatus('GB'), 'yes');
  assert.equal(page.FP.state.proStatus('CA'), 'yes');
  assert.match(part(page.P.innerHTML, 'applybox').html, UNLOCK);
});

test('genuinely unavailable: the existing "isn’t available" message is kept', async () => {
  // Checkout switched off for the plan: Pro can't be bought anywhere.
  let page = await openListing({ plans: async () => [free, pro({ checkout_enabled: false })] });
  await page.settled();
  assert.equal(page.FP.state.proStatus('GB'), 'no');
  assert.match(part(page.P.innerHTML, 'applybox').html, /Where to apply is part of Pro, which isn’t available in the UK yet\./);
  assert.doesNotMatch(page.P.innerHTML, UNLOCK);
  assert.equal(part(page.P.innerHTML, 'm-cta').hidden, true);

  // Country-priced plans only: a not-yet-open country has none, so it is a real "not available".
  page = await openListing({ plans: async m => [free, pro({ scope: 'market', market: m })], item: listing({ market: 'CA', canonical_path: `/ca/opportunity/${ID}/` }) });
  await page.settled();
  assert.equal(page.FP.state.proStatus('GB'), 'yes');
  assert.equal(page.FP.state.proStatus('CA'), 'no');
  assert.match(part(page.P.innerHTML, 'applybox').html, NOT_AVAILABLE);
});

test('unlocked and finished listings are unaffected', async () => {
  const gb = deferred();
  const page = await openListing({ plans: () => gb.promise, item: listing({ access: { locked: false, application_url: 'https://organiser.example/apply' } }) });
  assert.match(part(page.P.innerHTML, 'applybox').html, /organiser\.example\/apply/);
  assert.doesNotMatch(page.P.innerHTML, /Where to apply is part of Pro/);
  gb.resolve([free, pro()]); await page.settled();
  assert.match(part(page.P.innerHTML, 'applybox').html, /organiser\.example\/apply/);

  const ended = await openListing({ plans: () => new Promise(() => {}), item: listing({ dates: { start: '2026-01-10', end: null }, application: { status: 'ended' } }) });
  assert.equal(part(ended.P.innerHTML, 'm-cta'), null);
});

test('organiser-submitted listings: the same four states, with the contact-details call to action once Pro is known', async () => {
  const organiser = { provenance: 'organiser', details: {} };
  const gb = deferred(), us = deferred();
  const page = await openListing({ plans: m => (m === 'GB' ? gb : us).promise, item: listing(organiser) });
  assert.match(part(page.P.innerHTML, 'applybox').html, /Where to apply is part of Pro\.<\/b> Everything else on this listing is free\./);
  assert.doesNotMatch(page.P.innerHTML, NOT_AVAILABLE);
  gb.resolve([free, pro()]); us.resolve([free, pro()]);
  await page.settled();
  const box = part(page.P.innerHTML, 'applybox').html;
  assert.match(box, /The organiser’s contact details are part of Pro\./);
  assert.match(box, UNLOCK);

  const failed = await openListing({ plans: () => Promise.reject(Object.assign(new Error('rate_limited'), { status: 429 })), item: listing(organiser) });
  await failed.settled();
  assert.match(part(failed.P.innerHTML, 'applybox').html, /data-reload>Try again/);
  assert.doesNotMatch(failed.P.innerHTML, NOT_AVAILABLE);
});

test('the new Pro lines are translated', () => {
  for (const lang of ['de', 'fr']) {
    const ctx = vm.createContext({ location: { pathname: `/lang/${lang}/uk/` }, URL, Intl }); ctx.window = ctx;
    for (const name of ['locales.js', 'i18n.js']) vm.runInContext(source(name), ctx);
    for (const line of ['Everything else on this listing is free.', 'We couldn’t load the Pro details just now.']) assert.notEqual(ctx.FP.i18n.tr(line), line, `${lang}: ${line}`);
  }
});
