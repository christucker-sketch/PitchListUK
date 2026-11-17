// Freshness: look at a listing's source page occasionally and decide whether
// the route still works. Deliberately shallow. It answers "is this page still
// there, and does it say applications are closed?", not "can a machine prove
// every field". Failures to reach a page are not evidence that it is gone.
import { publicUrl, sha256 } from './model.mjs';
import { dueListings, applyCheck } from './store.mjs';
import { wrongCountry } from './page-country.mjs';

const MAX_BYTES = 400000, MAX_REDIRECTS = 5;
export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; link-check/1.0)';

// Explicit statements that trader applications are shut. Only applied to dated
// events: standing council and market pages mix many notices on one page.
// The last three are Eventeny's own wording for a form that cannot be started; the launch audit found
// them on every Eventeny listing it rejected (draft mode, all price options sold out, deadline passed).
const CLOSED = /\b(?:applications?|bookings?|registrations?)\s+(?:are|is|have|has)\s+(?:now\s+)?(?:closed|been closed|full)\b|\bno longer (?:accepting|taking) (?:applications|vendors|traders|stallholders|bookings)\b|\b(?:vendor|trader|stall(?:holder)?|pitch)\s+(?:applications?|spaces?|pitches)\s+(?:are\s+)?(?:now\s+)?(?:closed|fully booked|sold out)\b|\bfully booked for (?:traders|vendors|stallholders)\b|\bapplication is in draft mode\b|\ball available price options are sold out\b|\bapplication deadline has passed\b/i;

const visibleText = html => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

async function readLimited(response) {
  if (!response.body) return '';
  const reader = response.body.getReader(), parts = [];
  let size = 0;
  try {
    while (size < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); size += value.length;
    }
  } finally { try { await reader.cancel(); } catch { /* already closed */ } }
  const bytes = new Uint8Array(Math.min(size, MAX_BYTES));
  let offset = 0;
  for (const part of parts) { const slice = part.subarray(0, bytes.length - offset); bytes.set(slice, offset); offset += slice.length; if (offset >= bytes.length) break; }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

// Returns {result: 'ok'|'closed_signal'|'wrong_country'|'gone'|'transient', detail, page_hash?}.
export async function checkSource(listing, { fetcher = fetch, timeoutMs = 12000, userAgent = DEFAULT_USER_AGENT } = {}) {
  const url = publicUrl(listing.source_url) ?? publicUrl(listing.application_url);
  if (!url) return { result: 'gone', detail: 'no_public_url' };
  // Redirects are followed by hand so that every hop is checked as a public
  // https address before it is requested, wherever this code runs.
  let response, target = url;
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    for (let hop = 0; ; hop++) {
      response = await fetcher(target, { redirect: 'manual', signal, headers: { 'User-Agent': userAgent, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5' } });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!location) break;
      try { await response.body?.cancel(); } catch { /* nothing to release */ }
      let next = null;
      try { next = publicUrl(new URL(location, target).toString()); } catch { /* unparseable */ }
      if (!next) return { result: 'transient', detail: 'unsafe_redirect' };
      if (hop >= MAX_REDIRECTS) return { result: 'transient', detail: 'too_many_redirects' };
      target = next;
    }
  } catch (error) {
    return { result: 'transient', detail: error?.name === 'TimeoutError' ? 'timeout' : 'fetch_failed' };
  }
  if (response.status === 404 || response.status === 410) return { result: 'gone', detail: 'http_' + response.status };
  // Anything else that is not a success (403, 429, 5xx, Cloudflare 52x) means
  // we could not look, not that the opportunity has ended.
  if (!response.ok) return { result: 'transient', detail: 'http_' + response.status };
  // A deep page that now lands on the site's front page has been removed.
  try {
    const from = new URL(url), to = new URL(target !== url ? target : response.url || url);
    if (from.pathname.replace(/\/+$/, '') !== '' && to.pathname.replace(/\/+$/, '') === '' && !to.search) return { result: 'gone', detail: 'redirected_to_home' };
  } catch { /* keep going with the body */ }
  const type = response.headers.get('content-type') ?? '';
  if (!/html|text|xml/i.test(type)) return { result: 'ok', detail: 'non_html', page_hash: null };
  let text;
  try { text = visibleText(await readLimited(response)); } catch { return { result: 'transient', detail: 'read_failed' }; }
  const page_hash = (await sha256(text.slice(0, 100000))).slice(0, 32);
  if (listing.kind === 'dated' && CLOSED.test(text)) return { result: 'closed_signal', detail: 'closure_phrase', page_hash };
  // Before a listing that is not public is published on the strength of this check: is the page in the
  // country it is listed under? (V3 filed US and Canadian pages under the UK, Ireland and New Zealand.)
  // Public listings are not re-judged on page text.
  if (listing.status !== 'published') { const other = wrongCountry(listing.country, text); if (other) return { result: 'wrong_country', detail: 'page_in_' + other, page_hash }; }
  return { result: 'ok', detail: 'http_200', page_hash };
}

// Check a bounded batch of due listings. At most `perHost` requests per site
// per run, so no source sees a burst from us.
export async function runChecks(db, { now = new Date().toISOString(), limit = 20, perHost = 2, concurrency = 4, fetcher = fetch, userAgent } = {}) {
  // A wide window: one organiser with a hundred listings on one site must not
  // fill it and leave the run with two checks.
  const due = await dueListings(db, now, limit * 10), perHostCount = new Map(), batch = [];
  for (const listing of due) {
    const host = listing.source_host ?? '';
    const used = perHostCount.get(host) ?? 0;
    if (used >= perHost) continue;
    perHostCount.set(host, used + 1); batch.push(listing);
    if (batch.length >= limit) break;
  }
  const summary = { checked: 0, ok: 0, closed_signal: 0, wrong_country: 0, gone: 0, transient: 0, status_changes: 0 };
  for (let i = 0; i < batch.length; i += concurrency) {
    const group = batch.slice(i, i + concurrency);
    const outcomes = await Promise.all(group.map(listing => checkSource(listing, { fetcher, userAgent })));
    for (let j = 0; j < group.length; j++) {
      const applied = await applyCheck(db, group[j], outcomes[j], now);
      summary.checked++; summary[outcomes[j].result]++;
      if (applied.status !== group[j].status) summary.status_changes++;
    }
  }
  return summary;
}
