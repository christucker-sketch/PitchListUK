// Deletes only explicitly identified run-owned TEST customers/open Checkouts.
// Setup product/price/portal/endpoint cleanup remains in the original runner.
import fs from 'node:fs';
const root='C:/Users/ChrisT/findpitches-private',dir=root+'/stripe-test-2026-11-16-b';
const key=fs.readFileSync(root+'/credentials/stripe-test-key.txt','utf8').trim();
const files=['stripe-test-private.json','hosted-private.json','lifecycle-private.json'];
const states=files.map(f=>JSON.parse(fs.readFileSync(dir+'/'+f,'utf8')));
const report={at:new Date().toISOString(),customers:[],open_checkouts_expired:0};
async function stripe(route,method='GET',params=null){
 if(!key.startsWith('sk_test_'))throw Error('test_key_required');
 if(!/^\/(customers|subscriptions|webhook_endpoints|checkout\/sessions)(\/|\?)/.test(route))throw Error('cleanup_route_refused');
 if(route.startsWith('/subscriptions/')&&method!=='GET')throw Error('subscription_inventory_read_only');
 const r=await fetch('https://api.stripe.com/v1'+route,{method,headers:{Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20',...(params?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(params?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(30000)});const d=await r.json();
 if(!r.ok||d.livemode===true||d.data?.some(x=>x.livemode!==false))throw Error('test_cleanup_http_'+r.status);return d;
}
async function main(){
 const endpoint=await stripe('/webhook_endpoints/'+states[0].webhook_id);
 if(endpoint.livemode!==false||endpoint.url!=='https://findpitches-catalogue-staging-site.ctucker.workers.dev/api/v3/stripe/webhook')throw Error('owned_staging_endpoint_required');
 const paused=await stripe('/webhook_endpoints/'+endpoint.id,'POST',{disabled:'true'});if(paused.status!=='disabled')throw Error('endpoint_pause_unconfirmed');report.endpoint_paused=true;report.endpoint_id=endpoint.id;
 const runner=await stripe('/subscriptions/'+states[0].accounts.subscriber.subscription_id);
 const previous=await stripe('/customers/'+runner.customer);if(previous.deleted!==true)throw Error('runner_customer_not_deleted');report.previously_deleted_runner_customer_verified=true;
 const emails=new Set([states[1].email,states[2].email,...Object.values(states[0].accounts??{}).map(a=>a.email)].filter(Boolean));
 for(const email of emails){
  if(!/^fp-staging-[a-z0-9-]+@example\.com$/.test(email))throw Error('synthetic_identity_required');
  const owners=(await stripe('/customers?email='+encodeURIComponent(email)+'&limit=10')).data;
  for(const owner of owners){
   if(owner.email!==email||owner.livemode!==false||!/^cusv3_/.test(owner.metadata?.findpitches_v3_customer_id??''))throw Error('owned_test_customer_required');
   const sessions=await stripe('/checkout/sessions?customer='+owner.id+'&limit=100');if(sessions.has_more)throw Error('cleanup_session_inventory_incomplete');
   for(const session of sessions.data)if(session.status==='open'){const expired=await stripe('/checkout/sessions/'+session.id+'/expire','POST');if(expired.status!=='expired')throw Error('checkout_expiration_unconfirmed');report.open_checkouts_expired++;}
   const deleted=await stripe('/customers/'+owner.id,'DELETE');if(deleted.deleted!==true)throw Error('customer_deletion_unconfirmed');
   const verified=await stripe('/customers/'+owner.id);if(verified.deleted!==true)throw Error('customer_deletion_not_verified');report.customers.push({id:owner.id,deleted_verified:true});
   fs.writeFileSync(dir+'/customer-cleanup-report.json',JSON.stringify(report,null,2));
  }
 }
 report.complete=true;fs.writeFileSync(dir+'/customer-cleanup-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
main().catch(e=>{console.error(/^[a-z0-9_]+$/.test(e.message)?e.message:'cleanup_failed');process.exitCode=1;});
