// Page script for the free pitch advertising form (advertise-submit.html).
// The server validates everything again; this only helps people fill it in.
(async function () {
  await FP.ready;
  const $ = s => document.querySelector(s), form = $('#sform'), status = $('#sformStatus'), esc = FP.ui.esc, track = FP.track;
  let config, widget = null, started = false;
  try { config = await FP.api.direct.form(); }
  catch (x) { status.innerHTML = '<p class="notice info">Advertising a pitch opens soon. In the meantime, email <b>listings@findpitches.com</b> with the details of your pitch.</p>'; return; }
  const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(l)}</option>`;
  $('#category').innerHTML = '<option value="">Choose…</option>' + config.categories.map(c => opt(c.value, c.label)).join('');
  $('#arrangement').innerHTML = '<option value="">Choose…</option>' + config.arrangements.map(a => opt(a.value, a.label)).join('');
  const preferred = (FP.state && FP.state.market) || 'GB';
  $('#country').innerHTML = config.markets.map(m => opt(m.code, m.name, m.code === preferred)).join('');
  const setMarket = () => {
    const m = config.markets.find(x => x.code === $('#country').value) || config.markets[0];
    $('#regions').innerHTML = m.regions.map(r => opt(r.name, r.name)).join('');
    $('#regionLabel').innerHTML = (m.code === 'US' ? 'State' : 'Region or county') + ' <span class="opt">(optional)</span>';
    $('#postcodeLabel').innerHTML = esc(m.postal || 'Postcode') + ' <span class="opt">(optional)</span>';
  };
  setMarket(); $('#country').onchange = setMarket;
  $('#arrangement').onchange = () => { $('#dates').hidden = !['temporary', 'one_off'].includes($('#arrangement').value); };
  form.querySelectorAll('input[name=enquiry_mode]').forEach(r => r.onchange = () => { $('#enquiry').hidden = form.enquiry_mode.value !== 'separate'; });
  form.hidden = false;
  form.addEventListener('input', () => { if (!started) { started = true; track('submission_form_started', { market: $('#country').value }); } }, { passive: true });

  // Contact details typed into public text would be visible to everyone.
  const PUBLIC = ['title', 'description', 'trader_types', 'trading', 'busiest_times', 'rent_text', 'facilities_other', 'requirements', 'organisation', 'address'];
  const exposed = v => /[A-Z0-9._%+-]+@[A-Z0-9-]+(\.[A-Z0-9-]+)+/i.test(v) || [...v.matchAll(/(?:\+|\b)[\d(][\d\s().-]{7,}\d/g)].some(m => (m[0].match(/\d/g) || []).length >= 10) || /\bhttps?:\/\/|\bwww\./i.test(v) || /(?:^|\s)@[a-z0-9_.]{3,}/i.test(v);
  const warn = el => { let w = el.parentElement.querySelector('.exposure'); const bad = exposed(el.value);
    if (bad && !w) { w = document.createElement('p'); w.className = 'exposure'; w.textContent = 'This looks like a phone number, email or web address. This field is public: put contact details in “How traders contact you” instead.'; el.after(w); }
    if (!bad && w) w.remove(); };
  PUBLIC.forEach(id => { const el = $('#' + id); if (el) el.addEventListener('input', () => warn(el)); });

  const renderTurnstile = () => { if (config.turnstile_site_key && window.turnstile && widget === null) widget = window.turnstile.render('#turnstile', { sitekey: config.turnstile_site_key }); };
  renderTurnstile(); const t = setInterval(() => { if (widget !== null || !config.turnstile_site_key) return clearInterval(t); renderTurnstile(); }, 400);

  const showErrors = fields => {
    form.querySelectorAll('.err').forEach(e => e.remove());
    const keys = Object.keys(fields || {});
    keys.forEach(k => { const el = $('#' + k) || $('#sells'); if (el) { const p = document.createElement('p'); p.className = 'err'; p.textContent = fields[k]; el.after(p); } });
    $('#sformErrors').innerHTML = keys.length ? `<div class="notice warn"><b>${keys.length === 1 ? 'There is a problem' : 'There are ' + keys.length + ' problems'} with the form</b><ul>${keys.map(k => `<li><a href="#${esc(k)}">${esc(fields[k])}</a></li>`).join('')}</ul></div>` : '';
    if (keys.length) $('#sformErrors').scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  form.onsubmit = async e => {
    e.preventDefault(); showErrors({});
    const body = {};
    for (const el of form.elements) {
      if (!el.name || el.type === 'submit') continue;
      if (el.type === 'checkbox' && el.name === 'sells') { if (el.checked) (body.sells = body.sells || []).push(el.value); continue; }
      if (el.type === 'checkbox') { body[el.name] = el.checked; continue; }
      if (el.type === 'radio') { if (el.checked) body[el.name] = el.value; continue; }
      body[el.name] = el.value;
    }
    body.show_address = $('#show_address').checked ? 'yes' : 'no';
    body.form_token = config.form_token;
    body.turnstile_token = widget !== null && window.turnstile ? window.turnstile.getResponse(widget) : '';
    $('#sformSubmit').disabled = true;
    try {
      const r = await FP.api.direct.submit(body);
      form.hidden = true;
      status.innerHTML = `<div class="card"><h2 class="display">Check your email</h2><p>We have sent a link to <b>${esc(body.contact_email)}</b>. Click it to confirm your email address and send your listing for checking. The link expires in 24 hours.</p><p>Your reference is <b>${esc(r.reference)}</b>.</p>${(r.warnings || []).length ? '<p class="exposure">Some public text looks like it contains contact details. We will check it with you before publishing.</p>' : ''}</div>`;
      status.scrollIntoView({ behavior: 'smooth' });
    } catch (x) {
      if (x.fields) showErrors(x.fields);
      else if (x.code === 'form_expired' || x.code === 'form_invalid') { showErrors({}); status.innerHTML = '<p class="notice warn">This form has expired. Please reload the page and try again.</p>'; }
      else if (x.code === 'too_fast') status.innerHTML = '<p class="notice warn">Please take a moment to check your details, then send again.</p>';
      else if (x.code === 'verification_failed') { status.innerHTML = '<p class="notice warn">We could not confirm you are not a robot. Please complete the check and send again.</p>'; if (window.turnstile && widget !== null) window.turnstile.reset(widget); }
      else status.innerHTML = `<p class="notice warn">${esc(x.message || 'Something went wrong. Please try again.')}</p>`;
    } finally { $('#sformSubmit').disabled = false; }
  };
})();
