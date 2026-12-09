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
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    const color = g.colors[uid];
    if (a.type === 'roll') {
      if (g.rolled) return 'Move a token first';
      g.dice = 1 + Math.floor(Math.random() * 6);
      g.rolled = true;
      g.sixes = g.dice === 6 ? (g.sixes || 0) + 1 : 0;
      if (g.sixes === 3) { g.log = 'Three sixes – turn lost'; this.next(g); return; }
      g.movable = this.movableFor(g, color, g.dice);
      if (!g.movable.length) { g.log = 'No moves possible'; const d = g.dice; this.next(g); g.lastDice = d; }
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
  // Desi favourites
  'chai', 'samosa', 'jalebi', 'rickshaw', 'cricket', 'kite', 'rangoli', 'diya', 'mango', 'dosa', 'biryani', 'auto', 'dhol', 'mehndi', 'turban', 'saree', 'temple', 'taj mahal', 'lassi', 'pani puri', 'bollywood', 'tabla', 'peacock', 'coconut', 'scooter', 'ludo', 'carrom', 'umbrella', 'sunflower', 'tiffin',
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

/* ------------------------------------------------------------------ Couple Corner (answer → reveal) */
const DECKS = {
  wyr: [
    ['Mountain trip', 'Beach trip'], ['Chai', 'Coffee'], ['Movie at home', 'Movie at the cinema'], ['Early bird', 'Night owl'],
    ['Biryani', 'Pizza'], ['Texting all day', 'One long call at night'], ['Surprise gift', 'Surprise date'], ['Horror movie', 'Romantic movie'],
    ['Long drive', 'Long walk'], ['Save money', 'Spend on travel'], ['Rainy day', 'Winter morning'], ['Cook together', 'Order in'],
    ['Sing together', 'Dance together'], ['Dogs', 'Cats'], ['Dance at the wedding', 'Eat at the wedding'], ['A day without phone', 'A day without food'],
    ['Pani puri', 'Momos'], ['Goa', 'Manali'], ['Shah Rukh songs', 'Arijit songs'], ['Netflix and blanket', 'Night market and street food'],
    ['Big wedding', 'Small cosy wedding'], ['Read my chats for a day', 'Let me pick your outfit for a week'],
    ['Know my future', 'Relive our best day'], ['Matching outfits', 'Matching tattoos'], ['Sunrise date', 'Sunset date'],
    ['Video call every night', 'Meet every month'], ['Handwritten letter', 'Voice note at midnight'], ['Road trip', 'Flight trip'],
    ['Breakfast in bed', 'Candle-light dinner'], ['Be famous', 'Be rich quietly'], ['Live in the mountains', 'Live by the sea'],
    ['Lose your phone', 'Lose your wallet'], ['Ice cream in winter', 'Hot chai in summer'], ['Always be late', 'Always be 1 hour early'],
    ['Plan everything', 'Go with the flow'], ['Cricket match', 'Concert'], ['Diwali at home', 'New Year party'], ['Old songs', 'New songs'],
    ['Never fight again', 'Always make up with ice cream'], ['A house full of plants', 'A house full of pets'],
  ],
  likely: [
    'Who is more likely to fall asleep during a movie?', 'Who is more likely to cry at a sad scene?', 'Who is more likely to forget an anniversary?',
    'Who is more likely to say sorry first?', 'Who is more likely to eat the last slice?', 'Who is more likely to get lost on a trip?',
    'Who is more likely to spend all their salary on shopping?', 'Who is more likely to become famous?', 'Who is more likely to reply “ok” and be upset?',
    'Who is more likely to plan a surprise?', 'Who is more likely to sing in the shower?', 'Who is more likely to be late for a date?',
    'Who is more likely to stalk an ex?', 'Who is more likely to adopt five pets?', 'Who is more likely to talk to strangers?',
    'Who is more likely to binge a full series in one night?', 'Who is more likely to win a dance battle?', 'Who is more likely to cook something amazing?',
    'Who is more likely to laugh at the wrong moment?', 'Who is more likely to keep a secret forever?', 'Who is more likely to text first after a fight?',
    'Who is more likely to take 100 selfies?', 'Who is more likely to survive a horror movie?', 'Who is more likely to forget where they kept the keys?',
    'Who is more likely to start a business?', 'Who is more likely to cry at a wedding?', 'Who is more likely to order the same food every time?',
    'Who is more likely to sleep with the lights on?', 'Who is more likely to get angry when hungry?', 'Who is more likely to plan the next trip?',
  ],
  daily: [
    'What was the best moment of your day?', 'If we were together right now, what would we do?', 'Do you remember our first conversation? What was it?',
    'What is one thing you love most about me?', 'What should we do together next month?', 'Describe your mood today as a song.',
    'Which habit do you want to change?', 'What is your sweetest childhood memory?', 'Where is your dream vacation?', 'What made you laugh today?',
    'Describe me in three words.', 'Which movie should we watch together next?', 'What is one small thing I do that makes you smile?',
    'What would our perfect Sunday look like?', 'What is a dream you have never told anyone?', 'Which song reminds you of me?',
    'What is your favourite photo of us, and why?', 'What is something new you want us to try together?', 'What are you most grateful for this week?',
    'If you could teleport to me right now, what would you bring?', 'What was your first impression of me?', 'What is your comfort food on a bad day?',
    'What is one goal we should achieve together this year?', 'What made you feel loved recently?', 'Which festival do you want to celebrate together?',
    'What is your favourite thing about our talks?', 'If our love story was a movie, what would it be called?', 'What is one thing you want me to know today?',
    'What is the funniest thing that happened to you this week?', 'Where should our next date be?',
  ],
  quiz: [
    ['My favourite food?', ['Biryani', 'Pizza', 'Home food', 'Momos']], ['When I am upset, what do I need?', ['Chocolate', 'Some space', 'A hug', 'An apology']],
    ['My favourite season?', ['Summer', 'Winter', 'Monsoon', 'Spring']], ['What do I love doing on weekends?', ['Sleeping', 'Going out', 'Movies', 'Meeting friends']],
    ['My dream job?', ['Business', 'Doctor', 'Artist', 'Traveller']], ['What am I most afraid of?', ['The dark', 'Insects', 'Heights', 'Being alone']],
    ['My favourite colour?', ['Red', 'Black', 'Blue', 'White']], ['Which gift would I love most?', ['Clothes', 'A gadget', 'Something handmade', 'A trip']],
    ['My go-to drink?', ['Chai', 'Coffee', 'Cold drink', 'Juice']], ['My favourite movie type?', ['Romance', 'Comedy', 'Horror', 'Action']],
    ['What do I do first in the morning?', ['Check phone', 'Drink water', 'Snooze again', 'Brush teeth']], ['My biggest weakness?', ['Food', 'Sleep', 'Shopping', 'Overthinking']],
    ['Where would I love to travel?', ['Paris', 'Maldives', 'Ladakh', 'Japan']], ['My favourite way to say I love you?', ['Words', 'Hugs', 'Gifts', 'Doing things for you']],
    ['How do I eat pani puri?', ['Very spicy', 'Sweet', 'Medium', 'I skip it']], ['What would I save first in a fire?', ['Phone', 'Photos', 'Pet', 'Wallet']],
    ['My dream car?', ['SUV', 'Sports car', 'Classic jeep', 'Any car with good music']], ['My study or work style?', ['Last minute', 'Planned', 'With music', 'With snacks']],
    ['What annoys me most?', ['Late replies', 'Loud chewing', 'Being ignored', 'Slow internet']], ['My favourite dessert?', ['Gulab jamun', 'Ice cream', 'Chocolate cake', 'Rasmalai']],
  ],
  truth: [
    'What did you think when you first saw me?', 'What is your most embarrassing moment?', 'Tell me something I have never known about you.',
    'How much do you miss me, from 1 to 10?', 'What is your secret talent?', 'What is our best memory so far?', 'What is your biggest fear about us?',
    'Who was your first crush?', 'What is one thing you would change about yourself?', 'What is the silliest reason you got jealous?',
    'What is a habit of mine you secretly love?', 'What is the last lie you told?', 'What is something you have never told your parents?',
    'Which of my photos do you like the most?', 'What is your most-played song right now?', 'What was the best day of your life?',
    'What is something you are proud of this year?', 'If you could read my mind for one minute, what would you look for?', 'What makes you feel most loved?',
    'What is one thing you want us to do before the year ends?',
  ],
  dare: [
    'Show your funniest selfie face on camera', 'Sing a song for 10 seconds', 'Say my name in three different styles', 'Send a cute voice note right now',
    'Speak only in a funny accent for one minute', 'Show your favourite dance move', 'Do your best Bollywood dialogue', 'Show the last photo in your gallery',
    'Do 10 squats on camera', 'Write my name with your nose in the air', 'Talk like a news reader for 30 seconds', 'Make a heart with your hands and hold it for 10 seconds',
    'Show us the view from your window', 'Do your best impression of me', 'Tell a joke – if no one laughs, do another dare', 'Act like a cat for 20 seconds',
    'Send me a song that describes us', 'Wear something funny on your head for the next round', 'Say three nice things about everyone here', 'Show your silliest walk',
  ],
};

// Premium question packs (free-text answers, revealed together)
DECKS.deep = [
  'What is a fear you have never told anyone?', 'What does love mean to you, in one sentence?', 'When did you feel most proud of yourself?',
  'What is one thing you would change about your past?', 'What do you need more of from me?', 'What is a dream you have given up on?',
  'What makes you feel safe?', 'Which moment changed how you see life?', 'What is something you are still healing from?',
  'How do you want to be remembered?', 'What does a perfect ordinary day look like for you?', 'What is a belief you changed as you grew up?',
  'When do you feel most like yourself?', 'What are you most grateful for this year?', 'What is the kindest thing someone did for you?',
  'What would you tell your 15-year-old self?', 'What scares you about the future?', 'What is one promise you want us to keep?',
];
DECKS.ld = [
  'What is the first thing you will do when we meet?', 'Which time of day do you miss me most?', 'What should our next video-call date be?',
  'Which song should we both listen to tonight?', 'What small gift would make your day?', 'Where should we meet for our next trip?',
  'What is one ritual we should start for every call?', 'What do you do when you miss me?', 'How many days until we meet? Make a plan!',
  'What should we cook together on our next call?', 'Which photo of us is your favourite?', 'What is your favourite memory from our last meet?',
  'What would you show me in your city first?', 'What do you want to tell me before you sleep tonight?', 'What makes the distance feel smaller?',
];
DECKS.flirty = [
  'What was your first impression of me?', 'Which of my outfits is your favourite?', 'What is my cutest habit?', 'Describe me in three emojis.',
  'What compliment of mine do you remember most?', 'If we had a date tonight, where would we go?', 'What song makes you think of me?',
  'What is the most romantic thing you want to do with me?', 'Which nickname suits me best?', 'What do you love about my voice?',
  'When did you realise you liked me?', 'What is our perfect date in the rain?', 'Rate our last call out of 10 – and why?',
];
const PREMIUM_TALK = ['deep', 'ld', 'flirty'];
const TALK_MODES = ['wyr', 'likely', 'quiz', 'daily', 'truth', 'deep', 'ld', 'flirty'];
const talk = {
  title: 'Couple Corner',
  create: (room, uid, opts = {}) => ({ ...baseGame('talk', 2, 12), mode: TALK_MODES.includes(opts.mode) ? opts.mode : 'wyr', card: null, td: null, answers: {}, revealed: false, subject: 0, scores: {}, deck: [], stats: { rounds: 0, same: 0 } }),
  start(g) { g.phase = 'play'; g.deck = []; g.scores = {}; g.subject = 0; g.stats = { rounds: 0, same: 0 }; this.draw(g); },
  draw(g) {
    g.answers = {}; g.revealed = false;
    if (g.mode === 'truth') { g.card = null; g.td = null; return; } // the player picks Truth or Dare
    if (!g.deck.length) g.deck = shuffle(DECKS[g.mode].map((_, i) => i));
    g.card = g.deck.pop();
  },
  act(g, uid, a) {
    if (a.type === 'mode' && TALK_MODES.includes(a.mode)) { g.mode = a.mode; this.start(g); return; }
    if (a.type === 'rematch') { this.start(g); return; }
    if (g.phase !== 'play') return;
    if (a.type === 'next') { g.subject = (g.subject + 1) % g.players.length; this.draw(g); return; }
    if (a.type === 'pick' && g.mode === 'truth') {
      if (g.players[g.subject] !== uid) return 'It is not your turn to pick';
      if (g.td) return;
      const which = a.which === 'dare' ? 'dare' : 'truth';
      g.td = which; g.card = Math.floor(Math.random() * DECKS[which].length);
      return;
    }
    if (a.type === 'answer') {
      if (!g.players.includes(uid) || g.revealed || g.mode === 'truth') return;
      let v = String(a.value ?? '').slice(0, 300);
      if (g.mode === 'likely' && !g.players.includes(v)) return;
      g.answers[uid] = v;
      if (g.players.every((p) => g.answers[p] != null)) {
        g.revealed = true;
        const vals = g.players.map((p) => g.answers[p]);
        if (g.mode === 'wyr' || g.mode === 'likely') { g.stats.rounds++; if (vals.every((x) => x === vals[0])) g.stats.same++; }
        if (g.mode === 'quiz') {
          const subj = g.players[g.subject];
          g.stats.rounds++;
          let right = 0;
          for (const p of g.players) if (p !== subj && g.answers[p] === g.answers[subj]) { g.scores[p] = (g.scores[p] || 0) + 1; right++; }
          if (right && right === g.players.length - 1) g.stats.same++;
        }
      }
    }
  },
  view(g, uid) {
    let card = null;
    if (g.mode === 'truth') card = g.td ? { q: (g.td === 'dare' ? 'Dare: ' : 'Truth: ') + DECKS[g.td][g.card], td: g.td } : null;
    else if (g.mode === 'wyr') card = { q: 'Would you rather…', options: DECKS.wyr[g.card] };
    else if (g.mode === 'quiz') card = { q: DECKS.quiz[g.card][0], options: DECKS.quiz[g.card][1] };
    else if (g.mode === 'likely') card = { q: DECKS.likely[g.card], people: true };
    else card = { q: (DECKS[g.mode] || DECKS.daily)[g.card], premium: PREMIUM_TALK.includes(g.mode) };
    const pct = g.stats.rounds ? Math.round((g.stats.same / g.stats.rounds) * 100) : null;
    return {
      mode: g.mode, card, revealed: g.revealed, subject: g.players[g.subject], scores: g.scores, meter: { rounds: g.stats.rounds, same: g.stats.same, pct },
      answered: Object.keys(g.answers),
      answers: g.revealed ? g.answers : (g.answers[uid] != null ? { [uid]: g.answers[uid] } : {}),
    };
  },
};

/* ------------------------------------------------------------------ Rock Paper Scissors (first to 3) */
const RPS_BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
const rps = {
  title: 'Rock Paper Scissors',
  create: () => ({ ...baseGame('rps', 2, 2), picks: {}, score: [0, 0], round: 1, last: null, target: 3 }),
  start(g) { g.phase = 'play'; g.picks = {}; g.score = [0, 0]; g.round = 1; g.last = null; g.winner = null; },
  act(g, uid, a) {
    if (a.type === 'rematch') { this.start(g); return; }
    if (g.phase !== 'play') return 'The game is not running';
    const i = g.players.indexOf(uid);
    if (i < 0) return 'You are watching this game';
    if (!RPS_BEATS[a.pick]) return;
    if (g.picks[i]) return 'You already picked – waiting for the other player';
    g.picks[i] = a.pick;
    if (g.picks[0] && g.picks[1]) {
      const p0 = g.picks[0], p1 = g.picks[1];
      const w = RPS_BEATS[p0] === p1 ? 0 : RPS_BEATS[p1] === p0 ? 1 : -1;
      if (w >= 0) g.score[w]++;
      g.last = { picks: [p0, p1], w, round: g.round };
      g.round++; g.picks = {};
      if (g.score[0] >= g.target || g.score[1] >= g.target) { g.phase = 'over'; g.winner = g.players[g.score[0] >= g.target ? 0 : 1]; }
    }
  },
  view: (g, uid) => { const i = g.players.indexOf(uid); return { score: g.score, round: g.round, last: g.last, target: g.target, picked: [!!g.picks[0], !!g.picks[1]], myPick: i >= 0 ? g.picks[i] || null : null }; },
};

/* ------------------------------------------------------------------ Memory Match (find the pairs) */
const MEM_EMOJI = ['🍿', '🎬', '❤️', '🌙', '☕', '🎮', '🌹', '🍕', '🎧', '🐼', '🌈', '🎁', '🦋', '🍦', '🎸', '⭐'];
const memory = {
  title: 'Memory Match',
  create: () => ({ ...baseGame('memory', 2, 4), cards: [], open: [], matched: [], turn: 0, scores: {}, busy: false }),
  start(g) {
    const set = shuffle(MEM_EMOJI).slice(0, 8);
    Object.assign(g, { phase: 'play', cards: shuffle([...set, ...set]), open: [], matched: Array(16).fill(null), turn: 0, scores: {}, winner: null, busy: false });
  },
  act(g, uid, a, tick) {
    if (a.type === 'rematch') { clearTimeout(g._t); this.start(g); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    if (g.busy) return;
    const i = a.card;
    if (!(i >= 0 && i < 16) || g.matched[i] != null || g.open.includes(i)) return;
    g.open.push(i);
    if (g.open.length < 2) return;
    const [x, y] = g.open;
    if (g.cards[x] === g.cards[y]) {
      g.matched[x] = g.matched[y] = g.turn; g.scores[uid] = (g.scores[uid] || 0) + 1; g.open = [];
      if (g.matched.every((v) => v != null)) {
        g.phase = 'over';
        const best = Math.max(...g.players.map((p) => g.scores[p] || 0));
        const top = g.players.filter((p) => (g.scores[p] || 0) === best);
        g.winner = top.length > 1 ? 'draw' : top[0];
      }
    } else {
      g.busy = true;
      clearTimeout(g._t);
      g._t = setTimeout(() => { g.open = []; g.busy = false; g.turn = (g.turn + 1) % g.players.length; if (tick) tick(); }, 1200);
    }
  },
  view: (g) => ({ cards: g.cards.map((c, i) => (g.matched[i] != null || g.open.includes(i) ? c : null)), matched: g.matched, turn: g.turn, scores: g.scores }),
};

/* ------------------------------------------------------------------ Snakes & Ladders */
const SNL_JUMPS = { 1: 38, 4: 14, 9: 31, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 99, 16: 6, 47: 26, 49: 11, 56: 53, 62: 19, 64: 60, 87: 24, 93: 73, 95: 75, 98: 78 };
const snakes = {
  title: 'Snakes & Ladders',
  create: () => ({ ...baseGame('snakes', 2, 4), pos: {}, turn: 0, dice: null, log: [] }),
  start(g) { g.phase = 'play'; g.pos = {}; for (const p of g.players) g.pos[p] = 0; g.turn = 0; g.dice = null; g.log = []; g.winner = null; },
  act(g, uid, a, tick, nameOf) {
    if (a.type === 'rematch') { this.start(g); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    const d = 1 + Math.floor(Math.random() * 6);
    g.dice = d;
    let p = g.pos[uid] + d, note = '';
    const landed = p;
    if (p > 100) { p = g.pos[uid]; note = ' – needs an exact roll to reach 100'; }
    else if (SNL_JUMPS[p]) { const to = SNL_JUMPS[p]; note = to > p ? ` – ladder 🪜 up to ${to}!` : ` – snake 🐍 down to ${to}`; p = to; }
    g.pos[uid] = p;
    g.log.unshift(`${nameOf ? nameOf(uid) : 'Player'} rolled ${d} → ${landed > 100 ? p : landed}${note}`);
    g.log = g.log.slice(0, 5);
    if (p === 100) { g.phase = 'over'; g.winner = uid; return; }
    if (d !== 6) g.turn = (g.turn + 1) % g.players.length;
  },
  view: (g) => ({ pos: g.pos, turn: g.turn, dice: g.dice, log: g.log, jumps: SNL_JUMPS }),
};

/* ------------------------------------------------------------------ Word Chain (next word starts with the last letter) */
const WC_MS = 20000;
const wordchain = {
  title: 'Word Chain',
  create: () => ({ ...baseGame('wordchain', 2, 8), words: [], turn: 0, lives: {}, endsAt: 0, need: 'a' }),
  start(g, room, tick) {
    Object.assign(g, { phase: 'play', words: [], turn: 0, lives: {}, need: pick('abcdefghilmnoprstw'.split('')), winner: null });
    for (const p of g.players) g.lives[p] = 3;
    if (tick) g._tick = tick;
    this.arm(g);
  },
  arm(g) { clearTimeout(g._t); g.endsAt = Date.now() + WC_MS; g._t = setTimeout(() => { this.timeout(g); if (g._tick) g._tick(); }, WC_MS); },
  alive(g) { return g.players.filter((p) => g.lives[p] > 0); },
  nextTurn(g) { const n = g.players.length; for (let k = 1; k <= n; k++) { const t = (g.turn + k) % n; if (g.lives[g.players[t]] > 0) { g.turn = t; return; } } },
  checkEnd(g) { const al = this.alive(g); if (al.length <= 1) { g.phase = 'over'; g.winner = al[0] || 'draw'; clearTimeout(g._t); return true; } return false; },
  timeout(g) { if (g.phase !== 'play') return; const p = g.players[g.turn]; g.lives[p]--; if (this.checkEnd(g)) return; this.nextTurn(g); this.arm(g); },
  act(g, uid, a, tick) {
    if (tick) g._tick = tick;
    if (a.type === 'rematch') { this.start(g, null, g._tick); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    const w = String(a.word || '').toLowerCase().trim().replace(/[^a-z]/g, '');
    if (w.length < 3) return 'Use a word with 3 or more letters';
    if (w[0] !== g.need) return `The word must start with “${g.need.toUpperCase()}”`;
    if (g.words.some((x) => x.w === w)) return 'That word was already used';
    g.words.push({ w, by: uid });
    g.need = /[xqz]/.test(w[w.length - 1]) ? 'e' : w[w.length - 1];
    this.nextTurn(g); this.arm(g);
  },
  view: (g) => ({ words: g.words.slice(-14), turn: g.turn, lives: g.lives, endsAt: g.endsAt, need: g.need, count: g.words.length }),
};


/* ---------------------------------------------------------------- Antakshari
   Sing on the video call: a song starting with the letter, then everyone votes. */
const AK_SING_MS = 45000, AK_VOTE_MS = 15000;
const AK_START = 'abcdeghijklmnprstvy'.split('');
const antakshari = {
  title: 'Antakshari',
  create: () => ({ ...baseGame('antakshari', 2, 12), turn: 0, letter: 'a', stage: 'sing', song: '', votes: {}, scores: {}, round: 1, rounds: 3, endsAt: 0, log: [] }),
  start(g, room, tick) {
    Object.assign(g, { phase: 'play', turn: 0, letter: pick(AK_START), stage: 'sing', song: '', votes: {}, scores: {}, round: 1, rounds: 3, winner: null, log: [] });
    for (const p of g.players) g.scores[p] = 0;
    if (tick) g._tick = tick;
    this.arm(g, AK_SING_MS);
  },
  arm(g, ms) { clearTimeout(g._t); g.endsAt = Date.now() + ms; g._t = setTimeout(() => { this.expire(g); if (g._tick) g._tick(); }, ms); },
  expire(g) {
    if (g.phase !== 'play') return;
    if (g.stage === 'sing') { g.log.unshift({ by: g.players[g.turn], song: '', ok: false, pass: true }); this.next(g); }
    else this.settle(g);
  },
  settle(g) {
    const singer = g.players[g.turn];
    const vals = Object.values(g.votes);
    const yes = vals.filter(Boolean).length, no = vals.length - yes;
    const ok = yes >= no;
    if (ok) {
      g.scores[singer] = (g.scores[singer] || 0) + 10;
      const letters = g.song.toLowerCase().replace(/[^a-z]/g, '');
      const last = letters[letters.length - 1];
      g.letter = last && !/[qxz]/.test(last) ? last : pick(AK_START);
    }
    g.log.unshift({ by: singer, song: g.song, ok, yes, no });
    g.log = g.log.slice(0, 6);
    this.next(g);
  },
  next(g) {
    g.song = ''; g.votes = {}; g.stage = 'sing';
    g.turn = (g.turn + 1) % g.players.length;
    if (g.turn === 0) g.round++;
    if (g.round > g.rounds) return this.finish(g);
    this.arm(g, AK_SING_MS);
  },
  finish(g) {
    clearTimeout(g._t); g.phase = 'over';
    const best = Math.max(...g.players.map((p) => g.scores[p] || 0));
    const top = g.players.filter((p) => (g.scores[p] || 0) === best);
    g.winner = top.length === 1 ? top[0] : 'draw';
  },
  act(g, uid, a, tick) {
    if (tick) g._tick = tick;
    if (a.type === 'rematch') { this.start(g, null, g._tick); return; }
    if (g.phase !== 'play') return 'The game is not running';
    const singer = g.players[g.turn];
    if (a.type === 'sing') {
      if (uid !== singer) return 'It is not your turn to sing';
      if (g.stage !== 'sing') return 'Voting is going on';
      const t = String(a.song || '').replace(/[<>]/g, '').trim().slice(0, 60);
      if (!t) return 'Type the song you sang';
      if (t.toLowerCase().replace(/[^a-z]/g, '')[0] !== g.letter) return `The song must start with “${g.letter.toUpperCase()}”`;
      g.song = t; g.stage = 'vote'; g.votes = {};
      if (g.players.length < 2) return this.settle(g);
      this.arm(g, AK_VOTE_MS);
      return;
    }
    if (a.type === 'pass') { if (uid !== singer || g.stage !== 'sing') return; g.log.unshift({ by: uid, song: '', ok: false, pass: true }); this.next(g); return; }
    if (a.type === 'vote') {
      if (g.stage !== 'vote') return 'Nothing to vote on yet';
      if (uid === singer) return 'You cannot vote for yourself';
      if (!g.players.includes(uid)) return 'Only players can vote';
      g.votes[uid] = !!a.ok;
      if (Object.keys(g.votes).length >= g.players.length - 1) this.settle(g);
      return;
    }
    return 'Unknown move';
  },
  view: (g, uid) => ({ turn: g.turn, letter: g.letter, stage: g.stage, song: g.song, voted: Object.keys(g.votes).length, myVote: uid in g.votes ? g.votes[uid] : null, scores: g.scores, round: Math.min(g.round, g.rounds), rounds: g.rounds, endsAt: g.endsAt, log: g.log }),
};

/* ---------------------------------------------------------------- Tambola / Housie */
const TB_CALL_MS = 7000;
function tambolaTicket() {
  for (;;) {
    // pick 15 cells: 5 per row, every column at least once, at most 3 per column
    const rows = [0, 1, 2].map(() => shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]).slice(0, 5).sort((a, b) => a - b));
    const colCount = Array(9).fill(0);
    rows.forEach((r) => r.forEach((c) => colCount[c]++));
    if (colCount.some((n) => n === 0)) continue;
    const grid = [0, 1, 2].map(() => Array(9).fill(0));
    for (let c = 0; c < 9; c++) {
      const lo = c === 0 ? 1 : c * 10, hi = c === 8 ? 90 : c * 10 + 9;
      const pool = shuffle(Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)).slice(0, colCount[c]).sort((a, b) => a - b);
      let k = 0;
      for (let r = 0; r < 3; r++) if (rows[r].includes(c)) grid[r][c] = pool[k++];
    }
    return grid;
  }
}
const TB_PRIZES = { early5: { label: 'Early Five', pts: 10 }, top: { label: 'Top Line', pts: 20 }, middle: { label: 'Middle Line', pts: 20 }, bottom: { label: 'Bottom Line', pts: 20 }, full: { label: 'Full House', pts: 50 } };
const tambola = {
  title: 'Tambola',
  create: () => ({ ...baseGame('tambola', 2, 12), tickets: {}, bag: [], called: [], prizes: {}, scores: {}, endsAt: 0, paused: false, last: null }),
  start(g, room, tick) {
    Object.assign(g, { phase: 'play', tickets: {}, bag: shuffle(Array.from({ length: 90 }, (_, i) => i + 1)), called: [], prizes: {}, scores: {}, winner: null, paused: false, last: null });
    for (const p of g.players) { g.tickets[p] = tambolaTicket(); g.scores[p] = 0; }
    if (tick) g._tick = tick;
    this.arm(g, 4000);
  },
  arm(g, ms = TB_CALL_MS) { clearTimeout(g._t); if (g.paused) return; g.endsAt = Date.now() + ms; g._t = setTimeout(() => { this.call(g); if (g._tick) g._tick(); }, ms); },
  call(g) {
    if (g.phase !== 'play' || g.paused) return;
    const n = g.bag.pop();
    if (n == null) return this.finish(g);
    g.called.push(n);
    this.arm(g);
  },
  finish(g) {
    clearTimeout(g._t); g.phase = 'over';
    const best = Math.max(0, ...g.players.map((p) => g.scores[p] || 0));
    const top = g.players.filter((p) => (g.scores[p] || 0) === best);
    g.winner = best === 0 ? 'draw' : top.length === 1 ? top[0] : 'draw';
  },
  check(t, called, k) {
    const has = (n) => called.includes(n);
    const nums = (r) => t[r].filter(Boolean);
    if (k === 'early5') return t.flat().filter((n) => n && has(n)).length >= 5;
    if (k === 'top') return nums(0).every(has);
    if (k === 'middle') return nums(1).every(has);
    if (k === 'bottom') return nums(2).every(has);
    if (k === 'full') return t.flat().filter(Boolean).every(has);
    return false;
  },
  act(g, uid, a, tick, nameOf) {
    if (tick) g._tick = tick;
    if (a.type === 'rematch') { this.start(g, null, g._tick); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (a.type === 'pause') { if (uid !== g.host) return 'Only the caller can pause'; g.paused = !g.paused; if (g.paused) clearTimeout(g._t); else this.arm(g, 3000); return; }
    if (a.type === 'claim') {
      const k = String(a.prize || '');
      if (!TB_PRIZES[k]) return 'Unknown prize';
      if (!g.players.includes(uid)) return 'Only players can claim';
      if (g.prizes[k]) return `${TB_PRIZES[k].label} is already won`;
      if (!this.check(g.tickets[uid], g.called, k)) return `Not yet! Your ${TB_PRIZES[k].label} is not complete`;
      g.prizes[k] = uid; g.scores[uid] = (g.scores[uid] || 0) + TB_PRIZES[k].pts;
      g.last = { prize: k, by: uid, name: nameOf ? nameOf(uid) : '' };
      if (k === 'full') this.finish(g);
      return;
    }
    return 'Unknown move';
  },
  view: (g, uid) => ({ ticket: g.tickets[uid] || null, called: g.called.slice(-90), now: g.called[g.called.length - 1] || null, prizes: g.prizes, scores: g.scores, endsAt: g.endsAt, paused: g.paused, last: g.last, left: g.bag.length, prizeInfo: TB_PRIZES }),
};

/* ---------------------------------------------------------------- Match Predictor (cricket night)
   The game host asks quick questions while everyone watches the match; right guesses score. */
const PRED_PRESETS = [
  { q: 'Runs in the next over?', opts: ['0–5', '6–10', '11+'] },
  { q: 'Wicket in the next over?', opts: ['Yes', 'No'] },
  { q: 'Boundary in the next over?', opts: ['Yes', 'No'] },
  { q: 'Next ball?', opts: ['Dot', '1–3 runs', 'Boundary', 'Wicket'] },
  { q: 'Who wins the match?', opts: ['Team A', 'Team B'] },
  { q: 'Will the batter reach 50?', opts: ['Yes', 'No'] },
];
const predict = {
  title: 'Match Predictor',
  create: () => ({ ...baseGame('predict', 2, 12), state: 'idle', q: '', opts: [], picks: {}, scores: {}, history: [], asked: 0 }),
  start(g, room, tick) {
    Object.assign(g, { phase: 'play', state: 'idle', q: '', opts: [], picks: {}, scores: {}, history: [], asked: 0, winner: null });
    for (const p of g.players) g.scores[p] = 0;
    if (tick) g._tick = tick;
  },
  act(g, uid, a, tick) {
    if (tick) g._tick = tick;
    if (a.type === 'rematch') { this.start(g, null, g._tick); return; }
    if (g.phase !== 'play') return 'The game is not running';
    const host = uid === g.host;
    if (a.type === 'ask') {
      if (!host) return 'Only the game host asks questions';
      if (g.state !== 'idle') return 'Finish the current question first';
      let q, opts;
      if (Number.isInteger(a.preset) && PRED_PRESETS[a.preset]) ({ q, opts } = PRED_PRESETS[a.preset]);
      else { q = String(a.q || '').replace(/[<>]/g, '').trim().slice(0, 80); opts = (Array.isArray(a.opts) ? a.opts : []).map((o) => String(o).replace(/[<>]/g, '').trim().slice(0, 30)).filter(Boolean).slice(0, 4); }
      if (Array.isArray(a.teams) && a.teams.length === 2 && opts[0] === 'Team A') opts = a.teams.map((t) => String(t).replace(/[<>]/g, '').trim().slice(0, 30) || 'Team');
      if (!q || opts.length < 2) return 'Add a question and at least 2 options';
      Object.assign(g, { state: 'open', q, opts, picks: {} }); g.asked++;
      return;
    }
    if (a.type === 'pick') {
      if (g.state !== 'open') return 'Picks are closed';
      if (!g.players.includes(uid)) return 'Only players can pick';
      const i = Number(a.i);
      if (!(i >= 0 && i < g.opts.length)) return 'Pick an option';
      g.picks[uid] = i;
      return;
    }
    if (a.type === 'lock') { if (!host) return 'Only the game host can lock'; if (g.state !== 'open') return; g.state = 'locked'; return; }
    if (a.type === 'resolve') {
      if (!host) return 'Only the game host can reveal the answer';
      if (g.state === 'idle') return 'Ask a question first';
      const i = Number(a.i);
      if (!(i >= 0 && i < g.opts.length)) return 'Pick the right answer';
      const right = Object.entries(g.picks).filter(([, v]) => v === i).map(([k]) => k);
      for (const p of right) g.scores[p] = (g.scores[p] || 0) + 10;
      g.history.unshift({ q: g.q, a: g.opts[i], right: right.length, total: Object.keys(g.picks).length });
      g.history = g.history.slice(0, 5);
      Object.assign(g, { state: 'idle', q: '', opts: [], picks: {} });
      return;
    }
    if (a.type === 'finish') {
      if (!host) return 'Only the game host can finish';
      g.phase = 'over';
      const best = Math.max(0, ...g.players.map((p) => g.scores[p] || 0));
      const top = g.players.filter((p) => (g.scores[p] || 0) === best);
      g.winner = best === 0 || top.length !== 1 ? 'draw' : top[0];
      return;
    }
    return 'Unknown move';
  },
  view: (g, uid) => ({ state: g.state, q: g.q, opts: g.opts, myPick: uid in g.picks ? g.picks[uid] : null, counts: g.state === 'open' ? null : g.opts.map((_, i) => Object.values(g.picks).filter((v) => v === i).length), picked: Object.keys(g.picks).length, scores: g.scores, history: g.history, presets: PRED_PRESETS.map((p) => p.q) }),
};


/* ------------------------------------------------------------------ Emoji Movie Quiz */
const EMOJI_MOVIES = [
  ['🦁👑', 'The Lion King'], ['🚢🧊💔', 'Titanic'], ['🦖🏝️🚙', 'Jurassic Park'], ['🐠🔍🐟', 'Finding Nemo'], ['❄️👸⛄', 'Frozen'],
  ['🏠🎈👴', 'Up'], ['🐀👨‍🍳🍲', 'Ratatouille'], ['🤠🧸🚀', 'Toy Story'], ['🦈🏖️😱', 'Jaws'], ['🚗⚡🕰️', 'Back to the Future'],
  ['💊🕶️💻', 'The Matrix'], ['👨‍🚀🌽🕳️', 'Interstellar'], ['🐼🥋🥟', 'Kung Fu Panda'], ['👽📞🏠', 'E.T.'], ['🧠😊😢😡', 'Inside Out'],
  ['🐉🧒🔥', 'How to Train Your Dragon'], ['🐯🚣🌊', 'Life of Pi'], ['🧙‍♂️⚡👓', 'Harry Potter'], ['💍🌋🧝', 'The Lord of the Rings'], ['🤖🌱❤️', 'WALL-E'],
  ['🦸‍♂️🛡️🇺🇸', 'Captain America'], ['🔨⚡👱', 'Thor'], ['🦇🃏🌃', 'The Dark Knight'], ['🧜‍♀️🦀🎶', 'The Little Mermaid'], ['🐒🍌🏙️', 'King Kong'],
  ['🏏🌧️🇮🇳', 'Lagaan'], ['3️⃣🤓🎓', '3 Idiots'], ['🤼‍♀️👨‍👧‍👧🥇', 'Dangal'], ['🚂🌻💑', 'Dilwale Dulhania Le Jayenge'], ['👽📻🪐', 'PK'],
  ['🔥🐎🔫', 'Sholay'], ['🗡️👑🏔️', 'Baahubali'], ['🌳🪓🔥', 'Pushpa'], ['⛏️💰👑', 'KGF'], ['🏃‍♂️🇮🇳🏅', 'Bhaag Milkha Bhaag'],
  ['👦🎨⭐', 'Taare Zameen Par'], ['🏑🇮🇳👩', 'Chak De! India'], ['🍱📦💌', 'The Lunchbox'], ['🎹🕶️🔪', 'Andhadhun'], ['🦸‍♂️🧬🇮🇳', 'Krrish'],
  ['🐯🕵️🔫', 'Ek Tha Tiger'], ['🏏🧢🚂', 'M.S. Dhoni: The Untold Story'], ['🚽👫💑', 'Toilet: Ek Prem Katha'], ['🌊🤠🐘', 'RRR'], ['👻🏚️🌕', 'Stree'],
  ['🪐🧑‍🚀🇮🇳', 'Mission Mangal'], ['👨‍👩‍👧🔍🔒', 'Drishyam'], ['💃👰🏽🕺', 'Band Baaja Baaraat'], ['🗻👬📸', 'Zindagi Na Milegi Dobara'], ['🍬🧔💰', 'Jab We Met'],
];
const QUIZ_ROUNDS = 8, QUIZ_SECS = 15, QUIZ_REVEAL = 3500;
const emojiquiz = {
  title: 'Emoji Movie Quiz',
  create: () => ({ ...baseGame('emojiquiz', 1, 12), round: 0, deck: [], card: null, opts: [], answers: {}, reveal: false, scores: {}, endsAt: 0 }),
  start(g, room, tick) { clearTimeout(g._t); Object.assign(g, { phase: 'play', round: 0, deck: shuffle(EMOJI_MOVIES.map((_, i) => i)), scores: {}, winner: null, msg: '' }); this.next(g, tick); },
  next(g, tick) {
    clearTimeout(g._t);
    if (g.round >= QUIZ_ROUNDS) return this.finish(g);
    g.round++; g.card = g.deck.pop(); g.answers = {}; g.reveal = false;
    const right = EMOJI_MOVIES[g.card][1];
    const wrong = shuffle(EMOJI_MOVIES.filter((m) => m[1] !== right).map((m) => m[1])).slice(0, 3);
    g.opts = shuffle([right, ...wrong]);
    g.endsAt = Date.now() + QUIZ_SECS * 1000;
    g._t = setTimeout(() => { this.show(g, tick); tick && tick(); }, QUIZ_SECS * 1000);
  },
  show(g, tick) {
    clearTimeout(g._t); g.reveal = true;
    g._t = setTimeout(() => { this.next(g, tick); tick && tick(); }, QUIZ_REVEAL);
  },
  finish(g) {
    g.phase = 'over';
    const best = Math.max(0, ...g.players.map((p) => g.scores[p] || 0));
    const top = g.players.filter((p) => (g.scores[p] || 0) === best);
    g.winner = !best ? 'draw' : top.length > 1 ? 'draw' : top[0];
  },
  act(g, uid, a, tick) {
    if (a.type === 'rematch') { this.start(g, null, tick); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (!g.players.includes(uid)) return 'You are watching this game';
    if (g.reveal) return;
    if (g.answers[uid] != null) return 'You already answered';
    const i = Number(a.pick); if (!(i >= 0 && i < 4)) return;
    const ok = g.opts[i] === EMOJI_MOVIES[g.card][1];
    const left = Math.max(0, g.endsAt - Date.now()) / 1000;
    g.answers[uid] = { pick: i, ok, pts: ok ? 5 + Math.round(left / 1.5) : 0 };
    if (ok) g.scores[uid] = (g.scores[uid] || 0) + g.answers[uid].pts;
    if (g.players.every((p) => g.answers[p] != null)) this.show(g, tick);
  },
  view: (g, uid) => ({
    round: g.round, total: QUIZ_ROUNDS, clue: g.card != null ? EMOJI_MOVIES[g.card][0] : '', opts: g.opts, endsAt: g.endsAt, reveal: g.reveal, scores: g.scores,
    answer: g.reveal ? g.opts.indexOf(EMOJI_MOVIES[g.card][1]) : null,
    mine: g.answers[uid] || null, answered: Object.keys(g.answers).length,
    results: g.reveal ? Object.fromEntries(Object.entries(g.answers).map(([k, v]) => [k, v])) : null,
  }),
};

/* ------------------------------------------------------------------ Word Scramble */
const SCRAMBLE_WORDS = ['MOVIE', 'POPCORN', 'CINEMA', 'FRIEND', 'COFFEE', 'GUITAR', 'PLANET', 'CASTLE', 'GARDEN', 'ROCKET', 'PIRATE', 'DRAGON', 'JUNGLE', 'SUNSET', 'PUZZLE', 'BANANA', 'MONKEY', 'WINTER', 'SUMMER', 'PILLOW', 'CANDLE', 'BUTTER', 'CHERRY', 'SILVER', 'TICKET', 'CAMERA', 'SCREEN', 'TRAVEL', 'ISLAND', 'BRIDGE', 'FOREST', 'MARKET', 'BREEZE', 'COOKIE', 'MIRROR', 'WALLET', 'LAPTOP', 'SPIDER', 'TURTLE', 'RABBIT', 'ORANGE', 'PEPPER', 'CRICKET', 'MANGO', 'CHAI', 'SAMOSA', 'TRAIN', 'MONSOON', 'DIWALI', 'HOLIDAY', 'BIRTHDAY', 'KITCHEN', 'BLANKET', 'MESSAGE', 'PICTURE', 'RAINBOW', 'THUNDER', 'DIAMOND', 'VILLAGE', 'HEADPHONE'];
const SCR_ROUNDS = 8, SCR_SECS = 30, SCR_REVEAL = 3000;
function scrambleWord(w) { let s; let n = 0; do { s = shuffle(w.split('')).join(''); } while (s === w && ++n < 10); return s; }
const scramble = {
  title: 'Word Scramble',
  create: () => ({ ...baseGame('scramble', 1, 12), round: 0, deck: [], word: '', mixed: '', solved: null, reveal: false, scores: {}, endsAt: 0, wrong: {} }),
  start(g, room, tick) { clearTimeout(g._t); Object.assign(g, { phase: 'play', round: 0, deck: shuffle(SCRAMBLE_WORDS), scores: {}, winner: null, msg: '' }); this.next(g, tick); },
  next(g, tick) {
    clearTimeout(g._t);
    if (g.round >= SCR_ROUNDS) return emojiquiz.finish(g);
    g.round++; g.word = g.deck.pop(); g.mixed = scrambleWord(g.word); g.solved = null; g.reveal = false; g.wrong = {}; g.hintOn = false;
    g.endsAt = Date.now() + SCR_SECS * 1000;
    // after 12 s show the first letter as a hint, then reveal at the end
    g._t = setTimeout(() => { g.hintOn = true; tick && tick(); g._t = setTimeout(() => { this.show(g, tick); tick && tick(); }, (SCR_SECS - 12) * 1000); }, 12000);
  },
  show(g, tick) { clearTimeout(g._t); g.reveal = true; g._t = setTimeout(() => { this.next(g, tick); tick && tick(); }, SCR_REVEAL); },
  act(g, uid, a, tick) {
    if (a.type === 'rematch') { this.start(g, null, tick); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (!g.players.includes(uid)) return 'You are watching this game';
    if (g.reveal) return;
    const w = String(a.word || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 20);
    if (!w) return;
    if (w !== g.word) { g.wrong[uid] = (g.wrong[uid] || 0) + 1; return 'Not quite – try again!'; }
    const left = Math.max(0, g.endsAt - Date.now()) / 1000;
    const pts = 5 + Math.round(left / 3);
    g.scores[uid] = (g.scores[uid] || 0) + pts; g.solved = { by: uid, pts };
    this.show(g, tick);
  },
  view: (g) => ({
    round: g.round, total: SCR_ROUNDS, mixed: g.mixed, len: g.word.length, endsAt: g.endsAt, reveal: g.reveal, scores: g.scores, solved: g.solved,
    word: g.reveal ? g.word : null,
    hint: !g.reveal && g.hintOn ? g.word[0] : null,
  }),
};

/* ------------------------------------------------------------------ Reaction Duel (tap when it turns green) */
const RX_ROUNDS = 5;
const reaction = {
  title: 'Reaction Duel',
  create: () => ({ ...baseGame('reaction', 2, 8), round: 0, stage: 'wait', taps: {}, scores: {}, last: null }),
  start(g, room, tick) { clearTimeout(g._t); Object.assign(g, { phase: 'play', round: 0, scores: {}, winner: null, msg: '', last: null }); this.next(g, tick); },
  next(g, tick) {
    clearTimeout(g._t);
    if (g.round >= RX_ROUNDS) return emojiquiz.finish(g);
    g.round++; g.stage = 'wait'; g.taps = {};
    g._t = setTimeout(() => { g.stage = 'green'; g.greenAt = Date.now(); tick && tick(); g._t = setTimeout(() => { this.end(g, tick); tick && tick(); }, 4000); }, 2000 + Math.random() * 3000);
  },
  end(g, tick) {
    clearTimeout(g._t);
    const valid = Object.entries(g.taps).filter(([, t]) => !t.foul).sort((x, y) => x[1].ms - y[1].ms);
    const win = valid[0]?.[0] || null;
    if (win) g.scores[win] = (g.scores[win] || 0) + 1;
    g.last = { round: g.round, win, taps: g.taps };
    g.stage = 'reveal';
    g._t = setTimeout(() => { this.next(g, tick); tick && tick(); }, 3000);
  },
  act(g, uid, a, tick) {
    if (a.type === 'rematch') { this.start(g, null, tick); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (!g.players.includes(uid)) return 'You are watching this game';
    if (g.taps[uid] || g.stage === 'reveal') return;
    if (g.stage === 'wait') g.taps[uid] = { foul: true, why: 'too early' };
    else {
      const ms = Math.round(Number(a.ms));
      g.taps[uid] = !(ms >= 0) ? { foul: true, why: 'error' } : ms < 100 ? { foul: true, why: 'too fast to be real' } : { ms: Math.min(ms, 3000) };
    }
    if (g.players.every((p) => g.taps[p])) this.end(g, tick);
  },
  view: (g, uid) => ({ round: g.round, total: RX_ROUNDS, stage: g.stage, scores: g.scores, mine: g.taps[uid] || null, tapped: Object.keys(g.taps).length, last: g.stage === 'reveal' ? g.last : null }),
};

/* ------------------------------------------------------------------ Dots & Boxes */
const DB_N = 4; // 4 x 4 boxes
const dots = {
  title: 'Dots & Boxes',
  create: () => ({ ...baseGame('dots', 2, 4), hl: [], vl: [], boxes: [], turn: 0, scores: {}, lastLine: null }),
  start(g) {
    Object.assign(g, { phase: 'play', hl: Array((DB_N + 1) * DB_N).fill(null), vl: Array(DB_N * (DB_N + 1)).fill(null), boxes: Array(DB_N * DB_N).fill(null), turn: 0, scores: {}, winner: null, lastLine: null });
  },
  act(g, uid, a) {
    if (a.type === 'rematch') { g.players.push(g.players.shift()); this.start(g); return; }
    if (g.phase !== 'play') return 'The game is not running';
    if (g.players[g.turn] !== uid) return 'It is not your turn';
    const kind = a.kind === 'v' ? 'vl' : 'hl', i = Number(a.i);
    if (!(i >= 0 && i < g[kind].length) || g[kind][i] != null) return 'That line is taken';
    g[kind][i] = g.turn; g.lastLine = { kind, i };
    let made = 0;
    for (let r = 0; r < DB_N; r++) for (let c = 0; c < DB_N; c++) {
      const b = r * DB_N + c;
      if (g.boxes[b] != null) continue;
      if (g.hl[r * DB_N + c] != null && g.hl[(r + 1) * DB_N + c] != null && g.vl[r * (DB_N + 1) + c] != null && g.vl[r * (DB_N + 1) + c + 1] != null) { g.boxes[b] = g.turn; made++; }
    }
    if (made) g.scores[uid] = (g.scores[uid] || 0) + made;
    else g.turn = (g.turn + 1) % g.players.length;
    if (g.boxes.every((x) => x != null)) emojiquiz.finish(g);
  },
  view: (g) => ({ n: DB_N, hl: g.hl, vl: g.vl, boxes: g.boxes, turn: g.turn, scores: g.scores, lastLine: g.lastLine }),
};

/* ------------------------------------------------------------------ Jigsaw Puzzle (co-op: everyone swaps pieces on one board) */
const PUZ_LEVELS = [3, 4, 5, 6]; // pieces per side: 9, 16, 25, 36
const PUZ_NAMES = ['Easy', 'Medium', 'Hard', 'Expert'];
const PUZ_PICS = new Map(); // id -> { buf, at } – photos people upload, kept in memory for a while
function puzzleStore(data) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 500 || buf.length > 600 * 1024) return null;
  const id = require('crypto').randomBytes(9).toString('base64url');
  PUZ_PICS.set(id, { buf, type: 'image/' + m[1], at: Date.now() });
  // keep memory small: at most 60 photos, none older than 12 hours
  for (const [k, v] of PUZ_PICS) if (PUZ_PICS.size > 60 || Date.now() - v.at > 12 * 3600e3) PUZ_PICS.delete(k); else break;
  return id;
}
const puzzleImage = (id) => PUZ_PICS.get(String(id)) || null;
const randomPhoto = () => `https://picsum.photos/seed/hoomie${Math.floor(Math.random() * 1e6)}/900/900`;
const jigsaw = {
  title: 'Jigsaw Puzzle',
  create: () => ({ ...baseGame('jigsaw', 1, 8), level: 0, img: null, custom: false, order: [], sel: {}, moves: 0, startedAt: 0, solvedAt: 0, best: {}, last: null, helpers: {} }),
  board(g) {
    const n = PUZ_LEVELS[g.level], N = n * n;
    let order;
    do { order = shuffle([...Array(N).keys()]); } while (order.filter((p, i) => p === i).length > Math.max(1, Math.floor(N / 8)));
    Object.assign(g, { phase: 'play', order, sel: {}, moves: 0, startedAt: Date.now(), solvedAt: 0, last: null, helpers: {}, winner: null, msg: '' });
  },
  start(g) { if (!g.img) { g.img = randomPhoto(); g.custom = false; } this.board(g); },
  act(g, uid, a) {
    const t = a.type;
    if (t === 'level') { const l = Number(a.level); if (!(l >= 0 && l < PUZ_LEVELS.length)) return; g.level = l; return g.phase === 'lobby' ? undefined : this.board(g); }
    if (t === 'random') { g.img = randomPhoto(); g.custom = false; return g.phase === 'lobby' ? undefined : this.board(g); }
    if (t === 'image') { const id = puzzleStore(a.data); if (!id) return 'That photo could not be used – try a smaller JPG or PNG'; g.img = '/gimg/' + id; g.custom = true; return g.phase === 'lobby' ? undefined : this.board(g); }
    if (t === 'next') { g.level = Math.min(PUZ_LEVELS.length - 1, g.level + 1); if (!g.custom) g.img = randomPhoto(); return this.board(g); }
    if (t === 'rematch') { if (!g.custom) g.img = randomPhoto(); return this.board(g); }
    if (t !== 'pick' || g.phase !== 'play') return;
    // anyone in the room can help – they join the puzzle on their first tap
    if (!g.players.includes(uid)) { if (g.players.length >= g.max) return 'The puzzle team is full'; g.players.push(uid); }
    const i = Number(a.i);
    if (!(i >= 0 && i < g.order.length)) return;
    if (g.order[i] === i) return; // already in the right place – locked
    const s = g.sel[uid];
    if (s == null) { g.sel[uid] = i; return; }
    delete g.sel[uid];
    if (s === i) return;
    [g.order[s], g.order[i]] = [g.order[i], g.order[s]];
    g.moves++; g.helpers[uid] = (g.helpers[uid] || 0) + 1;
    g.last = { a: s, b: i, by: uid, at: Date.now() };
    for (const k of Object.keys(g.sel)) if (g.sel[k] === s || g.sel[k] === i || g.order[g.sel[k]] === g.sel[k]) delete g.sel[k];
    if (g.order.every((p, k) => p === k)) {
      g.solvedAt = Date.now(); g.phase = 'over'; g.winner = null;
      const secs = Math.round((g.solvedAt - g.startedAt) / 1000);
      if (!g.best[g.level] || secs < g.best[g.level]) g.best[g.level] = secs;
    }
  },
  view: (g) => ({ n: PUZ_LEVELS[g.level], level: g.level, levels: PUZ_NAMES, img: g.img, custom: g.custom, order: g.order, sel: g.sel, moves: g.moves, startedAt: g.startedAt, solvedAt: g.solvedAt, best: g.best, last: g.last, helpers: g.helpers }),
};

const GAMES = { tictactoe, connect4, chess, ludo, draw, talk, rps, memory, snakes, wordchain, antakshari, tambola, predict, emojiquiz, scramble, reaction, dots, jigsaw };
module.exports = { GAMES, lobbyJoin, lobbyLeave, PREMIUM_TALK, puzzleImage };
