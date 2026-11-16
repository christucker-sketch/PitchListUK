import fs from 'node:fs';
import {createRequire} from 'node:module';
const dir='C:/Users/ChrisT/findpitches-private/stripe-test-2026-11-16-b';
const setup=JSON.parse(fs.readFileSync(dir+'/stripe-test-private.json','utf8'));
const file=dir+'/lifecycle-private.json';
const state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
const save=()=>fs.writeFileSync(file,JSON.stringify(state,null,2),{mode:0o600});
const site='https://findpitches-catalogue-staging-site.ctucker.workers.dev';
const checks=[];const check=(name,pass)=>{checks.push({name,pass:!!pass});console.log((pass?'PASS ':'FAIL ')+name);if(!pass)throw Error(name);};
const key=fs.readFileSync('C:/Users/ChrisT/findpitches-private/credentials/stripe-test-key.txt','utf8').trim();
const stripe=async(route,params=null,method=params?'POST':'GET')=>{
 if(!key.startsWith('sk_test_'))throw Error('test_key_required');
 if(!/^\/(customers|subscriptions|payment_methods|invoices|webhook_endpoints|checkout\/sessions)(\/|\?|$)/.test(route))throw Error('route_refused');
 const r=await fetch('https://api.stripe.com/v1'+route,{method,headers:{Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20',...(params?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(params?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(30000)});const d=await r.json();
 if(!r.ok||d.livemode===true||d.data?.some(x=>x.livemode===true))throw Error('stripe_test_http_'+r.status);return d;
};
const require=createRequire(dir+'/browser-tools/package.json');const {request,chromium}=require('playwright');let api,browser;
async function call(route,body){const cookies=(await api.storageState()).cookies;const r=await api.fetch(site+route,{method:body?'POST':'GET',headers:{Origin:site,'x-csrf-token':cookies.find(c=>c.name==='fp_csrf')?.value??''},...(body?{data:body}:{})});const data=await r.json();if(r.status()>=400)throw Error('site_http_'+r.status());return data;}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const endpoint=await stripe('/webhook_endpoints/'+setup.webhook_id);check('lifecycle_endpoint_is_staging_test',endpoint.livemode===false&&endpoint.url===site+'/api/v3/stripe/webhook');
 api=await request.newContext(fs.existsSync(dir+'/lifecycle-storage.json')?{storageState:dir+'/lifecycle-storage.json'}:{});
 if(!state.customer){
  const source=fs.readFileSync('C:/Users/ChrisT/findpitches-private/staging-2026-11-15/staging-secrets.env','utf8');const operator=source.split(/\r?\n/).find(l=>l.startsWith('V3_PREVIEW_OPERATOR_TOKEN=')).split('=').slice(1).join('=').trim();
  await api.post(site+'/preview/access',{headers:{Authorization:'Bearer '+operator}});await call('/api/v3/session');
  state.email='fp-staging-lifecycle-'+Date.now().toString(36)+'@example.com';save();
  const cookies=(await api.storageState()).cookies;const login=await api.post(site+'/preview/test-login',{headers:{Origin:site,Authorization:'Bearer '+operator,'x-csrf-token':cookies.find(c=>c.name==='fp_csrf')?.value??''},data:{email:state.email}});const link=(await login.json()).dev_link;await api.get(site+link);await api.storageState({path:dir+'/lifecycle-storage.json'});
  state.checkout=(await call('/api/v3/billing/checkout',{market:'GB',plan_id:'pro_monthly'})).checkout_url;save();
  const owners=await stripe('/customers?email='+encodeURIComponent(state.email)+'&limit=2');check('lifecycle_one_test_customer',owners.data.length===1&&owners.data[0].livemode===false);state.customer=owners.data[0].id;state.owner=owners.data[0].metadata.findpitches_v3_customer_id;save();
 }
 if(!state.subscription){
  const pm=await stripe('/payment_methods',{type:'card','card[token]':'tok_visa'});await stripe('/payment_methods/'+pm.id+'/attach',{customer:state.customer});state.good_card=pm.id;save();
  const sub=await stripe('/subscriptions',{customer:state.customer,'items[0][price]':setup.price_id,default_payment_method:pm.id,'metadata[findpitches_v3_customer_id]':state.owner,trial_period_days:'7'});state.subscription=sub.id;save();
 }
 await wait(5000);const session=await call('/api/v3/session');check('lifecycle_trial_access',session.access?.tier==='trial');
 const portal=await call('/api/v3/billing/portal',{});state.portal=portal.url;save();
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});const page=await browser.newPage();await page.goto(state.portal,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(4000);
 check('hosted_portal_loaded',new URL(page.url()).hostname==='billing.stripe.com');
 console.log(JSON.stringify({portal_text:(await page.locator('body').innerText()).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[synthetic email]').replace(/https?:\S+/g,'[URL]').slice(0,2500),buttons:await page.getByRole('button').allTextContents(),links:await page.getByRole('link').allTextContents()}));
 await page.screenshot({path:dir+'/portal-private.png'});
 // Scope subsequent endpoint suspension to the one run-owned endpoint.
 await stripe('/webhook_endpoints/'+setup.webhook_id,{disabled:'true'});state.endpoint_disabled=true;save();
 await stripe('/subscriptions/'+state.subscription,{cancel_at_period_end:'true'});console.log('WAIT independent_refresh_65_seconds');
 await wait(65000);
 const fallback=await call('/api/v3/session');check('independent_refresh_retains_trial_and_updates_cancellation',fallback.access?.tier==='trial'&&fallback.access.cancel_at_period_end===true);
 await stripe('/webhook_endpoints/'+setup.webhook_id,{disabled:'false'});state.endpoint_disabled=false;save();
 await stripe('/subscriptions/'+state.subscription,{cancel_at_period_end:'false'});
 const failCard=await stripe('/payment_methods/pm_card_chargeCustomerFail/attach',{customer:state.customer});
 await stripe('/subscriptions/'+state.subscription,{default_payment_method:failCard.id});
 const ended=await stripe('/subscriptions/'+state.subscription,{trial_end:'now'});state.invoice=ended.latest_invoice;save();
 if(typeof state.invoice!=='string')state.invoice=state.invoice?.id;
 let invoice=await stripe('/invoices/'+state.invoice);
 if(invoice.status==='draft')invoice=await stripe('/invoices/'+state.invoice+'/finalize',{});
 if(invoice.status==='open')try{await stripe('/invoices/'+state.invoice+'/pay',{});}catch(e){if(e.message!=='stripe_test_http_402')throw e;}
 const failed=await stripe('/subscriptions/'+state.subscription);check('provider_payment_failure_past_due',failed.status==='past_due'||failed.status==='unpaid');
 await wait(5000);let access=await call('/api/v3/session');if(access.access?.tier!=='free'){console.log('WAIT payment_failure_refresh_65_seconds');await wait(65000);access=await call('/api/v3/session');}
 check('payment_failure_removes_access',access.access?.tier==='free');
 await stripe('/subscriptions/'+state.subscription,{default_payment_method:state.good_card});await stripe('/invoices/'+state.invoice+'/pay',{payment_method:state.good_card});await wait(5000);
 let recovered=await call('/api/v3/session');if(recovered.access?.tier!=='pro'){console.log('WAIT recovery_refresh_65_seconds');await wait(65000);recovered=await call('/api/v3/session');}check('payment_recovery_restores_pro',recovered.access?.tier==='pro');
 await stripe('/subscriptions/'+state.subscription,null,'DELETE');await wait(5000);
 const checkout=await call('/api/v3/billing/checkout',{market:'GB',plan_id:'pro_monthly'});check('returning_customer_checkout_created',checkout.checkout_url?.startsWith('https://checkout.stripe.com/'));
 // Checkout Session retrieval does not expose subscription_data trial creation
 // parameters. Absence of that property cannot establish no-second-trial proof.
 state.returning_checkout_reused_original=checkout.checkout_url===state.checkout;save();
 console.log('PENDING returning_customer_no_second_trial_requires_hosted_confirmation');
 state.completed=true;save();
}catch(e){console.error(/^[a-z0-9_]+$/.test(e.message)?e.message:'lifecycle_failed');process.exitCode=1;}
finally{
 if(state.endpoint_disabled){try{await stripe('/webhook_endpoints/'+setup.webhook_id,{disabled:'false'});state.endpoint_disabled=false;save();}catch{console.error('endpoint_reenable_failed');process.exitCode=1;}}
 if(api)await api.dispose();if(browser)await browser.close();fs.writeFileSync(dir+'/lifecycle-report.json',JSON.stringify({at:new Date().toISOString(),checks,completed:state.completed===true},null,2));
}
