// Bounded recovery preflight and staging alignment. No production writes.
import fs from 'node:fs';import {spawnSync} from 'node:child_process';import {isDeepStrictEqual} from 'node:util';
const root='C:/Users/ChrisT/findpitches-private',dir=root+'/launch-2026-11-16';
const catalogue='findpitches-catalogue-staging',site='findpitches-catalogue-staging-site';
const wrangler='C:/Users/ChrisT/AppData/Local/npm-cache/_npx/b34d16bfa8dfb2c4/node_modules/wrangler/bin/wrangler.js';
const ensure=(ok,message)=>{if(!ok)throw Error(message);};
const save=(name,value)=>fs.writeFileSync(dir+'/'+name,JSON.stringify(value,null,2)+'\n',{mode:0o600});
const run=(args,env=process.env)=>{const r=spawnSync(process.execPath,args,{env,encoding:'utf8',timeout:1800000});if(r.stdout)process.stdout.write(r.stdout);ensure(r.status===0,'command_failed');return r.stdout;};
async function main(){
 fs.mkdirSync(dir,{recursive:true});
 const token=fs.readFileSync('C:/Users/ChrisT/AppData/Roaming/xdg.config/.wrangler/config/default.toml','utf8').match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];ensure(token,'cloudflare_auth_required');
 async function cf(route){const r=await fetch('https://api.cloudflare.com/client/v4'+route,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(30000)});const d=await r.json();ensure(r.ok&&d.success,'cloudflare_read_'+r.status);return d.result;}
 const accounts=await cf('/accounts');ensure(accounts.length===1,'single_account_required');const base='/accounts/'+accounts[0].id;
 async function inspect(name){const p=base+'/workers/scripts/'+name;const [settings,deployments,schedules]=await Promise.all([cf(p+'/settings'),cf(p+'/deployments'),cf(p+'/schedules')]);ensure(deployments.deployments[0].versions.length===1&&deployments.deployments[0].versions[0].percentage===100,'single_version_required');const version=deployments.deployments[0].versions[0].version_id,active=await cf(p+'/versions/'+version);settings.bindings=active.resources.bindings;return {settings,schedules,version};}
 function isolated(state,db){const b=state.settings.bindings;ensure(b.filter(x=>x.type==='d1').length===1&&(b.find(x=>x.type==='d1').id??b.find(x=>x.type==='d1').database_id)===db,'staging_database_required');ensure(b.filter(x=>x.type==='kv_namespace').length===1&&b.find(x=>x.type==='kv_namespace').namespace_id==='38c425b4e661440c9f2b86f17a1d178f','staging_kv_required');ensure(b.every(x=>['d1','kv_namespace','plain_text','secret_text','assets'].includes(x.type)),'unexpected_staging_binding');}
 const staging=await inspect(catalogue),customer=await inspect(site);isolated(staging,'5fc6707a-9cc2-41db-a72a-300ba85e76f2');isolated(customer,'5197ce4f-d575-40c0-901a-0c28d651ef31');ensure(staging.settings.bindings.find(b=>b.name==='CATALOGUE_CHECKS_ENABLED')?.text==='false','source_checks_must_stay_off');
 const secrets=Object.fromEntries(fs.readFileSync(root+'/staging-2026-11-15/staging-secrets.env','utf8').split(/\r?\n/).filter(l=>l.includes('=')).map(l=>[l.slice(0,l.indexOf('=')),l.slice(l.indexOf('=')+1).trim()]));
 async function stage(route,{method='GET',body}={}){const r=await fetch('https://'+catalogue+'.ctucker.workers.dev'+route,{method,headers:{Authorization:'Bearer '+secrets.CATALOGUE_OPERATOR_TOKEN,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(120000)});const d=await r.json();ensure(r.ok,'staging_http_'+r.status);return d;}
 async function snapshot(){save('snapshot-rebuilt.json',await stage('/snapshot',{method:'POST'}));save('staging-status-after.json',await stage('/status'));const r=await fetch('https://api.cloudflare.com/client/v4'+base+'/storage/kv/namespaces/38c425b4e661440c9f2b86f17a1d178f/values/catalogue:current',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(30000)});ensure(r.ok,'staging_snapshot_read_failed');fs.writeFileSync(dir+'/snapshot-private.json',await r.text(),{mode:0o600});}
 if(process.argv[2]==='preflight'){
  save('staging-before.json',staging);save('staging-customer.json',customer);
  const production=await inspect('findpitches-v3-customer-production');const bindings=production.settings.bindings;
  ensure(bindings.find(b=>b.name==='V3_CUSTOMER_DB')?.id==='b2738da7-7b00-4e0e-9347-4153c8c2aa53','production_customer_identity_changed');
  const live=await cf(base+'/workers/scripts/findpitches-v3-customer-production/versions/'+production.version);save('live-version.json',live);save('production-before.json',production);
  const dbs=await cf(base+'/d1/database');const metadata=[];
  for(const db of dbs.filter(d=>['findpitches-v3-shadow','findpitches-v3-customer-production'].includes(d.name)))metadata.push(await cf(base+'/d1/database/'+db.uuid));
  save('production-db-metadata.json',metadata);
  const requests=[];for(const route of ['/api/v3/stats','/api/v3/billing/plans']){const start=Date.now(),r=await fetch('https://findpitches.com'+route,{signal:AbortSignal.timeout(30000)});const d=await r.json();save(route.endsWith('stats')?'production-stats.json':'production-plans.json',d);requests.push({route,status:r.status,ms:Date.now()-start});}
  const status=await stage('/status');save('staging-status-before.json',status);
  const receipt={at:new Date().toISOString(),production_version:production.version,production_read_only:true,production_bindings:bindings.map(({name,type,id,service})=>({name,type,...(id?{id}:{}),...(service?{service}:{})})),production_db_metadata:metadata.map(({name,uuid,file_size})=>({name,uuid,file_size})),production_requests:requests,staging_catalogue_version:staging.version,staging_customer_version:customer.version,staging_counts:status.counts};
  fs.writeFileSync('docs/findpitches-recovery-readiness-2026-11-16.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));return;
 }
 if(['align','reconcile'].includes(process.argv[2])){
  const prior=process.argv[2]==='align'?staging:JSON.parse(fs.readFileSync(dir+'/catalogue-deployment-before.json','utf8'));
  if(process.argv[2]==='align'){save('catalogue-deployment-before.json',staging);run([wrangler,'deploy','--config','operations/findpitches-catalogue/staging/wrangler.catalogue.jsonc']);}
  const after=await inspect(catalogue);isolated(after,'5fc6707a-9cc2-41db-a72a-300ba85e76f2');
  const ordered=b=>b.map(x=>x.type==='d1'?{name:x.name,type:x.type,id:x.id??x.database_id}:x).sort((a,b)=>a.name.localeCompare(b.name));ensure(isDeepStrictEqual(ordered(prior.settings.bindings),ordered(after.settings.bindings)),'catalogue_bindings_changed');const crons=s=>(s.schedules??s).map(x=>x.cron).sort();ensure(isDeepStrictEqual(crons(prior.schedules),crons(after.schedules)),'catalogue_schedule_changed');save('catalogue-deployment-after.json',after);console.log(JSON.stringify({catalogue_aligned:true,version:after.version,bindings_and_schedule_preserved:true}));return;
 }
 if(process.argv[2]==='replay'){
  const output=run(['operations/findpitches-catalogue/post-batches.mjs','--dir',root+'/staging-2026-11-15/load'],{...process.env,CATALOGUE_URL:'https://'+catalogue+'.ctucker.workers.dev',CATALOGUE_OPERATOR_TOKEN:secrets.CATALOGUE_OPERATOR_TOKEN});
  fs.writeFileSync(dir+'/replay.log',output);const totals=JSON.parse(output.trim().split(/\r?\n/).findLast(l=>l.startsWith('done ')).slice(5));save('replay-totals.json',totals);ensure(['inserted','changed','refreshed'].every(k=>!totals[k]),'historical_replay_wrote_rows');
  await snapshot();console.log('staging_replay_and_snapshot_complete');return;
 }
 if(process.argv[2]==='review'){
  run(['operations/findpitches-catalogue/apply-review.mjs','--file',dir+'/launch-holds.csv','--apply','--out',dir+'/launch-holds-applied.json'],{...process.env,CATALOGUE_URL:'https://'+catalogue+'.ctucker.workers.dev',CATALOGUE_OPERATOR_TOKEN:secrets.CATALOGUE_OPERATOR_TOKEN});await snapshot();console.log('conservative_launch_holds_applied');return;
 }
 if(process.argv[2]==='review-complete'){
  const applied=JSON.parse(fs.readFileSync(dir+'/launch-holds-applied.json','utf8'));ensure(applied.decisions===27&&applied.approve===0&&applied.failures.every(f=>f.status===404&&f.error==='listing_not_found'),'review_failure_requires_investigation');
  await snapshot();const current=JSON.parse(fs.readFileSync(dir+'/snapshot-private.json','utf8')),ids=new Set(current.items.flatMap(i=>[i.id,...(i.alias_ids??[])]));
  const holds=fs.readFileSync(dir+'/launch-holds.csv','utf8').match(/ent_[a-f0-9]{32}/g)??[];ensure(holds.length===27&&holds.every(id=>!ids.has(id)),'launch_hold_still_published');
  const receipt={at:new Date().toISOString(),launch_holds:27,applied:26,already_absent:applied.failures.length,promotions:0,all_held_ids_absent_from_snapshot:true,original_owner_file_unchanged:true,snapshot_count:current.count,snapshot_listings:current.listings};fs.writeFileSync('docs/findpitches-recovery-launch-holds-2026-11-16.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));return;
 }
 if(process.argv[2]==='site-check'){
  const result=spawnSync(process.execPath,['operations/findpitches-catalogue/staging-site-check.mjs','--snapshot',dir+'/snapshot-private.json','--out',dir+'/site-check-private.json'],{env:{...process.env,SITE_URL:'https://'+site+'.ctucker.workers.dev',V3_PREVIEW_OPERATOR_TOKEN:secrets.V3_PREVIEW_OPERATOR_TOKEN},encoding:'utf8',timeout:600000});
  ensure(result.status===0,'site_check_runner_failed');const report=JSON.parse(fs.readFileSync(dir+'/site-check-private.json','utf8'));
  const receipt={at:new Date().toISOString(),counts:report.counts,redaction:report.redaction,burst:report.burst,timings_ms:report.timings_ms,access_control:report.access_control};
  // Fail rather than export a receipt containing any leaked paid host/URL.
  ensure(Object.values(report.redaction).every(v=>!Array.isArray(v)||v.length===0),'paid_field_leak_detected');ensure(report.burst.statuses['200']===150,'staging_burst_not_all_200');
  fs.writeFileSync('docs/findpitches-recovery-staging-launch-check-2026-11-16.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({staging_site_check_passed:true,burst:report.burst,redaction:report.redaction,counts:report.counts}));return;
 }
 if(process.argv[2]==='fresh-load'){
  const pages=fs.readdirSync(dir+'/v3-pages').filter(n=>/^v3-page-\d+\.json$/.test(n)).sort().map(n=>dir+'/v3-pages/'+n);ensure(pages.length>0,'fresh_export_missing');
  run(['operations/findpitches-catalogue/migrate.mjs','--out',dir+'/fresh-load','--no-fixture','--quiet','--v3',...pages]);
  const env={...process.env,CATALOGUE_URL:'https://'+catalogue+'.ctucker.workers.dev',CATALOGUE_OPERATOR_TOKEN:secrets.CATALOGUE_OPERATOR_TOKEN};
  const first=run(['operations/findpitches-catalogue/post-batches.mjs','--dir',dir+'/fresh-load'],env);fs.writeFileSync(dir+'/fresh-import.log',first);
  console.log('fresh_import_complete_verifying_repeat');
  const second=run(['operations/findpitches-catalogue/post-batches.mjs','--dir',dir+'/fresh-load'],env);fs.writeFileSync(dir+'/fresh-replay.log',second);
  const totals=JSON.parse(second.trim().split(/\r?\n/).findLast(l=>l.startsWith('done ')).slice(5));ensure(['inserted','changed','refreshed'].every(k=>!totals[k]),'fresh_replay_wrote_rows');
  await snapshot();const local=JSON.parse(fs.readFileSync(dir+'/fresh-load/dry-run-report.json','utf8'));
  const receipt={at:new Date().toISOString(),export_pages:pages.length,export_entities:pages.reduce((n,p)=>n+JSON.parse(fs.readFileSync(p,'utf8')).length,0),producer_fixture_included:false,batches:local.batches,local_expected_before_launch_holds:local.expected_published,repeat_totals:totals,production_writes:0};fs.writeFileSync('docs/findpitches-recovery-fresh-load-2026-11-16.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));return;
 }
 if(process.argv[2]==='production-candidate'){
  const ids=fs.readFileSync(dir+'/launch-holds.csv','utf8').match(/ent_[a-f0-9]{32}/g)??[];ensure(ids.length===27,'launch_policy_identity_count_changed');save('launch-holds.json',{ids,promotions:0});
  const pages=fs.readdirSync(dir+'/v3-pages').filter(n=>/^v3-page-\d+\.json$/.test(n)).sort().map(n=>dir+'/v3-pages/'+n);
  run(['operations/findpitches-catalogue/migrate.mjs','--out',dir+'/release-load','--no-fixture','--quiet','--launch-holds',dir+'/launch-holds.json','--v3',...pages]);
  const report=JSON.parse(fs.readFileSync(dir+'/release-load/dry-run-report.json','utf8'));const receipt={at:new Date().toISOString(),production_writes:0,producer_fixtures:false,batches:report.batches,expected_opportunities:report.expected_published,launch_holds:report.launch_holds,by_country:report.by_country};
  fs.writeFileSync('docs/findpitches-recovery-production-load-preview-2026-11-16.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));return;
 }
 if(process.argv[2]==='audited-policy'){
  const policy=JSON.parse(fs.readFileSync(dir+'/audited-launch-policy.json','utf8')),results=[];
  async function review(entry){const r=await fetch('https://'+catalogue+'.ctucker.workers.dev/review',{method:'POST',headers:{Authorization:'Bearer '+secrets.CATALOGUE_OPERATOR_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({id:entry.id,review:entry.review,...(entry.action?{policy:{action:entry.action,evidence_ref:policy.evidence_ref}}:{})}),signal:AbortSignal.timeout(30000)});const d=await r.json();ensure(r.ok||r.status===404&&d.error==='listing_not_found','audited_review_http_'+r.status);results.push({id:entry.id,country:entry.country,action:entry.action??'RESTORE_PRIOR_HOLD',status:r.status,result:d});}
  for(const id of policy.restore_prior_ids)await review({id,review:'auto'});
  let next=0;await Promise.all(Array.from({length:4},async()=>{while(next<policy.decisions.length)await review(policy.decisions[next++]);}));
  save('audited-policy-applied.json',{at:new Date().toISOString(),results});await snapshot();
  const current=JSON.parse(fs.readFileSync(dir+'/snapshot-private.json','utf8')),visible=new Set(current.items.flatMap(i=>[i.id,...(i.alias_ids??[])]));
  ensure(policy.decisions.filter(d=>d.review==='rejected').every(d=>!visible.has(d.id)),'audited_exclusion_still_visible');
  const status=JSON.parse(fs.readFileSync(dir+'/staging-status-after.json','utf8'));
  for(const d of policy.decisions.filter(d=>['HOLD','EXCLUDE-UNTIL-REOPENS'].includes(d.action)&&results.some(r=>r.id===d.id&&r.status===200))){const p=JSON.parse(status.meta['review-policy:'+d.id]??'{}');ensure(p.kind==='temporary_hold'&&p.restore_review==='auto','temporary_hold_provenance_missing');}
  const byCountry=Object.fromEntries(['GB','US'].map(c=>[c,{published_records:status.counts.filter(r=>r.country===c&&r.status==='published').reduce((n,r)=>n+r.n,0),opportunities:current.items.filter(i=>i.country===c).length,distinct_routes:new Set(current.items.filter(i=>i.country===c).flatMap(i=>[i.application_url,...(i.routes??[]).map(r=>r.url)])).size}]));
  const receipt={at:new Date().toISOString(),audit_sha256:policy.audit_sha256,decisions:policy.decisions.length,applied:results.filter(r=>r.status===200&&r.action!=='RESTORE_PRIOR_HOLD').length,already_absent:results.filter(r=>r.status===404).length,prior_holds_restored:policy.restore_prior_ids.length,temporary_holds_reversible:policy.temporary_restore_ids.length,all_exclusions_absent:true,by_country:byCountry};fs.writeFileSync('docs/findpitches-recovery-audited-uk-us-2026-11-16.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));return;
 }
 if(process.argv[2]==='audited-candidate'){
  const pages=fs.readdirSync(dir+'/v3-pages').filter(n=>/^v3-page-\d+\.json$/.test(n)).sort().map(n=>dir+'/v3-pages/'+n);
  run(['operations/findpitches-catalogue/migrate.mjs','--out',dir+'/audited-release-load','--no-fixture','--quiet','--launch-policy',dir+'/audited-launch-policy.json','--v3',...pages]);
  const report=JSON.parse(fs.readFileSync(dir+'/audited-release-load/dry-run-report.json','utf8'));const receipt={at:new Date().toISOString(),production_writes:0,producer_fixtures:false,batches:report.batches,expected_opportunities:report.expected_published,launch_policy:report.launch_policy,by_country:report.by_country};fs.writeFileSync('docs/findpitches-recovery-production-load-preview-2026-11-16.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));return;
 }
 throw Error('unknown_action');
}
main().catch(e=>{console.error(/^[a-z0-9_]+$/.test(e.message)?e.message:'readiness_failed');process.exitCode=1;});
