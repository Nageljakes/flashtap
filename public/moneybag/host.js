(() => {
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const floatsEl = $('#floats');
  const confettiCanvas = $('#confetti');
  const socket = io('/moneybag');

  let st = null;
  let qrInfo = null;
  let muted = false;
  let activeAudio = null;
  let shooterHideTimer = 0;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (amt) => `${st?.currency || 'R'}${(Number(amt) || 0).toLocaleString('en-US')}`;

  // ------------------------------------------------------------ Sound & Neural TTS
  let actx = null;
  function tone(freq, at, dur, type = 'sine', vol = 0.14) {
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
  const sfxGood = () => { tone(523, 0, 0.12); tone(659, 0.1, 0.12); tone(784, 0.2, 0.3, 'triangle', 0.16); };
  const sfxOuch = () => { tone(220, 0, 0.24, 'sawtooth', 0.1); tone(155, 0.16, 0.42, 'sawtooth', 0.12); };
  const sfxPhone = () => {
    for (let i = 0; i < 4; i++) {
      tone(880, i * 0.16, 0.09, 'square', 0.07);
      tone(660, i * 0.16 + 0.07, 0.07, 'square', 0.07);
    }
  };
  const sfxWin = () => {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.11, 0.35, 'triangle', 0.18));
  };

  function speak(text) {
    if (muted || st?.branding?.ttsEnabled === false || !text) return;
    const voice = st?.branding?.ttsVoice || 'en-ZA-LukeNeural';
    const rate = st?.branding?.ttsRate || 1.0;
    const url = `/api/tts?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(voice)}&rate=${encodeURIComponent(rate)}`;
    try {
      if (activeAudio) { try { activeAudio.pause(); } catch {} }
      const audio = new Audio(url);
      activeAudio = audio;
      audio.play().catch(() => {});
    } catch {}
  }

  // ------------------------------------------------------------ Confetti
  function confetti(durationMs = 4500) {
    const ctx = confettiCanvas.getContext('2d');
    const resize = () => { confettiCanvas.width = innerWidth; confettiCanvas.height = innerHeight; };
    resize();
    const colors = ['#ffd60a', '#22c55e', '#38bdf8', '#f59e0b', '#ec4899', '#ffffff'];
    const parts = Array.from({ length: 130 }, () => ({
      x: Math.random() * innerWidth,
      y: -20 - Math.random() * innerHeight * 0.4,
      vx: (Math.random() - 0.5) * 4,
      vy: 2.5 + Math.random() * 4.5,
      size: 6 + Math.random() * 7,
      rot: Math.random() * 360,
      vr: (Math.random() - 0.5) * 10,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    const end = performance.now() + durationMs;
    const step = (now) => {
      ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      }
      if (now < end) requestAnimationFrame(step);
      else ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    };
    requestAnimationFrame(step);
  }

  // ------------------------------------------------------------ Flying Emojis
  function spawnFloat({ glyph, name }) {
    const el = document.createElement('div');
    el.className = 'float';
    el.textContent = glyph || '👍';
    el.style.setProperty('--x', `${6 + Math.random() * 86}vw`);
    el.style.setProperty('--drift', `${Math.round(Math.random() * 20 - 10)}vw`);
    el.style.setProperty('--dur', `${(2.3 + Math.random() * 1.5).toFixed(2)}s`);
    el.style.fontSize = `${34 + Math.random() * 28}px`;
    const label = document.createElement('span');
    label.textContent = name ?? '';
    el.appendChild(label);
    floatsEl.appendChild(el);
    while (floatsEl.children.length > 80) floatsEl.firstChild.remove();
    setTimeout(() => el.remove(), 4200);
  }

  // ------------------------------------------------------------ Persistent QR + Pause + Shooter + Stop
  function fetchQr() {
    fetch('/api/moneybag/qr', { cache: 'no-store' })
      .then((r) => r.json())
      .then((info) => { qrInfo = info; updatePersistentQr(); if (st?.phase === 'lobby') render(); })
      .catch(() => {});
  }
  function ensurePersistentQr() {
    if ($('#persistent-qr')) return;
    const aside = document.createElement('aside');
    aside.id = 'persistent-qr';
    aside.className = 'persistent-qr hidden';
    aside.innerHTML = `
      <div class="pqr-eyebrow">📱 SCAN TO JOIN / VOTE</div>
      <div class="pqr-frame"><img id="pqr-img" alt="Join QR"></div>
      <div class="pqr-url" id="pqr-url"></div>
      <div class="pqr-meta"><span id="pqr-count">0 online</span> · click to zoom</div>`;
    aside.addEventListener('click', () => aside.classList.toggle('zoomed'));
    document.body.appendChild(aside);
  }
  function updatePersistentQr() {
    ensurePersistentQr();
    const el = $('#persistent-qr');
    const show = st && st.phase !== 'lobby' && !!qrInfo?.qr;
    el.classList.toggle('hidden', !show);
    document.body.classList.toggle('corner-qr-active', show);
    if (!show) el.classList.remove('zoomed');
    if (qrInfo?.qr) {
      const img = $('#pqr-img');
      if (img && img.src !== qrInfo.qr) img.src = qrInfo.qr;
      const urlEl = $('#pqr-url');
      if (urlEl) urlEl.textContent = (qrInfo.url || '').replace(/^https?:\/\//, '');
    }
    const c = $('#pqr-count');
    if (c) c.textContent = `${st?.playerCount ?? 0} online`;
  }

  function ensurePauseBanner() {
    let b = $('#pause-banner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'pause-banner';
      b.className = 'pause-banner hidden';
      b.innerHTML = `<span>⏸ GAME PAUSED</span><button type="button" id="resume-inline" class="btn-resume-inline">▶ Resume (P)</button>`;
      document.body.appendChild(b);
      $('#resume-inline').addEventListener('click', () => socket.emit('host:pause', { paused: false }));
    }
    b.classList.toggle('hidden', !st?.paused);
    const pbtn = $('#pause-btn');
    if (pbtn) {
      pbtn.classList.toggle('paused', !!st?.paused);
      pbtn.textContent = st?.paused ? '▶ Resume (P)' : '⏸ Pause (P)';
      pbtn.disabled = !st || st.phase === 'lobby' || st.phase === 'finished';
    }
  }

  function showShooterPopup(drop) {
    if (!drop) return;
    if (shooterHideTimer) clearTimeout(shooterHideTimer);
    let modal = $('#shooter-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'shooter-modal';
      modal.className = 'modal-overlay hidden';
      document.body.appendChild(modal);
    }
    modal.innerHTML = `
      <div class="modal-card">
        <div style="font-size:13px;font-weight:900;letter-spacing:.1em;color:#fde68a">🚨 SURPRISE SPOT PRIZE! 🚨</div>
        <div style="font-size:56px;margin:6px 0">🥃</div>
        <h2>FREE SHOOTER WINNER!</h2>
        <div style="font-size:28px;font-weight:900;margin:8px 0">${esc(drop.winnerAvatar || '🎉')} ${esc(drop.winnerName)}</div>
        <div style="font-size:18px;color:#86efac;font-weight:800">${esc(drop.prizeLabel)}</div>
        <div style="margin:12px 0;font-family:ui-monospace,Consolas,monospace;font-size:16px;color:#ffd60a">BAR TICKET · <b>#${esc(drop.claimCode)}</b></div>
        <button type="button" class="btn-primary" id="shooter-close">Awesome! Continue →</button>
      </div>`;
    modal.classList.remove('hidden');
    $('#shooter-close').addEventListener('click', () => modal.classList.add('hidden'));
    sfxWin();
    confetti(4500);
    speak(drop.spokenAnnouncement);
    shooterHideTimer = setTimeout(() => modal.classList.add('hidden'), 7500);
  }

  function openStopModal() {
    let modal = $('#stop-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'stop-modal';
      modal.className = 'modal-overlay hidden';
      modal.innerHTML = `
        <div class="modal-card">
          <div style="font-size:44px">⏹</div>
          <h2>Stop Money in the Bag?</h2>
          <p class="subtitle" style="font-size:15px">End the current round and return to the lobby or Main Menu.</p>
          <div class="modal-actions">
            <button type="button" class="btn-open" id="stop-menu">⏹ Stop &amp; Main Menu</button>
            <button type="button" class="btn-primary" id="stop-lobby">🔄 Stop &amp; Back to Lobby</button>
            <button type="button" class="btn-secondary" id="stop-cancel">Keep Playing</button>
          </div>
        </div>`;
      document.body.appendChild(modal);
      $('#stop-cancel').addEventListener('click', () => modal.classList.add('hidden'));
      $('#stop-lobby').addEventListener('click', () => {
        socket.emit('host:stop', {}, () => modal.classList.add('hidden'));
      });
      $('#stop-menu').addEventListener('click', () => {
        socket.emit('host:stop', {}, () => { window.location.href = '/platform'; });
      });
    }
    modal.classList.remove('hidden');
  }

  // ------------------------------------------------------------ Render Views
  function moneyBoardHtml(side) {
    const items = (st.board || []).filter((x) => x.side === side);
    return `
      <div class="money-col">
        <div class="money-col-head">${side === 'low' ? '❄️ LOW VALUES' : '🔥 HIGH VALUES'}</div>
        ${items.map((x) => `<div class="amt-pill ${side} ${x.eliminated ? 'eliminated' : ''}">${fmt(x.amount)}</div>`).join('')}
      </div>`;
  }

  function bagsGridHtml(interactive) {
    return `
      <div class="bags-grid">
        ${(st.bags || []).map((b) => {
          let cls = 'bag-card';
          let content = `<div class="bag-icon">🎒</div><div class="bag-num">${b.number}</div><div class="bag-sub">Bag #${b.number}</div>`;
          let disabled = !interactive || st.paused;
          if (b.isLucky && st.phase !== 'finished') {
            cls += ' lucky';
            content = `<div class="bag-icon">⭐</div><div class="bag-num">#${b.number}</div><div class="bag-sub">YOUR BAG</div>`;
            disabled = true;
          } else if (b.opened || st.phase === 'finished') {
            cls += b.isHigh ? ' opened-high' : ' opened-low';
            if (b.isLucky) cls += ' lucky';
            content = `<div class="bag-num" style="font-size:15px;opacity:.8">#${b.number}${b.isLucky ? ' ⭐' : ''}</div><div class="bag-amount">${fmt(b.amount)}</div>`;
            disabled = true;
          }
          return `<button type="button" class="${cls}" data-bag="${b.number}" ${disabled ? 'disabled' : ''}>${content}</button>`;
        }).join('')}
      </div>`;
  }

  function renderLobby() {
    const presets = (st.presets || []).map((p) =>
      `<button type="button" class="preset-btn ${st.presetId === p.id ? 'active' : ''}" data-preset="${esc(p.id)}">${esc(p.name)}</button>`
    ).join('');
    const chips = (st.players || []).map((p) =>
      `<button type="button" class="chip" data-pick-player="${esc(p.id)}" title="Click to put ${esc(p.name)} in the hot seat">${p.avatar} ${esc(p.name)}</button>`
    ).join('') || `<p class="subtitle" style="font-size:15px">Waiting for guests to scan the barcode… (or type a contestant name below)</p>`;

    app.innerHTML = `
      <section class="stage">
        <h1 class="title-xl">💰 Money in the Bag</h1>
        <p class="subtitle">16 Mystery Bags · Pick your lucky bag, eliminate the rest, and beat the Banker while the crowd votes live on their phones!</p>
        <div class="lobby-grid">
          <div class="panel qr-box">
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold);margin-bottom:10px">SCAN WITH PHONE TO JOIN</div>
            ${qrInfo?.qr ? `<img src="${qrInfo.qr}" alt="Join QR">` : '<div style="height:240px;display:grid;place-items:center">Loading QR…</div>'}
            <div class="join-url">${esc((qrInfo?.url || '').replace(/^https?:\/\//, ''))}</div>
            <p style="font-size:13px;color:var(--dim);margin:8px 0 0">Guests can be drawn as the contestant, vote Deal/No Deal &amp; send emojis!</p>
          </div>
          <div class="panel">
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold)">1. CHOOSE STAKES</div>
            <div class="preset-row">${presets}</div>
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold)">2. IN THE ROOM (${st.playerCount} ONLINE) — CLICK A PLAYER OR DRAW RANDOMLY</div>
            <div class="chips">${chips}</div>
            <div class="quick-row">
              <button type="button" class="btn-primary" id="draw-random" ${st.playerCount === 0 ? 'disabled' : ''}>🎲 Draw Random Contestant</button>
              <input type="text" id="quick-name" class="text-input" maxlength="16" placeholder="Or type contestant name…">
              <button type="button" class="btn-secondary" id="start-typed">▶ Start with Name</button>
            </div>
          </div>
        </div>
      </section>`;

    app.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => socket.emit('host:set_preset', { presetId: btn.dataset.preset }));
    });
    app.querySelectorAll('[data-pick-player]').forEach((btn) => {
      btn.addEventListener('click', () => socket.emit('host:pick_contestant', { playerId: btn.dataset.pickPlayer }));
    });
    $('#draw-random')?.addEventListener('click', () => socket.emit('host:pick_contestant', { playerId: 'random' }));
    const startTyped = () => {
      const val = $('#quick-name')?.value?.trim();
      if (val) socket.emit('host:pick_contestant', { customName: val });
    };
    $('#start-typed')?.addEventListener('click', startTyped);
    $('#quick-name')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') startTyped(); });
  }

  function renderArena() {
    const c = st.contestant || { name: 'Player', avatar: '🎮' };
    let centerHtml = '';

    if (st.phase === 'pick_lucky') {
      centerHtml = `
        <div class="pill gold">⭐ STEP 1: ${esc(c.avatar)} ${esc(c.name)} — PICK YOUR LUCKY BAG!</div>
        ${bagsGridHtml(true)}`;
    } else if (st.phase === 'open_bags') {
      const last = st.lastOpened
        ? `<div class="last-opened ${st.lastOpened.isHigh ? 'ouch' : 'good'}">${st.lastOpened.isHigh ? '😬 OUCH!' : '🎉 NICE!'} Bag #${st.lastOpened.number} had <b>${fmt(st.lastOpened.amount)}</b></div>`
        : '';
      centerHtml = `
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
          <span class="pill gold">⭐ Lucky Bag: #${st.luckyBagNumber}</span>
          <span class="pill">Round ${st.roundNumber} · Open <b>${st.picksLeftInRound}</b> more bag${st.picksLeftInRound === 1 ? '' : 's'}</span>
        </div>
        ${last}
        ${bagsGridHtml(true)}`;
    } else if (st.phase === 'banker') {
      const totalVotes = st.crowd?.total || 0;
      const dealPct = totalVotes ? Math.round((st.crowd.deal / totalVotes) * 100) : 50;
      const openPct = totalVotes ? 100 - dealPct : 50;
      centerHtml = `
        <div class="banker-card">
          <div class="banker-phone">☎️</div>
          <div style="font-size:14px;font-weight:900;letter-spacing:.12em;color:var(--gold);margin-top:4px">THE BANKER IS CALLING…</div>
          <div class="banker-offer-amount">${fmt(st.bankerOffer)}</div>
          <div class="pill">Contestant: ${esc(c.avatar)} ${esc(c.name)} · Lucky Bag #${st.luckyBagNumber}</div>
          <div class="crowd-meter">
            <div class="crowd-labels">
              <span style="color:#86efac">💰 TAKE IT (${st.crowd?.deal ?? 0}${totalVotes ? ` · ${dealPct}%` : ''})</span>
              <span style="color:#fca5a5">🎒 OPEN THE BAG (${st.crowd?.open ?? 0}${totalVotes ? ` · ${openPct}%` : ''})</span>
            </div>
            <div class="crowd-bar">
              <div class="crowd-bar-deal" style="width:${dealPct}%"></div>
              <div class="crowd-bar-open" style="width:${openPct}%"></div>
            </div>
            <div style="font-size:12px;color:var(--dim);margin-top:5px">${totalVotes ? `${totalVotes} crowd vote${totalVotes === 1 ? '' : 's'} live` : 'Crowd: vote TAKE IT or OPEN THE BAG on your phones now!'}</div>
          </div>
          <div class="decision-row">
            <button type="button" class="btn-deal" id="btn-deal" ${st.paused ? 'disabled' : ''}>💰 TAKE THE MONEY (${fmt(st.bankerOffer)})</button>
            <button type="button" class="btn-open" id="btn-open" ${st.paused ? 'disabled' : ''}>🎒 OPEN THE BAG!</button>
          </div>
          <div class="override-row">
            <span>Host Banker Override:</span>
            <input type="number" id="override-input" class="text-input" min="1" step="5" value="${st.bankerOffer}">
            <button type="button" class="tb-btn" id="override-btn">Update Offer</button>
          </div>
        </div>`;
    } else if (st.phase === 'final_choice') {
      centerHtml = `
        <div class="banker-card">
          <div style="font-size:15px;font-weight:900;letter-spacing:.1em;color:var(--gold)">🔥 FINAL TWO BAGS REMAINING! 🔥</div>
          <h2 style="margin:8px 0 4px;font-size:32px">${esc(c.avatar)} ${esc(c.name)}: Keep or Swap?</h2>
          <p class="subtitle" style="margin:0 auto 14px">One of these two bags holds the top remaining prize!</p>
          <div class="final-bags-row">
            <button type="button" class="final-bag-big lucky" id="btn-keep" ${st.paused ? 'disabled' : ''}>
              <div style="font-size:48px">⭐</div>
              <div style="font-size:26px;font-weight:900;margin:4px 0">KEEP BAG #${st.luckyBagNumber}</div>
              <div style="font-size:14px;color:#fef08a">Stick with your original lucky bag</div>
            </button>
            <button type="button" class="final-bag-big" id="btn-swap" ${st.paused ? 'disabled' : ''}>
              <div style="font-size:48px">🔄</div>
              <div style="font-size:26px;font-weight:900;margin:4px 0">SWAP TO BAG #${st.otherFinalBagNumber}</div>
              <div style="font-size:14px;color:var(--dim)">Trade for the last bag on the table</div>
            </button>
          </div>
        </div>`;
    } else if (st.phase === 'finished') {
      const out = st.outcome || {};
      const verdict = out.type === 'deal'
        ? `Accepted the Banker's offer! (Lucky Bag #${st.luckyBagNumber} had ${fmt(out.luckyAmount)})`
        : out.type === 'swap'
          ? `Swapped to Bag #${out.swappedToNumber}! (Original Bag #${st.luckyBagNumber} had ${fmt(out.luckyAmount)})`
          : `Kept Lucky Bag #${st.luckyBagNumber} all the way to the end!`;
      centerHtml = `
        <div class="banker-card" style="margin-bottom:14px">
          <div style="font-size:15px;font-weight:900;letter-spacing:.1em;color:#86efac">🏆 GAME COMPLETE! 🏆</div>
          <h2 style="margin:6px 0 2px;font-size:30px">${esc(c.avatar)} ${esc(c.name)} WON</h2>
          <div class="banker-offer-amount">${fmt(out.wonAmount)}</div>
          <p class="subtitle" style="margin:0 auto 16px">${esc(verdict)}</p>
          <div class="decision-row">
            <button type="button" class="btn-primary" id="play-again-random" ${st.playerCount === 0 ? 'disabled' : ''}>🎲 New Contestant (Random)</button>
            <button type="button" class="btn-secondary" id="back-to-lobby">← Back to Lobby</button>
          </div>
        </div>
        ${bagsGridHtml(false)}`;
    }

    app.innerHTML = `
      <section class="stage">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:center">
          <span class="pill">🎙️ Hot Seat: <b>${esc(c.avatar)} ${esc(c.name)}</b></span>
          <span class="pill">${st.playerCount} in room</span>
        </div>
        <div class="arena">
          ${moneyBoardHtml('low')}
          <div style="display:flex;flex-direction:column;gap:14px;align-items:center;width:100%">
            ${centerHtml}
          </div>
          ${moneyBoardHtml('high')}
        </div>
      </section>`;

    app.querySelectorAll('[data-bag]').forEach((btn) => {
      btn.addEventListener('click', () => socket.emit('mb:pick_bag', { number: Number(btn.dataset.bag) }));
    });
    $('#btn-deal')?.addEventListener('click', () => socket.emit('mb:banker_decision', { decision: 'deal' }));
    $('#btn-open')?.addEventListener('click', () => socket.emit('mb:banker_decision', { decision: 'open' }));
    $('#override-btn')?.addEventListener('click', () => {
      const val = Number($('#override-input')?.value);
      if (val > 0) socket.emit('host:set_offer', { amount: val });
    });
    $('#btn-keep')?.addEventListener('click', () => socket.emit('mb:final_choice', { choice: 'keep' }));
    $('#btn-swap')?.addEventListener('click', () => socket.emit('mb:final_choice', { choice: 'swap' }));
    $('#play-again-random')?.addEventListener('click', () => socket.emit('host:pick_contestant', { playerId: 'random' }));
    $('#back-to-lobby')?.addEventListener('click', () => socket.emit('host:stop'));
  }

  function render() {
    if (!st) return;
    if (st.phase === 'lobby') renderLobby();
    else renderArena();
    updatePersistentQr();
    ensurePauseBanner();
  }

  // ------------------------------------------------------------ Top bar & Keys
  $('#pause-btn').addEventListener('click', () => socket.emit('host:pause', {}));
  $('#shooter-btn').addEventListener('click', () => socket.emit('host:trigger_shooter'));
  $('#stop-btn').addEventListener('click', openStopModal);
  $('#mute-btn').addEventListener('click', () => {
    muted = !muted;
    $('#mute-btn').textContent = muted ? '🔇 Muted' : '🔊 Sound On';
    if (muted && activeAudio) { try { activeAudio.pause(); } catch {} }
  });
  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) return;
    if (e.key === 'p' || e.key === 'P') socket.emit('host:pause', {});
  });

  // ------------------------------------------------------------ Socket Events
  socket.on('connect', () => socket.emit('host:register'));
  socket.on('mb:state', (next) => {
    const prevPhase = st?.phase;
    st = next;
    render();
    if (prevPhase !== 'finished' && st.phase === 'finished') {
      sfxWin();
      confetti(5500);
    }
  });
  socket.on('mb:announce', ({ type, text }) => {
    if (type === 'banker_call') sfxPhone();
    else if (type === 'open_low') sfxGood();
    else if (type === 'open_high') sfxOuch();
    else if (type === 'deal_win' || type === 'final_win') sfxWin();
    speak(text);
  });
  socket.on('host:reaction', spawnFloat);
  socket.on('mb:shooter_drop', showShooterPopup);

  fetchQr();
  setInterval(fetchQr, 15000);
})();
