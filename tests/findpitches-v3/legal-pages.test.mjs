// Legal pages: built from docs/legal/ (and kept in step with them), served in
// the site's design with a version and a visible draft notice, internal review
// notes never shown, linked from the footer, sign-in, pricing, the organiser
// form and the organiser's manage page; the form separates accepting the terms
// from reading the privacy notice and records the versions it showed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';
import { LEGAL_VERSIONS, LEGAL_PAGES } from '../../platform/findpitches-v3/legal-versions.mjs';
import { TERMS_VERSION, PRIVACY_VERSION } from '../../platform/findpitches-v3/direct-core.mjs';
import { render, markdown, parse } from '../../operations/findpitches-v3/build-legal-pages.mjs';
import { openLocalD1 } from '../../operations/findpitches-v3/local-d1.mjs';

const PUBLIC = new URL('../../web/findpitches-v3-web/public/', import.meta.url);
const read = f => fs.readFileSync(new URL(f, PUBLIC), 'utf8');

function site(t) {
  const db = openLocalD1(':memory:', { migrationsDirectory: new URL('../../operations/findpitches-v3/customer-production-migrations/', import.meta.url) });
  t.after(() => db.close());
  return { V3_CUSTOMER_DB: db, V3_CUSTOMER_MODE: 'production_public', V3_STRIPE_MODE: 'live', V3_CHECKOUT_ENABLED: 'live', V3_PUBLIC_ENABLED: 'true', V3_PUBLIC_ORIGIN: 'https://findpitches.com',
    V3_SESSION_SECRET: 'fixture'.repeat(10), V3_READY_API: { fetch: async () => new Response('', { status: 500 }) }, CATALOGUE_SOURCE: 'snapshot', CATALOGUE_MAX_AGE_HOURS: '100000',
    CATALOGUE_KV: { get: async () => null }, ASSETS: { fetch: async u => { try { return new Response(read(new URL(u).pathname.slice(1))); } catch { return new Response('', { status: 404 }); } } } };
}

test('the pages, the version module and the documents are in step', () => {
  const { files, versionsModule, docs } = render();
  for (const [file, html] of Object.entries(files)) assert.equal(read(file), html, file + ' is out of date: run build-legal-pages.mjs');
  assert.equal(fs.readFileSync(new URL('../../platform/findpitches-v3/legal-versions.mjs', import.meta.url), 'utf8'), versionsModule);
  assert.deepEqual(Object.keys(LEGAL_PAGES).sort(), ['/organiser-privacy/', '/privacy/', '/submission-terms/', '/terms/']);
  for (const d of docs) assert.match(d.meta.version, /^\d+\.\d+(-draft\.\d+)?$/);
  assert.equal(TERMS_VERSION, LEGAL_VERSIONS['submission-terms']); assert.equal(PRIVACY_VERSION, LEGAL_VERSIONS['organiser-privacy']);
});

test('each page is served in the site design with its version and a draft notice, and review notes never reach the page', async t => {
  const env = site(t);
  for (const [path, file] of Object.entries(LEGAL_PAGES)) {
    const r = await worker.fetch(new Request('https://findpitches.com' + path), env), html = await r.text();
    assert.equal(r.status, 200, path);
    assert.match(html, /<h1>[^<]+<\/h1>/); assert.match(html, /version 1\.0/); assert.match(html, /fp\.css/); assert.match(html, /id="fp-foot"/);
    assert.match(html, /Draft for review – not yet in force/, 'unfinished text says so');
    assert.ok(!html.includes('DISCREPANCY') && !html.includes('COMPLIANCE-REPORT') && !html.includes('<!--'), path + ' leaks a review note');
    for (const other of Object.keys(LEGAL_PAGES).filter(p => p !== path)) assert.ok(html.includes(`href="${other}"`), path + ' links to ' + other);
    assert.ok(read(file).includes('data-page="legal"'));
  }
  // Only the public business addresses appear: no personal email address on any page.
  for (const file of Object.values(LEGAL_PAGES)) for (const m of read(file).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []) assert.ok(['listings@findpitches.com', 'hello@pitchlist.uk'].includes(m), file + ': ' + m);
});

test('the Markdown subset renders lists, continuation paragraphs, tables, quotes and placeholders', () => {
  const html = markdown('## A b\n\n- **One:** x\n  - nested\n- Two\n\n  more text\n\n| H | I |\n|---|---|\n| a | b |\n\n> quoted\n\nSee [the notice](/privacy/) and [[TO COMPLETE: your name]].\n<!-- DISCREPANCY hidden -->\n');
  assert.match(html, /<h2 id="a-b">A b<\/h2>/);
  assert.match(html, /<ul><li><strong>One:<\/strong> x<ul><li>nested<\/li><\/ul><\/li><li>Two<p>more text<\/p><\/li><\/ul>/);
  assert.match(html, /<table><thead><tr><th>H<\/th><th>I<\/th><\/tr><\/thead><tbody><tr><td>a<\/td><td>b<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<blockquote><p>quoted<\/p><\/blockquote>/);
  assert.match(html, /<a href="\/privacy\/">the notice<\/a>/); assert.match(html, /<mark class="todo">\[to complete: your name\]<\/mark>/);
  assert.ok(!html.includes('DISCREPANCY'));
  assert.throws(() => parse('no front matter'));
});

test('linked from the footer, sign-in, pricing, the organiser form and the manage page; the form separates terms from the privacy notice', () => {
  const shell = read('assets/js/shell.js');
  for (const p of ['/privacy/', '/terms/', '/submission-terms/', '/privacy/#cookies-and-similar-technologies']) assert.ok(shell.includes(`href="${p}"`), 'footer ' + p);
  assert.ok(read('legal-privacy.html').includes('id="cookies-and-similar-technologies"'), 'the cookies anchor exists');
  assert.match(read('pricing.html'), /href="\/terms\/"/);
  const form = read('advertise-submit.html');
  assert.match(form, /name="accept_terms" required> I accept the <a href="\/submission-terms\/"/);
  assert.match(form, /href="\/organiser-privacy\/"/);
  assert.ok(!/accept[^<]{0,40}privacy notice<\/label>/i.test(form) && !/name="accept_privacy"/.test(form), 'no tick box for the privacy notice: it is information, not consent');
  assert.ok(!form.includes('will be published before public launch'));
  assert.match(fs.readFileSync(new URL('../../platform/findpitches-v3/direct-routes.mjs', import.meta.url), 'utf8'), /href=\\?"\/organiser-privacy\/\\?"/);
});
