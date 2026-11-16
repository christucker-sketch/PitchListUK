// Apply the audited launch policy (prepare-audited-launch.py output) to a
// catalogue Worker through its operator review route, then rebuild the
// snapshot and prove that no excluded listing is in it.
//
//   CATALOGUE_URL=https://<worker origin> CATALOGUE_OPERATOR_TOKEN=... \
//     node operations/findpitches-catalogue/apply-launch-policy.mjs --policy <audited-launch-policy.json> --out <receipt.json> [--snapshot-out <private snapshot copy>]
//
// Applying it again changes nothing. A listing the catalogue does not hold is
// counted as absent, not as a failure. The token is never printed.
import fs from 'node:fs';
const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const origin = process.env.CATALOGUE_URL, token = process.env.CATALOGUE_OPERATOR_TOKEN, policyFile = value('--policy'), outFile = value('--out'), snapshotOut = value('--snapshot-out');
if (!origin || !token || !policyFile || !outFile) { console.error('usage: CATALOGUE_URL=... CATALOGUE_OPERATOR_TOKEN=... apply-launch-policy.mjs --policy <file> --out <receipt> [--snapshot-out <file>]'); process.exit(2); }
const url = new URL(origin);
if (url.protocol !== 'https:' || url.pathname !== '/') { console.error('CATALOGUE_URL must be an https origin with no path'); process.exit(2); }
const policy = JSON.parse(fs.readFileSync(policyFile, 'utf8')), headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
const ACTIONS = ['EXCLUDE-PERMANENT', 'EXCLUDE-DUPLICATE', 'EXCLUDE-UNTIL-REOPENS', 'HOLD', 'PUBLISH'];
if (!Array.isArray(policy.decisions) || policy.decisions.some(d => !/^ent_[a-f0-9]{32}$/.test(d.id) || !['approved', 'rejected'].includes(d.review) || !ACTIONS.includes(d.action))) { console.error('policy file is not valid'); process.exit(2); }
const call = async (path, body) => { const r = await fetch(url.origin + path, { method: body === null ? 'GET' : 'POST', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120000) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const results = [], failures = [];
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < policy.decisions.length) {
    const d = policy.decisions[next++], r = await call('/review', { id: d.id, review: d.review, policy: { action: d.action, evidence_ref: policy.evidence_ref } });
    if (r.status === 200) results.push({ id: d.id, country: d.country, action: d.action, status: r.body.status, reason: r.body.reason ?? null });
    else if (r.status === 404 && r.body.error === 'listing_not_found') results.push({ id: d.id, country: d.country, action: d.action, status: 'absent' });
    else failures.push({ id: d.id, http: r.status, error: r.body.error ?? null });
  }
}));
if (failures.length) { fs.writeFileSync(outFile, JSON.stringify({ failures }, null, 2) + '\n'); console.error(failures.length + ' decisions failed; no snapshot was built. Fix the cause and run again.'); process.exit(1); }
const built = await call('/snapshot', {}), status = await call('/status', null);
if (built.status !== 200 || status.status !== 200) { console.error('snapshot or status failed: ' + built.status + ' / ' + status.status); process.exit(1); }
// The published rows themselves: no rejected listing may be published, whatever the snapshot groups.
const count = (country, state, reason) => status.body.counts.filter(c => c.country === country && c.status === state && (reason === undefined || c.reason === reason)).reduce((n, c) => n + c.n, 0);
const rejected = policy.decisions.filter(d => d.review === 'rejected'), applied = results.filter(r => r.status !== 'absent');
const stillPublished = results.filter(r => rejected.some(d => d.id === r.id) && r.status === 'published');
const temporary = policy.decisions.filter(d => ['HOLD', 'EXCLUDE-UNTIL-REOPENS'].includes(d.action) && applied.some(r => r.id === d.id));
const missingRecord = temporary.filter(d => { try { const p = JSON.parse(status.body.meta['review-policy:' + d.id]); return !(p.kind === 'temporary_hold' && p.restore_review === 'auto'); } catch { return true; } });
const receipt = { at: new Date().toISOString(), catalogue: url.origin, audit_sha256: policy.audit_sha256 ?? null, decisions: policy.decisions.length, applied: applied.length, absent: results.length - applied.length,
  by_action: Object.fromEntries(ACTIONS.map(a => [a, applied.filter(r => r.action === a).length])), temporary_holds_recorded: temporary.length - missingRecord.length,
  snapshot: { built_at: built.body.built_at, opportunities: built.body.count, listings: built.body.listings },
  published_listings: { GB: count('GB', 'published'), US: count('US', 'published') }, operator_rejected: { GB: count('GB', 'suppressed', 'operator_rejected'), US: count('US', 'suppressed', 'operator_rejected') },
  rejected_still_published: stillPublished.map(r => r.id), temporary_hold_records_missing: missingRecord.map(d => d.id) };
fs.writeFileSync(outFile, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt, null, 2));
if (stillPublished.length || missingRecord.length) { console.error('DO NOT PROCEED: an excluded listing is still published, or a temporary hold has no release record.'); process.exit(1); }
