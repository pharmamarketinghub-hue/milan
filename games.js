'use strict';
/*
 * Hoomie games (server-authoritative).
 * Each game: create(room, starterId) -> game, join/leave, act(game, uid, action) -> error|undefined,
 * view(game, uid) -> what this player may see.
 */
const { Chess } = require('chess.js');

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* ------------------------------------------------------------------ lobby helpers */
function baseGame(type, min, max) {
  return { type, phase: 'lobby', players: [], min, max, winner: null, msg: '' };
}
function lobbyJoin(g, uid) {
  if (g.phase !== 'lobby') return 'The game has already started';
  if (g.players.includes(uid)) return;
  if (g.players.length >= g.max) return `Only ${g.max} players can play`;
  g.players.push(uid);
}
function lobbyLeave(g, uid) {
  if (g.phase === 'lobby') g.players = g.players.filter((p) => p !== uid);
}

/* ------------------------------------------------------------------ Tic-Tac-Toe */
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const tictactoe = {
  title: 'Tic-Tac-Toe',
  create: () => ({ ...baseGame('tictactoe', 2, 2), board: Array(9).fill(null), turn: 0, line: null }),
  start(g) { g.phase = 'play'; g.board = Array(9).fill(null); g.turn = 0; g.line = null; g.winner = null; },
  act(g, uid, a) {
    if (a.type === 'rematch') { g.players.reverse(); this.start(g); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    const i = a.cell;
    if (!(i >= 0 && i < 9) || g.board[i] != null) return 'That square is taken';
    g.board[i] = g.turn;
    for (const L of LINES) if (L.every((k) => g.board[k] === g.turn)) { g.line = L; g.winner = uid; g.phase = 'over'; return; }
    if (g.board.every((x) => x != null)) { g.phase = 'over'; g.winner = 'draw'; return; }
    g.turn = 1 - g.turn;
  },
  view: (g) => ({ board: g.board, turn: g.turn, line: g.line }),
};

/* ------------------------------------------------------------------ Connect 4 */
const connect4 = {
  title: 'Connect 4',
  create: () => ({ ...baseGame('connect4', 2, 2), board: [], turn: 0, line: null }),
  start(g) { g.phase = 'play'; g.board = Array.from({ length: 6 }, () => Array(7).fill(null)); g.turn = 0; g.line = null; g.winner = null; },
  act(g, uid, a) {
    if (a.type === 'rematch') { g.players.reverse(); this.start(g); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    const c = a.col;
    if (!(c >= 0 && c < 7)) return;
    let r = 5;
    while (r >= 0 && g.board[r][c] != null) r--;
    if (r < 0) return 'That column is full';
    g.board[r][c] = g.turn;
    const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (const [dr, dc] of dirs) {
      const cells = [[r, c]];
      for (const s of [1, -1]) {
        let rr = r + dr * s, cc = c + dc * s;
        while (rr >= 0 && rr < 6 && cc >= 0 && cc < 7 && g.board[rr][cc] === g.turn) { cells.push([rr, cc]); rr += dr * s; cc += dc * s; }
      }
      if (cells.length >= 4) { g.line = cells; g.winner = uid; g.phase = 'over'; return; }
    }
    if (g.board[0].every((x) => x != null)) { g.phase = 'over'; g.winner = 'draw'; return; }
    g.turn = 1 - g.turn;
  },
  view: (g) => ({ board: g.board, turn: g.turn, line: g.line }),
};

/* ------------------------------------------------------------------ Chess */
const chess = {
  title: 'Chess',
  create: () => ({ ...baseGame('chess', 2, 2), fen: null, last: null, history: [] }),
  start(g) { g._c = new Chess(); g.phase = 'play'; g.fen = g._c.fen(); g.last = null; g.history = []; g.winner = null; g.msg = ''; },
  act(g, uid, a) {
    if (a.type === 'rematch') { g.players.reverse(); this.start(g); return; }
    if (a.type === 'resign') {
      if (g.phase !== 'play' || !g.players.includes(uid)) return;
      g.phase = 'over'; g.winner = g.players.find((p) => p !== uid); g.msg = 'Resigned'; return;
    }
    if (g.phase !== 'play') return 'The game is not running';
    const turnIdx = g._c.turn() === 'w' ? 0 : 1;
    if (g.players[turnIdx] !== uid) return 'It is not your turn';
    let mv;
    try { mv = g._c.move({ from: a.from, to: a.to, promotion: a.promotion || 'q' }); } catch { return 'That move is not allowed'; }
    g.fen = g._c.fen(); g.last = { from: mv.from, to: mv.to }; g.history.push(mv.san);
    if (g._c.isCheckmate()) { g.phase = 'over'; g.winner = uid; g.msg = 'Checkmate!'; }
    else if (g._c.isDraw() || g._c.isStalemate()) { g.phase = 'over'; g.winner = 'draw'; g.msg = 'Draw'; }
  },
  view(g, uid) {
    if (!g._c) return { fen: null };
    const turnIdx = g._c.turn() === 'w' ? 0 : 1;
    const myTurn = g.phase === 'play' && g.players[turnIdx] === uid;
    return {
      fen: g.fen, turn: turnIdx, last: g.last, history: g.history.slice(-12), check: g._c.isCheck(),
      moves: myTurn ? g._c.moves({ verbose: true }).map((m) => m.from + m.to) : [],
    };
  },
};

/* ------------------------------------------------------------------ Ludo */
const COLORS = ['red', 'green', 'yellow', 'blue'];
const STARTS = { red: 0, green: 13, yellow: 26, blue: 39 };
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const isBot = (id) => typeof id === 'string' && id.startsWith('bot:');
const botName = (id) => 'Bot ' + String(id).slice(4);
function lobbyBot(g, add) {
  if (g.type !== 'ludo') return 'Bots are only available in Ludo';
  if (g.phase !== 'lobby') return 'The game has already started';
  if (add) {
    if (g.players.length >= g.max) return `Only ${g.max} players can play`;
    let n = 1; while (g.players.includes('bot:' + n)) n++;
    g.players.push('bot:' + n);
  } else {
    const i = g.players.map(isBot).lastIndexOf(true);
    if (i < 0) return 'No bots to remove';
    g.players.splice(i, 1);
  }
}
const ludo = {
  title: 'Ludo',
  create: () => ({ ...baseGame('ludo', 2, 4), colors: {}, tokens: {}, turn: 0, dice: null, rolled: false, movable: [], winners: [], log: '', auto: [], rollId: 0 }),
  start(g, room, tick) {
    if (tick) g._tick = tick;
    const cols = g.players.length === 2 ? ['red', 'yellow'] : COLORS.slice(0, g.players.length);
    g.colors = {}; g.tokens = {};
    g.players.forEach((p, i) => { g.colors[p] = cols[i]; g.tokens[cols[i]] = [-1, -1, -1, -1]; });
    g.phase = 'play'; g.turn = 0; g.dice = null; g.lastDice = null; g.rolled = false; g.movable = []; g.winners = []; g.winner = null; g.sixes = 0; g.log = ''; g.msg = '';
    g.rollId = (g.rollId || 0) + 1;
    this.drive(g);
  },
  movableFor(g, color, d) {
    return g.tokens[color].map((p, i) => ((p === -1 && d === 6) || (p >= 0 && p + d <= 56) ? i : -1)).filter((i) => i >= 0);
  },
  next(g) {
    for (let k = 1; k <= g.players.length; k++) {
      const t = (g.turn + k) % g.players.length;
      if (!g.winners.includes(g.players[t])) { g.turn = t; break; }
    }
    g.dice = null; g.rolled = false; g.movable = []; g.sixes = 0;
  },
  /* bots: a bot (or a player who left mid-game) plays automatically */
  isAuto: (g, id) => isBot(id) || (g.auto || []).includes(id),
  drive(g) {
    clearTimeout(g._t);
    if (g.phase !== 'play') return;
    const uid = g.players[g.turn];
    if (!this.isAuto(g, uid)) return;
    g._t = setTimeout(() => {
      if (g.phase !== 'play' || g.players[g.turn] !== uid) return;
      if (!g.rolled) this.act(g, uid, { type: 'roll' });
      else this.act(g, uid, { type: 'move', token: this.botPick(g, g.colors[uid]) });
      if (g._tick) g._tick();
    }, g.rolled ? 650 : 950);
  },
  takeover(g, id, users) {
    if (g.phase !== 'play' || isBot(id)) return false;
    const humans = g.players.filter((p) => p !== id && !isBot(p) && !(g.auto || []).includes(p) && users.has(p) && !g.winners.includes(p));
    if (!humans.length) return false;
    g.auto = [...(g.auto || []), id];
    this.drive(g);
    return true;
  },
  threat(g, color, idx) {
    for (const [c, toks] of Object.entries(g.tokens)) {
      if (c === color) continue;
      for (const q of toks) { if (q < 0 || q > 50) continue; const d = (idx - (STARTS[c] + q) % 52 + 52) % 52; if (d >= 1 && d <= 6 && q + d <= 50) return true; }
    }
    return false;
  },
  botPick(g, color) {
    const d = g.dice;
    let best = g.movable[0], bs = -1e9;
    for (const t of g.movable) {
      const p = g.tokens[color][t], np = p < 0 ? 0 : p + d;
      let s = np + Math.random() * 25;
      if (np === 56) s += 1000; if (p < 0) s += 300; if (np > 50 && p <= 50) s += 150;
      if (np <= 50) {
        const idx = (STARTS[color] + np) % 52;
        if (SAFE.has(idx)) s += 80;
        else {
          for (const [c, toks] of Object.entries(g.tokens)) if (c !== color) for (const q of toks) if (q >= 0 && q <= 50 && (STARTS[c] + q) % 52 === idx) s += 500 + q * 2;
          if (this.threat(g, color, idx)) s -= 220;
        }
      }
      if (p >= 0 && p <= 50) { const ci = (STARTS[color] + p) % 52; if (!SAFE.has(ci) && this.threat(g, color, ci)) s += 160; }
      if (s > bs) { bs = s; best = t; }
    }
    return best;
  },
  act(g, uid, a, tick) {
    if (tick) g._tick = tick;
    const err = this.play(g, uid, a);
    this.drive(g);
    return err;
  },
  play(g, uid, a) {
    if (a.type === 'rematch') { this.start(g); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    const color = g.colors[uid];
    if (a.type === 'roll') {
      if (g.rolled) return 'Move a token first';
      g.dice = 1 + Math.floor(Math.random() * 6);
      g.rollId = (g.rollId || 0) + 1;
      g.rolled = true;
      g.sixes = g.dice === 6 ? (g.sixes || 0) + 1 : 0;
      if (g.sixes === 3) { g.log = 'Three sixes – turn lost'; const d = g.dice; this.next(g); g.lastDice = d; return; }
      g.movable = this.movableFor(g, color, g.dice);
      if (!g.movable.length) {
        const d = g.dice; g.log = 'No moves possible';
        if (d === 6) { g.dice = null; g.rolled = false; g.movable = []; } else this.next(g);
        g.lastDice = d;
      }
      return;
    }
    if (a.type === 'move') {
      if (!g.rolled) return 'Roll the dice first';
      const i = a.token;
      if (!g.movable.includes(i)) return 'That token can’t move';
      const d = g.dice;
      let pos = g.tokens[color][i];
      pos = pos === -1 ? 0 : pos + d;
      g.tokens[color][i] = pos;
      let bonus = d === 6;
      g.log = '';
      if (pos <= 50) {
        const abs = (STARTS[color] + pos) % 52;
        if (!SAFE.has(abs)) {
          for (const [c, toks] of Object.entries(g.tokens)) {
            if (c === color) continue;
            toks.forEach((p, k) => { if (p >= 0 && p <= 50 && (STARTS[c] + p) % 52 === abs) { toks[k] = -1; bonus = true; g.log = 'Captured! ⚔️'; } });
          }
        }
      }
      if (pos === 56) { bonus = true; g.log = 'Token reached home! 🏠'; }
      g.lastDice = d;
      if (g.tokens[color].every((p) => p === 56) && !g.winners.includes(uid)) {
        g.winners.push(uid);
        if (!g.winner) g.winner = uid;
        const humansLeft = g.players.filter((p) => !g.winners.includes(p) && !this.isAuto(g, p));
        if (g.winners.length >= g.players.length - 1 || !humansLeft.length) { g.phase = 'over'; clearTimeout(g._t); return; }
        this.next(g); return;
      }
      if (bonus) { g.dice = null; g.rolled = false; g.movable = []; } else this.next(g);
      return;
    }
  },
  view: (g) => ({ colors: g.colors, tokens: g.tokens, turn: g.turn, dice: g.dice ?? g.lastDice ?? null, rolled: g.rolled, movable: g.movable, winners: g.winners, log: g.log, auto: g.auto || [], rollId: g.rollId || 0 }),
};

/* ------------------------------------------------------------------ Draw & Guess */
const WORDS = [
  'apple', 'banana', 'tea', 'pizza', 'burger', 'cake', 'ice cream', 'donut', 'popcorn', 'sandwich',
  'house', 'school', 'car', 'bike', 'train', 'airplane', 'rocket', 'boat', 'bus', 'bicycle',
  'cat', 'dog', 'elephant', 'lion', 'fish', 'butterfly', 'monkey', 'cow', 'chicken', 'snake',
  'sun', 'moon', 'star', 'rain', 'rainbow', 'mountain', 'tree', 'flower', 'river', 'beach',
  'phone', 'laptop', 'tv', 'guitar', 'cricket bat', 'football', 'glasses', 'watch', 'umbrella', 'chair',
  'heart', 'smile', 'gift', 'balloon', 'candle', 'kite', 'crown', 'ring', 'wedding', 'kiss',
  'doctor', 'police', 'teacher', 'chef', 'king', 'queen', 'ghost', 'robot', 'alien', 'superhero',
  'camera', 'movie', 'headphones', 'microphone', 'book', 'pen', 'key', 'door', 'window', 'clock',
  'parrot', 'peacock', 'owl', 'penguin', 'dinosaur', 'giraffe', 'zebra', 'camel', 'turtle', 'crab',
  'taj mahal', 'tractor', 'helicopter', 'ship', 'tent', 'bed', 'sofa', 'fan', 'light bulb', 'snowman',
];
const ROUND_MS = 80000;
const draw = {
  title: 'Draw & Guess',
  create: () => ({ ...baseGame('draw', 2, 12), drawer: 0, word: null, choices: [], guessed: [], scores: {}, strokes: [], endsAt: 0, round: 0, totalRounds: 0, feed: [] }),
  start(g, room, tick) {
    g.phase = 'choose'; g.scores = {}; g.players.forEach((p) => (g.scores[p] = 0));
    g.drawer = 0; g.round = 1; g.totalRounds = g.players.length * 2; g.feed = []; g.winner = null;
    this.prepare(g, tick);
  },
  prepare(g, tick) {
    g.word = null; g.guessed = []; g.strokes = []; g.choices = shuffle(WORDS).slice(0, 3); g.phase = 'choose';
    g.endsAt = Date.now() + 15000;
    clearTimeout(g._t);
    g._t = setTimeout(() => { if (g.phase === 'choose') { this.begin(g, pick(g.choices), tick); tick(); } }, 15000);
  },
  begin(g, word, tick) {
    g.word = word; g.phase = 'draw'; g.endsAt = Date.now() + ROUND_MS;
    clearTimeout(g._t);
    g._t = setTimeout(() => { this.reveal(g, tick); tick(); }, ROUND_MS);
  },
  reveal(g, tick) {
    clearTimeout(g._t);
    g.phase = 'reveal'; g.endsAt = Date.now() + 5000;
    g.feed.push({ sys: true, text: `The word was: ${g.word}` });
    g._t = setTimeout(() => {
      g.round++;
      if (g.round > g.totalRounds) {
        g.phase = 'over';
        const best = Object.entries(g.scores).sort((a, b) => b[1] - a[1])[0];
        g.winner = best ? best[0] : null;
      } else {
        g.drawer = (g.drawer + 1) % g.players.length;
        this.prepare(g, tick);
      }
      tick();
    }, 5000);
  },
  act(g, uid, a, tick, nameOf) {
    if (a.type === 'rematch') { this.start(g, null, tick); return; }
    const drawerId = g.players[g.drawer];
    if (a.type === 'choose') {
      if (g.phase !== 'choose' || uid !== drawerId || !g.choices.includes(a.word)) return;
      this.begin(g, a.word, tick); return;
    }
    if (a.type === 'guess') {
      const text = String(a.text || '').trim().slice(0, 60);
      if (!text) return;
      const norm = (s) => s.toLowerCase().replace(/[^a-z0-9ऀ-ॿ]/g, '');
      if (g.phase === 'draw' && uid !== drawerId && g.players.includes(uid) && !g.guessed.includes(uid) && norm(text) === norm(g.word)) {
        const left = Math.max(0, g.endsAt - Date.now());
        const pts = 50 + Math.round((left / ROUND_MS) * 100);
        g.scores[uid] = (g.scores[uid] || 0) + pts;
        g.scores[drawerId] = (g.scores[drawerId] || 0) + 25;
        g.guessed.push(uid);
        g.feed.push({ sys: true, ok: true, text: `${nameOf(uid)} guessed it! +${pts}` });
        const guessers = g.players.filter((p) => p !== drawerId);
        if (guessers.every((p) => g.guessed.includes(p))) this.reveal(g, tick);
      } else {
        const close = g.phase === 'draw' && g.word && norm(text).length > 2 && norm(g.word).includes(norm(text)) && uid !== drawerId;
        if (uid === drawerId && g.phase === 'draw') return 'The drawer can’t guess';
        g.feed.push({ name: nameOf(uid), text, close });
      }
      if (g.feed.length > 40) g.feed.splice(0, g.feed.length - 40);
      return;
    }
    if (a.type === 'clear') { if (uid === drawerId) g.strokes = []; return; }
  },
  stroke(g, uid, s) {
    if (g.phase !== 'draw' || g.players[g.drawer] !== uid) return false;
    if (g.strokes.length < 3000) g.strokes.push(s);
    return true;
  },
  view(g, uid) {
    const drawerId = g.players[g.drawer];
    const canSee = uid === drawerId || g.guessed.includes(uid) || g.phase === 'reveal' || g.phase === 'over';
    return {
      drawer: drawerId, phase: g.phase, endsAt: g.endsAt, round: g.round, totalRounds: g.totalRounds,
      word: canSee ? g.word : null,
      mask: g.word ? g.word.replace(/[^\s]/g, '_') : null,
      choices: uid === drawerId && g.phase === 'choose' ? g.choices : null,
      guessed: g.guessed, scores: g.scores, feed: g.feed.slice(-20), strokes: g.strokes,
    };
  },
};

/* ------------------------------------------------------------------ Party Questions (answer → reveal) */
const DECKS = {
  wyr: [
    ['Mountain trip', 'Beach trip'], ['Tea', 'Coffee'], ['Movie at home', 'Movie at the cinema'], ['Early bird', 'Night owl'],
    ['Biryani', 'Pizza'], ['Texting', 'Calling'], ['Surprise party', 'Surprise trip'], ['Horror movie', 'Comedy movie'],
    ['Long drive', 'Long walk'], ['Save money', 'Spend on travel'], ['Rainy day', 'Snowy day'], ['Cook together', 'Order in'],
    ['Sing', 'Dance'], ['Dogs', 'Cats'], ['Dance at the wedding', 'Eat at the wedding'], ['A day without phone', 'A day without food'],
  ],
  daily: [
    'What was the best moment of your day?', 'If we were all in one place right now, what would we do?', 'Which song is stuck in your head this week?',
    'What is the best movie you watched this year?', 'What should we all do together next month?', 'Describe your mood today as a song.',
    'Which habit do you want to change?', 'What is your sweetest childhood memory?', 'Where is your dream vacation?', 'What made you laugh today?',
    'Describe yourself in three words.', 'Which movie should we watch together next?',
  ],
  quiz: [
    ['My favourite food?', ['Biryani', 'Pizza', 'Home food', 'Momos']], ['When I am upset, what do I need?', ['Chocolate', 'Some space', 'A hug', 'An apology']],
    ['My favourite season?', ['Summer', 'Winter', 'Monsoon', 'Spring']], ['What do I love doing on weekends?', ['Sleeping', 'Going out', 'Movies', 'Meeting friends']],
    ['My dream job?', ['Business', 'Doctor', 'Artist', 'Traveller']], ['What am I most afraid of?', ['The dark', 'Insects', 'Heights', 'Being alone']],
    ['My favourite colour?', ['Red', 'Black', 'Blue', 'White']], ['Which gift would I love most?', ['Clothes', 'A gadget', 'Something handmade', 'A trip']],
  ],
  truth: [
    'Truth: What was your first impression of this group?', 'Dare: Show your funniest selfie face on camera', 'Truth: What is your most embarrassing moment?',
    'Dare: Sing a song for 10 seconds', 'Truth: Tell us something nobody here knows about you', 'Dare: Say your name in three different styles',
    'Truth: What is the last thing you searched on your phone?', 'Dare: Send a funny voice note right now', 'Truth: What is your secret talent?', 'Dare: Speak only in a funny accent for one minute',
  ],
};
const talk = {
  title: 'Party Questions',
  create: (room, uid, opts = {}) => ({ ...baseGame('talk', 2, 12), mode: DECKS[opts.mode] ? opts.mode : 'wyr', card: null, answers: {}, revealed: false, subject: 0, scores: {}, deck: [] }),
  start(g) { g.phase = 'play'; g.deck = shuffle(DECKS[g.mode].map((_, i) => i)); g.scores = {}; g.subject = 0; this.draw(g); },
  draw(g) {
    if (!g.deck.length) g.deck = shuffle(DECKS[g.mode].map((_, i) => i));
    g.card = g.deck.pop(); g.answers = {}; g.revealed = false;
  },
  act(g, uid, a) {
    if (a.type === 'mode' && DECKS[a.mode]) { g.mode = a.mode; this.start(g); return; }
    if (a.type === 'rematch') { this.start(g); return; }
    if (g.phase !== 'play') return;
    if (a.type === 'next') {
      g.subject = (g.subject + 1) % g.players.length;
      this.draw(g); return;
    }
    if (a.type === 'answer') {
      if (!g.players.includes(uid) || g.revealed) return;
      if (g.mode === 'truth') return;
      g.answers[uid] = String(a.value ?? '').slice(0, 300);
      if (g.players.every((p) => g.answers[p] != null)) {
        g.revealed = true;
        if (g.mode === 'quiz') {
          const subj = g.players[g.subject];
          for (const p of g.players) if (p !== subj && g.answers[p] === g.answers[subj]) g.scores[p] = (g.scores[p] || 0) + 1;
        }
      }
    }
  },
  view(g, uid) {
    const d = DECKS[g.mode][g.card];
    const card = g.mode === 'wyr' ? { q: 'Would you rather…', options: d } : g.mode === 'quiz' ? { q: d[0], options: d[1] } : { q: d };
    return {
      mode: g.mode, card, revealed: g.revealed, subject: g.players[g.subject], scores: g.scores,
      answered: Object.keys(g.answers),
      answers: g.revealed ? g.answers : (g.answers[uid] != null ? { [uid]: g.answers[uid] } : {}),
    };
  },
};

const GAMES = { tictactoe, connect4, chess, ludo, draw, talk };
module.exports = { GAMES, lobbyJoin, lobbyLeave, lobbyBot, isBot, botName };
