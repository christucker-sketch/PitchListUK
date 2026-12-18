// Builds the legal pages (privacy notice, terms, organiser privacy notice,
// submission terms) from the Markdown documents in docs/legal/, in the same
// design as the supply pages, and writes the version identifiers that the
// organiser form records (platform/findpitches-v3/legal-versions.mjs).
//   node operations/findpitches-v3/build-legal-pages.mjs            build (drafts allowed, clearly marked)
//   node operations/findpitches-v3/build-legal-pages.mjs --check    report what still blocks publication
//   node operations/findpitches-v3/build-legal-pages.mjs --release  build only if nothing blocks publication
//   … --pitchlist <dir>   also write PitchList's privacy.html and terms.html into <dir> (its public/ folder)
// Business details come from platform/findpitches-v3/business.mjs ({{legal_name}},
// {{address}}, {{email.hello}}, …), so a change of address is one edit and a rebuild.
// Two site states: "off" (today's site) and "on" (direct submissions live). Text
// between <!-- if:direct --> and <!-- end:direct --> appears only when on; between
// <!-- if:!direct --> and <!-- end:!direct --> only when off; <!-- if:ico --> only
// once an ICO registration number is set. Each state has its own version
// (front matter `version` and `version_live`), so a version always names one text.
// The Markdown is the source: edit it, run this, commit both.
//
// Anything not yet publishable stays visible on the page and is reported here:
//   [[TO COMPLETE: …]]   a fact only the owner can supply (highlighted on the page);
//   <!-- DISCREPANCY … --> wording that is accurate only once a proposed fix is made;
//   status containing "draft" in the front matter (a "draft for review" banner).
// Publication needs explicit approval: these pages ship only with an approved release.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BUSINESS, ADDRESS_LINE, IDENTITY_LINE } from '../../platform/findpitches-v3/business.mjs';

const ROOT = new URL('../../', import.meta.url);
export const DOCS = ['PRIVACY-NOTICE', 'TERMS', 'ORGANISER-PRIVACY-NOTICE', 'SUBMISSION-TERMS'];
// Documents that exist only once direct submissions are live.
const LIVE_ONLY = new Set(['organiser-privacy', 'submission-terms']);
const TOKENS = { legal_name: BUSINESS.legal_name, address: ADDRESS_LINE, 'email.hello': BUSINESS.email.hello, 'email.listings': BUSINESS.email.listings,
  'email.pitchlist': BUSINESS.email.pitchlist, governing_law: BUSINESS.governing_law, ico: BUSINESS.ico_registration ?? '' };
// Applies the site state and the business details; unknown tokens are left visible and reported.
export function resolve(body, { direct }) {
  const on = { direct, '!direct': !direct, ico: Boolean(BUSINESS.ico_registration) };
  let out = body;
  for (const flag of Object.keys(on)) out = out.replace(new RegExp(String.raw`<!-- if:${flag} -->\n?([\s\S]*?)<!-- end:${flag} -->\n?`, 'g'), (_, inner) => (on[flag] ? inner : ''));
  return out.replace(/\{\{([a-z_.]+)\}\}/g, (m, k) => (k in TOKENS ? TOKENS[k] : m));
}
const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SCRIPTS = ['config', 'locales', 'i18n', 'routes', 'v3-api', 'api', 'shell'].map(s => `<script src="/assets/js/${s}.js"></script>`).join('\n');
const CSS = `.ahero{background:var(--turf-deep);color:#fff}.ahero .wrap{padding-block:clamp(28px,4vw,48px)}.ahero .crumbs,.ahero .crumbs a{color:#BFD8C8}
.ahero h1{font-family:var(--display);font-weight:700;font-size:clamp(1.9rem,4vw,2.7rem);letter-spacing:-.03em;line-height:1.08;margin:.3em 0}.ahero .lead{color:#DCEBE1;margin:0}
.ldoc{max-width:48rem;padding-block:28px 48px}.ldoc h2{font-size:1.3rem;margin:30px 0 8px}.ldoc h3{font-size:1.08rem;margin:20px 0 6px}.ldoc p{margin:0 0 10px}
.ldoc ul{margin:0 0 12px;padding-left:1.2em;display:grid;gap:6px}.ldoc li>ul{margin:6px 0 0}.ldoc li>p{margin:6px 0 0}.ldoc blockquote{margin:0 0 12px;padding:10px 14px;border-left:4px solid var(--line);background:var(--chalk)}
.ldoc table{border-collapse:collapse;width:100%;margin:0 0 14px;font-size:.95rem}.ldoc th,.ldoc td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}.ldoc th{background:var(--chalk)}
.ldoc .tw{overflow-x:auto}.ldoc code{font-size:.9em;overflow-wrap:anywhere}.ldoc mark.todo{background:#FFE08A;color:#3B2F00;padding:0 3px;border-radius:3px}
.draftnote{background:#FFF4D6;border:1px solid #E7C66B;color:#3B2F00;border-radius:12px;padding:12px 14px;margin:0 0 18px}.lnav{display:flex;flex-wrap:wrap;gap:6px 16px;margin:26px 0 0;padding-top:14px;border-top:1px solid var(--line)}`;

export function parse(source) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(source.replace(/\r\n/g, '\n'));
  if (!m) throw new Error('front matter missing');
  const meta = Object.fromEntries(m[1].split('\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  return { meta, body: source.replace(/\r\n/g, '\n').slice(m[0].length) };
}
const inline = text => esc(text)
  .replace(/\[\[TO COMPLETE: ([^\]]+)\]\]/g, (_, t) => `<mark class="todo">[to complete: ${t}]</mark>`)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => `<a href="${href}"${/^https?:/.test(href.replace(/&amp;/g, '&')) ? ' rel="noopener"' : ''}>${t}</a>`);

// Markdown subset used by the documents: headings, paragraphs, nested "-" lists
// (two-space indent, including indented continuation paragraphs), tables, quotes.
export function markdown(body) {
  const lines = body.replace(/<!--[\s\S]*?-->\n?/g, '').split('\n'), out = [];
  let i = 0;
  const indentOf = l => l.match(/^ */)[0].length;
  function list(base) {
    const items = [];
    while (i < lines.length) {
      const l = lines[i];
      if (l.trim() === '') { const next = lines.slice(i + 1).find(x => x.trim() !== ''); if (next !== undefined && indentOf(next) > base && items.length) { i++; continue; } if (next !== undefined && indentOf(next) === base && /^\s*- /.test(next)) { i++; continue; } break; }
      const ind = indentOf(l);
      if (ind === base && /^\s*- /.test(l)) { items.push({ text: [l.trim().slice(2)], kids: [] }); i++; continue; }
      if (ind > base && /^\s*- /.test(l)) { items.at(-1).kids.push(list(ind)); continue; }
      if (ind > base) { items.at(-1).kids.push(`<p>${inline(l.trim())}</p>`); i++; continue; }
      break;
    }
    return `<ul>${items.map(it => `<li>${inline(it.text.join(' '))}${it.kids.join('')}</li>`).join('')}</ul>`;
  }
  while (i < lines.length) {
    const l = lines[i];
    if (l.trim() === '') { i++; continue; }
    const h = /^(#{1,3}) (.*)$/.exec(l);
    if (h) { const level = h[1].length, id = h[2].toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); out.push(level === 1 ? '' : `<h${level} id="${id}">${inline(h[2])}</h${level}>`); i++; continue; }
    if (/^- /.test(l)) { out.push(list(0)); continue; }
    if (/^\|/.test(l)) {
      const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      out.push(`<div class="tw"><table><thead><tr>${cells(rows[0]).map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(2).map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^> /.test(l)) { const q = []; while (i < lines.length && /^> /.test(lines[i])) q.push(lines[i++].slice(2)); out.push(`<blockquote><p>${inline(q.join(' '))}</p></blockquote>`); continue; }
    const p = []; while (i < lines.length && lines[i].trim() !== '' && !/^(#{1,3} |- |\||> )/.test(lines[i])) p.push(lines[i++].trim());
    out.push(`<p>${inline(p.join(' '))}</p>`);
  }
  return out.join('\n');
}

export function blockers(source) {
  const { meta, body } = parse(source);
  return { todo: [...body.matchAll(/\[\[TO COMPLETE: ([^\]]+)\]\]/g)].map(m => m[1]), discrepancies: [...body.matchAll(/<!-- (DISCREPANCY[^>]*?)-->/g)].map(m => m[1].trim()),
    tokens: [...new Set([...body.matchAll(/\{\{([a-z_.]+)\}\}/g)].map(m => m[1]).filter(k => !(k in TOKENS)))], draft: /draft/i.test(meta.status ?? ''), effective: meta.effective || null };
}

const effectiveText = meta => (meta.effective ? `effective ${meta.effective}` : 'effective date set on publication');
function page(d, body, version, docsHere, b, effective = effectiveText(d.meta)) {
  const { meta } = d, title = `${meta.title} | FindPitches`, description = `${meta.title} for FindPitches and PitchList: version ${version}.`;
  const note = b.draft || b.todo.length ? `<p class="draftnote"><strong>Draft for review – not yet in force.</strong> This text is being prepared and has not been published or agreed.${b.todo.length ? ' Highlighted items still need completing.' : ''}</p>` : '';
  const others = docsHere.filter(o => o !== d).map(o => `<a href="${o.meta.path}">${esc(o.meta.title)}</a>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index,follow">
<link rel="stylesheet" href="/assets/css/fonts.css">
<link rel="stylesheet" href="/assets/css/fp.css">
<style>
${CSS}
</style>
</head>
<body data-page="legal" data-legal-version="${esc(version)}">
<div id="fp-top"></div>
<main id="main">
<section class="ahero"><div class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <span>${esc(meta.title)}</span></nav>
  <h1>${esc(meta.title)}</h1>
  <p class="lead">FindPitches and PitchList · version ${esc(version)} · ${esc(effective)}</p>
</div></section>
<div class="wrap"><article class="ldoc">
${note}${markdown(body)}
<nav class="lnav" aria-label="Legal">${others}</nav>
</article></div>
</main>
<div id="fp-foot"></div>
${SCRIPTS}
</body>
</html>
`;
}

// The pages for both site states. Off: privacy and terms only. On: all four, with the
// direct-submissions text. A document whose text differs between states has a
// separate file and version for each.
export function render() {
  const docs = DOCS.map(name => { const source = fs.readFileSync(new URL(`docs/legal/${name}.md`, ROOT), 'utf8'); return { name, source, ...parse(source) }; });
  const files = {}, pages = { off: {}, on: {} }, versions = { off: {}, on: {} };
  for (const state of ['off', 'on']) {
    const direct = state === 'on', here = docs.filter(d => direct || !LIVE_ONLY.has(d.meta.id));
    for (const d of here) {
      const differs = resolve(d.body, { direct: true }) !== resolve(d.body, { direct: false });
      const version = direct && differs ? d.meta.version_live : d.meta.version;
      if (!version) throw new Error(`${d.name}: missing ${direct && differs ? 'version_live' : 'version'}`);
      const file = `legal-${d.meta.id}${direct && differs ? '-live' : ''}.html`;
      pages[state][d.meta.path] = file; versions[state][d.meta.id] = version;
      // A version_live text takes effect when direct submissions go live (front matter effective_live).
      const effective = effectiveText(direct && differs && d.meta.effective_live ? { effective: d.meta.effective_live } : d.meta);
      files[file] ??= page(d, resolve(d.body, { direct }), version, here, blockers(d.source), effective);
    }
  }
  const versionsModule = `// Generated by operations/findpitches-v3/build-legal-pages.mjs from docs/legal/. Do not edit.
// The versions shown in each site state ("off": today's site; "on": direct submissions
// live). Checkout records the terms and privacy versions; the organiser form records
// the submission terms and organiser privacy notice versions.
export const LEGAL_VERSIONS = Object.freeze(${JSON.stringify(versions)});
export const LEGAL_PAGES = Object.freeze(${JSON.stringify(pages)});
`;
  return { files, versionsModule, docs };
}

// PitchList's own copies of the shared privacy notice and terms (today's state), in
// PitchList's page frame: the pitchlist.uk pages must stand on their own.
export function renderPitchList(frame) {
  const docs = DOCS.slice(0, 2).map(name => { const source = fs.readFileSync(new URL(`docs/legal/${name}.md`, ROOT), 'utf8'); return { name, source, ...parse(source) }; });
  const out = {};
  for (const d of docs) {
    const b = blockers(d.source), note = b.draft || b.todo.length ? '<p class="draftnote"><strong>Draft for review – not yet in force.</strong></p>' : '';
    const body = markdown(resolve(d.body, { direct: false })).replace(/href="\/(privacy|terms)\/"/g, (m, k) => `href="/${k}"`).replace(/href="\/(organiser-privacy|submission-terms|pricing)\/"/g, (m, k) => `href="https://findpitches.com/${k}/"`);
    out[d.meta.id === 'privacy' ? 'privacy.html' : 'terms.html'] = frame({ title: d.meta.title, version: d.meta.version, effective: effectiveText(d.meta), content: note + body });
  }
  // The versions PitchList's checkout records with each subscription at Stripe.
  const v = Object.fromEntries(docs.map(d => [d.meta.id, d.meta.version]));
  out['../functions/_lib/legal-versions.mjs'] = `// Generated by the FindPitches legal build (build-legal-pages.mjs --pitchlist). Do not edit.
export const TERMS_VERSION = ${JSON.stringify(v.terms)};
export const PRIVACY_VERSION = ${JSON.stringify(v.privacy)};
export const IDENTITY = ${JSON.stringify(IDENTITY_LINE)};
export const LEGAL_NAME = ${JSON.stringify(BUSINESS.legal_name)};
export const ADDRESS = ${JSON.stringify(ADDRESS_LINE)};
export const EMAIL = ${JSON.stringify(BUSINESS.email.pitchlist)};
`;
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { files, versionsModule, docs } = render();
  let blocked = 0;
  for (const d of docs) {
    const b = blockers(d.source); blocked += b.todo.length + b.discrepancies.length + b.tokens.length + (b.draft ? 1 : 0) + (b.effective ? 0 : 1);
    console.log(`${d.meta.path}  v${d.meta.version}${d.meta.version_live ? ' / live v' + d.meta.version_live : ''}  ${b.draft ? 'DRAFT' : 'final'}  effective: ${b.effective ?? 'not set'}  to complete: ${b.todo.length}  discrepancies: ${b.discrepancies.length}  unknown tokens: ${b.tokens.length}`);
    for (const t of new Set(b.todo)) console.log('   - to complete: ' + t);
    for (const t of b.discrepancies) console.log('   - ' + t);
    for (const t of b.tokens) console.log('   - unknown token {{' + t + '}}');
  }
  if (process.argv.includes('--release') && blocked) { console.log(`Refusing to build for release: ${blocked} items block publication.`); process.exit(1); }
  if (!process.argv.includes('--check')) {
    for (const [file, html] of Object.entries(files)) fs.writeFileSync(new URL('web/findpitches-v3-web/public/' + file, ROOT), html);
    fs.writeFileSync(new URL('platform/findpitches-v3/legal-versions.mjs', ROOT), versionsModule);
    const i = process.argv.indexOf('--pitchlist');
    if (i > 0) {
      const dir = process.argv[i + 1], { pitchListFrame } = await import(pathToFileURL(dir + '/../operations/pitchlist-legal-frame.mjs').href);
      for (const [file, html] of Object.entries(renderPitchList(pitchListFrame))) fs.writeFileSync(dir + '/' + file, html);
      console.log('PitchList pages written to ' + dir);
    }
  }
  console.log(blocked ? `Not publishable yet (${blocked} items).` : 'No blockers found in the documents.');
}
