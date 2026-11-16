// Independent monitor: times/status only, no listing URLs or customer data.
const target='https://findpitches-catalogue-staging.ctucker.workers.dev/health';
const key='monitor:catalogue-staging:last';
const allowedTargets=new Set([target,'https://findpitches-catalogue.ctucker.workers.dev/health']);
const storageKey=env=>env.MONITOR_TARGET==='https://findpitches-catalogue.ctucker.workers.dev/health'?'monitor:catalogue-production:last':key;
export function assess(body,{now=Date.now(),requireProducer=false}={}){
 const age=value=>{const time=Date.parse(value);return Number.isFinite(time)&&time<=now+300000?Math.max(0,now-time):null;};
 const snapshot=age(body?.snapshot_built_at),producer=age(body?.deliveries?.producer?.last_at),reasons=[];
 if(body?.ok!==true)reasons.push('catalogue_not_ok');
 if(snapshot===null||snapshot>7200000)reasons.push('snapshot_missing_or_over_two_hours');
 if(requireProducer&&(producer===null||producer>21600000))reasons.push('producer_missing_or_over_six_hours');
 return {checked_at:new Date(now).toISOString(),healthy:reasons.length===0,reasons,snapshot_age_seconds:snapshot===null?null:Math.floor(snapshot/1000),producer_age_seconds:producer===null?null:Math.floor(producer/1000),producer_required:requireProducer};
}
export async function sample(env,{fetcher=fetch,now=Date.now()}={}){
 let report;try{const url=env.MONITOR_TARGET??target;if(!allowedTargets.has(url))throw Error('monitor_target_not_allowed');const transport=env.CATALOGUE_HEALTH?(url,options)=>env.CATALOGUE_HEALTH.fetch(url,options):fetcher;const r=await transport(url,{signal:AbortSignal.timeout(15000),redirect:'manual'});if(!r.ok)throw Error('target_http_'+r.status);report=assess(await r.json(),{now,requireProducer:env.REQUIRE_PRODUCER==='true'});}catch(error){report={checked_at:new Date(now).toISOString(),healthy:false,reasons:['catalogue_unreachable_or_invalid'],failure:String(error.message??'unknown').replace(/https?:\S+/g,'[target]').slice(0,120)};}
 await env.MONITOR_KV.put(storageKey(env),JSON.stringify({...report,source:'scheduled'}),{expirationTtl:86400});
 if(!report.healthy)console.error(JSON.stringify({code:'catalogue_staging_health_alert',...report}));
 return report;
}
export default {
 scheduled(_event,env,ctx){ctx.waitUntil(sample(env));},
 async fetch(request,env){
  if(new URL(request.url).pathname!=='/health'||request.method!=='GET')return new Response('Not found',{status:404});
  let report;try{report=JSON.parse(await env.MONITOR_KV.get(storageKey(env)));}catch{}
  const age=report?Date.now()-Date.parse(report.checked_at):Infinity;
  const fresh=Number.isFinite(age)&&age>=-300000&&age<=900000;
  return Response.json(report?{...report,monitor_fresh:fresh}:{healthy:false,monitor_fresh:false,reasons:['monitor_has_no_sample']},{status:report?.healthy&&fresh?200:503,headers:{'cache-control':'no-store','x-robots-tag':'noindex'}});
 }
};
