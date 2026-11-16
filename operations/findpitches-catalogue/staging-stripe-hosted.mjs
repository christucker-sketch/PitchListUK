// Real browser evidence; all cookies, hosted URLs and synthetic identities stay private.
import fs from 'node:fs';
import {createRequire} from 'node:module';
const dir='C:/Users/ChrisT/findpitches-private/stripe-test-2026-11-16-b';
const require=createRequire(dir+'/browser-tools/package.json');
const {chromium}=require('playwright');
const site='https://findpitches-catalogue-staging-site.ctucker.workers.dev';
const file=dir+'/hosted-private.json';
const state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
const save=()=>fs.writeFileSync(file,JSON.stringify(state,null,2),{mode:0o600});
const checks=[];
const check=(name,ok)=>{checks.push({name,pass:!!ok});console.log((ok?'PASS ':'FAIL ')+name);if(!ok)throw Error(name);};
let browser,context,page;
async function call(route,body,operator=false){
 const cookies=await context.cookies(site);const csrf=cookies.find(c=>c.name==='fp_csrf')?.value??'';
 const headers={Origin:site,'x-csrf-token':csrf,...(operator?{Authorization:'Bearer '+state.operator}:{})};
 const r=body===undefined?await context.request.get(site+route,{headers}):await context.request.post(site+route,{headers,data:body});
 if(r.status()>=400)throw Error('site_http_'+r.status());return r.json();
}
try{
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 context=await browser.newContext(fs.existsSync(dir+'/browser-storage.json')?{storageState:dir+'/browser-storage.json'}:{});page=await context.newPage();
 if(!state.checkout_url){
  state.operator=fs.readFileSync('C:/Users/ChrisT/findpitches-private/staging-2026-11-15/staging-secrets.env','utf8').split(/\r?\n/).find(l=>l.startsWith('V3_PREVIEW_OPERATOR_TOKEN=')).split('=').slice(1).join('=').trim();
  await call('/preview/access',{},true);await call('/api/v3/session');
  state.email='fp-staging-hosted-'+Date.now().toString(36)+'@example.com';save();
  const login=await call('/preview/test-login',{email:state.email},true);await page.goto(site+login.dev_link);delete state.operator;save();
  check('hosted_fresh_account_signed_in',(await call('/api/v3/session')).signed_in===true);
  const checkout=await call('/api/v3/billing/checkout',{market:'GB',plan_id:'pro_monthly'});
  state.checkout_url=checkout.checkout_url;save();await context.storageState({path:dir+'/browser-storage.json'});
 }
 await page.goto(state.checkout_url,{waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForTimeout(6000);
 const text=await page.locator('body').innerText();
 check('hosted_checkout_stripe_origin',new URL(page.url()).hostname==='checkout.stripe.com');
 check('hosted_checkout_test_banner',/test mode|sandbox/i.test(text));
 check('hosted_checkout_seven_day_trial',/7.day|seven.day/i.test(text));
 check('hosted_checkout_monthly_price',/4[.,]99/.test(text)&&/month/i.test(text));
 console.log(JSON.stringify({text:text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[synthetic email]').replace(/https?:\S+/g,'[URL]').slice(0,2400),frames:page.frames().map(f=>{try{return new URL(f.url()).hostname}catch{return 'local'}}),inputs:await page.locator('input').evaluateAll(nodes=>nodes.map(n=>({id:n.id,name:n.name,type:n.type,placeholder:n.placeholder}))),buttons:await page.getByRole('button').allTextContents(),links:await page.getByRole('link').allTextContents()}));
 await page.screenshot({path:dir+'/hosted-checkout-private.png'});
 if(process.argv[2]==='cancel'){
  await page.getByRole('link',{name:'Back',exact:true}).click();await page.waitForURL(site+'/**',{timeout:30000});
  check('hosted_cancel_returns_without_entitlement',(await call('/api/v3/session')).access?.tier==='free');state.cancel_tested=true;save();
 }
 if(['fill','complete'].includes(process.argv[2])){
  for(const f of page.frames()){
   if(await f.locator('#linkAuthentication-emailInput').count()){
    if(await f.locator('#linkAuthentication-emailInput').isEditable())await f.locator('#linkAuthentication-emailInput').fill(state.email,{timeout:5000});
    await f.getByText('Card',{exact:true}).click({timeout:5000});
   }
  }
  await page.waitForTimeout(3000);
 }
 for(const frame of page.frames())if(frame!==page.mainFrame()&&frame.url().startsWith('https://js.stripe.com/')){
  const inputs=await frame.locator('input').evaluateAll(nodes=>nodes.map(n=>({id:n.id,name:n.name,type:n.type,placeholder:n.placeholder}))).catch(()=>[]);
  const body=(await frame.locator('body').innerText({timeout:1000}).catch(()=>''));
  if(inputs.length||body)console.log(JSON.stringify({frame_host:new URL(frame.url()).hostname,inputs,text:body.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[synthetic email]').replace(/https?:\S+/g,'[URL]').slice(0,1800)}));
 }
 if(process.argv[2]==='complete'){
  const form=await (async()=>{for(const f of page.frames())if(await f.locator('#payment-numberInput').count())return f;})();
  if(!form)throw Error('card_form_missing');
  for(const [selector,value] of [['#payment-numberInput','4242424242424242'],['#payment-expiryInput','1230'],['#payment-cvcInput','123'],['#payment-nameInput','FindPitches Staging Test'],['#payment-postalCodeInput','SW1A 1AA']])await form.locator(selector).fill(value);
  const country=form.locator('select');if(await country.count())await country.first().selectOption('GB');
  let confirmed=false;page.on('response',r=>{if(r.url()===site+'/api/v3/billing/confirm'&&r.status()===200)confirmed=true;});
  await form.getByRole('button',{name:'Start trial',exact:true}).click();await page.waitForURL(site+'/**',{timeout:90000});await page.waitForTimeout(6000);
  check('hosted_checkout_returned_to_staging',page.url().startsWith(site+'/'));
  check('hosted_owned_confirmation_succeeded',confirmed);
  const session=await call('/api/v3/session');check('hosted_checkout_unlocks_trial',session.access?.tier==='trial');
  state.completed=true;save();await context.storageState({path:dir+'/browser-storage.json'});
 }
}catch(e){console.log('hosted_error_'+String(e.message).split('\n')[0].replace(/https?:\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[private]').slice(0,180));process.exitCode=1;}
finally{if(context)await context.storageState({path:dir+'/browser-storage.json'});if(browser)await browser.close();fs.writeFileSync(dir+'/hosted-report.json',JSON.stringify({at:new Date().toISOString(),checks,completed:state.completed===true},null,2));}
