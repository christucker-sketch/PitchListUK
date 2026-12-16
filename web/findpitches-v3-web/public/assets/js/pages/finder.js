// Page script for finder.html (moved out of the HTML so the CSP can forbid inline scripts).
(async function(){
  const translateUI=FP.i18n.tr, uiHTML=FP.i18n.html;
  const U = FP.ui, {esc,fmt,card,factsHTML,applyPanel,freshness,units,describeQuery,createAlert,qs,TYPE_PLURAL,SELLS,cap} = U;
  const api = FP.api, G = window.FP_GEO, NS = 'http://www.w3.org/2000/svg', track = FP.track, R = FP.routes;
  const $ = s=>document.querySelector(s), $$ = s=>[...document.querySelectorAll(s)];
  await FP.ready;
  const st = FP.state, C = st.m(), MK = C.code, UNIT = C.distance_unit, CAN = C.search || {};
  // Which outline to draw for a market (presentation asset, not a status check). Markets without one show list only.
  const MAPS = { GB: 'uk', US: 'us' }; const MAP = MAPS[MK] || null;
  const T = api.meta.types();
  const PAGE = 25;

  /* ---------- search state (URL = shareable). radius is in the market's display unit; the API receives radius_km. ---------- */
  const me = st.session && st.session.signed_in && st.session.user && st.session.user.market === MK ? st.session.user.base_postcode : '';
  const DEF_R = String(C.default_radius || C.radius_options[2] || 50);
  const S = { q: qs.get('q') ?? (me || ''), sells: qs.get('sells')||'', radius: qs.get('radius')|| DEF_R, when: qs.get('when')||'',
    types: new Set((qs.get('type')||'').split(',').filter(Boolean)), sort: qs.get('sort')||'', view: qs.get('view')||'list', month: qs.get('month')||'', page:1 };
  if (!CAN.radius && S.sort==='nearest') S.sort='';
  let last = null, shown = [], selected = null, busy = false, ukWhole = false, usWhole = true;
  const REGS = MAP==='us' ? await api.meta.regions({market:MK,registry_only:true}) : []; const ID2CODE = Object.fromEntries(REGS.filter(x=>x.code).map(x=>[x.id,x.code.slice(3)]));

  /* ---------- controls driven by market config ---------- */
  $('#qLbl').textContent = C.postal.search_label ? translateUI(C.postal.search_label) : C.postal.kind==='district' ? translateUI('District or place') : CAN.radius ? translateUI("{0} or town",[C.postal.label]) : translateUI("Place or {0}",[C.region_label.singular]);
  $('#q').placeholder = C.postal.search_example ? 'e.g. ' + C.postal.search_example : CAN.radius ? 'e.g. ' + C.postal.example : translateUI('Town or ') + C.region_label.singular;
  if (C.postal.kind==='district') $('#q').setAttribute('autocomplete','address-level2');
  $('#q').value = S.q;
  if (CAN.radius) { $('#radius').innerHTML = C.radius_options.map(v=>uiHTML`<option value="${v}">${v} ${units.word(UNIT,v)}</option>`).join('') + uiHTML`<option value="any">Anywhere in ${esc(C.the)}</option>`; if(![...$('#radius').options].some(o=>o.value===S.radius)) S.radius=DEF_R; $('#radius').value = S.radius; }
  else { $('#radiusF').remove(); S.radius = 'any'; }
  $('#sells').value = S.sells; $('#when').value = S.when;
  const radiusKm = () => CAN.radius && S.radius!=='any' ? Math.round(units.toKm(+S.radius, UNIT)*10)/10 : undefined;
  const query = () => ({ market:MK, q:S.q, radius_km:radiusKm(), sells:S.sells||undefined, when:S.when||undefined, types:[...S.types] });

  function syncUrl(){
    const u = new URL(location.href), p = u.searchParams, set=(k,v)=>v?p.set(k,v):p.delete(k);
    p.delete('market'); set('cc',R.slugOf(MK)); set('q',S.q); set('sells',S.sells); set('radius',CAN.radius && S.radius!==DEF_R?S.radius:''); set('when',S.when);
    set('type',[...S.types].join(',')); set('sort',S.sort); set('view',S.view==='list'?'':S.view); set('month',S.month);
    history.replaceState(null,'',u.toString());
  }
  const moreCount = () => [S.sells, CAN.radius && S.radius!==DEF_R, S.when].filter(Boolean).length;
  const setMoreTxt = () => { const n=moreCount(); $('#moreTxt').textContent = n ? translateUI("More filters · {0} set",[n]) : translateUI('More filters'); };

  /* ---------- copy ---------- */
  function heading(loc){
    const one = S.types.size===1 ? [...S.types][0] : null;
    let what = one ? (TYPE_PLURAL[one]||T[one]) : C.vocab.listings;
    if (!one && S.sells==='food') what = translateUI("Food {0} wanted",[C.vocab.traders_short]);
    if (loc.kind==='point') return S.radius==='any' || !CAN.radius ? translateUI("{0} across {1}",[what,C.the]) : translateUI("{0} near {1}",[what,loc.label]);
    if (loc.kind==='region') return translateUI("{0} in {1}",[what,loc.label]);
    if (loc.kind==='unresolved') return translateUI("{0} in {1}",[what,loc.label]);
    return translateUI("{0} across {1}",[what,C.the]);
  }
  const sortWord = s => ({nearest:translateUI('nearest first'),soonest:translateUI('soonest first'),recently_checked:translateUI('most recently checked first'),az:translateUI('A to Z')})[s];

  /* ---------- search ---------- */
  // Statistics: one event per search people make (not "show more", not the re-run after signing in), with the number
  // found and how the place was understood. The place is reduced on the server (customer-analytics.mjs placeQuery).
  function logSearch(r, failed, reason){ if(reason==='session') return;
    const trigger = reason==='init' ? (S.q?'search':'initial') : reason==='filter'||reason==='sort' ? reason : 'search', loc = r && r.location || {};
    track('search_results',{market:MK, trigger, total:r?r.total:0, location_kind:failed?'error':S.q?(loc.kind||'unknown'):'none', precision:loc.precision||undefined, radius_km:radiusKm()||undefined, q:S.q||undefined, coverage:r&&r.coverage||undefined}); }
  async function search({append=false, reason='search', focusFirstNew=false}={}){
    if (busy && !append) { /* newest request wins */ }
    busy = true;
    if (!append) { S.page=1; selected=null; $('#list').setAttribute('aria-busy','true'); if(!last) $('#list').innerHTML = uiHTML('<div class="skel"></div><div class="skel"></div><div class="skel"></div><div class="skel"></div>'); }
    syncUrl(); setMoreTxt();
    const params = Object.assign(query(), { sort:S.sort||undefined, month:S.month||undefined, page:S.page, page_size:PAGE });
    let r; const my = (search.seq = (search.seq||0)+1);
    try { r = await api.opportunities.search(params); }
    catch(e){ busy=false; $('#list').removeAttribute('aria-busy'); if(!append && my===search.seq) logSearch(null,true,reason); if(e.code==='postcode_not_found'||e.code==='postcode_lookup_unavailable'||e.code==='place_not_found'){ $('#list').innerHTML=uiHTML`<div class="zero" role="alert"><h2>${e.code==='postcode_not_found'?translateUI('Postcode not found'):e.code==='place_not_found'?translateUI('Place not found'):translateUI('Postcode search unavailable')}</h2><p class="muted">${esc(e.message)}</p><button class="btn btn-line btn-sm" type="button" id="retry">Try again</button></div>`; $('#retry').onclick=()=>search(); return; } $('#list').innerHTML=uiHTML`<div class="zero" role="alert"><h2>Search didn’t work</h2><p class="muted">${esc(e.message)}. Try again in a moment.</p><button class="btn btn-line btn-sm" type="button" id="retry">Try again</button></div>`; $('#retry').onclick=()=>search(); return; }
    if (my !== search.seq) return; // a newer search replaced this one
    busy=false; $('#list').removeAttribute('aria-busy');
    const prevCount = shown.length;
    last = r; shown = append ? shown.concat(r.results) : r.results; if(!append) logSearch(r,false,reason);
    if (r.coverage==='none') return renderCoverage(r);
    if (r.location.kind==='ambiguous') return renderChoice(r);
    $('#sort').value = S.sort || r.sort; $('#sort').querySelector('[value=nearest]').disabled = r.location.kind!=='point';
    renderHead(r); renderChips(r); renderFilters(r); renderView();
    const s = $('#sum'); s.classList.remove('updated'); void s.offsetWidth; if(!U.RM && reason!=='init') s.classList.add('updated');
    $('#status').textContent = append ? translateUI("Showing {0} of {1}.",[shown.length,r.total]) : `${r.total} ${r.total===1?'result':'results'}. ${heading(r.location)}, ${sortWord(r.sort)}.`;
    if (append && focusFirstNew) { const el = $$('#list .ocard')[prevCount]; if (el) el.querySelector('h3 a').focus(); }
  }

  // A city name in more than one state: never guessed. The customer picks the place (largest first).
  function renderChoice(r){
    const loc=r.location;
    $('#h1').textContent = translateUI('Which {0}?',[loc.query]); $('#sum').textContent=''; $('#lochint').textContent='';
    $('#list').innerHTML = uiHTML`<div class="zero" role="status"><h2>“${esc(loc.query)}” is in more than one state</h2><p class="muted" style="margin:0">Choose the one you mean, or add the state (for example “${esc(loc.options[0].query)}”).</p>
      <div class="sugs">${loc.options.map(o=>uiHTML`<button class="btn btn-line btn-sm" type="button" data-place="${esc(o.query)}">${esc(o.label)}</button>`).join('')}</div></div>`;
    $$('[data-place]').forEach(b=>b.onclick=()=>{ S.q=b.dataset.place; $('#q').value=S.q; track('filters_changed',{place_choice:true}); search(); });
    $('#status').textContent = translateUI('{0} is in more than one state. Choose one.',[loc.query]);
  }
  function renderHead(r){
    const loc=r.location;
    $('#h1').textContent = heading(loc); document.title = heading(loc) + ' | FindPitches';
    let sum = uiHTML`<b>${FP.i18n.number(r.total)}</b> ${translateUI(r.total===1?'verified opportunity':'verified opportunities')}`;
    // The radius and place are shown in the heading and the filter chip below, so the summary stays short.
    if (r.next_start && r.total) sum += translateUI(" · next on {0}",[esc(fmt(r.next_start,MK,{weekday:'short',day:'numeric',month:'short'}))]);
    $('#sum').innerHTML = sum;
    const h=$('#lochint'), dn = t => U.draftNote(t,{inline:true});
    const draft = CAN.geocoder==='draft_postcode_areas' ? dn(translateUI('distance is measured from the postcode area centre.')) : CAN.geocoder==='draft_zip_to_state' ? dn(translateUI('ZIP Codes match to their state until listings are geocoded.')) : '';
    // A district origin (a partial postcode, or a full one that was not found) is the district's centre, so it says so.
    const typed = String(loc.query||'').toUpperCase().replace(/[^A-Z0-9]/g,''), notFound = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(typed);
    if (loc.kind==='point' && loc.precision==='postcode_district') h.innerHTML = (notFound ? uiHTML`<b>${esc(loc.query)}</b> wasn’t found, so this searches from` : uiHTML`Searching from`)+uiHTML` the centre of the <b>${esc(loc.label)}</b> postcode district, an approximate starting point. <span class="muted">${translateUI('Distances are approximate: a straight line to the listing’s town or postcode.')}</span>`;
    else if (loc.kind==='point' && CAN.geocoder==='zip') h.innerHTML = uiHTML`Searching from the centre of <b>${esc(loc.label)}</b>, an approximate starting point. <span class="muted">${translateUI('Distances are approximate: a straight line to the listing’s city or ZIP Code area, not to the venue.')}</span>`;
    else if (loc.kind==='point') h.innerHTML = uiHTML`Searching from <b>${esc(loc.label)}</b>${draft}`+(CAN.geocoder==='postcode'?uiHTML` <span class="muted">${translateUI('Distances are approximate: a straight line to the listing’s town or postcode.')}</span>`:'');
    else if (loc.kind==='region') h.innerHTML = uiHTML`Showing <b>${esc(loc.label)}</b>${CAN.radius?'':translateUI(". {0} listings are grouped by {1} for now.",[esc(C.name),esc(C.region_label.singular)])}${draft}`;
    else if (loc.kind==='unresolved') h.innerHTML = uiHTML`Showing listings whose location includes “<b>${esc(loc.label)}</b>”.`;
    else if (loc.kind==='unknown') h.innerHTML = uiHTML`<div class="notice warn" role="alert">We couldn’t find “${esc(loc.query)}”, so this shows all of ${esc(C.the)}. Try a ${esc(C.postal.label_mid)} like ${esc(C.postal.example)}${CAN.radius?translateUI(' or a town name'):translateUI(' or a ')+esc(C.region_label.singular)+' name'}.</div>`;
    else h.innerHTML = CAN.radius ? translateUI("Add your {0} to see what’s near you.",[esc(C.postal.label_mid)]) : translateUI("Search by place name or {0}.",[esc(C.region_label.singular)]);
  }

  function renderChips(r){
    const counts=r.facets.types, all=Object.values(counts).reduce((a,b)=>a+b,0)+(r.facets.unclassified_types||0);
    const order = Object.keys(T).filter(k=>counts[k]||S.types.has(k)).sort((a,b)=>(a==='sport')-(b==='sport')||(counts[b]||0)-(counts[a]||0));
    $('#chips').innerHTML = uiHTML`<button type="button" class="chip" data-t="" aria-pressed="${!S.types.size}">All types <small>${all}</small></button><span class="sep" aria-hidden="true"></span>` +
      order.map(k=>uiHTML`<button type="button" class="chip ${k==='sport'?'sport':''}" data-t="${k}" aria-pressed="${S.types.has(k)}">${esc(T[k])} <small>${counts[k]||0}</small></button>`).join('');
  }

  // Every active filter as a removable chip, so it's always clear why results look the way they do.
  function renderFilters(r){
    const F=[];
    if (S.q && r.location.kind!=='unknown') F.push(['q', r.location.kind==='point' && CAN.radius && S.radius!=='any' ? translateUI("Within {0} {1} of {2}",[S.radius,units.short(UNIT),r.location.label]) : translateUI("In {0}",[r.location.label||S.q])]);
    if (S.sells) F.push(['sells', $('#sells').selectedOptions[0].textContent]);
    if (S.when) F.push(['when', $('#when').selectedOptions[0].textContent]);
    if (S.month) F.push(['month', fmt(S.month+'-15',MK,{month:'long',year:'numeric'})]);
    S.types.forEach(t=>F.push(['type:'+t, T[t]]));
    $('#afilters').innerHTML = F.length ? uiHTML`<span class="sr">Active filters:</span>` + F.map(([k,l])=>uiHTML`<button type="button" class="afilter" data-rm="${esc(k)}" aria-label="Remove filter: ${esc(l)}">${esc(l)}<span aria-hidden="true">×</span></button>`).join('') + (F.length>1?uiHTML`<button type="button" class="clearall" id="clearAll">Clear all</button>`:'') : '';
  }
  function removeFilter(k){
    if (k==='q') { S.q=''; $('#q').value=''; }
    else if (k==='sells') { S.sells=''; $('#sells').value=''; }
    else if (k==='when') { S.when=''; $('#when').value=''; }
    else if (k==='month') S.month='';
    else if (k.startsWith('type:')) S.types.delete(k.slice(5));
    track('filters_changed',{removed:k.split(':')[0]}); search({reason:'filter'});
  }

  function renderView(){
    $$('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===S.view)));
    const fm=$('#fmain'); fm.className='fmain v-'+S.view+(MAP?'':' nomap');
    $('#cal').hidden = S.view!=='season'; $('#list').hidden = S.view==='season'; $('#mapwrap').hidden = S.view==='season' || !MAP;
    if (S.view==='season') renderSeason(); else { renderList(); if (MAP) renderMap(); }
  }

  function renderList(){
    const r = last, L = $('#list');
    if (!r.total) return renderZero(r);
    let html=''; shown.forEach((o,i)=>{ html+=card(o); if(i===4 && !st.entitled && st.proAvailable) html+=uiHTML`<div class="upsell"><div><b>Found one you like?</b><p>Everything here is free to browse. Pro adds the organiser’s application page for every listing, with email alerts coming later.</p></div><a class="btn btn-flag" href="pricing.html">${U.proActionLabel()}</a></div>`; });
    if (r.total > PAGE) { const pct = Math.round(100*shown.length/r.total);
      html += uiHTML`<div class="pager"><p>Showing ${shown.length} of ${r.total}</p><div class="bar" aria-hidden="true"><i style="width:${pct}%"></i></div>${r.total>shown.length?uiHTML`<button class="btn btn-line" type="button" id="more">Show ${Math.min(PAGE,r.total-shown.length)} more</button>`:''}</div>`; }
    L.innerHTML = html;
    $$('#list .ocard').forEach(el=>el.setAttribute('aria-current',String(el.dataset.id===selected)));
  }

  function renderZero(r){
    const sugs=[];
    if (S.types.size) sugs.push(['types',translateUI('Show all types')]);
    if (S.when||S.month) sugs.push(['time',translateUI('Any time')]);
    if (S.sells) sugs.push(['sells',translateUI('Anything, not just ')+$('#sells').selectedOptions[0].textContent.toLowerCase()]);
    const opts=C.radius_options, next=opts.find(v=>v>+S.radius);
    if (CAN.radius && r.location.kind==='point' && S.radius!=='any') sugs.push(next?['widen',translateUI("Widen to {0} {1}",[next,units.word(UNIT,next)])]:['anywhere',translateUI("Anywhere in {0}",[C.the])]);
    if (S.q) sugs.push(['anywhere',translateUI("Search all of {0}",[C.the])]);
    // Nothing within the distance: say how far the nearest matching listings are (the server sends up to three).
    const near = (r.nearest||[]).length ? uiHTML`<p style="margin:12px 0 4px"><b>${translateUI('Nearest outside your search:')}</b></p><ul class="near">${r.nearest.map(o=>uiHTML`<li><a href="${esc(R.opportunityPath ? R.opportunityPath(o.market||MK,o.id) : 'opportunity.html?id='+encodeURIComponent(o.id))}">${esc(o.title)}</a> · ${esc(o.location.label||'')} · ${translateUI('about')} ${esc(units.fmt(o.distance_km,MK))}</li>`).join('')}</ul>` : '';
    $('#list').innerHTML = uiHTML`<div class="zero"><h2>No listings match this search yet</h2>
      <p class="muted" style="margin:0">${esc(describeQuery(query(), r.location.label))}. New listings are checked and added every week.</p>${near}
      <div class="sugs">${sugs.map(([k,l])=>uiHTML`<button class="btn btn-line btn-sm" type="button" data-sug="${k}">${esc(l)}</button>`).join('')}<button class="btn btn-turf btn-sm" type="button" data-sug="alert">Alert me when one appears</button></div></div>`;
  }
  function applySuggestion(k){
    if (k==='alert') return makeAlert();
    if (k==='types') S.types.clear();
    if (k==='time') { S.when=''; S.month=''; $('#when').value=''; }
    if (k==='sells') { S.sells=''; $('#sells').value=''; }
    if (k==='widen') { S.radius=String(C.radius_options.find(v=>v>+S.radius)); $('#radius').value=S.radius; }
    if (k==='anywhere') { S.q=''; $('#q').value=''; }
    track('filters_changed',{suggestion:k}); search({reason:'filter'}).then(()=>$('#h1').focus());
  }

  /* ---------- map ---------- */
  function projUK(lat,lng){ const M=G.uk, p=lat*Math.PI/180; return [M.k*lng*Math.PI/180+M.tx, M.ty-M.k*Math.log(Math.tan(Math.PI/4+p/2))]; }
  function renderMap(){
    const svg=$('#map'), r=last; svg.innerHTML='';
    const ids=new Set(shown.map(o=>o.id));
    if (MAP==='uk'){
      const M=G.uk, loc=r.location; let vb=`0 0 ${M.W} ${M.H}`, z=1; const rk=radiusKm();
      const pts=(r.map_points||[]).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Math.abs(p.lat)<90&&Math.abs(p.lng)<=180);
      let extra='';
      if (loc.kind==='point' && rk){ const [x,y]=projUK(loc.lat,loc.lng); const rpx=M.k*(rk/6371)/Math.cos(loc.lat*Math.PI/180); const w=Math.max(rpx*2.5,120); vb=`${x-w/2} ${y-w*0.6} ${w} ${w*1.2}`; z=M.W/w;
        extra=uiHTML`<circle class="radius" cx="${x}" cy="${y}" r="${rpx}" style="stroke-width:${1.2/z}px;stroke-dasharray:${4/z} ${4/z}"/><circle class="home" cx="${x}" cy="${y}" r="${7/z}" style="stroke-width:${2/z}px"/>`; }
      else if(pts.length&&!ukWhole){
        const positions=pts.map(p=>projUK(p.lat,p.lng)),xs=positions.map(p=>p[0]),ys=positions.map(p=>p[1]),left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
        const w=Math.max(120,right-left+40,(bottom-top+40)*M.W/M.H),h=w*M.H/M.W;vb=`${(left+right-w)/2} ${(top+bottom-h)/2} ${w} ${h}`;z=M.W/w;
      }
      // Scale strokes by hand: vector-effect on this large path mis-renders its fill when zoomed in Chromium.
      svg.insertAdjacentHTML('beforeend',uiHTML`<path class="land" d="${M.svg}" style="stroke-width:${1/z}px"/>`+extra);
      svg.setAttribute('viewBox',vb);
      const groups=new Map();pts.forEach(p=>{const key=p.lat+','+p.lng;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);});
      groups.forEach(group=>{ const p=group.find(p=>ids.has(p.id))||group[0], visible=group.some(p=>ids.has(p.id)),[x,y]=projUK(p.lat,p.lng),c=document.createElementNS(NS,'circle');
        c.setAttribute('cx',x);c.setAttribute('cy',y);c.setAttribute('r',(group.length>1?10:visible?6:3.8)/z);c.style.strokeWidth=1.4/z;
        c.setAttribute('class','pin'+(p.type==='sport'?' sport':'')+(p.approximate?' approx':'')+(visible?'':' dim')+(group.some(p=>p.id===selected)?' hot':''));c.dataset.id=p.id;c.dataset.ids=group.map(p=>p.id).join(',');c.dataset.n=group.length>1?translateUI(p.approximate?"{0} opportunities in this town":"{0} opportunities at this venue",[group.length]):p.title;
        c.setAttribute('tabindex','0');c.setAttribute('role','button');c.setAttribute('aria-label',c.dataset.n);svg.appendChild(c);
        if(group.length>1){const label=document.createElementNS(NS,'text');label.setAttribute('x',x);label.setAttribute('y',y+3.2/z);label.setAttribute('text-anchor','middle');label.setAttribute('font-size',9/z);label.setAttribute('fill','#fff');label.setAttribute('font-weight','700');label.setAttribute('pointer-events','none');label.setAttribute('aria-hidden','true');label.textContent=group.length;svg.appendChild(label);}
      });
      $('#mapTitle').innerHTML=uiHTML`<b>${esc(loc.kind==='point'?loc.label:C.name)}</b>${pts.length&&loc.kind!=='point'?uiHTML` <button id="mapExtent" type="button" class="btn btn-line btn-sm">${ukWhole?translateUI('Show venues'):translateUI('Whole UK')}</button>`:''}`; $('#mapCount').textContent=translateUI("{0} listings at {1} {2}",[pts.length,groups.size,groups.size===1?translateUI('place'):translateUI('places')]);
      const extent=$('#mapExtent');if(extent)extent.onclick=()=>{ukWhole=!ukWhole;renderMap();};
      const unpinned=Math.max(0,r.total-pts.length);
      $('#mapNote').innerHTML=pts.length?uiHTML`<span class="legend"><span><i></i>Listing</span><span><i class="sp"></i>Sports event</span>${pts.some(p=>p.approximate)?uiHTML`<span><i class="ap"></i>${translateUI('Town or postcode (approximate)')}</span>`:''}</span> Numbered pins have several opportunities. Select a pin to choose one.${unpinned?translateUI(" {0} {1} no town or postcode location and {2} in the list.",[unpinned,unpinned===1?translateUI('listing has'):translateUI('listings have'),unpinned===1?translateUI('remains'):translateUI('remain')]):''}`:translateUI("None of these {0} listings has a town or postcode location yet. All results remain in the list; we do not guess map positions.",[r.total]);
      svg.setAttribute('aria-label',translateUI("Map of {0} listings{1}. The list has every result.",[pts.length,loc.kind==='point'?' around '+loc.label:'']));
    } else if (MAP==='us'){
      const M=G.us; svg.setAttribute('viewBox',`0 0 ${M.W} ${M.H}`);
      const counts={}; Object.entries(r.facets.regions).forEach(([id,n])=>{ const c=ID2CODE[id]; if(c) counts[c]=(counts[c]||0)+n; }); const max=Math.max(1,...Object.values(counts)), sel=r.location.kind==='region'?(r.location.region_code||ID2CODE[r.location.region_id]||''):'';
      Object.entries(M.states).forEach(([ab,s])=>{ const p=document.createElementNS(NS,'path'); p.setAttribute('d',s.d); const c=counts[ab]||0; p.setAttribute('class','st'+(sel===ab?' sel':'')); p.style.fill=c?`rgba(20,94,57,${(0.08+0.5*c/max).toFixed(2)})`:'#fff'; p.dataset.st=ab; p.dataset.n=`${s.n}: ${c} ${c===1?translateUI('listing'):translateUI('listings')}`; svg.appendChild(p); });
      // Only the proof-filtered API supplies pins. Albers USA is the same
      // projection used to generate these local outlines, including AK/HI.
      const project=p=>window.FP_US_PROJECTION.projectUS(p.lat,p.lng,M.projection);
      const pts=(r.map_points||[]).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&project(p));
      let z=1;
      if(pts.length&&!usWhole){const positions=pts.map(project),xs=positions.map(p=>p[0]),ys=positions.map(p=>p[1]),left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys),w=Math.max(160,(right-left)*1.3,(bottom-top)*M.W/M.H*1.3),h=w*M.H/M.W;
        svg.setAttribute('viewBox',`${(left+right-w)/2} ${(top+bottom-h)/2} ${w} ${h}`);z=M.W/w;}
      const groups=new Map();pts.forEach(p=>{const key=p.lat+','+p.lng;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);});
      groups.forEach(group=>{const p=group.find(p=>ids.has(p.id))||group[0],visible=group.some(p=>ids.has(p.id)),[x,y]=project(p),c=document.createElementNS(NS,'circle');
        c.setAttribute('cx',x);c.setAttribute('cy',y);c.setAttribute('r',(group.length>1?10:visible?6:3.8)/z);c.style.strokeWidth=1.4/z;
        c.setAttribute('class','pin'+(p.type==='sport'?' sport':'')+(p.approximate?' approx':'')+(visible?'':' dim')+(group.some(p=>p.id===selected)?' hot':''));c.dataset.id=p.id;c.dataset.ids=group.map(p=>p.id).join(',');c.dataset.n=group.length>1?translateUI("{0} opportunities at this address",[group.length]):p.title;
        c.setAttribute('tabindex','0');c.setAttribute('role','button');c.setAttribute('aria-label',c.dataset.n);svg.appendChild(c);
        if(group.length>1){const label=document.createElementNS(NS,'text');label.setAttribute('x',x);label.setAttribute('y',y+3.2/z);label.setAttribute('text-anchor','middle');label.setAttribute('font-size',9/z);label.setAttribute('fill','#fff');label.setAttribute('font-weight','700');label.setAttribute('pointer-events','none');label.setAttribute('aria-hidden','true');label.textContent=group.length;svg.appendChild(label);}
      });
      $('#mapTitle').innerHTML=uiHTML`<b>${esc(sel?r.location.label:C.name)}</b>${sel?uiHTML(' · <a href="#" id="allStates">All states</a>'):''}${pts.length?uiHTML` <button id="mapExtent" type="button" class="btn btn-line btn-sm">${usWhole?translateUI('Show addresses'):translateUI('Whole US')}</button>`:''}`;
      $('#mapCount').textContent=translateUI("{0} listings at {1} mapped {2}",[pts.length,groups.size,groups.size===1?translateUI('address'):translateUI('addresses')]);
      const extent=$('#mapExtent');if(extent)extent.onclick=()=>{usWhole=!usWhole;renderMap();};
      const unpinned=Math.max(0,r.total-pts.length);
      // Pins at a ZIP Code area or city centre are approximate and are never described as a venue or street address.
      $('#mapNote').textContent=pts.length?(pts.some(p=>p.approximate)?translateUI("Pins mark the centre of each listing’s city or ZIP Code area: approximate, not the venue. Numbered pins have several opportunities. Darker states have more listings.{0}",[unpinned?translateUI(" {0} listings have no map position and remain in the list.",[unpinned]):'']):translateUI("Markers use source coordinates or matched street addresses. Address matches are approximate positions along the street. Numbered markers have several opportunities. Darker states have more listings.{0}",[unpinned?translateUI(" {0} listings have no verified map position and remain in the list.",[unpinned]):''])):translateUI("No verified coordinates are available for these {0} listings yet. All results remain in the list; we do not guess map positions. Darker states have more listings.",[r.total]);
      svg.setAttribute('aria-label',translateUI("Map of {0} source-proved US locations, with states shaded by number of listings{1}. Search by state or ZIP Code above.",[pts.length,sel?', '+r.location.label+' selected':'']));
      const a=$('#allStates'); if(a) a.onclick=e=>{e.preventDefault();S.q='';$('#q').value='';track('filters_changed',{removed:'q'});search({reason:'filter'});};
    }
    renderMapSel();
  }
  function renderMapSel(){
    const box=$('#mapsel'); const o = selected && (shown.find(x=>x.id===selected) || (last.map_points.find(p=>p.id===selected)));
    if (!o) { box.hidden=true; return; }
    const full = shown.find(x=>x.id===selected);
    const point=last.map_points.find(p=>p.id===selected),group=point?last.map_points.filter(p=>p.lat===point.lat&&p.lng===point.lng):[];
    const chooser=group.length>1?uiHTML`<label for="mapOpportunities">Opportunities at this venue</label><select id="mapOpportunities">${group.map(p=>uiHTML`<option value="${esc(p.id)}"${p.id===selected?' selected':''}>${esc(p.title)}${p.start?' · '+esc(fmt(p.start,MK)):''}</option>`).join('')}</select>`:'';
    box.innerHTML=uiHTML`<div><b>${esc(o.title)}</b><span>${full?esc(U.when(full,MK)) + ' · ' + esc(full.location.label):translateUI('Further down the list')}</span>${chooser}</div><div class="acts"><button class="btn btn-turf btn-sm" type="button" data-qv="${esc(o.id)}">Details</button><button class="x" type="button" id="selX" aria-label="Clear selection">×</button></div>`;
    box.hidden=false; $('#selX').onclick=()=>select(null);
    const choices=$('#mapOpportunities');if(choices)choices.onchange=()=>select(choices.value,{scroll:false});
  }
  function select(id, {scroll=true}={}){
    selected=id;
    $$('#list .ocard').forEach(el=>el.setAttribute('aria-current',String(el.dataset.id===id)));
    $$('.pin').forEach(p=>p.classList.toggle('hot',(p.dataset.ids||p.dataset.id).split(',').includes(id)));
    renderMapSel();
    if (id && scroll && S.view==='list' && innerWidth>900) { const el=document.querySelector(`#list .ocard[data-id="${CSS.escape(id)}"]`); if(el) el.scrollIntoView({block:'nearest',behavior:U.RM?'auto':'smooth'}); }
  }

  function renderSeason(){
    const r=last, ms=[]; const t=new Date(U.TODAY+'T12:00:00Z'); for(let i=0;i<12;i++){ const d=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+i,15)); ms.push(d.toISOString().slice(0,7)); }
    const c=r.facets.months, max=Math.max(1,...ms.map(m=>c[m]||0));
    $('#months').innerHTML=ms.map(m=>uiHTML`<button type="button" class="mo" data-m="${m}" aria-label="${fmt(m+'-15',MK,{month:'long',year:'numeric'})}: ${c[m]||0} listings"><b aria-hidden="true">${c[m]||0}</b><div class="bar" style="height:${Math.round(4+150*(c[m]||0)/max)}px"></div><span aria-hidden="true">${fmt(m+'-15',MK,{month:'short'})}</span></button>`).join('');
    $('#calNote').textContent = r.facets.undated ? translateUI("{0} more {1} regular or year-round (street trading, weekly markets) and aren’t shown by month.",[r.facets.undated,r.facets.undated===1?translateUI('listing is'):translateUI('listings are')]) : '';
  }

  /* ---------- coverage-building market ---------- */
  function renderCoverage(r){
    $('#strip').hidden = true; $('#ctrls').hidden = true; $('#afilters').innerHTML='';
    $('#h1').textContent = translateUI("Find pitches in {0}",[C.name]); document.title = translateUI("{0}: coming soon | FindPitches",[C.name]);
    $("#sum").innerHTML = "";
    $('#fmain').className='fmain v-list nomap'; $('#mapwrap').hidden=true; $('#cal').hidden=true;
    $('#list').innerHTML = U.coverageBuilding(MK);
    $('#status').textContent = translateUI("{0} is coming soon. No listings yet.",[C.name]);
  }

  /* ---------- quick view drawer (focus-trapped; Escape closes; focus returns) ---------- */
  let opener=null;
  async function openDrawer(id, from){
    opener=document.activeElement; select(id,{scroll:false});
    const D=$('#drawer'); D.innerHTML=uiHTML('<div class="skel" style="height:40px;margin-bottom:12px"></div><div class="skel" style="height:220px"></div>'); D.hidden=false; $('#scrim').hidden=false; document.body.style.overflow='hidden';
    let o; try { o = await api.opportunities.get(id); } catch(e){ D.innerHTML=uiHTML`<div class="dtop"><span></span><button class="x" type="button" data-closedrawer aria-label="Close">×</button></div><h2 id="dName" tabindex="-1">Listing not available</h2><p class="muted">It may have been removed. <a href="finder.html">Back to search</a></p>`; $('#dName').focus(); return; }
    const inList = shown.find(x=>x.id===id); if (inList) o.distance_km = inList.distance_km;
    const f=freshness(o,MK), on=st.saved.has(o.id), sp=o.type==='sport';
    track('opportunity_opened',{id, market:MK, from: from||'finder_list', locked:o.access.locked});
    D.innerHTML=uiHTML`<div class="dtop"><span class="ty ${sp?'sport':''}">${esc(translateUI(o.type_label))}</span><button class="x" type="button" data-closedrawer aria-label="Close quick view">×</button></div>
      <h2 id="dName" tabindex="-1">${esc(o.title)}</h2><p class="muted" style="margin:0">${esc(o.location.label)}</p>
      ${factsHTML(o,{from:last&&last.location.label})}
      ${applyPanel(o)}
      ${o.notes?uiHTML`<p class="dnote">${esc(o.notes)}</p>`:''}
      <p class="fresh ${f.cls}"><i aria-hidden="true"></i>${esc(f.long)}</p>
      <div class="dfoot"><button class="btn btn-line" type="button" data-save="${esc(o.id)}" aria-pressed="${on}">${on?translateUI('★ Saved'):translateUI('☆ Save')}</button><a class="btn btn-line" href="${R.href.opportunity(o.id, o.market)}">Full listing</a></div>`;
    $('#dName').focus();
  }
  function closeDrawer(){ if($('#drawer').hidden) return; $('#drawer').hidden=true; $('#scrim').hidden=true; document.body.style.overflow=''; if(opener && document.contains(opener)) opener.focus(); }
  $('#drawer').addEventListener('keydown',e=>{
    if (e.key==='Escape') { e.stopPropagation(); closeDrawer(); }
    if (e.key==='Tab') { const f=[...$('#drawer').querySelectorAll('a[href],button:not([disabled])')]; if(!f.length) return; const a=f[0], z=f[f.length-1];
      if (e.shiftKey && (document.activeElement===a||document.activeElement.id==='dName')) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement===z) { e.preventDefault(); a.focus(); } }
  });

  function makeAlert(){ createAlert(query(), { placeLabel: last && last.location && last.location.kind!=='unknown' ? last.location.label : null }); }

  /* ---------- events ---------- */
  $('#sform').addEventListener('submit',e=>{ e.preventDefault(); S.q=$('#q').value.trim(); S.sells=$('#sells').value; if(CAN.radius) S.radius=$('#radius').value; S.when=$('#when').value; S.month='';
    track('search_submitted',{market:MK, has_location:!!S.q, radius_km:radiusKm()||null, sells:S.sells||null, when:S.when||null});
    $('#sform').classList.remove('open'); $('#moreBtn').setAttribute('aria-expanded','false');
    search().then(()=>{ if (innerWidth<=760) $('#h1').focus(); }); });
  ['sells','radius','when'].forEach(id=>{ const el=$('#'+id); if(el) el.addEventListener('change',()=>{ S[id]=el.value; S.month=''; track('filters_changed',{[id]:el.value||null}); search({reason:'filter'}); }); });
  $('#moreBtn').onclick=()=>{ const o=$('#sform').classList.toggle('open'); $('#moreBtn').setAttribute('aria-expanded',String(o)); };
  $('#sort').onchange=e=>{ S.sort=e.target.value; track('sort_changed',{sort:S.sort}); search({reason:'sort'}); };
  $('#alertBtn').onclick=makeAlert;
  $$('[data-view]').forEach(b=>b.onclick=()=>{ S.view=b.dataset.view; track('view_changed',{view:S.view}); syncUrl(); renderView(); $('#status').textContent = {list:translateUI('Showing the list.'),map:translateUI('Showing the map.'),season:translateUI('Showing listings by month.')}[S.view]; });
  document.addEventListener('click',e=>{
    const t=e.target;
    if (t.closest('[data-closedrawer]')||t===$('#scrim')) return closeDrawer();
    const chip=t.closest('.chip[data-t]'); if(chip){ const v=chip.dataset.t; if(!v) S.types.clear(); else S.types.has(v)?S.types.delete(v):S.types.add(v); track('filters_changed',{types:[...S.types]}); return search({reason:'filter'}).then(()=>{ const c=document.querySelector(`.chip[data-t="${v}"]`); c&&c.focus(); }); }
    const rm=t.closest('[data-rm]'); if(rm) return removeFilter(rm.dataset.rm);
    if (t.closest('#clearAll')) { S.q=''; S.sells=''; S.when=''; S.month=''; S.types.clear(); ['q','sells','when'].forEach(i=>$('#'+i).value=''); track('filters_changed',{cleared:true}); return search({reason:'filter'}).then(()=>$('#h1').focus()); }
    const sg=t.closest('[data-sug]'); if(sg) return applySuggestion(sg.dataset.sug);
    if (t.closest('#more')) { S.page++; track('results_loaded_more',{page:S.page}); return search({append:true, focusFirstNew:true}); }
    const mo=t.closest('.mo'); if(mo){ S.month=mo.dataset.m; S.view='list'; track('filters_changed',{month:S.month}); return search({reason:'filter'}).then(()=>$('#h1').focus()); }
    const qv=t.closest('[data-qv]'); if(qv) return openDrawer(qv.dataset.qv,'map');
    const pin=t.closest('.pin'); if(pin) return select(pin.dataset.id);
    const stt=t.closest('.st'); if(stt){ S.q=stt.dataset.st; $('#q').value=S.q; track('filters_changed',{state:S.q}); return search({reason:'filter'}); }
    const open=t.closest('a[data-open]'); if(open && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button===0 && open.closest('#list')){ e.preventDefault(); return openDrawer(open.dataset.open,'finder_list'); }
  });
  $('#map').addEventListener('keydown',e=>{const pin=e.target.closest('.pin');if(pin&&['Enter',' '].includes(e.key)){e.preventDefault();select(pin.dataset.id,{scroll:false});}});
  $('#list').addEventListener('mouseover',e=>{ const r=e.target.closest('.ocard'); $$('.pin').forEach(p=>{const ids=(p.dataset.ids||p.dataset.id).split(',');p.classList.toggle('hot',(r&&ids.includes(r.dataset.id))||ids.includes(selected));}); });
  const tip=$('#tip');
  $('#map').addEventListener('mousemove',e=>{ const p=e.target.closest('.pin,.st'); if(!p){tip.hidden=true;return;} tip.textContent=p.dataset.n; tip.hidden=false; tip.style.left=Math.min(e.clientX+12,innerWidth-250)+'px'; tip.style.top=(e.clientY+12)+'px'; if(p.classList.contains('pin')) $$('#list .ocard').forEach(r=>r.classList.toggle('hot',(p.dataset.ids||p.dataset.id).split(',').includes(r.dataset.id))); });
  $('#map').addEventListener('mouseleave',()=>{tip.hidden=true;$$('#list .ocard.hot').forEach(r=>r.classList.remove('hot'));});
  document.addEventListener('fp:session',()=>search({reason:'session'}));
  document.addEventListener('fp:saved',e=>{ const b=document.querySelector(`#drawer [data-save]`); if(b){ const on=st.saved.has(b.dataset.save); b.textContent=on?translateUI('★ Saved'):translateUI('☆ Save'); } });

  search({reason:'init'});
})();
