// Independent monitor: times, counts and status only. No listing URLs, no
// customer data.
//
// Every five minutes it looks at the catalogue's /health and, in production,
// at the customer site's public stats. It keeps the last result in KV, answers
// 200 or 503 on its own /health, and pushes a notification (ntfy topic held in
// the NTFY_TOPIC secret) when the state changes:
//   - two unhealthy samples in a row: alert, repeated every six hours;
//   - the first healthy sample afterwards: recovery notice;
//   - once a day after 08:00 UTC while healthy: a short "all well" message, so
//     that silence itself means the monitor has stopped.
const target = 'https://findpitches-catalogue-staging.ctucker.workers.dev/health';
const key = 'monitor:catalogue-staging:last';
const PRODUCTION = 'https://findpitches-catalogue.ctucker.workers.dev/health', SITE = 'https://findpitches.com/api/v3/stats';
const allowedTargets = new Set([target, PRODUCTION]);
const storageKey = env => (env.MONITOR_TARGET === PRODUCTION ? 'monitor:catalogue-production:last' : key);
const HOUR = 3600000;
const ageOf = (value, now) => { const time = Date.parse(value); return Number.isFinite(time) && time <= now + 300000 ? Math.max(0, now - time) : null; };

export function assess(body, { now = Date.now(), requireProducer = false, requireChecks = false } = {}) {
  const snapshot = ageOf(body?.snapshot_built_at, now), producer = ageOf(body?.deliveries?.producer?.last_at, now), checks = ageOf(body?.checks?.last_at, now), reasons = [];
  if (body?.ok !== true) reasons.push('catalogue_not_ok');
  if (snapshot === null || snapshot > 2 * HOUR) reasons.push('snapshot_missing_or_over_two_hours');
  if (requireProducer && (producer === null || producer > 6 * HOUR)) reasons.push('producer_missing_or_over_six_hours');
  // The timer runs every 30 minutes; three hours without one source check means the scheduler has stopped.
  if (requireChecks && (checks === null || checks > 3 * HOUR)) reasons.push('source_checks_missing_or_over_three_hours');
  return { checked_at: new Date(now).toISOString(), healthy: reasons.length === 0, reasons, snapshot_age_seconds: snapshot === null ? null : Math.floor(snapshot / 1000), producer_age_seconds: producer === null ? null : Math.floor(producer / 1000), producer_required: requireProducer,
    ...(requireChecks ? { checks_age_seconds: checks === null ? null : Math.floor(checks / 1000) } : {}) };
}

// The customer site's own answer: is it serving, is what it serves recent, and
// has the number of opportunities fallen off a cliff.
export function assessSite(stats, { now = Date.now(), minimum = {}, baseline = null } = {}) {
  const reasons = [], age = ageOf(stats?.as_of, now), total = Number(stats?.total), counts = { total: Number.isFinite(total) ? total : null };
  if (stats?.ok !== true || !Number.isFinite(total)) reasons.push('site_stats_not_ok');
  if (age === null || age > 3 * HOUR) reasons.push('site_snapshot_missing_or_over_three_hours');
  for (const [market, floor] of Object.entries(minimum)) {
    const n = Number(stats?.markets?.[market]?.count); counts[market] = Number.isFinite(n) ? n : null;
    if (!Number.isFinite(n) || n < floor) reasons.push('site_count_below_floor_' + market);
  }
  if (Number.isFinite(total) && baseline?.total > 0 && total < 0.85 * baseline.total) reasons.push('site_count_dropped_over_15_percent');
  return { reasons, counts, site_snapshot_age_seconds: age === null ? null : Math.floor(age / 1000) };
}

// Where alerts go. Either or both may be set as secrets:
//   ALERT_WEBHOOK_URL  an https incoming-webhook address (Slack, Discord, Teams, or an uptime
//                      service's inbound hook). It receives JSON with `text` and `content`.
//   NTFY_TOPIC         a private ntfy topic (NTFY_SERVER overrides https://ntfy.sh).
// Nothing but the status text is sent. The result names what happened, never the address.
async function notify(env, fetcher, title, lines, priority) {
  const text = title + '\n' + lines.join('\n'), results = [];
  const attempt = async (name, url, init) => {
    try { const r = await fetcher(url, { ...init, signal: AbortSignal.timeout(15000) }); results.push(name + ':' + (r.ok ? 'sent' : 'failed_http_' + r.status)); }
    catch (error) { results.push(name + ':failed:' + String(error?.message ?? 'unknown').replace(/https?:\S+/g, '[url]').slice(0, 60)); }
  };
  if (/^https:\/\/[^\s]{10,500}$/.test(env.ALERT_WEBHOOK_URL ?? '')) await attempt('webhook', env.ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text, title, priority }) });
  if (/^[A-Za-z0-9_-]{16,64}$/.test(env.NTFY_TOPIC ?? '')) await attempt('ntfy', (/^https:\/\/[a-z0-9.-]+$/.test(env.NTFY_SERVER ?? '') ? env.NTFY_SERVER : 'https://ntfy.sh') + '/' + env.NTFY_TOPIC, { method: 'POST', headers: { Title: title, Priority: priority, Tags: priority === 'default' ? 'white_check_mark' : 'warning' }, body: lines.join('\n') });
  return results.length ? results.join(' ') : 'not_configured';
}
const plainFetch = (url, options) => fetch(url, options);
export async function sample(env, { fetcher = plainFetch, now = Date.now() } = {}) {
  let report;
  try {
    const url = env.MONITOR_TARGET ?? target;
    if (!allowedTargets.has(url)) throw Error('monitor_target_not_allowed');
    const transport = env.CATALOGUE_HEALTH ? (u, options) => env.CATALOGUE_HEALTH.fetch(u, options) : fetcher;
    const r = await transport(url, { signal: AbortSignal.timeout(15000), redirect: 'manual' });
    if (!r.ok) throw Error('target_http_' + r.status);
    report = assess(await r.json(), { now, requireProducer: env.REQUIRE_PRODUCER === 'true', requireChecks: env.REQUIRE_CHECKS === 'true' });
  } catch (error) {
    report = { checked_at: new Date(now).toISOString(), healthy: false, reasons: ['catalogue_unreachable_or_invalid'], failure: String(error.message ?? 'unknown').replace(/https?:\S+/g, '[target]').slice(0, 120) };
  }
  let previous = {};
  try { previous = JSON.parse(await env.MONITOR_KV.get?.(storageKey(env))) ?? {}; } catch { /* first sample */ }
  let baseline = previous.baseline ?? null;
  if (env.MONITOR_SITE === 'true') {
    let site;
    try {
      const r = await fetcher(SITE, { signal: AbortSignal.timeout(20000), redirect: 'manual', headers: { 'user-agent': 'findpitches-monitor/1.0' } });
      if (!r.ok) throw Error('site_http_' + r.status);
      const minimum = Object.fromEntries(['GB', 'US'].map(m => [m, Number(env['MIN_' + m])]).filter(([, n]) => Number.isFinite(n) && n > 0));
      site = assessSite(await r.json(), { now, minimum, baseline });
    } catch (error) { site = { reasons: ['site_stats_unreachable'], counts: {}, site_failure: String(error.message ?? 'unknown').slice(0, 60) }; }
    report = { ...report, ...site, reasons: [...report.reasons, ...site.reasons], healthy: report.healthy && site.reasons.length === 0 };
    // The comparison figure moves at most once a day and only while healthy, so
    // the slow daily decline by date rules never trips it and a sudden loss does.
    if (report.healthy && Number.isFinite(report.counts?.total) && (!baseline || now - Date.parse(baseline.at) > 24 * HOUR)) baseline = { total: report.counts.total, at: new Date(now).toISOString() };
  }
  const streak = report.healthy ? 0 : (previous.unhealthy_streak ?? 0) + 1, today = new Date(now).toISOString().slice(0, 10);
  let alerting = previous.alerting === true, last_alert_at = previous.last_alert_at ?? null, heartbeat_day = previous.heartbeat_day ?? null, notification = null;
  const summary = ['Checked ' + report.checked_at, report.counts?.total != null ? 'Opportunities: ' + report.counts.total + (report.counts.GB != null ? ' (UK ' + report.counts.GB + ', US ' + report.counts.US + ')' : '') : null, report.snapshot_age_seconds != null ? 'Snapshot age: ' + Math.round(report.snapshot_age_seconds / 60) + ' min' : null].filter(Boolean);
  if (!report.healthy && streak >= 2 && (!alerting || !last_alert_at || now - Date.parse(last_alert_at) > 6 * HOUR)) {
    notification = await notify(env, fetcher, 'FindPitches ALERT', ['Problem: ' + report.reasons.join(', '), ...summary], 'urgent');
    alerting = true; last_alert_at = new Date(now).toISOString();
  } else if (report.healthy && alerting) {
    notification = await notify(env, fetcher, 'FindPitches recovered', summary, 'high'); alerting = false;
  } else if (report.healthy && heartbeat_day !== today && new Date(now).getUTCHours() >= 8) {
    notification = await notify(env, fetcher, 'FindPitches daily check: healthy', summary, 'default'); heartbeat_day = today;
  }
  await env.MONITOR_KV.put(storageKey(env), JSON.stringify({ ...report, source: 'scheduled', unhealthy_streak: streak, alerting, last_alert_at, heartbeat_day, baseline, ...(notification ? { last_notification: notification, last_notification_at: new Date(now).toISOString() } : { last_notification: previous.last_notification ?? null, last_notification_at: previous.last_notification_at ?? null }) }), { expirationTtl: 86400 });
  if (!report.healthy) console.error(JSON.stringify({ code: 'catalogue_health_alert', ...report }));
  return report;
}

export default {
  scheduled(_event, env, ctx) { ctx.waitUntil(sample(env)); },
  async fetch(request, env) {
    const url = new URL(request.url);
    // Proves the notification path end to end. Needs the MONITOR_TEST_TOKEN secret as the bearer value.
    if (url.pathname === '/notify-test' && request.method === 'POST') {
      const secret = env.MONITOR_TEST_TOKEN ?? env.NTFY_TOPIC;
      if (!secret || secret.length < 24 || request.headers.get('authorization') !== 'Bearer ' + secret) return new Response('Not found', { status: 404 });
      return Response.json({ notification: await notify(env, plainFetch, 'FindPitches test alert', ['This is a test of the FindPitches monitor notification path.', 'Sent ' + new Date().toISOString()], 'high') });
    }
    if (url.pathname !== '/health' || request.method !== 'GET') return new Response('Not found', { status: 404 });
    let report; try { report = JSON.parse(await env.MONITOR_KV.get(storageKey(env))); } catch { }
    const age = report ? Date.now() - Date.parse(report.checked_at) : Infinity;
    const fresh = Number.isFinite(age) && age >= -300000 && age <= 900000;
    return Response.json(report ? { ...report, monitor_fresh: fresh } : { healthy: false, monitor_fresh: false, reasons: ['monitor_has_no_sample'] }, { status: report?.healthy && fresh ? 200 : 503, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  }
};
