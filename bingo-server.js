import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomInt } from 'node:crypto';
import Cards from './bingo-cards.cjs';
import { stagesFor, meetsPattern } from './bingo-rules.js';

export function attachBingo({ app, io, currentJoinInfo, baseDir, stateDir, branding }) {
  const sets = JSON.parse(fs.readFileSync(path.join(baseDir, 'data/bingo-sets.json'), 'utf8'));
  const ns = io.of('/bingo');
  const hostToken = randomUUID();
  const stateFile = path.join(stateDir, 'bingo-state.json');
  const clean = (value, length) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, length);
  const local = address => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
  let timer = null;
  let state = fresh(sets[0].id);
  function fresh(setId, settings = {}) {
    return { session: randomUUID(), roundId: randomUUID(), roundHistory: [], pack: randomUUID(), setId, rulesVersion: 2, phase: 'lobby', called: [], stage: 1,
      nextCard: 1, players: {}, claims: [], winners: [], bonus: null, settings: { venue: '', dj: '', prizes: ['', '', '', ''], ...settings }, autoSeconds: 0 };
  }
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (sets.some(s => s.id === saved.setId) && saved.players && Array.isArray(saved.called)) {
      state = saved;
      // Existing rounds keep their original patterns and claim history.
      // Pre-game lobbies adopt four stages while keeping issued slips.
      state.rulesVersion ??= state.phase === 'lobby' && !state.called.length && !state.claims.length ? 2 : 1;
      state.autoSeconds = 0;
      for (const p of Object.values(state.players)) p.online = false;
    }
  } catch {}
  state.roundId ??= randomUUID();
  state.roundHistory ??= [];
  // Older saves already stored claims in server receipt order. Preserve that
  // order when adding explicit per-stage positions, including reviewed claims.
  const stageOrders = new Map();
  for (const claim of state.claims) {
    const previous = stageOrders.get(claim.stage) ?? 0;
    if (!Number.isInteger(claim.claimOrder) || claim.claimOrder <= previous) claim.claimOrder = previous + 1;
    stageOrders.set(claim.stage, claim.claimOrder);
  }
  for (const winner of state.winners) {
    const claim = state.claims.find(c => c.cardNo === winner.cardNo && c.stage === winner.stage && c.status === 'accepted');
    if (claim) Object.assign(winner, { claimId: claim.id, claimOrder: claim.claimOrder, claimedAt: claim.at });
  }
  const currentSet = () => sets.find(s => s.id === state.setId);
  function save() {
    fs.mkdirSync(stateDir, { recursive: true });
    const temporary = stateFile + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(state));
    fs.renameSync(temporary, stateFile);
  }
  function evaluation(player) { return Cards.evaluate(player.card, new Set(player.marks)); }
  const qualifies = (ev, stage) => meetsPattern(ev, stagesFor(state)[stage - 1]);
  function bonusSummary() {
    const bonus = state.bonus;
    if (!bonus) return { enabled: state.stage === 1 && state.phase === 'lobby' && !!branding().luckyNumberPrize,
      prize: state.stage === 1 && state.phase === 'lobby' ? branding().luckyNumberPrize : '', revealed: false, number: null, claims: [] };
    return { enabled: true, prize: bonus.prize, revealed: bonus.revealed,
      number: bonus.revealed ? bonus.number : null,
      item: bonus.revealed ? currentSet().items.find(i => i.id === bonus.number) : null,
      drawnAt: bonus.drawnAt, eligibleCount: bonus.revealed ? bonus.eligible.length : null,
      claims: bonus.claims.map(({ token, ...claim }) => claim) };
  }
  function armBonus() {
    if (state.stage !== 1 || state.called.length || state.bonus || !branding().luckyNumberPrize) return;
    const onSlips = new Set(Object.values(state.players).flatMap(p => p.card.grid.flat()).filter(id => id > 0));
    const pool = currentSet().items.filter(i => !onSlips.size || onSlips.has(i.id));
    state.bonus = { prize: branding().luckyNumberPrize, number: pool[randomInt(pool.length)].id,
      revealed: false, drawnAt: null, eligible: [], claims: [] };
  }
  function summary() {
    const set = currentSet();
    return { session: state.session, roundId: state.roundId, set: { id: set.id, name: set.name, type: set.type, totalItems: set.totalItems },
      phase: state.phase, called: state.called, latest: set.items.find(i => i.id === state.called.at(-1)) ?? null,
      recent: state.called.slice(-6).reverse().map(id => set.items.find(i => i.id === id)),
      stage: state.stage, stages: stagesFor(state), settings: { ...state.settings, venue: branding().venueName,
        dj: branding().hostName, prizes: stagesFor(state).map(s => branding().prizes[s.prizeKey] || '') },
      branding: branding(), autoSeconds: state.autoSeconds, bonus: bonusSummary(),
      players: Object.values(state.players).map(p => ({ cardNo: p.cardNo, name: p.name, online: p.online })),
      winners: state.winners.slice(-20), claims: state.claims.filter(c => c.status === 'pending').map(({ token, ...claim }) => claim),
      claimHistory: state.claims.map(({ token, ...claim }) => claim) };
  }
  function personal(player) {
    const set = currentSet();
    return { session: state.session, roundId: state.roundId, name: player.name, cardNo: player.cardNo, card: player.card, marks: player.marks,
      items: set.items.filter(i => player.card.grid.flat().includes(i.id)), evaluation: evaluation(player), canClaim: qualifies(evaluation(player), state.stage), cornerIds: Cards.cornerIds(player.card),
      claim: state.claims.filter(c => c.token === player.token && c.stage === state.stage).at(-1) ?? null,
      bonus: { eligible: !!state.bonus?.eligible.includes(player.token),
        claim: state.bonus?.claims.find(c => c.token === player.token) ?? null } };
  }
  function emit() {
    ns.emit('state', summary());
    for (const socket of ns.sockets.values()) {
      const player = state.players[socket.data.playerToken];
      if (player) socket.emit('card', personal(player));
    }
  }
  function commit() { save(); emit(); }
  function pause() { if (timer) clearInterval(timer); timer = null; state.autoSeconds = 0; }
  function draw() {
    if (state.claims.some(c => c.status === 'pending')) throw new Error('Review the pending bingo claim before drawing.');
    if (state.phase === 'finished') throw new Error('Start a new game before drawing.');
    const remaining = currentSet().items.filter(i => !state.called.includes(i.id));
    if (!remaining.length) { pause(); commit(); return; }
    armBonus();
    state.phase = 'playing';
    state.called.push(remaining[randomInt(remaining.length)].id);
    if (state.bonus && !state.bonus.revealed && state.called.at(-1) === state.bonus.number) {
      state.bonus.revealed = true;
      state.bonus.drawnAt = Date.now();
      state.bonus.eligible = Object.values(state.players).filter(p => p.card.grid.flat().includes(state.bonus.number)).map(p => p.token);
      pause();
    }
    if (remaining.length === 1) pause();
    commit();
  }
  app.get('/api/platform/host-token', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!local(req.socket.remoteAddress)) return res.status(403).json({ error: 'Open the host screen on the hosting PC using localhost.' });
    res.json({ token: hostToken });
  });
  app.get('/api/bingo/sets', (_req, res) => res.json(sets.map(({ items, ...set }) => set)));
  app.get('/api/bingo/qr', async (_req, res, next) => {
    try { res.set('Cache-Control', 'no-store').json(await currentJoinInfo('/bingo')); } catch (error) { next(error); }
  });
  app.get('/bingo', (_req, res) => res.sendFile(path.join(baseDir, 'public/bingo/player.html')));
  app.get('/bingo/host', (_req, res) => res.sendFile(path.join(baseDir, 'public/bingo/host.html')));
  app.get('/bingo/screen', (_req, res) => res.sendFile(path.join(baseDir, 'public/bingo/host.html')));
  ns.use((socket, next) => {
    if (socket.handshake.auth?.role === 'host') {
      if (socket.handshake.auth.token !== hostToken || !local(socket.handshake.address)) return next(new Error('Host controls are available on the hosting PC only.'));
      socket.data.host = true;
    }
    next();
  });
  ns.on('connection', socket => {
    socket.emit('state', summary());
    const handle = (event, callback, hostOnly = false) => socket.on(event, (data = {}, ack = () => {}) => {
      if (typeof ack !== 'function') ack = () => {};
      try {
        if (hostOnly && !socket.data.host) throw new Error('Only the host can do that.');
        const result = callback(data ?? {});
        ack({ ok: true, ...result });
      } catch (error) { ack({ ok: false, error: error.message }); }
    });
    handle('join', data => {
      let player = typeof data.token === 'string' ? state.players[data.token] : null;
      if (!player) {
        const name = clean(data.name, 24);
        if (!name) throw new Error('Enter your name to receive a slip.');
        // Reclaim an offline player's existing slip if they got kicked off and scanned the QR code in a fresh browser
        const offlineMatch = Object.values(state.players).find(p => !p.online && p.name.toLowerCase() === name.toLowerCase());
        if (offlineMatch) {
          player = offlineMatch;
        } else {
          if (Object.keys(state.players).length >= 500) throw new Error('This game has reached 500 players.');
          const token = randomUUID();
          const cardNo = state.nextCard++;
          const duplicate = Object.values(state.players).some(p => p.name.toLowerCase() === name.toLowerCase());
          player = { token, name: duplicate ? `${name} #${cardNo}` : name, cardNo,
            card: Cards.generate(currentSet(), state.pack, cardNo), marks: [], online: true };
          state.players[token] = player;
        }
      }
      socket.data.playerToken = player.token;
      player.online = true;
      commit();
      return { token: player.token };
    });
    handle('mark', ({ id, roundId }) => {
      if (roundId !== state.roundId) throw new Error('This round has changed. Refresh your page and try again.');
      const p = state.players[socket.data.playerToken];
      if (!p) throw new Error('Join the game first.');
      if (!state.called.includes(id) || !p.card.grid.flat().includes(id)) throw new Error('That square has not been called yet.');
      if (p.marks.includes(id)) p.marks = p.marks.filter(v => v !== id); else p.marks.push(id);
      commit();
    });
    handle('claim', ({ roundId }) => {
      const receivedAt = Date.now();
      if (roundId !== state.roundId) throw new Error('This round has changed. Refresh your page and try again.');
      const p = state.players[socket.data.playerToken];
      if (!p || state.phase !== 'playing') throw new Error('Wait for the game to start.');
      if (state.winners.some(w => w.cardNo === p.cardNo && w.stage === state.stage)) throw new Error('You have already won this stage.');
      if (!qualifies(evaluation(p), state.stage)) throw new Error('Your marked slip does not complete the current winning pattern yet.');
      if (state.claims.some(c => c.token === p.token && c.status === 'pending')) throw new Error('Your claim is already with the host.');
      pause();
      // Synchronous allocation breaks even same-millisecond ties. Phone clocks
      // and the host's later review order never affect the receipt position.
      const claimOrder = 1 + state.claims.reduce((max, c) => c.stage === state.stage ? Math.max(max, c.claimOrder) : max, 0);
      state.claims.push({ id: randomUUID(), token: p.token, cardNo: p.cardNo, name: p.name, stage: state.stage,
        status: 'pending', at: receivedAt, claimOrder, roundId: state.roundId });
      commit();
      return { claimOrder, receivedAt };
    });
    const BINGO_REACTIONS = new Set(['👍', '👏', '❤️', '😂', '🔥', '🍺', '🎉', '🤯', '🤡', '💩', '🖕']);
    handle('reaction', ({ emoji }) => {
      const p = state.players[socket.data.playerToken];
      if (!p || !BINGO_REACTIONS.has(emoji) || Date.now() - (socket.data.lastReaction ?? 0) < 350) return;
      socket.data.lastReaction = Date.now();
      ns.emit('reaction', { emoji, name: p.name });
    });
    handle('bonus:claim', () => {
      const receivedAt = Date.now();
      const p = state.players[socket.data.playerToken], bonus = state.bonus;
      const wasDrawn = bonus?.revealed && (state.called.includes(bonus.number) || state.roundHistory.some(r => r.called.includes(bonus.number)));
      if (!p || !wasDrawn) throw new Error('Wait until the lucky number is drawn.');
      if (!bonus.eligible.includes(p.token) || !p.card.grid.flat().includes(bonus.number)) throw new Error('Your slip was not eligible when the lucky number was drawn.');
      if (bonus.claims.some(c => c.token === p.token)) throw new Error('This slip has already claimed the lucky-number prize.');
      const claim = { id: randomUUID(), token: p.token, cardNo: p.cardNo, name: p.name,
        status: 'pending', at: receivedAt, claimOrder: bonus.claims.length + 1 };
      bonus.claims.push(claim);
      commit();
      return { claimOrder: claim.claimOrder, receivedAt };
    });
    handle('host:bonus-review', ({ id, accept }) => {
      const bonus = state.bonus;
      const claim = bonus?.claims.find(c => c.id === id && c.status === 'pending');
      if (!claim) throw new Error('This bonus claim has already been reviewed.');
      if (accept && (!bonus.revealed || !bonus.eligible.includes(claim.token) || !state.players[claim.token]?.card.grid.flat().includes(bonus.number))) throw new Error('This slip does not qualify for the bonus.');
      claim.status = accept ? 'accepted' : 'rejected';
      if (accept) ns.emit('bonus:winner', { name: claim.name, cardNo: claim.cardNo, prize: bonus.prize, number: bonus.number });
      commit();
    }, true);
    handle('host:configure', ({ setId, venue, dj, prizes }) => {
      if (state.called.length || Object.keys(state.players).length) throw new Error('Start a new game to change the set or setup after players join.');
      if (!sets.some(s => s.id === Number(setId))) throw new Error('Choose a valid game set.');
      state.setId = Number(setId);
      state.settings = { venue: clean(venue, 70), dj: clean(dj, 50), prizes: stagesFor(state).map((_, i) => clean(prizes?.[i], 100)) };
      commit();
    }, true);
    handle('host:draw', draw, true);
    handle('host:auto', ({ seconds }) => {
      pause();
      if (Number(seconds) !== 0) {
        if (![6, 8, 10, 15, 20].includes(Number(seconds))) throw new Error('Choose a supported interval.');
        if (state.phase === 'finished' || state.claims.some(c => c.status === 'pending')) throw new Error('Review pending claims or start a new game first.');
        state.autoSeconds = Number(seconds);
        timer = setInterval(() => { try { draw(); } catch { pause(); commit(); } }, state.autoSeconds * 1000);
        timer.unref();
      }
      commit();
    }, true);
    handle('host:stage', ({ roundId }) => {
      if (roundId !== state.roundId) throw new Error('This round has already changed. Refresh the host screen.');
      if (state.claims.some(c => c.status === 'pending')) throw new Error('Review the pending claims first.');
      if (state.phase !== 'playing' || !state.winners.some(w => w.stage === state.stage)) throw new Error('Award a bingo winner for this round before continuing.');
      pause();
      state.roundHistory.push({ roundId: state.roundId, stage: state.stage, called: [...state.called], completedAt: Date.now() });
      if (state.stage < stagesFor(state).length) {
        state.stage++;
        state.roundId = randomUUID();
        state.phase = 'lobby';
        state.called = [];
        for (const player of Object.values(state.players)) player.marks = [];
      } else state.phase = 'finished';
      commit();
    }, true);
    handle('host:review', ({ id, accept }) => {
      const claim = state.claims.find(c => c.id === id && c.status === 'pending');
      if (!claim) throw new Error('This claim has already been reviewed.');
      const p = state.players[claim.token];
      if (accept && !qualifies(Cards.evaluate(p.card, new Set(state.called)), claim.stage)) throw new Error('The called numbers do not support this claim.');
      claim.status = accept ? 'accepted' : 'rejected';
      if (accept) {
        const winner = { cardNo: claim.cardNo, name: claim.name, stage: claim.stage, prize: summary().settings.prizes[claim.stage - 1],
          claimId: claim.id, claimOrder: claim.claimOrder, claimedAt: claim.at };
        state.winners.push(winner);
        ns.emit('winner', winner);
      }
      commit();
    }, true);
    handle('host:reset', ({ setId }) => {
      if (state.bonus?.claims.some(c => c.status === 'pending')) throw new Error('Review the pending lucky-number claims before starting a new game.');
      if (!sets.some(s => s.id === Number(setId ?? state.setId))) throw new Error('Choose a valid game set.');
      pause();
      state = fresh(Number(setId ?? state.setId), state.settings);
      commit();
    }, true);
    socket.on('disconnect', () => {
      const token = socket.data.playerToken;
      if (state.players[token]) {
        state.players[token].online = [...ns.sockets.values()].some(s => s.data.playerToken === token);
        commit();
      }
    });
  });
  return { close: pause, refreshBranding: emit };
}
