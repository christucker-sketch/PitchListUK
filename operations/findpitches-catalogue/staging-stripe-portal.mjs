import fs from 'node:fs';import {createRequire} from 'node:module';
const dir='C:/Users/ChrisT/findpitches-private/stripe-test-2026-11-16-b';
const state=JSON.parse(fs.readFileSync(dir+'/hosted-private.json','utf8'));
const require=createRequire(dir+'/browser-tools/package.json');const {chromium,request}=require('playwright');
let browser;const checks=[];const check=(name,pass)=>{checks.push({name,pass:!!pass});console.log((pass?'PASS ':'FAIL ')+name);if(!pass)throw Error(name);};
const safe=text=>text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[synthetic email]').replace(/https?:\S+/g,'[URL]');
try{
 const api=await request.newContext({storageState:dir+'/browser-storage.json'});const site='https://findpitches-catalogue-staging-site.ctucker.workers.dev';
 const cookies=(await api.storageState()).cookies;
 const response=await api.post(site+'/api/v3/billing/portal',{headers:{Origin:site,'x-csrf-token':cookies.find(c=>c.name==='fp_csrf')?.value??''},data:{}});
 check('owned_portal_session_created',response.status()===200);state.portal=(await response.json()).url;await api.dispose();
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});const page=await browser.newPage();await page.goto(state.portal,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(3000);
 check('portal_stripe_origin',new URL(page.url()).hostname==='billing.stripe.com');
 if(process.argv[2]==='cancel'){
  await page.getByRole('link',{name:'Cancel subscription',exact:true}).click();await page.waitForTimeout(2000);
  console.log(JSON.stringify({text:safe(await page.locator('body').innerText()).slice(0,2200),buttons:await page.getByRole('button').allTextContents(),links:await page.getByRole('link').allTextContents()}));
  const cancel=page.getByRole('button',{name:'Cancel subscription',exact:true});
  if(await cancel.count()){await cancel.click();await page.waitForTimeout(3000);check('portal_cancellation_confirmation',/cancel|ends|ending/i.test(await page.locator('body').innerText()));}
 }else console.log(JSON.stringify({text:safe(await page.locator('body').innerText()).slice(0,2400),buttons:await page.getByRole('button').allTextContents(),links:await page.getByRole('link').allTextContents()}));
}catch(e){console.error('portal_error_'+safe(String(e.message).split('\n')[0]).slice(0,160));process.exitCode=1;}
finally{if(browser)await browser.close();fs.writeFileSync(dir+'/portal-report.json',JSON.stringify({at:new Date().toISOString(),checks},null,2));}
