// Operator-only settings orchestration. Never uploads application code.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';

const root='C:/Users/ChrisT/findpitches-private';
const keyFile=root+'/credentials/stripe-test-key.txt';
const dir=root+'/stripe-test-2026-11-16-b';
const site='https://findpitches-catalogue-staging-site.ctucker.workers.dev';
const worker='findpitches-catalogue-staging-site';
const action=process.argv[2];
const secretNames=['STRIPE_SECRET_KEY','STRIPE_PRICE_ID','STRIPE_PORTAL_CONFIGURATION_ID','STRIPE_WEBHOOK_SECRET'];
const ensure=(ok,message)=>{if(!ok)throw Error(message);};
const readState=()=>JSON.parse(fs.readFileSync(dir+'/stripe-test-private.json','utf8'));
const write=(name,data)=>fs.writeFileSync(dir+'/'+name,JSON.stringify(data,null,2)+'\n',{mode:0o600});
async function main(){
 const key=fs.readFileSync(keyFile,'utf8').trim();ensure(key.startsWith('sk_test_'),'test_key_required');
 if(['setup','run','teardown'].includes(action)){
  const env={...process.env,STRIPE_TEST_KEY:key,SITE_URL:site};
  if(action==='run'){
   const source=fs.readFileSync(root+'/staging-2026-11-15/staging-secrets.env','utf8');
   env.SITE_OPERATOR_TOKEN=source.split(/\r?\n/).find(l=>l.startsWith('V3_PREVIEW_OPERATOR_TOKEN='))?.split('=').slice(1).join('=').trim();
   ensure(env.SITE_OPERATOR_TOKEN,'operator_required');
  }
  const result=spawnSync(process.execPath,['operations/findpitches-catalogue/staging-subscription-check.mjs','--'+action,'--state',dir,...(action==='run'?['--out',dir+'/subscription-report.json']:[])],{env,encoding:'utf8',timeout:600000});
  // Runner's output contract contains only checks, object IDs and sanitized errors.
  process.stdout.write(result.stdout??'');if(result.status!==0)process.stderr.write(String(result.stderr??'').replace(/sk_(test|live)_[A-Za-z0-9]+|whsec_[A-Za-z0-9]+/g,'[REDACTED]').slice(0,1200));ensure(result.status===0,'runner_'+action+'_failed');return;
 }
 const source=fs.readFileSync('C:/Users/ChrisT/AppData/Roaming/xdg.config/.wrangler/config/default.toml','utf8');
 const token=source.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];ensure(token,'cloudflare_auth_required');
 const api=async(route,{method='GET',body}={})=>{
  const r=await fetch('https://api.cloudflare.com/client/v4'+route,{method,headers:{Authorization:'Bearer '+token,...(body&&! (body instanceof FormData)?{'Content-Type':'application/json'}:{})},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});
  const d=await r.json();if(!r.ok||!d.success){console.error(JSON.stringify({cloudflare_status:r.status,error_codes:(d.errors??[]).map(e=>e.code),error_messages:(d.errors??[]).map(e=>String(e.message).replace(/sk_(test|live)_[A-Za-z0-9]+|whsec_[A-Za-z0-9]+/g,'[REDACTED]'))}));throw Error('cloudflare_http_'+r.status);}return d.result;
 };
 const accounts=await api('/accounts');ensure(accounts.length===1,'single_cloudflare_account_required');
 const base='/accounts/'+accounts[0].id+'/workers/scripts/';
 async function inspect(name,db){
  const settings=await api(base+name+'/settings');
  const bindings=settings.bindings;
  ensure(bindings.filter(b=>b.type==='d1').length===1&&bindings.find(b=>b.type==='d1')?.id===db,'staging_database_required');
  ensure(bindings.filter(b=>b.type==='kv_namespace').length===1&&bindings.find(b=>b.type==='kv_namespace')?.namespace_id==='38c425b4e661440c9f2b86f17a1d178f','staging_kv_required');
  ensure(bindings.every(b=>['plain_text','secret_text','d1','kv_namespace','assets'].includes(b.type)),'unexpected_binding_type');
  const deployments=await api(base+name+'/deployments');
  ensure(deployments.deployments[0].versions.length===1&&deployments.deployments[0].versions[0].percentage===100,'single_active_version_required');
  return {settings,version:deployments.deployments[0].versions[0].version_id};
 }
 const before=await inspect(worker,'5197ce4f-d575-40c0-901a-0c28d651ef31');
 const catalogue=await inspect('findpitches-catalogue-staging','5fc6707a-9cc2-41db-a72a-300ba85e76f2');
 ensure(before.settings.bindings.find(b=>b.name==='V3_CUSTOMER_MODE')?.text==='restricted_shadow_preview','preview_mode_required');
 ensure(before.settings.bindings.find(b=>b.name==='CATALOGUE_SOURCE')?.text==='snapshot','snapshot_required');
 ensure(catalogue.settings.bindings.find(b=>b.name==='CATALOGUE_CHECKS_ENABLED')?.text==='false','source_checks_must_stay_off');
 fs.mkdirSync(dir,{recursive:true});
 if(action==='verify'||action==='verify-deployed'){
  const config=JSON.parse(fs.readFileSync('operations/findpitches-catalogue/staging/wrangler.site.jsonc','utf8').replace(/^\s*\/\/.*$/gm,''));
  ensure(config.name===worker&&config.routes.length===0&&config.d1_databases[0].database_id==='5197ce4f-d575-40c0-901a-0c28d651ef31'&&config.kv_namespaces[0].id==='38c425b4e661440c9f2b86f17a1d178f','exact_staging_config_required');
  ensure(Object.entries(config.vars).every(([n,v])=>before.settings.bindings.find(b=>b.name===n)?.text===v),'disabled_staging_baseline_required');
  const normalize=b=>[...b].sort((a,b)=>a.name.localeCompare(b.name));
  if(action==='verify'){if(!fs.existsSync(dir+'/deployment-before.json'))write('deployment-before.json',before);else write('final-staging-check.json',before);}
  else {const prior=JSON.parse(fs.readFileSync(dir+'/deployment-before.json','utf8'));ensure(isDeepStrictEqual(normalize(prior.settings.bindings),normalize(before.settings.bindings)),'deployment_bindings_changed');write('deployment-after.json',before);}
  console.log(JSON.stringify({staging_verified:true,version:before.version,catalogue_version:catalogue.version,bindings_preserved:true,stripe_secret_bindings:before.settings.bindings.filter(b=>secretNames.includes(b.name)).length}));return;
 }
 if(action==='preflight'){
  ensure(!fs.existsSync(dir+'/cloudflare-baseline.json'),'baseline_already_exists');write('cloudflare-baseline.json',before);
  console.log(JSON.stringify({staging_bindings_verified:true,site_version:before.version,catalogue_version:catalogue.version,application_upload:false}));return;
 }
 ensure(['enable','disable'].includes(action),'unknown_action');
 const baseline=JSON.parse(fs.readFileSync(dir+'/cloudflare-baseline.json','utf8'));
 const changes=action==='enable'?{V3_STRIPE_MODE:'test',V3_CHECKOUT_ENABLED:'test'}:{V3_STRIPE_MODE:'unconfigured',V3_CHECKOUT_ENABLED:'disabled'};
 const extras=[];
 if(action==='enable'){
  ensure(!baseline.settings.bindings.some(b=>secretNames.includes(b.name)),'existing_stripe_config_refused');
  const state=readState();ensure(state.site===site&&state.portal_id&&state.webhook_id&&state.price_id&&state.webhook_secret,'complete_setup_required');
  for(const route of ['/products/'+state.product_id,'/prices/'+state.price_id,'/billing_portal/configurations/'+state.portal_id,'/webhook_endpoints/'+state.webhook_id]){
   const r=await fetch('https://api.stripe.com/v1'+route,{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(30000)});const resource=await r.json();
   ensure(r.ok&&resource.livemode===false,'stripe_test_resource_required');
   if(route.startsWith('/webhook_endpoints/'))ensure(resource.url===site+'/api/v3/stripe/webhook','exact_staging_webhook_required');
   if(route.startsWith('/prices/'))ensure(resource.product===state.product_id&&resource.currency==='gbp'&&resource.unit_amount===499&&resource.recurring?.interval==='month','owned_test_price_required');
  }
  const values=[key,state.price_id,state.portal_id,state.webhook_secret];secretNames.forEach((name,i)=>extras.push({name,type:'secret_text',text:values[i]}));
 }
 const versions=await api(base+worker+'/versions');ensure(versions.items[0].id===before.version,'active_must_equal_latest');
 const bindings=before.settings.bindings.filter(b=>!secretNames.includes(b.name)).map(b=>Object.hasOwn(changes,b.name)?{name:b.name,type:'plain_text',text:changes[b.name]}:{name:b.name,type:'inherit',version_id:'latest'});
 const form=new FormData();form.set('settings',new Blob([JSON.stringify({bindings:[...bindings,...extras]})],{type:'application/json'}),'settings.json');
 await api(base+worker+'/settings',{method:'PATCH',body:form});
 if(action==='disable'){
  // Cloudflare preserves secrets omitted from a settings PATCH. Delete only
  // names proved absent in this run's original baseline, then verify absence.
  for(const name of secretNames){
   ensure(!baseline.settings.bindings.some(b=>b.name===name),'baseline_secret_must_be_preserved');
   if(before.settings.bindings.some(b=>b.name===name))await api(base+worker+'/secrets/'+encodeURIComponent(name),{method:'DELETE'});
  }
 }
 const after=await inspect(worker,'5197ce4f-d575-40c0-901a-0c28d651ef31');
 if(action==='disable')ensure(!after.settings.bindings.some(b=>secretNames.includes(b.name)),'introduced_secrets_not_removed');
 ensure(Object.entries(changes).every(([n,v])=>after.settings.bindings.find(b=>b.name===n)?.text===v),'billing_settings_not_applied');
 const unaffected=b=>b.filter(x=>!secretNames.includes(x.name)&&!Object.hasOwn(changes,x.name)).sort((a,b)=>a.name.localeCompare(b.name));
 ensure(isDeepStrictEqual(unaffected(before.settings.bindings),unaffected(after.settings.bindings)),'unrelated_bindings_changed');
 write('settings-'+action+'.json',{at:new Date().toISOString(),version:after.version,changes,unrelated_bindings_preserved:true,application_upload:false});
 console.log(JSON.stringify({settings_action:action,verified:true,unrelated_bindings_preserved:true,application_upload:false,version:after.version}));
}
main().catch(e=>{console.error(/^[a-z0-9_]+$/.test(e.message)?e.message:'validation_operation_failed');process.exitCode=1;});
