// Read-only checks of a deployed customer site that serves the catalogue
// snapshot: access control, counts, redaction of paid fields, SEO markup and
// timings. It only sends GET requests, plus one POST for a preview cookie.
//
//   SITE_URL=https://<site origin> V3_PREVIEW_OPERATOR_TOKEN=... \
//     node operations/findpitches-catalogue/staging-site-check.mjs --snapshot <snapshot.json> [--out report.json]
//
// <snapshot.json> is the KV value `catalogue:current`, downloaded beforehand.
// It holds the paid URLs the responses are searched for; keep it and the
// report's directory outside the repository. Tokens are never printed.
import fs from 'node:fs';

const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const site = process.env.SITE_URL?.replace(/\/$/, ''), token = process.env.V3_PREVIEW_OPERATOR_TOKEN, snapshotFile = value('--snapshot'), outFile = value('--out');
if (!site || !token || !snapshotFile) { console.error('usage: SITE_URL=... V3_PREVIEW_OPERATOR_TOKEN=... staging-site-check.mjs --snapshot <file> [--out report.json]'); process.exit(2); }
const snapshot = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
const report = { site, checked_at: new Date().toISOString(), snapshot_built_at: snapshot.built_at };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const quantile = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]) : null; };

async function get(path, { cookie, method = 'GET', headers = {} } = {}) {
  const started = performance.now();
  const response = await fetch(site + path, { method, redirect: 'manual', headers: { 'user-agent': 'findpitches-staging-check/1.0', ...(cookie ? { cookie } : {}), ...headers }, signal: AbortSignal.timeout(60000) });
  const text = await response.text();
  return { status: response.status, ms: performance.now() - started, text, headers: response.headers, json: () => JSON.parse(text) };
}

// 1. Without a preview cookie nothing is served and everything is noindex.
report.access_control = {};
for (const path of ['/', '/uk/', '/us/', '/api/v3/stats', '/api/v3/opportunities?market=GB', '/sitemap.xml', '/robots.txt', '/billing.html']) {
  const r = await get(path);
  report.access_control[path] = { status: r.status, x_robots_tag: r.headers.get('x-robots-tag'), bytes: r.text.length, body: path === '/robots.txt' ? r.text.slice(0, 200) : undefined };
}

const grant = await fetch(site + '/preview/access', { method: 'POST', headers: { authorization: 'Bearer ' + token } });
const cookie = (grant.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ');
report.preview_grant = { status: grant.status, cookie_issued: Boolean(cookie) };
if (!cookie) { console.log(JSON.stringify(report, null, 2)); console.error('no preview cookie; stopping'); process.exit(1); }
const visit = path => get(path, { cookie });

// 2. Counts served by the site against the snapshot it reads.
const stats = (await visit('/api/v3/stats')).json(), byCountry = {};
for (const item of snapshot.items) byCountry[item.country] = (byCountry[item.country] ?? 0) + 1;
report.counts = { snapshot_items: snapshot.count, snapshot_by_country: byCountry, site_total: stats.total, site_by_market: Object.fromEntries(Object.entries(stats.markets).map(([k, v]) => [k, v.count])) };
const uk = (await visit('/api/v3/opportunities?market=GB&page_size=100')).json();
const ukItems = snapshot.items.filter(i => i.country === 'GB'), usItems = snapshot.items.filter(i => i.country === 'US');
const hosts = items => new Set(items.map(i => { try { return new URL(i.source_url).hostname.replace(/^www\./, ''); } catch { return null; } }).filter(Boolean)).size;
report.coverage = {
  uk: { total: uk.total, undated: uk.facets?.undated ?? null, types: uk.facets?.types ?? null, source_sites: hosts(ukItems), council_routes: ukItems.filter(i => i.organiser_type === 'council').length, kinds: Object.fromEntries(['evergreen', 'recurring', 'dated'].map(k => [k, ukItems.filter(i => i.kind === k).length])) },
  us: { source_sites: hosts(usItems), kinds: Object.fromEntries(['evergreen', 'recurring', 'dated'].map(k => [k, usItems.filter(i => i.kind === k).length])) },
};

// 3. Redaction. Every paid URL in the snapshot is searched for in every
// anonymous response: all search pages, home, country pages, the sitemap, and
// a sample of listing JSON and server-rendered listing pages.
const paid = new Set();
for (const i of snapshot.items) for (const u of [i.source_url, i.application_url, ...(i.routes ?? []).map(r => r.url)]) if (u) paid.add(u.replace(/\/$/, ''));
const paidList = [...paid], paidHosts = [...new Set(paidList.map(u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } }).filter(Boolean))];
const pages = ['/', '/uk/', '/us/', '/api/v3/home', '/api/v3/markets', '/api/v3/stats', '/sitemap.xml'];
for (const market of Object.keys(byCountry)) for (let page = 1; page <= Math.ceil(byCountry[market] / 100); page++) pages.push(`/api/v3/opportunities?market=${market}&page_size=100&page=${page}`);
const prefix = { GB: 'uk', US: 'us', AU: 'au', NZ: 'nz', CA: 'ca', FR: 'fr', IE: 'ie' };
const sample = [...snapshot.items.filter(i => i.routes).slice(0, 8), ...ukItems.filter(i => i.kind === 'evergreen').slice(0, 12), ...ukItems.filter(i => i.kind === 'dated').slice(0, 6), ...usItems.filter(i => !i.routes).slice(0, 10), ...snapshot.items.filter(i => !['GB', 'US'].includes(i.country)).slice(0, 6)];
const listingPaths = new Map();
for (const item of sample) pages.push('/api/v3/opportunities/' + item.id);
const redaction = { responses: 0, paid_urls_searched: paidList.length, paid_hosts_searched: paidHosts.length, url_leaks: [], host_mentions: [], application_routes_field: [], non_200: [], unlocked: [] };
async function inspect(path) {
  const r = await visit(path);
  redaction.responses++;
  if (r.status !== 200) { redaction.non_200.push(path + ' ' + r.status); return r; }
  const hit = paidList.filter(u => r.text.includes(u)).slice(0, 3);
  if (hit.length) redaction.url_leaks.push({ path, count: hit.length });
  const mention = paidHosts.filter(h => r.text.includes(h)).slice(0, 5);
  if (mention.length) redaction.host_mentions.push({ path, hosts: mention });
  if (/application_routes/.test(r.text)) redaction.application_routes_field.push(path);
  return r;
}
for (const path of pages) {
  const r = await inspect(path);
  if (r.status === 200 && /^\/api\/v3\/opportunities\/ent_/.test(path)) {
    const body = r.json(), o = body.opportunity ?? body;
    if (o.access?.locked !== true || o.access?.application_url || o.access?.source_url) redaction.unlocked.push(path);
    if (o.canonical_path) listingPaths.set(path, o.canonical_path);
  }
  await sleep(120);
}
for (const path of listingPaths.values()) { await inspect(path); await sleep(120); }
report.redaction = redaction;

// 4. SEO markup of server-rendered pages (staging must stay noindex).
const meta = html => ({
  title: (html.match(/<title>([^<]*)<\/title>/i) ?? [])[1] ?? null,
  canonical: [...html.matchAll(/<link rel="canonical" href="([^"]*)"/gi)].map(m => m[1]),
  robots_meta: (html.match(/<meta name="robots" content="([^"]*)"/i) ?? [])[1] ?? null,
  description: Boolean(html.match(/<meta name="description" content="[^"]{20,}"/i)),
  h1: (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ?? [])[1]?.replace(/<[^>]+>/g, '').trim().slice(0, 100) ?? null,
  json_ld: (html.match(/application\/ld\+json/g) ?? []).length,
  server_rendered_listing_links: (html.match(/\/opportunity\/ent_[a-f0-9]{32}/g) ?? []).length,
});
report.seo = {};
const firstListing = [...listingPaths.values()][0], councilListing = listingPaths.get('/api/v3/opportunities/' + ukItems.find(i => i.kind === 'evergreen')?.id);
for (const path of ['/', '/uk/', '/us/', firstListing, councilListing].filter(Boolean)) {
  const r = await visit(path);
  report.seo[path.replace(/ent_[a-f0-9]{32}/, 'ent_…')] = { status: r.status, x_robots_tag: r.headers.get('x-robots-tag'), bytes: r.text.length, ...meta(r.text) };
}
for (const path of ['/robots.txt', '/sitemap.xml', '/opportunity.html?id=' + sample[0].id, '/uk/opportunity/ent_' + '0'.repeat(32) + '/', '/api/v3/opportunities/ent_' + '0'.repeat(32)]) {
  const r = await visit(path);
  report.seo[path.replace(/ent_[a-f0-9]{32}/, 'ent_…')] = { status: r.status, x_robots_tag: r.headers.get('x-robots-tag'), location: r.headers.get('location'), bytes: r.text.length, urls_in_sitemap: path === '/sitemap.xml' ? (r.text.match(/<loc>/g) ?? []).length : undefined, body: path === '/robots.txt' ? r.text.slice(0, 200) : undefined };
}
report.seo.mobile_viewport = /<meta name="viewport" content="[^"]*width=device-width/i.test((await visit('/uk/')).text);

// 5. Timings from this PC (network included): repeated requests, then a burst.
const timed = { 'home data': '/api/v3/home', 'UK search': '/api/v3/opportunities?market=GB&page_size=100', 'US search': '/api/v3/opportunities?market=US&page_size=100', 'US text search': '/api/v3/opportunities?market=US&q_text=christmas', 'UK country page': '/uk/', 'listing page': firstListing, 'home page': '/', stats: '/api/v3/stats' };
report.timings_ms = {};
for (const [name, path] of Object.entries(timed)) {
  const times = [], statuses = {};
  for (let i = 0; i < 15; i++) { const r = await visit(path); times.push(r.ms); statuses[r.status] = (statuses[r.status] ?? 0) + 1; await sleep(150); }
  report.timings_ms[name] = { first: Math.round(times[0]), median: quantile(times, 0.5), p95: quantile(times, 0.95), statuses };
}
const burstPaths = Object.values(timed), burst = { requests: 150, concurrency: 50, statuses: {}, times: [] };
const started = performance.now();
let next = 0;
await Promise.all(Array.from({ length: 50 }, async () => {
  while (next < 150) {
    const path = burstPaths[next++ % burstPaths.length];
    try { const r = await visit(path); burst.statuses[r.status] = (burst.statuses[r.status] ?? 0) + 1; burst.times.push(r.ms); } catch (error) { burst.statuses[error.name] = (burst.statuses[error.name] ?? 0) + 1; }
  }
}));
report.burst = { requests: 150, concurrency: 50, wall_ms: Math.round(performance.now() - started), statuses: burst.statuses, median_ms: quantile(burst.times, 0.5), p95_ms: quantile(burst.times, 0.95), max_ms: quantile(burst.times, 1) };

if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
