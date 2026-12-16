// The administrator statistics page (/ops/analytics): where potential customers are lost, for the last 7, 28 or 90
// days, split by the visitor's country. Browser events come from analytics_events (customer-analytics.mjs);
// accounts, checkouts and subscriptions come from the account tables. Internal accounts (the administrator allowlist
// and @example test addresses) are left out. No email address or account identifier is shown.
//
// What the numbers are, stated on the page: a visit is a page opened from outside the site, not a person (one person
// can make several visits); every ratio compares totals for the period, it does not follow anyone from step to step.
import { stmt } from './customer-security.mjs';
import { internalEmail } from './customer-analytics.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const all = async (db, sql, ...args) => (await stmt(db, sql, ...args).all()).results ?? [];
const GROUP = "CASE WHEN country IN ('GB','US') THEN country WHEN country IS NULL THEN '?' ELSE 'other' END";
const GROUPS = ['GB', 'US', 'other', '?'];
const NAMES = { GB: 'UK', US: 'US', other: 'Other countries', '?': 'Unknown' };
const TRIGGER = "COALESCE(json_extract(props,'$.trigger'),'')<>'initial'";
const per100 = (a, b) => b ? (Math.round(1000 * a / b) / 10).toString() : '–';
const pct = (a, b) => b ? Math.round(1000 * a / b) / 10 + '%' : '–';
function table(head, rows, note) {
  return `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}">None recorded</td></tr>`}</tbody></table>${note ? `<p class="muted">${note}</p>` : ''}`;
}

// Totals per visitor country. Every column is a count of events in the period.
export async function funnel(db, since) {
  const ev = await all(db, `SELECT ${GROUP} AS g,
      SUM(event='page_view' AND entry=1) AS visits, SUM(event='page_view' AND entry=1 AND source='organic') AS organic, SUM(event='page_view') AS views,
      SUM(event='search_results' AND ${TRIGGER}) AS searches,
      SUM(event='search_results' AND ${TRIGGER} AND json_extract(props,'$.total')=0) AS zero,
      SUM(event='opportunity_opened') AS opened, SUM(event='opportunity_opened' AND json_extract(props,'$.locked')=1) AS locked,
      SUM(event='application_clicked' OR event='source_clicked') AS outbound, SUM(event='opportunity_saved') AS saved,
      SUM(event='upgrade_viewed') AS paywall, SUM(event='signin_link_requested') AS signin, SUM(event='account_created') AS accounts,
      SUM(event='checkout_started') AS checkout
    FROM analytics_events WHERE day>=? GROUP BY g`, since);
  return GROUPS.map(g => ev.find(r => r.g === g) ?? { g }).filter(r => r.views || r.accounts).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'g' ? v : v ?? 0])));
}

export async function analyticsPage(env, now, params) {
  const db = env.V3_CUSTOMER_DB, days = [7, 28, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 28;
  const since = new Date(Date.parse(now) - (days - 1) * 864e5).toISOString().slice(0, 10), today = now.slice(0, 10);
  const f = await funnel(db, since);
  const sources = await all(db, `SELECT ${GROUP} AS g, source, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='page_view' AND entry=1 GROUP BY g, source ORDER BY g, n DESC`, since);
  const sites = await all(db, `SELECT source, COALESCE(ref_host, json_extract(props,'$.utm_source'), '(no referrer sent)') AS site, COUNT(*) AS n FROM analytics_events
    WHERE day>=? AND event='page_view' AND entry=1 AND source IN ('ai','referral','social','pitchlist','email','campaign','paid') GROUP BY source, site ORDER BY n DESC LIMIT 25`, since);
  const landings = await all(db, `WITH v AS (SELECT path, ${GROUP} AS g, COUNT(*) AS n, SUM(source='organic') AS organic FROM analytics_events WHERE day>=? AND event='page_view' AND entry=1 GROUP BY path, g ORDER BY n DESC LIMIT 25),
      a AS (SELECT path, SUM(event IN ('home_search_submitted','search_submitted')) AS searches, SUM(event='opportunity_opened') AS opened, SUM(event='upgrade_viewed') AS paywall FROM analytics_events WHERE day>=? GROUP BY path)
    SELECT v.path, v.g, v.n, v.organic, COALESCE(a.searches,0) AS searches, COALESCE(a.opened,0) AS opened, COALESCE(a.paywall,0) AS paywall FROM v LEFT JOIN a ON a.path=v.path ORDER BY v.n DESC`, since, since);
  const marketShown = await all(db, `SELECT ${GROUP} AS g, market, json_extract(props,'$.market_source') AS how, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='page_view' AND entry=1 GROUP BY g, market, how ORDER BY n DESC LIMIT 20`, since);
  const outcomes = await all(db, `SELECT market, json_extract(props,'$.location_kind') AS kind, COUNT(*) AS n, SUM(json_extract(props,'$.total')=0) AS zero FROM analytics_events WHERE day>=? AND event='search_results' AND ${TRIGGER} GROUP BY market, kind ORDER BY n DESC`, since);
  const radius = await all(db, `SELECT market, COALESCE(CAST(json_extract(props,'$.radius_km') AS TEXT),'any') AS r, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='search_results' AND ${TRIGGER} AND json_extract(props,'$.location_kind')='point' GROUP BY market, r ORDER BY market, n DESC`, since);
  const zeroQ = await all(db, `SELECT market, json_extract(props,'$.q') AS q, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='search_results' AND json_extract(props,'$.total')=0 AND json_extract(props,'$.q') IS NOT NULL GROUP BY market, q ORDER BY n DESC LIMIT 30`, since);
  const unrecognised = await all(db, `SELECT market, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='search_results' AND json_extract(props,'$.q_unrecognised')=1 GROUP BY market`, since);
  const opened = await all(db, `SELECT json_extract(props,'$.id') AS id, market, COUNT(*) AS n, SUM(json_extract(props,'$.locked')=1) AS locked FROM analytics_events WHERE day>=? AND event='opportunity_opened' GROUP BY id ORDER BY n DESC LIMIT 15`, since);
  const paywall = await all(db, `SELECT ${GROUP} AS g, json_extract(props,'$.context') AS context, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='upgrade_viewed' GROUP BY g, context ORDER BY n DESC LIMIT 20`, since);
  const excluded = await all(db, `SELECT substr(event,10) AS reason, SUM(n) AS n FROM analytics_daily WHERE day>=? AND event LIKE 'excluded:%' GROUP BY reason ORDER BY n DESC`, since);
  // Account records: internal accounts are filtered here and never displayed.
  const customers = (await all(db, 'SELECT id, email, created_at FROM customers')).filter(c => !internalEmail(env, c.email)), external = new Set(customers.map(c => c.id));
  const newAccounts = customers.filter(c => c.created_at >= since).length;
  const checkouts = (await all(db, 'SELECT customer_id, currency, created_at, completed_at FROM checkout_attempts WHERE created_at>=? OR completed_at>=?', since, since)).filter(r => external.has(r.customer_id));
  const subs = (await all(db, 'SELECT customer_id, status, currency, trial_end FROM stripe_subscriptions')).filter(r => external.has(r.customer_id));
  const cur = ['GBP', 'USD', 'EUR'];
  const created = c => checkouts.filter(r => r.currency === c && r.created_at >= since).length, completed = c => checkouts.filter(r => r.currency === c && r.completed_at && r.completed_at >= since).length;
  const status = (c, s) => subs.filter(r => r.currency === c && r.status === s).length;
  const trialsEnded = subs.filter(r => r.trial_end && r.trial_end.slice(0, 10) >= since && r.trial_end.slice(0, 10) <= today);
  const tabs = [7, 28, 90].map(d => d === days ? `<b>${d} days</b>` : `<a href="/ops/analytics?days=${d}">${d} days</a>`).join(' · ');
  return `<h1>Statistics</h1><p class="tabs">${tabs} · from ${esc(since)} to ${esc(today)} (UTC) · <a href="/ops/submissions">Submissions</a></p>
<div class="card"><p><b>How to read this page.</b> Nothing here follows a person. A <b>visit</b> is a page opened from outside the site: one person can make several visits, so visits are not unique visitors. Every ratio compares <b>totals</b> for the period (for example, searches per 100 visits); it does not track anyone from one step to the next. People with JavaScript turned off, and anyone who used <code>?fp_analytics=off</code>, are not counted. Robots, our own checks and administrators are excluded (bottom of the page). Days before statistics were switched on show nothing, which is not the same as no activity.</p></div>

<h2>Totals by visitor country</h2>${table(['Country', 'Visits', 'From search engines', 'Page views', 'Searches', 'No results', 'Listings opened', 'Locked opens', 'Apply/source clicks', 'Saved', 'Paywall views', 'Sign-in links', 'New accounts', 'Checkout started'],
    f.map(r => [NAMES[r.g], r.visits, `${r.organic} (${pct(r.organic, r.visits)})`, r.views, r.searches, `${r.zero} (${pct(r.zero, r.searches)})`, r.opened, r.locked, r.outbound, r.saved, r.paywall, r.signin, r.accounts, r.checkout]))}
<h3>Per 100 visits (ratios of totals, not journeys)</h3>${table(['Country', 'Searches', 'Listings opened', 'Paywall views', 'Sign-in links', 'New accounts', 'Checkout started'],
    f.filter(r => r.visits).map(r => [NAMES[r.g], per100(r.searches, r.visits), per100(r.opened, r.visits), per100(r.paywall, r.visits), per100(r.signin, r.visits), per100(r.accounts, r.visits), per100(r.checkout, r.visits)]))}

<h2>Sign-ups, checkouts, trials and subscriptions (account records)</h2>${table(['Measure', 'GBP', 'USD', 'EUR'], [
    ['Checkouts created in the period', ...cur.map(created)],
    ['Checkouts completed in the period', ...cur.map(completed)],
    ['Subscriptions now: in trial', ...cur.map(c => status(c, 'trialing'))],
    ['Subscriptions now: paying (active)', ...cur.map(c => status(c, 'active'))],
    ['Subscriptions now: payment failing (past due)', ...cur.map(c => status(c, 'past_due'))],
    ['Subscriptions now: cancelled', ...cur.map(c => status(c, 'canceled'))],
    ['Trials that ended in the period', ...cur.map(c => trialsEnded.filter(r => r.currency === c).length)],
    ['… now paying', ...cur.map(c => trialsEnded.filter(r => r.currency === c && r.status === 'active').length)]],
    `New accounts in the period (all countries): ${newAccounts}. Accounts are counted by country in the table above. Checkout currency stands in for country: a US customer pays in USD.`)}

<h2>Where visits come from</h2>${table(['Country', 'Source', 'Visits'], sources.map(r => [NAMES[r.g], r.source, r.n]), 'organic = search engines; ai = AI assistants such as ChatGPT, Perplexity, Gemini and Copilot; direct = no referring site (bookmarks, typed addresses, many apps).')}
<h2>AI assistants and referring websites</h2>${table(['Source', 'Site', 'Visits'], sites.map(r => [r.source, r.site, r.n]))}

<h2>Landing pages</h2>${table(['Page', 'Visitor country', 'Visits', 'From search engines', 'Searches started on this page', 'Listings opened from this page', 'Paywall views on this page'], landings.map(r => [r.path, NAMES[r.g], r.n, r.organic, r.searches, r.opened, r.paywall]),
    'The last three columns count what happened on that page in the period, by anyone; they are not the later steps of the visits that landed there.')}
<h2>Country shown on arrival</h2>${table(['Visitor country', 'Site country', 'Chosen by', 'Visits'], marketShown.map(r => [NAMES[r.g], r.market, r.how, r.n]), 'url = the link chose it; pref = a choice remembered in the browser; default = nothing chose it, so the site showed GB.')}

<h2>Searches by outcome</h2>${table(['Site country', 'Place understood as', 'Searches', 'No results'], outcomes.map(r => [r.market, r.kind, r.n, `${r.zero} (${pct(r.zero, r.n)})`]),
    'point = a postcode, ZIP, town or city with a distance; region = a county or state; unresolved = text matched against listing locations; unknown or error = the place was not found.')}
<h2>Distance chosen (searches from a point)</h2>${table(['Site country', 'Radius', 'Searches'], radius.map(r => [r.market, r.r === 'any' ? 'any distance' : Math.round(Number(r.r) / 1.609344) + ' miles', r.n]))}
<h2>Places searched with no results</h2>${table(['Site country', 'Place', 'Times'], zeroQ.map(r => [r.market, r.q, r.n]),
    `Recognised places only, shortened (a UK postcode keeps its district, a ZIP+4 its five digits). Searches for text not recognised as a place are counted, not kept: ${unrecognised.map(r => `${r.market} ${r.n}`).join(', ') || 'none'}.`)}

<h2>Most opened listings</h2>${table(['Listing', 'Market', 'Opened', 'Of which locked'], opened.map(r => [r.id, r.market, r.n, r.locked]))}
<h2>Paywall views</h2>${table(['Country', 'Where', 'Views'], paywall.map(r => [NAMES[r.g], r.context, r.n]))}
<h2>Excluded</h2>${table(['Reason', 'Events'], excluded.map(r => [r.reason, r.n]), 'bot = robots, crawlers and our own tools; cross_site = posted from another website; internal = administrators and test accounts.')}`;
}
