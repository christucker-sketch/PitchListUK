import test from 'node:test';import assert from 'node:assert/strict';
import monitor,{assess,sample} from '../../platform/findpitches-catalogue/monitor.mjs';
const now=Date.parse('2026-11-16T14:00:00Z'),ago=ms=>new Date(now-ms).toISOString();
test('fresh snapshot passes; producer is required only after delivery is activated',()=>{
 const body={ok:true,snapshot_built_at:ago(60000)};
 assert.equal(assess(body,{now}).healthy,true);
 assert.equal(assess(body,{now,requireProducer:true}).healthy,false);
 body.deliveries={producer:{last_at:ago(3600000)}};assert.equal(assess(body,{now,requireProducer:true}).healthy,true);
});
test('missing, old or implausibly future timestamps fail closed',()=>{
 for(const timestamp of [null,'invalid',ago(7200001),ago(-600000)])assert.equal(assess({ok:true,snapshot_built_at:timestamp},{now}).healthy,false);
 assert.equal(assess({ok:false,snapshot_built_at:ago(1)},{now}).healthy,false);
});
test('scheduled samples retain health evidence without copying source payloads',async()=>{
 let stored;const env={MONITOR_KV:{put:async(k,v)=>{stored={key:k,value:JSON.parse(v)};}}};
 await sample(env,{now,fetcher:async()=>Response.json({ok:true,snapshot_built_at:ago(1),private_data:'must_not_be_retained'})});
 assert.equal(stored.key,'monitor:catalogue-staging:last');assert.equal(stored.value.source,'scheduled');assert.equal(stored.value.healthy,true);assert.equal(stored.value.private_data,undefined);
});
test('monitor endpoint rejects stale samples and missing evidence',async()=>{
 const request=new Request('https://monitor.example/health');
 for(const value of [null,JSON.stringify({healthy:true,checked_at:'2020-01-01'})])assert.equal((await monitor.fetch(request,{MONITOR_KV:{get:async()=>value}})).status,503);
 assert.equal((await monitor.fetch(request,{MONITOR_KV:{get:async()=>JSON.stringify({healthy:true,checked_at:new Date().toISOString()})}})).status,200);
});
test('production monitor uses a separate status key and only the pinned production health URL',async()=>{
 let stored;const env={MONITOR_TARGET:'https://findpitches-catalogue.ctucker.workers.dev/health',MONITOR_KV:{put:async(k,v)=>{stored={key:k,value:JSON.parse(v)};}}};
 await sample(env,{now,fetcher:async url=>{assert.equal(url,env.MONITOR_TARGET);return Response.json({ok:true,snapshot_built_at:ago(1)});}});
 assert.equal(stored.key,'monitor:catalogue-production:last');assert.equal(stored.value.healthy,true);
 env.MONITOR_TARGET='https://unapproved.example/health';const original=console.error;console.error=()=>{};try{await sample(env,{now,fetcher:()=>{throw Error('unapproved target must not be fetched');}});}finally{console.error=original;}
 assert.equal(stored.value.healthy,false);
});
test('scheduled monitor uses its explicit service binding for same-account Worker health',async()=>{
 let stored,calls=0;const env={CATALOGUE_HEALTH:{fetch:async(url,options)=>{calls++;assert.equal(options.redirect,'manual');assert.equal(url,'https://findpitches-catalogue-staging.ctucker.workers.dev/health');return Response.json({ok:true,snapshot_built_at:ago(1000)});}},MONITOR_KV:{put:async(_k,v)=>{stored=JSON.parse(v);}}};
 await sample(env,{now,fetcher:()=>{throw Error('public Worker-to-Worker fetch must not be used');}});assert.equal(calls,1);assert.equal(stored.healthy,true);
});
import {assessSite} from '../../platform/findpitches-catalogue/monitor.mjs';
test('a stopped source-check scheduler, a failing site, a stale site snapshot and a collapsed count are each detected',()=>{
 assert.equal(assess({ok:true,snapshot_built_at:ago(1),checks:{last_at:ago(3600000)}},{now,requireChecks:true}).healthy,true);
 assert.deepEqual(assess({ok:true,snapshot_built_at:ago(1),checks:{last_at:ago(4*3600000)}},{now,requireChecks:true}).reasons,['source_checks_missing_or_over_three_hours']);
 assert.deepEqual(assess({ok:true,snapshot_built_at:ago(1)},{now,requireChecks:true}).reasons,['source_checks_missing_or_over_three_hours']);
 const stats=(total,gb,us,age=60000)=>({ok:true,as_of:ago(age),total,markets:{GB:{count:gb},US:{count:us}}}),minimum={GB:180,US:600};
 assert.deepEqual(assessSite(stats(1287,282,984),{now,minimum,baseline:{total:1287}}).reasons,[]);
 assert.deepEqual(assessSite(stats(1250,270,960),{now,minimum,baseline:{total:1287}}).reasons,[],'the slow daily decline is not an alert');
 assert.deepEqual(assessSite(stats(1000,282,700),{now,minimum,baseline:{total:1287}}).reasons,['site_count_dropped_over_15_percent']);
 assert.deepEqual(assessSite(stats(1100,100,984),{now,minimum,baseline:{total:1100}}).reasons,['site_count_below_floor_GB']);
 assert.deepEqual(assessSite(stats(1287,282,984,4*3600000),{now,minimum}).reasons,['site_snapshot_missing_or_over_three_hours']);
 assert.ok(assessSite({ok:false},{now,minimum}).reasons.includes('site_stats_not_ok'));
});
test('alerts need two bad samples, repeat after six hours, announce recovery and send one daily heartbeat',async()=>{
 const sent=[];let stored=null,health={ok:true,snapshot_built_at:null},clock=Date.parse('2026-11-17T09:00:00Z');
 const env={MONITOR_TARGET:'https://findpitches-catalogue.ctucker.workers.dev/health',NTFY_TOPIC:'fixture-topic-0123456789abcdef',ALERT_WEBHOOK_URL:'https://hooks.fixture.example.org/in',MONITOR_KV:{get:async()=>stored,put:async(_k,v)=>{stored=v;}}};
 const fetcher=async(url,options)=>{if(String(url).startsWith('https://ntfy.sh/')){sent.push(options.headers.Title);return new Response('{}');}if(String(url)==='https://hooks.fixture.example.org/in'){assert.ok(JSON.parse(options.body).text.includes('FindPitches'));return new Response('ok');}return Response.json({...health,snapshot_built_at:health.snapshot_built_at??new Date(clock-60000).toISOString()});};
 const original=console.error;console.error=()=>{};t=>t;
 try{
  await sample(env,{now:clock,fetcher});assert.deepEqual(sent,['FindPitches daily check: healthy']);
  clock+=300000;await sample(env,{now:clock,fetcher});assert.equal(sent.length,1,'one heartbeat a day');
  health={ok:false};clock+=300000;await sample(env,{now:clock,fetcher});assert.equal(sent.length,1,'a single bad sample does not alert');
  clock+=300000;await sample(env,{now:clock,fetcher});assert.equal(sent.at(-1),'FindPitches ALERT');assert.equal(sent.length,2);
  clock+=300000;await sample(env,{now:clock,fetcher});assert.equal(sent.length,2,'no repeat inside six hours');
  clock+=6*3600000+1;await sample(env,{now:clock,fetcher});assert.equal(sent.length,3);
  health={ok:true,snapshot_built_at:null};clock+=300000;await sample(env,{now:clock,fetcher});assert.equal(sent.at(-1),'FindPitches recovered');
 }finally{console.error=original;}
});
