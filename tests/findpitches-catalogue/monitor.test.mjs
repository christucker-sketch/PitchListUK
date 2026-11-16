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
