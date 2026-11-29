import path from 'node:path';
import { randomUUID, randomInt } from 'node:crypto';

const TOKENS = [
  { icon: '🚗', color: '#ef4444' },
  { icon: '🎩', color: '#38bdf8' },
  { icon: '🐕', color: '#22c55e' },
  { icon: '🚀', color: '#f59e0b' },
  { icon: '👑', color: '#a855f7' },
  { icon: '🎸', color: '#ec4899' },
  { icon: '🚢', color: '#14b8a6' },
  { icon: '🦁', color: '#fb923c' },
];

const REACTION_EMOJIS = {
  thumbsup: '👍', heart: '❤️', laugh: '😂', fire: '🔥', beer: '🍺',
  party: '🎉', mindblown: '🤯', clown: '🤡', poop: '💩', middlefinger: '🖕',
};
const ALLOWED_EMOJI_GLYPHS = new Set(Object.values(REACTION_EMOJIS));
const REACTION_MIN_INTERVAL_MS = 450;

const STARTING_CASH = 1500;
const GO_PASS_BONUS = 200;
const GO_LAND_BONUS = 300;
const JAIL_BAIL = 50;
const BASE_JACKPOT = 100;

const BOARD = [
  { id: 0, type: 'go', name: 'GO', subtitle: 'Collect R200' },
  { id: 1, type: 'prop', name: 'Vilakazi St', group: 'brown', color: '#92400e', price: 60, houseCost: 50, rents: [10, 35, 85, 170] },
  { id: 2, type: 'chance', name: 'Chance', subtitle: 'Draw a card' },
  { id: 3, type: 'prop', name: 'Hatfield Sq', group: 'brown', color: '#92400e', price: 80, houseCost: 50, rents: [14, 45, 105, 210] },
  { id: 4, type: 'tax', name: 'SARS Tax', amount: 120, subtitle: 'Pay R120' },
  { id: 5, type: 'station', name: 'Gautrain', group: 'station', color: '#64748b', price: 200, rents: [50, 125] },

  { id: 6, type: 'jail', name: 'Jail', subtitle: 'Just Visiting' },
  { id: 7, type: 'prop', name: 'Melville 7th', group: 'sky', color: '#0284c7', price: 100, houseCost: 60, rents: [18, 55, 135, 270] },
  { id: 8, type: 'chest', name: 'Braai Chest', subtitle: 'Community Card' },
  { id: 9, type: 'prop', name: 'Maboneng', group: 'sky', color: '#0284c7', price: 120, houseCost: 60, rents: [22, 65, 155, 310] },
  { id: 10, type: 'prop', name: 'Rosebank', group: 'pink', color: '#db2777', price: 140, houseCost: 80, rents: [26, 80, 190, 370] },
  { id: 11, type: 'prop', name: 'Menlyn Maine', group: 'pink', color: '#db2777', price: 160, houseCost: 80, rents: [30, 90, 215, 420] },

  { id: 12, type: 'parking', name: 'Free Parking', subtitle: 'Win the Pot!' },
  { id: 13, type: 'prop', name: 'Umhlanga', group: 'orange', color: '#ea580c', price: 180, houseCost: 100, rents: [35, 105, 250, 490] },
  { id: 14, type: 'chance', name: 'Chance', subtitle: 'Draw a card' },
  { id: 15, type: 'prop', name: 'Ballito Bay', group: 'orange', color: '#ea580c', price: 200, houseCost: 100, rents: [40, 115, 275, 540] },
  { id: 16, type: 'station', name: 'OR Tambo', group: 'station', color: '#64748b', price: 200, rents: [50, 125] },
  { id: 17, type: 'prop', name: 'Stellenbosch', group: 'red', color: '#dc2626', price: 220, houseCost: 120, rents: [45, 130, 310, 610] },

  { id: 18, type: 'gotojail', name: 'Go to Jail', subtitle: 'Straight to Jail!' },
  { id: 19, type: 'prop', name: 'Kruger Park', group: 'red', color: '#dc2626', price: 240, houseCost: 120, rents: [50, 145, 345, 680] },
  { id: 20, type: 'chest', name: 'Braai Chest', subtitle: 'Community Card' },
  { id: 21, type: 'prop', name: 'Camps Bay', group: 'blue', color: '#1d4ed8', price: 320, houseCost: 150, rents: [70, 195, 450, 860] },
  { id: 22, type: 'tax', name: 'Eskom Levy', amount: 150, subtitle: 'Pay R150' },
  { id: 23, type: 'prop', name: 'V&A Waterfront', group: 'blue', color: '#1d4ed8', price: 380, houseCost: 150, rents: [85, 235, 540, 1020] },
];

const CHANCE_CARDS = [
  { text: 'Springboks won the Test! Collect R60 from every other player!', kind: 'collect_each', amount: 60 },
  { text: 'Advance straight to GO and collect R200!', kind: 'move_to', target: 0 },
  { text: 'Speeding fine on the N1! Pay R100 to Free Parking.', kind: 'pay_pot', amount: 100 },
  { text: 'Weekend trip to V&A Waterfront! Advance to space 23.', kind: 'move_to', target: 23 },
  { text: 'Caught skipping the bar tab! Go straight to Jail.', kind: 'jail' },
  { text: 'You struck gold in Joburg! Collect R200 from the Bank.', kind: 'gain', amount: 200 },
  { text: 'Take the Gautrain! Advance to Gautrain Station.', kind: 'move_to', target: 5 },
  { text: 'Bought a round of shooters for the table! Pay R40 to every player.', kind: 'pay_each', amount: 40 },
];

const CHEST_CARDS = [
  { text: 'Load-shedding suspended all weekend! Collect R150.', kind: 'gain', amount: 150 },
  { text: 'Won the Saturday braai raffle! Collect R120.', kind: 'gain', amount: 120 },
  { text: 'E-toll account finally settled! Collect R100.', kind: 'gain', amount: 100 },
  { text: 'Biltong & craft beer splurge! Pay R80 to Free Parking.', kind: 'pay_pot', amount: 80 },
  { text: 'Tax refund from SARS! Collect R180.', kind: 'gain', amount: 180 },
  { text: 'Car guard tip & parking fine! Pay R60 to Free Parking.', kind: 'pay_pot', amount: 60 },
  { text: 'Safari bonus! Advance to Kruger Park.', kind: 'move_to', target: 19 },
  { text: 'Birthday at the pub! Collect R50 from every other player.', kind: 'collect_each', amount: 50 },
];

const GAME_MODES = [
  { id: 'quick', name: 'Quick Party (12 Rounds)', maxRounds: 12 },
  { id: 'standard', name: 'Standard Party (20 Rounds)', maxRounds: 20 },
  { id: 'endless', name: 'Last Tycoon Standing', maxRounds: 0 },
];

function clip(s, n) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
}

export function attachMonopoly({ app, io, currentJoinInfo, baseDir, branding }) {
  const ns = io.of('/monopoly');

  const game = {
    phase: 'lobby', // lobby | playing | finished
    paused: false,
    modeId: 'quick',
    maxRounds: 12,
    roundNumber: 1,
    players: new Map(),      // id -> player
    playerTokens: new Map(), // token -> id
    turnOrder: [],           // [playerId, ...]
    turnIndex: 0,
    turnStage: 'roll',       // roll | decide_buy | end_turn
    doublesCount: 0,
    lastDice: null,          // [d1, d2]
    freeParkingPot: BASE_JACKPOT,
    ownership: new Map(),    // spaceId -> { ownerId, level: 0..3 }
    eventLog: [],            // recent feed strings
    lastCard: null,          // { deck, text, ts }
    lastAction: null,        // structured telemetry for 3D animations
    actionSeq: 0,
    pendingSpaceId: null,
    winner: null,
    shooterWinners: new Set(),
    shooterTriggerTurns: new Set(),
    nextShooterRound: 3,
    shooterTimer: null,
  };

  function recordAction(data) {
    game.actionSeq += 1;
    game.lastAction = { seq: game.actionSeq, ts: Date.now(), ...data };
    return game.lastAction;
  }

  function stepsFromCount(from, count) {
    const steps = [];
    for (let i = 1; i <= count; i++) steps.push((from + i) % BOARD.length);
    return steps;
  }

  function stepsForwardTo(from, target) {
    const steps = [];
    let cur = from;
    let guard = 0;
    while (cur !== target && guard < BOARD.length + 1) {
      cur = (cur + 1) % BOARD.length;
      steps.push(cur);
      guard++;
    }
    return steps;
  }

  function connectedPlayers() {
    return [...game.players.values()].filter((p) => p.sockets.size > 0);
  }

  function activePlayers() {
    return game.turnOrder.map((id) => game.players.get(id)).filter((p) => p && !p.bankrupt);
  }

  function currentPlayer() {
    if (game.phase !== 'playing' || !game.turnOrder.length) return null;
    return game.players.get(game.turnOrder[game.turnIndex]) ?? null;
  }

  function pushLog(msg) {
    game.eventLog.unshift({ id: randomUUID(), text: msg, ts: Date.now() });
    if (game.eventLog.length > 14) game.eventLog.length = 14;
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
    const idx = game.players.size % TOKENS.length;
    return {
      id: randomUUID(),
      token: randomUUID(),
      name,
      icon: TOKENS[idx].icon,
      color: TOKENS[idx].color,
      sockets: new Set(),
      cash: STARTING_CASH,
      position: 0,
      inJail: false,
      jailTurns: 0,
      bankrupt: false,
      lastReactionAt: 0,
    };
  }

  function playerOwnsGroup(playerId, group) {
    if (!group || group === 'station') return false;
    const groupSpaces = BOARD.filter((s) => s.group === group);
    return groupSpaces.every((s) => game.ownership.get(s.id)?.ownerId === playerId);
  }

  function playerStationCount(playerId) {
    return BOARD.filter((s) => s.type === 'station' && game.ownership.get(s.id)?.ownerId === playerId).length;
  }

  function rentForSpace(space) {
    const own = game.ownership.get(space.id);
    if (!own) return 0;
    if (space.type === 'station') {
      const count = playerStationCount(own.ownerId);
      return space.rents[Math.min(count - 1, space.rents.length - 1)] ?? 50;
    }
    const level = own.level ?? 0;
    let rent = space.rents[Math.min(level, space.rents.length - 1)] ?? 10;
    if (level === 0 && playerOwnsGroup(own.ownerId, space.group)) rent *= 2;
    return rent;
  }

  function netWorth(player) {
    if (player.bankrupt) return 0;
    let total = player.cash;
    for (const [spaceId, own] of game.ownership.entries()) {
      if (own.ownerId === player.id) {
        const sp = BOARD[spaceId];
        total += (sp?.price ?? 0) + (own.level ?? 0) * (sp?.houseCost ?? 0);
      }
    }
    return total;
  }

  function buildableSpacesFor(playerId) {
    const list = [];
    const p = game.players.get(playerId);
    if (!p || p.bankrupt) return list;
    for (const sp of BOARD) {
      if (sp.type !== 'prop') continue;
      const own = game.ownership.get(sp.id);
      if (own && own.ownerId === playerId && playerOwnsGroup(playerId, sp.group) && (own.level ?? 0) < 3 && p.cash >= sp.houseCost) {
        list.push({ id: sp.id, name: sp.name, cost: sp.houseCost, nextLevel: (own.level ?? 0) + 1 });
      }
    }
    return list;
  }

  function checkBankruptcy(player, creditor = null) {
    if (player.cash >= 0) return false;
    player.bankrupt = true;
    player.cash = 0;
    for (const [spaceId, own] of [...game.ownership.entries()]) {
      if (own.ownerId === player.id) {
        if (creditor && !creditor.bankrupt) {
          game.ownership.set(spaceId, { ownerId: creditor.id, level: 0 });
        } else {
          game.ownership.delete(spaceId);
        }
      }
    }
    pushLog(`💀 ${player.name} went BANKRUPT!`);
    ns.emit('mp:announce', { type: 'bankrupt', text: `${player.name} has gone bankrupt!` });
    const alive = activePlayers();
    if (alive.length <= 1) {
      finishGame();
      return true;
    }
    return true;
  }

  function clearShooterTimer() {
    if (game.shooterTimer) {
      clearTimeout(game.shooterTimer);
      game.shooterTimer = null;
    }
  }

  function scheduleRoundShooters() {
    game.shooterTriggerTurns.clear();
    if (game.roundNumber < game.nextShooterRound) return;
    const candidates = [];
    for (let i = 0; i < game.turnOrder.length; i++) {
      const p = game.players.get(game.turnOrder[i]);
      if (p && !p.bankrupt) candidates.push(i);
    }
    const count = Math.min(candidates.length, Math.max(0, branding().shootersPerRound ?? 1));
    if (count <= 0) return;
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const idx of candidates.slice(0, count)) game.shooterTriggerTurns.add(idx);
    // Space the next automatic surprise drop randomly 2–4 rounds later so it stays unpredictable
    game.nextShooterRound = game.roundNumber + 2 + randomInt(3);
  }

  function finishGame() {
    clearShooterTimer();
    game.shooterTriggerTurns.clear();
    const standings = game.turnOrder
      .map((id) => game.players.get(id))
      .filter(Boolean)
      .map((p) => ({
        id: p.id,
        name: p.name,
        icon: p.icon,
        color: p.color,
        cash: p.cash,
        netWorth: netWorth(p),
        bankrupt: p.bankrupt,
      }))
      .sort((a, b) => b.netWorth - a.netWorth);
    game.winner = standings[0] ?? null;
    game.phase = 'finished';
    broadcastState();
    if (game.winner) {
      ns.emit('mp:announce', {
        type: 'win',
        text: `Game over! ${game.winner.name} wins FlashPoly with a total net worth of R${game.winner.netWorth}!`,
      });
    }
  }

  function advanceTurn() {
    if (game.phase !== 'playing') return;
    const alive = activePlayers();
    if (alive.length <= 1) {
      finishGame();
      return;
    }
    game.doublesCount = 0;
    game.pendingSpaceId = null;
    game.lastCard = null;

    let tries = 0;
    do {
      game.turnIndex = (game.turnIndex + 1) % game.turnOrder.length;
      if (game.turnIndex === 0) {
        game.roundNumber++;
        if (game.maxRounds > 0 && game.roundNumber > game.maxRounds) {
          finishGame();
          return;
        }
        scheduleRoundShooters();
      }
      tries++;
    } while (game.players.get(game.turnOrder[game.turnIndex])?.bankrupt && tries <= game.turnOrder.length);

    game.turnStage = 'roll';
    broadcastState();
  }

  function resolveLanding(player, ctx = null) {
    const space = BOARD[player.position];
    if (!space) return;

    if (space.type === 'go') {
      const bonus = GO_LAND_BONUS - GO_PASS_BONUS; // already got pass bonus if passed, or extra R100
      player.cash += bonus;
      pushLog(`🏁 ${player.name} landed on GO! Bonus cash!`);
      ctx?.effects.push({ kind: 'go_land', spaceId: 0, amount: bonus, playerId: player.id });
      game.turnStage = 'end_turn';
      return;
    }

    if (space.type === 'jail') {
      pushLog(`👀 ${player.name} is just visiting Jail.`);
      ctx?.effects.push({ kind: 'visit_jail', spaceId: 6, playerId: player.id });
      game.turnStage = 'end_turn';
      return;
    }

    if (space.type === 'gotojail') {
      const fromId = space.id;
      player.position = 6;
      player.inJail = true;
      player.jailTurns = 0;
      game.doublesCount = 0;
      pushLog(`🚨 ${player.name} was sent straight to Jail!`);
      if (ctx) {
        ctx.secondaryMove = { kind: 'gotojail', from: fromId, target: 6 };
        ctx.effects.push({ kind: 'jail', spaceId: 6, playerId: player.id });
      }
      ns.emit('mp:announce', { type: 'jail', text: `Uh oh! ${player.name} goes straight to Jail!` });
      game.turnStage = 'end_turn';
      return;
    }

    if (space.type === 'parking') {
      const pot = game.freeParkingPot;
      player.cash += pot;
      game.freeParkingPot = BASE_JACKPOT;
      pushLog(`🅿️ JACKPOT! ${player.name} scooped R${pot} from Free Parking!`);
      ctx?.effects.push({ kind: 'jackpot', spaceId: 12, amount: pot, playerId: player.id });
      ns.emit('mp:announce', { type: 'jackpot', text: `Jackpot! ${player.name} collects R${pot} from Free Parking!` });
      game.turnStage = 'end_turn';
      return;
    }

    if (space.type === 'tax') {
      player.cash -= space.amount;
      game.freeParkingPot += space.amount;
      pushLog(`💸 ${player.name} paid R${space.amount} for ${space.name} (added to Free Parking).`);
      ctx?.effects.push({ kind: 'tax', spaceId: space.id, amount: space.amount, name: space.name, playerId: player.id });
      ns.emit('mp:announce', { type: 'tax', text: `${player.name} pays R${space.amount} for ${space.name}.` });
      if (checkBankruptcy(player)) return;
      game.turnStage = 'end_turn';
      return;
    }

    if (space.type === 'chance' || space.type === 'chest') {
      const deck = space.type === 'chance' ? CHANCE_CARDS : CHEST_CARDS;
      const card = deck[randomInt(deck.length)];
      game.lastCard = { deck: space.name, deckType: space.type, text: card.text, kind: card.kind, ts: Date.now() };
      pushLog(`🃏 ${player.name} drew ${space.name}: ${card.text}`);
      if (ctx) {
        ctx.card = { deck: space.name, deckType: space.type, spaceId: space.id, text: card.text, kind: card.kind, amount: card.amount ?? null, target: card.target ?? null };
      }
      ns.emit('mp:announce', { type: 'card', text: `${space.name} for ${player.name}: ${card.text}` });

      if (card.kind === 'gain') {
        player.cash += card.amount;
        ctx?.effects.push({ kind: 'card_gain', spaceId: space.id, amount: card.amount, playerId: player.id });
        game.turnStage = 'end_turn';
      } else if (card.kind === 'pay_pot') {
        player.cash -= card.amount;
        game.freeParkingPot += card.amount;
        ctx?.effects.push({ kind: 'card_pay_pot', spaceId: space.id, amount: card.amount, playerId: player.id });
        if (checkBankruptcy(player)) return;
        game.turnStage = 'end_turn';
      } else if (card.kind === 'collect_each') {
        let collected = 0;
        for (const other of activePlayers()) {
          if (other.id === player.id) continue;
          const paid = Math.min(other.cash, card.amount);
          other.cash -= paid;
          player.cash += paid;
          collected += paid;
        }
        ctx?.effects.push({ kind: 'card_collect_each', spaceId: space.id, amount: collected, playerId: player.id });
        game.turnStage = 'end_turn';
      } else if (card.kind === 'pay_each') {
        const others = activePlayers().filter((o) => o.id !== player.id);
        for (const other of others) {
          player.cash -= card.amount;
          other.cash += card.amount;
        }
        ctx?.effects.push({ kind: 'card_pay_each', spaceId: space.id, amount: card.amount * others.length, playerId: player.id });
        if (checkBankruptcy(player)) return;
        game.turnStage = 'end_turn';
      } else if (card.kind === 'jail') {
        const fromId = space.id;
        player.position = 6;
        player.inJail = true;
        player.jailTurns = 0;
        game.doublesCount = 0;
        if (ctx) {
          ctx.secondaryMove = { kind: 'card_jail', from: fromId, target: 6 };
          ctx.effects.push({ kind: 'jail', spaceId: 6, playerId: player.id });
        }
        game.turnStage = 'end_turn';
      } else if (card.kind === 'move_to') {
        const fromId = player.position;
        const passedGo2 = card.target < player.position || card.target === 0;
        if (passedGo2) {
          player.cash += GO_PASS_BONUS;
        }
        const steps2 = stepsForwardTo(fromId, card.target);
        if (ctx) {
          ctx.secondaryMove = { kind: 'card_move', from: fromId, target: card.target, steps: steps2, passedGo: passedGo2, goAmount: passedGo2 ? GO_PASS_BONUS : 0 };
        }
        player.position = card.target;
        resolveLanding(player, ctx);
      }
      return;
    }

    // Property or Station
    const own = game.ownership.get(space.id);
    if (!own) {
      if (player.cash >= space.price) {
        game.pendingSpaceId = space.id;
        game.turnStage = 'decide_buy';
        pushLog(`🏷️ ${player.name} landed on ${space.name} (R${space.price}).`);
        ctx?.effects.push({ kind: 'offer_buy', spaceId: space.id, price: space.price, playerId: player.id });
      } else {
        pushLog(`🏷️ ${player.name} landed on ${space.name} (cannot afford R${space.price}).`);
        ctx?.effects.push({ kind: 'unaffordable', spaceId: space.id, price: space.price, playerId: player.id });
        game.turnStage = 'end_turn';
      }
      return;
    }

    if (own.ownerId === player.id) {
      pushLog(`🏡 ${player.name} landed on their own property (${space.name}).`);
      ctx?.effects.push({ kind: 'own_prop', spaceId: space.id, playerId: player.id });
      game.turnStage = 'end_turn';
      return;
    }

    const owner = game.players.get(own.ownerId);
    const rent = rentForSpace(space);
    player.cash -= rent;
    if (owner && !owner.bankrupt) owner.cash += rent;
    pushLog(`💰 ${player.name} paid R${rent} rent to ${owner?.name ?? 'Bank'} for ${space.name}!`);
    ctx?.effects.push({
      kind: 'rent',
      spaceId: space.id,
      amount: rent,
      payerId: player.id,
      ownerId: owner?.id ?? null,
      ownerName: owner?.name ?? 'Bank',
      spaceName: space.name,
    });
    ns.emit('mp:announce', { type: 'rent', text: `${player.name} pays R${rent} rent to ${owner?.name ?? 'the bank'} at ${space.name}!` });
    if (checkBankruptcy(player, owner)) return;
    game.turnStage = 'end_turn';
  }

  function handleRoll(player) {
    if (game.paused || game.phase !== 'playing' || game.turnStage !== 'roll') return;
    const d1 = 1 + randomInt(6);
    const d2 = 1 + randomInt(6);
    const total = d1 + d2;
    const isDouble = d1 === d2;
    game.lastDice = [d1, d2];
    game.lastCard = null;

    const prevPos = player.position;
    const ctx = {
      type: 'roll',
      playerId: player.id,
      playerName: player.name,
      playerIcon: player.icon,
      playerColor: player.color,
      dice: [d1, d2],
      total,
      isDouble,
      fromPos: prevPos,
      steps: [],
      landedSpaceId: prevPos,
      passedGo: false,
      goBonus: 0,
      escapedJail: false,
      paidAutoBail: false,
      stayedInJail: false,
      tripleDoublesJail: false,
      card: null,
      secondaryMove: null,
      effects: [],
    };

    if (player.inJail) {
      if (isDouble) {
        player.inJail = false;
        player.jailTurns = 0;
        ctx.escapedJail = true;
        pushLog(`🎲 ${player.name} rolled doubles (${d1}+${d2}) and escaped Jail!`);
      } else {
        player.jailTurns++;
        if (player.jailTurns >= 2) {
          player.inJail = false;
          player.jailTurns = 0;
          player.cash -= JAIL_BAIL;
          game.freeParkingPot += JAIL_BAIL;
          ctx.paidAutoBail = true;
          pushLog(`🔓 ${player.name} paid R${JAIL_BAIL} bail and rolled out (${d1}+${d2})!`);
          if (checkBankruptcy(player)) {
            const act = recordAction(ctx);
            ns.emit('mp:action', act);
            broadcastState();
            return;
          }
        } else {
          ctx.stayedInJail = true;
          pushLog(`🚔 ${player.name} rolled ${d1}+${d2} — still in Jail!`);
          game.turnStage = 'end_turn';
          const act = recordAction(ctx);
          ns.emit('mp:action', act);
          broadcastState();
          return;
        }
      }
    } else if (isDouble) {
      game.doublesCount++;
      if (game.doublesCount >= 3) {
        player.position = 6;
        player.inJail = true;
        player.jailTurns = 0;
        game.doublesCount = 0;
        ctx.tripleDoublesJail = true;
        ctx.secondaryMove = { kind: 'triple_doubles_jail', from: prevPos, target: 6 };
        ctx.effects.push({ kind: 'jail', spaceId: 6, playerId: player.id });
        pushLog(`🚨 ${player.name} rolled 3 doubles in a row — straight to Jail!`);
        ns.emit('mp:announce', { type: 'jail', text: `Three doubles in a row! ${player.name} goes to Jail!` });
        game.turnStage = 'end_turn';
        const act = recordAction(ctx);
        ns.emit('mp:action', act);
        broadcastState();
        return;
      }
    }

    ctx.steps = stepsFromCount(prevPos, total);
    player.position = (prevPos + total) % BOARD.length;
    ctx.landedSpaceId = player.position;
    if (player.position < prevPos) {
      player.cash += GO_PASS_BONUS;
      ctx.passedGo = true;
      ctx.goBonus = GO_PASS_BONUS;
      pushLog(`🏁 ${player.name} passed GO and collected R${GO_PASS_BONUS}!`);
    }

    resolveLanding(player, ctx);
    // If doubles and not in jail and not waiting to decide buy and game still playing, allow another roll after finishing!
    if (isDouble && !player.inJail && game.turnStage === 'end_turn' && game.phase === 'playing') {
      pushLog(`🎲 Doubles (${d1}+${d2})! ${player.name} gets to roll again!`);
      game.turnStage = 'roll';
    }
    ctx.finalPos = player.position;
    const act = recordAction(ctx);
    ns.emit('mp:action', act);
    broadcastState();
    if (game.phase === 'playing' && game.shooterTriggerTurns.delete(game.turnIndex)) {
      clearShooterTimer();
      game.shooterTimer = setTimeout(() => {
        game.shooterTimer = null;
        if (!game.paused && game.phase === 'playing') triggerShooterDrop();
      }, 1800);
    }
  }

  function statePayloadFor(socketId) {
    const sock = ns.sockets.get(socketId);
    const playerId = sock?.data.playerId ?? null;
    const cur = currentPlayer();
    const playersList = (game.phase === 'lobby' ? connectedPlayers() : game.turnOrder.map((id) => game.players.get(id)).filter(Boolean)).map((p) => ({
      id: p.id,
      name: p.name,
      icon: p.icon,
      color: p.color,
      online: p.sockets.size > 0,
      cash: p.cash,
      netWorth: netWorth(p),
      position: p.position,
      inJail: p.inJail,
      bankrupt: p.bankrupt,
    }));

    const board = BOARD.map((sp) => {
      const own = game.ownership.get(sp.id);
      const owner = own ? game.players.get(own.ownerId) : null;
      return {
        ...sp,
        ownerId: own?.ownerId ?? null,
        ownerName: owner?.name ?? null,
        ownerColor: owner?.color ?? null,
        ownerIcon: owner?.icon ?? null,
        level: own?.level ?? 0,
        currentRent: own ? rentForSpace(sp) : (sp.rents?.[0] ?? 0),
        monopoly: own && sp.type === 'prop' ? playerOwnsGroup(own.ownerId, sp.group) : false,
      };
    });

    const pendingSpace = game.pendingSpaceId != null ? BOARD[game.pendingSpaceId] : null;
    return {
      phase: game.phase,
      paused: game.paused,
      modeId: game.modeId,
      modes: GAME_MODES,
      roundNumber: game.roundNumber,
      maxRounds: game.maxRounds,
      branding: branding(),
      players: playersList,
      playerCount: connectedPlayers().length,
      currentPlayerId: cur?.id ?? null,
      currentPlayerName: cur?.name ?? null,
      isMyTurn: !!playerId && !!cur && playerId === cur.id,
      turnStage: game.turnStage,
      lastDice: game.lastDice,
      freeParkingPot: game.freeParkingPot,
      board,
      pendingSpace,
      buildable: cur ? buildableSpacesFor(cur.id) : [],
      lastCard: game.lastCard,
      lastAction: game.lastAction,
      eventLog: game.eventLog,
      winner: game.winner,
    };
  }

  function broadcastState() {
    for (const [id, sock] of ns.sockets) {
      sock.emit('mp:state', statePayloadFor(id));
    }
  }

  function resetToLobby() {
    clearShooterTimer();
    game.shooterTriggerTurns.clear();
    game.phase = 'lobby';
    game.paused = false;
    game.roundNumber = 1;
    game.turnOrder = [];
    game.turnIndex = 0;
    game.turnStage = 'roll';
    game.doublesCount = 0;
    game.lastDice = null;
    game.freeParkingPot = BASE_JACKPOT;
    game.ownership.clear();
    game.eventLog = [];
    game.lastCard = null;
    game.lastAction = null;
    game.pendingSpaceId = null;
    game.winner = null;
    for (const p of game.players.values()) {
      p.cash = STARTING_CASH;
      p.position = 0;
      p.inJail = false;
      p.jailTurns = 0;
      p.bankrupt = false;
    }
    broadcastState();
  }

  function startGame() {
    const online = connectedPlayers();
    if (online.length < 2) return;
    resetToLobby();
    game.turnOrder = online.slice(0, 8).map((p) => p.id);
    game.phase = 'playing';
    game.turnIndex = 0;
    game.turnStage = 'roll';
    // Never drop a shooter in the opening rounds — first surprise arrives randomly in Round 3, 4, or 5
    game.nextShooterRound = 3 + randomInt(3);
    scheduleRoundShooters();
    const first = currentPlayer();
    pushLog(`🎩 FlashPoly started! ${first.name} rolls first.`);
    broadcastState();
    ns.emit('mp:announce', {
      type: 'start',
      text: `Welcome to FlashPoly South Africa! ${first.name} is up first — roll the dice!`,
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
    const claimCode = `MP-${100 + randomInt(900)}`;
    const payload = {
      id: randomUUID(),
      winnerId: winner.id,
      winnerName: winner.name,
      winnerAvatar: winner.icon,
      prizeLabel,
      claimCode,
      spokenAnnouncement: `Surprise shooter alert! Congratulations ${winner.name}, you just won a ${prizeLabel}`,
    };
    ns.emit('mp:shooter_drop', payload);
    return payload;
  }

  // ---------------------------------------------------------------- sockets
  ns.on('connection', (socket) => {
    socket.on('host:register', () => {
      socket.join('host');
      socket.emit('mp:state', statePayloadFor(socket.id));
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
      socket.emit('player:joined', { id: player.id, token: player.token, name: player.name, icon: player.icon, color: player.color });
      broadcastState();
    });

    socket.on('host:set_mode', ({ modeId } = {}) => {
      if (!socket.rooms.has('host') || game.phase !== 'lobby') return;
      const mode = GAME_MODES.find((m) => m.id === modeId);
      if (!mode) return;
      game.modeId = mode.id;
      game.maxRounds = mode.maxRounds;
      broadcastState();
    });

    socket.on('host:start', () => {
      if (socket.rooms.has('host') && game.phase === 'lobby') startGame();
    });

    socket.on('mp:roll', () => {
      const cur = currentPlayer();
      if (!cur) return;
      if (!socket.rooms.has('host') && socket.data.playerId !== cur.id) return;
      handleRoll(cur);
    });

    socket.on('mp:pay_bail', () => {
      const cur = currentPlayer();
      if (!cur || !cur.inJail || game.turnStage !== 'roll' || game.paused) return;
      if (!socket.rooms.has('host') && socket.data.playerId !== cur.id) return;
      if (cur.cash < JAIL_BAIL) return;
      cur.cash -= JAIL_BAIL;
      game.freeParkingPot += JAIL_BAIL;
      cur.inJail = false;
      cur.jailTurns = 0;
      pushLog(`🔓 ${cur.name} paid R${JAIL_BAIL} bail — free to roll!`);
      const act = recordAction({
        type: 'bail',
        playerId: cur.id,
        playerName: cur.name,
        playerColor: cur.color,
        spaceId: 6,
        amount: JAIL_BAIL,
      });
      ns.emit('mp:action', act);
      broadcastState();
    });

    socket.on('mp:buy_decision', ({ buy } = {}) => {
      const cur = currentPlayer();
      if (!cur || game.turnStage !== 'decide_buy' || game.paused) return;
      if (!socket.rooms.has('host') && socket.data.playerId !== cur.id) return;
      const space = BOARD[game.pendingSpaceId];
      if (!space) return;
      if (buy && cur.cash >= space.price && !game.ownership.has(space.id)) {
        cur.cash -= space.price;
        game.ownership.set(space.id, { ownerId: cur.id, level: 0 });
        const completedSet = space.type === 'prop' && playerOwnsGroup(cur.id, space.group);
        pushLog(`🏠 ${cur.name} bought ${space.name} for R${space.price}!${completedSet ? ' ★ FULL SET!' : ''}`);
        const act = recordAction({
          type: 'buy',
          playerId: cur.id,
          playerName: cur.name,
          playerIcon: cur.icon,
          playerColor: cur.color,
          spaceId: space.id,
          spaceName: space.name,
          price: space.price,
          color: space.color,
          group: space.group,
          completedSet,
        });
        ns.emit('mp:action', act);
        ns.emit('mp:announce', { type: 'buy', text: `${cur.name} buys ${space.name} for R${space.price}!` });
      } else {
        pushLog(`⏭ ${cur.name} passed on ${space.name}.`);
        const act = recordAction({
          type: 'pass_buy',
          playerId: cur.id,
          playerName: cur.name,
          spaceId: space.id,
          spaceName: space.name,
        });
        ns.emit('mp:action', act);
      }
      game.pendingSpaceId = null;
      game.turnStage = 'end_turn';
      broadcastState();
    });

    socket.on('mp:build', ({ spaceId } = {}) => {
      const cur = currentPlayer();
      if (!cur || game.paused || game.phase !== 'playing') return;
      if (!socket.rooms.has('host') && socket.data.playerId !== cur.id) return;
      const sp = BOARD[Number(spaceId)];
      if (!sp || sp.type !== 'prop') return;
      const own = game.ownership.get(sp.id);
      if (!own || own.ownerId !== cur.id || !playerOwnsGroup(cur.id, sp.group)) return;
      if ((own.level ?? 0) >= 3 || cur.cash < sp.houseCost) return;
      cur.cash -= sp.houseCost;
      own.level = (own.level ?? 0) + 1;
      const label = own.level === 3 ? '🏨 a Hotel' : `🏠 House #${own.level}`;
      pushLog(`🔨 ${cur.name} built ${label} on ${sp.name}!`);
      const act = recordAction({
        type: 'build',
        playerId: cur.id,
        playerName: cur.name,
        playerColor: cur.color,
        spaceId: sp.id,
        spaceName: sp.name,
        level: own.level,
        cost: sp.houseCost,
      });
      ns.emit('mp:action', act);
      ns.emit('mp:announce', { type: 'build', text: `${cur.name} upgraded ${sp.name}!` });
      broadcastState();
    });

    socket.on('mp:end_turn', () => {
      const cur = currentPlayer();
      if (!cur || game.paused || game.phase !== 'playing') return;
      if (!socket.rooms.has('host') && socket.data.playerId !== cur.id) return;
      if (game.turnStage === 'decide_buy') game.pendingSpaceId = null;
      advanceTurn();
    });

    socket.on('host:skip_turn', () => {
      if (!socket.rooms.has('host') || game.phase !== 'playing') return;
      const cur = currentPlayer();
      if (cur) pushLog(`⏭ Host skipped ${cur.name}'s turn.`);
      advanceTurn();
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
      if (!socket.rooms.has('host') || game.phase !== 'playing') return;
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
  app.get('/monopoly', (_req, res) => res.sendFile(path.join(baseDir, 'public', 'monopoly', 'index.html')));
  app.get('/monopoly/host', (_req, res) => res.sendFile(path.join(baseDir, 'public', 'monopoly', 'host.html')));
  app.get('/api/monopoly/qr', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store').json(await currentJoinInfo('/monopoly'));
    } catch (err) {
      next(err);
    }
  });
  app.get('/api/monopoly/health', (_req, res) => {
    res.json({ ok: true, phase: game.phase, players: connectedPlayers().length, spaces: BOARD.length, mode: game.modeId });
  });

  return {
    refreshBranding() {
      broadcastState();
    },
  };
}
