// PitchList's page frame for the shared legal documents. The text itself comes
// from docs/legal/ on the FindPitches branch, built by
//   node operations/findpitches-v3/build-legal-pages.mjs --pitchlist <this repo>/public
// Edit the Markdown there, not the generated privacy.html and terms.html here.
const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function pitchListFrame({ title, version, effective, content }) {
  return `<!doctype html>
<html lang="en-GB">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(title)} | PitchList UK</title>
  <meta name="description" content="${esc(title)} for PitchList and FindPitches: version ${esc(version)}." />
  <meta name="robots" content="noindex,follow" />
  <link rel="stylesheet" href="/styles.css" />
  <style>.legal h2{margin-top:1.4em}.legal ul{padding-left:1.2em}.legal li{margin:.3em 0}.legal table{border-collapse:collapse;width:100%}.legal th,.legal td{border:1px solid #ddd;padding:6px;text-align:left;vertical-align:top}.legal blockquote{margin:0 0 1em;padding:.6em 1em;border-left:4px solid #ddd}.legal code{overflow-wrap:anywhere}.draftnote{background:#FFF4D6;border:1px solid #E7C66B;border-radius:10px;padding:10px 12px}</style>
</head>
<body class="checkout-body">
  <header class="checkout-hero">
    <nav>
      <strong><a href="/">PitchList UK</a></strong>
      <a href="mailto:hello@pitchlist.uk">hello@pitchlist.uk</a>
    </nav>
    <section class="checkout-grid">
      <div>
        <p class="eyebrow">PitchList and FindPitches</p>
        <h1>${esc(title)}</h1>
        <p class="lede">Version ${esc(version)} · ${esc(effective)}</p>
      </div>
    </section>
  </header>
  <main class="checkout-main">
    <section class="panel legal">
${content}
    </section>
  </main>
  <footer>
    <strong>PitchList UK</strong>
    <span><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="mailto:hello@pitchlist.uk">hello@pitchlist.uk</a></span>
  </footer>
  <script src="/analytics.js?v=20261125-1" defer></script>
</body>
</html>
`;
}
