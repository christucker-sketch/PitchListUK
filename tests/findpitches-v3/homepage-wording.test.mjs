// The homepage describes search as it works. The UK has postcode search (postcodes.io, approved 26 Nov 2026): "Postcode
// or town" and the "ME15 6" example. A live country without it says "Place or <county/state>". No "near you" claims.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { markets } from '../../platform/findpitches-v3/customer-catalogue.mjs';

const read = p => fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + p, import.meta.url), 'utf8');
const html = read('index.html'), page = read('assets/js/pages/index.js');

test('distance search: UK postcodes and US ZIP Codes and cities (16 Dec 2026); other countries must not promise one', () => {
  for (const m of markets([]))
    assert.deepEqual([m.code, m.search.radius, m.search.geocoder], m.code === 'GB' ? ['GB', true, 'postcode'] : m.code === 'US' ? ['US', true, 'zip'] : [m.code, false, 'none']);
});

test('homepage: UK postcode wording, no ZIP Code, distance or "near you" claims', () => {
  assert.match(html, /<label for="loc" id="locLbl">Postcode or town<\/label><input id="loc" autocomplete="address-level2" placeholder="e.g. ME15 6">/);
  assert.match(html, /<small id="pvLabel">Postcode or town<\/small><span id="pvPh">e.g. ME15 6<\/span>/);
  assert.doesNotMatch(html, /with your postcode or ZIP Code/);
  assert.match(html, /Search FindPitches by town, county or state and what you sell/);
  assert.doesNotMatch(html, /\bnear you\b/i);
  assert.doesNotMatch(html, /postcodes, distances/);
  assert.match(html, /<dt>Where<\/dt><dd id="pvDist">/);
  // Script: a country with radius search shows its postcode label and example; one without, "Place or <county/state>"
  // and "Town or <county/state>".
  // A market with its own search label (the US: "ZIP Code, city or state") uses it; otherwise "<postcode> or town".
  assert.match(page, /m\.search&&m\.search\.radius \? \(m\.postal\.search_label \? translateUI\(m\.postal\.search_label\) : m\.postal\.label\+translateUI\(' or town'\)\)/);
  assert.match(page, /translateUI\("Place or \{0\}",\[m\.region_label\.singular\]\)/);
  assert.match(page, /translateUI\('Town or '\)\+m\.region_label\.singular/);
  assert.doesNotMatch(page, /'3\.8 mi'/);
  // The country list: a live country without postcode search (the US) offers place or state, not 'ZIP Code · miles'.
  assert.ok(page.includes(`m.launch_status==='live'&&!(m.search&&m.search.radius)?esc(translateUI("Place or {0}",[m.region_label.singular]))`));
  // The country row scrolls within itself on a narrow screen instead of widening the page (27 Nov 2026).
  assert.ok(html.includes('.tabs{display:inline-flex;max-width:100%;overflow-x:auto;'));
  assert.ok(html.includes('.tabs button{flex:none;white-space:nowrap;'));
  assert.ok(html.includes('.faq summary:after{content:"+";align-self:flex-start;'));
  // The ZIP-to-country switch still works and still says so.
  assert.match(page, /Use a postcode or ZIP Code from another country and we’ll switch\./);
});

test('the homepage lines are translated into French and German', () => {
  for (const lang of ['de', 'fr']) {
    const ctx = vm.createContext({ location: { pathname: `/lang/${lang}/` }, URL, Intl }); ctx.window = ctx;
    for (const name of ['locales.js', 'i18n.js']) vm.runInContext(read('assets/js/' + name), ctx);
    for (const line of ['Postcode or town', 'Place or county', 'Town or county', 'Place or {0}', 'Town or',
      'A stallholder in Kent and a vendor in Texas don\'t search the same way. Each country gets its own local search, with the places, currency and words traders there actually use.',
      'Put your vendor call in front of traders searching for events like yours in your area. Listing is free and applications come straight to you.',
      'Search FindPitches by town, county or state and what you sell. You\'ll see markets, festivals, shows and sporting events in that area that are looking for traders, with dates, location and a direct route to apply.'])
      assert.notEqual(ctx.FP.i18n.tr(line), line, `${lang}: ${line.slice(0, 50)}`);
  }
});
