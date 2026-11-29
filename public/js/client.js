/* ⚡ FlashTap — phone client */
(() => {
  'use strict';

  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&' + 'amp;', '<': '&' + 'lt;', '>': '&' + 'gt;', '"': '&' + 'quot;', "'": '&' + '#39;' })[c]);
  const SHAPES = ['▲', '◆', '●', '■'];
  const EMOJI = {
    like: '👍',
    love: '❤️',
    laugh: '😂',
    fire: '🔥',
    beer: '🍺',
    party: '🎉',
    mind: '🤯',
    clown: '🤡',
    poop: '💩',
    finger: '🖕',
  };

  const socket = io();
  const app = $('#app');
  const autojoinName = new URL(location.href).searchParams.get('autojoin');

  let me = null;               // { name, avatar }
  let pd = null;               // latest game:phase payload
  let cfg = null;              // branding { hostName, venueName, branch, ... }
  let answeredIndex = null;    // local lock for the current question
  const timer = { startAt: 0, duration: 0, raf: 0 };
  let lastReactionAt = 0;
  let myShooterTickets = [];
  let shooterModalTimer = 0;

  const saveName = (n) => { try { localStorage.setItem('ff_name', n); } catch {} };
  const savedName = () => { try { return localStorage.getItem('ff_name') ?? ''; } catch { return ''; } };
  const sessions = new Map();
  try {
    const saved = JSON.parse(localStorage.getItem('ff_player_sessions') || '[]');
    if (Array.isArray(saved)) for (const [name, token] of saved) sessions.set(name, token);
  } catch {}

  fetch('/api/config').then((r) => r.json()).then((d) => {
    cfg = d;
    if (pd?.phase === 'lobby' || pd?.phase === 'final') render();
    if (!pd) render(); // refresh join screen branding
  }).catch(() => {});

  function join(name) {
    const clean = (name ?? '').trim().replace(/\s+/g, ' ').slice(0, 16);
    if (!clean) { toast('Please type a name first 🙂'); return; }
    socket.emit('player:join', { name: clean, token: me?.token || sessions.get(clean.toLowerCase()) });
  }

  // ------------------------------------------------------------ socket events
  socket.on('connect', () => {
    if (me) join(me.name);
    else if (autojoinName) join(autojoinName);
    else render();
  });

  socket.on('disconnect', () => { if (me) toast('Connection lost — reconnecting…'); });

  socket.on('game:config', (d) => {
    cfg = d;
    if (me === null || pd?.phase === 'lobby' || pd?.phase === 'final') render();
  });

  socket.on('player:joined', (p) => {
    const first = !me;
    me = p;
    saveName(me.name);
    sessions.set(me.name.toLowerCase(), me.token);
    try { localStorage.setItem('ff_player_sessions', JSON.stringify([...sessions])); } catch {}
    if (first) toast(`You're in, ${me.name}! ${me.avatar}`);
    if (!pd) render();
  });

  socket.on('player:join_error', (e) => toast(e?.error ?? 'Could not join'));

  socket.on('game:phase', (payload) => {
    payload.receivedAt = performance.now();
    if (payload.phase === 'lobby') myShooterTickets = [];
    pd = payload;
    answeredIndex = payload.phase === 'question' ? (payload.answeredIndex ?? null) : null;
    render();
  });
  socket.on('game:shooter_drop', (drop) => {
    if (!drop || !me) return;
    const isMe = drop.winnerId === me.id || (drop.winnerName && me.name && drop.winnerName.toLowerCase() === me.name.toLowerCase());
    if (isMe) {
      myShooterTickets.push(drop);
      try { navigator.vibrate?.([180, 70, 240, 70, 360]); } catch {}
      showShooterModal(drop, true);
      renderVoucherBar();
    } else {
      try { navigator.vibrate?.(90); } catch {}
      showShooterModal(drop, false);
    }
  });
  socket.on('player:answer_ack', ({ index }) => {
    if (pd?.phase !== 'question') return;
    answeredIndex = index;
    // Do not restart the countdown when another tab acknowledges an answer.
    app.innerHTML = viewQuestion();
    bindQuestion();
  });

  // ------------------------------------------------------------ countdown
  function stopTimer() {
    if (timer.raf) cancelAnimationFrame(timer.raf);
    timer.raf = 0;
  }
  function startTimer(payload) {
    stopTimer();
    timer.duration = payload.durationMs;
    timer.startAt = (payload.receivedAt ?? performance.now()) - (payload.durationMs - (payload.remainingMs ?? payload.durationMs));
    const step = () => {
      const remain = Math.max(0, timer.duration - (performance.now() - timer.startAt));
      const fill = $('#timer-fill');
      if (fill) fill.style.width = `${timer.duration ? (remain / timer.duration) * 100 : 0}%`;
      const label = $('#timer-label');
      if (label) label.textContent = String(Math.ceil(remain / 1000));
      if (remain > 0) timer.raf = requestAnimationFrame(step);
    };
    step();
  }

  // ------------------------------------------------------------ rendering
  function pausedPillHtml() {
    return pd?.paused ? `<div class="banner meh" style="border-color:#ffd60a;color:#ffd60a;padding:10px 14px;font-size:15px;margin:0 0 12px">⏸ Game paused by host — hang tight!</div>` : '';
  }

  function render() {
    const phase = me ? (pd?.phase ?? 'lobby') : (socket.connected ? 'join' : 'connecting');
    stopTimer();
    switch (phase) {
      case 'join': app.innerHTML = viewJoin(); bindJoin(); break;
      case 'lobby': app.innerHTML = viewLobby(); break;
      case 'voting': app.innerHTML = pausedPillHtml() + viewVoting(); bindVoting(); break;
      case 'vote_result': app.innerHTML = pausedPillHtml() + viewVoteResult(); break;
      case 'reading': app.innerHTML = pausedPillHtml() + viewReading(); break;
      case 'question':
        app.innerHTML = pausedPillHtml() + viewQuestion();
        bindQuestion();
        if (pd?.paused) {
          const fill = $('#timer-fill');
          if (fill) fill.style.width = `${pd.durationMs ? ((pd.remainingMs ?? 0) / pd.durationMs) * 100 : 0}%`;
        } else {
          startTimer(pd);
        }
        break;
      case 'reveal': app.innerHTML = pausedPillHtml() + viewReveal(); break;
      case 'leaderboard': app.innerHTML = pausedPillHtml() + viewLeaderboard(); break;
      case 'round_end': app.innerHTML = pausedPillHtml() + viewRoundEnd(); break;
      case 'final': app.innerHTML = viewFinal(); break;
      default: app.innerHTML = `<div class="center-screen"><div class="pulse">⚡</div><p>Connecting to the game host…</p></div>`;
    }
    renderReactionBar();
    renderVoucherBar();
  }

  function showShooterModal(drop, isWinner) {
    if (shooterModalTimer) { clearTimeout(shooterModalTimer); shooterModalTimer = 0; }
    let modal = $('#shooter-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'shooter-modal';
      modal.className = 'shooter-modal hidden';
      document.body.appendChild(modal);
    }
    modal.className = `shooter-modal ${isWinner ? 'winner' : 'other'}`;
    if (isWinner) {
      modal.innerHTML = `
        <div class="shooter-box pop">
          <div class="sm-siren">🚨 SURPRISE WINNER! 🚨</div>
          <div class="sm-icon">🥃🎉</div>
          <h2>YOU WON A FREE SHOOTER!</h2>
          <div class="sm-name">${esc(drop.winnerAvatar || '🎉')} ${esc(drop.winnerName || me?.name || '')}</div>
          <div class="sm-prize">${esc(drop.prizeLabel || 'Free Shooter at the Bar!')}</div>
          <div class="sm-ticket">SHOW AT BAR · <b>#${esc(drop.claimCode || '')}</b></div>
          <button type="button" class="btn-primary sm-close">Cheers! Got it 🥃</button>
          <p class="dim" style="font-size:12px;margin:6px 0 0">Saved at the top of your screen so you can show the bartender anytime.</p>
        </div>`;
    } else {
      modal.innerHTML = `
        <div class="shooter-box pop">
          <div class="sm-siren">🚨 SURPRISE SHOOTER DROP! 🥃</div>
          <div class="sm-icon">🥃</div>
          <h2>${esc(drop.winnerAvatar || '🎉')} ${esc(drop.winnerName || 'Someone')}</h2>
          <div class="sm-prize">just scored a <b>${esc(drop.prizeLabel || 'Free Shooter')}</b>!</div>
          <p class="dim" style="margin:8px 0 12px;font-size:14px">Stay locked in — the next random shooter drop could pick YOU!</p>
          <button type="button" class="btn-primary sm-close">Let's go! ⚡</button>
        </div>`;
      shooterModalTimer = setTimeout(() => modal.classList.add('hidden'), 5800);
    }
    modal.querySelector('.sm-close')?.addEventListener('click', () => modal.classList.add('hidden'));
    modal.onclick = (e) => { if (e.target === modal) modal.classList.add('hidden'); };
  }

  function renderVoucherBar() {
    let bar = $('#shooter-voucher-bar');
    if (!me || myShooterTickets.length === 0) {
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
    const codes = myShooterTickets.map((t) => `#${t.claimCode}`).join(', ');
    bar.textContent = `🥃 Free Shooter Won (${codes}) — tap to show bar`;
  }

  function brandLine() {
    if (!cfg) return '';
    const bits = [];
    if (cfg.hostName) bits.push(`DJ ${cfg.hostName}`);
    if (cfg.venueName) bits.push(cfg.venueName + (cfg.branch ? ` · ${cfg.branch}` : ''));
    return bits.join(' — ');
  }

  function viewJoin() {
    const line = brandLine();
    return `
      <div class="join-card">
        <img class="brand-logo" src="/brand/logo.jpeg" alt="FlashTap">
        <h1>FlashTap</h1>
        <p class="tagline">${line ? esc(line) : esc(cfg?.tagline || 'Scan · Join · Tap fastest!')}</p>
        <input id="name" maxlength="16" placeholder="Your name" autocomplete="off" autocapitalize="words" enterkeyhint="go" value="${esc(savedName())}">
        <button class="btn-primary" id="join-btn">Join the game</button>
      </div>`;
  }
  function bindJoin() {
    const input = $('#name');
    const go = () => join(input.value);
    $('#join-btn').addEventListener('click', go);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    input.focus();
  }

  function viewLobby() {
    const count = pd?.count ?? 1;
    return `
      <div class="center-screen lobby-me">
        <div class="big-avatar">${me?.avatar ?? '🎮'}</div>
        <h2>You're in, ${esc(me?.name ?? '')}!</h2>
        <div class="pulse">⚡</div>
        <p class="dim">5 rounds. Every round adds to your grand total!</p>
        <p class="dim">Starts easy and ramps up every round — get ready!</p>
        <p class="dim">${count} player${count === 1 ? '' : 's'} in the lobby</p>
      </div>`;
  }

  function viewVoting() {
    const p = pd;
    const voted = p.votedCount ?? 0;
    const total = p.totalPlayers ?? 0;
    const counts = p.counts ?? {};
    const cards = p.sets
      .map((s) => {
        const mine = p.yourVote === s.id;
        const count = counts[s.id] ?? 0;
        return `
        <button class="vote-card ${mine ? 'mine' : ''}" data-id="${esc(s.id)}">
          <div class="v-top"><span class="v-name">${esc(s.name)}</span>${mine ? '<span class="v-mark">✓ your pick</span>' : ''}</div>
          ${s.badge ? `<div class="v-badge">${esc(s.badge)}</div>` : ''}
          <div class="v-desc">${esc(s.description)}</div>
          <div class="v-meta"><span>${s.count} questions · ${s.rounds} categor${s.rounds === 1 ? 'y' : 'ies'}</span><span class="v-count">${count} vote${count === 1 ? '' : 's'}</span></div>
        </button>`;
      })
      .join('');
    return `
      <div class="center-screen">
        <div class="logo-big">🗳️</div>
        <h2>Round ${p.roundNumber} of ${p.totalRounds}: vote for a set!</h2>
        <p class="dim">${voted} of ${total} voted${me ? ' — tap one, you can change your mind' : ''}</p>
        <div class="votes">${cards}</div>
      </div>`;
  }
  function bindVoting() {
    for (const card of document.querySelectorAll('.vote-card')) {
      card.addEventListener('click', () => {
        socket.emit('player:vote', { setId: card.dataset.id });
      });
    }
  }

  function viewVoteResult() {
    const p = pd;
    const winner = p.sets.find((s) => s.id === p.winnerId) ?? p.sets[0];
    const counts = p.counts ?? {};
    const rows = p.sets
      .slice()
      .sort((a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0))
      .map((s) => `<div class="board-row"><span class="rk">${s.id === p.winnerId ? '🏆' : ''}</span><span class="nm">${esc(s.name)}</span><span class="sc">${counts[s.id] ?? 0} vote${(counts[s.id] ?? 0) === 1 ? '' : 's'}</span></div>`)
      .join('');
    return `
      <div class="center-screen">
        <p class="pill">Round ${p.roundNumber} of ${p.totalRounds}</p>
        <h2>The players chose…</h2>
        <div class="banner good">🏆 ${esc(winner?.name ?? '')}</div>
        <p class="dim">${winner?.description ? esc(winner.description) : ''} · ${winner?.count ?? 0} questions ready</p>
        <div class="board">${rows}</div>
        <p class="dim">The host is warming up the first question…</p>
      </div>`;
  }

  function viewReading() {
    const p = pd;
    const diff = p.difficulty ? ` · ${p.difficulty.emoji} ${esc(p.difficulty.name)}` : '';
    return `
      <div class="q-head"><span class="pill">Round ${p.roundNumber} of ${p.totalRounds}${diff} · Q${p.index + 1}/${p.total}</span></div>
      ${p.round ? `<p class="dim center roundline">${esc(p.round)}</p>` : ''}
      <h2 class="q-text">${esc(p.question)}</h2>
      <div class="banner meh" style="border-color:var(--venue);margin-top:18px">
        🔊 ${p.paused ? 'Reading paused…' : 'Listen closely!'}
        <div style="font-size:14px;font-weight:700;color:var(--dim);margin-top:6px">Answer buttons unlock the moment the question finishes reading ⚡</div>
      </div>`;
  }

  function viewQuestion() {
    const p = pd;
    const diff = p.difficulty ? ` · ${p.difficulty.emoji} ${esc(p.difficulty.name)}` : '';
    const isLocked = answeredIndex !== null || !!p.paused;
    const answers = p.answers
      .map((text, i) => `
        <button class="ans tile-${i % 4} ${answeredIndex === i ? 'picked' : ''} ${(answeredIndex !== null && answeredIndex !== i) || (p.paused && answeredIndex === null) ? 'dim' : ''}" data-i="${i}" ${isLocked ? 'disabled' : ''}>
          <span class="shape">${SHAPES[i % 4]}</span>
          <span class="ans-text">${esc(text)}</span>
          ${answeredIndex === i ? '<span class="check">✓</span>' : ''}
        </button>`)
      .join('');
    return `
      <div class="q-head"><span class="pill">Round ${p.roundNumber} of ${p.totalRounds}${diff} · Q${p.index + 1}/${p.total}</span></div>
      ${p.round ? `<p class="dim center roundline">${esc(p.round)}</p>` : ''}
      <h2 class="q-text">${esc(p.question)}</h2>
      <div class="timer"><div id="timer-fill"></div></div>
      <p class="dim timer-line"><span id="timer-label">${Math.ceil((p.remainingMs ?? p.durationMs) / 1000)}</span>s left${p.paused ? ' · ⏸ paused' : answeredIndex !== null ? ' · locked in ⚡' : ''}</p>
      <div class="answers">${answers}</div>`;
  }
  function bindQuestion() {
    for (const btn of document.querySelectorAll('.ans')) {
      btn.addEventListener('click', () => {
        if (answeredIndex !== null || pd?.phase !== 'question' || pd?.paused) return;
        const i = Number(btn.dataset.i);
        if (!Number.isInteger(i)) return;
        answeredIndex = i;
        socket.emit('player:answer', { index: i });
        render();
      });
    }
  }

  function viewReveal() {
    const p = pd;
    const you = p.you ?? { answered: false };
    const correctText = `${SHAPES[p.correctIndex % 4]} ${esc(p.answers[p.correctIndex])}`;
    let banner;
    if (!you.answered) banner = `<div class="banner meh">😴 You didn't answer</div>`;
    else if (you.correct)
      banner = `<div class="banner good">✅ Correct! ${you.points} pts${you.rank ? ` · #${you.rank} fastest` : ''} · ${(you.timeMs / 1000).toFixed(2)}s</div>`;
    else banner = `<div class="banner bad">❌ Nope — it was ${correctText}</div>`;
    const fastest = p.fastest
      ? `<p class="dim center">⚡ Fastest: ${esc(p.fastest.name)} — ${(p.fastest.timeMs / 1000).toFixed(2)}s</p>`
      : `<p class="dim center">Nobody got it right 😬</p>`;
    const diff = p.difficulty ? ` · ${p.difficulty.emoji} ${esc(p.difficulty.name)}` : '';
    return `
      <div class="q-head"><span class="pill">Round ${p.roundNumber} of ${p.totalRounds}${diff} · Q${p.index + 1}/${p.total}</span></div>
      <h2 class="q-text small">${esc(p.question)}</h2>
      <div class="correct-line">${correctText}</div>
      ${banner}
      ${fastest}
      ${p.fact ? `<p class="dim center factline">💡 ${esc(p.fact)}</p>` : ''}
      <p class="dim center">Next up: the scores…</p>`;
  }

  function medal(r) { return r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : `#${r}`; }
  function rowHtml(r, highlight) {
    return `
      <div class="board-row ${highlight ? 'me' : ''}">
        <span class="rk">${medal(r.rank)}</span><span class="av">${r.avatar}</span>
        <span class="nm">${esc(r.name)}</span><span class="sc">${r.score}</span>
      </div>`;
  }

  function viewLeaderboard() {
    const rows = pd.board ?? [];
    const mine = rows.find((r) => r.name === me?.name);
    const top = rows.slice(0, 5).map((r) => rowHtml(r, mine && r.name === mine.name)).join('');
    const mineBelow = mine && mine.rank > 5 ? rowHtml(mine, true) : '';
    const head = mine ? `<h2 class="score-head">${medal(mine.rank)} You're #${mine.rank} · ${mine.score} pts</h2>` : '';
    const diff = pd?.difficulty ? ` · ${pd.difficulty.emoji} ${esc(pd.difficulty.name)}` : '';
    return `<div class="center-screen"><h2>Grand totals</h2><p class="dim">Round ${pd.roundNumber} of ${pd.totalRounds}${diff}</p>${head}<div class="board">${top}${mineBelow}</div></div>`;
  }

  function roundTotals() {
    const columns = Array.from({ length: pd.totalRounds }, (_, i) => `<th scope="col">R${i + 1}</th>`).join('');
    const rows = (pd.board ?? []).map((r) => `<tr class="${r.id === me?.id ? 'me' : ''}"><th scope="row">${medal(r.rank)} ${esc(r.name)}</th><td class="grand-total">${r.score}</td>${r.roundScores.map((score, i) => `<td>${i < pd.roundNumber ? score : '—'}</td>`).join('')}</tr>`).join('');
    return `<div class="round-totals" tabindex="0" role="region" aria-label="Scores by round"><table><thead><tr><th scope="col">Player</th><th scope="col">Total</th>${columns}</tr></thead><tbody>${rows}</tbody></table></div><p class="dim round-scroll-hint">Swipe the table to see every round →</p>`;
  }
  function viewRoundEnd() {
    const nextDiff = pd.nextDifficulty ? ` (${pd.nextDifficulty.emoji} ${esc(pd.nextDifficulty.name)})` : '';
    return `<div class="center-screen">
      <h2>Round ${pd.roundNumber} of ${pd.totalRounds} complete</h2>
      ${pd.you ? `<h2 class="score-head">This round: ${pd.you.roundScore} pts<br>Grand total: ${pd.you.score} pts · #${pd.you.rank}</h2>` : ''}
      ${roundTotals()}
      <p class="dim">Next up: Round ${pd.roundNumber + 1}${nextDiff}. Your points carry forward.</p>
    </div>`;
  }

  function prizesLine() {
    const p = cfg?.prizes ?? {};
    const bits = [
      p.stage1 ? `🥇 ${esc(p.stage1)}` : '',
      p.stage2 ? `🥈 ${esc(p.stage2)}` : '',
      p.stage3 ? `🥉 ${esc(p.stage3)}` : '',
    ].filter(Boolean);
    if (!bits.length) return '';
    return `<div class="prizes-line">${bits.join('<br>')}</div>`;
  }

  function viewFinal() {
    const rows = pd.board ?? [];
    const mine = rows.find((r) => r.name === me?.name) ?? (pd.you ? { rank: pd.you.rank, score: pd.you.score, avatar: me?.avatar ?? '🎮', name: me?.name ?? '' } : null);
    const line = brandLine();
    return `
      <div class="center-screen">
        <h1>🏁 Final results · 5 rounds</h1>
        <p class="dim">${rows.filter((r) => r.rank === 1).length > 1 ? 'Joint winners' : 'Winner'}: ${rows.filter((r) => r.rank === 1).map((r) => esc(r.name)).join(' &amp; ') || 'No players'}</p>
        ${mine ? `<h2 class="score-head">${medal(mine.rank)} You finished #${mine.rank} with ${mine.score} points across all 5 rounds</h2>` : ''}
        ${roundTotals()}
        ${prizesLine()}
        ${line ? `<p class="dim">${esc(line)}</p>` : ''}
        <p class="dim">Thanks for playing! Waiting for the host…</p>
      </div>`;
  }

  // ------------------------------------------------------------ reactions
  function renderReactionBar() {
    let bar = $('#reaction-bar');
    if (!me) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'reaction-bar';
      bar.innerHTML = Object.entries(EMOJI)
        .map(([key, glyph]) => `<button data-emoji="${key}" aria-label="Send ${key}">${glyph}</button>`)
        .join('');
      document.body.appendChild(bar);
      for (const b of bar.querySelectorAll('button')) {
        b.addEventListener('click', () => sendReaction(b.dataset.emoji));
      }
    }
  }
  function sendReaction(emoji) {
    const now = Date.now();
    if (now - lastReactionAt < 280) return;
    lastReactionAt = now;
    socket.emit('player:reaction', { emoji });
    miniFloat(EMOJI[emoji]);
  }
  function miniFloat(emoji) {
    const el = document.createElement('div');
    el.className = 'mini-float';
    el.textContent = emoji;
    el.style.left = `${20 + Math.random() * 60}%`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1300);
  }

  // ------------------------------------------------------------ toasts + credit
  function toast(msg) {
    let wrap = $('#toasts');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'toasts';
      document.body.appendChild(wrap);
    }
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => t.classList.add('gone'), 2600);
    setTimeout(() => t.remove(), 3200);
  }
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

  ensureCredit();
  render();
})();
