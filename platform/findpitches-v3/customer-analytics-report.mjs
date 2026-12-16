// The administrator statistics page (/ops/analytics): the acquisition and conversion funnel for the last 7, 28 or
// 90 days, split by the visitor's country. Browser events come from analytics_events (customer-analytics.mjs);
// accounts, checkouts and subscriptions come from the account tables. Internal accounts (the administrator allowlist
// and @example test addresses) are left out. No email address or account identifier is shown.
import { stmt } from './customer-security.mjs';
import { internalEmail } from './customer-analytics.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const all = async (db, sql, ...args) => (await stmt(db, sql, ...args).all()).results ?? [];
const GROUP = "CASE WHEN country IN ('GB','US') THEN country WHEN country IS NULL THEN '?' ELSE 'other' END";
const GROUPS = ['GB', 'US', 'other', '?'];
const pct = (a, b) => b ? Math.round(1000 * a / b) / 10 + '%' : '–';
function table(head, rows) {
  return `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}">None recorded</td></tr>`}</tbody></table>`;
}

export async function funnel(db, since) {
  const ev = await all(db, `SELECT ${GROUP} AS g,
      SUM(event='page_view' AND entry=1) AS visits, SUM(event='page_view') AS views,
      SUM(event='search_results' AND COALESCE(json_extract(props,'$.trigger'),'')<>'initial') AS searches,
      SUM(event='search_results' AND COALESCE(json_extract(props,'$.trigger'),'')<>'initial' AND json_extract(props,'$.total')=0) AS zero,
      SUM(event='opportunity_opened') AS opened, SUM(event='opportunity_opened' AND json_extract(props,'$.locked')=1) AS locked,
      SUM(event='application_clicked' OR event='source_clicked') AS outbound,
      SUM(event='upgrade_viewed') AS paywall, SUM(event='signin_link_requested') AS signin, SUM(event='account_created') AS accounts,
      SUM(event='checkout_started') AS checkout
    FROM analytics_events WHERE day>=? GROUP BY g`, since);
  return GROUPS.map(g => ev.find(r => r.g === g) ?? { g }).filter(r => r.views || r.accounts);
}

export async function analyticsPage(env, now, params) {
  const db = env.V3_CUSTOMER_DB, days = [7, 28, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 28;
  const since = new Date(Date.parse(now) - (days - 1) * 864e5).toISOString().slice(0, 10);
  const f = await funnel(db, since);
  const sources = await all(db, `SELECT ${GROUP} AS g, source, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='page_view' AND entry=1 GROUP BY g, source ORDER BY n DESC`, since);
  const landings = await all(db, `SELECT ${GROUP} AS g, path, COUNT(*) AS n, SUM(source='organic') AS organic FROM analytics_events WHERE day>=? AND event='page_view' AND entry=1 GROUP BY g, path ORDER BY n DESC LIMIT 30`, since);
  const referrers = await all(db, `SELECT ref_host, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='page_view' AND ref_host IS NOT NULL GROUP BY ref_host ORDER BY n DESC LIMIT 15`, since);
  const marketShown = await all(db, `SELECT ${GROUP} AS g, market, json_extract(props,'$.market_source') AS how, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='page_view' AND entry=1 GROUP BY g, market, how ORDER BY n DESC LIMIT 20`, since);
  const outcomes = await all(db, `SELECT market, json_extract(props,'$.location_kind') AS kind, SUM(json_extract(props,'$.total')=0) AS zero, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='search_results' AND COALESCE(json_extract(props,'$.trigger'),'')<>'initial' GROUP BY market, kind ORDER BY n DESC`, since);
  const zeroQ = await all(db, `SELECT market, json_extract(props,'$.q') AS q, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='search_results' AND json_extract(props,'$.total')=0 AND json_extract(props,'$.q') IS NOT NULL GROUP BY market, q ORDER BY n DESC LIMIT 25`, since);
  const paywall = await all(db, `SELECT ${GROUP} AS g, json_extract(props,'$.context') AS context, COUNT(*) AS n FROM analytics_events WHERE day>=? AND event='upgrade_viewed' GROUP BY g, context ORDER BY n DESC LIMIT 20`, since);
  const excluded = await all(db, `SELECT substr(event,10) AS reason, SUM(n) AS n FROM analytics_daily WHERE day>=? AND event LIKE 'excluded:%' GROUP BY reason ORDER BY n DESC`, since);
  // Account tables: everything since the window started, internal accounts left out (filtered here, never displayed).
  const customers = (await all(db, 'SELECT id, email, created_at FROM customers')).filter(c => !internalEmail(env, c.email)), external = new Set(customers.map(c => c.id));
  const newAccounts = customers.filter(c => c.created_at >= since).length;
  const checkouts = (await all(db, 'SELECT customer_id, market, currency, created_at, completed_at FROM checkout_attempts WHERE created_at>=?', since)).filter(r => external.has(r.customer_id));
  const subs = (await all(db, 'SELECT customer_id, status, currency FROM stripe_subscriptions')).filter(r => external.has(r.customer_id));
  const byCur = cur => checkouts.filter(r => r.currency === cur);
  const subRows = Object.entries(subs.reduce((a, s) => { const k = s.currency + ' ' + s.status; a[k] = (a[k] ?? 0) + 1; return a; }, {})).sort();
  const tabs = [7, 28, 90].map(d => d === days ? `<b>${d} days</b>` : `<a href="/ops/analytics?days=${d}">${d} days</a>`).join(' · ');
  return `<h1>Statistics</h1><p class="tabs">${tabs} · from ${esc(since)} (UTC) · <a href="/ops/submissions">Submissions</a></p>
<div class="card"><p class="muted">Anonymous: no identifier, IP address or account is recorded with an event. A <b>visit</b> is a page opened from outside the site. People with JavaScript turned off are not counted. Robots, our own checks and administrators are excluded (see the bottom of the page). Recording started when statistics were switched on; earlier days show nothing, not zero activity.</p></div>
<h2>Funnel by visitor country</h2>${table(['Country', 'Visits', 'Page views', 'Searches', 'No results', 'Listings opened', 'Locked opens', 'Apply/source clicks', 'Paywall views', 'Sign-in links', 'Accounts (events)', 'Checkout started'],
    f.map(r => [r.g, r.visits ?? 0, r.views ?? 0, r.searches ?? 0, `${r.zero ?? 0} (${pct(r.zero ?? 0, r.searches ?? 0)})`, r.opened ?? 0, r.locked ?? 0, r.outbound ?? 0, r.paywall ?? 0, r.signin ?? 0, r.accounts ?? 0, r.checkout ?? 0]))}
<h2>Accounts and subscriptions (account records, internal accounts excluded)</h2>${table(['Measure', 'Value'], [
    ['New accounts in the period', newAccounts],
    ['Checkouts created in the period (GBP / USD / EUR)', `${byCur('GBP').length} / ${byCur('USD').length} / ${byCur('EUR').length}`],
    ['… of which completed', `${byCur('GBP').filter(r => r.completed_at).length} / ${byCur('USD').filter(r => r.completed_at).length} / ${byCur('EUR').filter(r => r.completed_at).length}`],
    ...subRows.map(([k, n]) => ['Subscriptions now: ' + k, n])])}
<h2>Where visits come from</h2>${table(['Country', 'Source', 'Visits'], sources.map(r => [r.g, r.source, r.n]))}
<h2>Referring sites</h2>${table(['Site', 'Page views'], referrers.map(r => [r.ref_host, r.n]))}
<h2>Landing pages</h2>${table(['Country', 'Page', 'Visits', 'From search engines'], landings.map(r => [r.g, r.path, r.n, r.organic]))}
<h2>Country shown on arrival</h2><p class="muted">The site's country on the first page of a visit, and why: the link (url), a choice remembered in the browser (pref), or the default (GB).</p>${table(['Visitor country', 'Site country', 'Chosen by', 'Visits'], marketShown.map(r => [r.g, r.market, r.how, r.n]))}
<h2>Searches by outcome</h2>${table(['Site country', 'Place understood as', 'Searches', 'No results'], outcomes.map(r => [r.market, r.kind, r.n, `${r.zero} (${pct(r.zero, r.n)})`]))}
<h2>Searches with no results</h2><p class="muted">Places only, reduced: a full UK postcode keeps its district, a ZIP+4 its five digits; addresses are not kept.</p>${table(['Site country', 'Search', 'Times'], zeroQ.map(r => [r.market, r.q, r.n]))}
<h2>Paywall views</h2>${table(['Country', 'Where', 'Views'], paywall.map(r => [r.g, r.context, r.n]))}
<h2>Excluded</h2>${table(['Reason', 'Events'], excluded.map(r => [r.reason, r.n]))}`;
}
