import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {openLocalD1} from '../../operations/findpitches-v3/local-d1.mjs';
import worker from '../../platform/findpitches-v3/customer-worker.mjs';

// The public crawler identification page (/crawler): a static brand document that names the
// FindPitchesMycelium crawler, its User-Agent, robots.txt control and the contact address.
function setup(t){const db=openLocalD1(':memory:',{migrationsDirectory:new URL('../../operations/findpitches-v3/customer-production-migrations/',import.meta.url)});t.after(()=>db.close());return db;}
function env(db,reads){return {V3_CUSTOMER_DB:db,V3_CUSTOMER_MODE:'production_public',V3_STRIPE_MODE:'live',V3_CHECKOUT_ENABLED:'live',V3_PUBLIC_ENABLED:'true',V3_ACCOUNT_RECOVERY_ENABLED:'true',V3_PUBLIC_ORIGIN:'https://findpitches.com',V3_SESSION_SECRET:'fixture'.repeat(10),V3_PRODUCTION_OPERATOR_TOKEN:'operator_fixture'.repeat(5),
 V3_READY_API:{fetch:async()=>{reads.n++;throw Error('the crawler page must not read the catalogue');}},
 ASSETS:{fetch:async u=>{try{return new Response(fs.readFileSync(new URL('../../web/findpitches-v3-web/public/'+new URL(u).pathname.slice(1),import.meta.url)));}catch{return new Response('',{status:404});}}}};}

test('/crawler serves the crawler identification page, indexable, without reading the catalogue',async t=>{
 const db=setup(t),reads={n:0},e=env(db,reads),r=await worker.fetch(new Request('https://findpitches.com/crawler'),e),html=await r.text();
 assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/^text\/html/);assert.equal(r.headers.get('x-robots-tag'),'index,follow');assert.equal(reads.n,0);
 assert.match(html,/<title>About the FindPitches Crawler \| FindPitches<\/title>/);assert.match(html,/<h1>About the FindPitches Crawler<\/h1>/);
 assert.match(html,/<link rel="canonical" href="https:\/\/findpitches\.com\/crawler">/);assert.match(html,/<meta name="robots" content="index,follow">/);
 assert.match(html,/FindPitchesMycelium\/0\.2 \(\+https:\/\/findpitches\.com\/crawler\)/);
 assert.match(html,/User-agent: FindPitchesMycelium\nDisallow: \//);
 assert.match(html,/<a href="mailto:crawler@findpitches\.com">crawler@findpitches\.com<\/a>/);assert.match(html,/include the affected domain/);
 for(const point of ['Identify itself through its User-Agent','Respect robots.txt restrictions','how many requests it makes at once','does not try to get past logins, paywalls or CAPTCHAs','Avoid unnecessary load on websites','opt-out request for it has been received and processed'])assert.ok(html.includes(point),point);
});

test('the crawler page discloses no infrastructure: no addresses, hosts, machines or controls',async t=>{
 const db=setup(t),page=await (await worker.fetch(new Request('https://findpitches.com/crawler'),env(db,{n:0}))).text();
 assert.doesNotMatch(page,/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
 assert.doesNotMatch(page,/\.home\b|fpd-|J1900|J3455|BRIX|Raspberry|nftables|systemd|IPAddress|sudo|budget/i);
 assert.doesNotMatch(page,/@(?!findpitches\.com)[a-z0-9-]+\.[a-z]/i);
});

test('/crawler/ redirects to /crawler; preview stays noindex; other languages serve the page',async t=>{
 const db=setup(t),e=env(db,{n:0});
 const slash=await worker.fetch(new Request('https://findpitches.com/crawler/'),e);assert.equal(slash.status,301);assert.equal(slash.headers.get('location'),'/crawler');
 const fr=await worker.fetch(new Request('https://findpitches.com/lang/fr/crawler'),e);assert.equal(fr.status,200);assert.match(await fr.text(),/crawler@findpitches\.com/);
 const preview=await worker.fetch(new Request('https://findpitches.com/crawler'),{...e,V3_CUSTOMER_MODE:'restricted_shadow_preview'});
 assert.notEqual(preview.headers.get('x-robots-tag'),'index,follow');
 assert.notEqual((await worker.fetch(new Request('https://findpitches.com/crawlers'),e)).status,200);
});
