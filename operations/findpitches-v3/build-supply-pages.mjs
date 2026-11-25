// Builds the supply-side pages (organisers advertising a pitch for free) as
// static templates the customer Worker serves like crawler.html: meaningful
// HTML without JavaScript, unique titles and descriptions, visible FAQs with
// matching structured data, and links between every page. The Worker adds the
// canonical URL and the robots tag; SUPPLY_PAGES in customer-worker.mjs lists them.
//   node operations/findpitches-v3/build-supply-pages.mjs
// Edit the content here, run it, and commit both this file and the output.
// No invented statistics, testimonials or claims: practical guidance only,
// hedged where rules differ by place.
import fs from 'node:fs';

const OUT = new URL('../../web/findpitches-v3-web/public/', import.meta.url);
const SITE = 'https://findpitches.com';
const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HUB = '/advertise-a-pitch/', SUBMIT = '/advertise-a-pitch/submit/';
const UK_PAGES = [
  ['/advertise-a-pitch/car-parks-retail-and-business-parks/', 'Car parks, retail and business parks'],
  ['/advertise-a-pitch/ev-charging-stations/', 'EV charging stations'],
  ['/advertise-a-pitch/pubs-and-hospitality/', 'Pubs, cafés and hospitality venues'],
  ['/advertise-a-pitch/markets-and-events/', 'Markets, festivals and events'],
  ['/advertise-a-pitch/hosting-traders-on-your-site/', 'Hosting traders on your site: a checklist'],
];
const CSS = `.ahero{background:var(--turf-deep);color:#fff}.ahero .wrap{padding-block:clamp(36px,5vw,64px)}.ahero .crumbs,.ahero .crumbs a{color:#BFD8C8}
.ahero h1{font-family:var(--display);font-weight:700;font-size:clamp(2rem,4.4vw,3.1rem);letter-spacing:-.03em;line-height:1.05;max-width:22em;margin:.3em 0}
.ahero .lead{color:#DCEBE1;font-size:1.12rem;max-width:40em}.ahero .ctas{display:flex;flex-wrap:wrap;gap:10px;margin:22px 0 8px}
.ticks{list-style:none;padding:0;margin:16px 0 0;display:flex;flex-wrap:wrap;gap:8px 18px;font-weight:600}.ticks li::before{content:"✓ ";color:#FFB59E}
.adoc{display:grid;gap:26px;max-width:56rem}.adoc h2{font-size:1.35rem;margin:0 0 8px}.adoc p{margin:0 0 10px}.adoc ul,.adoc ol{margin:0 0 10px;padding-left:1.2em;display:grid;gap:6px}
.agrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));gap:12px}.agrid a{display:block;border:1px solid var(--line);border-radius:12px;padding:14px;text-decoration:none;color:inherit}.agrid a b{display:block;margin-bottom:4px}
.adoc details{border-bottom:1px solid var(--line);padding:10px 0}.adoc summary{font-weight:600;cursor:pointer}.aend{background:var(--chalk);border-radius:14px;padding:20px}.small{font-size:.9rem;color:var(--muted,#555)}`;
const SCRIPTS = ['config', 'locales', 'i18n', 'routes', 'v3-api', 'api', 'shell'].map(s => `<script src="/assets/js/${s}.js"></script>`).join('\n');

function page({ file, path, title, description, over, h1, lead, sections, faq, related = UK_PAGES, crumb, placement, hreflang = null, market = 'GB' }) {
  const url = SITE + path;
  const ld = [
    { '@context': 'https://schema.org', '@type': 'WebPage', name: title.replace(/ \| FindPitches$/, ''), description, url, isPartOf: { '@type': 'WebSite', name: 'FindPitches', url: SITE + '/' } },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ name: 'FindPitches', item: SITE + '/' }, ...(path === HUB ? [] : [{ name: market === 'US' ? 'Advertise vendor space' : 'Advertise a pitch', item: SITE + (market === 'US' ? path : HUB) }]), ...(path === HUB || market === 'US' ? [{ name: crumb, item: url }] : [{ name: crumb, item: url }])].filter((x, i, all) => all.findIndex(y => y.item === x.item) === i).map((x, i) => ({ '@type': 'ListItem', position: i + 1, ...x })) },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  const crumbs = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › ${path === HUB || market === 'US' ? `<span>${esc(crumb)}</span>` : `<a href="${HUB}">Advertise a pitch</a> › <span>${esc(crumb)}</span>`}</nav>`;
  const cta = (p, label = market === 'US' ? 'List your vendor space – free' : 'Advertise your pitch – free', cls = 'btn btn-flag') => `<a class="${cls}" href="${SUBMIT}" data-track="advertise_cta" data-placement="${p}">${label}</a>`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index,follow">
${hreflang ? hreflang.map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${SITE + href}">`).join('\n') + '\n' : ''}<meta property="og:type" content="website"><meta property="og:site_name" content="FindPitches"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}">
<link rel="stylesheet" href="/assets/css/fonts.css">
<link rel="stylesheet" href="/assets/css/fp.css">
<style>
${CSS}
</style>
${ld.map(j => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body data-page="advertise">
<div id="fp-top"></div>
<main id="main">
<section class="ahero"><div class="wrap">
  ${crumbs}
  <p class="over" style="color:#FFB59E">${esc(over)}</p>
  <h1>${esc(h1)}</h1>
  <p class="lead">${esc(lead)}</p>
  <div class="ctas">${cta(placement + '_hero')}<a class="btn btn-ghost" href="#how" style="color:#fff">How it works</a></div>
  <ul class="ticks"><li>Free to advertise</li><li>No listing fees</li><li>No commission</li><li>Traders contact you directly</li><li>You choose who trades</li></ul>
</div></section>
<div class="wrap section adoc">
${sections.join('\n')}
<section id="faq"><h2>Questions</h2>
${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n')}
</section>
<section class="aend"><h2>${market === 'US' ? 'List your vendor space today' : 'Advertise your pitch today'}</h2><p>It takes about five minutes. We check every listing before it goes live, usually within two working days.</p>${cta(placement + '_end')}</section>
<nav aria-label="More for organisers"><h2>More for organisers</h2><ul>${(path === HUB ? related : [[HUB, 'Advertise a pitch for free'], ...related.filter(([p]) => p !== path)]).map(([p, l]) => `<li><a href="${p}">${esc(l)}</a></li>`).join('')}</ul></nav>
</div>
</main>
<div id="fp-foot"></div>
${SCRIPTS}
</body>
</html>
`;
  fs.writeFileSync(new URL(file, OUT), html);
  return file;
}

const how = (market = 'GB') => `<section id="how"><h2>How it works</h2><ol>
<li><b>Tell us about your ${market === 'US' ? 'space' : 'pitch'}.</b> Where it is, when traders can sell, what it costs (free is fine) and what you provide. It takes about five minutes.</li>
<li><b>Confirm your email address.</b> We send you a link so we know the listing really comes from you.</li>
<li><b>We check it and publish it.</b> Every listing is reviewed by a person before it goes live, usually within two working days.</li>
<li><b>Traders contact you directly.</b> You talk to them, agree terms and choose who trades. FindPitches does not take bookings, payments or commission.</li>
<li><b>We keep it current.</b> Every couple of months we email you to check the ${market === 'US' ? 'space' : 'pitch'} is still available. One click keeps it live, marks it filled or takes it down.</li>
</ol></section>`;
const contactNote = `<section><h2>Who sees your details</h2><p>Your listing (the place, the terms, the facilities and what you are looking for) is public, so anyone can find it. The contact details you choose for enquiries are shown to traders who subscribe to FindPitches Pro, who then contact you directly. Your own administrative details stay private and are only used to manage your listing.</p></section>`;

const built = [];
built.push(page({ file: 'advertise-a-pitch.html', path: HUB, crumb: 'Advertise a pitch', placement: 'hub',
  title: 'Advertise Your Street Food Pitch for Free | FindPitches',
  description: 'Advertise a pitch for food trucks, market stalls, craft traders and pop-ups on FindPitches. Free to list, no fees or commission, and traders contact you directly.',
  over: 'For landowners, businesses, markets and event organisers',
  h1: 'Advertise Your Street Food Pitch – Completely Free',
  lead: 'Got space for a food truck, a coffee van, a market stall or a craft pop-up? List it on FindPitches and traders looking for somewhere to sell can find it and contact you directly.',
  hreflang: [['en-GB', HUB], ['en-US', '/us/advertise-vendor-space/'], ['x-default', HUB]],
  sections: [
    `<section><h2>Who advertises on FindPitches</h2><div class="agrid">
<a href="/advertise-a-pitch/car-parks-retail-and-business-parks/"><b>Car parks, retail and business parks</b>Spare space that could host a regular food, coffee or market pitch.</a>
<a href="/advertise-a-pitch/ev-charging-stations/"><b>EV charging stations</b>Something for drivers to enjoy while their car charges.</a>
<a href="/advertise-a-pitch/pubs-and-hospitality/"><b>Pubs, cafés and venues</b>Food trucks, residencies and pop-ups for your customers.</a>
<a href="/advertise-a-pitch/markets-and-events/"><b>Markets, festivals and events</b>Stalls and trader spaces for food, crafts, produce and retail.</a>
<a href="/advertise-a-pitch/hosting-traders-on-your-site/"><b>Landowners, farms and estates</b>A practical checklist before you host traders on your land.</a>
<a href="/us/advertise-vendor-space/"><b>In the United States?</b>List vendor space, food truck spots and booths for free.</a>
</div></section>`,
    `<section><h2>Every kind of trader</h2><p>FindPitches is used by traders looking for somewhere to sell: street food and catering, coffee and drinks, market stalls, crafts and makers, local produce, general retail, and stands at festivals, shows and sports events. Say who you are looking for and the right traders can find you.</p></section>`,
    how(),
    `<section><h2>What it costs</h2><p>Nothing. There are no listing fees, no commission and no contract. FindPitches does not take a share of any rent or booking, and does not collect pitch fees, deposits or other payments on your behalf. Whatever you agree with a trader is between you and them.</p></section>`,
    `<section><h2>What makes a good listing</h2><ul>
<li><b>Where:</b> the address or area, and whether there is room for a van, a trailer or a stall.</li>
<li><b>When:</b> the days and hours traders can sell, and your busiest times.</li>
<li><b>Terms:</b> free, a fixed fee, or "to be agreed". Be clear: traders plan around it.</li>
<li><b>Facilities:</b> electricity, water, toilets, lighting, parking and anything else you provide.</li>
<li><b>Who you want:</b> food, coffee, crafts, produce, retail, or anything that suits your customers.</li>
</ul><p>Keep phone numbers and email addresses out of the description: put them in the enquiry section, where they are shown to subscribing traders only.</p></section>`,
    contactNote,
  ],
  faq: [
    ['Is it really free to advertise a pitch?', 'Yes. Listing a pitch on FindPitches is free, with no listing fees and no commission. Traders pay for a FindPitches subscription; organisers do not.'],
    ['Who can see my contact details?', 'Your listing is public. The contact details you give for enquiries are shown to FindPitches subscribers, so traders can contact you directly. Your administrative contact details are never published.'],
    ['What kinds of pitch can I advertise?', 'Any trading opportunity: a regular pitch on private or commercial land, market stalls, spaces at festivals, shows, fairs and sports events, Christmas markets, and council street trading pitches.'],
    ['How long does my listing stay up?', 'Ongoing listings stay up while the pitch is available. We email you every couple of months to check, and one click keeps the listing live. Dated events come down automatically when they end.'],
    ['How quickly will my listing go live?', 'We review every listing before it is published, usually within two working days of you confirming your email address.'],
    ['Do I need a licence to host a trader?', 'It depends on where you are and how often traders will be there. Our checklist for hosting traders explains what to ask your council about street trading and planning.'],
    ['Can I remove my listing?', 'Yes, at any time, using the link in any email we send you. You can also tell us when the pitch has been filled.'],
  ],
}));

built.push(page({ file: 'advertise-ev-charging.html', path: '/advertise-a-pitch/ev-charging-stations/', crumb: 'EV charging stations', placement: 'ev',
  title: 'Food Trucks and Coffee Vans at EV Charging Stations | FindPitches',
  description: 'Advertise a free pitch for a food truck, coffee van or pop-up at your EV charging station. What works, what to check and how to find traders on FindPitches.',
  over: 'For charging hub operators and site owners',
  h1: 'Advertise a pitch at your EV charging station',
  lead: 'Drivers often have time to fill while their car charges. A coffee van, food truck or small pop-up gives them something to do, and gives traders a steady flow of customers. List the pitch on FindPitches for free and traders can contact you directly.',
  sections: [
    `<section><h2>What works at a charging site</h2><ul>
<li><b>Coffee and breakfast</b> for early and commuter charging.</li>
<li><b>Lunch and hot food</b> where drivers stop on longer journeys.</li>
<li><b>Snacks, cold drinks and ice cream</b> for shorter stops and summer days.</li>
<li><b>Occasional pop-ups</b> such as a weekend market stall or a seasonal trader.</li>
</ul><p>Match the trader to the times your chargers are busiest, and say when those are in your listing.</p></section>`,
    `<section><h2>Plan the space</h2><ul>
<li>Keep charging bays, cables, kerbs and walkways clear, and keep the trader away from vehicle routes.</li>
<li>Decide where customers will queue and where any seating or bins go.</li>
<li>If you can offer an electricity supply, say so: it saves the trader running a generator. If not, say whether generators are allowed.</li>
<li>Think about lighting for winter afternoons and early mornings.</li>
</ul></section>`,
    `<section><h2>Check before trading starts</h2><ul>
<li>Your lease or the landowner's consent covers a trader on the site.</li>
<li>Whether your council needs a street trading consent or licence, and whether planning permission is needed for a regular pitch. See our <a href="/advertise-a-pitch/hosting-traders-on-your-site/">checklist for hosting traders</a>.</li>
<li>The trader's public liability insurance and, for food, their registration with their council and food hygiene rating.</li>
<li>Your own insurer is happy with a trader on site.</li>
</ul></section>`,
    how(),
    contactNote,
  ],
  faq: [
    ['Why put a food truck or coffee van at an EV charging station?', 'Drivers often wait with their car while it charges. A trader gives them food, drinks or something to browse, and can make your site a more appealing place to stop.'],
    ['Do I have to charge the trader rent?', 'No. Some sites offer a pitch free because the trader adds something for drivers; others ask for a fee. Say which in your listing.'],
    ['Can a food truck plug into my supply?', 'Only if you choose to offer it and it is safe to do so. Say in your listing whether electricity is available; a qualified electrician should advise on any connection.'],
    ['What does advertising on FindPitches cost?', 'Nothing. There are no listing fees and no commission.'],
  ],
}));

built.push(page({ file: 'advertise-commercial-sites.html', path: '/advertise-a-pitch/car-parks-retail-and-business-parks/', crumb: 'Car parks, retail and business parks', placement: 'commercial',
  title: 'Rent Space to a Food Truck or Market Trader | FindPitches',
  description: 'Advertise a free pitch at your car park, retail park, business park or industrial estate. Find food trucks, coffee vans and market traders who contact you directly.',
  over: 'For car parks, retail parks, business parks and industrial estates',
  h1: 'Advertise a trading pitch at your car park, retail park or business park',
  lead: 'A corner of a car park or a forecourt can host a lunchtime food truck, a morning coffee van or a weekend market stall. List the space on FindPitches for free and traders looking for a regular pitch can contact you directly.',
  sections: [
    `<section><h2>Ways sites use a pitch</h2><ul>
<li><b>Weekday lunch</b> for people working on a business park or industrial estate without a canteen.</li>
<li><b>Coffee at the entrance</b> of a retail park or office campus in the morning.</li>
<li><b>Weekend or evening markets</b> in a car park that is quiet outside business hours.</li>
<li><b>Seasonal pop-ups</b>: Christmas trees, summer ice cream, local produce.</li>
</ul></section>`,
    `<section><h2>Agree the basics</h2><ul>
<li><b>Days and hours</b>, and whether the pitch is the same trader every time or a rota.</li>
<li><b>Terms:</b> free, a fixed weekly fee, or to be agreed. Put it in your listing.</li>
<li><b>Space:</b> how many parking bays the trader can use, and where customers queue.</li>
<li><b>Facilities:</b> electricity, water, toilets and waste. Say what you can offer.</li>
<li><b>Notice:</b> how either side can end the arrangement. A short written agreement helps.</li>
</ul></section>`,
    `<section><h2>Check before trading starts</h2><ul>
<li>Your lease or the landowner allows a trader, and any other tenants are happy.</li>
<li>Your council: land the public can use without paying may count as a "street" for street trading rules, and a permanent pitch may need planning permission. Our <a href="/advertise-a-pitch/hosting-traders-on-your-site/">checklist</a> explains what to ask.</li>
<li>The trader's public liability insurance and, for food, their council registration and hygiene rating.</li>
</ul></section>`,
    how(),
    contactNote,
  ],
  faq: [
    ['Can I rent part of my car park to a food truck?', 'Often, yes, if your lease or ownership allows it. Check whether your council needs a street trading consent and whether a regular pitch needs planning permission.'],
    ['How much should I charge for a pitch?', 'That is up to you. Some sites charge a weekly fee, some ask nothing because a trader brings people to the site. FindPitches does not take any share.'],
    ['Can I advertise for a market rather than one trader?', 'Yes. List it as market stalls and say how many spaces you have and when the market runs.'],
    ['What does it cost to advertise?', 'Nothing. Advertising a pitch on FindPitches is free.'],
  ],
}));

built.push(page({ file: 'advertise-pubs-hospitality.html', path: '/advertise-a-pitch/pubs-and-hospitality/', crumb: 'Pubs, cafés and hospitality', placement: 'pubs',
  title: 'Food Trucks and Pop-Ups at Pubs, Cafés and Venues | FindPitches',
  description: 'Find a food truck, street food residency or pop-up for your pub, bar, café or venue. Advertise the pitch on FindPitches for free and traders contact you directly.',
  over: 'For pubs, bars, cafés, breweries and venues',
  h1: 'Find a food truck or pop-up for your pub or venue',
  lead: 'No kitchen, or want something different on a busy night? A food truck, street food residency or pop-up stall can give your customers more choice. Advertise the pitch on FindPitches for free and traders can contact you directly.',
  sections: [
    `<section><h2>Arrangements that work</h2><ul>
<li><b>A regular night</b>, such as a pizza van every Friday or a burger truck on match days.</li>
<li><b>A residency</b>: one trader for a few weeks or months, often in a beer garden.</li>
<li><b>Events</b>: a beer festival, quiz night, live music or a summer weekend.</li>
<li><b>Non-food pop-ups</b>: makers' markets, vintage stalls or local producers.</li>
</ul></section>`,
    `<section><h2>Check before trading starts</h2><ul>
<li>Who sells what: usually you sell drinks under your licence, and the trader sells their own food.</li>
<li>In England and Wales, hot food or drink sold between 11pm and 5am needs a late night refreshment licence. Ask your council if trading will run late.</li>
<li>The trader's public liability insurance, their registration with their council and their food hygiene rating.</li>
<li>Noise, smells and neighbours, especially for a trader running a generator.</li>
</ul><p>More in our <a href="/advertise-a-pitch/hosting-traders-on-your-site/">checklist for hosting traders</a>.</p></section>`,
    how(),
    contactNote,
  ],
  faq: [
    ['How do I find a food truck for my pub?', 'Advertise the pitch on FindPitches with the days, times and terms. Traders looking for regular pitches can find it and contact you directly.'],
    ['Do I need to change my premises licence?', 'Not usually for a food trader selling their own food, but rules vary. If hot food will be sold after 11pm in England or Wales, ask your council about late night refreshment.'],
    ['Can I advertise a residency rather than a single night?', 'Yes. Choose a regular or limited-period arrangement and describe it in the listing.'],
    ['What does it cost?', 'Advertising on FindPitches is free, with no commission.'],
  ],
}));

built.push(page({ file: 'advertise-markets-events.html', path: '/advertise-a-pitch/markets-and-events/', crumb: 'Markets, festivals and events', placement: 'events',
  title: 'Advertise Market Stalls and Trader Spaces for Free | FindPitches',
  description: 'Find traders for your market, festival, fair, show or sports event. Advertise stalls and trader spaces on FindPitches for free: food, crafts, produce and retail.',
  over: 'For market operators, festival and event organisers',
  h1: 'Find traders for your market, festival or event',
  lead: 'Whether you run a weekly market, a craft fair, a Christmas market, a food festival or a sports event, list your stalls and trader spaces on FindPitches for free. Traders searching for events like yours can find them and get in touch.',
  sections: [
    `<section><h2>Who you can reach</h2><p>Traders use FindPitches to find somewhere to sell: street food and drink, crafts and makers, local produce, gifts and general retail, and stands at shows and sports events. Say who you want and how many spaces you have.</p></section>`,
    `<section><h2>Put the details traders need in your listing</h2><ul>
<li><b>Dates</b>: the first and last trading day, or how often the market runs.</li>
<li><b>Application deadline</b>, if you have one.</li>
<li><b>Fees</b>: the pitch fee per day or per event, or "free".</li>
<li><b>What you provide</b>: power, water, gazebos, tables, lighting, parking for vans.</li>
<li><b>Requirements</b>: insurance, hygiene ratings, gas safety certificates, or product rules.</li>
<li><b>How to apply</b>: your own application form or page, or just your contact details.</li>
</ul></section>`,
    `<section><h2>How it works with your own application process</h2><p>FindPitches does not take applications or bookings. If you already have an application form, add its address and traders will use it. If not, traders contact you directly and you choose who trades.</p></section>`,
    how(),
    contactNote,
  ],
  faq: [
    ['Can I list a regular market?', 'Yes. Choose "regular" and describe when it runs. It stays listed while you confirm it is still taking traders.'],
    ['Can I link to my existing application form?', 'Yes. Add the address of your application page and traders will be sent there.'],
    ['Is it only for food traders?', 'No. List spaces for any trader: food, crafts, produce, retail, services or sponsors.'],
    ['What does it cost to list an event?', 'Nothing. There are no listing fees and no commission.'],
  ],
}));

built.push(page({ file: 'advertise-hosting-guide.html', path: '/advertise-a-pitch/hosting-traders-on-your-site/', crumb: 'Hosting traders on your site', placement: 'guide',
  title: 'Hosting a Food Truck or Market Stall on Your Site: A Checklist | FindPitches',
  description: 'A practical checklist for landowners and businesses hosting a food truck, coffee van or market stall: permission, council licensing, planning, insurance, power and terms.',
  over: 'A practical checklist for landowners and businesses',
  h1: 'Hosting a food truck or market stall on your site: what to check',
  lead: 'Thinking of letting a trader use your land, car park or forecourt? Most arrangements are simple, but a few things are worth checking first. This is general guidance, not legal advice: rules differ between councils and between England, Wales, Scotland and Northern Ireland.',
  sections: [
    `<section><h2>1. Permission to use the space</h2><p>If you rent the site, check that your lease allows a trader, and ask the landlord if you are unsure. On a shared site such as a retail or business park, check with the managing agent and other occupiers.</p></section>`,
    `<section><h2>2. Street trading</h2><p>Councils control street trading, and in some areas this can include private land that the public can use without paying, such as a car park or forecourt. Some areas need a consent or licence, some ban trading on certain streets, and London, Scotland and Northern Ireland have their own rules. Ask your council's licensing team before trading starts; traders who already trade nearby may know the local position.</p></section>`,
    `<section><h2>3. Planning</h2><p>Occasional or short-term use of land may not need planning permission, but a permanent pitch, a fixed structure or frequent use might. If the pitch will be regular or long-term, ask your council's planning department.</p></section>`,
    `<section><h2>4. The trader's own responsibilities</h2><ul>
<li><b>Food businesses</b> must be registered with their council. Ask to see their food hygiene rating.</li>
<li><b>Insurance</b>: ask for evidence of public liability insurance. Check your own insurer is happy too.</li>
<li><b>Gas and electrics</b>: many organisers ask for a gas safety certificate for LPG equipment, and for electrical equipment to be tested.</li>
</ul></section>`,
    `<section><h2>5. Space, safety and neighbours</h2><ul>
<li>Keep fire routes, entrances and vehicle routes clear, and plan where customers queue.</li>
<li>Agree trading hours that suit neighbours, and say whether generators are allowed.</li>
<li>Agree who clears litter, and how waste water and cooking oil are removed.</li>
</ul></section>`,
    `<section><h2>6. Agree terms in writing</h2><p>A short written agreement avoids misunderstandings: the days and hours, the space, any fee and when it is paid, insurance, cleaning, and how much notice either side gives to end the arrangement. FindPitches does not take part in these agreements or collect any payments.</p></section>`,
    how(),
  ],
  faq: [
    ['Do I need a licence to let a food truck use my land?', 'Sometimes. It depends on your council and how the land is used. Ask your council about street trading and, for a regular pitch, planning.'],
    ['Who is responsible for food hygiene?', 'The trader. Food businesses must register with their council and are inspected and rated. Ask to see their rating.'],
    ['Should I ask for the trader\u2019s insurance?', 'Yes. Ask for evidence of public liability insurance before trading starts, and check your own insurer is happy.'],
    ['Is this legal advice?', 'No. It is general guidance. Rules differ between councils and nations, so check with your council.'],
  ],
}));

built.push(page({ file: 'advertise-us.html', path: '/us/advertise-vendor-space/', crumb: 'Advertise vendor space', placement: 'us', market: 'US',
  title: 'List Vendor Space for Food Trucks and Vendors – Free | FindPitches',
  description: 'Have a lot, a parking area or an event with room for vendors? List vendor space, food truck spots and booths on FindPitches for free. Vendors contact you directly.',
  over: 'For property owners, businesses, markets and event organizers',
  h1: 'Advertise vendor space for free',
  lead: 'Have a parking lot, a business with outdoor space, a farmers market or an event with room for vendors? List your vendor space, food truck spots or booths on FindPitches for free, and vendors looking for somewhere to sell can contact you directly.',
  hreflang: [['en-US', '/us/advertise-vendor-space/'], ['en-GB', HUB], ['x-default', HUB]],
  related: [[HUB, 'Advertising a pitch in the UK']],
  sections: [
    `<section><h2>What you can list</h2><ul>
<li><b>Food truck spots</b> at a brewery, office park, apartment complex or parking lot.</li>
<li><b>Booths and vendor spaces</b> at farmers markets, craft fairs, festivals and fairs.</li>
<li><b>Concessions</b> at sports events, tournaments and race days.</li>
<li><b>Pop-up space</b> for makers, produce and retail vendors.</li>
</ul></section>`,
    `<section><h2>Check before vendors start</h2><ul>
<li><b>Local permits:</b> cities and counties set their own rules for vendors, food trucks and temporary events. Check with your city or county, and make sure your zoning allows vending on your property.</li>
<li><b>Food safety:</b> food vendors usually need a permit from the local health department, and many food trucks must operate from a licensed commissary. These are normally the vendor's responsibility.</li>
<li><b>Fire safety:</b> propane and cooking equipment may need a fire department inspection or permit.</li>
<li><b>Insurance:</b> many hosts ask vendors for a certificate of insurance, often naming the host as additional insured.</li>
</ul><p>This is general information, not legal advice: requirements vary by state, county and city.</p></section>`,
    how('US'),
    `<section><h2>Who sees your details</h2><p>Your listing is public. The contact details you choose for inquiries are shown to vendors who subscribe to FindPitches Pro, who contact you directly. FindPitches does not take bookings, collect booth fees or charge commission.</p></section>`,
  ],
  faq: [
    ['Is it free to list vendor space?', 'Yes. Listing vendor space on FindPitches is free, with no listing fees and no commission.'],
    ['Can I list a parking lot for food trucks?', 'Yes, if your property and local rules allow it. Check your zoning and any city or county vendor permits first.'],
    ['Who needs the health permit, me or the vendor?', 'Usually the vendor holds their own health department permit, and food trucks typically operate from a licensed commissary. Check local requirements.'],
    ['How do vendors apply?', 'Vendors contact you directly, or use your own application form if you add its address to the listing.'],
  ],
}));

console.log('built', built.join(', '));
