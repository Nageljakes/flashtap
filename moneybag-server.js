import path from 'node:path';
import { randomUUID, randomInt } from 'node:crypto';

const AVATARS = ['🦊', '🐼', '🦁', '🐸', '🐙', '🦄', '🐝', '🦖', '🐧', '🐨', '🐯', '🦋', '🐳', '🦉', '🦝', '🦩', '🐢', '🦀'];
const REACTION_EMOJIS = {
  thumbsup: '👍', heart: '❤️', laugh: '😂', fire: '🔥', beer: '🍺',
  party: '🎉', mindblown: '🤯', clown: '🤡', poop: '💩', middlefinger: '🖕',
};
const ALLOWED_EMOJI_GLYPHS = new Set(Object.values(REACTION_EMOJIS));
const REACTION_MIN_INTERVAL_MS = 450;

const ROUND_PICKS = [5, 4, 3, 2]; // 16 bags -> 1 lucky + 5 + 4 + 3 + 2 = 15 -> Final 2 bags!
const BANKER_FACTORS = [0.54, 0.66, 0.78, 0.88, 0.95];

const PRESETS = [
  {
    id: 'pub-night',
    name: 'Pub Night (R1 – R1,000)',
    currency: 'R',
    amounts: [1, 5, 10, 20, 30, 50, 75, 100, 150, 200, 250, 350, 500, 650, 800, 1000],
  },
  {
    id: 'big-night',
    name: 'Big Night (R1 – R10,000)',
    currency: 'R',
    amounts: [1, 5, 10, 25, 50, 100, 150, 250, 500, 750, 1000, 1500, 2500, 5000, 7500, 10000],
  },
  {
    id: 'bar-party',
    name: 'Bar Tab & Party (R5 – R500)',
    currency: 'R',
    amounts: [5, 10, 15, 20, 25, 35, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500],
  },
];

function clip(s, n) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
}

function hashName(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) | 0;
  return Math.abs(h);
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatMoney(amount, currency = 'R') {
  const n = Number(amount) || 0;
  return `${currency}${n.toLocaleString('en-US')}`;
}

function roundOffer(val) {
  if (val >= 2000) return Math.max(50, Math.round(val / 50) * 50);
  if (val >= 500) return Math.max(25, Math.round(val / 25) * 25);
  if (val >= 100) return Math.max(10, Math.round(val / 10) * 10);
  if (val >= 20) return Math.max(5, Math.round(val / 5) * 5);
  return Math.max(1, Math.round(val));
}

export function attachMoneyBag({ app, io, currentJoinInfo, baseDir, branding }) {
  const ns = io.of('/moneybag');

  const game = {
    presetId: PRESETS[0].id,
    currency: PRESETS[0].currency,
    boardAmounts: [...PRESETS[0].amounts],
    phase: 'lobby', // lobby | pick_lucky | open_bags | banker | final_choice | finished
    paused: false,
    players: new Map(),      // id -> { id, token, name, avatar, sockets: Set, lastReactionAt }
    playerTokens: new Map(), // token -> id
    contestant: null,        // { id, name, avatar }
    bags: [],                // [{ number: 1..16, amount, opened: bool, isLucky: bool }]
    luckyBagNumber: null,
    roundIndex: 0,           // 0..3 for normal rounds, 4 for final 2 bags
    picksLeftInRound: 0,
    totalPicksInRound: 0,
    lastOpened: null,        // { number, amount, isHigh, ts }
    bankerOffer: 0,
    offerHistory: [],        // [{ round, offer, accepted }]
    crowdVotes: new Map(),   // playerId -> 'deal' | 'open'
    outcome: null,           // { type: 'deal'|'keep'|'swap', wonAmount, luckyAmount, otherAmount, bestOffer, swappedToNumber }
    shooterWinners: new Set(),
    shooterTriggerPicks: new Set(),
    shooterTimer: null,
  };

  function connectedPlayers() {
    return [...game.players.values()].filter((p) => p.sockets.size > 0);
  }

  function uniqueName(raw) {
    const existing = [...game.players.values()];
    const clash = existing.find((p) => p.name.toLowerCase() === raw.toLowerCase());
    if (!clash) return raw;
    const taken = new Set(existing.map((p) => p.name.toLowerCase()));
    for (let n = 2; ; n++) {
      const suffix = ` ${n}`;
      const cand = `${clash.name.slice(0, 16 - suffix.length)}${suffix}`;
      if (!taken.has(cand.toLowerCase())) return cand;
    }
  }

  function makePlayer(name) {
    return {
      id: randomUUID(),
      token: randomUUID(),
      name,
      avatar: AVATARS[hashName(name) % AVATARS.length],
      sockets: new Set(),
      lastReactionAt: 0,
    };
  }

  function initBags() {
    const shuffled = shuffle([...game.boardAmounts]);
    game.bags = shuffled.map((amount, idx) => ({
      number: idx + 1,
      amount,
      opened: false,
      isLucky: false,
    }));
  }

  function highThreshold() {
    const sorted = [...game.boardAmounts].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 100;
  }

  function computeBankerOffer() {
    const remaining = game.bags.filter((b) => !b.opened).map((b) => b.amount);
    if (!remaining.length) return 0;
    const mean = remaining.reduce((sum, v) => sum + v, 0) / remaining.length;
    const factor = BANKER_FACTORS[Math.min(game.roundIndex, BANKER_FACTORS.length - 1)] ?? 0.75;
    const jitter = 0.94 + (randomInt(13) / 100); // 0.94..1.06
    const raw = mean * factor * jitter;
    const maxRem = Math.max(...remaining);
    const minRem = Math.min(...remaining);
    const clamped = Math.min(maxRem * 0.96, Math.max(minRem, raw));
    return roundOffer(clamped);
  }

  function crowdSummary() {
    let deal = 0;
    let open = 0;
    for (const v of game.crowdVotes.values()) {
      if (v === 'deal') deal++;
      else if (v === 'open') open++;
    }
    return { deal, open, total: deal + open };
  }

  function statePayloadFor(socketId) {
    const sock = ns.sockets.get(socketId);
    const playerId = sock?.data.playerId ?? null;
    const isFinished = game.phase === 'finished';
    const sortedBoard = [...game.boardAmounts].sort((a, b) => a - b);
    const openedAmounts = new Set(game.bags.filter((b) => b.opened).map((b) => b.amount));
    const board = sortedBoard.map((amount, idx) => ({
      amount,
      side: idx < Math.floor(sortedBoard.length / 2) ? 'low' : 'high',
      eliminated: openedAmounts.has(amount),
    }));
    const bags = game.bags.map((b) => ({
      number: b.number,
      opened: b.opened,
      isLucky: b.isLucky,
      amount: (b.opened || isFinished) ? b.amount : null,
      isHigh: (b.opened || isFinished) ? b.amount >= highThreshold() : null,
    }));
    const otherUnopened = game.bags.find((b) => !b.opened && !b.isLucky) ?? null;

    return {
      phase: game.phase,
      paused: game.paused,
      currency: game.currency,
      presetId: game.presetId,
      presets: PRESETS.map((p) => ({ id: p.id, name: p.name, currency: p.currency, amounts: p.amounts })),
      branding: branding(),
      contestant: game.contestant,
      isContestant: !!playerId && !!game.contestant?.id && game.contestant.id === playerId,
      players: connectedPlayers().map((p) => ({ id: p.id, name: p.name, avatar: p.avatar })),
      playerCount: connectedPlayers().length,
      board,
      bags,
      luckyBagNumber: game.luckyBagNumber,
      otherFinalBagNumber: otherUnopened ? otherUnopened.number : null,
      roundNumber: game.roundIndex + 1,
      picksLeftInRound: game.picksLeftInRound,
      lastOpened: game.lastOpened,
      bankerOffer: game.bankerOffer,
      offerHistory: game.offerHistory,
      crowd: crowdSummary(),
      yourVote: playerId ? (game.crowdVotes.get(playerId) ?? null) : null,
      outcome: game.outcome,
    };
  }

  function broadcastState() {
    for (const [id, sock] of ns.sockets) {
      sock.emit('mb:state', statePayloadFor(id));
    }
  }

  function clearShooterTimer() {
    if (game.shooterTimer) {
      clearTimeout(game.shooterTimer);
      game.shooterTimer = null;
    }
  }

  function scheduleRoundShooters(picksInRound) {
    game.shooterTriggerPicks.clear();
    game.totalPicksInRound = picksInRound;
    // Skip Round 1 so the first surprise shooter arrives after the opening Banker offer
    if (game.roundIndex < 1) return;
    const count = Math.min(picksInRound, Math.max(0, branding().shootersPerRound ?? 1));
    if (count <= 0 || picksInRound <= 0) return;
    const picks = [];
    for (let i = 1; i <= picksInRound; i++) picks.push(i);
    for (let i = picks.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [picks[i], picks[j]] = [picks[j], picks[i]];
    }
    for (const p of picks.slice(0, count)) game.shooterTriggerPicks.add(p);
  }

  function resetToLobby() {
    clearShooterTimer();
    game.shooterTriggerPicks.clear();
    game.phase = 'lobby';
    game.paused = false;
    game.contestant = null;
    game.bags = [];
    game.luckyBagNumber = null;
    game.roundIndex = 0;
    game.picksLeftInRound = 0;
    game.totalPicksInRound = 0;
    game.lastOpened = null;
    game.bankerOffer = 0;
    game.offerHistory = [];
    game.crowdVotes.clear();
    game.outcome = null;
    broadcastState();
  }

  function startWithContestant(contestantObj) {
    clearShooterTimer();
    game.shooterTriggerPicks.clear();
    game.contestant = contestantObj;
    game.paused = false;
    game.luckyBagNumber = null;
    game.roundIndex = 0;
    game.picksLeftInRound = ROUND_PICKS[0];
    game.totalPicksInRound = ROUND_PICKS[0];
    game.lastOpened = null;
    game.bankerOffer = 0;
    game.offerHistory = [];
    game.crowdVotes.clear();
    game.outcome = null;
    initBags();
    game.phase = 'pick_lucky';
    broadcastState();
    ns.emit('mb:announce', {
      type: 'contestant',
      text: `${contestantObj.name} is in the hot seat! Pick your lucky bag!`,
    });
  }

  function chooseLuckyBag(bagNumber) {
    if (game.paused || game.phase !== 'pick_lucky') return;
    const bag = game.bags.find((b) => b.number === bagNumber && !b.opened);
    if (!bag) return;
    bag.isLucky = true;
    game.luckyBagNumber = bag.number;
    game.roundIndex = 0;
    game.picksLeftInRound = ROUND_PICKS[0];
    scheduleRoundShooters(game.picksLeftInRound);
    game.phase = 'open_bags';
    broadcastState();
    ns.emit('mb:announce', {
      type: 'lucky_picked',
      text: `Bag number ${bag.number} is locked in! Open ${game.picksLeftInRound} bags to get your first Banker offer.`,
    });
  }

  function openBag(bagNumber) {
    if (game.paused || game.phase !== 'open_bags') return;
    const bag = game.bags.find((b) => b.number === bagNumber && !b.opened && !b.isLucky);
    if (!bag) return;
    bag.opened = true;
    const isHigh = bag.amount >= highThreshold();
    game.lastOpened = { number: bag.number, amount: bag.amount, isHigh, ts: Date.now() };
    game.picksLeftInRound = Math.max(0, game.picksLeftInRound - 1);
    const pickNum = game.totalPicksInRound - game.picksLeftInRound;
    const fireShooter = game.shooterTriggerPicks.delete(pickNum);

    const unopenedCount = game.bags.filter((b) => !b.opened).length;
    if (game.picksLeftInRound === 0 || unopenedCount <= 2) {
      game.bankerOffer = computeBankerOffer();
      game.crowdVotes.clear();
      game.phase = 'banker';
      broadcastState();
      ns.emit('mb:announce', {
        type: 'banker_call',
        text: `Bag ${bag.number} had ${formatMoney(bag.amount, game.currency)}. Hold on — the Banker is calling with an offer of ${formatMoney(game.bankerOffer, game.currency)}! Take the money, or open the bag?`,
      });
    } else {
      broadcastState();
      ns.emit('mb:announce', {
        type: isHigh ? 'open_high' : 'open_low',
        text: isHigh
          ? `Ouch! Bag ${bag.number} had ${formatMoney(bag.amount, game.currency)}.`
          : `Nice! Bag ${bag.number} was only ${formatMoney(bag.amount, game.currency)}.`,
      });
    }
    if (fireShooter) {
      clearShooterTimer();
      game.shooterTimer = setTimeout(() => {
        game.shooterTimer = null;
        if (!game.paused && game.phase !== 'lobby' && game.phase !== 'finished') triggerShooterDrop();
      }, 1200);
    }
  }

  function handleBankerDecision(decision) {
    if (game.paused || game.phase !== 'banker') return;
    const luckyBag = game.bags.find((b) => b.isLucky);
    const otherBag = game.bags.find((b) => !b.opened && !b.isLucky);
    const bestOffer = Math.max(game.bankerOffer, ...game.offerHistory.map((o) => o.offer), 0);

    if (decision === 'deal') {
      game.offerHistory.push({ round: game.roundIndex + 1, offer: game.bankerOffer, accepted: true });
      game.outcome = {
        type: 'deal',
        wonAmount: game.bankerOffer,
        luckyAmount: luckyBag?.amount ?? 0,
        otherAmount: otherBag?.amount ?? null,
        bestOffer,
        swappedToNumber: null,
      };
      game.phase = 'finished';
      broadcastState();
      ns.emit('mb:announce', {
        type: 'deal_win',
        text: `Deal! ${game.contestant?.name ?? 'Our player'} takes ${formatMoney(game.bankerOffer, game.currency)}! And inside their lucky bag number ${game.luckyBagNumber} was ${formatMoney(luckyBag?.amount ?? 0, game.currency)}!`,
      });
      return;
    }

    // Refused the Banker ("open the bag")
    game.offerHistory.push({ round: game.roundIndex + 1, offer: game.bankerOffer, accepted: false });
    const unopenedCount = game.bags.filter((b) => !b.opened).length;
    if (unopenedCount <= 2) {
      game.phase = 'final_choice';
      broadcastState();
      ns.emit('mb:announce', {
        type: 'final_choice',
        text: `No deal! Only two bags remain — Bag ${game.luckyBagNumber} and Bag ${otherBag?.number}. Will you keep your bag, or swap?`,
      });
      return;
    }
    game.roundIndex++;
    game.picksLeftInRound = ROUND_PICKS[game.roundIndex] ?? 1;
    scheduleRoundShooters(game.picksLeftInRound);
    game.phase = 'open_bags';
    broadcastState();
    ns.emit('mb:announce', {
      type: 'no_deal',
      text: `No deal! Open ${game.picksLeftInRound} more bag${game.picksLeftInRound === 1 ? '' : 's'}!`,
    });
  }

  function handleFinalChoice(choice) {
    if (game.paused || game.phase !== 'final_choice') return;
    const luckyBag = game.bags.find((b) => b.isLucky);
    const otherBag = game.bags.find((b) => !b.opened && !b.isLucky);
    if (!luckyBag || !otherBag) return;
    const bestOffer = Math.max(...game.offerHistory.map((o) => o.offer), 0);
    const swapped = choice === 'swap';
    const wonAmount = swapped ? otherBag.amount : luckyBag.amount;
    game.outcome = {
      type: swapped ? 'swap' : 'keep',
      wonAmount,
      luckyAmount: luckyBag.amount,
      otherAmount: otherBag.amount,
      bestOffer,
      swappedToNumber: swapped ? otherBag.number : null,
    };
    game.phase = 'finished';
    broadcastState();
    ns.emit('mb:announce', {
      type: 'final_win',
      text: swapped
        ? `${game.contestant?.name ?? 'Our player'} swapped to Bag ${otherBag.number} and won ${formatMoney(wonAmount, game.currency)}! Their original bag had ${formatMoney(luckyBag.amount, game.currency)}.`
        : `${game.contestant?.name ?? 'Our player'} kept Bag ${luckyBag.number} and won ${formatMoney(wonAmount, game.currency)}!`,
    });
  }

  function triggerShooterDrop() {
    const online = connectedPlayers();
    if (!online.length) return null;
    let eligible = online.filter((p) => !game.shooterWinners.has(p.id));
    if (!eligible.length) {
      game.shooterWinners.clear();
      eligible = online;
    }
    const winner = eligible[randomInt(eligible.length)];
    game.shooterWinners.add(winner.id);
    const cfg = branding();
    const prizeLabel = cfg.shooterLabel || 'Free Shooter at the Bar!';
    const claimCode = `MB-${100 + randomInt(900)}`;
    const payload = {
      id: randomUUID(),
      winnerId: winner.id,
      winnerName: winner.name,
      winnerAvatar: winner.avatar,
      prizeLabel,
      claimCode,
      spokenAnnouncement: `Surprise shooter alert! Congratulations ${winner.name}, you just won a ${prizeLabel}`,
    };
    ns.emit('mb:shooter_drop', payload);
    return payload;
  }

  // ---------------------------------------------------------------- sockets
  ns.on('connection', (socket) => {
    socket.on('host:register', () => {
      socket.join('host');
      socket.emit('mb:state', statePayloadFor(socket.id));
    });

    socket.on('player:join', ({ name, token } = {}) => {
      if (typeof name !== 'string') return;
      const clean = clip(name, 16);
      if (!clean) {
        socket.emit('player:join_error', { error: 'Please type your name first' });
        return;
      }
      let player = game.players.get(socket.data.playerId);
      if (!player && typeof token === 'string') player = game.players.get(game.playerTokens.get(token));
      if (!player) {
        const offline = [...game.players.values()].find(
          (p) => p.sockets.size === 0 && p.name.toLowerCase() === clean.toLowerCase()
        );
        if (offline) {
          player = offline;
        } else {
          player = makePlayer(uniqueName(clean));
          game.players.set(player.id, player);
          game.playerTokens.set(player.token, player.id);
        }
      }
      socket.data.playerId = player.id;
      player.sockets.add(socket.id);
      socket.emit('player:joined', { id: player.id, token: player.token, name: player.name, avatar: player.avatar });
      broadcastState();
    });

    socket.on('host:set_preset', ({ presetId, customAmounts, currency } = {}) => {
      if (!socket.rooms.has('host') || game.phase !== 'lobby') return;
      if (Array.isArray(customAmounts) && customAmounts.length === 16) {
        const parsed = customAmounts.map((n) => Math.max(1, Math.round(Number(n) || 1))).sort((a, b) => a - b);
        game.presetId = 'custom';
        game.currency = clip(currency || 'R', 4) || 'R';
        game.boardAmounts = parsed;
      } else {
        const preset = PRESETS.find((p) => p.id === presetId);
        if (preset) {
          game.presetId = preset.id;
          game.currency = preset.currency;
          game.boardAmounts = [...preset.amounts];
        }
      }
      broadcastState();
    });

    socket.on('host:pick_contestant', ({ playerId, customName } = {}) => {
      if (!socket.rooms.has('host') || (game.phase !== 'lobby' && game.phase !== 'finished')) return;
      const online = connectedPlayers();
      let chosen = null;
      if (playerId === 'random' && online.length > 0) {
        const p = online[randomInt(online.length)];
        chosen = { id: p.id, name: p.name, avatar: p.avatar };
      } else if (playerId && game.players.has(playerId)) {
        const p = game.players.get(playerId);
        chosen = { id: p.id, name: p.name, avatar: p.avatar };
      } else if (typeof customName === 'string' && clip(customName, 16)) {
        const nm = clip(customName, 16);
        chosen = { id: null, name: nm, avatar: AVATARS[hashName(nm) % AVATARS.length] };
      } else if (online.length > 0) {
        const p = online[randomInt(online.length)];
        chosen = { id: p.id, name: p.name, avatar: p.avatar };
      }
      if (!chosen) return;
      startWithContestant(chosen);
    });

    socket.on('mb:pick_bag', ({ number } = {}) => {
      const isHost = socket.rooms.has('host');
      const isContestant = !!socket.data.playerId && socket.data.playerId === game.contestant?.id;
      if (!isHost && !isContestant) return;
      const bagNum = Number(number);
      if (!Number.isInteger(bagNum)) return;
      if (game.phase === 'pick_lucky') chooseLuckyBag(bagNum);
      else if (game.phase === 'open_bags') openBag(bagNum);
    });

    socket.on('host:set_offer', ({ amount } = {}) => {
      if (!socket.rooms.has('host') || game.phase !== 'banker') return;
      const val = Math.max(1, Math.round(Number(amount) || 0));
      if (!val) return;
      game.bankerOffer = val;
      broadcastState();
      ns.emit('mb:announce', {
        type: 'banker_override',
        text: `The Banker has updated the offer to ${formatMoney(val, game.currency)}!`,
      });
    });

    socket.on('mb:banker_decision', ({ decision } = {}) => {
      const isHost = socket.rooms.has('host');
      const isContestant = !!socket.data.playerId && socket.data.playerId === game.contestant?.id;
      if (!isHost && !isContestant) return;
      if (decision !== 'deal' && decision !== 'open') return;
      handleBankerDecision(decision);
    });

    socket.on('mb:final_choice', ({ choice } = {}) => {
      const isHost = socket.rooms.has('host');
      const isContestant = !!socket.data.playerId && socket.data.playerId === game.contestant?.id;
      if (!isHost && !isContestant) return;
      if (choice !== 'keep' && choice !== 'swap') return;
      handleFinalChoice(choice);
    });

    socket.on('player:crowd_vote', ({ vote } = {}) => {
      const pid = socket.data.playerId;
      if (!pid || game.phase !== 'banker' || game.paused) return;
      if (vote !== 'deal' && vote !== 'open') return;
      game.crowdVotes.set(pid, vote);
      broadcastState();
    });

    socket.on('player:reaction', ({ emoji } = {}) => {
      const player = game.players.get(socket.data.playerId);
      if (!player || typeof emoji !== 'string') return;
      const glyph = REACTION_EMOJIS[emoji] ?? (ALLOWED_EMOJI_GLYPHS.has(emoji) ? emoji : null);
      if (!glyph) return;
      const now = Date.now();
      if (now - player.lastReactionAt < REACTION_MIN_INTERVAL_MS) return;
      player.lastReactionAt = now;
      ns.to('host').emit('host:reaction', { emoji, glyph, name: player.name });
    });

    socket.on('host:pause', ({ paused } = {}) => {
      if (!socket.rooms.has('host') || game.phase === 'lobby' || game.phase === 'finished') return;
      game.paused = typeof paused === 'boolean' ? paused : !game.paused;
      broadcastState();
    });

    socket.on('host:trigger_shooter', () => {
      if (socket.rooms.has('host')) triggerShooterDrop();
    });

    socket.on('host:stop', (_data, ack) => {
      if (!socket.rooms.has('host')) return;
      resetToLobby();
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('disconnect', () => {
      const player = game.players.get(socket.data.playerId);
      if (player) {
        player.sockets.delete(socket.id);
        broadcastState();
      }
    });
  });

  // ---------------------------------------------------------------- http routes
  app.get('/moneybag', (_req, res) => res.sendFile(path.join(baseDir, 'public', 'moneybag', 'index.html')));
  app.get('/moneybag/host', (_req, res) => res.sendFile(path.join(baseDir, 'public', 'moneybag', 'host.html')));
  app.get('/api/moneybag/qr', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store').json(await currentJoinInfo('/moneybag'));
    } catch (err) {
      next(err);
    }
  });
  app.get('/api/moneybag/health', (_req, res) => {
    res.json({ ok: true, phase: game.phase, players: connectedPlayers().length, preset: game.presetId, bags: game.bags.length || 16 });
  });

  return {
    refreshBranding() {
      broadcastState();
    },
  };
}
