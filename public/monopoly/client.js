(() => {
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const socket = io('/monopoly');

  const REACTIONS = [
    { key: 'thumbsup', glyph: '👍' },
    { key: 'heart', glyph: '❤️' },
    { key: 'laugh', glyph: '😂' },
    { key: 'fire', glyph: '🔥' },
    { key: 'beer', glyph: '🍺' },
    { key: 'party', glyph: '🎉' },
    { key: 'mindblown', glyph: '🤯' },
    { key: 'clown', glyph: '🤡' },
    { key: 'poop', glyph: '💩' },
    { key: 'middlefinger', glyph: '🖕' },
  ];

  // Exact CSS 3D cube face transforms with isometric 3D bevel tilt so 3 cube sides are visible!
  const CUBE_ROT = {
    1: 'rotateX(-16deg) rotateY(20deg) rotateX(0deg) rotateY(0deg)',
    2: 'rotateX(-16deg) rotateY(20deg) rotateX(0deg) rotateY(-90deg)',
    3: 'rotateX(-16deg) rotateY(20deg) rotateX(-90deg) rotateY(0deg)',
    4: 'rotateX(-16deg) rotateY(20deg) rotateX(90deg) rotateY(0deg)',
    5: 'rotateX(-16deg) rotateY(20deg) rotateX(0deg) rotateY(90deg)',
    6: 'rotateX(-16deg) rotateY(20deg) rotateX(180deg) rotateY(0deg)',
  };

  let me = null;
  let st = null;
  let myShooterTickets = [];
  let inspectedDeedId = null;
  let lastSeenActionSeq = -1;
  let prevCash = null;
  let lastCashDelta = 0;
  let cashDeltaTimer = 0;
  let wasMyTurn = false;
  let rollingAnimUntil = 0;
  let lastShakeAt = 0;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (amt) => `R${(Number(amt) || 0).toLocaleString('en-US')}`;

  function vibrate(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch {}
  }

  function savedName() { try { return localStorage.getItem('flashtap_name') || ''; } catch { return ''; } }
  function savedToken() { try { return localStorage.getItem('mp_token') || ''; } catch { return ''; } }
  function saveIdentity(name, token) {
    try {
      localStorage.setItem('flashtap_name', name);
      if (token) localStorage.setItem('mp_token', token);
    } catch {}
  }

  function pipsHtml(v) {
    return `<div class="pip-grid pip-${v}">${'<i></i>'.repeat(v)}</div>`;
  }

  function dieCubeHtml(id, val = 6, spinning = false) {
    const rot = spinning
      ? `rotateX(${720 + val * 90}deg) rotateY(${540 + val * 90}deg) rotateZ(360deg)`
      : (CUBE_ROT[val] || CUBE_ROT[1]);
    return `
      <div class="phone-die-scene">
        <div class="phone-die-cube ${spinning ? 'tumbling' : ''}" id="${id}" style="transform:${rot}">
          <div class="p-face pf-1">${pipsHtml(1)}</div>
          <div class="p-face pf-2">${pipsHtml(2)}</div>
          <div class="p-face pf-3">${pipsHtml(3)}</div>
          <div class="p-face pf-4">${pipsHtml(4)}</div>
          <div class="p-face pf-5">${pipsHtml(5)}</div>
          <div class="p-face pf-6">${pipsHtml(6)}</div>
        </div>
      </div>`;
  }

  function renderReactionDock() {
    let dock = $('#reaction-dock');
    if (!me) {
      if (dock) dock.remove();
      return;
    }
    if (!dock) {
      dock = document.createElement('div');
      dock.id = 'reaction-dock';
      dock.className = 'reaction-dock';
      dock.innerHTML = `<div class="reaction-grid">${REACTIONS.map((r) => `<button type="button" class="rx-btn" data-rx="${r.key}">${r.glyph}</button>`).join('')}</div>`;
      document.body.appendChild(dock);
      dock.querySelectorAll('[data-rx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          vibrate(15);
          socket.emit('player:reaction', { emoji: btn.dataset.rx });
        });
      });
    }
  }

  function renderVoucherBar() {
    let bar = $('#shooter-voucher-bar');
    if (!me || !myShooterTickets.length) {
      if (bar) bar.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement('button');
      bar.type = 'button';
      bar.id = 'shooter-voucher-bar';
      bar.className = 'shooter-voucher-bar';
      bar.addEventListener('click', () => {
        const latest = myShooterTickets[myShooterTickets.length - 1];
        if (latest) showShooterModal(latest, true);
      });
      document.body.prepend(bar);
    }
    bar.textContent = `🥃 Free Shooter Won (${myShooterTickets.map((t) => `#${t.claimCode}`).join(', ')}) — tap to show bar`;
  }

  function showShooterModal(drop, isWinner) {
    let modal = $('#mp-shooter-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'mp-shooter-modal';
      modal.className = 'modal-overlay';
      document.body.appendChild(modal);
    }
    modal.classList.remove('hidden');
    modal.innerHTML = isWinner
      ? `<div class="modal-card pop-3d">
          <div style="font-size:13px;font-weight:900;color:#fde68a">🚨 SURPRISE WINNER! 🚨</div>
          <div style="font-size:48px;margin:6px 0">🥃🎉</div>
          <h2 style="color:var(--gold)">YOU WON A FREE SHOOTER!</h2>
          <div style="font-size:20px;font-weight:900;margin:6px 0">${esc(drop.prizeLabel)}</div>
          <div style="font-family:ui-monospace,Consolas,monospace;font-size:18px;color:var(--gold);margin:10px 0">SHOW AT BAR · <b>#${esc(drop.claimCode)}</b></div>
          <button type="button" class="btn-primary" id="sm-close">Cheers! Got it 🥃</button>
        </div>`
      : `<div class="modal-card pop-3d">
          <div style="font-size:13px;font-weight:900;color:#fde68a">🚨 SURPRISE SHOOTER DROP! 🥃</div>
          <div style="font-size:44px;margin:6px 0">🥃</div>
          <h2 style="color:var(--gold)">${esc(drop.winnerAvatar || '🎉')} ${esc(drop.winnerName)}</h2>
          <p class="subtitle" style="font-size:15px">just won a <b>${esc(drop.prizeLabel)}</b>!</p>
          <button type="button" class="btn-primary" id="sm-close">Nice! ⚡</button>
        </div>`;
    $('#sm-close').addEventListener('click', () => modal.classList.add('hidden'));
  }

  function showDeedInspectModal(sp) {
    if (!sp) return;
    inspectedDeedId = sp.id;
    let modal = $('#deed-inspect-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'deed-inspect-modal';
      modal.className = 'modal-overlay';
      document.body.appendChild(modal);
    }
    const isStation = sp.type === 'station';
    const rents = sp.rents || [];
    const canBuild = st?.isMyTurn && (st.buildable || []).some((b) => b.id === sp.id);
    const rentHtml = isStation
      ? `<div class="deed-row"><span>1 Station</span><b>${fmt(rents[0] || 50)}</b></div>
         <div class="deed-row ${sp.currentRent === rents[1] ? 'highlight' : ''}"><span>2 Stations</span><b>${fmt(rents[1] || 125)}</b></div>`
      : `<div class="deed-row ${sp.level === 0 && !sp.monopoly ? 'highlight' : ''}"><span>Base Rent</span><b>${fmt(rents[0] || 10)}</b></div>
         <div class="deed-row ${sp.level === 0 && sp.monopoly ? 'highlight' : ''}"><span>Full Set (2×)</span><b>${fmt((rents[0] || 10) * 2)}</b></div>
         <div class="deed-row ${sp.level === 1 ? 'highlight' : ''}"><span>🏠 1 House</span><b>${fmt(rents[1] || 35)}</b></div>
         <div class="deed-row ${sp.level === 2 ? 'highlight' : ''}"><span>🏠🏠 2 Houses</span><b>${fmt(rents[2] || 85)}</b></div>
         <div class="deed-row ${sp.level === 3 ? 'highlight' : ''}"><span>🏨 Hotel</span><b>${fmt(rents[3] || 170)}</b></div>`;

    modal.classList.remove('hidden');
    modal.innerHTML = `
      <div class="deed-card-3d phone-deed-modal">
        <div class="deed-header" style="background:${sp.color || '#475569'}">
          <div class="deed-eyebrow">${isStation ? 'SA TRANSIT DEED' : 'SOUTH AFRICAN TITLE DEED'}</div>
          <div class="deed-title">${esc(sp.name)}</div>
        </div>
        <div class="deed-body">
          <div class="deed-price-tag">Current Rent · <b>${fmt(sp.currentRent)}</b></div>
          <div class="deed-rents">${rentHtml}</div>
          ${sp.houseCost ? `<div class="deed-foot">🔨 Upgrade Cost: ${fmt(sp.houseCost)}</div>` : ''}
          <div style="display:flex;gap:8px;margin-top:12px">
            ${canBuild ? `<button type="button" class="btn-green" style="flex:1" id="dm-build">🔨 Upgrade (${fmt(sp.houseCost)})</button>` : ''}
            <button type="button" class="btn-secondary" style="flex:1" id="dm-close">Close</button>
          </div>
        </div>
      </div>`;
    $('#dm-close')?.addEventListener('click', () => { inspectedDeedId = null; modal.classList.add('hidden'); });
    $('#dm-build')?.addEventListener('click', () => {
      vibrate([25, 30, 40]);
      socket.emit('mp:build', { spaceId: sp.id });
      inspectedDeedId = null;
      modal.classList.add('hidden');
    });
  }

  function renderJoin() {
    app.innerHTML = `
      <div class="join-card glass-panel">
        <div class="lobby-hero-badge" style="margin-bottom:2px">
          <div class="hero-die hero-die-a">⚄</div>
          <div class="hero-crown">🎩</div>
          <div class="hero-die hero-die-b">⚅</div>
        </div>
        <h1 class="title-xl" style="font-size:32px">FlashPoly 3D</h1>
        <p class="subtitle" style="font-size:15px">Join the 3D South African board! Roll 3D dice, collect Camps Bay &amp; V&amp;A Waterfront deeds, and build hotels from your phone.</p>
        <input id="join-name" class="text-input" maxlength="16" placeholder="Your name" value="${esc(savedName())}" autocomplete="off">
        <button type="button" class="btn-primary btn-glow" id="join-btn">🎲 Join 3D Board</button>
      </div>`;
    const go = () => {
      const nm = $('#join-name').value.trim();
      if (!nm) return;
      vibrate(25);
      saveIdentity(nm, savedToken());
      socket.emit('player:join', { name: nm, token: savedToken() });
    };
    $('#join-btn').addEventListener('click', go);
    $('#join-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }

  function buildPhoneBuyDeedHtml(sp) {
    const isStation = sp.type === 'station';
    const rents = sp.rents || [];
    return `
      <div class="deed-card-3d phone-inline-deed">
        <div class="deed-header" style="background:${sp.color || '#475569'}">
          <div class="deed-eyebrow">${isStation ? 'UNOWNED STATION' : 'AVAILABLE TITLE DEED'}</div>
          <div class="deed-title">${esc(sp.name)}</div>
        </div>
        <div class="deed-body">
          <div class="deed-price-tag">Price · <b>${fmt(sp.price)}</b></div>
          <div class="deed-rents">
            <div class="deed-row"><span>Base Rent</span><b>${fmt(rents[0] || 10)}</b></div>
            ${!isStation ? `<div class="deed-row"><span>🏨 With Hotel</span><b>${fmt(rents[3] || 170)}</b></div>` : `<div class="deed-row"><span>Both Stations</span><b>${fmt(rents[1] || 125)}</b></div>`}
          </div>
        </div>
      </div>`;
  }

  function triggerRollFromPhone() {
    if (!st || !st.isMyTurn || st.turnStage !== 'roll' || st.paused) return;
    if (performance.now() < rollingAnimUntil) return;
    vibrate([30, 25, 50]);
    // Kick off immediate local spin feedback before server response arrives
    $('#pdie-1')?.classList.add('tumbling');
    $('#pdie-2')?.classList.add('tumbling');
    socket.emit('mp:roll');
  }

  function render() {
    if (!me) {
      renderJoin();
      renderReactionDock();
      renderVoucherBar();
      return;
    }
    if (!st) {
      app.innerHTML = `<div class="join-card glass-panel"><div style="font-size:42px">🎩</div><p>Connecting to 3D board…</p></div>`;
      return;
    }

    const pausedHtml = st.paused ? `<div class="pill gold" style="justify-content:center">⏸ Game paused by host</div>` : '';
    const myRow = st.players.find((p) => p.id === me.id);

    // Track cash delta for floating badge
    if (myRow) {
      if (prevCash !== null && myRow.cash !== prevCash) {
        lastCashDelta = myRow.cash - prevCash;
        if (cashDeltaTimer) clearTimeout(cashDeltaTimer);
        cashDeltaTimer = setTimeout(() => { lastCashDelta = 0; render(); }, 2800);
      }
      prevCash = myRow.cash;
    }

    // Haptic nudge when it becomes your turn!
    if (st.isMyTurn && !wasMyTurn && st.phase === 'playing') {
      vibrate([45, 40, 75]);
    }
    wasMyTurn = !!st.isMyTurn;

    if (st.phase === 'lobby') {
      prevCash = null;
      app.innerHTML = `
        <div class="join-card glass-panel">
          <div class="pawn-token-preview" style="--pcol:${me.color}">${me.icon}</div>
          <h2 style="margin:0">You're in, ${esc(me.name)}!</h2>
          <p class="subtitle" style="font-size:15px">Look up at the TV — waiting for the host to launch <b>FlashPoly 3D South Africa</b>…</p>
          <div class="pill gold" style="margin:0 auto">${st.players.length} player${st.players.length === 1 ? '' : 's'} in lobby</div>
        </div>`;
    } else if (st.phase === 'finished') {
      app.innerHTML = `
        <div class="join-card glass-panel">
          <div style="font-size:54px">🏆</div>
          <h2 style="margin:0;color:var(--gold)">${st.winner?.icon || ''} ${esc(st.winner?.name || 'Winner')} Wins!</h2>
          <div class="pill gold" style="margin:0 auto">Net Worth: ${fmt(st.winner?.netWorth || 0)}</div>
          ${myRow ? `<p class="subtitle" style="font-size:15px">Your Final Net Worth: <b>${fmt(myRow.netWorth)}</b></p>` : ''}
        </div>`;
    } else {
      const mySpace = myRow ? st.board[myRow.position] : null;
      const myDeeds = st.board.filter((sp) => sp.ownerId === me.id);
      const [d1, d2] = st.lastDice || [6, 6];
      const isTumbling = performance.now() < rollingAnimUntil;

      const dicePairHtml = `
        <div class="phone-dice-tray">
          ${dieCubeHtml('pdie-1', d1, isTumbling)}
          ${dieCubeHtml('pdie-2', d2, isTumbling)}
          ${st.lastDice && !isTumbling ? `<div class="phone-dice-sum">${d1 + d2}${d1 === d2 ? ' · DOUBLES!' : ''}</div>` : ''}
        </div>`;

      const deedsHtml = myDeeds.length
        ? `<div class="deed-wallet-grid">
            ${myDeeds.map((d) => {
              const bld = d.level === 3 ? '🏨' : d.level > 0 ? '🏠'.repeat(d.level) : (d.monopoly ? '★' : '');
              return `
                <button type="button" class="mini-deed-card" data-deed="${d.id}">
                  <span class="mdc-band" style="background:${d.color || '#475569'}">${bld}</span>
                  <span class="mdc-name">${esc(d.name)}</span>
                  <span class="mdc-rent">Rent ${fmt(d.currentRent)}</span>
                </button>`;
            }).join('')}
           </div>`
        : `<p class="subtitle" style="font-size:13px">No properties owned yet — roll &amp; claim South Africa!</p>`;

      let turnCard = '';
      if (st.isMyTurn && myRow && !myRow.bankrupt) {
        let btns = '';
        let extraCard = '';
        if (st.turnStage === 'roll') {
          btns = `
            ${myRow.inJail && myRow.cash >= 50 ? `<button type="button" class="btn-secondary" id="p-bail" ${st.paused ? 'disabled' : ''}>🔓 Pay R50 Bail</button>` : ''}
            <button type="button" class="btn-primary btn-glow" style="font-size:20px;padding:16px" id="p-roll" ${st.paused ? 'disabled' : ''}>🎲 TAP TO ROLL 3D DICE!</button>`;
        } else if (st.turnStage === 'decide_buy' && st.pendingSpace) {
          extraCard = buildPhoneBuyDeedHtml(st.pendingSpace);
          btns = `
            <button type="button" class="btn-green" style="font-size:18px;padding:15px" id="p-buy" ${st.paused ? 'disabled' : ''}>🏠 BUY ${esc(st.pendingSpace.name)} (${fmt(st.pendingSpace.price)})</button>
            <button type="button" class="btn-secondary" id="p-pass" ${st.paused ? 'disabled' : ''}>⏭ Pass</button>`;
        } else {
          btns = `<button type="button" class="btn-primary" style="font-size:18px;padding:15px" id="p-end" ${st.paused ? 'disabled' : ''}>✅ END TURN</button>`;
        }
        const buildHtml = (st.buildable || []).map((b) =>
          `<button type="button" class="btn-secondary" data-build="${b.id}">🔨 Build ${b.nextLevel === 3 ? '🏨 Hotel' : '🏠 House'} on ${esc(b.name)} (${fmt(b.cost)})</button>`
        ).join('');

        const drawnCardHtml = st.lastCard
          ? `<div class="phone-card-flip">🃏 <b>${esc(st.lastCard.deck)}:</b> ${esc(st.lastCard.text)}</div>`
          : '';

        turnCard = `
          <div class="panel glass-panel my-turn-panel">
            <div style="font-size:13px;font-weight:900;color:var(--gold);letter-spacing:.08em">⚡ IT'S YOUR TURN!</div>
            ${dicePairHtml}
            ${drawnCardHtml}
            ${extraCard}
            <div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">${btns}${buildHtml}</div>
          </div>`;
      } else {
        turnCard = `
          <div class="panel glass-panel" style="text-align:center">
            <div style="font-size:14px;font-weight:800;color:var(--dim)">Current Turn: <b style="color:var(--gold)">${esc(st.currentPlayerName || '…')}</b></div>
            ${dicePairHtml}
            ${st.eventLog?.[0] ? `<div style="margin-top:6px;font-size:13px;color:var(--ink)">${esc(st.eventLog[0].text)}</div>` : ''}
          </div>`;
      }

      const deltaHtml = lastCashDelta !== 0
        ? `<div class="cash-delta ${lastCashDelta > 0 ? 'gain' : 'loss'}">${lastCashDelta > 0 ? `+${fmt(lastCashDelta)}` : `-${fmt(Math.abs(lastCashDelta))}`}</div>`
        : '';

      app.innerHTML = `
        ${pausedHtml}
        <div class="panel glass-panel player-top-card" style="border-color:${me.color}55">
          <div style="display:flex;align-items:center;gap:10px;text-align:left">
            <span class="tok-badge tok-lg" style="background:${me.color}">${me.icon}</span>
            <div>
              <div style="font-weight:900;font-size:17px">${esc(me.name)} ${myRow?.inJail ? '🚔' : ''}</div>
              <div style="font-size:12px;color:var(--dim)">📍 ${esc(mySpace?.name || 'GO')} · Rnd ${st.roundNumber}${st.maxRounds ? `/${st.maxRounds}` : ''}</div>
            </div>
          </div>
          <div style="text-align:right">
            ${deltaHtml}
            <div style="font-size:23px;font-weight:900;color:var(--gold)">${fmt(myRow?.cash ?? 0)}</div>
            <div style="font-size:11px;color:var(--dim)">Net: ${fmt(myRow?.netWorth ?? 0)}</div>
          </div>
        </div>
        ${turnCard}
        <div class="panel glass-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <span style="font-size:11px;font-weight:900;letter-spacing:.08em;color:var(--gold)">YOUR DEED WALLET (${myDeeds.length})</span>
            ${myDeeds.length ? `<span style="font-size:11px;color:var(--dim)">Tap deed to inspect</span>` : ''}
          </div>
          ${deedsHtml}
        </div>`;

      $('#p-roll')?.addEventListener('click', triggerRollFromPhone);
      $('#p-bail')?.addEventListener('click', () => { vibrate(25); socket.emit('mp:pay_bail'); });
      $('#p-buy')?.addEventListener('click', () => { vibrate([25, 30, 45]); socket.emit('mp:buy_decision', { buy: true }); });
      $('#p-pass')?.addEventListener('click', () => { vibrate(20); socket.emit('mp:buy_decision', { buy: false }); });
      $('#p-end')?.addEventListener('click', () => { vibrate(20); socket.emit('mp:end_turn'); });
      app.querySelectorAll('[data-build]').forEach((btn) => {
        btn.addEventListener('click', () => {
          vibrate([25, 30, 45]);
          socket.emit('mp:build', { spaceId: Number(btn.dataset.build) });
        });
      });
      app.querySelectorAll('[data-deed]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sp = st.board[Number(btn.dataset.deed)];
          if (sp) showDeedInspectModal(sp);
        });
      });
    }

    renderReactionDock();
    renderVoucherBar();
  }

  // Optional phone shake-to-roll!
  window.addEventListener('devicemotion', (e) => {
    if (!st?.isMyTurn || st.turnStage !== 'roll' || st.paused) return;
    const acc = e.accelerationIncludingGravity;
    if (!acc) return;
    const mag = Math.abs(acc.x || 0) + Math.abs(acc.y || 0) + Math.abs(acc.z || 0);
    const now = performance.now();
    if (mag > 34 && now - lastShakeAt > 1500) {
      lastShakeAt = now;
      triggerRollFromPhone();
    }
  });

  // ------------------------------------------------------------ Sockets
  socket.on('connect', () => {
    const nm = savedName();
    const tok = savedToken();
    if (nm && tok) socket.emit('player:join', { name: nm, token: tok });
  });
  socket.on('player:joined', (info) => {
    me = info;
    saveIdentity(info.name, info.token);
    render();
  });
  socket.on('player:join_error', ({ error }) => alert(error || 'Could not join'));

  socket.on('mp:action', (act) => {
    if (!act || typeof act.seq !== 'number') return;
    if (lastSeenActionSeq !== -1 && act.seq > lastSeenActionSeq && act.type === 'roll') {
      lastSeenActionSeq = act.seq;
      rollingAnimUntil = performance.now() + 680;
      render();
      setTimeout(() => render(), 700);
    }
  });

  socket.on('mp:state', (next) => {
    if (lastSeenActionSeq === -1) {
      lastSeenActionSeq = next?.lastAction?.seq ?? 0;
    } else if (next?.lastAction?.seq > lastSeenActionSeq) {
      if (next.lastAction.type === 'roll') {
        rollingAnimUntil = performance.now() + 680;
        setTimeout(() => render(), 700);
      }
      lastSeenActionSeq = next.lastAction.seq;
    }
    st = next;
    if (inspectedDeedId != null) {
      const sp = st.board?.[inspectedDeedId];
      if (sp && sp.ownerId === me?.id) showDeedInspectModal(sp);
    }
    render();
  });

  socket.on('mp:shooter_drop', (drop) => {
    const isWinner = !!me && drop.winnerId === me.id;
    if (isWinner) {
      myShooterTickets.push(drop);
      vibrate([80, 50, 120, 50, 160]);
    }
    renderVoucherBar();
    showShooterModal(drop, isWinner);
  });

  render();
})();
