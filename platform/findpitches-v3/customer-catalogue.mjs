import {catalogueScope,scopeParams,scopeMatches,scopedItemsMatch} from './catalogue-scope.mjs';
import {frenchPhone,FRANCE_ROUTE_POLICY} from './france-routes.mjs';
import {MARKETS,REGIONS} from '../../web/findpitches-v3-web/server/catalogue-registry.mjs';
import {toSiteOpportunity} from '../../web/findpitches-v3-web/contract/reference/map-producer-record.mjs';
import {routes} from '../../web/findpitches-v3-web/server/seo-edge.mjs';
import {budgetDay} from './serper-usage.mjs';
import {publicHttps,hash} from './contract.mjs';
import {customerError,stmt} from './customer-security.mjs';
import {distanceKm} from './uk-postcode.mjs';
import {validVenueCoordinates} from './source-coordinates.mjs';
import {validAddressCoordinates} from './address-coordinates.mjs';
import {USABLE_ROUTE_POLICY,USABLE_ROUTE_TYPES} from './usable-route.mjs';
import {readSnapshotCatalogue} from '../findpitches-catalogue/customer-read.mjs';

export const types={christmas_market:'Christmas market',holiday_market:'Holiday market',food_festival:'Food festival',festival:'Festival',market:'Market',street_trading:'Street trading',show:'Show',concession:'Concession',event:'Event',sport:'Sports & stadiums'};
export const marketOf=code=>{const m=MARKETS.find(m=>m.code===code);if(!m)throw customerError('unknown_market',404);return m;};
export const allRegions=market=>Object.values(REGIONS[market]??{});
export function ancestors(market,id) {const out=[];let r=REGIONS[market]?.[id];while(r){out.unshift(r);r=REGIONS[market]?.[r.parent_id];}return out;}
const norm=value=>String(value??'').normalize('NFKC').toLowerCase();
function proofRegion(item) {
  const regs=allRegions(item.country),byCode=item.region?regs.find(r=>r.code&&(r.code===item.region||r.code===item.country+'-'+item.region)):null;
  if(byCode)return byCode;
  // The verified source projection also supplies literal region names. Match
  // those to the registry, without translating a town into a guessed county.
  const named=regs.find(r=>norm(r.name)===norm(item.region)&&item.region);
  // Literal region in retained verified location, never a town→county guess.
  // A UK nation/region embedded in a street or venue name is not geography:
  // "Scotland Street, Ellesmere, England" must never become Scotland.
  // Keep literal, separately stated address components and explicit proof
  // region fields; never translate towns/postcodes into guessed regions here.
  const components=String(item.location??'').split(/[,;\n]/).map(s=>norm(s.trim()));
  // A city such as Washington is not proof of Washington state. US records
  // require the literal structured addressRegion captured by the verifier.
  const matches=item.country==='US'?[]:regs.filter(r=>components.includes(norm(r.name)));
  const specific=matches.filter(r=>!matches.some(s=>s.parent_id===r.id)),literal=specific.length===1?specific[0]:null;
  if(named&&literal&&!ancestors(item.country,literal.id).some(r=>r.id===named.id)&&!ancestors(item.country,named.id).some(r=>r.id===literal.id))return null;
  return literal??named??null;
}
export function mapProof(item,now) {
  if(!/^ent_[a-f0-9]{32}$/.test(item.id)||!MARKETS.some(m=>m.code===item.country)||!item.title||!item.organiser||!item.location||!publicHttps(item.application_url)||!Number.isFinite(Date.parse(item.proof_expires_at))||!Number.isFinite(Date.parse(item.verified_at))||Date.parse(item.proof_expires_at)<=Date.parse(now)||Date.parse(item.verified_at)>Date.parse(now))return null;
  const exactClose=Date.parse(item.application_close_at);if(Number.isFinite(exactClose)&&exactClose<=Date.parse(now))return null;
  const today=budgetDay(now),row=toSiteOpportunity({opportunity_id:item.id,country_code:item.country,event_name:item.title,organiser:item.organiser,location:item.location,event_start:item.event_start?.slice(0,10),event_end:item.event_end?.slice(0,10),application_deadline:Number.isFinite(exactClose)?new Date(exactClose).toISOString().slice(0,10):item.application_deadline?.slice(0,10),application_state:item.application_state,
    source_url:publicHttps(item.source_url)?item.source_url:null,application_url:item.application_url,last_checked:item.verified_at,opportunity_type:item.opportunity_type,vendor_categories:item.vendor_categories},today);
  if(['ended','closed','unknown'].includes(row.application.status))return null;
  // Presentation retains the publisher's original calendar date; its verified
  // closing instant decides availability across time zones.
  row.application.deadline=item.application_deadline??null;row.dates.application_deadline=item.application_deadline??null;
  if(Number.isFinite(exactClose))row.application.closes_at=item.application_close_at;
  const usable=item.usable_route;
  if(usable?.policy===USABLE_ROUTE_POLICY&&USABLE_ROUTE_TYPES.includes(usable.type)&&usable.landing_url===item.application_url&&usable.current===true&&usable.organiser_controlled===true&&usable.prospective_trader===true){
    row.application.route_type=usable.type;
    if(usable.type==='trader_email'&&/^mailto:[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(usable.destination??'')||publicHttps(usable.destination)||item.country==='FR'&&usable.type==='trader_phone'&&usable.country_policy===FRANCE_ROUTE_POLICY&&frenchPhone(usable.destination)===usable.destination)row._restricted.application_action_url=usable.destination;
    if(usable.requires_account===true){row.application.requires_account=true;row.application.account_provider=usable.account_provider??null;}
  }
  const region=proofRegion(item);row.location={...row.location,region:item.region,region_id:region?.id??null,region_name:region?.name??null};
  const venue=validVenueCoordinates(item.venue_coordinates,{country:item.country,location:item.location}),address=validAddressCoordinates(item.address_coordinates,{country:item.country,location:item.location});
  const boundAddress=address&&address.entity_id===item.id&&address.entity_revision===item.entity_revision&&address.verification_id===item.verification_id&&address.source_checked_at===item.verified_at&&address.source_expires_at===item.proof_expires_at?address:null;
  const position=venue??boundAddress;
  if(position)row.location={...row.location,lat:position.lat,lng:position.lng,precision:position.precision,coordinate_method:position.method};
  row.organiser.verified=true;row.organiser.type_label=null;row.type_label=types[row.type]??'Event';row.canonical_path=routes.opportunityPath(row.market,row.id);row.distance_km=null;
  row._proof={expires_at:item.proof_expires_at,revision:item.entity_revision,verification_id:item.verification_id};return row;
}
// Concurrent page views in one isolate share a single in-flight proof read per
// scope (identical freshness: every caller gets the same just-read snapshot).
// Optionally (V3_CATALOGUE_CACHE_SECONDS, 0/unset = off, max 60) a validated
// full snapshot is reused for a few seconds and scoped reads are derived from
// it. Items are still mapped with mapProof(item, now) on every read, so proof
// expiry and application close instants are enforced at request time, and the
// snapshot age plus the existing 120 s as_of tolerance stays bounded.
const inflight=new WeakMap(),fullCache=new WeakMap();
const CATALOGUE_CACHE_MAX_SECONDS=60;
export function catalogueCacheSeconds(env){const n=Number(env.V3_CATALOGUE_CACHE_SECONDS??0);return Number.isInteger(n)&&n>0?Math.min(n,CATALOGUE_CACHE_MAX_SECONDS):0;}
function validSnapshot(snapshot,scope,now){
  return scopeMatches(snapshot.scope,scope)&&snapshot.schema==='findpitches-v3-customer-proof-snapshot-v1'&&snapshot.publication_enabled===false&&snapshot.production_cutover_enabled===false&&Array.isArray(snapshot.items)&&scopedItemsMatch(snapshot.scope,snapshot.items)&&snapshot.items.length<=20000&&new Set(snapshot.items.map(i=>i.id)).size===snapshot.items.length&&Number.isFinite(Date.parse(snapshot.as_of))&&Math.abs(Date.parse(snapshot.as_of)-Date.parse(now))<=120000;
}
async function fetchSnapshot(env,scope,now){
  const params=scopeParams(scope),key=params.toString(),api=env.V3_READY_API;
  let pending=inflight.get(api);if(!pending){pending=new Map();inflight.set(api,pending);}
  if(!pending.has(key))pending.set(key,(async()=>{
    const path='https://v3-internal.invalid/staging/catalogue'+(params.size?'?'+params:'');
    const response=await api.fetch(path,{headers:{Authorization:'Bearer '+env.V3_STAGING_TOKEN}});
    if(!response.ok)throw customerError('service_unavailable',503);return response.json();
  })().finally(()=>pending.delete(key)));
  const snapshot=await pending.get(key);
  if(!validSnapshot(snapshot,scope,now))throw customerError('service_unavailable',503);
  return snapshot;
}
function scopedItems(items,scope){
  if(scope.kind==='market')return items.filter(i=>i.country===scope.market);
  if(scope.kind==='ids')return items.filter(i=>scope.ids.includes(i.id));
  if(scope.kind==='detail'){const target=items.find(i=>i.id===scope.id);return target?items.filter(i=>i.country===target.country):null;}
  return items;
}
async function cachedFull(env,now,seconds){
  const hit=fullCache.get(env.V3_READY_API),age=hit?Date.parse(now)-Date.parse(hit.as_of):Infinity;
  if(hit&&age>=0&&age<=seconds*1000)return hit;
  const snapshot=await fetchSnapshot(env,{kind:'full'},now);fullCache.set(env.V3_READY_API,snapshot);return snapshot;
}
// CATALOGUE_SOURCE=snapshot serves every read from the prebuilt catalogue
// snapshot in KV (no database query per page view). Unset it to fall back to
// the previous live proof read below.
export const snapshotCatalogue=env=>env.CATALOGUE_SOURCE==='snapshot'&&Boolean(env.CATALOGUE_KV);
export async function readCatalogue(env,now,options={}) {
  if(snapshotCatalogue(env)){
    try{return await readSnapshotCatalogue(env,now,catalogueScope(options),{regionOf:proofRegion,typeLabel:t=>types[t]??'Event',pathOf:routes.opportunityPath,today:budgetDay});}
    catch(error){if(error?.code==='service_unavailable')throw customerError('service_unavailable',503);throw error;}
  }
  if(!env.V3_READY_API||!env.V3_STAGING_TOKEN)throw customerError('service_unavailable',503);
  const scope=catalogueScope(options),seconds=catalogueCacheSeconds(env);
  let snapshot=null;
  if(seconds){const full=await cachedFull(env,now,seconds),items=scopedItems(full.items,scope);if(items)snapshot={...full,scope:scope.kind==='full'?full.scope:scope,items};}
  snapshot??=await fetchSnapshot(env,scope,now);
  return {...snapshot,rows:snapshot.items.map(i=>mapProof(i,now)).filter(Boolean)};
}
export function present(row,access={tier:'free'}) {
  access??={tier:'free'};
  const {_restricted,_proof,confidence,...out}=row,entitled=['pro','trial'].includes(access.tier)&&(access.scope==='global'||access.market===row.market);
  return {...out,access:entitled?{locked:false,..._restricted}:{locked:true,source_domain_hint:_restricted.source_domain?.match(/\.[a-z]+$/)?.[0]??null,source_url:null,application_url:null},is_current:true};
}
export function regions(market,rows) {
  marketOf(market);const counts=new Map();
  // Count each proved region and its parents once per row. Keep registry order,
  // zero-count regions and unknown locations exactly as the search contract.
  for(const row of rows)if(row.market===market)for(const region of ancestors(market,row.location.region_id))counts.set(region.id,(counts.get(region.id)??0)+1);
  return allRegions(market).map(r=>({...r,code:r.code??null,opportunity_count:counts.get(r.id)??0}));
}
// UK postcodes (uk-postcode.mjs) and US ZIP Codes and cities (findpitches-geo/us-geo.mjs) are searchable by distance;
// every other market as before.
export const RADIUS_MARKETS=['GB','US'];
const GEOCODER={GB:'postcode',US:'zip'};
export function markets(rows) {return MARKETS.map(m=>({...m,opportunity_count:rows.filter(o=>o.market===m.code).length,search:{radius:RADIUS_MARKETS.includes(m.code),region:allRegions(m.code).length>0,geocoder:GEOCODER[m.code]??'none'}}));}
// Locations a distance or a map pin may use: a venue or address, or the town or
// postcode a listing names. Never a county, region or country centre ('area', 'region').
export const PLACED=['venue','address','postcode','town','place'];
const placed=o=>PLACED.includes(o.location.precision)&&Number.isFinite(o.location.lat)&&Number.isFinite(o.location.lng)&&Math.abs(o.location.lat)<90&&Math.abs(o.location.lng)<=180;
const approximate=o=>!['venue','address'].includes(o.location.precision);
export function resolveLocation(market,q) {
  marketOf(market);if(!q)return {kind:'none',label:null};if(typeof q!=='string'||q.length>200)throw customerError('validation');
  // US states also match their two-letter code ("TX"; regions are coded "US-TX").
  const match=allRegions(market).find(r=>[r.id,r.name,r.slug,r.code,market==='US'&&r.code?r.code.replace(/^US-/,''):null].some(x=>x&&norm(x)===norm(q)));
  return match?{kind:'region',label:match.name,region_id:match.id,region_code:match.code??null}:{kind:'unresolved',label:q};
}
const csv=value=>Array.isArray(value)?value:typeof value==='string'?value.split(',').filter(Boolean):[];
// `point` is the customer's resolved place, passed by the caller (never taken from the request itself): a UK postcode
// (uk-postcode.resolvePostcode) or a US ZIP Code or city (us-geo.resolveUSQuery). For the US it can instead be
// {kind:'ambiguous', options}: a city name in several states. Nothing is shown until the customer picks one.
function searchSelection(rows,p,now,given=null) {
  if(given&&given.kind==='ambiguous'){const market=marketOf(p.market);return {market,location:given,today:budgetDay(now),list:[],distance:new Map()};}
  const point=given&&given.kind==='point'?given:null;
  const market=marketOf(p.market),location=point??resolveLocation(market.code,p.region??p.q),today=budgetDay(now);
  for(const k of ['q_text','q','region','month','when','sort'])if(p[k]!==undefined&&(typeof p[k]!=='string'||p[k].length>200))throw customerError('validation');
  const radius=p.radius_km===undefined||p.radius_km===null||p.radius_km===''||p.radius_km==='any'?null:Number(p.radius_km);
  if(radius!==null&&!(radius>0&&radius<=2000))throw customerError('validation');
  // A UK search without a postcode (county, town, keyword or nothing) is exactly as before: the form's distance and
  // "nearest first" apply only to a postcode, so they are ignored there rather than refused. Other markets still refuse them.
  if((radius!==null||p.sort==='nearest')&&!point&&!RADIUS_MARKETS.includes(market.code))throw customerError('radius_unavailable',400);
  if(p.region&&location.kind!=='region')throw customerError('validation');
  let list=rows.filter(o=>o.market===market.code);
  // Straight-line distance from the postcode to each placed listing; within a radius
  // only those, so a listing without a town or postcode is never shown as "nearby".
  const distance=new Map();
  if(point){for(const o of list)if(placed(o))distance.set(o.id,distanceKm(point,{lat:o.location.lat,lng:o.location.lng}));if(radius!==null)list=list.filter(o=>distance.get(o.id)<=radius);}
  else if(location.kind==='region')list=list.filter(o=>ancestors(o.market,o.location.region_id).some(r=>r.id===location.region_id));
  else if(p.q)list=list.filter(o=>norm(o.location.label).includes(norm(p.q)));
  if(p.q_text)list=list.filter(o=>norm([o.title,o.location.label,o.organiser.name].join(' ')).includes(norm(p.q_text)));
  if(p.sells)list=list.filter(o=>o.sells.includes(p.sells));
  if(csv(p.organiser_types).length)list=list.filter(o=>csv(p.organiser_types).includes(o.organiser.type));
  if(p.month){if(!/^\d{4}-\d{2}$/.test(p.month))throw customerError('validation');list=list.filter(o=>o.dates.start?.slice(0,7)===p.month);}
  if(p.when){const end=new Date(today+'T12:00:00Z');if(['30','90'].includes(p.when)){end.setUTCDate(end.getUTCDate()+Number(p.when));list=list.filter(o=>o.dates.start&&o.dates.start<=end.toISOString().slice(0,10)&&(o.dates.end??o.dates.start)>=today);}else if(p.when==='xmas')list=list.filter(o=>o.dates.start?.slice(0,4)===today.slice(0,4)&&['11','12'].includes(o.dates.start.slice(5,7)));else if(/^20\d{2}$/.test(p.when))list=list.filter(o=>o.dates.start?.slice(0,4)===p.when);else throw customerError('validation');}
  return {market,location,today,list,distance};
}
function typedSelection(list,p) {const selected=csv(p.types);return selected.length?list.filter(o=>selected.includes(o.type)):list;}
function searchOptions(p,point=null) {
  const sort=(p.sort==='nearest'&&!point?undefined:p.sort)??(point?'nearest':'soonest');if(!['soonest','recently_checked','az',...(point?['nearest']:[])].includes(sort))throw customerError('validation');
  const page=Number(p.page??1),size=Number(p.page_size??25);if(!Number.isInteger(page)||page<1||page>100000||!Number.isInteger(size)||size<1||size>100)throw customerError('validation');
  return {sort,page,size};
}
// Identical selection and request validation, without sorting, presentation,
// facets or map payloads. Counts never depend on the requested page or access.
export function countSearch(rows,p,now,given=null) {
  const point=given&&given.kind==='point'?given:null;
  const {list}=searchSelection(rows,p,now,given),selected=typedSelection(list,p);searchOptions(p,point);return selected.length;
}
export function search(rows,p,access,now,given=null) {
  const point=given&&given.kind==='point'?given:null;
  const {market,location,today,list:selection,distance}=searchSelection(rows,p,now,given);
  let list=selection;
  const counts=(items,key)=>{const out={};for(const item of items){const value=key(item);if(value)out[value]=(out[value]??0)+1;}return out;};
  const facets={types:counts(list,o=>o.type),unclassified_types:list.filter(o=>!o.type).length,months:counts(list,o=>o.dates.start?.slice(0,7)),undated:list.filter(o=>!o.dates.start).length,regions:Object.fromEntries(regions(market.code,list).map(r=>[r.id,r.opportunity_count]))};
  list=typedSelection(list,p);
  const {sort,page,size}=searchOptions(p,point);
  const soonest=(a,b)=>String(a.dates.start??'9999').localeCompare(b.dates.start??'9999');
  // Nearest first: listings without a town or postcode (only with "any distance") last.
  list.sort((a,b)=>(sort==='az'?a.title.localeCompare(b.title):sort==='recently_checked'?String(b.checked.last_checked??'').localeCompare(a.checked.last_checked??''):sort==='nearest'?(distance.get(a.id)??Infinity)-(distance.get(b.id)??Infinity)||soonest(a,b):soonest(a,b))||a.id.localeCompare(b.id));
  // The map shows exactly the listings a distance can be measured to, from the same data.
  const map_points=list.filter(placed).map(o=>({id:o.id,title:o.title,type:o.type,lat:o.location.lat,lng:o.location.lng,precision:o.location.precision,approximate:approximate(o),start:o.dates.start,end:o.dates.end}));
  const shown=o=>point?{...present(o,access),distance_km:distance.has(o.id)?Math.round(distance.get(o.id)*10)/10:null}:present(o,access);
  // Nothing within the distance: the three nearest listings that match everything else, with their distance, so the
  // customer sees how far the nearest opportunities are and can widen the search (never shown as "nearby").
  let nearest=null;
  if(point&&!list.length&&p.radius_km!==undefined&&p.radius_km!==null&&p.radius_km!==''&&p.radius_km!=='any'){
    const wide=searchSelection(rows,{...p,radius_km:undefined},now,point),pool=typedSelection(wide.list,p).filter(o=>wide.distance.has(o.id));
    pool.sort((a,b)=>wide.distance.get(a.id)-wide.distance.get(b.id)||a.id.localeCompare(b.id));
    nearest=pool.slice(0,3).map(o=>({...present(o,access),distance_km:Math.round(wide.distance.get(o.id)*10)/10}));
  }
  return {market:market.code,market_status:market.launch_status,coverage:rows.some(o=>o.market===market.code)?'available':'none',location,total:list.length,page,page_size:size,sort,next_start:list.map(o=>o.dates.start).filter(d=>d&&d>=today).sort()[0]??null,results:list.slice((page-1)*size,page*size).map(shown),facets,map_points,...(nearest?{nearest}:{})};
}
export function upcoming(rows,{market=null,type=null,limit=10}={},now) {
  if(market)marketOf(market);if(!Number.isInteger(limit)||limit<1||limit>100)throw customerError('validation');
  return rows.filter(r=>(!market||r.market===market)&&r.dates.start&&r.dates.start>=budgetDay(now)&&(!type||r.type===type)).sort((a,b)=>a.dates.start.localeCompare(b.dates.start)||a.id.localeCompare(b.id)).slice(0,limit);
}
export function homepage(rows,access,now,as_of=now) {
  const ms=markets(rows),rs=Object.fromEntries(ms.map(m=>[m.code,regions(m.code,rows)]));
  return {as_of,markets:ms,stats:{as_of,total:rows.length,sports:rows.filter(r=>r.type==='sport').length,markets:Object.fromEntries(ms.map(m=>[m.code,{count:m.opportunity_count,regions:rs[m.code].filter(r=>!r.parent_id&&r.opportunity_count).length}]))},
    regions:rs,upcoming:Object.fromEntries(ms.filter(m=>m.opportunity_count).map(m=>[m.code,upcoming(rows,{market:m.code,limit:30},now).map(r=>present(r,access))])),sports:rows.filter(r=>r.type==='sport').slice(0,4).map(r=>present(r,access))};
}
export function inventory(rows,market,intents,now) {
  marketOf(market);if(!Array.isArray(intents)||intents.length>30)throw customerError('validation');
  const out={market,generated_at:now,market_total:rows.filter(o=>o.market===market).length,intents:{},regions:Object.fromEntries(regions(market,rows).filter(r=>r.opportunity_count).map(r=>[r.id,r.opportunity_count])),combos:{}};
  for(const i of intents){if(typeof i.key!=='string'||!/^[a-z-]{1,50}$/.test(i.key)||!i.filters||typeof i.filters!=='object')throw customerError('validation');out.intents[i.key]=countSearch(rows,{...i.filters,market},now);for(const region of Object.keys(out.regions)){const n=countSearch(rows,{...i.filters,market,region},now);if(n)out.combos[i.key+'|'+region]=n;}}
  return out;
}
export async function recordInventoryChanges(db,rows,now) {
  const state=(await stmt(db,'SELECT * FROM preview_inventory_state').all()).results,map=new Map(state.map(r=>[r.entity_id,r])),statements=[];
  const work=[];
  for(const row of rows){const {_proof,...facts}=row,digest=await hash(facts),old=map.get(row.id);map.delete(row.id);if(old?.payload_hash===digest&&old.visible){if(old.proof_expires_at!==_proof.expires_at)work.push([stmt(db,'UPDATE preview_inventory_state SET proof_expires_at=?,updated_at=? WHERE entity_id=?',_proof.expires_at,now,row.id)]);continue;}
    work.push([stmt(db,`INSERT INTO preview_inventory_state VALUES (?,?,1,?,?) ON CONFLICT(entity_id) DO UPDATE SET payload_hash=excluded.payload_hash,visible=1,proof_expires_at=excluded.proof_expires_at,updated_at=excluded.updated_at WHERE preview_inventory_state.payload_hash<>excluded.payload_hash OR preview_inventory_state.visible=0`,row.id,digest,row._proof.expires_at,now),
      stmt(db,'INSERT INTO preview_inventory_changes(entity_id,kind,occurred_at) SELECT ?,?,? WHERE changes()=1',row.id,old?'updated':'inserted',now)]);}
  for(const old of map.values())if(old.visible)work.push([stmt(db,'UPDATE preview_inventory_state SET visible=0,updated_at=? WHERE entity_id=? AND visible=1',now,old.entity_id),stmt(db,"INSERT INTO preview_inventory_changes(entity_id,kind,occurred_at) SELECT ?,'removed',? WHERE changes()=1",old.entity_id,now)]);
  // At most 200 SQL statements/invocation; a large initial inventory converges
  // across bounded cron/operator passes. Reads always use live proof, not this log.
  for(const batch of work.slice(0,100))statements.push(...batch);
  let changed=0;for(let i=0;i<statements.length;i+=80){const result=await db.batch(statements.slice(i,i+80));for(const r of result)changed+=r.meta?.changes??0;}
  return {visible:rows.length,processed:Math.min(work.length,100),pending:Math.max(0,work.length-100),sql_changes:changed};
}
