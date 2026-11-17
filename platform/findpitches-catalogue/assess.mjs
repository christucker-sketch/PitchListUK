// Is this listing a genuine trader opportunity? A pure judgement on the
// listing's own fields (title, page, application link, country), applied to
// every listing that has not been vetted in public form, whoever delivered it
// and however it was refreshed. Source checks and pipelines cannot get round it
// because it runs inside decide().
//
//   publish  nothing against it (the default: discover broadly, publish automatically)
//   hold     genuinely ambiguous; kept, re-assessed whenever it changes
//   reject   demonstrably not a trader route
//
// Every rule below is tied to listings seen in the real catalogue and Pi feed
// (17 November 2026: the 326 listings the source checker promoted, the Pi's
// unaudited records, and the launch audit). Rules that would suppress genuine
// listings without evidence are deliberately absent.

const hostOf = url => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const pathOf = url => { try { return decodeURIComponent(new URL(url).pathname).toLowerCase(); } catch { return ''; } };
const ends = (host, list) => list.some(d => host === d || host.endsWith('.' + d));

// Threads, search results and other people's posts: where an opportunity was
// mentioned, not where a trader applies.
const DISCUSSION = ['threads.com', 'threads.net'];
// Directories, form-template sites and guides that list other people's events.
const AGGREGATORS = ['vendorsmap.com', 'vendorbound.com', 'pdffiller.com', 'taobao.com', 'wonder.app', 'hatch-retail.space', 'eathealthy365.com', 'indiplomacy.com'];
// Industry trade fairs a market or craft trader cannot use (named from the feed), and conferences.
// (The launch audit kept consumer conferences, book fairs and World Ag Expo as genuine: they are not here.)
const B2B = /\b(?:world of concrete|conexpo|con\/agg|shot show|adult entertainment|outdoor retailer|london book fair|cma shipping|biomedical engineering|engineering expo|produce expo|farming conference|low carbon agriculture)\b/i;
const NOT_A_ROUTE = /\b(?:privacy notice|application meeting|printable template|how to (?:legally )?apply|how to sell|a guide to|complete guide|application guide|no longer (?:accepting|being accepted|taking)|vendor insurance|digital insurance|things to do|e-news|news ?flash|press release|\d+\+? best|register (?:a|your) food business|food (?:business|premises) registration|starting a food business|licen[cs]e conditions|procedure notes|temporary events? notice|street caf[eé] licen[cs]e)\b/i;
const TRADE_SHOW = /\btrade ?show\b/i;
// A country the page's own domain contradicts (a .ca page listed in the UK, a .co.uk page in Hong Kong).
const TLD_COUNTRY = [[/\.ca$/, 'CA'], [/\.(?:com\.)?au$/, 'AU'], [/\.(?:co\.)?nz$/, 'NZ'], [/\.(?:co\.|org\.|gov\.)?uk$/, 'GB'], [/\.ie$/, 'IE'], [/\.fr$/, 'FR'], [/\.sg$/, 'SG'], [/\.hk$/, 'HK']];

export function assess(listing, now = new Date().toISOString()) {
  const title = String(listing.title ?? ''), urls = [listing.source_url, listing.application_url].filter(Boolean);
  const hosts = urls.map(hostOf), paths = urls.map(pathOf), host = hosts[0] ?? '';
  const reject = reason => ({ verdict: 'reject', reason }), hold = reason => ({ verdict: 'hold', reason });

  if (hosts.every(h => ends(h, DISCUSSION)) || hosts.every((h, i) => h === 'instagram.com' && /^\/(?:popular|explore)\//.test(paths[i]))) return reject('discussion_or_search_page');
  if (hosts.every((h, i) => ends(h, ['facebook.com']) && /^\/groups\//.test(paths[i]))) return reject('discussion_or_search_page');
  if (hosts.every(h => ends(h, AGGREGATORS))) return reject('directory_or_guide');
  if (NOT_A_ROUTE.test(title)) return reject('not_an_application_route');
  if (B2B.test(title) || B2B.test(host.replace(/[.-]/g, ' '))) return reject('industry_trade_event');
  // A page dated by its own address in an earlier year (/2022/04/08/...) is an old article, not a current route.
  const year = Number(now.slice(0, 4));
  if (paths.length && paths.every(p => Number(p.match(/\/(20\d{2})\/\d{2}\/\d{2}\//)?.[1] ?? year) < year)) return reject('old_article');

  // An organiser's own social post or video: often real, but not an application route by itself.
  if (hosts.every(h => ends(h, ['facebook.com', 'instagram.com']))) return hold('social_post');
  if (TRADE_SHOW.test(title) || paths.some(p => /trade-?show/.test(p))) return hold('trade_show');
  const expected = TLD_COUNTRY.find(([re]) => re.test(host))?.[1];
  if (expected && expected !== listing.country) return hold('country_mismatch');
  // A V3 import for Ireland, Singapore or Hong Kong with no place at all and nothing confirming the market:
  // none of 12 such records was a genuine route there (they were US pages, guides or posts). Elsewhere, a
  // place-less record is published and its page is checked for the wrong country instead (freshness.mjs).
  // The Pi sets country from its own geography evidence (1 misfiled of 195), so its records are not held.
  const placed = listing.location || listing.locality || listing.region || Number.isFinite(listing.lat);
  if (listing.origin === 'v3' && !placed && !expected && ['IE', 'SG', 'HK'].includes(listing.country)) return hold('country_unconfirmed');
  // Only past years named, and nothing current: last season's page.
  const years = (title.match(/\b20\d{2}\b/g) ?? []).map(Number);
  if (years.length && Math.max(...years) < year && !listing.event_start) return hold('past_season');
  return { verdict: 'publish', reason: null };
}
