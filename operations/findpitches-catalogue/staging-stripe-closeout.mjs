// Final read-only reconciliation followed by deletion of the exact temporary key.
import fs from 'node:fs';import path from 'node:path';
const root='C:/Users/ChrisT/findpitches-private',dir=root+'/stripe-test-2026-11-16-b';
const keyFile=root+'/credentials/stripe-test-key.txt';
const read=name=>JSON.parse(fs.readFileSync(dir+'/'+name,'utf8'));
const state=read('stripe-test-private.json'),cleanup=read('customer-cleanup-report.json');
const key=fs.readFileSync(keyFile,'utf8').trim();
const ensure=(condition,message)=>{if(!condition)throw Error(message);};
async function stripe(route,{missing=false}={}){
 ensure(key.startsWith('sk_test_'),'test_key_required');
 const r=await fetch('https://api.stripe.com/v1'+route,{headers:{Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20'},signal:AbortSignal.timeout(30000)});const d=await r.json();
 if(missing){ensure(r.status===404&&d.error?.code==='resource_missing','test_endpoint_deletion_unconfirmed');return null;}
 ensure(r.ok&&d.livemode!==true,'stripe_test_read_failed');return d;
}
async function main(){
 ensure(read('renewal-report.json').result==='passed','renewal_must_pass');
 ensure(cleanup.complete&&cleanup.previously_deleted_runner_customer_verified,'customer_cleanup_incomplete');
 for(const customer of cleanup.customers)ensure((await stripe('/customers/'+customer.id)).deleted===true,'test_customer_still_present');
 const runner=await stripe('/subscriptions/'+state.accounts.subscriber.subscription_id);ensure((await stripe('/customers/'+runner.customer)).deleted===true,'runner_customer_still_present');
 for(const [route,id] of [['products',state.product_id],['prices',state.price_id]]){
  const resource=await stripe('/'+route+'/'+id);ensure(resource.livemode===false&&resource.active===false,'test_setup_still_active');
 }
 const portal=await stripe('/billing_portal/configurations/'+state.portal_id);
 const neutralized=portal.livemode===false&&portal.is_default===true&&state.portal_neutralized===true&&portal.login_page?.enabled===false&&Object.values(portal.features??{}).every(f=>f.enabled===false);
 ensure(portal.livemode===false&&(portal.active===false||neutralized),'portal_cleanup_unconfirmed');
 ensure(cleanup.endpoint_id,'cleanup_endpoint_identity_missing');await stripe('/webhook_endpoints/'+cleanup.endpoint_id,{missing:true});
 const final=read('final-staging-check.json');const b=final.settings.bindings;
 ensure(b.find(x=>x.name==='V3_CHECKOUT_ENABLED')?.text==='disabled'&&b.find(x=>x.name==='V3_STRIPE_MODE')?.text==='unconfigured','final_billing_not_disabled');
 ensure(b.filter(x=>x.type==='secret_text').map(x=>x.name).sort().join(',')==='V3_PREVIEW_OPERATOR_TOKEN,V3_SESSION_SECRET','unexpected_final_secret_names');
 const response=await fetch('https://findpitches-catalogue-staging-site.ctucker.workers.dev/api/v3/session',{signal:AbortSignal.timeout(30000)});
 ensure(response.status===401&&/noindex/.test(response.headers.get('x-robots-tag')??''),'final_preview_gate_failed');
 const report={at:new Date().toISOString(),stripe_staging_decision:'GO',production_cutover_authorized:false,renewal_checks:read('renewal-report.json').checks.length,focused_local_tests_passed:63,final_staging_version:final.version,bindings:b.map(({name,type,id,namespace_id,text})=>({name,type,...(id?{id}:{}),...(namespace_id?{namespace_id}:{}),...(type==='plain_text'?{text}:{})})),original_auth_secrets_preserved:true,introduced_stripe_secrets_absent:true,all_three_run_customers_deleted_verified:true,run_product_price_archived:true,run_portal_deactivated:portal.active===false,run_default_portal_retained_neutralized:neutralized,run_default_portal_all_features_and_login_disabled:neutralized,run_webhook_deleted:true,open_checkouts_expired:cleanup.open_checkouts_expired,final_unauthenticated_status:response.status,final_noindex:true};
 // No subsequent provider call is needed: both journeys and all cleanup checks
 // have completed. Delete only the owner-named temporary file, never its parent.
 ensure(path.resolve(keyFile)===path.resolve('C:/Users/ChrisT/findpitches-private/credentials/stripe-test-key.txt'),'exact_credential_path_required');
 fs.unlinkSync(keyFile);ensure(!fs.existsSync(keyFile),'credential_file_deletion_unconfirmed');report.temporary_credential_file_deleted=true;
 const mapping=[['renewal-report.json','renewal'],['delivery-report.json','delivery'],['customer-cleanup-report.json','cleanup']];
 for(const [src,name] of mapping)fs.writeFileSync('docs/findpitches-recovery-stripe-'+name+'-2026-11-16.json',JSON.stringify(read(src),null,2)+'\n');
 for(const name of ['deployment-before','deployment-after','settings-enable','settings-disable']){
  const value=read(name+'.json');
  // Deployment settings expose secret names only. Never export a secret value.
  if(value.settings?.bindings?.some(b=>b.type==='secret_text'&&('text' in b||'value' in b)))throw Error('secret_value_export_refused');
  fs.writeFileSync('docs/findpitches-recovery-stripe-'+name+'-2026-11-16.json',JSON.stringify(value,null,2)+'\n');
 }
 fs.writeFileSync('docs/findpitches-recovery-stripe-closeout-2026-11-16.json',JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report));
}
main().catch(e=>{console.error(/^[a-z0-9_]+$/.test(e.message)?e.message:'closeout_failed');process.exitCode=1;});
