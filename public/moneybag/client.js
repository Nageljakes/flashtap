(() => {
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const socket = io('/moneybag');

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

  let me = null;
  let st = null;
  let myShooterTickets = [];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (amt) => `${st?.currency || 'R'}${(Number(amt) || 0).toLocaleString('en-US')}`;

  function savedName() { try { return localStorage.getItem('flashtap_name') || ''; } catch { return ''; } }
  function savedToken() { try { return localStorage.getItem('mb_token') || ''; } catch { return ''; } }
  function saveIdentity(name, token) {
    try {
      localStorage.setItem('flashtap_name', name);
      if (token) localStorage.setItem('mb_token', token);
    } catch {}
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
        btn.addEventListener('click', () => socket.emit('player:reaction', { emoji: btn.dataset.rx }));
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
    let modal = $('#mb-shooter-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'mb-shooter-modal';
      modal.className = 'modal-overlay';
      document.body.appendChild(modal);
    }
    modal.classList.remove('hidden');
    modal.innerHTML = isWinner
      ? `<div class="modal-card">
          <div style="font-size:13px;font-weight:900;color:#fde68a">🚨 SURPRISE WINNER! 🚨</div>
          <div style="font-size:48px;margin:6px 0">🥃🎉</div>
          <h2>YOU WON A FREE SHOOTER!</h2>
          <div style="font-size:20px;font-weight:900;margin:6px 0">${esc(drop.prizeLabel)}</div>
          <div style="font-family:ui-monospace,Consolas,monospace;font-size:18px;color:var(--gold);margin:10px 0">SHOW AT BAR · <b>#${esc(drop.claimCode)}</b></div>
          <button type="button" class="btn-primary" id="sm-close">Cheers! Got it 🥃</button>
        </div>`
      : `<div class="modal-card">
          <div style="font-size:13px;font-weight:900;color:#fde68a">🚨 SURPRISE SHOOTER DROP! 🥃</div>
          <div style="font-size:44px;margin:6px 0">🥃</div>
          <h2>${esc(drop.winnerAvatar || '🎉')} ${esc(drop.winnerName)}</h2>
          <p class="subtitle" style="font-size:15px">just won a <b>${esc(drop.prizeLabel)}</b>!</p>
          <button type="button" class="btn-primary" id="sm-close">Nice! ⚡</button>
        </div>`;
    $('#sm-close').addEventListener('click', () => modal.classList.add('hidden'));
  }

  function renderJoin() {
    app.innerHTML = `
      <div class="join-card">
        <div style="font-size:52px">💰</div>
        <h1 class="title-xl" style="font-size:32px">Money in the Bag</h1>
        <p class="subtitle" style="font-size:15px">Join to get drawn for the hot seat, vote Deal / No Deal &amp; fire emojis onto the big screen!</p>
        <input id="join-name" class="text-input" maxlength="16" placeholder="Your name" value="${esc(savedName())}" autocomplete="off">
        <button type="button" class="btn-primary" id="join-btn">Join the Room</button>
      </div>`;
    const go = () => {
      const nm = $('#join-name').value.trim();
      if (!nm) return;
      saveIdentity(nm, savedToken());
      socket.emit('player:join', { name: nm, token: savedToken() });
    };
    $('#join-btn').addEventListener('click', go);
    $('#join-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }

  function miniBoardHtml() {
    const low = (st.board || []).filter((x) => x.side === 'low');
    const high = (st.board || []).filter((x) => x.side === 'high');
    let rows = '';
    for (let i = 0; i < Math.max(low.length, high.length); i++) {
      const l = low[i];
      const h = high[i];
      rows += l ? `<div class="amt-pill low ${l.eliminated ? 'eliminated' : ''}">${fmt(l.amount)}</div>` : '<div></div>';
      rows += h ? `<div class="amt-pill high ${h.eliminated ? 'eliminated' : ''}">${fmt(h.amount)}</div>` : '<div></div>';
    }
    return `<div class="client-board-mini">${rows}</div>`;
  }

  function clientBagsHtml(interactive) {
    return `
      <div class="client-bags-grid">
        ${(st.bags || []).map((b) => {
          let cls = 'bag-card';
          let content = `<div class="bag-icon">🎒</div><div class="bag-num">${b.number}</div>`;
          let disabled = !interactive || st.paused;
          if (b.isLucky && st.phase !== 'finished') {
            cls += ' lucky';
            content = `<div class="bag-icon">⭐</div><div class="bag-num">#${b.number}</div>`;
            disabled = true;
          } else if (b.opened || st.phase === 'finished') {
            cls += b.isHigh ? ' opened-high' : ' opened-low';
            content = `<div style="font-size:11px;opacity:.75">#${b.number}</div><div class="bag-amount">${fmt(b.amount)}</div>`;
            disabled = true;
          }
          return `<button type="button" class="${cls}" data-bag="${b.number}" ${disabled ? 'disabled' : ''}>${content}</button>`;
        }).join('')}
      </div>`;
  }

  function render() {
    if (!me) {
      renderJoin();
      renderReactionDock();
      renderVoucherBar();
      return;
    }
    if (!st) {
      app.innerHTML = `<div class="join-card"><div style="font-size:40px">💰</div><p>Connecting…</p></div>`;
      return;
    }

    const pausedHtml = st.paused ? `<div class="pill gold" style="justify-content:center">⏸ Game paused by host</div>` : '';
    const c = st.contestant;

    if (st.phase === 'lobby') {
      app.innerHTML = `
        <div class="join-card">
          <div style="font-size:52px">${me.avatar}</div>
          <h2 style="margin:0">You're in, ${esc(me.name)}!</h2>
          <p class="subtitle" style="font-size:15px">Waiting for the host to draw the contestant for <b>Money in the Bag</b>…</p>
          <div class="pill" style="margin:0 auto">${st.playerCount} player${st.playerCount === 1 ? '' : 's'} in the room</div>
        </div>`;
    } else if (st.phase === 'pick_lucky') {
      app.innerHTML = `
        ${pausedHtml}
        <div class="pill gold" style="justify-content:center">${st.isContestant ? '⭐ YOU ARE IN THE HOT SEAT! Pick your lucky bag:' : `🎙️ ${esc(c?.avatar)} ${esc(c?.name)} is picking their lucky bag…`}</div>
        ${clientBagsHtml(st.isContestant)}
        ${miniBoardHtml()}`;
    } else if (st.phase === 'open_bags') {
      const last = st.lastOpened
        ? `<div class="last-opened ${st.lastOpened.isHigh ? 'ouch' : 'good'}" style="font-size:15px">Bag #${st.lastOpened.number} had <b>${fmt(st.lastOpened.amount)}</b></div>`
        : '';
      app.innerHTML = `
        ${pausedHtml}
        <div class="pill gold" style="justify-content:center">${st.isContestant ? `🎒 YOUR TURN! Tap ${st.picksLeftInRound} bag${st.picksLeftInRound === 1 ? '' : 's'} to open` : `🎙️ ${esc(c?.name)} · Lucky Bag #${st.luckyBagNumber} · ${st.picksLeftInRound} to open`}</div>
        ${last}
        ${clientBagsHtml(st.isContestant)}
        ${miniBoardHtml()}`;
    } else if (st.phase === 'banker') {
      const actionHtml = st.isContestant
        ? `<div class="decision-row" style="flex-direction:column">
            <button type="button" class="btn-deal" id="c-deal" ${st.paused ? 'disabled' : ''}>💰 TAKE THE MONEY (${fmt(st.bankerOffer)})</button>
            <button type="button" class="btn-open" id="c-open" ${st.paused ? 'disabled' : ''}>🎒 OPEN THE BAG!</button>
          </div>`
        : `<p class="subtitle" style="font-size:14px">Tell ${esc(c?.name)} what to do — your vote shows live on the big screen!</p>
          <div class="decision-row" style="flex-direction:column">
            <button type="button" class="btn-deal" id="v-deal" style="opacity:${st.yourVote === 'open' ? 0.45 : 1}">💰 VOTE: TAKE IT! ${st.yourVote === 'deal' ? '✓' : ''}</button>
            <button type="button" class="btn-open" id="v-open" style="opacity:${st.yourVote === 'deal' ? 0.45 : 1}">🎒 VOTE: OPEN THE BAG! ${st.yourVote === 'open' ? '✓' : ''}</button>
          </div>`;
      app.innerHTML = `
        ${pausedHtml}
        <div class="banker-card" style="padding:18px 14px">
          <div style="font-size:34px">☎️</div>
          <div style="font-size:12px;font-weight:900;color:var(--gold);letter-spacing:.1em">BANKER'S OFFER</div>
          <div class="banker-offer-amount" style="font-size:46px">${fmt(st.bankerOffer)}</div>
          ${actionHtml}
        </div>
        ${miniBoardHtml()}`;
    } else if (st.phase === 'final_choice') {
      app.innerHTML = `
        ${pausedHtml}
        <div class="banker-card" style="padding:18px 14px">
          <div style="font-size:13px;font-weight:900;color:var(--gold)">🔥 FINAL TWO BAGS! 🔥</div>
          <h2 style="margin:6px 0">${st.isContestant ? 'Keep your bag or swap?' : `${esc(c?.name)} is deciding: Keep or Swap!`}</h2>
          ${st.isContestant ? `
            <div class="decision-row" style="flex-direction:column">
              <button type="button" class="btn-primary" id="c-keep" ${st.paused ? 'disabled' : ''}>⭐ KEEP BAG #${st.luckyBagNumber}</button>
              <button type="button" class="btn-secondary" id="c-swap" ${st.paused ? 'disabled' : ''}>🔄 SWAP TO BAG #${st.otherFinalBagNumber}</button>
            </div>` : ''}
        </div>
        ${miniBoardHtml()}`;
    } else if (st.phase === 'finished') {
      const out = st.outcome || {};
      app.innerHTML = `
        <div class="banker-card" style="padding:20px 14px">
          <div style="font-size:13px;font-weight:900;color:#86efac">🏆 WINNER! 🏆</div>
          <h2 style="margin:6px 0">${esc(c?.avatar)} ${esc(c?.name)} won</h2>
          <div class="banker-offer-amount" style="font-size:48px">${fmt(out.wonAmount)}</div>
          <p class="subtitle" style="font-size:14px">Lucky Bag #${st.luckyBagNumber} held <b>${fmt(out.luckyAmount)}</b></p>
        </div>
        ${clientBagsHtml(false)}`;
    }

    app.querySelectorAll('[data-bag]').forEach((btn) => {
      btn.addEventListener('click', () => socket.emit('mb:pick_bag', { number: Number(btn.dataset.bag) }));
    });
    $('#c-deal')?.addEventListener('click', () => socket.emit('mb:banker_decision', { decision: 'deal' }));
    $('#c-open')?.addEventListener('click', () => socket.emit('mb:banker_decision', { decision: 'open' }));
    $('#v-deal')?.addEventListener('click', () => socket.emit('player:crowd_vote', { vote: 'deal' }));
    $('#v-open')?.addEventListener('click', () => socket.emit('player:crowd_vote', { vote: 'open' }));
    $('#c-keep')?.addEventListener('click', () => socket.emit('mb:final_choice', { choice: 'keep' }));
    $('#c-swap')?.addEventListener('click', () => socket.emit('mb:final_choice', { choice: 'swap' }));

    renderReactionDock();
    renderVoucherBar();
  }

  // ------------------------------------------------------------ Socket Events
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
  socket.on('mb:state', (next) => {
    st = next;
    render();
  });
  socket.on('mb:shooter_drop', (drop) => {
    const isWinner = !!me && drop.winnerId === me.id;
    if (isWinner) myShooterTickets.push(drop);
    renderVoucherBar();
    showShooterModal(drop, isWinner);
  });

  render();
})();
