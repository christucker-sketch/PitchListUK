// Legal pages: built from docs/legal/ with the business details from business.mjs
// (kept in step), served for the site's state (today's site, or with direct
// submissions live), versioned per state, marked as drafts, never showing review
// notes, placeholders or private addresses, linked from the footer, sign-in,
// pricing, the organiser form and manage page; and a release build refuses to run
// while anything blocks publication.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';
import { LEGAL_VERSIONS, LEGAL_PAGES } from '../../platform/findpitches-v3/legal-versions.mjs';
import { TERMS_VERSION, PRIVACY_VERSION } from '../../platform/findpitches-v3/direct-core.mjs';
import { BUSINESS, ADDRESS_LINE } from '../../platform/findpitches-v3/business.mjs';
import { render, markdown, parse, resolve, blockers } from '../../operations/findpitches-v3/build-legal-pages.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';

const PUBLIC = new URL('../../web/findpitches-v3-web/public/', import.meta.url);
const read = f => fs.readFileSync(new URL(f, PUBLIC), 'utf8');
const ALLOWED_EMAILS = Object.values(BUSINESS.email);

function site(t, { direct = false } = {}) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  return { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com',
    V3_SESSION_SECRET: 'fixture'.repeat(10), V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000',
    CATALOGUE_KV: { get: async () => null }, ASSETS: { fetch: async u => { try { return new Response(read(new URL(u).pathname.slice(1))); } catch { return new Response('', { status: 404 }); } } },
    ...(direct ? { V3_DIRECT_SUBMISSIONS: 'live' } : {}) };
}
const get = async (env, path) => { const r = await worker.fetch(new Request('https://findpitches.com' + path), env); return { status: r.status, html: await r.text() }; };

test('the pages, the version module and the documents are in step, with a version per site state', () => {
  const { files, versionsModule, docs } = render();
  for (const [file, html] of Object.entries(files)) assert.equal(read(file), html, file + ' is out of date: run build-legal-pages.mjs');
  assert.equal(fs.readFileSync(new URL('../../platform/findpitches-v3/legal-versions.mjs', import.meta.url), 'utf8'), versionsModule);
  assert.deepEqual(Object.keys(LEGAL_PAGES.off).sort(), ['/privacy/', '/terms/']);
  assert.deepEqual(Object.keys(LEGAL_PAGES.on).sort(), ['/organiser-privacy/', '/privacy/', '/submission-terms/', '/terms/']);
  for (const d of docs) assert.match(d.meta.version, /^\d+\.\d+(-draft\.\d+)?$/);
  assert.notEqual(LEGAL_VERSIONS.off.privacy, LEGAL_VERSIONS.on.privacy, 'a different text has a different version');
  assert.equal(TERMS_VERSION, LEGAL_VERSIONS.on['submission-terms']); assert.equal(PRIVACY_VERSION, LEGAL_VERSIONS.on['organiser-privacy']);
});

test('today\'s site serves the privacy notice and terms only; with direct submissions live all four are served', async t => {
  const off = site(t), on = site(t, { direct: true });
  for (const [state, env] of [['off', off], ['on', on]]) {
    for (const [path, file] of Object.entries(LEGAL_PAGES[state])) {
      const { status, html } = await get(env, path);
      assert.equal(status, 200, state + ' ' + path);
      assert.ok(html.includes(`data-legal-version="${LEGAL_VERSIONS[state][path.slice(1, -1)]}"`) && read(file).includes('data-page="legal"'), path);
      assert.ok(html.includes(`version ${LEGAL_VERSIONS[state][path.slice(1, -1)]}`), state + ' version on ' + path);
      // A published version carries no draft banner; a draft (the organiser documents until Release B) always does.
      if (/draft/.test(LEGAL_VERSIONS[state][path.slice(1, -1)])) assert.match(html, /Draft for review – not yet in force/, state + ' ' + path);
      else assert.doesNotMatch(html, /Draft for review|not yet in force/, state + ' ' + path + ' is published');
      assert.ok(html.includes(BUSINESS.legal_name) && html.includes(ADDRESS_LINE), 'identity and address on ' + path);
      assert.ok(!/DISCREPANCY|COMPLIANCE-REPORT|<!--|\{\{|TO COMPLETE|to complete:/.test(html), path + ' leaks a note or placeholder');
      for (const m of html.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []) assert.ok(ALLOWED_EMAILS.includes(m), path + ': ' + m);
      for (const other of Object.keys(LEGAL_PAGES[state]).filter(p => p !== path)) assert.ok(html.includes(`href="${other}"`), path + ' links to ' + other);
    }
  }
  for (const path of ['/organiser-privacy/', '/submission-terms/', '/advertise-a-pitch/', '/advertise-a-pitch/submit/']) assert.equal((await get(off, path)).status, 404, path + ' only with Phase 2');
  const offPrivacy = (await get(off, '/privacy/')).html, onPrivacy = (await get(on, '/privacy/')).html;
  assert.ok(!/Turnstile|organiser privacy notice|enquiry details organisers/.test(offPrivacy), 'today\'s notice describes no Phase 2 feature');
  assert.ok(/Turnstile/.test(onPrivacy) && onPrivacy.includes('href="/organiser-privacy/"'));
  assert.ok(!/ICO registration number/.test(offPrivacy), 'no registration number until one exists');
});

test('the Markdown subset, site-state blocks and business details render as intended', () => {
  const html = markdown('## A b\n\n- **One:** x\n  - nested\n- Two\n\n  more text\n\n| H | I |\n|---|---|\n| a | b |\n\n> quoted\n\nSee [the notice](/privacy/) and [[TO COMPLETE: your name]].\n<!-- DISCREPANCY hidden -->\n');
  assert.match(html, /<h2 id="a-b">A b<\/h2>/);
  assert.match(html, /<ul><li><strong>One:<\/strong> x<ul><li>nested<\/li><\/ul><\/li><li>Two<p>more text<\/p><\/li><\/ul>/);
  assert.match(html, /<table><thead><tr><th>H<\/th><th>I<\/th><\/tr><\/thead><tbody><tr><td>a<\/td><td>b<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<blockquote><p>quoted<\/p><\/blockquote>/);
  assert.match(html, /<mark class="todo">\[to complete: your name\]<\/mark>/);
  assert.ok(!html.includes('DISCREPANCY'));
  const src = 'a\n<!-- if:direct -->\nD\n<!-- end:direct -->\n<!-- if:!direct -->\nN\n<!-- end:!direct -->\n<!-- if:ico -->\nI\n<!-- end:ico -->\n{{legal_name}} {{email.hello}}\n';
  assert.equal(resolve(src, { direct: true }), `a\nD\n${BUSINESS.legal_name} ${BUSINESS.email.hello}\n`);
  assert.equal(resolve(src, { direct: false }), `a\nN\n${BUSINESS.legal_name} ${BUSINESS.email.hello}\n`);
  assert.throws(() => parse('no front matter'));
});

test('a release build refuses while anything blocks publication; a check never writes files', () => {
  const script = fileURLToPath(new URL('../../operations/findpitches-v3/build-legal-pages.mjs', import.meta.url));
  const before = read('legal-privacy.html');
  // A draft, an unset effective date, a passage to complete or an unknown token each block publication.
  const sample = blockers('---\nid: x\nversion: 1.0-draft.1\nstatus: draft for review\neffective:\n---\nText [[TO COMPLETE: a name]] {{nope}}\n');
  assert.ok(sample.draft && sample.effective === null && sample.todo.length === 1 && sample.tokens.length === 1);
  const { docs } = render(), blocked = docs.some(d => { const b = blockers(d.source); return b.draft || !b.effective || b.todo.length || b.discrepancies.length || b.tokens.length; });
  const out = execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.equal(read('legal-privacy.html'), before);
  if (blocked) {
    assert.match(out, /Not publishable yet/);
    assert.throws(() => execFileSync(process.execPath, [script, '--release'], { stdio: 'pipe' }), e => /Refusing to build for release/.test(String(e.stdout)));
  } else assert.match(out, /No blockers found in the documents/); // Release B (18 Dec 2026): all four documents published.
  // A live-state text (version_live) shows the date it takes effect (effective_live), not the earlier version's date.
  for (const d of docs.filter(x => x.meta.effective_live)) assert.ok(read(`legal-${d.meta.id}-live.html`).includes(`version ${d.meta.version_live} · effective ${d.meta.effective_live}`), d.meta.id);
});

test('linked from the footer, sign-in, pricing, the organiser form and the manage page; the form separates terms from the privacy notice', () => {
  const shell = read('assets/js/shell.js');
  for (const p of ['/privacy/', '/terms/', '/privacy/#cookies-and-similar-technologies']) assert.ok(shell.includes(`href="${p}"`), 'footer ' + p);
  // The advertising terms exist only with Phase 2, so the link carries its address only then (supplyHref).
  assert.match(shell, /<span class="supply-only">· <a\$\{supplyHref\('\/submission-terms\/'\)\}>Advertising terms<\/a><\/span>/, 'advertising terms only with Phase 2');
  assert.ok(read('legal-privacy.html').includes('id="cookies-and-similar-technologies"'));
  assert.match(read('pricing.html'), /href="\/terms\/"/);
  const form = read('advertise-submit.html');
  assert.match(form, /name="accept_terms" required> I accept the <a href="\/submission-terms\/"/);
  assert.match(form, /href="\/organiser-privacy\/"/);
  assert.ok(!/accept[^<]{0,40}privacy notice<\/label>/i.test(form), 'no tick box for the privacy notice: it is information, not consent');
  assert.match(fs.readFileSync(new URL('../../platform/findpitches-v3/direct-routes.mjs', import.meta.url), 'utf8'), /href=\\?"\/organiser-privacy\/\\?"/);
});
