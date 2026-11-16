// Continuation of the genuinely completed-and-lapsed hosted customer journey.
import fs from 'node:fs';import {createRequire} from 'node:module';
const dir='C:/Users/ChrisT/findpitches-private/stripe-test-2026-11-16-b';
const {chromium}=createRequire(dir+'/browser-tools/package.json')('playwright');
const site='https://findpitches-catalogue-staging-site.ctucker.workers.dev';
const setup=JSON.parse(fs.readFileSync(dir+'/stripe-test-private.json','utf8'));
const finish=JSON.parse(fs.readFileSync(dir+'/finish-private.json','utf8'));
const key=fs.readFileSync('C:/Users/ChrisT/findpitches-private/credentials/stripe-test-key.txt','utf8').trim();
const checks=[];let browser,context,failure=null;
const check=(name,pass)=>{checks.push({name,pass:!!pass});console.log((pass?'PASS ':'FAIL ')+name);if(!pass)throw Error(name);};
async function stripe(route){if(!key.startsWith('sk_test_'))throw Error('test_key_required');const r=await fetch('https://api.stripe.com/v1'+route,{headers:{Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20'},signal:AbortSignal.timeout(30000)});const d=await r.json();if(!r.ok||d.livemode===true||d.data?.some(o=>o.livemode!==false))throw Error('stripe_test_read_failed');return d;}
async function call(route,body){const cookies=await context.cookies(site);const r=await context.request.fetch(site+route,{method:body?'POST':'GET',headers:{Origin:site,'x-csrf-token':cookies.find(c=>c.name==='fp_csrf')?.value??''},...(body?{data:body}:{})});const data=await r.json();if(r.status()>=400)throw Error('site_http_'+r.status()+'_'+(data.error??'failed'));return data;}
try{
 check('renewal_key_test_prefix',key.startsWith('sk_test_'));
 const endpoint=await stripe('/webhook_endpoints/'+setup.webhook_id);check('renewal_test_staging_endpoint',endpoint.livemode===false&&endpoint.url===site+'/api/v3/stripe/webhook');
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});context=await browser.newContext({storageState:dir+'/browser-storage.json'});const page=await context.newPage();
 check('returning_account_signed_in_and_lapsed',(await call('/api/v3/session')).signed_in===true&&(await call('/api/v3/session')).access?.tier==='free');
 const body={market:'GB',plan_id:'pro_monthly'},first=await call('/api/v3/billing/checkout',body),again=await call('/api/v3/billing/checkout',body);
 check('completed_checkout_reservation_409_resolved',first.checkout_url?.startsWith('https://checkout.stripe.com/'));
 check('unfinished_renewal_checkout_idempotent',again.checkout_url===first.checkout_url);
 finish.returning_checkout=first.checkout_url;fs.writeFileSync(dir+'/finish-private.json',JSON.stringify(finish,null,2),{mode:0o600});
 await page.goto(first.checkout_url,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(5000);
 const text=await page.locator('body').innerText();check('returning_hosted_no_free_trial',/4[.,]99/.test(text)&&!/7 days free|7.day trial|try FindPitches/i.test(text));
 console.log(JSON.stringify({main_text:text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[synthetic email]').slice(0,1800),links:await page.getByRole('link').allTextContents(),buttons:await page.getByRole('button').allTextContents()}));
 const back=page.getByRole('link',{name:/Back|Return/i});await back.first().waitFor({state:'visible',timeout:15000});
 console.log(JSON.stringify({back_count:await back.count(),back_visible:await back.first().isVisible().catch(()=>false)}));
 await back.first().click({noWaitAfter:true,timeout:10000});await page.waitForURL(site+'/**',{timeout:30000});
 check('hosted_cancellation_returns_to_staging',page.url().startsWith(site+'/pricing.html')&&new URL(page.url()).searchParams.get('checkout')==='cancelled');
 check('cancel_return_grants_no_entitlement',(await call('/api/v3/session')).access?.tier==='free');
 const resumed=await call('/api/v3/billing/checkout',body);check('cancelled_unfinished_checkout_reused',resumed.checkout_url===first.checkout_url);
 await page.goto(resumed.checkout_url,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(5000);
 let form;for(const f of page.frames())if(await f.locator('#linkAuthentication-emailInput').count()){form=f;break;}if(!form)throw Error('hosted_form_missing');
 await form.getByText('Card',{exact:true}).click({timeout:10000});await page.waitForTimeout(1000);
 const country=form.locator('select');if(await country.count())await country.first().selectOption('GB');
 for(const [selector,value] of [['#payment-numberInput','4242424242424242'],['#payment-expiryInput','1230'],['#payment-cvcInput','123'],['#payment-nameInput','FindPitches Staging Test'],['#payment-postalCodeInput','SW1A 1AA']])await form.locator(selector).fill(value);
 let confirmed=false;page.on('response',r=>{if(r.url()===site+'/api/v3/billing/confirm'&&r.status()===200)confirmed=true;});
 console.log(JSON.stringify({payment_buttons:await form.getByRole('button').allTextContents()}));
 await form.getByRole('button',{name:/^(Subscribe|Pay and subscribe)$/}).click({timeout:15000});await page.waitForURL(site+'/**',{timeout:90000});await page.waitForTimeout(5000);
 check('returning_hosted_owned_confirmation',confirmed);check('returning_hosted_pro_without_trial',(await call('/api/v3/session')).access?.tier==='pro');
 const subs=(await stripe('/subscriptions?customer='+finish.customer+'&status=all&limit=10')).data;
 const renewed=subs.find(s=>s.status==='active');check('provider_renewal_has_no_trial',renewed&&renewed.trial_start===null&&renewed.trial_end===null&&renewed.items.data[0].price.id===setup.price_id);
 const sessions=(await stripe('/checkout/sessions?customer='+finish.customer+'&limit=10')).data;
 check('renewal_paid_499_test_pence',sessions.some(s=>s.subscription===renewed.id&&s.status==='complete'&&s.payment_status==='paid'&&s.amount_total===499));
 const list=await call('/api/v3/opportunities?market=GB&page_size=1'),opportunity=(await call('/api/v3/opportunities/'+list.results[0].id)).opportunity;
 const application=opportunity.access.application_url;check('renewal_unlocks_gb',opportunity.access.locked===false&&!!application);
 await page.goto(site+'/opportunity.html?id='+encodeURIComponent(opportunity.id));await page.waitForTimeout(2500);check('renewal_rendered_application_visible',await page.locator('a').evaluateAll((links,url)=>links.some(a=>a.href===url),application));
 const oldCookies=await context.cookies(site),stolen=oldCookies.find(c=>c.name==='__Host-fp_v3_session');
 await page.goto(site+'/account.html');await page.waitForTimeout(2000);const signout=page.getByRole('button',{name:/sign out/i});await signout.click({timeout:10000});await page.waitForTimeout(2000);
 check('browser_logout_signed_out',(await call('/api/v3/session')).signed_in===false);
 const revoked=await context.request.get(site+'/api/v3/session',{headers:{Cookie:oldCookies.map(c=>c.name+'='+c.value).join('; ')}});check('old_session_cookie_revoked',!!stolen&&(await revoked.json()).signed_in===false);
 const anonymous=(await call('/api/v3/opportunities/'+opportunity.id)).opportunity;check('anonymous_api_redacted',anonymous.access.locked===true&&!anonymous.access.application_url&&!anonymous.access.source_url);
 await page.goto(site+'/opportunity.html?id='+encodeURIComponent(opportunity.id));await page.waitForTimeout(2500);check('anonymous_browser_link_redacted',!await page.locator('a').evaluateAll((links,url)=>links.some(a=>a.href===url),application));
}catch(e){failure=/^[a-z0-9_]+$/.test(e.message)?e.message:'hosted_renewal_failed';console.error(failure);process.exitCode=1;}
finally{if(context)await context.storageState({path:dir+'/browser-storage.json'});if(browser)await browser.close();fs.writeFileSync(dir+'/renewal-report.json',JSON.stringify({at:new Date().toISOString(),result:failure?'failed':'passed',error:failure,checks},null,2));}
