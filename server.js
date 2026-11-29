#!/usr/bin/env node
/**
 * ⚡ FlashTap — a self-hosted, local-network party quiz for DJs and event hosts.
 *
 * One machine (this one) hosts the game. Open /host on the big screen.
 * Players scan the QR code, join on their phones, vote for the question
 * set they want, then tap answers as fast as they can — the fastest
 * correct fingers score the most points. While the clock runs, players
 * can spam 👍 / ❤️ and the reactions fly across the host screen.
 *
 * The host clicks the FlashTap logo to open Setup: DJ/company name,
 * venue, branch, prizes (Beerbox venues prefilled from data/venues.json).
 *
 * Run:
 *   npm start
 *   npm start -- --port 3001 --ip 192.168.110.8
 *
 * Env overrides: PORT, HOST_IP, QUESTIONS_DIR, CONFIG_FILE, REVEAL_MS, LEADERBOARD_MS
 * Flags: --port --ip --question-sets --config --quiet
 */
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import express from 'express';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { attachBingo } from './bingo-server.js';
import { attachMoneyBag } from './moneybag-server.js';
import { attachMonopoly } from './monopoly-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- options
function argValue(flag, envName, fallback) {
  const i = process.argv.indexOf(flag);
  if (i !== -1 && process.argv[i + 1] !== undefined) return process.argv[i + 1];
  const env = process.env[envName];
  return env !== undefined ? env : fallback;
}

const PORT = Number.parseInt(argValue('--port', 'PORT', '3000'), 10);
const IP_OVERRIDE = argValue('--ip', 'HOST_IP', null);
const QUESTIONS_DIR = argValue('--question-sets', 'QUESTIONS_DIR', path.join(__dirname, 'question-sets'));
const CONFIG_FILE = argValue('--config', 'CONFIG_FILE', path.join(__dirname, 'game-config.json'));
const REVEAL_MS = Number.parseInt(argValue('--reveal-ms', 'REVEAL_MS', '6500'), 10);
const LEADERBOARD_MS = Number.parseInt(argValue('--leaderboard-ms', 'LEADERBOARD_MS', '9000'), 10);
const QUIET = process.argv.includes('--quiet') || process.env.QUIET === '1';

const ANSWER_GRACE_MS = 300;           // extra time after the clock for late taps
const REACTION_MIN_INTERVAL_MS = 280;  // per-player reaction throttle
const VOTE_SETTLE_MS = 900;            // wait after the last vote before auto-lock
const MAX_NAME_LEN = 16;
const DEFAULT_QUESTION_MS = 20000;
const TOTAL_ROUNDS = 5;
const BALLOT_SIZE = 6;                 // curated sets shown per voting round
const QUESTION_HISTORY_TTL_MS = 18 * 60 * 60 * 1000; // remember played questions across a full gig night
const USED_QUESTIONS_FILE = path.join(path.dirname(CONFIG_FILE), 'used-questions.json');
const TTS_CACHE_DIR = path.join(path.dirname(CONFIG_FILE), 'tts-cache');
const SHOOTER_EXTRA_MS = 6500;
const NEURAL_VOICES = [
  { id: 'en-ZA-LukeNeural', label: '🇿🇦 Luke · South African Male (Natural)' },
  { id: 'en-ZA-LeahNeural', label: '🇿🇦 Leah · South African Female (Natural)' },
  { id: 'en-GB-RyanNeural', label: '🇬🇧 Ryan · British Pub Quizmaster (Natural)' },
  { id: 'en-GB-SoniaNeural', label: '🇬🇧 Sonia · British Presenter (Natural)' },
  { id: 'en-US-AndrewMultilingualNeural', label: '🇺🇸 Andrew · Warm Studio Host (Natural)' },
  { id: 'en-US-AvaMultilingualNeural', label: '🇺🇸 Ava · Expressive Studio Host (Natural)' },
  { id: 'en-AU-WilliamNeural', label: '🇦🇺 William · Aussie Pub Host (Natural)' },
];
const NEURAL_VOICE_IDS = new Set(NEURAL_VOICES.map((v) => v.id));
const AVATARS = ['🦊','🐼','🦁','🐸','🐙','🦄','🐵','🐯','🐨','🐷','🦉','🐺','🦇','🐝','🦖','🐳','🦋','🐞','🦜','🐬'];
const REACTION_EMOJIS = {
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
const ALLOWED_EMOJI_GLYPHS = new Set(Object.values(REACTION_EMOJIS));

// ---------------------------------------------------------------- helpers
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const clip = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const questionKey = (q) => String(q?.q ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------------------------------------------------------------- question sets
const ROUND_TIERS = [
  { level: 1, emoji: '🟢', name: 'Easy Warm-Up', tagline: 'Everyone can score — loosen up!' },
  { level: 2, emoji: '🔵', name: 'Medium-Easy', tagline: 'Stepping up the pace' },
  { level: 3, emoji: '🟡', name: 'Medium', tagline: 'Proper pub-quiz territory' },
  { level: 4, emoji: '🟠', name: 'Hard', tagline: 'Separating the contenders' },
  { level: 5, emoji: '🔴', name: 'Mastermind', tagline: 'Final round — maximum brainpower' },
];

function difficultyFromRound(roundLabel) {
  const s = String(roundLabel ?? '');
  if (/Round\s*1\b/i.test(s)) return 1;
  if (/Round\s*2\b/i.test(s)) return 2;
  if (/Round\s*3\b/i.test(s)) return 3;
  if (/Round\s*4\b/i.test(s)) return 4;
  if (/Round\s*5\b|Tie-Breaker|Sudden-Death/i.test(s)) return 5;
  return 3;
}

function loadSets(dir) {
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    console.error(`✖ Cannot read question-sets directory: ${dir}`);
    process.exit(1);
  }
  if (files.length === 0) {
    console.error(`✖ No question sets found in ${dir}`);
    process.exit(1);
  }
  const sets = [];
  for (const f of files) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch (err) {
      console.error(`✖ ${f} is not valid JSON — ${err.message}`);
      process.exit(1);
    }
    const setId = slugify(raw.id ?? f.replace(/\.json$/, ''));
    const setName = clip(raw.name ?? f, 80);
    const questions = (Array.isArray(raw.questions) ? raw.questions : []).map((q, i) => {
      const num = i + 1;
      const answers = Array.isArray(q.answers) ? q.answers.map(String) : null;
      if (typeof q?.q !== 'string' || !q.q.trim() || !answers || answers.length < 2) {
        console.error(`✖ ${f} question ${num}: needs "q" text and at least 2 "answers"`);
        process.exit(1);
      }
      const correct = Number.isInteger(q.correct) ? q.correct : 0;
      if (correct < 0 || correct >= answers.length) {
        console.error(`✖ ${f} question ${num}: "correct" must be an index into "answers"`);
        process.exit(1);
      }
      const roundLabel = clip(q.round, 60);
      return {
        q: clip(q.q, 400),
        answers,
        correct,
        round: roundLabel,
        difficulty: difficultyFromRound(roundLabel),
        setId,
        setName,
        durationMs: Number.isFinite(raw.durationMs) ? raw.durationMs : null,
        shuffleAnswers: raw.shuffleAnswers !== false,
        fact: clip(q.fact, 300),
      };
    });
    if (questions.length < 3) {
      console.error(`✖ ${f}: fewer than 3 questions`);
      process.exit(1);
    }
    sets.push({
      id: setId,
      name: setName,
      badge: clip(raw.badge ?? '', 60),
      description: clip(raw.description ?? '', 140),
      durationMs: Number.isFinite(raw.durationMs) ? raw.durationMs : null,
      shuffleQuestions: raw.shuffleQuestions !== false,
      shuffleAnswers: raw.shuffleAnswers !== false,
      roundSize: Number.isFinite(raw.roundSize) ? raw.roundSize : null,
      questions,
    });
  }
  return sets;
}
const questionSets = loadSets(QUESTIONS_DIR);

// ---------------------------------------------------------------- host config (setup screen)
const DEFAULT_CONFIG = {
  hostName: '',
  venueName: '',
  shortName: '',
  branch: '',
  tagline: '',
  ticker: '',
  themeColor: '#ffd60a',
  prizes: { stage1: '', stage2: '', stage3: '', fourCorners: '' },
  roundSize: 10,
  questionSeconds: null, // null uses the question set's original timing
  luckyNumberPrize: '',
  ttsEnabled: true,
  ttsRate: 1.0,
  ttsVoice: 'en-ZA-LukeNeural',
  shootersPerRound: 1,
  shooterLabel: 'Free Shooter at the Bar!',
};
function resolveNeuralVoice(v) {
  return NEURAL_VOICE_IDS.has(v) ? v : 'en-ZA-LukeNeural';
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
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 480);
}
function sanitizeConfig(raw) {
  const prizes = raw?.prizes ?? {};
  let themeColor = String(raw?.themeColor ?? '');
  if (!/^#[0-9a-fA-F]{6}$/.test(themeColor)) themeColor = DEFAULT_CONFIG.themeColor;
  const roundSize = Math.max(1, Math.min(60, Number.parseInt(raw?.roundSize, 10) || DEFAULT_CONFIG.roundSize));
  const rawRate = Number(raw?.ttsRate);
  const ttsRate = Number.isFinite(rawRate) ? Math.max(0.75, Math.min(1.4, Math.round(rawRate * 20) / 20)) : DEFAULT_CONFIG.ttsRate;
  const rawShooters = raw?.shootersPerRound;
  const shootersPerRound = rawShooters === '' || rawShooters == null
    ? DEFAULT_CONFIG.shootersPerRound
    : Math.max(0, Math.min(20, Number.parseInt(rawShooters, 10) || 0));
  return {
    hostName: clip(raw?.hostName, 40),
    venueName: clip(raw?.venueName, 60),
    shortName: clip(raw?.shortName, 30),
    branch: clip(raw?.branch, 40),
    tagline: clip(raw?.tagline, 90),
    ticker: clip(raw?.ticker, 240),
    themeColor,
    prizes: {
      stage1: clip(prizes.stage1, 120),
      stage2: clip(prizes.stage2, 120),
      stage3: clip(prizes.stage3, 120),
      fourCorners: clip(prizes.fourCorners, 120),
    },
    roundSize,
    questionSeconds: normalizeQuestionSeconds(raw?.questionSeconds),
    luckyNumberPrize: clip(raw?.luckyNumberPrize, 120),
    ttsEnabled: raw?.ttsEnabled !== false && raw?.ttsEnabled !== 'false',
    ttsRate,
    ttsVoice: resolveNeuralVoice(raw?.ttsVoice),
    shootersPerRound,
    shooterLabel: clip(raw?.shooterLabel || DEFAULT_CONFIG.shooterLabel, 80) || DEFAULT_CONFIG.shooterLabel,
  };
}
function normalizeQuestionSeconds(value) {
  if (value == null || value === '') return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(5, Math.min(300, Math.round(seconds))) : null;
}
function loadGameConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return sanitizeConfig({
      ...DEFAULT_CONFIG,
      ...parsed,
      prizes: { ...DEFAULT_CONFIG.prizes, ...(parsed?.prizes ?? {}) },
    });
  } catch {
    return sanitizeConfig(DEFAULT_CONFIG);
  }
}

// ---------------------------------------------------------------- network
// Pick the LAN address players should use. Physical NICs with private LAN
// IPs win; virtual bridges (libvirt, docker, calico, Tailscale, link-local)
// lose. Override with --ip / HOST_IP when the guess is wrong.
function networkCandidates() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, ip: a.address });
    }
  }
  return out;
}
function isPrivateLan(ip) {
  const [a, b] = ip.split('.').map(Number);
  return (a === 192 && b === 168) || a === 10 || (a === 172 && b >= 16 && b <= 31);
}
function looksVirtual(c) {
  if (/^(lo$|cali|calico|veth|virbr|docker|br-|dummy|tun|tap|tailscale|wg|zt|ztunnel|nordlynx|cni|flannel|kube|macvlan|mv-|mpqemubr|hassio)/i.test(c.name)) return true;
  if (c.ip.startsWith('169.254.')) return true; // link-local
  const o = c.ip.split('.').map(Number);
  if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return true; // CGNAT (Tailscale)
  if (c.ip.startsWith('192.168.122.') || c.ip.startsWith('192.168.123.')) return true; // libvirt
  return false;
}
function scoreCandidate(c) {
  let s = 0;
  if (looksVirtual(c)) s -= 100;
  // Phones live on the private LAN — a private-LAN address must always beat
  // CGNAT/Tailscale/link-local picks, even when the adapter has a virtual-ish
  // name (e.g. ICS bridges like "vEthernet (HomeAssistant LAN)" carry the
  // machine's real LAN IP). Bonus is larger than the virtual penalty so a
  // LAN IP on a virtual-named NIC still outranks a Tailscale IP.
  if (isPrivateLan(c.ip)) s += 120;
  if (/^(en[po]|eth|ether|wlan|wi-fi|wifi|wireless|local area|wl)/i.test(c.name)) s += 10;
  return s;
}
function chooseJoinAddress() {
  const available = networkCandidates().filter((c) => !c.ip.startsWith('169.254.'));
  available.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
  return IP_OVERRIDE ? { name: 'override', ip: IP_OVERRIDE } : available[0] ?? { name: 'offline', ip: '127.0.0.1' };
}
const candidates = networkCandidates().sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
const chosen = chooseJoinAddress();
const JOIN_URL = `http://${chosen.ip}:${PORT}`;

// ---------------------------------------------------------------- played question memory
function loadUsedQuestionKeys() {
  try {
    const raw = JSON.parse(fs.readFileSync(USED_QUESTIONS_FILE, 'utf8'));
    if (raw && Array.isArray(raw.keys) && Date.now() - (Number(raw.updatedAt) || 0) < QUESTION_HISTORY_TTL_MS) {
      return new Set(raw.keys.map(String));
    }
  } catch {}
  return new Set();
}
function saveUsedQuestionKeys(keysSet) {
  try {
    fs.mkdirSync(path.dirname(USED_QUESTIONS_FILE), { recursive: true });
    fs.writeFileSync(USED_QUESTIONS_FILE, JSON.stringify({ updatedAt: Date.now(), keys: [...keysSet] }));
  } catch {}
}

// ---------------------------------------------------------------- neural TTS synthesis + disk cache
const inflightTts = new Map();
async function synthesizeNeuralMp3(rawText, rawVoice, rawRate) {
  const cleaned = cleanSpeechText(rawText);
  if (!cleaned) throw new Error('Empty speech text');
  const voice = resolveNeuralVoice(rawVoice);
  const rate = Number.isFinite(Number(rawRate)) ? Math.max(0.75, Math.min(1.4, Math.round(Number(rawRate) * 20) / 20)) : 1.0;
  const hash = createHash('sha1').update(`v2|${voice}|${rate}|${cleaned}`).digest('hex');
  fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
  const cachePath = path.join(TTS_CACHE_DIR, `${hash}.mp3`);
  if (fs.existsSync(cachePath)) {
    const existing = fs.readFileSync(cachePath);
    if (existing.length > 256) return existing;
  }
  if (inflightTts.has(hash)) return inflightTts.get(hash);

  const job = (async () => {
    const tts = new MsEdgeTTS();
    try {
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('Neural TTS timeout')), 6500));
      const buf = await Promise.race([
        (async () => {
          await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
          const { audioStream } = tts.toStream(cleaned, { rate });
          const chunks = [];
          for await (const chunk of audioStream) chunks.push(chunk);
          return Buffer.concat(chunks);
        })(),
        timeout,
      ]);
      if (!buf || buf.length < 256) throw new Error('Neural TTS returned empty audio');
      const tmp = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, cachePath);
      return buf;
    } finally {
      try { if (typeof tts.close === 'function') tts.close(); } catch {}
    }
  })();
  inflightTts.set(hash, job);
  try {
    return await job;
  } finally {
    inflightTts.delete(hash);
  }
}

function prewarmDeckTts(deck) {
  if (game.branding.ttsEnabled === false) return;
  const voice = game.branding.ttsVoice;
  const rate = game.branding.ttsRate;
  (async () => {
    for (const q of deck) {
      try { await synthesizeNeuralMp3(q.q, voice, rate); } catch { break; }
    }
  })();
}

// ---------------------------------------------------------------- game state
const game = {
  phase: 'lobby',           // lobby | voting | vote_result | reading | question | reveal | leaderboard | round_end | final
  roundNumber: 1,
  paused: false,
  pausedElapsedMs: 0,
  pausedAutoMs: 0,
  phaseTimerEndsAt: 0,
  readingToken: null,
  shooterTriggerIndices: new Set(), // random question indices in current round that trigger a surprise shooter
  autoShootersFiredThisRound: 0,
  shooterDelayTimer: null,
  shooterWinnersThisGame: new Set(), // spread surprise shooters fairly before repeating winners
  usedQuestionKeys: loadUsedQuestionKeys(), // global question keys played across tonight's games
  playedSetsThisGame: new Set(),            // set ids already chosen in earlier rounds of this 5-round game
  ballotSets: [],                           // curated set options for the active voting round
  players: new Map(),       // stable player id -> player, retained while disconnected
  playerTokens: new Map(),  // private resume token -> player id
  sets: questionSets,
  votes: new Map(),         // player id -> setId
  voteEndTimer: null,
  chosenSet: null,          // winning question set for the current round
  deck: [],
  current: -1,
  questionStartAt: 0,
  durationMs: 0,
  answers: new Map(),       // player id -> { index, timeMs, correct }
  results: [],
  timer: null,
  branding: loadGameConfig(),
};

function clearTimer() {
  if (game.timer) {
    clearTimeout(game.timer);
    game.timer = null;
  }
  if (game.shooterDelayTimer) {
    clearTimeout(game.shooterDelayTimer);
    game.shooterDelayTimer = null;
  }
}
function clearVoteEndTimer() {
  if (game.voteEndTimer) {
    clearTimeout(game.voteEndTimer);
    game.voteEndTimer = null;
  }
}
function hashName(s) {
  let h = 7;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}
function makePlayer(name) {
  return { id: randomUUID(), token: randomUUID(), sockets: new Set(), name,
    avatar: AVATARS[hashName(name) % AVATARS.length], score: 0,
    roundScores: Array(TOTAL_ROUNDS).fill(0), inGame: false, lastReactionAt: 0 };
}
function uniqueName(raw) {
  const existing = [...game.players.values()];
  const clash = existing.find((p) => p.name.toLowerCase() === raw.toLowerCase());
  if (!clash) return raw;
  const taken = new Set(existing.map((p) => p.name.toLowerCase()));
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`;
    const cand = `${clash.name.slice(0, MAX_NAME_LEN - suffix.length)}${suffix}`;
    if (!taken.has(cand.toLowerCase())) return cand;
  }
}
function pointsFor(timeMs) {
  const t = Math.min(Math.max(timeMs, 0), game.durationMs);
  return Math.round(1000 * (1 - 0.5 * (t / game.durationMs)));
}
function nameOf(id) {
  return game.players.get(id)?.name ?? 'Someone';
}
function connectedPlayers() {
  return [...game.players.values()].filter((p) => p.sockets.size > 0);
}
function activeVotes() {
  return connectedPlayers().filter((p) => game.votes.has(p.id)).map((p) => game.votes.get(p.id));
}
function settleVoting() {
  if (game.phase !== 'voting' || game.paused) {
    if (game.paused) clearVoteEndTimer();
    return;
  }
  const players = connectedPlayers();
  if (!players.length || activeVotes().length < players.length) clearVoteEndTimer();
  else if (!game.voteEndTimer) game.voteEndTimer = setTimeout(finalizeVoting, VOTE_SETTLE_MS);
}
function questionDuration(setDuration) {
  return game.branding.questionSeconds == null ? (setDuration ?? DEFAULT_QUESTION_MS) : game.branding.questionSeconds * 1000;
}

// ---------------------------------------------------------------- deck building
function freshCountForSet(set) {
  let fresh = 0;
  for (const q of set.questions) {
    if (!game.usedQuestionKeys.has(questionKey(q))) fresh++;
  }
  return fresh;
}

function chooseBallotSets() {
  if (game.sets.length <= BALLOT_SIZE) return shuffle([...game.sets]);
  const unplayedThisGame = game.sets.filter((s) => !game.playedSetsThisGame.has(s.id));
  const primaryPool = unplayedThisGame.length >= BALLOT_SIZE ? unplayedThisGame : [...game.sets];
  const scored = shuffle([...primaryPool]).map((s) => ({
    set: s,
    freshRatio: s.questions.length ? freshCountForSet(s) / s.questions.length : 0,
    playedThisGame: game.playedSetsThisGame.has(s.id) ? 1 : 0,
  }));
  // Prefer sets not played in this game, then sets with higher fresh question ratios (with random tie-breaking via prior shuffle)
  scored.sort((a, b) => (a.playedThisGame - b.playedThisGame) || (Math.round(b.freshRatio * 10) - Math.round(a.freshRatio * 10)));
  return scored.slice(0, BALLOT_SIZE).map((x) => x.set);
}

// Build a progressive-difficulty deck for `roundNumber` (1 = Easy Warm-Up ... 5 = Mastermind).
// Pools matching-tier questions across ALL loaded question sets, excludes questions already
// played tonight, and interleaves round-robin across randomized sets for maximum variety.
function buildProgressiveDeck(roundNumber, roundSize) {
  const tier = Math.min(Math.max(roundNumber, 1), ROUND_TIERS.length);
  const allPool = [];
  for (const s of game.sets) {
    for (const q of s.questions) {
      if (q.difficulty === tier) allPool.push(q);
    }
  }
  const pool = allPool.length ? allPool : game.sets.flatMap((s) => s.questions);
  const fresh = pool.filter((q) => !game.usedQuestionKeys.has(questionKey(q)));
  const available = [...fresh];
  const limit = Math.min(roundSize, pool.length);
  if (available.length < limit) {
    // Only recycle this tier's used questions if its fresh pool is exhausted.
    const repeats = pool.filter((q) => game.usedQuestionKeys.has(questionKey(q)));
    shuffle(repeats);
    const needed = limit - available.length;
    for (const q of pool) game.usedQuestionKeys.delete(questionKey(q));
    available.push(...repeats.slice(0, needed));
  }

  // Group by setId, shuffle each set's bucket and shuffle the set order, then pick round-robin
  const bySet = new Map();
  for (const q of available) {
    const key = q.setId || 'default';
    if (!bySet.has(key)) bySet.set(key, []);
    bySet.get(key).push(q);
  }
  const buckets = [...bySet.values()];
  for (const b of buckets) shuffle(b);
  shuffle(buckets);

  const picked = [];
  let progress = true;
  while (picked.length < limit && progress) {
    progress = false;
    for (const b of buckets) {
      if (b.length) {
        picked.push(b.shift());
        progress = true;
        if (picked.length >= limit) break;
      }
    }
  }

  const deck = picked.map((q) => {
    game.usedQuestionKeys.add(questionKey(q));
    const order = q.answers.map((text, i) => ({ text, correct: i === q.correct }));
    if (q.shuffleAnswers !== false) shuffle(order);
    return {
      q: q.q,
      answers: order.map((o) => o.text),
      correctIndex: order.findIndex((o) => o.correct),
      durationMs: q.durationMs ?? DEFAULT_QUESTION_MS,
      round: q.round,
      setName: q.setName,
      difficulty: q.difficulty,
      fact: q.fact,
    };
  });
  saveUsedQuestionKeys(game.usedQuestionKeys);
  return deck;
}

// ---------------------------------------------------------------- phases
function activeBallot() {
  return game.ballotSets.length ? game.ballotSets : game.sets;
}

function startVoting() {
  if (game.phase !== 'lobby' && game.phase !== 'round_end') return;
  if (game.phase === 'round_end') game.roundNumber++;
  clearVoteEndTimer();
  clearTimer();
  game.votes.clear();
  if (game.sets.length <= 1) {
    game.chosenSet = game.sets[0] ?? null;
    if (game.chosenSet) game.playedSetsThisGame.add(game.chosenSet.id);
    game.phase = 'vote_result';
    broadcastPhase();
    startRound();
    return;
  }
  game.ballotSets = chooseBallotSets();
  game.phase = 'voting';
  game.chosenSet = null;
  broadcastPhase();
}

function registerVote(playerId, setId) {
  if (game.phase !== 'voting' || !game.players.has(playerId)) return;
  if (!activeBallot().some((s) => s.id === setId)) return;
  game.votes.set(playerId, setId);
  broadcastPhase();
  settleVoting();
}

function finalizeVoting() {
  if (game.phase !== 'voting') return;
  clearVoteEndTimer();
  const pool = activeBallot();
  const counts = {};
  for (const setId of activeVotes()) {
    if (pool.some((s) => s.id === setId)) counts[setId] = (counts[setId] ?? 0) + 1;
  }
  const top = Object.entries(counts);
  let winnerSet;
  if (top.length === 0) {
    winnerSet = pool[Math.floor(Math.random() * pool.length)]; // nobody voted: pick one from ballot
  } else {
    const best = Math.max(...top.map(([, n]) => n));
    const tied = top.filter(([, n]) => n === best).map(([id]) => id);
    const winnerId = tied.length === 1 ? tied[0] : tied[Math.floor(Math.random() * tied.length)];
    winnerSet = pool.find((s) => s.id === winnerId) ?? pool[0];
  }
  game.chosenSet = winnerSet;
  if (winnerSet) game.playedSetsThisGame.add(winnerSet.id);
  game.phase = 'vote_result';
  broadcastPhase();
}

function scheduleShooterDrops(deckLength, startFromIndex = 0, alreadyFired = 0) {
  game.shooterTriggerIndices.clear();
  // Skip Round 1 so the first surprise shooter arrives after the opening round
  if (game.roundNumber < 2) return;
  const desired = Math.max(0, game.branding.shootersPerRound ?? 1);
  const remainingNeeded = Math.max(0, desired - alreadyFired);
  const availableCount = Math.max(0, deckLength - startFromIndex);
  const count = Math.min(availableCount, remainingNeeded);
  if (count <= 0 || deckLength <= 0) return;
  // Prefer middle questions when deck has >= 4 questions so the drop feels genuinely unexpected!
  const candidates = [];
  const startIdx = startFromIndex === 0 && deckLength >= 4 ? 1 : startFromIndex;
  const endIdx = deckLength >= 4 && deckLength - 2 >= startIdx ? deckLength - 2 : deckLength - 1;
  for (let i = startIdx; i <= endIdx; i++) candidates.push(i);
  if (candidates.length < count) {
    for (let i = startFromIndex; i < deckLength; i++) if (!candidates.includes(i)) candidates.push(i);
  }
  shuffle(candidates);
  for (const idx of candidates.slice(0, count)) game.shooterTriggerIndices.add(idx);
}

function rescheduleRemainingShooterDrops() {
  if (!['reading', 'question', 'reveal', 'leaderboard'].includes(game.phase) || !game.deck.length) return;
  const startFrom = game.phase === 'leaderboard' ? game.current + 1 : Math.max(0, game.current);
  scheduleShooterDrops(game.deck.length, startFrom, game.autoShootersFiredThisRound);
}

function triggerSurpriseShooter() {
  const online = connectedPlayers();
  if (!online.length) return null;
  let eligible = online.filter((p) => !game.shooterWinnersThisGame.has(p.id));
  if (!eligible.length) {
    game.shooterWinnersThisGame.clear();
    eligible = online;
  }
  const winner = eligible[Math.floor(Math.random() * eligible.length)];
  game.shooterWinnersThisGame.add(winner.id);
  const prizeLabel = game.branding.shooterLabel || 'Free Shooter at the Bar!';
  const claimCode = `R${game.roundNumber}-${100 + Math.floor(Math.random() * 900)}`;
  const spokenAnnouncement = `Surprise shooter alert! Congratulations ${winner.name}, you just won a ${prizeLabel}`;
  const payload = {
    id: randomUUID(),
    winnerId: winner.id,
    winnerName: winner.name,
    winnerAvatar: winner.avatar,
    prizeLabel,
    roundNumber: game.roundNumber,
    claimCode,
    spokenAnnouncement,
  };
  io.emit('game:shooter_drop', payload);
  return payload;
}

function startRound(nextRoundNumber = null) {
  if (!['lobby', 'round_end', 'vote_result'].includes(game.phase) || connectedPlayers().length === 0) return;
  if (Number.isInteger(nextRoundNumber)) {
    game.roundNumber = Math.min(Math.max(nextRoundNumber, 1), TOTAL_ROUNDS);
  } else if (game.phase === 'round_end') {
    game.roundNumber = Math.min(game.roundNumber + 1, TOTAL_ROUNDS);
  } else if (game.phase === 'lobby') {
    game.roundNumber = 1;
  }
  const roundSize = game.branding.roundSize ?? 10;
  game.deck = buildProgressiveDeck(game.roundNumber, roundSize);
  game.results = [];
  game.autoShootersFiredThisRound = 0;
  scheduleShooterDrops(game.deck.length);
  prewarmDeckTts(game.deck);
  clearVoteEndTimer();
  clearTimer();
  game.phase = 'question';
  game.current = -1;
  for (const p of game.players.values()) {
    p.inGame = p.inGame || p.sockets.size > 0;
  }
  startQuestion(0);
}

function startQuestion(i) {
  clearTimer();
  game.paused = false;
  game.pausedElapsedMs = 0;
  game.pausedAutoMs = 0;
  game.current = i;
  game.answers.clear();
  const q = game.deck[i];
  game.durationMs = questionDuration(q.durationMs);
  const hostCount = io.sockets.adapter.rooms.get('host')?.size ?? 0;
  if (game.branding.ttsEnabled !== false && hostCount > 0) {
    game.phase = 'reading';
    const tok = randomUUID();
    game.readingToken = tok;
    const words = String(q.q ?? '').trim().split(/\s+/).length;
    const fallbackMs = Math.min(28000, Math.max(7500, words * 520 + 4500));
    game.phaseTimerEndsAt = Date.now() + fallbackMs;
    game.timer = setTimeout(() => revealQuestionAnswers(tok), fallbackMs);
    broadcastPhase();
  } else {
    beginAnsweringPhase();
  }
}

function beginAnsweringPhase() {
  clearTimer();
  game.paused = false;
  game.pausedElapsedMs = 0;
  game.pausedAutoMs = 0;
  game.readingToken = null;
  game.phase = 'question';
  const q = game.deck[game.current];
  game.durationMs = questionDuration(q.durationMs);
  game.questionStartAt = Date.now();
  game.phaseTimerEndsAt = game.questionStartAt + game.durationMs + ANSWER_GRACE_MS;
  broadcastPhase();
  emitLive();
  game.timer = setTimeout(endQuestion, game.durationMs + ANSWER_GRACE_MS);
}

function revealQuestionAnswers(token) {
  if (game.phase !== 'reading' || game.paused) return;
  if (token && token !== game.readingToken) return;
  beginAnsweringPhase();
}

function endQuestion() {
  if (game.phase !== 'question') return;
  clearTimer();
  game.paused = false;
  const q = game.deck[game.current];
  const entries = [...game.answers.entries()].map(([id, a]) => ({ id, ...a }));
  const correctEntries = entries.filter((e) => e.correct).sort((a, b) => a.timeMs - b.timeMs);
  const ranking = correctEntries.map((e, i) => {
    const p = game.players.get(e.id);
    const pts = pointsFor(e.timeMs);
    if (p) {
      p.score += pts;
      p.roundScores[game.roundNumber - 1] += pts;
    }
    return {
      id: e.id,
      name: nameOf(e.id),
      avatar: p?.avatar ?? '🎮',
      timeMs: e.timeMs,
      points: pts,
      rank: i + 1,
    };
  });
  const distribution = q.answers.map((_, idx) => entries.filter((e) => e.index === idx).length);
  game.results[game.current] = {
    correctIndex: q.correctIndex,
    distribution,
    ranking,
    fastest: ranking[0]
      ? { name: ranking[0].name, avatar: ranking[0].avatar, timeMs: ranking[0].timeMs, points: ranking[0].points }
      : null,
    correctCount: correctEntries.length,
    answeredCount: entries.length,
  };
  game.phase = 'reveal';
  game.phaseTimerEndsAt = Date.now() + REVEAL_MS;
  broadcastPhase();
  game.timer = setTimeout(showLeaderboard, REVEAL_MS);
}

function showLeaderboard() {
  clearTimer();
  game.paused = false;
  game.phase = 'leaderboard';
  const fireShooter = game.shooterTriggerIndices.delete(game.current);
  const waitMs = LEADERBOARD_MS + (fireShooter ? SHOOTER_EXTRA_MS : 0);
  game.phaseTimerEndsAt = Date.now() + waitMs;
  broadcastPhase();
  if (fireShooter) {
    game.shooterDelayTimer = setTimeout(() => {
      game.shooterDelayTimer = null;
      if (game.phase === 'leaderboard' && !game.paused) {
        game.autoShootersFiredThisRound++;
        triggerSurpriseShooter();
      }
    }, 900);
  }
  game.timer = setTimeout(nextQuestion, waitMs);
}

function nextQuestion() {
  clearTimer();
  game.paused = false;
  if (game.current + 1 < game.deck.length) {
    startQuestion(game.current + 1);
  } else {
    game.phase = game.roundNumber < TOTAL_ROUNDS ? 'round_end' : 'final';
    broadcastPhase();
  }
}

function playAgain() {
  clearTimer();
  clearVoteEndTimer();
  game.phase = 'lobby';
  game.paused = false;
  game.pausedElapsedMs = 0;
  game.pausedAutoMs = 0;
  game.readingToken = null;
  game.roundNumber = 1;
  // Intentionally retain game.usedQuestionKeys across multiple games in the same evening so questions do not repeat!
  game.playedSetsThisGame.clear();
  game.shooterTriggerIndices.clear();
  game.autoShootersFiredThisRound = 0;
  game.shooterWinnersThisGame.clear();
  game.ballotSets = [];
  game.deck = [];
  game.current = -1;
  game.answers.clear();
  game.results = [];
  game.votes.clear();
  game.chosenSet = null;
  for (const p of game.players.values()) {
    p.score = 0;
    p.roundScores.fill(0);
    p.inGame = false;
    if (!p.sockets.size) {
      game.players.delete(p.id);
      game.playerTokens.delete(p.token);
    }
  }
  broadcastPhase();
  emitHostPlayers();
}

function togglePause(forceState) {
  if (game.phase === 'lobby' || game.phase === 'final') return;
  const nextPaused = typeof forceState === 'boolean' ? forceState : !game.paused;
  if (nextPaused === game.paused) return;
  if (nextPaused) {
    game.paused = true;
    clearVoteEndTimer();
    if (game.phase === 'question') {
      game.pausedElapsedMs = Math.min(game.durationMs, Math.max(0, Date.now() - game.questionStartAt));
      clearTimer();
    } else if (game.phase === 'reading' || game.phase === 'reveal' || game.phase === 'leaderboard') {
      game.pausedAutoMs = Math.max(800, game.phaseTimerEndsAt - Date.now());
      clearTimer();
    }
    broadcastPhase();
  } else {
    game.paused = false;
    if (game.phase === 'question') {
      const elapsed = Math.min(game.durationMs, Math.max(0, game.pausedElapsedMs || 0));
      game.questionStartAt = Date.now() - elapsed;
      const rem = Math.max(250, game.durationMs - elapsed);
      game.phaseTimerEndsAt = Date.now() + rem + ANSWER_GRACE_MS;
      game.timer = setTimeout(endQuestion, rem + ANSWER_GRACE_MS);
      broadcastPhase();
      emitLive();
    } else if (game.phase === 'reading') {
      const q = game.deck[game.current];
      const words = String(q?.q ?? '').trim().split(/\s+/).length;
      const fallbackMs = Math.min(28000, Math.max(7500, words * 520 + 4500));
      game.phaseTimerEndsAt = Date.now() + fallbackMs;
      const tok = game.readingToken;
      game.timer = setTimeout(() => revealQuestionAnswers(tok), fallbackMs);
      broadcastPhase();
    } else if (game.phase === 'reveal') {
      const ms = Math.max(800, game.pausedAutoMs || REVEAL_MS);
      game.phaseTimerEndsAt = Date.now() + ms;
      game.timer = setTimeout(showLeaderboard, ms);
      broadcastPhase();
    } else if (game.phase === 'leaderboard') {
      const ms = Math.max(800, game.pausedAutoMs || LEADERBOARD_MS);
      game.phaseTimerEndsAt = Date.now() + ms;
      game.timer = setTimeout(nextQuestion, ms);
      broadcastPhase();
    } else if (game.phase === 'voting') {
      broadcastPhase();
      settleVoting();
    } else {
      broadcastPhase();
    }
  }
}

// The host screen has one contextual button + the Space key.
function hostPrimary() {
  game.paused = false;
  switch (game.phase) {
    case 'lobby':
      if (connectedPlayers().length > 0) startRound(1);
      break;
    case 'voting': finalizeVoting(); break;
    case 'vote_result':
      if (connectedPlayers().length > 0) startRound();
      break;
    case 'reading': beginAnsweringPhase(); break;
    case 'question': endQuestion(); break;
    case 'reveal': showLeaderboard(); break;
    case 'leaderboard': nextQuestion(); break;
    case 'round_end':
      if (connectedPlayers().length > 0) startRound(game.roundNumber + 1);
      break;
    case 'final': playAgain(); break;
  }
}

// ---------------------------------------------------------------- payloads
function setCards() {
  return activeBallot().map((s) => {
    const rounds = new Set(s.questions.map((q) => q.round || 'Round 1'));
    return {
      id: s.id,
      name: s.name,
      badge: s.badge,
      description: s.description,
      count: s.questions.length,
      freshCount: freshCountForSet(s),
      rounds: rounds.size,
      seconds: Math.round(questionDuration(s.durationMs) / 1000),
    };
  });
}
function voteCounts() {
  const counts = {};
  for (const setId of activeVotes()) counts[setId] = (counts[setId] ?? 0) + 1;
  return counts;
}
function scoreboard() {
  const rows = [...game.players.values()].filter((p) => p.inGame).map((p) => ({
    id: p.id, name: p.name, avatar: p.avatar, score: p.score,
    roundScores: [...p.roundScores], roundScore: p.roundScores[game.roundNumber - 1],
  }));
  rows.sort((a, b) => b.score - a.score);
  rows.forEach((r, i) => { r.rank = i > 0 && r.score === rows[i - 1].score ? rows[i - 1].rank : i + 1; });
  return rows;
}

function phasePayloadFor(socketId) {
  const playerId = io.sockets.sockets.get(socketId)?.data.playerId;
  const base = {
    phase: game.phase,
    paused: game.paused,
    title: '⚡ FlashTap',
    index: game.current,
    total: game.deck.length,
    roundNumber: game.roundNumber,
    totalRounds: TOTAL_ROUNDS,
    difficulty: ROUND_TIERS[game.roundNumber - 1] ?? ROUND_TIERS[0],
    nextDifficulty: ROUND_TIERS[game.roundNumber] ?? null,
    branding: game.branding,
  };
  if (game.phase === 'lobby') {
    return { ...base, count: connectedPlayers().length };
  }
  if (game.phase === 'voting' || game.phase === 'vote_result') {
    const common = {
      ...base,
      sets: setCards(),
      counts: voteCounts(),
      votedCount: activeVotes().length,
      totalPlayers: connectedPlayers().length,
      yourVote: game.votes.get(playerId) ?? null,
    };
    if (game.phase === 'vote_result') common.winnerId = game.chosenSet?.id ?? null;
    return common;
  }
  if (game.phase === 'reading') {
    const q = game.deck[game.current];
    return {
      ...base,
      question: q.q,
      round: q.round,
      readingToken: game.readingToken,
    };
  }
  if (game.phase === 'question') {
    const q = game.deck[game.current];
    const elapsed = game.paused ? game.pausedElapsedMs : (Date.now() - game.questionStartAt);
    return {
      ...base,
      question: q.q,
      answers: q.answers,
      durationMs: game.durationMs,
      remainingMs: Math.max(0, game.durationMs - elapsed),
      answeredIndex: game.answers.get(playerId)?.index ?? null,
      round: q.round,
    };
  }
  if (game.phase === 'reveal') {
    const r = game.results[game.current];
    const q = game.deck[game.current];
    let you = { answered: false };
    const ans = game.answers.get(playerId);
    if (ans) {
      you = {
        answered: true,
        correct: ans.correct,
        timeMs: ans.timeMs,
        points: ans.correct ? pointsFor(ans.timeMs) : 0,
      };
      if (ans.correct) you.rank = r.ranking.findIndex((e) => e.id === playerId) + 1;
    }
    return {
      ...base,
      question: q.q,
      answers: q.answers,
      correctIndex: r.correctIndex,
      distribution: r.distribution,
      fastest: r.fastest,
      correctCount: r.correctCount,
      answeredCount: r.answeredCount,
      fact: q.fact,
      ranking: r.ranking.slice(0, 3),
      you,
    };
  }
  // leaderboard | round_end | final
  const rows = scoreboard();
  const meRow = rows.find((r) => r.id === playerId) ?? null;
  return {
    ...base,
    board: rows,
    you: meRow ? { rank: meRow.rank, score: meRow.score, roundScore: meRow.roundScore, roundScores: meRow.roundScores } : null,
  };
}

function broadcastPhase() {
  for (const [id, sock] of io.sockets.sockets) {
    sock.emit('game:phase', phasePayloadFor(id));
  }
}
function emitHostPlayers() {
  io.to('host').emit('host:players', {
    players: connectedPlayers().map((p) => ({ name: p.name, avatar: p.avatar, score: p.score })),
  });
}
function emitLive() {
  if (game.phase === 'question') {
    const participants = new Set([...connectedPlayers().map((p) => p.id), ...game.answers.keys()]);
    io.to('host').emit('host:live', { answered: game.answers.size, total: participants.size });
  }
}

// ---------------------------------------------------------------- app + io
const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ---------------------------------------------------------------- sockets
io.on('connection', (socket) => {
  socket.on('host:register', () => {
    socket.join('host');
    socket.emit('game:config', game.branding);
    socket.emit('game:phase', phasePayloadFor(socket.id));
    emitHostPlayers();
  });

  socket.on('player:join', ({ name, token } = {}) => {
    if (typeof name !== 'string') return;
    const clean = clip(name, MAX_NAME_LEN);
    if (!clean) {
      socket.emit('player:join_error', { error: 'Please type a name first' });
      return;
    }
    let player = game.players.get(socket.data.playerId);
    if (!player && typeof token === 'string') player = game.players.get(game.playerTokens.get(token));
    if (!player) {
      // If a player got kicked off / opened a new browser mid-game without a saved token, reclaim their offline seat & score
      const offlineMatch = [...game.players.values()].find(
        (p) => p.sockets.size === 0 && p.name.toLowerCase() === clean.toLowerCase()
      );
      if (offlineMatch) {
        player = offlineMatch;
      } else {
        player = makePlayer(uniqueName(clean));
        game.players.set(player.id, player);
        game.playerTokens.set(player.token, player.id);
      }
    }
    socket.data.playerId = player.id;
    player.sockets.add(socket.id);
    if (['reading', 'question', 'reveal', 'leaderboard', 'round_end', 'final'].includes(game.phase)) player.inGame = true;
    socket.emit('game:config', game.branding);
    socket.emit('player:joined', { id: player.id, token: player.token, name: player.name, avatar: player.avatar, score: player.score });
    socket.emit('game:phase', phasePayloadFor(socket.id));
    emitHostPlayers();
    emitLive();
    settleVoting();
    if (game.phase === 'voting') broadcastPhase();
    else if (['leaderboard', 'round_end', 'final'].includes(game.phase)) {
      for (const hostId of io.sockets.adapter.rooms.get('host') ?? []) {
        io.to(hostId).emit('game:phase', phasePayloadFor(hostId));
      }
    }
  });

  socket.on('player:vote', ({ setId } = {}) => {
    if (typeof setId !== 'string') return;
    registerVote(socket.data.playerId, setId);
  });

  socket.on('player:answer', ({ index } = {}) => {
    const playerId = socket.data.playerId;
    if (game.paused || game.phase !== 'question' || !game.players.has(playerId)) return;
    const q = game.deck[game.current];
    if (!Number.isInteger(index) || index < 0 || index >= q.answers.length) return;
    if (game.answers.has(playerId)) return; // first answer stays locked across reconnects and tabs
    if (Date.now() > game.questionStartAt + game.durationMs + ANSWER_GRACE_MS) return;
    const timeMs = Math.min(Date.now() - game.questionStartAt, game.durationMs);
    game.answers.set(playerId, { index, timeMs, correct: index === q.correctIndex });
    for (const id of game.players.get(playerId).sockets) io.to(id).emit('player:answer_ack', { index, timeMs });
    emitLive();
  });

  socket.on('player:reaction', ({ emoji } = {}) => {
    const player = game.players.get(socket.data.playerId);
    if (!player || typeof emoji !== 'string') return;
    const glyph = REACTION_EMOJIS[emoji] ?? (ALLOWED_EMOJI_GLYPHS.has(emoji) ? emoji : null);
    if (!glyph) return;
    const now = Date.now();
    if (now - player.lastReactionAt < REACTION_MIN_INTERVAL_MS) return;
    player.lastReactionAt = now;
    io.to('host').emit('host:reaction', { emoji, glyph, name: player.name });
  });

  socket.on('host:primary', () => {
    if (socket.rooms.has('host')) hostPrimary();
  });
  socket.on('host:pause', ({ paused } = {}) => {
    if (socket.rooms.has('host')) togglePause(paused);
  });
  socket.on('host:tts_done', ({ readingToken } = {}) => {
    if (socket.rooms.has('host')) revealQuestionAnswers(readingToken);
  });
  socket.on('host:trigger_shooter', () => {
    if (socket.rooms.has('host')) triggerSurpriseShooter();
  });
  socket.on('host:stop', (_data, ack) => {
    if (!socket.rooms.has('host')) return;
    playAgain();
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('disconnect', () => {
    const player = game.players.get(socket.data.playerId);
    if (player) {
      player.sockets.delete(socket.id);
      emitHostPlayers();
      emitLive();
      settleVoting();
      if (game.phase === 'voting') broadcastPhase();
    }
  });
});

// ---------------------------------------------------------------- http routes
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/host', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/platform', (_req, res) => res.sendFile(path.join(__dirname, 'public/platform/index.html')));
app.use(express.static(path.join(__dirname, 'public')));

const joinInfoCache = new Map();
async function currentJoinInfo(gamePath = '') {
  const address = chooseJoinAddress();
  const url = `http://${address.ip}:${PORT}${gamePath}`;
  const qrInfo = joinInfoCache.get(gamePath);
  if (qrInfo?.url === url) return qrInfo;
  const qr = await QRCode.toDataURL(url, {
    margin: 2,
    width: 520,
    color: { dark: '#1b1035ff', light: '#ffffffff' },
  });
  const info = { url, qr, offline: address.name === 'offline' };
  joinInfoCache.set(gamePath, info);
  return info;
}
app.get('/api/qr', async (_req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store').json(await currentJoinInfo());
  } catch (err) { next(err); }
});
app.get('/api/config', (_req, res) => res.json(game.branding));
app.post('/api/config', express.json({ limit: '32kb' }), (req, res) => {
  if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
    res.status(400).json({ error: 'body must be an object' });
    return;
  }
  const prevShooters = game.branding.shootersPerRound;
  const cfg = sanitizeConfig({ ...game.branding, ...req.body, prizes: { ...game.branding.prizes, ...(req.body.prizes ?? {}) } });
  game.branding = cfg;
  if (cfg.shootersPerRound !== prevShooters) rescheduleRemainingShooterDrops();
  saveGameConfigFile(cfg);
  io.emit('game:config', cfg);   // both host screens and clients update live
  if (game.phase === 'voting' || game.phase === 'vote_result') broadcastPhase();
  io.of('/bingo').emit('branding', cfg);
  bingo.refreshBranding();
  moneyBag.refreshBranding();
  monopoly.refreshBranding();
  res.json(cfg);
});
let venuesCache = [];
try { venuesCache = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'venues.json'), 'utf8')); } catch {}
function questionBankStats() {
  const allKeys = new Set();
  const tierCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const s of questionSets) {
    for (const q of s.questions) {
      allKeys.add(questionKey(q));
      const t = q.difficulty ?? 3;
      if (tierCounts[t] != null) tierCounts[t]++;
    }
  }
  let usedCount = 0;
  for (const k of allKeys) {
    if (game.usedQuestionKeys.has(k)) usedCount++;
  }
  return {
    totalSets: questionSets.length,
    totalQuestions: allKeys.size,
    usedTonight: usedCount,
    freshRemaining: Math.max(0, allKeys.size - usedCount),
    tierCounts,
  };
}
app.get('/api/question-stats', (_req, res) => res.set('Cache-Control', 'no-store').json(questionBankStats()));
app.post('/api/reset-history', (_req, res) => {
  game.usedQuestionKeys.clear();
  saveUsedQuestionKeys(game.usedQuestionKeys);
  if (game.phase === 'voting' || game.phase === 'vote_result') broadcastPhase();
  res.json({ ok: true, ...questionBankStats() });
});
app.get('/api/tts/voices', (_req, res) => res.json(NEURAL_VOICES));
app.get('/api/tts', async (req, res) => {
  try {
    const text = String(req.query.text ?? '');
    const voice = String(req.query.voice ?? game.branding.ttsVoice ?? 'en-ZA-LukeNeural');
    const rate = req.query.rate ?? game.branding.ttsRate ?? 1.0;
    const mp3 = await synthesizeNeuralMp3(text, voice, rate);
    res.set({
      'Content-Type': 'audio/mpeg',
      'Content-Length': String(mp3.length),
      'Cache-Control': 'public, max-age=86400',
    }).send(mp3);
  } catch (err) {
    res.status(503).json({ error: err.message || 'Neural TTS unavailable' });
  }
});
app.get('/api/venues', (_req, res) => res.json(venuesCache));
app.get('/api/health', (_req, res) =>
  res.json({ ok: true, phase: game.phase, players: connectedPlayers().length, sets: questionSets.length, ...questionBankStats() }));

const bingo = attachBingo({ app, io, currentJoinInfo, baseDir: __dirname, stateDir: path.dirname(CONFIG_FILE), branding: () => game.branding });
const moneyBag = attachMoneyBag({ app, io, currentJoinInfo, baseDir: __dirname, branding: () => game.branding });
const monopoly = attachMonopoly({ app, io, currentJoinInfo, baseDir: __dirname, branding: () => game.branding });

function saveGameConfigFile(cfg) {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  } catch (err) {
    console.error(`! could not save config file ${CONFIG_FILE}: ${err.message}`);
  }
}

// ---------------------------------------------------------------- go
server.on('error', (err) => {
  if (err?.code === 'EADDRINUSE') {
    console.error(`✖ Port ${PORT} is already in use. Try:  npm start -- --port ${PORT + 1}`);
    process.exit(1);
  }
  throw err;
});

if (!QUIET) {
  console.log(`\n⚡ FlashTap — party server\n`);
  console.log(`   Players scan / open  :  ${JOIN_URL}`);
  console.log(`   Host big screen      :  ${JOIN_URL}/host\n`);
  console.log(await QRCode.toString(JOIN_URL, { type: 'utf8', small: true }));
  if (candidates.length > 1) {
    console.log('   Other addresses on this machine:');
    for (const c of candidates) {
      if (!IP_OVERRIDE && c.ip === chosen.ip) continue;
      console.log(`     ${c.name.padEnd(16)} http://${c.ip}:${PORT}`);
    }
    console.log('');
  }
  if (IP_OVERRIDE) console.log('   (address forced via --ip / HOST_IP)');
  console.log(`   ${questionSets.length} question sets loaded · setup screen: click the FlashTap logo on /host`);
  console.log('   Ctrl+C to stop.\n');
} else {
  console.log(`FlashTap server listening on ${PORT} (${JOIN_URL})`);
}

server.listen(PORT);
