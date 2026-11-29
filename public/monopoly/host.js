import { FlashPolyScene3D } from '/monopoly/scene3d.js';

(() => {
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const floatsEl = $('#floats');
  const worldFloatsEl = $('#world-floats');
  const confettiCanvas = $('#confetti');
  const socket = io('/monopoly');

  let st = null;
  let qrInfo = null;
  let muted = false;
  let activeAudio = null;
  let shooterHideTimer = 0;
  let cardHideTimer = 0;
  let scene3d = null;
  let mountedPhaseKind = null; // 'lobby' | 'arena'
  let lastSeenActionSeq = -1;
  let hopCounter = 0;
  const prevCashByPlayer = new Map();

  const CAM_LABELS = {
    dynamic: '🎥 Cam: Director (C)',
    angled: '📐 Cam: 3D Tabletop (C)',
    isometric: '💎 Cam: Isometric (C)',
    topdown: '🗺️ Cam: Overhead (C)',
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (amt) => `R${(Number(amt) || 0).toLocaleString('en-US')}`;
  const DICE_FACE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

  // ------------------------------------------------------------ Sound & Neural TTS
  let actx = null;
  function tone(freq, at, dur, type = 'sine', vol = 0.13) {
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
      g.gain.linearRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination);
      o.start(t);
      o.stop(t + dur + 0.05);
    } catch {}
  }

  const sfxDiceRoll = () => {
    [0, 0.08, 0.17, 0.28, 0.44, 0.64, 0.80].forEach((at, i) => {
      tone(190 + (i % 3) * 65 + Math.random() * 40, at, 0.055, 'triangle', 0.10 - i * 0.008);
    });
  };
  const sfxHop = (idx = 0) => tone(320 + (idx % 12) * 28, 0, 0.075, 'sine', 0.09);
  const sfxDoubles = () => { [523, 659, 784].forEach((f, i) => tone(f, i * 0.07, 0.22, 'triangle', 0.14)); };
  const sfxCardFlip = () => { tone(440, 0, 0.08, 'sine', 0.11); tone(660, 0.07, 0.18, 'triangle', 0.13); };
  const sfxBuild = () => { [392, 494, 587, 784].forEach((f, i) => tone(f, i * 0.065, 0.22, 'triangle', 0.14)); };
  const sfxCash = () => { tone(587, 0, 0.1); tone(880, 0.09, 0.22, 'triangle', 0.15); };
  const sfxJail = () => { tone(220, 0, 0.25, 'sawtooth', 0.1); tone(147, 0.2, 0.4, 'sawtooth', 0.11); };
  const sfxWin = () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.1, 0.35, 'triangle', 0.17)); };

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

  // ------------------------------------------------------------ Confetti & Emoji Floats
  function confetti(durationMs = 4500) {
    const ctx = confettiCanvas.getContext('2d');
    confettiCanvas.width = innerWidth;
    confettiCanvas.height = innerHeight;
    const colors = ['#ffd60a', '#22c55e', '#38bdf8', '#f59e0b', '#ec4899', '#ffffff'];
    const parts = Array.from({ length: 140 }, () => ({
      x: Math.random() * innerWidth,
      y: -20 - Math.random() * innerHeight * 0.4,
      vx: (Math.random() - 0.5) * 4.2,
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
        p.x += p.vx; p.y += p.vy; p.rot += p.vr;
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

  function spawnSpaceCallout(spaceId, text, toneName = 'gold') {
    if (!scene3d || !worldFloatsEl) return;
    const pt = scene3d.spaceToScreen(spaceId);
    const el = document.createElement('div');
    el.className = `space-callout tone-${toneName}`;
    el.textContent = text;
    el.style.left = `${Math.max(90, Math.min(window.innerWidth - 120, pt.x))}px`;
    el.style.top = `${Math.max(80, Math.min(window.innerHeight - 80, pt.y))}px`;
    worldFloatsEl.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  // ------------------------------------------------------------ 3D Card Flip Showcase
  function show3DCardReveal(card, playerName) {
    if (!card) return;
    sfxCardFlip();
    const host = $('#card-showcase-slot');
    if (!host) return;
    if (cardHideTimer) clearTimeout(cardHideTimer);
    const isChance = card.deckType === 'chance' || /chance/i.test(card.deck);
    const deckBadge = isChance ? '❓ CHANCE CARD' : '🔥 BRAAI CHEST';
    const deckTheme = isChance ? 'chance-theme' : 'chest-theme';

    host.innerHTML = `
      <div class="card3d-stage" id="card3d-dismiss" title="Click to dismiss">
        <div class="card3d-inner">
          <div class="card3d-face card3d-back ${deckTheme}">
            <div class="card3d-emblem">${isChance ? '❓' : '🔥'}</div>
            <div class="card3d-deckname">${esc(card.deck || 'CARD')}</div>
          </div>
          <div class="card3d-face card3d-front ${deckTheme}">
            <div class="card3d-kicker">${deckBadge} · ${esc(playerName || '')}</div>
            <div class="card3d-emblem-sm">${isChance ? '🎲' : '🥩'}</div>
            <div class="card3d-body">${esc(card.text)}</div>
            <div class="card3d-foot">SOUTH AFRICAN PARTY EDITION</div>
          </div>
        </div>
      </div>`;
    const inner = host.querySelector('.card3d-inner');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => inner?.classList.add('flipped'));
    });
    $('#card3d-dismiss')?.addEventListener('click', () => { host.innerHTML = ''; });
    cardHideTimer = setTimeout(() => {
      const stage = host.querySelector('.card3d-stage');
      if (stage) {
        stage.classList.add('outro');
        setTimeout(() => { if (host.contains(stage)) host.innerHTML = ''; }, 420);
      }
    }, 4200);
  }

  // ------------------------------------------------------------ QR + Pause + Shooter + Stop
  function fetchQr() {
    fetch('/api/monopoly/qr', { cache: 'no-store' })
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
      <div class="pqr-eyebrow">📱 SCAN TO JOIN / REJOIN</div>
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
      const u = $('#pqr-url');
      if (u) u.textContent = (qrInfo.url || '').replace(/^https?:\/\//, '');
    }
    const c = $('#pqr-count');
    if (c) c.textContent = `${st?.playerCount ?? 0} online`;
    if (scene3d) setTimeout(() => scene3d?.resize(), 220);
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
      pbtn.disabled = !st || st.phase !== 'playing';
    }
    const cbtn = $('#cam-btn');
    if (cbtn) {
      cbtn.style.display = st && st.phase !== 'lobby' ? 'inline-flex' : 'none';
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
      <div class="modal-card pop-3d">
        <div style="font-size:13px;font-weight:900;color:#fde68a">🚨 SURPRISE SPOT PRIZE! 🚨</div>
        <div style="font-size:52px;margin:6px 0">🥃</div>
        <h2 style="color:var(--gold);margin:4px 0">FREE SHOOTER WINNER!</h2>
        <div style="font-size:26px;font-weight:900;margin:8px 0">${esc(drop.winnerAvatar || '🎉')} ${esc(drop.winnerName)}</div>
        <div style="font-size:18px;color:#86efac;font-weight:800">${esc(drop.prizeLabel)}</div>
        <div style="margin:10px 0;font-family:ui-monospace,Consolas,monospace;font-size:16px;color:var(--gold)">BAR TICKET · <b>#${esc(drop.claimCode)}</b></div>
        <button type="button" class="btn-primary" id="shooter-close">Awesome! Continue →</button>
      </div>`;
    modal.classList.remove('hidden');
    $('#shooter-close').addEventListener('click', () => modal.classList.add('hidden'));
    sfxWin();
    confetti(4200);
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
        <div class="modal-card pop-3d">
          <div style="font-size:44px">⏹</div>
          <h2 style="color:var(--gold);margin:6px 0">Stop FlashPoly?</h2>
          <p class="subtitle" style="font-size:15px">End the current board game and return to the lobby or Main Menu.</p>
          <div class="modal-actions">
            <button type="button" class="btn-red" id="stop-menu">⏹ Stop &amp; Main Menu</button>
            <button type="button" class="btn-primary" id="stop-lobby">🔄 Stop &amp; Back to Lobby</button>
            <button type="button" class="btn-secondary" id="stop-cancel">Keep Playing</button>
          </div>
        </div>`;
      document.body.appendChild(modal);
      $('#stop-cancel').addEventListener('click', () => modal.classList.add('hidden'));
      $('#stop-lobby').addEventListener('click', () => socket.emit('host:stop', {}, () => modal.classList.add('hidden')));
      $('#stop-menu').addEventListener('click', () => socket.emit('host:stop', {}, () => { window.location.href = '/platform'; }));
    }
    modal.classList.remove('hidden');
  }

  // ------------------------------------------------------------ Lobby View
  function destroyScene3D() {
    if (scene3d) {
      scene3d.dispose();
      scene3d = null;
    }
  }

  function renderLobby() {
    destroyScene3D();
    mountedPhaseKind = 'lobby';
    prevCashByPlayer.clear();

    const modes = (st.modes || []).map((m) =>
      `<button type="button" class="mode-btn ${st.modeId === m.id ? 'active' : ''}" data-mode="${esc(m.id)}">${esc(m.name)}</button>`
    ).join('');
    const chips = (st.players || []).map((p) =>
      `<div class="chip chip-3d" style="border-color:${p.color};--accent:${p.color}"><span class="chip-avatar">${p.icon}</span> ${esc(p.name)}</div>`
    ).join('') || `<p class="subtitle" style="font-size:15px">Waiting for at least 2 players to scan the QR code…</p>`;

    app.innerHTML = `
      <section class="lobby-wrap">
        <div class="lobby-hero-badge">
          <div class="hero-die hero-die-a">⚄</div>
          <div class="hero-crown">🎩</div>
          <div class="hero-die hero-die-b">⚅</div>
        </div>
        <h1 class="title-xl">FlashPoly 3D · South Africa</h1>
        <p class="subtitle">24-Space 3D Tabletop Party Edition — Camps Bay, V&amp;A Waterfront, Kruger Park, Gautrain &amp; Braai Chest!</p>
        <div class="lobby-grid">
          <div class="panel qr-box glass-panel">
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold);margin-bottom:10px">SCAN WITH PHONE TO JOIN (2–8 PLAYERS)</div>
            ${qrInfo?.qr ? `<img src="${qrInfo.qr}" alt="Join QR">` : '<div style="height:230px;display:grid;place-items:center">Loading QR…</div>'}
            <div class="join-url">${esc((qrInfo?.url || '').replace(/^https?:\/\//, ''))}</div>
            <p style="font-size:13px;color:var(--dim);margin:8px 0 0">Roll 3D dice, collect SA Title Deeds &amp; build 3D hotels straight from your phone!</p>
          </div>
          <div class="panel glass-panel">
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold)">1. GAME LENGTH</div>
            <div class="mode-row">${modes}</div>
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold)">2. PLAYERS IN LOBBY (${st.players.length} / 8)</div>
            <div class="chips">${chips}</div>
            <button type="button" class="btn-primary btn-glow" id="start-btn" ${st.players.length < 2 ? 'disabled' : ''}>🎲 Launch 3D Board (${st.players.length} players)</button>
            <p style="font-size:13px;color:var(--dim);margin:12px 0 0">Every player starts with <b>R1,500</b>. Complete any 2-card colour set to drop 3D houses &amp; luxury hotels onto the board!</p>
          </div>
        </div>
      </section>`;

    app.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => socket.emit('host:set_mode', { modeId: btn.dataset.mode }));
    });
    $('#start-btn')?.addEventListener('click', () => socket.emit('host:start'));
  }

  // ------------------------------------------------------------ Persistent 3D Playing Arena
  function ensureArenaMounted() {
    if (mountedPhaseKind === 'arena' && scene3d) return;
    mountedPhaseKind = 'arena';

    app.innerHTML = `
      <section class="play-layout play-layout-3d">
        <div class="board-stage-wrap">
          <div id="board-3d-canvas" class="board-3d-canvas" title="Drag to orbit · Double-click to reset angle"></div>
          <div class="stage-hud-top">
            <span class="pill gold" id="hud-round">Round 1</span>
            <span class="pill pot-pill" id="hud-pot">🅿️ Free Parking Pot: <b>R100</b></span>
            <span class="pill cam-hint">🖱 Drag board to orbit · Double-click reset</span>
          </div>
          <div id="deed-spotlight-slot" class="deed-spotlight-slot"></div>
          <div id="card-showcase-slot" class="card-showcase-slot"></div>
          <div id="winner-overlay-slot" class="winner-overlay-slot"></div>
          <div id="turn-dock" class="turn-dock"></div>
        </div>
        <aside class="sidebar">
          <div class="panel glass-panel">
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold);margin-bottom:10px">🏆 TYCOON STANDINGS</div>
            <div id="standings-list"></div>
          </div>
          <div class="panel glass-panel">
            <div style="font-size:12px;font-weight:900;letter-spacing:.1em;color:var(--gold);margin-bottom:8px">⚡ LIVE GAME FEED</div>
            <div class="feed-list" id="feed-list"></div>
          </div>
        </aside>
      </section>`;

    const canvasHost = $('#board-3d-canvas');
    scene3d = new FlashPolyScene3D(canvasHost, {
      onEventBeat(ev) {
        if (ev.kind === 'pawn_step') {
          sfxHop(hopCounter++);
        } else if (ev.kind === 'dice_settled') {
          if (ev.isDouble) sfxDoubles();
        } else if (ev.kind === 'card_drawn') {
          show3DCardReveal(ev.card, ev.playerName);
        } else if (ev.kind === 'float_space') {
          spawnSpaceCallout(ev.spaceId, ev.text, ev.tone);
        }
      },
    });
    $('#cam-btn').textContent = CAM_LABELS[scene3d.cameraMode];
  }

  function buildDeedSpotlightHtml(sp) {
    if (!sp || st.turnStage !== 'decide_buy') return '';
    const isStation = sp.type === 'station';
    const headerBg = sp.color || '#475569';
    const rents = sp.rents || [];
    const rentRows = isStation
      ? `<div class="deed-row"><span>1 Station Owned</span><b>${fmt(rents[0] || 50)}</b></div>
         <div class="deed-row"><span>Both SA Stations</span><b>${fmt(rents[1] || 125)}</b></div>`
      : `<div class="deed-row"><span>Base Rent</span><b>${fmt(rents[0] || 10)}</b></div>
         <div class="deed-row"><span>Full Set (2×)</span><b>${fmt((rents[0] || 10) * 2)}</b></div>
         <div class="deed-row"><span>🏠 1 House</span><b>${fmt(rents[1] || 35)}</b></div>
         <div class="deed-row"><span>🏠🏠 2 Houses</span><b>${fmt(rents[2] || 85)}</b></div>
         <div class="deed-row highlight"><span>🏨 Luxury Hotel</span><b>${fmt(rents[3] || 170)}</b></div>`;

    return `
      <div class="deed-card-3d">
        <div class="deed-header" style="background:${headerBg}">
          <div class="deed-eyebrow">${isStation ? 'SA TRANSIT DEED' : 'TITLE DEED'}</div>
          <div class="deed-title">${esc(sp.name)}</div>
        </div>
        <div class="deed-body">
          <div class="deed-price-tag">Purchase Price · <b>${fmt(sp.price)}</b></div>
          <div class="deed-rents">${rentRows}</div>
          ${sp.houseCost ? `<div class="deed-foot">🔨 Upgrade Cost: ${fmt(sp.houseCost)} each</div>` : ''}
        </div>
      </div>`;
  }

  function updateArenaHUD() {
    if (!st) return;
    const cur = st.players.find((p) => p.id === st.currentPlayerId);

    // Top pills
    const roundEl = $('#hud-round');
    if (roundEl) roundEl.textContent = `Round ${st.roundNumber}${st.maxRounds ? ` / ${st.maxRounds}` : ''}`;
    const potEl = $('#hud-pot');
    if (potEl) potEl.innerHTML = `🅿️ Free Parking Pot: <b>${fmt(st.freeParkingPot)}</b>`;

    // Deed spotlight when deciding to buy
    const deedSlot = $('#deed-spotlight-slot');
    if (deedSlot) {
      deedSlot.innerHTML = st.phase === 'playing' && st.turnStage === 'decide_buy' && st.pendingSpace
        ? buildDeedSpotlightHtml(st.pendingSpace)
        : '';
    }

    // Winner celebration overlay
    const winSlot = $('#winner-overlay-slot');
    if (winSlot) {
      if (st.phase === 'finished' && st.winner) {
        winSlot.innerHTML = `
          <div class="winner-card-3d">
            <div style="font-size:52px">🏆</div>
            <div class="eyebrow-gold">CHAMPION OF SOUTH AFRICA</div>
            <h2 style="margin:4px 0;font-size:32px;color:var(--gold)">${st.winner.icon} ${esc(st.winner.name)} WINS!</h2>
            <div class="pill gold" style="font-size:16px;padding:7px 16px">Total Net Worth: ${fmt(st.winner.netWorth)}</div>
            <div style="margin-top:14px">
              <button type="button" class="btn-primary btn-glow" id="new-game">🔄 Back to Lobby</button>
            </div>
          </div>`;
        $('#new-game')?.addEventListener('click', () => socket.emit('host:stop'));
      } else {
        winSlot.innerHTML = '';
      }
    }

    // Bottom Turn Command Dock
    const dock = $('#turn-dock');
    if (dock) {
      if (st.phase === 'playing' && cur) {
        const diceBadge = st.lastDice
          ? `<div class="dock-dice">
               <span class="mini-die">${DICE_FACE[st.lastDice[0]] || st.lastDice[0]}</span>
               <span class="mini-die">${DICE_FACE[st.lastDice[1]] || st.lastDice[1]}</span>
               <span class="pill gold">${st.lastDice[0] + st.lastDice[1]}${st.lastDice[0] === st.lastDice[1] ? ' · DOUBLES!' : ''}</span>
             </div>`
          : `<div class="dock-dice"><span class="pill">Ready to roll</span></div>`;

        let btns = '';
        if (st.turnStage === 'roll') {
          btns = `
            ${cur.inJail && cur.cash >= 50 ? `<button type="button" class="btn-secondary" id="h-bail" ${st.paused ? 'disabled' : ''}>🔓 Pay R50 Bail</button>` : ''}
            <button type="button" class="btn-primary btn-glow" id="h-roll" ${st.paused ? 'disabled' : ''}>🎲 Roll 3D Dice for ${esc(cur.name)}</button>`;
        } else if (st.turnStage === 'decide_buy' && st.pendingSpace) {
          btns = `
            <button type="button" class="btn-green" id="h-buy" ${st.paused ? 'disabled' : ''}>🏠 Buy ${esc(st.pendingSpace.name)} (${fmt(st.pendingSpace.price)})</button>
            <button type="button" class="btn-secondary" id="h-pass" ${st.paused ? 'disabled' : ''}>⏭ Pass</button>`;
        } else {
          btns = `<button type="button" class="btn-primary" id="h-end" ${st.paused ? 'disabled' : ''}>✅ End Turn → Next Player</button>`;
        }

        const buildBtns = (st.buildable || []).map((b) =>
          `<button type="button" class="tb-btn shooter" data-build="${b.id}">🔨 ${b.nextLevel === 3 ? 'Hotel' : 'House'} on ${esc(b.name)} (${fmt(b.cost)})</button>`
        ).join('');

        dock.innerHTML = `
          <div class="dock-player">
            <span class="tok-badge tok-lg" style="background:${cur.color}">${cur.icon}</span>
            <div style="text-align:left">
              <div style="font-size:17px;font-weight:900">${esc(cur.name)}'s Turn ${cur.inJail ? '<span class="jail-pill">🚔 IN JAIL</span>' : ''}</div>
              <div style="font-size:12px;color:var(--dim)">Cash: <b style="color:var(--gold)">${fmt(cur.cash)}</b> · At: <b>${esc(st.board[cur.position]?.name || 'GO')}</b></div>
            </div>
          </div>
          ${diceBadge}
          <div class="dock-actions">
            ${btns}
            ${buildBtns}
            <button type="button" class="tb-btn" id="h-skip" title="Skip current player's turn">⏭ Skip</button>
          </div>`;

        $('#h-roll')?.addEventListener('click', () => socket.emit('mp:roll'));
        $('#h-bail')?.addEventListener('click', () => socket.emit('mp:pay_bail'));
        $('#h-buy')?.addEventListener('click', () => socket.emit('mp:buy_decision', { buy: true }));
        $('#h-pass')?.addEventListener('click', () => socket.emit('mp:buy_decision', { buy: false }));
        $('#h-end')?.addEventListener('click', () => socket.emit('mp:end_turn'));
        $('#h-skip')?.addEventListener('click', () => socket.emit('host:skip_turn'));
        dock.querySelectorAll('[data-build]').forEach((btn) => {
          btn.addEventListener('click', () => socket.emit('mp:build', { spaceId: Number(btn.dataset.build) }));
        });
      } else {
        dock.innerHTML = '';
      }
    }

    // Standings Sidebar with owned colour-dot indicators & cash delta flash
    const standingsEl = $('#standings-list');
    if (standingsEl) {
      const sortedPlayers = [...st.players].sort((a, b) => b.netWorth - a.netWorth);
      standingsEl.innerHTML = sortedPlayers.map((p, rankIdx) => {
        const prevCash = prevCashByPlayer.get(p.id);
        const delta = prevCash !== undefined ? p.cash - prevCash : 0;
        prevCashByPlayer.set(p.id, p.cash);
        const deltaBadge = delta !== 0
          ? `<span class="cash-delta ${delta > 0 ? 'gain' : 'loss'}">${delta > 0 ? `+${fmt(delta)}` : `-${fmt(Math.abs(delta))}`}</span>`
          : '';
        const ownedDeeds = st.board.filter((sp) => sp.ownerId === p.id);
        const dots = ownedDeeds.map((d) =>
          `<span class="mini-deed-dot" style="background:${d.color || '#64748b'}" title="${esc(d.name)}"></span>`
        ).join('');
        return `
          <div class="player-row ${p.id === st.currentPlayerId ? 'active' : ''} ${p.bankrupt ? 'bankrupt' : ''}">
            <div style="display:flex;align-items:center;gap:9px;min-width:0">
              <span class="rank-num">${rankIdx + 1}</span>
              <span class="tok-badge" style="background:${p.color}">${p.icon}</span>
              <div style="min-width:0">
                <div style="font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)} ${p.inJail ? '🚔' : ''}</div>
                <div style="font-size:11px;color:var(--dim)">Net: ${fmt(p.netWorth)}</div>
                ${dots ? `<div class="mini-deed-row">${dots}</div>` : ''}
              </div>
            </div>
            <div style="text-align:right">
              ${deltaBadge}
              <div style="font-weight:900;font-size:18px;color:var(--gold)">${fmt(p.cash)}</div>
            </div>
          </div>`;
      }).join('');
    }

    // Live Feed
    const feedEl = $('#feed-list');
    if (feedEl) {
      feedEl.innerHTML = (st.eventLog || []).map((e) => `<div class="feed-item">${esc(e.text)}</div>`).join('');
    }
  }

  function handleIncomingAction(act) {
    if (!act || typeof act.seq !== 'number') return;
    if (lastSeenActionSeq === -1) {
      // Initial connection snapshot — don't replay historical action
      lastSeenActionSeq = act.seq;
      return;
    }
    if (act.seq <= lastSeenActionSeq) return;
    lastSeenActionSeq = act.seq;

    ensureArenaMounted();
    if (act.type === 'roll') {
      hopCounter = 0;
      sfxDiceRoll();
    } else if (act.type === 'build') {
      sfxBuild();
    } else if (act.type === 'buy') {
      sfxCash();
    }
    scene3d?.playAction(act);
  }

  function render() {
    if (!st) return;
    if (st.phase === 'lobby') {
      renderLobby();
    } else {
      ensureArenaMounted();
      if (st.lastAction) handleIncomingAction(st.lastAction);
      scene3d?.syncState(st);
      updateArenaHUD();
    }
    updatePersistentQr();
    ensurePauseBanner();
  }

  // ------------------------------------------------------------ Topbar & Shortcuts
  $('#cam-btn').addEventListener('click', () => {
    if (!scene3d) return;
    const mode = scene3d.cycleCameraMode();
    $('#cam-btn').textContent = CAM_LABELS[mode] || CAM_LABELS.dynamic;
  });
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
    if ((e.key === 'c' || e.key === 'C') && scene3d) {
      const mode = scene3d.cycleCameraMode();
      $('#cam-btn').textContent = CAM_LABELS[mode] || CAM_LABELS.dynamic;
    }
  });

  // ------------------------------------------------------------ Sockets
  socket.on('connect', () => socket.emit('host:register'));

  socket.on('mp:action', (act) => {
    if (st && st.phase !== 'lobby') {
      if (lastSeenActionSeq === -1) lastSeenActionSeq = act.seq - 1;
      handleIncomingAction(act);
    }
  });

  socket.on('mp:state', (next) => {
    const prevPhase = st?.phase;
    if (lastSeenActionSeq === -1) {
      lastSeenActionSeq = next?.lastAction?.seq ?? 0;
    }
    st = next;
    render();
    if (prevPhase !== 'finished' && st.phase === 'finished') {
      sfxWin();
      confetti(6000);
    }
  });

  socket.on('mp:announce', ({ type, text }) => {
    if (type === 'jail' || type === 'bankrupt') sfxJail();
    else if (type === 'jackpot' || type === 'win') sfxWin();
    else if (type !== 'build') sfxCash();
    speak(text);
  });

  socket.on('host:reaction', spawnFloat);
  socket.on('mp:shooter_drop', showShooterPopup);

  fetchQr();
  setInterval(fetchQr, 15000);
})();
