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
  if (g.phase !== 'lobby') return 'Game shuru ho chuka hai';
  if (g.players.includes(uid)) return;
  if (g.players.length >= g.max) return `Sirf ${g.max} khiladi khel sakte hain`;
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
    if (g.phase !== 'play') return 'Game chal nahi raha';
    if (g.players[g.turn] !== uid) return 'Abhi aapki baari nahi';
    const i = a.cell;
    if (!(i >= 0 && i < 9) || g.board[i] != null) return 'Ye khana bhara hai';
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
    if (g.phase !== 'play') return 'Game chal nahi raha';
    if (g.players[g.turn] !== uid) return 'Abhi aapki baari nahi';
    const c = a.col;
    if (!(c >= 0 && c < 7)) return;
    let r = 5;
    while (r >= 0 && g.board[r][c] != null) r--;
    if (r < 0) return 'Ye column bhar gaya';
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
      g.phase = 'over'; g.winner = g.players.find((p) => p !== uid); g.msg = 'Haar maan li'; return;
    }
    if (g.phase !== 'play') return 'Game chal nahi raha';
    const turnIdx = g._c.turn() === 'w' ? 0 : 1;
    if (g.players[turnIdx] !== uid) return 'Abhi aapki baari nahi';
    let mv;
    try { mv = g._c.move({ from: a.from, to: a.to, promotion: a.promotion || 'q' }); } catch { return 'Ye chaal sahi nahi'; }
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
const ludo = {
  title: 'Ludo',
  create: () => ({ ...baseGame('ludo', 2, 4), colors: {}, tokens: {}, turn: 0, dice: null, rolled: false, movable: [], winners: [], log: '' }),
  start(g) {
    const cols = g.players.length === 2 ? ['red', 'yellow'] : COLORS.slice(0, g.players.length);
    g.colors = {}; g.tokens = {};
    g.players.forEach((p, i) => { g.colors[p] = cols[i]; g.tokens[cols[i]] = [-1, -1, -1, -1]; });
    g.phase = 'play'; g.turn = 0; g.dice = null; g.rolled = false; g.movable = []; g.winners = []; g.winner = null; g.sixes = 0; g.log = '';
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
  act(g, uid, a) {
    if (a.type === 'rematch') { this.start(g); return; }
    if (g.phase !== 'play') return 'Game chal nahi raha';
    if (g.players[g.turn] !== uid) return 'Abhi aapki baari nahi';
    const color = g.colors[uid];
    if (a.type === 'roll') {
      if (g.rolled) return 'Pehle goti chalo';
      g.dice = 1 + Math.floor(Math.random() * 6);
      g.rolled = true;
      g.sixes = g.dice === 6 ? (g.sixes || 0) + 1 : 0;
      if (g.sixes === 3) { g.log = 'Teen baar 6 – baari gayi'; this.next(g); return; }
      g.movable = this.movableFor(g, color, g.dice);
      if (!g.movable.length) { g.log = 'Koi chaal nahi'; const d = g.dice; this.next(g); g.lastDice = d; }
      return;
    }
    if (a.type === 'move') {
      if (!g.rolled) return 'Pehle dice daalo';
      const i = a.token;
      if (!g.movable.includes(i)) return 'Ye goti nahi chal sakti';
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
            toks.forEach((p, k) => { if (p >= 0 && p <= 50 && (STARTS[c] + p) % 52 === abs) { toks[k] = -1; bonus = true; g.log = 'Kaat diya! ⚔️'; } });
          }
        }
      }
      if (pos === 56) { bonus = true; g.log = 'Goti ghar pahunchi! 🏠'; }
      if (g.tokens[color].every((p) => p === 56) && !g.winners.includes(uid)) {
        g.winners.push(uid);
        if (!g.winner) g.winner = uid;
        if (g.winners.length >= g.players.length - 1) { g.phase = 'over'; return; }
        this.next(g); return;
      }
      g.lastDice = d;
      if (bonus) { g.dice = null; g.rolled = false; g.movable = []; } else this.next(g);
      return;
    }
  },
  view: (g) => ({ colors: g.colors, tokens: g.tokens, turn: g.turn, dice: g.dice ?? g.lastDice ?? null, rolled: g.rolled, movable: g.movable, winners: g.winners, log: g.log }),
};

/* ------------------------------------------------------------------ Draw & Guess */
const WORDS = [
  'aam', 'kela', 'chai', 'samosa', 'pizza', 'burger', 'cake', 'ice cream', 'pani puri', 'jalebi',
  'ghar', 'school', 'car', 'bike', 'train', 'aeroplane', 'rocket', 'boat', 'bus', 'cycle',
  'billi', 'kutta', 'haathi', 'sher', 'machli', 'titli', 'bandar', 'gaay', 'murga', 'saanp',
  'sooraj', 'chaand', 'taara', 'baarish', 'indradhanush', 'pahaad', 'ped', 'phool', 'nadi', 'samundar',
  'phone', 'laptop', 'TV', 'guitar', 'cricket bat', 'football', 'chashma', 'ghadi', 'chhata', 'kursi',
  'dil', 'smile', 'cake', 'gift', 'gubbara', 'diya', 'patang', 'rakhi', 'mehendi', 'shaadi',
  'doctor', 'police', 'teacher', 'chef', 'king', 'queen', 'bhoot', 'robot', 'alien', 'superhero',
  'popcorn', 'camera', 'movie', 'headphones', 'mic', 'book', 'pen', 'chabi', 'darwaza', 'khidki',
  'tota', 'mor', 'ullu', 'penguin', 'dinosaur', 'giraffe', 'zebra', 'oont', 'kachhua', 'kekda',
  'taj mahal', 'auto rickshaw', 'tractor', 'helicopter', 'ship', 'tent', 'bed', 'sofa', 'pankha', 'bulb',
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
    g.feed.push({ sys: true, text: `Word tha: ${g.word}` });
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
        g.feed.push({ sys: true, ok: true, text: `${nameOf(uid)} ne sahi guess kiya! +${pts}` });
        const guessers = g.players.filter((p) => p !== drawerId);
        if (guessers.every((p) => g.guessed.includes(p))) this.reveal(g, tick);
      } else {
        const close = g.phase === 'draw' && g.word && norm(text).length > 2 && norm(g.word).includes(norm(text)) && uid !== drawerId;
        if (uid === drawerId && g.phase === 'draw') return 'Drawer guess nahi kar sakta';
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

/* ------------------------------------------------------------------ Couple Corner (answer → reveal) */
const DECKS = {
  wyr: [
    ['Pahaad trip', 'Beach trip'], ['Chai', 'Coffee'], ['Movie ghar par', 'Movie theatre mein'], ['Subah jaldi uthna', 'Raat der tak jaagna'],
    ['Biryani', 'Pizza'], ['Message', 'Call'], ['Surprise gift', 'Surprise date'], ['Horror movie', 'Romantic movie'],
    ['Long drive', 'Long walk'], ['Paise bachana', 'Ghoomne mein kharch'], ['Baarish', 'Sardi'], ['Cook karna', 'Order karna'],
    ['Gaana gaana', 'Dance karna'], ['Kutta', 'Billi'], ['Shaadi mein dance', 'Shaadi mein khana'], ['Ek din bina phone', 'Ek din bina khana'],
  ],
  daily: [
    'Aaj ka sabse achha pal kya tha?', 'Agar abhi saath hote to kya karte?', 'Hamari pehli baat tumhe yaad hai? Kya thi?',
    'Ek cheez jo tumhe mujhme sabse achhi lagti hai?', 'Agle mahine saath kya karna chahoge?', 'Tumhara aaj ka mood ek gaane mein?',
    'Kaunsi aadat tum badalna chahte ho?', 'Bachpan ki sabse pyaari yaad?', 'Dream vacation kahan?', 'Aaj kis baat par hansi aayi?',
    'Mujhe 3 shabdon mein describe karo', 'Kaunsi movie saath dekhni hai?',
  ],
  quiz: [
    ['Mera favourite khana?', ['Biryani', 'Pizza', 'Dal chawal', 'Momos']], ['Main gussa ho jaun to kya chahiye?', ['Chocolate', 'Space', 'Hug', 'Sorry bolo']],
    ['Mera favourite season?', ['Garmi', 'Sardi', 'Baarish', 'Basant']], ['Weekend par main kya karna pasand karta/karti hoon?', ['Sona', 'Ghoomna', 'Movies', 'Doston se milna']],
    ['Mera dream job?', ['Business', 'Doctor', 'Artist', 'Traveller']], ['Main sabse zyada kis cheez se darta/darti hoon?', ['Andhera', 'Kide', 'Oonchai', 'Akelapan']],
    ['Mera favourite colour?', ['Laal', 'Kaala', 'Neela', 'Safed']], ['Mujhe kaunsa gift sabse achha lagega?', ['Kapde', 'Gadget', 'Handmade', 'Trip']],
  ],
  truth: [
    'Truth: Mujhe pehli baar dekh kar kya socha tha?', 'Dare: Apni sabse funny selfie camera par dikhao', 'Truth: Tumhara sabse embarrassing moment?',
    'Dare: 10 second ek gaana gao', 'Truth: Koi aisi baat jo maine kabhi nahi jaani?', 'Dare: Mera naam 3 alag andaaz mein bolo',
    'Truth: Mujhe kitna miss karte ho 1-10?', 'Dare: Abhi ek cute voice note bhejo', 'Truth: Tumhara secret talent?', 'Dare: Ek minute tak sirf English mein baat karo',
    'Truth: Hamari sabse achhi yaad?', 'Dare: Apna favourite dance step dikhao',
  ],
};
const talk = {
  title: 'Couple Corner',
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
    const card = g.mode === 'wyr' ? { q: 'Kya chunoge?', options: d } : g.mode === 'quiz' ? { q: d[0], options: d[1] } : { q: d };
    return {
      mode: g.mode, card, revealed: g.revealed, subject: g.players[g.subject], scores: g.scores,
      answered: Object.keys(g.answers),
      answers: g.revealed ? g.answers : (g.answers[uid] != null ? { [uid]: g.answers[uid] } : {}),
    };
  },
};

const GAMES = { tictactoe, connect4, chess, ludo, draw, talk };
module.exports = { GAMES, lobbyJoin, lobbyLeave };
