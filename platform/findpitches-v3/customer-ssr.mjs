// Server-rendered public content for indexable pages (English only).
// Everything here is built from Free-tier presented rows (present(row, free)),
// so source and application links are never in the markup. The browser page
// script replaces this block with the interactive page once it loads; when the
// script cannot run (crawler, blocked API, old browser) this content remains.
import {present,marketOf,ancestors} from './customer-catalogue.mjs';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ISO_SUFFIX=/\s*[—–-]\s*(\d{4}-\d{2}-\d{2})$/;

export function displayDate(iso,market='GB'){
  if(!/^\d{4}-\d{2}-\d{2}/.test(iso??''))return null;
  return new Date(iso.slice(0,10)+'T12:00:00Z').toLocaleDateString(market==='US'?'en-US':'en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
}
// Producer titles sometimes end with a raw ISO date ("Market — 2026-11-13").
// Presentation only: the stored title is unchanged.
export function displayTitle(title,market='GB'){
  const m=String(title??'').match(ISO_SUFFIX);return m?String(title).replace(ISO_SUFFIX,' — '+displayDate(m[1],market)):String(title??'');
}
export function dateRange(dates,market){
  const a=displayDate(dates?.start,market),b=displayDate(dates?.end,market);
  return a?(b&&b!==a?a+' – '+b:a):null;
}
const STATUS={open_now:'Taking applications',open:'Taking applications',closing_soon:'Closing soon',enquire:'Enquire with the organiser'};

function listItem(o,href){
  const when=dateRange(o.dates,o.market);
  return `<li><a href="${esc(href(o.canonical_path))}">${esc(displayTitle(o.title,o.market))}</a>`+
    `<span>${esc([when,o.location?.label,o.organiser?.name].filter(Boolean).join(' · '))}</span></li>`;
}

// A search box that works without JavaScript (a plain GET to the Finder), in the market's own words: US pages ask for a
// ZIP Code, city or state with a distance in miles. Shown where the market has distance search.
function searchForm(market,region){
  if(!market?.search?.radius)return '';
  const label=market.postal?.search_label??`${market.postal?.label??'Postcode'} or town`,example=market.postal?.search_example??market.postal?.example??'';
  const def=String(market.default_radius??market.radius_options?.[2]??50),opts=(market.radius_options??[10,25,50,100]).map(v=>`<option value="${v}"${String(v)===def?' selected':''}>${v} miles</option>`).join('');
  return `<form class="ssr-search" action="/finder.html" method="get" role="search"><input type="hidden" name="market" value="${esc(market.code)}">`+
    `<label for="ssr-q">${esc(label)}</label><input id="ssr-q" name="q" value="${esc(region?.name??'')}" placeholder="e.g. ${esc(example)}" autocomplete="postal-code">`+
    `<label for="ssr-r">Within</label><select id="ssr-r" name="radius">${opts}<option value="any">Anywhere</option></select><button class="btn btn-turf" type="submit">Search</button></form>`;
}
export function seoPageBody({meta,results,links,finderHref,href,market=null,region=null}){
  const crumbs=(meta.breadcrumbs??[]).map((b,i,all)=>i===all.length-1?`<span>${esc(b.name)}</span>`:`<a href="${esc(href(b.path))}">${esc(b.name)}</a>`).join(' › ');
  const list=results.length?`<h2>Coming up</h2><ul class="ssr-list">${results.map(o=>listItem(o,href)).join('')}</ul>`:'';
  const groups=(links??[]).map(g=>`<section><h2>${esc(g.title)}</h2><ul class="ssr-links">${g.links.map(l=>`<li><a href="${esc(href(l.path))}">${esc(l.label)}</a> <small>${esc(l.count)}</small></li>`).join('')}</ul></section>`).join('');
  return `<div class="wrap section" data-ssr>`+(crumbs?`<nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav>`:'')+
    `<h1>${esc(meta.h1)}</h1>${(meta.intro??[]).map(p=>`<p>${esc(p)}</p>`).join('')}${searchForm(market,region)}${list}`+
    (finderHref?`<p><a href="${esc(finderHref)}">Search every listing in the Finder</a></p>`:'')+groups+advertiseBand(market?.code)+`</div>`;
}
// Organisers advertise for free: linked from every country, region and listing page, in the market's own words.
const advertiseBand=code=>code==='US'
  ?`<section class="advertise-band"><h2>Have vendor spaces to fill?</h2><p>Event organizers, markets and venues list vendor opportunities on FindPitches for free. No listing fees, no commission.</p><p><a href="/advertise-a-pitch/" data-track="advertise_cta" data-placement="seo_page">List your vendor opportunity – free</a></p></section>`
  :ADVERTISE_BAND;
const ADVERTISE_BAND=`<section class="advertise-band"><h2>Have a pitch to fill?</h2><p>Landowners, businesses, markets and event organisers advertise trading pitches on FindPitches for free. No listing fees, no commission.</p><p><a href="/advertise-a-pitch/" data-track="advertise_cta" data-placement="seo_page">Advertise your pitch – free</a></p></section>`;

export function opportunityMeta(row){
  const o=present(row),title=displayTitle(o.title,o.market),when=dateRange(o.dates,o.market),checked=displayDate(o.checked?.last_checked,o.market);
  const parts=[`${title}${when&&!title.includes(when)?', '+when:''}${o.location?.label?' at '+o.location.label:''}.`];
  if(o.organiser?.name)parts.push(`Organised by ${o.organiser.name}.`);
  if(checked)parts.push(`Checked ${checked}.`);
  parts.push('See how traders and vendors apply on FindPitches.');
  return {title,description:parts.join(' ').slice(0,300)};
}

export function opportunityBody(row,{href,seo,routes}){
  const o=present(row),market=marketOf(o.market),title=displayTitle(o.title,o.market),when=dateRange(o.dates,o.market);
  const regions=o.location?.region_id?ancestors(o.market,o.location.region_id):[];
  const crumbs=[`<a href="${esc(href('/'))}">Home</a>`,`<a href="${esc(href(routes.marketPath(o.market)))}">${esc(market.name)}</a>`,...regions.map(r=>`<a href="${esc(href(seo.pathOf(o.market,null,r)))}">${esc(r.name)}</a>`)].join(' › ');
  const facts=[['When',when],['Where',o.location?.label],['Organiser',o.organiser?.name],['Applications',STATUS[o.application?.status]??null],
    ['Application deadline',displayDate(o.application?.deadline,o.market)],['Pitch fee',o.fee?.text],['Last checked',displayDate(o.checked?.last_checked,o.market)]].filter(([,v])=>v);
  // A listing submitted by its organiser carries their public details; the
  // contact details stay in the paid fields and never appear here.
  const direct=o.provenance==='organiser',d=o.details??{},fac=d.facilities??{},YN={yes:'Yes',no:'No',ask:'Ask the organiser',arranged:'Can be arranged'};
  const extra=direct?[['Free pitch',d.free_pitch?'Yes':null],['Trading days and hours',d.trading],['Busiest times',d.busiest_times],['Electricity',YN[fac.electricity]],['Water',YN[fac.water]],['Toilets',YN[fac.toilets]],['Other facilities',fac.other],['Traders wanted',d.trader_types],['Requirements',d.requirements]].filter(([,v])=>v):[];
  return `<div class="wrap section" data-ssr><nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav><h1>${esc(title)}</h1>`+
    (direct&&o.notes?o.notes.split(/\n{2,}/).map(p=>`<p>${esc(p)}</p>`).join(''):'')+
    `<dl class="ssr-facts">${[...facts,...extra].map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`+
    (direct?`<p>Submitted directly by the organiser and reviewed by FindPitches. The organiser’s contact details are part of <a href="${esc(href('/pricing.html'))}">FindPitches Pro</a>. FindPitches does not collect pitch fees, deposits or other payments on behalf of organisers: check the organiser independently before you pay anything.</p>`
      :`<p>The organiser’s own application page and source link are part of <a href="${esc(href('/pricing.html'))}">FindPitches Pro</a>. You apply direct with the organiser.</p>`)+
    `<p><a href="${esc(href(routes.marketPath(o.market)))}">More trader opportunities in ${esc(market.name)}</a></p>`+ADVERTISE_BAND.replace('seo_page','listing')+`</div>`;
}
