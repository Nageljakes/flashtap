(() => {
  const $ = s => document.querySelector(s);
  const form = $('#settings-form');
  $('#settings-error').insertAdjacentHTML('beforebegin', '<label class="field">Lucky number prize (Bingo bonus)<input name="luckyNumberPrize" maxlength="120" placeholder="e.g. Tequila shot"><small class="muted">Leave blank to switch off. Every eligible slip can claim once when the chosen number is drawn. Set this before the first draw; later changes apply to the next game.</small></label>');
  let cfg = {}, venues = [];
  $('#settings-error').insertAdjacentHTML('beforebegin', '<label class="field">FlashTap time per question (seconds)<input name="questionSeconds" type="number" min="5" max="300" step="1" placeholder="Default (20 seconds)"><small class="muted">Choose 5–300 seconds to allow time for reading aloud. Leave blank for the question set default. Changes apply from the next question.</small></label>');
  $('#settings-error').insertAdjacentHTML('beforebegin', '<div class="fields"><label class="field">🥃 Free shooters per round<input name="shootersPerRound" type="number" min="0" max="20" step="1" value="1"><small class="muted">Automatically surprises random players after the opening round(s). Set to 0 for manual-only drops using the Drop Shooter button.</small></label><label class="field">Free shooter prize text<input name="shooterLabel" maxlength="80" placeholder="Free Shooter at the Bar!"><small class="muted">Shown on the big screen and the winner’s bar voucher.</small></label></div>');
  function apply() {
    document.documentElement.style.setProperty('--accent', cfg.themeColor || '#ffd60a');
    $('#venue-label').textContent = [cfg.venueName, cfg.branch].filter(Boolean).join(' · ') || 'LET’S MAKE A NIGHT OF IT';
    $('#welcome').textContent = cfg.tagline || 'Choose tonight’s game. Your guests join on their phones, and you run the show.';
    $('#ticker').hidden = !cfg.ticker;
    $('#ticker span').textContent = cfg.ticker || '';
  }
  function fill(data) {
    form.elements.questionSeconds.value = data.questionSeconds ?? '';
    form.elements.shootersPerRound.value = data.shootersPerRound ?? 1;
    form.elements.shooterLabel.value = data.shooterLabel ?? 'Free Shooter at the Bar!';
    for (const name of ['venueName','branch','hostName','shortName','tagline','themeColor','ticker','roundSize','luckyNumberPrize']) form.elements[name].value = data[name] ?? (name === 'themeColor' ? '#ffd60a' : name === 'roundSize' ? 10 : '');
    for (const name of ['fourCorners','stage1','stage2','stage3']) form.elements[name].value = data.prizes?.[name] || '';
  }
  $('#setup').onclick = async () => {
    try { cfg = await (await fetch('/api/config')).json(); fill(cfg); $('#settings-error').textContent = ''; $('#settings').showModal(); }
    catch { $('#network').textContent = 'Could not load setup. Please try again.'; }
  };
  $('#close-settings').onclick = $('#cancel-settings').onclick = () => $('#settings').close();
  $('#venue-preset').onchange = e => {
    const venue = venues.find(v => v.id === e.target.value);
    if (venue) fill({ ...cfg, ...venue, hostName: venue.djName || cfg.hostName });
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.prizes = { fourCorners: data.fourCorners, stage1: data.stage1, stage2: data.stage2, stage3: data.stage3 };
    try {
      const response = await fetch('/api/config', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data) });
      if (!response.ok) throw new Error('Could not save setup.');
      cfg = await response.json(); apply(); $('#settings').close();
    } catch (error) { $('#settings-error').textContent = error.message; }
  };
  async function network() {
    try {
      const info = await (await fetch('/api/qr', {cache:'no-store'})).json();
      $('#network').textContent = info.offline ? 'Connect to Wi-Fi to invite players' : `Ready for players · ${info.url.replace('http://','')}`;
      if (info.qr && $('#platform-qr')) {
        if ($('#platform-qr').src !== info.qr) $('#platform-qr').src = info.qr;
        $('#platform-qr-url').textContent = info.url.replace('http://','');
        $('#platform-qr-box').hidden = false;
      }
    } catch { $('#network').textContent = 'Reconnecting to the game server…'; }
  }
  fetch('/api/health', {cache:'no-store'}).then(r=>r.json()).then(h => {
    if (h?.sets && $('#flashtap-sets-tag')) $('#flashtap-sets-tag').textContent = `${h.sets} question sets`;
  }).catch(()=>{});
  Promise.all([fetch('/api/config').then(r=>r.json()),fetch('/api/venues').then(r=>r.json())]).then(([config,list]) => {
    cfg=config; venues=list; apply();
    venues.forEach(v=> {const option=document.createElement('option'); option.value=v.id; option.textContent=[v.venueName,v.branch].filter(Boolean).join(' · '); $('#venue-preset').append(option);});
  }).catch(()=> {$('#network').textContent='Could not load venue setup';});
  network(); setInterval(network,3000);
})();
