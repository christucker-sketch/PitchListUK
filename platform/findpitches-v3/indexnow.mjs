// IndexNow: tells participating search engines (Bing, Yandex, Seznam, Naver;
// Google does not take part) which findpitches.com pages are new, so they are
// crawled sooner. Production only, and only when INDEXNOW_KEY is set.
//
//   - The key file is served at https://findpitches.com/<key>.txt (IndexNow
//     verifies ownership with it). The key is public by design.
//   - The first scheduled run sends every live listing page, the home page,
//     the market pages and the static pages once. After that, each run sends
//     only listings that newly appeared (from the site's existing inventory
//     change log) and static pages when their list changes (a new release).
//     Routine re-checks of existing listings are not sent: that would be noise.
//   - At most one request per run, of at most 10,000 addresses. A refused or
//     failed request is retried later with back-off; nothing is lost, because
//     the position in the change log only moves after a successful request.
import { stmt, noteCustomerEvent } from './customer-security.mjs';
import { hash } from './contract.mjs';

const HOST = 'findpitches.com', ENDPOINT = 'https://api.indexnow.org/indexnow', MAX_URLS = 10000;
const MINUTE = 60000;

export const indexNowKey = env => (typeof env.INDEXNOW_KEY === 'string' && /^[A-Za-z0-9-]{8,128}$/.test(env.INDEXNOW_KEY) ? env.INDEXNOW_KEY : null);
// The key file's body, when `path` is the key file; otherwise null.
export const indexNowKeyFile = (env, path) => { const key = indexNowKey(env); return key && path === '/' + key + '.txt' ? key : null; };

export async function indexNowTick(env, { rows, staticPaths, liveMarkets, now = new Date().toISOString(), fetcher = fetch }) {
  const key = indexNowKey(env), db = env.V3_CUSTOMER_DB;
  if (!key || env.V3_CUSTOMER_MODE !== 'production_public') return { skipped: 'not_configured' };
  await stmt(db, 'INSERT OR IGNORE INTO indexnow_state(id) VALUES (1)').run();
  const state = await stmt(db, 'SELECT * FROM indexnow_state WHERE id=1').first();
  if (state.next_at && state.next_at > now) return { skipped: 'backing_off' };
  const abs = path => 'https://' + HOST + path;
  const live = rows.filter(r => liveMarkets.includes(r.market) && typeof r.canonical_path === 'string');
  const staticUrls = staticPaths.map(abs), staticHash = await hash(staticUrls.join('\n'));
  const head = (await stmt(db, 'SELECT COALESCE(MAX(sequence),0) AS n FROM preview_inventory_changes').first()).n;
  let urls;
  if (!state.initial_done) urls = [...staticUrls, ...live.map(r => abs(r.canonical_path))];
  else {
    const byId = new Map(live.map(r => [r.id, r]));
    const appeared = (await stmt(db, "SELECT entity_id FROM preview_inventory_changes WHERE kind='inserted' AND sequence>? AND sequence<=? ORDER BY sequence", state.cursor, head).all()).results;
    urls = appeared.map(c => byId.get(c.entity_id)).filter(Boolean).map(r => abs(r.canonical_path));
    if (state.static_hash !== staticHash) urls.push(...staticUrls);
  }
  urls = [...new Set(urls)].slice(0, MAX_URLS);
  let outcome = 'nothing_new';
  if (urls.length) {
    let status = 0;
    try {
      const r = await fetcher(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: HOST, key, keyLocation: abs('/' + key + '.txt'), urlList: urls }), signal: AbortSignal.timeout(20000) });
      status = r.status;
    } catch { status = 0; }
    outcome = status ? 'http_' + status : 'network_error';
    if (status !== 200 && status !== 202) {
      // 429: too many requests; 400/403/422: our request or key needs attention.
      const wait = status === 429 ? 60 : [400, 403, 422].includes(status) ? 360 : 15;
      await stmt(db, 'UPDATE indexnow_state SET next_at=?, last_at=?, last_outcome=? WHERE id=1', new Date(Date.parse(now) + wait * MINUTE).toISOString(), now, outcome).run();
      await noteCustomerEvent(db, 'indexnow', outcome, now);
      return { submitted: 0, outcome };
    }
    await noteCustomerEvent(db, 'indexnow', 'submitted', now);
  }
  await stmt(db, 'UPDATE indexnow_state SET cursor=?, initial_done=1, static_hash=?, next_at=NULL, last_at=?, last_outcome=? WHERE id=1', head, staticHash, now, outcome).run();
  return { submitted: urls.length, outcome };
}
