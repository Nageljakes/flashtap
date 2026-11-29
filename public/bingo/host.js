(async () => {
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const spectator = location.pathname.endsWith('/screen');
  document.body.classList.toggle('spectator', spectator);
  let labels = [];
  const receiptTime = at => {
    const date = new Date(at);
    return `${date.toLocaleTimeString([], { hour12: false })}.${String(date.getMilliseconds()).padStart(3, '0')}`;
  };
  const orderLabel = c => `Claim #${c.claimOrder}${c.claimOrder === 1 ? ' · First received' : ''}`;
  $('#claims').insertAdjacentHTML('afterend', '<section id="claim-history-panel" class="panel board-panel" hidden><h2>Claim order</h2><p class="muted small">Valid claims are numbered as they reach the host PC. Times are recorded by the host; review decisions do not change the order.</p><div id="claim-history"></div></section>');
  $('#tagline').insertAdjacentHTML('afterend', '<p id="stage-sequence" class="small muted" style="margin-top:10px"></p>');
  $('.draw-panel').insertAdjacentHTML('beforebegin', '<section id="bonus-panel" class="panel bonus-panel" hidden aria-live="polite"><div class="eyebrow">LUCKY NUMBER BONUS</div><h2 id="bonus-title"></h2><p id="bonus-description" class="muted"></p><div id="bonus-claims"></div></section>');
  let state, socket, lastBall, toastTimer, savedAutoSeconds = 8, manualPaused = false;
  function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').hidden = true, 5000); }
  function command(event, data = {}) {
    if (!socket?.connected) return toast('Reconnecting. Please wait…');
    if (event === 'host:stage') data = { ...data, roundId: state.roundId };
    socket.timeout(5000).emit(event, data, (error, result) => { if (error || !result?.ok) toast(result?.error || 'The server did not respond. Please try again.'); });
  }
  function render() {
    if (!state) return;
    labels = state.stages.map(stage => stage.label);
    $('#stage-sequence').textContent = labels.join(' → ');
    const brand = state.branding || {};
    document.documentElement.style.setProperty('--accent', brand.themeColor || '#ffd05b');
    $('#venue').textContent = [brand.venueName || state.settings.venue,brand.branch].filter(Boolean).join(' · ') || 'YOUR GAME NIGHT';
    $('#tagline').textContent = [brand.tagline,brand.hostName ? `Hosted by ${brand.hostName}` : state.settings.dj].filter(Boolean).join(' · ');
    $('#set-title').textContent = state.set.name;
    $('#stage-label').textContent = `${state.stage} / ${labels.length} · ${labels[state.stage-1].toUpperCase()}`;
    $('#stage-label').title = state.stages[state.stage-1].description;
    $('#prize').textContent = brand.prizes?.[state.stages[state.stage-1].prizeKey] || state.settings.prizes[state.stage-1] || '';
    $('#ticker').hidden = !brand.ticker; $('#ticker span').textContent = brand.ticker || '';
    $('#phase-label').textContent = state.phase === 'finished' ? 'GAME COMPLETE' : state.claims.length ? 'BINGO CLAIM · CALLING PAUSED' : state.phase === 'lobby' ? 'READY WHEN YOU ARE' : 'LISTEN CLOSE. YOUR NEXT SQUARE AWAITS.';
    $('#ball').textContent = state.latest?.id ?? '◎';
    if (state.latest?.id !== lastBall) { $('#ball').classList.remove('drawn'); void $('#ball').offsetWidth; $('#ball').classList.add('drawn'); lastBall = state.latest?.id; }
    $('#call-title').textContent = state.latest ? `${state.latest.call || state.latest.id} · ${state.latest.title || ''}` : state.stage > 1 ? `Fresh round · ${labels[state.stage-1]}` : 'Let’s get everyone in.';
    $('#call-subtitle').textContent = state.latest ? [state.latest.artist, state.latest.rhyme, state.latest.subtitle].filter(Boolean).join(' · ') : state.stage > 1 ? 'All slips cleared. Same numbers, fresh draw. Ready for the next bingo!' : 'Players scan the QR code to receive a mobile bingo slip.';
    $('#recent').innerHTML = state.recent.map(item => `<span title="${esc(item?.title)}">${esc(item?.id)}</span>`).join('');
    $('#draw-count').textContent = `${state.called.length} / ${state.set.totalItems} called`;
    $('#board').innerHTML = Array.from({length:state.set.totalItems}, (_,i) => `<span class="${state.latest?.id === i+1 ? 'latest' : state.called.includes(i+1) ? 'called' : ''}">${i+1}</span>`).join('');
    $('#players').innerHTML = state.players.length ? state.players.map(p => `<div class="player-row"><span>${p.online ? '●' : '○'} ${esc(p.name)}</span><small>#${String(p.cardNo).padStart(4,'0')}</small></div>`).join('') : '<span class="muted">The room is waiting for its first player.</span>';
    $('#player-count').textContent = state.players.filter(p=>p.online).length;
    $('#winners').innerHTML = state.winners.length ? state.winners.slice().reverse().map(w=> `<div class="player-row"><span>🏆 ${esc(w.name)}</span><small>${labels[w.stage-1]}${w.claimOrder ? ` · Claim #${w.claimOrder}` : ''}</small></div>`).join('') : '<span class="muted">Who’s taking the first win?</span>';
    $('#claims').innerHTML = state.claims.map(c=> `<article class="panel claim-card"><div class="eyebrow">${orderLabel(c).toUpperCase()}</div><h3>${esc(c.name)} called bingo!</h3><p class="muted">Slip #${String(c.cardNo).padStart(4,'0')} · ${labels[c.stage-1]} · Received ${receiptTime(c.at)}<br>All required numbers have been called.</p><div class="toolbar"><button class="primary" data-review="${esc(c.id)}" data-accept="true">Award win</button><button data-review="${esc(c.id)}" data-accept="false">Reject claim</button></div></article>`).join('');
    const history = state.claimHistory || [];
    $('#claim-history-panel').hidden = !history.length;
    $('#claim-history').innerHTML = labels.map((_, i) => i + 1).reverse().map(stage => {
      const claims = history.filter(c => c.stage === stage).sort((a,b) => a.claimOrder - b.claimOrder);
      if (!claims.length) return '';
      return `<div class="claim-stage"><h3>${labels[stage-1]}</h3>${claims.map(c => `<div class="claim-history-row${c.claimOrder === 1 ? ' first-claim' : ''}"><div><strong>${orderLabel(c)}</strong><span>${esc(c.name)} · Slip #${String(c.cardNo).padStart(4,'0')}</span></div><div><time>${receiptTime(c.at)}</time><span>${{pending:'Awaiting review',accepted:'Awarded',rejected:'Declined'}[c.status]}</span></div></div>`).join('')}</div>`;
    }).join('');
    $('#draw').disabled = manualPaused || state.phase === 'finished' || !!state.claims.length || state.called.length >= state.set.totalItems;
    $('#auto').value = state.autoSeconds;
    if (state.autoSeconds > 0) { savedAutoSeconds = state.autoSeconds; manualPaused = false; }
    const pauseBtn = $('#bingo-pause');
    if (pauseBtn) {
      pauseBtn.disabled = state.phase === 'finished';
      pauseBtn.textContent = manualPaused ? '▶ Resume' : '⏸ Pause';
      pauseBtn.classList.toggle('primary', manualPaused);
    }
    const roundWon = state.winners.some(w => w.stage === state.stage);
    $('#stage').textContent = state.stage === labels.length ? 'Finish game' : `Next round: ${labels[state.stage]}`;
    $('#stage').disabled = state.phase !== 'playing' || !!state.claims.length || !roundWon;
    $('#close-winner').textContent = spectator ? 'Continue watching' : state.claims.length ? 'Review remaining claims' : state.stage === labels.length ? 'Finish game' : `Start next round: ${labels[state.stage]}`;
    if (document.activeElement !== $('#game-set')) $('#game-set').value = state.set.id;
    $('#save-set').disabled = !!state.called.length || !!state.players.length;
    const bonus = state.bonus;
    $('#bonus-panel').hidden = !bonus?.enabled;
    if (bonus?.enabled) {
      $('#bonus-panel').classList.toggle('bonus-revealed', !!bonus.revealed);
      $('#bonus-title').textContent = bonus.revealed ? `Lucky number ${bonus.number} · ${bonus.prize}` : bonus.prize;
      $('#bonus-description').textContent = bonus.revealed
        ? `${bonus.item?.title || ''} · ${bonus.eligibleCount} eligible slips. Every eligible player can claim once. Auto-calling paused for the reveal; resume when ready.`
        : state.phase === 'finished' ? 'The lucky number was not drawn in this game.' : 'A surprise number is chosen when calling starts. When it is drawn, every player who already has it on their slip can claim this extra prize.';
      $('#bonus-claims').innerHTML = bonus.claims.map(c => `<div class="bonus-claim"><div><strong>${esc(c.name)} · Slip #${String(c.cardNo).padStart(4,'0')}</strong><p class="muted small">Claim #${c.claimOrder} · ${receiptTime(c.at)} · ${{pending:'Awaiting approval',accepted:'Prize awarded',rejected:'Declined'}[c.status]}</p></div>${c.status === 'pending' ? `<div class="toolbar"><button class="primary" data-bonus-review="${esc(c.id)}" data-accept="true">Award bonus</button><button data-bonus-review="${esc(c.id)}" data-accept="false">Decline</button></div>` : ''}</div>`).join('');
    }
  }
  $('#bonus-claims').onclick = e => { const button=e.target.closest('[data-bonus-review]'); if(button)command('host:bonus-review',{id:button.dataset.bonusReview,accept:button.dataset.accept==='true'}); };
  $('#claims').onclick = e => { const button = e.target.closest('[data-review]'); if (button) command('host:review',{ id:button.dataset.review,accept:button.dataset.accept === 'true' }); };
  $('#draw').onclick = () => command('host:draw');
  $('#auto').onchange = e => { const sec = Number(e.target.value); if (sec > 0) { savedAutoSeconds = sec; manualPaused = false; } command('host:auto', { seconds: sec }); };
  function toggleBingoPause() {
    if (!state || state.phase === 'finished') return;
    if (!manualPaused) {
      const wasAuto = state.autoSeconds > 0;
      if (wasAuto) savedAutoSeconds = state.autoSeconds;
      manualPaused = true;
      if (wasAuto) command('host:auto', { seconds: 0 });
      $('#phase-label').textContent = '⏸ GAME PAUSED BY HOST';
      render();
      toast('Game paused — press P or Resume to continue.');
    } else {
      manualPaused = false;
      render();
      if (savedAutoSeconds > 0 && state.called.length > 0 && !state.claims.length) {
        command('host:auto', { seconds: savedAutoSeconds });
      }
      toast('Game resumed!');
    }
  }
  if ($('#bingo-pause')) $('#bingo-pause').onclick = toggleBingoPause;
  $('#stage').onclick = () => { if (confirm(state.stage === labels.length ? 'Finish this game?' : `Start ${labels[state.stage]}? All marks and calls will clear; everyone keeps their slip numbers.`)) command('host:stage'); };
  $('#save-set').onclick = () => command('host:configure',{setId:Number($('#game-set').value),venue:state.settings.venue,dj:state.settings.dj,prizes:state.settings.prizes});
  $('#reset').onclick = () => { if (confirm('Start a new game? Existing slips and calls will be cleared, and connected players will receive fresh slips.')) command('host:reset',{setId:Number($('#game-set').value)}); };
  if ($('#stop-to-menu')) $('#stop-to-menu').onclick = () => {
    if (!confirm('Stop this FlashBingo game and return to the Main Menu?')) return;
    if (socket?.connected) {
      socket.timeout(3000).emit('host:reset', { setId: Number($('#game-set').value || state?.set?.id || 1) }, () => { location.href = '/platform'; });
    } else {
      location.href = '/platform';
    }
  };
  $('#fullscreen').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  $('#close-winner').onclick = () => {
    $('#winner-modal').close();
    if (!spectator && !$('#stage').disabled) command('host:stage');
  };
  document.addEventListener('keydown', e => {
    if (spectator || ['INPUT','TEXTAREA','SELECT','BUTTON'].includes(document.activeElement.tagName) || $('#winner-modal').open) return;
    if (e.code === 'KeyP') { e.preventDefault(); toggleBingoPause(); return; }
    if (e.code === 'Space') { e.preventDefault(); if (!$('#draw').disabled) command('host:draw'); }
  });
  let qrBusy=false;
  async function refreshQR() {
    if(qrBusy) return; qrBusy=true;
    try { const data = await (await fetch('/api/bingo/qr',{cache:'no-store'})).json(); if ($('#qr').src !== data.qr) $('#qr').src=data.qr; $('#join-url').textContent=data.url.replace('http://',''); $('#join-hint').textContent=data.offline?'Connect the host PC to Wi-Fi to invite players.':'Join the same Wi-Fi as the host.'; } catch {} finally {qrBusy=false;}
  }
  refreshQR(); setInterval(refreshQR,3000); window.addEventListener('online',refreshQR);
  try {
    const sets = await (await fetch('/api/bingo/sets')).json();
    $('#game-set').innerHTML = sets.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('');
    let auth = {};
    if (!spectator) {
      const response = await fetch('/api/platform/host-token',{cache:'no-store'});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      auth = {role:'host',token:result.token};
    }
    socket=io('/bingo',{auth});
    socket.on('connect',()=> {$('#connection').textContent=spectator?'Live spectator screen':'Host connected'; refreshQR();});
    socket.on('disconnect',()=> $('#connection').textContent='Reconnecting…');
    socket.on('connect_error',error=>toast(error.message));
    socket.on('state', data=> {state=data;render();});
    socket.on('branding', brand=> {if(state){state.branding=brand;render();}});
    socket.on('winner',winner=> {$('#winner-name').textContent=winner.name;$('#winner-prize').textContent=[labels[winner.stage-1],winner.prize,winner.claimOrder ? orderLabel(winner) : ''].filter(Boolean).join(' · ');if(!$('#winner-modal').open)$('#winner-modal').showModal();});
    socket.on('bonus:winner', winner => toast(`${winner.name} · Lucky number ${winner.number} · ${winner.prize} awarded!`));
    socket.on('reaction',data=> { const el=document.createElement('div');el.className='reaction-float';el.style.textAlign='center';el.textContent=data.emoji;if(data.name){const sp=document.createElement('div');sp.style.cssText='font-size:13px;font-weight:700;background:#0009;padding:2px 10px;border-radius:99px;color:#fff;margin-top:2px';sp.textContent=data.name;el.append(sp);}el.style.left=`${15+Math.random()*70}%`;document.body.append(el);setTimeout(()=>el.remove(),3200); });
  } catch(error) {toast(error.message);$('#connection').textContent='Host unavailable';$('#host-controls').hidden=true;}
})();
