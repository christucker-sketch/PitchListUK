// The homepage describes search as it works: with no radius search (no geocoder), a place or a county/state name finds
// listings and a postcode does not. No "ME15 6" example, no postcode label, no distance or "near you" claims.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { markets } from '../../platform/findpitches-v3/customer-catalogue.mjs';

const read = p => fs.readFileSync(new URL('../../web/findpitches-v3-web/public/' + p, import.meta.url), 'utf8');
const html = read('index.html'), page = read('assets/js/pages/index.js');

test('the live countries have no radius search, so the homepage must not promise one', () => {
  for (const m of markets([]).filter(m => m.launch_status === 'live')) assert.deepEqual([m.code, m.search.radius, m.search.geocoder], [m.code, false, 'none']);
});

test('homepage: place or county wording, no postcode example, no distance or "near you" claims', () => {
  assert.match(html, /<label for="loc" id="locLbl">Place or county<\/label><input id="loc" autocomplete="address-level2" placeholder="Town or county">/);
  assert.doesNotMatch(html, /ME15 6/);
  assert.doesNotMatch(html, /with your postcode or ZIP Code/);
  assert.match(html, /Search FindPitches by town, county or state and what you sell/);
  assert.doesNotMatch(html, /\bnear you\b/i);
  assert.doesNotMatch(html, /postcodes, distances/);
  assert.match(html, /<dt>Where<\/dt><dd id="pvDist">/);
  // Script: without radius search the label is "Place or <county/state>" and the example is "Town or <county/state>".
  assert.match(page, /translateUI\("Place or \{0\}",\[m\.region_label\.singular\]\)/);
  assert.match(page, /translateUI\('Town or '\)\+m\.region_label\.singular/);
  assert.doesNotMatch(page, /'3\.8 mi'/);
  // The ZIP-to-country switch still works and still says so.
  assert.match(page, /Use a postcode or ZIP Code from another country and we’ll switch\./);
});

test('the new homepage lines are translated into French and German', () => {
  for (const lang of ['de', 'fr']) {
    const ctx = vm.createContext({ location: { pathname: `/lang/${lang}/` }, URL, Intl }); ctx.window = ctx;
    for (const name of ['locales.js', 'i18n.js']) vm.runInContext(read('assets/js/' + name), ctx);
    for (const line of ['Place or county', 'Town or county', 'Place or {0}', 'Town or',
      'A stallholder in Kent and a vendor in Texas don\'t search the same way. Each country gets its own local search, with the places, currency and words traders there actually use.',
      'Put your vendor call in front of traders searching for events like yours in your area. Listing is free and applications come straight to you.',
      'Search FindPitches by town, county or state and what you sell. You\'ll see markets, festivals, shows and sporting events in that area that are looking for traders, with dates, location and a direct route to apply.'])
      assert.notEqual(ctx.FP.i18n.tr(line), line, `${lang}: ${line.slice(0, 50)}`);
  }
});
