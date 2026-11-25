// IndexNow: tells participating search engines (Bing, Yandex, Seznam, Naver;
// Google does not take part) which findpitches.com pages changed, so they are
// crawled sooner. Production only, and only when INDEXNOW_KEY is set.
//
// What is announced, and when:
//   - The key file is served at https://findpitches.com/<key>.txt (the engines
//     verify ownership with it). The key is public by design.
//   - The first run announces every indexable page once: live-market listing
//     pages, the home page, the market pages and the static pages.
//   - After that, the trigger is the site's existing inventory change log
//     (recordInventoryChanges, written from the live snapshot):
//       new listing                  -> its URL
//       meaningful public change     -> its URL (title, place, dates, deadline,
//                                       state, fee, description, facilities…)
//       withdrawn or expired listing -> its last announced URL, once the live
//                                       site no longer serves it (the log
//                                       records "removed" only then)
//       routine source checks, freshness dates, paid-only fields and other
//       internal changes                -> nothing
//     plus the static pages whenever their list changes (a release adding pages).
//   - Only indexable pages: listings in live markets (others are noindex) and
//     the indexable static pages. A withdrawn URL is announced only if it was
//     announced (so indexable) before.
//   - One request per run, at most 10,000 addresses, each address once.
//     The change-log position and the record of announced pages only move after
//     the engines accept the request, so a refused or failed request is
//     recomputed and retried on a later run (with back-off): nothing is lost.
//
// What was announced is kept as one small JSON map (listing id -> [path,
// fingerprint]) in indexnow_state: one read and one write per run. About 100
// bytes a listing; comfortably inside D1's row limit for tens of thousands.
import { stmt, noteCustomerEvent } from './customer-security.mjs';
import { hash } from './contract.mjs';

const HOST = 'findpitches.com', ENDPOINT = 'https://api.indexnow.org/indexnow', MAX_URLS = 10000;
const MINUTE = 60000;

export const indexNowKey = env => (typeof env.INDEXNOW_KEY === 'string' && /^[A-Za-z0-9-]{8,128}$/.test(env.INDEXNOW_KEY) ? env.INDEXNOW_KEY : null);
// The key file's body, when `path` is the key file; otherwise null.
export const indexNowKeyFile = (env, path) => { const key = indexNowKey(env); return key && path === '/' + key + '.txt' ? key : null; };

// The public content of a listing page, without anything that moves on its
// own: check and freshness dates, the day count to a deadline, "closing soon"
// (derived from today's date), paid-only fields and internal bookkeeping.
export function publicFingerprintSource(row) {
  const status = row.application?.status === 'closing_soon' ? 'open' : row.application?.status ?? null;
  return JSON.stringify([row.title, row.type, row.kind, row.organiser?.name ?? null, row.location?.label ?? null, row.location?.region_id ?? null,
    row.dates?.start ?? null, row.dates?.end ?? null, row.dates?.recurring ?? null, row.application?.deadline ?? null, status,
    row.fee?.text ?? null, row.notes ?? null, [...(row.sells ?? [])].sort(), row.provenance ?? null, row.details ?? null]);
}
const fingerprint = async row => (await hash(publicFingerprintSource(row))).slice(0, 16);

export async function indexNowTick(env, { rows, staticPaths, liveMarkets, now = new Date().toISOString(), fetcher = fetch }) {
  const key = indexNowKey(env), db = env.V3_CUSTOMER_DB;
  if (!key || env.V3_CUSTOMER_MODE !== 'production_public') return { skipped: 'not_configured' };
  await stmt(db, 'INSERT OR IGNORE INTO indexnow_state(id) VALUES (1)').run();
  const state = await stmt(db, 'SELECT * FROM indexnow_state WHERE id=1').first();
  if (state.next_at && state.next_at > now) return { skipped: 'backing_off' };
  const abs = path => 'https://' + HOST + path;
  const live = new Map(rows.filter(r => liveMarkets.includes(r.market) && typeof r.canonical_path === 'string').map(r => [r.id, r]));
  const staticUrls = staticPaths.map(abs), staticHash = await hash(staticUrls.join('\n'));
  const head = (await stmt(db, 'SELECT COALESCE(MAX(sequence),0) AS n FROM preview_inventory_changes').first()).n;
  const pages = state.initial_done ? JSON.parse(state.pages ?? '{}') : {};
  const urls = [], counts = { new: 0, changed: 0, withdrawn: 0, static: 0 };
  const announce = async id => {
    const row = live.get(id), had = pages[id];
    if (row) {
      const fp = await fingerprint(row);
      if (!had) { urls.push(abs(row.canonical_path)); counts.new++; }
      else if (had[1] !== fp || had[0] !== row.canonical_path) { urls.push(abs(row.canonical_path)); if (had[0] !== row.canonical_path) urls.push(abs(had[0])); counts.changed++; }
      pages[id] = [row.canonical_path, fp];
    } else if (had) { urls.push(abs(had[0])); delete pages[id]; counts.withdrawn++; }
  };
  if (!state.initial_done) { urls.push(...staticUrls); counts.static = staticUrls.length; for (const id of live.keys()) await announce(id); }
  else {
    const changed = (await stmt(db, 'SELECT DISTINCT entity_id FROM preview_inventory_changes WHERE sequence>? AND sequence<=?', state.cursor, head).all()).results;
    for (const c of changed) await announce(c.entity_id);
    if (state.static_hash !== staticHash) { urls.push(...staticUrls); counts.static = staticUrls.length; }
  }
  const unique = [...new Set(urls)].slice(0, MAX_URLS);
  let outcome = 'nothing_new';
  if (unique.length) {
    let status = 0;
    try {
      const r = await fetcher(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: HOST, key, keyLocation: abs('/' + key + '.txt'), urlList: unique }), signal: AbortSignal.timeout(20000) });
      status = r.status;
    } catch { status = 0; }
    outcome = status ? 'http_' + status : 'network_error';
    if (status !== 200 && status !== 202) {
      // 429: too many requests; 400/403/422: our request or key needs attention. Nothing is recorded as announced.
      const wait = status === 429 ? 60 : [400, 403, 422].includes(status) ? 360 : 15;
      await stmt(db, 'UPDATE indexnow_state SET next_at=?, last_at=?, last_outcome=? WHERE id=1', new Date(Date.parse(now) + wait * MINUTE).toISOString(), now, outcome).run();
      await noteCustomerEvent(db, 'indexnow', outcome, now);
      return { submitted: 0, outcome, counts };
    }
    await noteCustomerEvent(db, 'indexnow', 'submitted', now);
  }
  await stmt(db, 'UPDATE indexnow_state SET cursor=?, initial_done=1, static_hash=?, pages=?, next_at=NULL, last_at=?, last_outcome=? WHERE id=1', head, staticHash, JSON.stringify(pages), now, outcome).run();
  return { submitted: unique.length, outcome, counts };
}
