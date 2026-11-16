// Read-only provider-event/deployed-receipt correlation, restricted to this run.
import fs from 'node:fs';
const dir='C:/Users/ChrisT/findpitches-private/stripe-test-2026-11-16-b';
const state=JSON.parse(fs.readFileSync(dir+'/stripe-test-private.json','utf8'));
const key=fs.readFileSync('C:/Users/ChrisT/findpitches-private/credentials/stripe-test-key.txt','utf8').trim();
async function main(){
 if(!key.startsWith('sk_test_'))throw Error('test_key_required');
 const stripe=async route=>{const r=await fetch('https://api.stripe.com/v1'+route,{headers:{Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20'},signal:AbortSignal.timeout(30000)});const d=await r.json();if(!r.ok||d.livemode===true||d.data?.some(x=>x.livemode!==false))throw Error('stripe_test_read_failed');return d;};
 const sub=await stripe('/subscriptions/'+state.accounts.subscriber.subscription_id);
 const life=JSON.parse(fs.readFileSync(dir+'/lifecycle-private.json','utf8'));
 const finish=JSON.parse(fs.readFileSync(dir+'/finish-private.json','utf8'));
 const customers=new Set([sub.customer,life.customer,finish.customer]);
 const events=(await stripe('/events?limit=100')).data.filter(e=>customers.has(e.data.object.customer));
 const source=fs.readFileSync('C:/Users/ChrisT/AppData/Roaming/xdg.config/.wrangler/config/default.toml','utf8');
 const token=source.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];if(!token)throw Error('cloudflare_auth_required');
 const api=async(route,body)=>{const r=await fetch('https://api.cloudflare.com/client/v4'+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});const d=await r.json();if(!r.ok||!d.success)throw Error('cloudflare_read_failed');return d.result;};
 const accounts=await api('/accounts');if(accounts.length!==1)throw Error('single_account_required');const base='/accounts/'+accounts[0].id;
 const settings=await api(base+'/workers/scripts/findpitches-catalogue-staging-site/settings');if(settings.bindings.find(x=>x.name==='V3_CUSTOMER_DB')?.id!=='5197ce4f-d575-40c0-901a-0c28d651ef31')throw Error('staging_db_required');
 const endpoint=await stripe('/webhook_endpoints/'+state.webhook_id);if(endpoint.url!=='https://findpitches-catalogue-staging-site.ctucker.workers.dev/api/v3/stripe/webhook')throw Error('staging_endpoint_required');
 const selected=events.filter(e=>endpoint.enabled_events.includes(e.type));if(!selected.length)throw Error('provider_events_missing');
 const result=await api(base+'/d1/database/5197ce4f-d575-40c0-901a-0c28d651ef31/query',{sql:'SELECT id,type,livemode,processed_at,error_code FROM stripe_webhook_receipts WHERE id IN ('+selected.map(()=>'?').join(',')+')',params:selected.map(e=>e.id)});
 const rows=result[0].results;
 const evidence=selected.map(e=>{const receipt=rows.find(r=>r.id===e.id&&r.livemode===0&&r.processed_at&&!r.error_code);return {event_id:e.id,type:e.type,test_mode:e.livemode===false,pending_webhooks:e.pending_webhooks,receipt_processed:!!receipt,deliberately_suppressed_for_fallback:!receipt&&e.data.object.customer===life.customer&&e.type==='customer.subscription.updated'&&e.data.object.status==='trialing'&&e.data.object.cancel_at_period_end===true};});
 const required=['checkout.session.completed','customer.subscription.updated','customer.subscription.deleted','invoice.payment_failed','invoice.payment_succeeded'];
 const report={at:new Date().toISOString(),source:'real Stripe event IDs matched to deployed D1 receipts; no synthetic posts',events:evidence,required_types_processed:required.every(type=>evidence.some(e=>e.type===type&&e.receipt_processed&&e.pending_webhooks===0)),all_selected_processed_or_deliberately_suppressed:evidence.every(e=>e.receipt_processed||e.deliberately_suppressed_for_fallback),all_selected_delivered:evidence.every(e=>e.pending_webhooks===0)};
 fs.writeFileSync(dir+'/delivery-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().catch(e=>{console.error(/^[a-z0-9_]+$/.test(e.message)?e.message:'delivery_check_failed');process.exitCode=1;});
