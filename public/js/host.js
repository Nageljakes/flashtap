/* ⚡ FlashTap — big-screen host */
(() => {
  'use strict';

  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&' + 'amp;', '<': '&' + 'lt;', '>': '&' + 'gt;', '"': '&' + 'quot;', "'": '&' + '#39;' })[c]);
  const SHAPES = ['▲', '◆', '●', '■'];
  const EMOJI_MAP = {
    like: '👍', love: '❤️', laugh: '😂', fire: '🔥', beer: '🍺',
    party: '🎉', mind: '🤯', clown: '🤡', poop: '💩', finger: '🖕',
  };
  const floatsEl = $('#floats');

  const socket = io();
  const app = $('#app');
  const wantSetup = new URL(location.href).searchParams.get('setup') === '1';

  let qrInfo = null;          // { url, qr } from /api/qr
  let venues = [];            // from /api/venues
  let players = [];           // lobby list from host:players
  let live = { answered: 0, total: 0 };
  let pd = null;              // latest game:phase payload
  let phase = 'connecting';
  let cfg = { hostName: '', venueName: '', branch: '', tagline: '', ticker: '', themeColor: '#ffd60a', prizes: { stage1: '', stage2: '', stage3: '' }, roundSize: 10, ttsEnabled: true, ttsRate: 1.0, ttsVoice: 'en-ZA-LukeNeural', shootersPerRound: 1, shooterLabel: 'Free Shooter at the Bar!' };
  let neuralVoices = [
    { id: 'en-ZA-LukeNeural', label: '🇿🇦 Luke · South African Male (Natural)' },
    { id: 'en-ZA-LeahNeural', label: '🇿🇦 Leah · South African Female (Natural)' },
    { id: 'en-GB-RyanNeural', label: '🇬🇧 Ryan · British Pub Quizmaster (Natural)' },
    { id: 'en-GB-SoniaNeural', label: '🇬🇧 Sonia · British Presenter (Natural)' },
    { id: 'en-US-AndrewMultilingualNeural', label: '🇺🇸 Andrew · Warm Studio Host (Natural)' },
    { id: 'en-US-AvaMultilingualNeural', label: '🇺🇸 Ava · Expressive Studio Host (Natural)' },
    { id: 'en-AU-WilliamNeural', label: '🇦🇺 William · Aussie Pub Host (Natural)' },
  ];
  let muted = false;
  try { muted = localStorage.getItem('ff_mute') === '1'; } catch {}
  const timer = { startAt: 0, duration: 0, raf: 0, lastTick: null };
  let activeUtterance = null;
  let activeAudio = null;
  let activeAudioToken = null;
  let speechDelayTimer = 0;
  let shooterHideTimer = 0;
  let lastSpokenToken = null;
  let lastQuestionKey = null;

  let refreshingJoinInfo = false;
  async function refreshJoinInfo() {
    if (refreshingJoinInfo) return;
    refreshingJoinInfo = true;
    try {
      const response = await fetch('/api/qr', { cache: 'no-store' });
      if (!response.ok) return;
      const info = await response.json();
      if (info.url !== qrInfo?.url || info.offline !== qrInfo?.offline || info.qr !== qrInfo?.qr) {
        qrInfo = info;
        if (phase === 'lobby') render();
        updatePersistentQr();
      }
    } catch {} finally { refreshingJoinInfo = false; }
  }
  refreshJoinInfo();
  setInterval(refreshJoinInfo, 3000);
  window.addEventListener('online', refreshJoinInfo);
  const cfgReady = fetch('/api/config').then((r) => r.json()).then((d) => { cfg = d; applyTheme(); if (phase === 'lobby') render(); }).catch(() => {});
  const venuesReady = fetch('/api/venues').then((r) => r.json()).then((d) => {
    venues = Array.isArray(d) ? d : [];
    fillVenueSelect();
  }).catch(() => {});
  Promise.all([cfgReady, venuesReady]).then(() => { if (wantSetup) openSetup(); });

  socket.on('connect', () => { socket.emit('host:register'); refreshJoinInfo(); });
  socket.on('game:config', (d) => { cfg = d; applyTheme(); updateHostToolbar(); if (phase === 'lobby') render(); });
  socket.on('game:phase', (p) => { pd = p; phase = p.phase; render(); onPhaseEnter(p); updateHostToolbar(); });
  socket.on('host:players', (d) => {
    players = d.players ?? [];
    updatePersistentQr();
    updateHostToolbar();
    if (phase === 'lobby') renderPlayers();
    else if (phase === 'vote_result') render();
  });
  fetch('/api/tts/voices').then((r) => r.json()).then((v) => {
    if (Array.isArray(v) && v.length) { neuralVoices = v; fillVoiceSelect(); }
  }).catch(() => {});
  socket.on('host:live', (d) => { live = d; updateLive(); });
  socket.on('host:reaction', spawnFloat);
  socket.on('game:shooter_drop', showShooterPopup);

  // ------------------------------------------------------------ theme + branding
  function applyTheme() {
    document.documentElement.style.setProperty('--venue', cfg.themeColor || '#ffd60a');
  }
  function hostedBy() {
    const bits = [];
    if (cfg.hostName) bits.push(`DJ ${cfg.hostName}`);
    if (cfg.venueName) bits.push(cfg.venueName + (cfg.branch ? ` · ${cfg.branch}` : ''));
    return bits.join(' — ');
  }
  function promoteLine() {
    return cfg.tagline || '';
  }

  // ------------------------------------------------------------ setup modal
  function ensureSetupModal() {
    if ($('#setup-modal')) return;
    const el = document.createElement('div');
    el.id = 'setup-modal';
    el.className = 'modal hidden';
    el.innerHTML = `
      <div class="modal-card pop">
        <div class="modal-head"><h2>⚙ FlashTap setup</h2><button id="cfg-close" class="x" aria-label="Close">✕</button></div>
        <div class="modal-body">
          <label>Time per question (seconds)<input id="cfg-question-seconds" type="number" min="5" max="300" step="1" placeholder="Default (20 seconds)" aria-describedby="cfg-timing-help"></label>
          <p id="cfg-timing-help" class="dim">Choose 5–300 seconds for answering AFTER the question finishes reading. Leave blank for default (20s).</p>
          <div class="qbank-box">
            <label style="flex-direction:row;align-items:center;gap:10px;color:#fff;cursor:pointer;margin:0"><input id="cfg-tts-enabled" type="checkbox" style="width:20px;height:20px"> 🗣️ Read questions aloud with Natural Neural Voice</label>
            <button type="button" id="cfg-tts-preview" class="btn-ghost btn-small">🔊 Preview voice</button>
          </div>
          <div class="prize-row" style="grid-template-columns:2fr 1fr">
            <label>Natural Neural Voice<select id="cfg-tts-voice"></select></label>
            <label>Speech speed<input id="cfg-tts-rate" type="number" min="0.75" max="1.4" step="0.05" value="1"></label>
          </div>
          <div class="prize-row" style="grid-template-columns:1fr 2fr">
            <label>🥃 Surprise shooters / round<input id="cfg-shooters-per-round" type="number" min="0" max="20" step="1" value="1"></label>
            <label>Surprise shooter prize text<input id="cfg-shooter-label" maxlength="80" placeholder="Free Shooter at the Bar!"></label>
          </div>
          <label>DJ / host / company name<input id="cfg-host" maxlength="40" placeholder="e.g. TJ Entertainment"></label>
          <label>Venue<select id="cfg-venue"></select></label>
          <div id="cfg-custom" class="hidden">
            <label>Venue name<input id="cfg-venue-name" maxlength="60" placeholder="Your venue's name"></label>
            <label>Branch / location<input id="cfg-branch" maxlength="40" placeholder="Suburb / branch"></label>
          </div>
          <label>Tagline<input id="cfg-tagline" maxlength="90" placeholder="Live Pub Entertainment"></label>
          <label>Scrolling ticker<input id="cfg-ticker" maxlength="240" placeholder="FLASHTAP NIGHT • 2-FOR-1 DRAFTS UNTIL 8PM • R500 BAR TAB PRIZE"></label>
          <div class="prize-row">
            <label>🥇 1st prize<input id="cfg-p1" maxlength="120" placeholder="R500 bar tab + trophy"></label>
            <label>🥈 2nd prize<input id="cfg-p2" maxlength="120" placeholder="Pitcher of beer + snacks"></label>
            <label>🥉 3rd prize<input id="cfg-p3" maxlength="120" placeholder="Round of shooters"></label>
          </div>
          <label>Questions per round (3–60)<input id="cfg-roundsize" type="number" min="3" max="60"></label>
          <p class="dim">Each game has 5 rounds. Scores add up across all five rounds.</p>
          <div class="qbank-box">
            <span id="cfg-qstats" class="dim">Checking tonight's question bank…</span>
            <button type="button" id="cfg-reset-history" class="btn-ghost btn-small">Reset played history</button>
          </div>
          <p id="cfg-saved" class="saved hidden">Saved ✓ — the phones update live</p>
        </div>
        <div class="modal-actions">
          <button id="cfg-cancel" class="btn-ghost">Cancel</button>
          <button id="cfg-save" class="btn-primary">Save setup</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    fillVenueSelect();
    fillVoiceSelect();
    $('#cfg-close').addEventListener('click', closeSetup);
    $('#cfg-cancel').addEventListener('click', closeSetup);
    $('#setup-modal').addEventListener('click', (e) => { if (e.target.id === 'setup-modal') closeSetup(); });
    $('#cfg-venue').addEventListener('change', onVenueChange);
    $('#cfg-save').addEventListener('click', saveSetup);
    $('#cfg-tts-preview').addEventListener('click', () => {
      const v = $('#cfg-tts-voice').value || 'en-ZA-LukeNeural';
      const r = Number($('#cfg-tts-rate').value) || 1.0;
      playNeuralAnnouncement('Welcome to FlashTap! Get your fingers ready, and watch out for tonight\'s surprise free shooters!', v, r);
    });
    $('#cfg-reset-history').addEventListener('click', () => {
      fetch('/api/reset-history', { method: 'POST' })
        .then((r) => r.json())
        .then(renderQuestionStats)
        .catch(() => {});
    });
  }
  function renderQuestionStats(s) {
    const el = $('#cfg-qstats');
    if (!el || !s) return;
    el.textContent = `Fresh questions tonight: ${s.freshRemaining} of ${s.totalQuestions} (${s.totalSets} sets)`;
  }
  function refreshQuestionStats() {
    fetch('/api/question-stats', { cache: 'no-store' })
      .then((r) => r.json())
      .then(renderQuestionStats)
      .catch(() => {});
  }
  function fillVenueSelect() {
    const sel = $('#cfg-venue');
    if (!sel) return;
    sel.innerHTML =
      `<option value="">— Custom venue (type it in) —</option>` +
      venues.map((v, i) => `<option value="${i}" data-idx="${i}">${esc(v.venueName)} — ${esc(v.branch)}</option>`).join('');
  }
  function onVenueChange() {
    const sel = $('#cfg-venue');
    const idx = sel.value;
    const isCustom = idx === '';
    $('#cfg-custom').classList.toggle('hidden', !isCustom);
    if (!isCustom) {
      const v = venues[Number(idx)] ?? {};
      $('#cfg-venue-name').value = v.venueName ?? '';
      $('#cfg-branch').value = v.branch ?? '';
      $('#cfg-branch').parentElement.classList.add('hidden');
      $('#cfg-tagline').value = v.tagline ?? '';
      $('#cfg-ticker').value = v.ticker ?? '';
      $('#cfg-p1').value = v.prizes?.stage1 ?? '';
      $('#cfg-p2').value = v.prizes?.stage2 ?? '';
      $('#cfg-p3').value = v.prizes?.stage3 ?? '';
      if (v.themeColor) document.documentElement.style.setProperty('--venue', v.themeColor);
    } else {
      $('#cfg-branch').parentElement.classList.remove('hidden');
    }
  }
  function openSetup() {
    ensureSetupModal();
    $('#cfg-host').value = cfg.hostName ?? '';
    $('#cfg-tagline').value = cfg.tagline ?? '';
    $('#cfg-ticker').value = cfg.ticker ?? '';
    $('#cfg-venue-name').value = cfg.venueName ?? '';
    $('#cfg-branch').value = cfg.branch ?? '';
    $('#cfg-p1').value = cfg.prizes?.stage1 ?? '';
    $('#cfg-p2').value = cfg.prizes?.stage2 ?? '';
    $('#cfg-p3').value = cfg.prizes?.stage3 ?? '';
    $('#cfg-roundsize').value = cfg.roundSize ?? 10;
    $('#cfg-question-seconds').value = cfg.questionSeconds ?? '';
    $('#cfg-tts-enabled').checked = cfg.ttsEnabled !== false;
    $('#cfg-tts-rate').value = cfg.ttsRate ?? 1.0;
    fillVoiceSelect();
    $('#cfg-tts-voice').value = cfg.ttsVoice || 'en-ZA-LukeNeural';
    $('#cfg-shooters-per-round').value = cfg.shootersPerRound ?? 1;
    $('#cfg-shooter-label').value = cfg.shooterLabel || 'Free Shooter at the Bar!';
    const match = venues.findIndex((v) => v.venueName === cfg.venueName);
    if (match >= 0) {
      $('#cfg-venue').value = String(match);
      $('#cfg-custom').classList.add('hidden');
      $('#cfg-branch').parentElement.classList.add('hidden');
    } else {
      $('#cfg-venue').value = '';
      $('#cfg-custom').classList.remove('hidden');
      $('#cfg-branch').parentElement.classList.remove('hidden');
    }
    $('#cfg-saved').classList.add('hidden');
    refreshQuestionStats();
    $('#setup-modal').classList.remove('hidden');
  }
  function closeSetup() {
    $('#setup-modal')?.classList.add('hidden');
  }
  function saveSetup() {
    if (!$('#cfg-question-seconds').reportValidity()) return;
    const selected = $('#cfg-venue').value;
    const body = {
      hostName: $('#cfg-host').value,
      venueName: $('#cfg-venue-name').value,
      branch: $('#cfg-branch').value,
      tagline: $('#cfg-tagline').value,
      ticker: $('#cfg-ticker').value,
      prizes: {
        stage1: $('#cfg-p1').value,
        stage2: $('#cfg-p2').value,
        stage3: $('#cfg-p3').value,
      },
      roundSize: Number.parseInt($('#cfg-roundsize').value, 10) || 10,
      questionSeconds: $('#cfg-question-seconds').value === '' ? null : Number($('#cfg-question-seconds').value),
      ttsEnabled: $('#cfg-tts-enabled').checked,
      ttsRate: Number($('#cfg-tts-rate').value) || 1.0,
      ttsVoice: $('#cfg-tts-voice').value || 'en-ZA-LukeNeural',
      shootersPerRound: Math.max(0, Math.min(20, Number.parseInt($('#cfg-shooters-per-round').value, 10) || 0)),
      shooterLabel: $('#cfg-shooter-label').value || 'Free Shooter at the Bar!',
    };
    if (selected !== '' && venues[Number(selected)]) {
      const v = venues[Number(selected)];
      body.shortName = v.shortName ?? '';
      if (v.themeColor) body.themeColor = v.themeColor;
    }
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then((r) => { if (!r.ok) throw new Error('Could not save setup'); return r.json(); })
      .then((saved) => {
        cfg = saved;
        $('#cfg-saved').classList.remove('hidden');
        setTimeout(closeSetup, 650);
      })
      .catch(() => alert('Could not save — check the console'));
  }

  // ------------------------------------------------------------ Natural Neural TTS + Offline Fallback
  function fillVoiceSelect() {
    const sel = $('#cfg-tts-voice');
    if (!sel) return;
    const cur = cfg.ttsVoice || 'en-ZA-LukeNeural';
    sel.innerHTML = neuralVoices
      .map((v) => `<option value="${esc(v.id)}">${esc(v.label)}</option>`)
      .join('');
    sel.value = neuralVoices.some((v) => v.id === cur) ? cur : 'en-ZA-LukeNeural';
  }
  function cleanSpeechText(raw) {
    return String(raw ?? '')
      .replace(/_{2,}/g, ' blank ')
      .replace(/&/g, ' and ')
      .replace(/\bkm\/h\b/gi, 'kilometres per hour')
      .replace(/\bmph\b/gi, 'miles per hour')
      .replace(/°C\b/g, ' degrees Celsius')
      .replace(/9¾/g, '9 and three quarters')
      .replace(/33⅓/g, '33 and a third')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function stopSpeech() {
    if (speechDelayTimer) {
      clearTimeout(speechDelayTimer);
      speechDelayTimer = 0;
    }
    if (activeAudio) {
      try {
        activeAudio.pause();
        activeAudio.src = '';
      } catch {}
      activeAudio = null;
      activeAudioToken = null;
    }
    activeUtterance = null;
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }
  function fallbackBrowserSpeak(text, rate, onDone) {
    if (!('speechSynthesis' in window)) {
      speechDelayTimer = setTimeout(onDone, 1800);
      return;
    }
    try {
      const u = new SpeechSynthesisUtterance(cleanSpeechText(text));
      activeUtterance = u;
      u.rate = rate;
      let done = false;
      const fin = () => { if (!done) { done = true; activeUtterance = null; onDone(); } };
      u.onend = fin;
      u.onerror = fin;
      window.speechSynthesis.speak(u);
    } catch {
      onDone();
    }
  }
  function playNeuralAnnouncement(text, voiceOverride, rateOverride, onDone) {
    if (muted) { if (onDone) onDone(); return; }
    const voice = voiceOverride || cfg.ttsVoice || 'en-ZA-LukeNeural';
    const rate = Math.max(0.75, Math.min(1.4, Number(rateOverride ?? cfg.ttsRate) || 1.0));
    const url = `/api/tts?text=${encodeURIComponent(cleanSpeechText(text))}&voice=${encodeURIComponent(voice)}&rate=${encodeURIComponent(rate)}`;
    try {
      if (activeAudio) { try { activeAudio.pause(); } catch {} }
      const audio = new Audio(url);
      activeAudio = audio;
      let finished = false;
      const complete = () => {
        if (finished) return;
        finished = true;
        if (activeAudio === audio) activeAudio = null;
        if (onDone) onDone();
      };
      audio.onended = complete;
      audio.onerror = () => {
        if (finished) return;
        finished = true;
        if (activeAudio === audio) activeAudio = null;
        fallbackBrowserSpeak(text, rate, () => { if (onDone) onDone(); });
      };
      audio.play().catch(() => {
        if (!finished) {
          finished = true;
          fallbackBrowserSpeak(text, rate, () => { if (onDone) onDone(); });
        }
      });
    } catch {
      if (onDone) onDone();
    }
  }
  function speakQuestion(text, readingToken) {
    stopSpeech();
    const finish = () => {
      if (phase === 'reading' && !pd?.paused && pd?.readingToken === readingToken) {
        socket.emit('host:tts_done', { readingToken });
      }
    };
    if (cfg.ttsEnabled === false || muted) {
      speechDelayTimer = setTimeout(finish, muted ? 2000 : 350);
      return;
    }
    activeAudioToken = readingToken;
    playNeuralAnnouncement(text, cfg.ttsVoice, cfg.ttsRate, () => {
      speechDelayTimer = setTimeout(finish, 150);
    });
  }

  // ------------------------------------------------------------ surprise shooter pop-up
  function hideShooterPopup() {
    if (shooterHideTimer) { clearTimeout(shooterHideTimer); shooterHideTimer = 0; }
    $('#shooter-popup')?.classList.add('hidden');
  }
  function showShooterPopup(drop) {
    if (!drop) return;
    let el = $('#shooter-popup');
    if (!el) {
      el = document.createElement('div');
      el.id = 'shooter-popup';
      el.className = 'shooter-overlay hidden';
      document.body.appendChild(el);
    }
    el.innerHTML = `
      <div class="shooter-card pop">
        <div class="shooter-siren">🚨 SURPRISE SPOT PRIZE! 🚨</div>
        <div class="shooter-icon">🥃</div>
        <h2 class="shooter-heading">FREE SHOOTER WINNER!</h2>
        <div class="shooter-winner"><span>${esc(drop.winnerAvatar || '🎉')}</span> ${esc(drop.winnerName || 'Lucky Player')}</div>
        <div class="shooter-prize">${esc(drop.prizeLabel || 'Free Shooter at the Bar!')}</div>
        <div class="shooter-ticket">BAR TICKET · <b>#${esc(drop.claimCode || '')}</b></div>
        <button type="button" class="btn-primary shooter-close-btn">Awesome! Continue →</button>
      </div>`;
    el.querySelector('.shooter-close-btn')?.addEventListener('click', hideShooterPopup);
    el.onclick = (e) => { if (e.target === el) hideShooterPopup(); };
    el.classList.remove('hidden');
    sfxShooter();
    confetti(5500);
    if (cfg.ttsEnabled !== false && !muted && drop.spokenAnnouncement) {
      setTimeout(() => playNeuralAnnouncement(drop.spokenAnnouncement, cfg.ttsVoice, cfg.ttsRate), 350);
    }
    if (shooterHideTimer) clearTimeout(shooterHideTimer);
    shooterHideTimer = setTimeout(hideShooterPopup, 7800);
  }

  // ------------------------------------------------------------ phase entry fx
  function onPhaseEnter(p) {
    if (p.phase === 'reading') {
      stopTimer();
      if (p.paused) {
        if (activeAudio && activeAudioToken === p.readingToken) {
          try { activeAudio.pause(); } catch {}
        } else {
          stopSpeech();
          lastSpokenToken = null;
        }
      } else if (activeAudio && activeAudioToken === p.readingToken && activeAudio.paused) {
        activeAudio.play().catch(() => {
          lastSpokenToken = p.readingToken;
          speakQuestion(p.question, p.readingToken);
        });
      } else if (lastSpokenToken !== p.readingToken) {
        lastSpokenToken = p.readingToken;
        speakQuestion(p.question, p.readingToken);
      }
      return;
    }
    if (p.phase !== 'leaderboard') stopSpeech();
    lastSpokenToken = null;
    if (p.phase === 'question') {
      const qKey = `${p.roundNumber}:${p.index}`;
      if (lastQuestionKey !== qKey) {
        lastQuestionKey = qKey;
        sfxStart();
      }
      if (p.paused) {
        stopTimer();
        renderFrozenTimer(p);
      } else {
        startTimer(p);
      }
    } else {
      stopTimer();
      if (p.phase === 'lobby') lastQuestionKey = null;
      if (p.phase === 'reveal' && !p.paused) sfxReveal((p.correctCount ?? 0) > 0);
      if (p.phase === 'final') { sfxFinal(); confetti(7000); }
      if (p.phase === 'vote_result' && !p.paused) sfxReveal(true);
    }
  }

  // ------------------------------------------------------------ countdown
  function stopTimer() {
    if (timer.raf) cancelAnimationFrame(timer.raf);
    timer.raf = 0;
    timer.lastTick = null;
  }
  function renderFrozenTimer(p) {
    const ring = $('#timer-ring');
    if (!ring) return;
    const remain = Math.max(0, p.remainingMs ?? p.durationMs ?? 0);
    const frac = p.durationMs ? remain / p.durationMs : 0;
    ring.style.background = `conic-gradient(#ffb703 ${frac * 360}deg, rgba(255,255,255,0.09) 0deg)`;
    const num = $('#timer-num');
    if (num) num.textContent = `⏸ ${Math.ceil(remain / 1000)}`;
  }
  function startTimer(p) {
    stopTimer();
    timer.duration = p.durationMs;
    timer.startAt = performance.now() - (p.durationMs - (p.remainingMs ?? p.durationMs));
    const step = () => {
      const remain = Math.max(0, timer.duration - (performance.now() - timer.startAt));
      const frac = timer.duration ? remain / timer.duration : 0;
      const ring = $('#timer-ring');
      if (ring) {
        const color = frac > 0.3 ? 'var(--venue, #ffd60a)' : '#ff5c7a';
        ring.style.background = `conic-gradient(${color} ${frac * 360}deg, rgba(255,255,255,0.09) 0deg)`;
        const num = $('#timer-num');
        if (num) num.textContent = String(Math.ceil(remain / 1000));
      }
      const sec = Math.ceil(remain / 1000);
      if (sec <= 3 && sec >= 1 && timer.lastTick !== sec) { timer.lastTick = sec; sfxTick(); }
      if (remain > 0) timer.raf = requestAnimationFrame(step);
    };
    step();
  }

  // ------------------------------------------------------------ persistent join QR dock
  function ensurePersistentQr() {
    if ($('#persistent-qr')) return;
    const aside = document.createElement('aside');
    aside.id = 'persistent-qr';
    aside.className = 'persistent-qr hidden';
    aside.title = 'Click to enlarge or shrink join barcode';
    aside.innerHTML = `
      <div class="pqr-eyebrow">📱 SCAN TO JOIN / REJOIN</div>
      <div class="pqr-frame"><img id="pqr-img" alt="Join QR code"></div>
      <div class="pqr-url" id="pqr-url"></div>
      <div class="pqr-meta"><span id="pqr-count">0 online</span> · <span class="pqr-zoom-hint">click to zoom</span></div>`;
    aside.addEventListener('click', () => aside.classList.toggle('zoomed'));
    document.body.appendChild(aside);
  }
  function updatePersistentQr() {
    ensurePersistentQr();
    const el = $('#persistent-qr');
    if (!el) return;
    const showCornerQr = phase !== 'lobby' && !!qrInfo?.qr;
    el.classList.toggle('hidden', !showCornerQr);
    document.body.classList.toggle('corner-qr-active', showCornerQr);
    if (!showCornerQr) el.classList.remove('zoomed');
    if (qrInfo?.qr) {
      const img = $('#pqr-img');
      if (img && img.getAttribute('src') !== qrInfo.qr) img.src = qrInfo.qr;
      const urlEl = $('#pqr-url');
      if (urlEl) urlEl.textContent = (qrInfo.url || '').replace(/^https?:\/\//, '');
    }
    const countEl = $('#pqr-count');
    if (countEl) countEl.textContent = `${players.length} online`;
  }

  // ------------------------------------------------------------ rendering
  function ensurePauseBanner() {
    let b = $('#pause-banner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'pause-banner';
      b.className = 'pause-banner hidden';
      b.innerHTML = `<span>⏸ GAME PAUSED — Players can still scan the barcode to join</span><button type="button" id="pause-banner-resume" class="btn-resume-inline">▶ Resume (P)</button>`;
      document.body.appendChild(b);
      $('#pause-banner-resume').addEventListener('click', () => socket.emit('host:pause', { paused: false }));
    }
    b.classList.toggle('hidden', !pd?.paused);
  }

  function viewReading() {
    const p = pd;
    const diff = p.difficulty ? ` · ${p.difficulty.emoji} ${esc(p.difficulty.name)}` : '';
    return `
      <section class="stage reading">
        <header class="q-header">
          <span class="pill">Round ${p.roundNumber} of ${p.totalRounds}${diff} · Question ${p.index + 1} / ${p.total}</span>
          <span class="pill tts-pill">${p.paused ? '⏸ Reading paused' : '🔊 Reading question aloud…'}</span>
        </header>
        ${p.round ? `<p class="roundline">${esc(p.round)}</p>` : ''}
        <h1 class="q-text">${esc(p.question)}</h1>
        <div class="tts-wave-card">
          <div class="tts-bars ${p.paused ? 'paused' : ''}"><span></span><span></span><span></span><span></span><span></span></div>
          <p class="tts-sub">${p.paused ? 'Paused — click Resume when ready' : 'Listen closely! Answer choices appear on screen &amp; phones the moment reading finishes ⚡'}</p>
        </div>
        <button id="primary" class="btn-primary">Skip reading → Show answers</button>
      </section>`;
  }

  function render() {
    switch (phase) {
      case 'lobby': app.innerHTML = viewLobby(); bindLobby(); renderPlayers(); break;
      case 'voting': app.innerHTML = viewVoting(); break;
      case 'vote_result': app.innerHTML = viewVoteResult(); break;
      case 'reading': app.innerHTML = viewReading(); break;
      case 'question': app.innerHTML = viewQuestion(); updateLive(); break;
      case 'reveal': app.innerHTML = viewReveal(); break;
      case 'leaderboard': app.innerHTML = viewBoard(); break;
      case 'round_end': app.innerHTML = viewRoundEnd(); break;
      case 'final': app.innerHTML = viewFinal(); break;
      default:
        app.innerHTML = `<div class="center-screen"><div class="pulse">⚡</div><p>Connecting…</p></div>`;
    }
    updatePersistentQr();
    ensurePauseBanner();
    const btn = $('#primary');
    if (btn) {
      if (phase === 'lobby' && players.length === 0) btn.disabled = true;
      btn.addEventListener('click', () => socket.emit('host:primary'));
    }
  }

  function tickerHtml() {
    return cfg.ticker ? `<div class="ticker"><span style="animation-duration:${Math.max(14, Math.min(40, cfg.ticker.length / 8)).toFixed(0)}s">${esc(cfg.ticker)}&nbsp;&nbsp;&nbsp;&nbsp;${esc(cfg.ticker)}</span></div>` : '';
  }
  function prizesHtml() {
    const { stage1, stage2, stage3 } = cfg.prizes ?? {};
    if (!stage1 && !stage2 && !stage3) return '';
    return `<p class="prizes-line">🏆 ${stage1 ? `1st: ${esc(stage1)}` : ''}${stage2 ? ` &nbsp;·&nbsp; 2nd: ${esc(stage2)}` : ''}${stage3 ? ` &nbsp;·&nbsp; 3rd: ${esc(stage3)}` : ''}</p>`;
  }

  function viewLobby() {
    const qr = qrInfo ? `<img src="${qrInfo.qr}" alt="Join QR code">` : `<div class="qr-loading">Loading QR…</div>`;
    const hostLine = hostedBy();
    const promo = promoteLine();
    return `
      <section class="stage lobby">
        ${tickerHtml()}
        <img class="brand-banner" src="/brand/banner.jpeg" alt="FlashTap">
        <h1 class="logo" id="logo-btn" title="Click to open setup">⚡ FlashTap</h1>
        <p class="tagline">${esc(promo || 'Scan · Join · Tap fastest!')}</p>
        ${hostLine ? `<p class="hostline">${esc(hostLine)}</p>` : ''}
        <button class="setup-btn" id="setup-open" title="Game setup — question time, venue, prizes, DJ name">⚙ Setup · ${cfg.questionSeconds == null ? 'Default question time' : `${cfg.questionSeconds}s per question`}</button>
        <div class="qr-card">
          ${qr}
          <div class="qr-info">
            <div class="join-url">${esc(qrInfo?.url ?? '')}</div>
            <p class="qr-hint">${qrInfo?.offline ? 'Connect this PC to Wi-Fi or Ethernet so players can join' : 'Scan with a phone camera to join'}</p>
          </div>
        </div>
        <h2 class="players-title">In the lobby: <span id="player-count">0</span></h2>
        <div id="chips" class="chips"></div>
        <button id="primary" class="btn-primary">Start Round 1 · 🟢 Easy Warm-Up</button>
        <p class="hint">5 randomized rounds · starts easy &amp; ramps up each round · highest grand total wins<br>Click the logo for setup · <b>Space</b> to start</p>
      </section>`;
  }
  function bindLobby() {
    $('#setup-open')?.addEventListener('click', openSetup);
    $('#logo-btn')?.addEventListener('click', openSetup);
  }
  function renderPlayers() {
    const count = $('#player-count');
    const chips = $('#chips');
    if (!count || !chips) return;
    count.textContent = String(players.length);
    chips.innerHTML =
      players.map((p) => `<div class="chip pop"><span>${p.avatar}</span>${esc(p.name)}</div>`).join('') ||
      `<p class="dim">Waiting for the first player…</p>`;
    const btn = $('#primary');
    if (btn) btn.disabled = players.length === 0;
  }

  function viewVoting() {
    const counts = pd.counts ?? {};
    const maxC = Math.max(1, ...pd.sets.map((s) => counts[s.id] ?? 0));
    const cards = pd.sets
      .map((s, i) => {
        const count = counts[s.id] ?? 0;
        return `
        <div class="vote-tile" style="--w:${Math.round((count / maxC) * 100)}%">
          <div class="vt-name">${esc(s.name)}</div>
          ${s.badge ? `<div class="vt-badge">${esc(s.badge)}</div>` : ''}
          <div class="vt-desc">${esc(s.description)}</div>
          <div class="vt-meta">${s.count} questions · ${s.rounds} categor${s.rounds === 1 ? 'y' : 'ies'}</div>
          <div class="vt-count">${count}</div>
        </div>`;
      })
      .join('');
    return `
      <section class="stage voting">
        <header class="q-header">
          <span class="pill">🗳️ Round ${pd.roundNumber} of ${pd.totalRounds} · Question set voting</span>
          <span class="pill" id="vote-progress">${pd.votedCount} / ${pd.totalPlayers} players voted</span>
        </header>
        <h1 class="q-text">Vote for the set you want to play!</h1>
        <div class="vote-grid">${cards}</div>
        <button id="primary" class="btn-primary">Lock in and play</button>
      </section>`;
  }

  function viewVoteResult() {
    const winner = pd.sets.find((s) => s.id === pd.winnerId) ?? pd.sets[0];
    const counts = pd.counts ?? {};
    const rows = pd.sets
      .slice()
      .sort((a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0))
      .map((s) => `<div class="mini-row ${s.id === pd.winnerId ? 'lead' : ''}">${esc(s.name)} — <b>${counts[s.id] ?? 0}</b> vote${(counts[s.id] ?? 0) === 1 ? '' : 's'}</div>`)
      .join('');
    return `
      <section class="stage vote-result">
        <p class="pill">Round ${pd.roundNumber} of ${pd.totalRounds}</p>
        <h1 class="logo small">🗳️ The players chose…</h1>
        <div class="fastest-banner win pop">🏆 ${esc(winner?.name ?? 'Set')}</div>
        <p class="dim">${winner?.description ? esc(winner.description) + ' · ' : ''}${winner?.count ?? 0} questions on the menu</p>
        <div class="mini-rows">${rows}</div>
        ${players.length === 0
          ? `<p class="hostline">Waiting for players to reconnect. All scores are kept.</p><button id="primary" class="btn-primary" disabled>Waiting for players</button>`
          : `<button id="primary" class="btn-primary">Start round ${pd.roundNumber}: ${esc(winner?.name ?? '')}</button>`}
      </section>`;
  }

  function viewQuestion() {
    const p = pd;
    const tiles = p.answers
      .map((text, i) => `
        <div class="tile t-${i % 4}">
          <span class="shape">${SHAPES[i % 4]}</span>
          <span class="ans-text">${esc(text)}</span>
        </div>`)
      .join('');
    const diff = p.difficulty ? ` · ${p.difficulty.emoji} ${esc(p.difficulty.name)}` : '';
    return `
      <section class="stage question">
        <header class="q-header">
          <span class="pill">Round ${p.roundNumber} of ${p.totalRounds}${diff} · Question ${p.index + 1} / ${p.total}</span>
          <span class="pill" id="live-pill">…</span>
          <div class="timer-ring" id="timer-ring"><span id="timer-num">–</span></div>
        </header>
        ${p.round ? `<p class="roundline">${esc(p.round)}</p>` : ''}
        <h1 class="q-text">${esc(p.question)}</h1>
        <div class="tiles">${tiles}</div>
        <button id="primary" class="btn-primary">Skip to reveal</button>
      </section>`;
  }
  function updateLive() {
    const el = $('#live-pill');
    if (el) el.textContent = `${live.answered} / ${live.total} answered`;
  }

  function viewReveal() {
    const p = pd;
    const tiles = p.answers
      .map((text, i) => `
        <div class="tile t-${i % 4} ${i === p.correctIndex ? 'correct' : 'dim'}">
          <span class="shape">${SHAPES[i % 4]}</span>
          <span class="ans-text">${esc(text)}</span>
          <span class="dist">${p.distribution[i]}${i === p.correctIndex ? ' ✓' : ''}</span>
        </div>`)
      .join('');
    const fastest = p.fastest
      ? `<div class="fastest-banner pop">⚡ Fastest: ${esc(p.fastest.name)} ${p.fastest.avatar} — ${(p.fastest.timeMs / 1000).toFixed(2)}s <span class="pts">+${p.fastest.points}</span></div>`
      : `<div class="fastest-banner none pop">Nobody got it right 😬</div>`;
    const rankList = (p.ranking ?? [])
      .slice(0, 3)
      .map((r) => `<span class="mini-row">#${r.rank} ${esc(r.name)} ${(r.timeMs / 1000).toFixed(2)}s</span>`)
      .join('');
    const diff = p.difficulty ? ` · ${p.difficulty.emoji} ${esc(p.difficulty.name)}` : '';
    return `
      <section class="stage reveal">
        <header class="q-header"><span class="pill">Round ${p.roundNumber} of ${p.totalRounds}${diff} · Question ${p.index + 1} / ${p.total}</span></header>
        <h1 class="q-text">${esc(p.question)}</h1>
        ${fastest}
        <p class="dim">${p.correctCount} of ${p.answeredCount || live.total} correct ${rankList ? `· ${rankList}` : ''}</p>
        ${p.fact ? `<p class="fact">💡 ${esc(p.fact)}</p>` : ''}
        <div class="tiles">${tiles}</div>
        <button id="primary" class="btn-primary">Show scores</button>
      </section>`;
  }

  function medal(r) { return r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : `#${r}`; }
  function rowHtml(r) {
    const top = Math.max(1, pd?.board?.[0]?.score ?? 1);
    const w = Math.max(4, Math.round((r.score / top) * 100));
    return `
      <div class="board-row ${r.rank <= 3 ? 'top' : ''}" style="--w:${w}%">
        <span class="rk">${medal(r.rank)}</span><span class="av">${r.avatar}</span>
        <span class="nm">${esc(r.name)}</span><span class="sc">${r.score}</span>
      </div>`;
  }

  function viewBoard() {
    const rows = pd?.board ?? [];
    const label = pd && pd.index + 1 < pd.total ? 'Next question' : pd.roundNumber < pd.totalRounds ? 'Round results' : 'Final results';
    const diff = pd?.difficulty ? ` · ${pd.difficulty.emoji} ${esc(pd.difficulty.name)}` : '';
    return `
      <section class="stage board">
        <h1 class="logo small">📊 Grand totals</h1>
        <p class="dim">Round ${pd.roundNumber} of ${pd.totalRounds}${diff} · scores carry forward</p>
        <div class="board-list">${rows.map(rowHtml).join('')}</div>
        <button id="primary" class="btn-primary">${label}</button>
      </section>`;
  }

  function roundTotals() {
    const columns = Array.from({ length: pd.totalRounds }, (_, i) => `<th scope="col">R${i + 1}</th>`).join('');
    const rows = (pd.board ?? []).map((r) => `<tr><th scope="row">${medal(r.rank)} ${esc(r.name)}</th>${r.roundScores.map((score, i) => `<td>${i < pd.roundNumber ? score : '—'}</td>`).join('')}<td class="grand-total">${r.score}</td></tr>`).join('');
    return `<div class="round-totals" tabindex="0" role="region" aria-label="Scores by round"><table><thead><tr><th scope="col">Player</th>${columns}<th scope="col">Total</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  function viewRoundEnd() {
    const nextDiff = pd.nextDifficulty ? ` · ${pd.nextDifficulty.emoji} ${esc(pd.nextDifficulty.name)}` : '';
    const nextTagline = pd.nextDifficulty?.tagline ? ` — ${esc(pd.nextDifficulty.tagline)}` : '';
    return `<section class="stage board">
      <h1 class="logo small">Round ${pd.roundNumber} of ${pd.totalRounds} complete</h1>
      <p class="dim">Grand totals so far · difficulty ramps up next round${nextTagline}</p>
      ${roundTotals()}
      <button id="primary" class="btn-primary">Start Round ${pd.roundNumber + 1} of ${pd.totalRounds}${nextDiff}</button>
      <p class="hint">Questions are randomized across all sets. All scores carry forward.</p>
    </section>`;
  }
  function viewFinal() {
    const rows = pd?.board ?? [];
    const [g1, g2, g3] = rows;
    const step = (r, place) => `
      <div class="step h${place === 1 ? '1st' : place === 2 ? '2nd' : '3rd'}">
        ${r.rank === 1 ? '<div class="crown">👑</div>' : ''}
        <div class="p-av">${r.avatar}</div>
        <div class="p-name">${esc(r.name)}</div>
        <div class="p-score">${r.score} pts</div>
        <div class="p-place">${medal(r.rank)}</div>
      </div>`;
    return `
      <section class="stage final">
        <img class="brand-banner" src="/brand/banner.jpeg" alt="FlashTap">
        <h1 class="logo">🏆 Final results · 5 rounds</h1>
        <p class="hostline">${rows.filter((r) => r.rank === 1).length > 1 ? 'Joint winners' : 'Winner'}: ${rows.filter((r) => r.rank === 1).map((r) => esc(r.name)).join(' &amp; ') || 'No players'}</p>
        <div class="podium">
          ${g2 ? step(g2, 2) : ''}
          ${g1 ? step(g1, 1) : ''}
          ${g3 ? step(g3, 3) : ''}
        </div>
        ${prizesHtml()}
        ${roundTotals()}
        <button id="primary" class="btn-primary">New 5-round game</button>
      </section>`;
  }

  // ------------------------------------------------------------ flying reactions
  function spawnFloat({ emoji, glyph, name }) {
    const el = document.createElement('div');
    el.className = 'float';
    el.textContent = glyph || EMOJI_MAP[emoji] || '👍';
    el.style.setProperty('--x', `${4 + Math.random() * 88}vw`);
    el.style.setProperty('--drift', `${Math.round(Math.random() * 22 - 11)}vw`);
    el.style.setProperty('--dur', `${(2.3 + Math.random() * 1.7).toFixed(2)}s`);
    el.style.fontSize = `${34 + Math.random() * 30}px`;
    const label = document.createElement('span');
    label.textContent = name ?? '';
    el.appendChild(label);
    floatsEl.appendChild(el);
    while (floatsEl.children.length > 90) floatsEl.firstChild.remove();
    setTimeout(() => el.remove(), 4600);
  }

  // ------------------------------------------------------------ sound
  let actx = null;
  function tone(freq, at, dur, type = 'sine', vol = 0.12) {
    if (muted) return;
    try {
      actx = actx ?? new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const t = actx.currentTime + at;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination);
      o.start(t);
      o.stop(t + dur + 0.05);
    } catch {}
  }
  const sfxStart = () => { tone(392, 0, 0.15); tone(523, 0.12, 0.15); tone(659, 0.24, 0.3, 'triangle', 0.14); };
  const sfxReveal = (correct) => {
    if (correct) { tone(523, 0, 0.12); tone(659, 0.1, 0.12); tone(784, 0.2, 0.35, 'triangle', 0.16); }
    else { tone(196, 0, 0.3, 'sawtooth', 0.06); tone(147, 0.15, 0.4, 'sawtooth', 0.06); }
  };
  const sfxTick = () => tone(1100, 0, 0.05, 'square', 0.04);
  const sfxShooter = () => {
    [587, 740, 880, 1175, 880, 1175].forEach((f, i) => tone(f, i * 0.09, 0.22, 'triangle', 0.16));
  };
  const sfxFinal = () => {
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.13, 0.3, 'triangle', 0.14));
  };

  const muteBtn = document.createElement('button');
  muteBtn.id = 'mute-btn';
  muteBtn.addEventListener('click', () => {
    muted = !muted;
    try { localStorage.setItem('ff_mute', muted ? '1' : '0'); } catch {}
    muteBtn.textContent = muted ? '🔇' : '🔊';
  });
  muteBtn.textContent = muted ? '🔇' : '🔊';
  document.body.appendChild(muteBtn);
  const timingBtn = document.createElement('button');
  timingBtn.id = 'timing-setup';
  timingBtn.textContent = '⏱ Setup';
  timingBtn.title = 'Open FlashTap setup';
  timingBtn.addEventListener('click', openSetup);
  document.body.appendChild(timingBtn);

  const ttsToggleBtn = document.createElement('button');
  ttsToggleBtn.id = 'tts-toggle-btn';
  ttsToggleBtn.title = 'Toggle automatic Text-to-Speech question reading';
  ttsToggleBtn.addEventListener('click', () => {
    const next = cfg.ttsEnabled === false;
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttsEnabled: next }),
    }).then((r) => r.json()).then((saved) => { cfg = saved; updateHostToolbar(); }).catch(() => {});
  });
  document.body.appendChild(ttsToggleBtn);

  const pauseBtn = document.createElement('button');
  pauseBtn.id = 'pause-btn';
  pauseBtn.className = 'hidden';
  pauseBtn.title = 'Pause or resume the game (Shortcut: P)';
  pauseBtn.addEventListener('click', () => socket.emit('host:pause'));
  document.body.appendChild(pauseBtn);

  const shooterBtn = document.createElement('button');
  shooterBtn.id = 'shooter-btn';
  shooterBtn.textContent = '🥃 Drop Shooter';
  shooterBtn.title = 'Award an instant surprise shooter to a random connected player!';
  shooterBtn.addEventListener('click', () => {
    if (players.length === 0) return;
    socket.emit('host:trigger_shooter');
  });
  document.body.appendChild(shooterBtn);

  const stopBtn = document.createElement('button');
  stopBtn.id = 'stop-btn';
  stopBtn.className = 'hidden';
  stopBtn.textContent = '⏹ Stop Game';
  stopBtn.title = 'Stop the current game and return to the lobby or main menu';
  stopBtn.addEventListener('click', openStopModal);
  document.body.appendChild(stopBtn);

  function ensureStopModal() {
    if ($('#stop-modal')) return;
    const el = document.createElement('div');
    el.id = 'stop-modal';
    el.className = 'modal hidden';
    el.innerHTML = `
      <div class="modal-card pop" style="max-width:480px;text-align:center">
        <div class="modal-head"><h2>⏹ Stop current game?</h2><button id="stop-close" class="x" aria-label="Close">✕</button></div>
        <p class="dim" style="margin:0 0 18px;font-size:16px">This will end the active game and return all connected phones to the lobby. Tonight's played-question history is kept.</p>
        <div style="display:flex;flex-direction:column;gap:10px">
          <button type="button" id="stop-to-menu" class="btn-primary" style="background:#ff5c7a;color:#fff">🏠 Stop game &amp; go to Main Menu</button>
          <button type="button" id="stop-to-lobby" class="btn-ghost">🔄 Stop game &amp; stay in FlashTap Lobby</button>
          <button type="button" id="stop-cancel" class="btn-ghost">Cancel — keep playing</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    const close = () => el.classList.add('hidden');
    $('#stop-close').addEventListener('click', close);
    $('#stop-cancel').addEventListener('click', close);
    el.addEventListener('click', (e) => { if (e.target.id === 'stop-modal') close(); });
    $('#stop-to-lobby').addEventListener('click', () => {
      stopSpeech();
      hideShooterPopup();
      close();
      socket.emit('host:stop');
    });
    $('#stop-to-menu').addEventListener('click', () => {
      stopSpeech();
      hideShooterPopup();
      close();
      let done = false;
      const go = () => { if (!done) { done = true; location.href = '/platform'; } };
      socket.emit('host:stop', {}, go);
      setTimeout(go, 400);
    });
  }
  function openStopModal() {
    ensureStopModal();
    $('#stop-modal').classList.remove('hidden');
  }
  function closeStopModal() {
    $('#stop-modal')?.classList.add('hidden');
  }

  function updateHostToolbar() {
    ttsToggleBtn.textContent = cfg.ttsEnabled === false ? '🗣️ Voice: OFF' : '🗣️ Voice: ON';
    ttsToggleBtn.classList.toggle('off', cfg.ttsEnabled === false);
    const canPause = phase !== 'lobby' && phase !== 'final' && phase !== 'connecting';
    pauseBtn.classList.toggle('hidden', !canPause);
    pauseBtn.classList.toggle('is-paused', !!pd?.paused);
    pauseBtn.textContent = pd?.paused ? '▶ Resume (P)' : '⏸ Pause (P)';
    shooterBtn.classList.toggle('hidden', players.length === 0);
    stopBtn.classList.toggle('hidden', phase === 'lobby' || phase === 'connecting');
    ensurePauseBanner();
  }
  updateHostToolbar();

  // ------------------------------------------------------------ confetti
  function confetti(ms = 6000) {
    const cv = $('#confetti');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    cv.width = innerWidth;
    cv.height = innerHeight;
    const colors = ['#ffd60a', '#7c5cff', '#2ecc71', '#e21b3c', '#1368ce', '#ff8fab'];
    const parts = Array.from({ length: 220 }, () => ({
      x: Math.random() * cv.width,
      y: -20 - Math.random() * cv.height * 0.6,
      w: 6 + Math.random() * 8,
      h: 8 + Math.random() * 10,
      c: colors[(Math.random() * colors.length) | 0],
      vy: 2 + Math.random() * 3.5,
      vx: -1.5 + Math.random() * 3,
      r: Math.random() * Math.PI,
      vr: -0.2 + Math.random() * 0.4,
    }));
    const t0 = performance.now();
    (function draw() {
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (performance.now() - t0 < ms) requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, cv.width, cv.height);
    })();
  }

  // ------------------------------------------------------------ footer credit
  function ensureCredit() {
    if ($('#credit')) return;
    const a = document.createElement('a');
    a.id = 'credit';
    a.href = 'https://nageljakes.github.io/jaxtechweb/';
    a.target = '_blank';
    a.rel = 'noopener';
    a.innerHTML = '⚡ Built by <b>Jaxtech</b>';
    document.body.appendChild(a);
  }

  // ------------------------------------------------------------ keyboard
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Escape') {
      $('#persistent-qr')?.classList.remove('zoomed');
      hideShooterPopup();
      closeStopModal();
      closeSetup();
      return;
    }
    const modal = $('#setup-modal');
    const stopModal = $('#stop-modal');
    if ((modal && !modal.classList.contains('hidden')) || (stopModal && !stopModal.classList.contains('hidden'))) return; // don't trigger shortcuts mid-form
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.code === 'KeyP') {
      if (phase !== 'lobby' && phase !== 'final' && phase !== 'connecting') {
        e.preventDefault();
        socket.emit('host:pause');
      }
      return;
    }
    if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
      const btn = $('#primary');
      if (btn && !btn.disabled) { e.preventDefault(); socket.emit('host:primary'); }
    }
  });

  ensureCredit();
  ensureSetupModal();
  document.querySelector('a[href="/platform"]')?.addEventListener('click', (e) => {
    if (phase !== 'lobby' && phase !== 'final' && phase !== 'connecting') {
      e.preventDefault();
      openStopModal();
    }
  });
  render();
})();
