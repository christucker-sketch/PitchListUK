// Bounded run reconciliation and final hosted assertions. No application upload.
import fs from 'node:fs';import {createRequire} from 'node:module';
const root='C:/Users/ChrisT/findpitches-private',dir=root+'/stripe-test-2026-11-16-b';
const setup=JSON.parse(fs.readFileSync(dir+'/stripe-test-private.json','utf8'));
const hosted=JSON.parse(fs.readFileSync(dir+'/hosted-private.json','utf8'));
const life=JSON.parse(fs.readFileSync(dir+'/lifecycle-private.json','utf8'));
const privateFile=dir+'/finish-private.json',state=fs.existsSync(privateFile)?JSON.parse(fs.readFileSync(privateFile,'utf8')):{};
const save=()=>fs.writeFileSync(privateFile,JSON.stringify(state,null,2),{mode:0o600});
const key=fs.readFileSync(root+'/credentials/stripe-test-key.txt','utf8').trim();
const site='https://findpitches-catalogue-staging-site.ctucker.workers.dev';
const require=createRequire(dir+'/browser-tools/package.json'),{request,chromium}=require('playwright');
const checks=[];let browser,api,failure=null;
const check=(name,pass)=>{checks.push({name,pass:!!pass});console.log((pass?'PASS ':'FAIL ')+name);if(!pass)throw Error(name);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function stripe(route,params=null,method=params?'POST':'GET'){
 if(!key.startsWith('sk_test_'))throw Error('test_key_required');
 if(!/^\/(customers|subscriptions|checkout\/sessions|webhook_endpoints)(\/|\?|$)/.test(route))throw Error('stripe_route_refused');
 const r=await fetch('https://api.stripe.com/v1'+route,{method,headers:{Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20',...(params?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(params?{body:new URLSearchParams(params)}:{}),signal:AbortSignal.timeout(30000)});const d=await r.json();
 if(!r.ok||d.livemode===true||d.data?.some(x=>x.livemode===true))throw Error('stripe_test_http_'+r.status);return d;
}
async function call(route,body){const cookies=(await api.storageState()).cookies;const r=await api.fetch(site+route,{method:body?'POST':'GET',headers:{Origin:site,'x-csrf-token':cookies.find(c=>c.name==='fp_csrf')?.value??''},...(body?{data:body}:{})});const d=await r.json();if(r.status()>=400)throw Error('site_http_'+r.status());return d;}
const safe=text=>text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[synthetic email]').replace(/https?:\S+/g,'[URL]');
try{
 check('credential_test_prefix',key.startsWith('sk_test_'));
 const owners=await stripe('/customers?email='+encodeURIComponent(hosted.email)+'&limit=2');check('hosted_one_test_customer',owners.data.length===1&&owners.data[0].livemode===false);state.customer=owners.data[0].id;save();
 const subscriptions=(await stripe('/subscriptions?customer='+state.customer+'&status=all&limit=10')).data;check('hosted_one_subscription',subscriptions.length===1);let sub=subscriptions[0];state.subscription=sub.id;save();
 check('hosted_provider_seven_day_trial',sub.trial_end-sub.trial_start===604800);check('hosted_subscription_owned',sub.metadata.findpitches_v3_customer_id===owners.data[0].metadata.findpitches_v3_customer_id&&sub.items.data[0].price.id===setup.price_id);
 const sessions=(await stripe('/checkout/sessions?customer='+state.customer+'&limit=10')).data;
 check('hosted_session_complete_no_initial_charge',sessions.some(s=>s.status==='complete'&&s.subscription===sub.id&&s.amount_total===0&&s.payment_status==='paid'));
 api=await request.newContext({storageState:dir+'/browser-storage.json'});
 const access=await call('/api/v3/session');console.log(JSON.stringify({hosted_access:access.access?.tier,provider_status:sub.status,cancel_at_period_end:sub.cancel_at_period_end,portal_report_exists:fs.existsSync(dir+'/portal-report.json')}));
 if(process.argv[2]==='inspect'){
  const lifeSub=await stripe('/subscriptions/'+life.subscription);console.log(JSON.stringify({lifecycle_status:lifeSub.status,endpoint_status:(await stripe('/webhook_endpoints/'+setup.webhook_id)).status}));
 }else if(process.argv[2]==='portal'){
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});const page=await browser.newPage();
  const portal=await call('/api/v3/billing/portal',{});await page.goto(portal.url,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(3000);
  check('hosted_portal_origin',new URL(page.url()).hostname==='billing.stripe.com');
  if(!sub.cancel_at_period_end){
   await page.getByRole('link',{name:'Cancel subscription',exact:true}).click({timeout:10000});await page.waitForTimeout(2000);
   console.log(JSON.stringify({portal_confirmation_text:safe(await page.locator('body').innerText()).slice(0,1700),buttons:await page.getByRole('button').allTextContents()}));
   await page.getByRole('button',{name:'Cancel subscription',exact:true}).click({timeout:10000});await page.waitForTimeout(3000);
  }
  sub=await stripe('/subscriptions/'+sub.id);check('portal_cancelled_at_period_end',sub.cancel_at_period_end===true&&sub.status==='trialing');
  const paidThrough=await call('/api/v3/session');check('portal_cancel_retains_trial_access',paidThrough.access?.tier==='trial'&&paidThrough.access.cancel_at_period_end===true);
  state.portal_cancelled=true;save();
  console.log(JSON.stringify({portal_after_text:safe(await page.locator('body').innerText()).slice(0,1600),links:await page.getByRole('link').allTextContents(),buttons:await page.getByRole('button').allTextContents()}));
 }else if(process.argv[2]==='final-tests'){
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const context=await browser.newContext({storageState:dir+'/browser-storage.json'}),page=await context.newPage();
  const portal=await call('/api/v3/billing/portal',{});await page.goto(portal.url,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(2000);
  if(sub.cancel_at_period_end){
   await page.getByRole('link',{name:"Don't cancel subscription",exact:true}).click({timeout:10000});await page.waitForTimeout(2000);
   console.log(JSON.stringify({resume_buttons:await page.getByRole('button').allTextContents()}));
   const confirm=page.getByRole('button',{name:/^(Renew subscription|Don't cancel subscription|Keep subscription)$/i});if(await confirm.count())await confirm.click({timeout:10000});
   await page.waitForTimeout(2000);sub=await stripe('/subscriptions/'+sub.id);check('portal_resume_clears_cancellation',sub.cancel_at_period_end===false);
  }
  const list=await call('/api/v3/opportunities?market=GB&page_size=5');const opportunity=(await call('/api/v3/opportunities/'+list.results[0].id)).opportunity;
  const application=opportunity.access.application_url;check('hosted_trial_api_unlocked',opportunity.access.locked===false&&!!application);
  await page.goto(site+'/opportunity.html?id='+encodeURIComponent(opportunity.id));await page.waitForTimeout(3000);
  check('hosted_trial_rendered_application_link',await page.locator('a').evaluateAll((links,url)=>links.some(a=>a.href===url),application));
  const us=await call('/api/v3/opportunities?market=US&page_size=1');check('hosted_trial_us_api_redacted',us.results.length>0&&us.results.every(o=>o.access.locked&&!o.access.application_url&&!o.access.source_url));
  await stripe('/subscriptions/'+sub.id,null,'DELETE');await sleep(4000);
  let lapsed=await call('/api/v3/session');if(lapsed.access?.tier!=='free'){console.log('WAIT hosted_lapse_refresh_65_seconds');await sleep(65000);lapsed=await call('/api/v3/session');}
  check('hosted_lapsed_account_free',lapsed.access?.tier==='free');
  const redacted=(await call('/api/v3/opportunities/'+opportunity.id)).opportunity;check('hosted_lapse_api_redacted',redacted.access.locked===true&&!redacted.access.application_url&&!redacted.access.source_url);
  await page.reload();await page.waitForTimeout(3000);check('hosted_lapse_rendered_link_redacted',!await page.locator('a').evaluateAll((links,url)=>links.some(a=>a.href===url),application));
  const returning=await call('/api/v3/billing/checkout',{market:'GB',plan_id:'pro_monthly'});state.returning_checkout=returning.checkout_url;save();
  await page.goto(returning.checkout_url,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(5000);
  const checkoutText=await page.locator('body').innerText();check('hosted_returning_checkout_no_second_trial',/4[.,]99/.test(checkoutText)&&!/7 days free|7.day trial|try FindPitches/i.test(checkoutText));
  // Use the actual visible merchant back control when available.
  const back=page.getByRole('link',{name:'Back',exact:true});
  console.log(JSON.stringify({back_controls:await back.count(),back_visible:await back.first().isVisible().catch(()=>false)}));
  if(await back.first().isVisible().catch(()=>false)){
   await back.first().click({timeout:10000});await page.waitForURL(site+'/**',{timeout:30000});check('hosted_cancel_return_keeps_free',(await call('/api/v3/session')).access?.tier==='free');state.cancel_return_tested=true;save();
  }
  await call('/api/v3/session/logout',{});check('hosted_logout_revokes_session',(await call('/api/v3/session')).signed_in===false);
  await page.goto(site+'/opportunity.html?id='+encodeURIComponent(opportunity.id));await page.waitForTimeout(3000);check('signed_out_rendered_link_redacted',!await page.locator('a').evaluateAll((links,url)=>links.some(a=>a.href===url),application));
  state.final_tests_completed=true;save();
 }
}catch(e){failure=/^[a-z0-9_]+$/.test(e.message)?e.message:'finish_step_failed';console.error(failure);process.exitCode=1;}
finally{if(api)await api.dispose();if(browser)await browser.close();fs.writeFileSync(dir+'/finish-'+process.argv[2]+'-report.json',JSON.stringify({at:new Date().toISOString(),checks,result:failure?'failed':'passed',error:failure},null,2));}
