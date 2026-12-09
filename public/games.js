/* Hoomie games – client UI (boards, dice, canvas, cards). Server is authoritative. */
(() => {
  'use strict';
  const HM = window.HM;
  const $ = (s, r = document) => r.querySelector(s);
  const h = HM.h;
  const ic = HM.ic;

  const CATALOG = [
    { type: 'jigsaw', title: 'Jigsaw Puzzle', sub: 'Solve it together', art: 'jigsaw', isNew: true },
    { type: 'emojiquiz', title: 'Emoji Movie Quiz', sub: 'Guess the film', art: 'emojiquiz', isNew: true },
    { type: 'reaction', title: 'Reaction Duel', sub: 'Fastest tap wins', art: 'reaction', isNew: true },
    { type: 'scramble', title: 'Word Scramble', sub: 'Unjumble the word', art: 'scramble', isNew: true },
    { type: 'dots', title: 'Dots & Boxes', sub: '2–4 players', art: 'dots', isNew: true },
    { type: 'ludo', title: 'Ludo', sub: '2–4 players', art: 'ludo' },
    { type: 'chess', title: 'Chess', sub: '2 players', art: 'chess' },
    { type: 'draw', title: 'Draw & Guess', sub: 'Draw and guess', art: 'draw' },
    { type: 'tictactoe', title: 'Tic-Tac-Toe', sub: 'Quick classic', art: 'ttt' },
    { type: 'connect4', title: 'Connect 4', sub: 'Get four in a row', art: 'c4' },
    { type: 'talk', title: 'Couple Corner', sub: 'Quiz · Most likely · Truth/Dare', art: 'couple' },
    { type: 'memory', title: 'Memory Match', sub: 'Find the pairs', art: 'memorygame' },
    { type: 'snakes', title: 'Snakes & Ladders', sub: '2–4 players', art: 'snakes' },
    { type: 'rps', title: 'Rock Paper Scissors', sub: 'First to 3', art: 'rps' },
    { type: 'wordchain', title: 'Word Chain', sub: 'Last letter → next word', art: 'wordchain' },
    { type: 'antakshari', title: 'Antakshari', sub: 'Sing on the call', art: 'antakshari' },
    { type: 'tambola', title: 'Tambola', sub: 'Housie · 2–12 players', art: 'tambola' },
    { type: 'predict', title: 'Match Predictor', sub: 'Cricket night game', art: 'predict' },
  ];
  const TALK_MODES = { wyr: 'Would You Rather', likely: 'Who’s More Likely', quiz: 'How Well Do You Know Me', daily: 'Daily Question', truth: 'Truth or Dare', deep: 'Deep Talk', ld: 'Long Distance', flirty: 'Cute & Flirty' };

  let G = null; // current game view
  let open = false;
  const panel = $('#gamePanel');
  const body = $('#gameBody');
  const pill = $('#gamePill');

  function show(v) {
    open = v;
    panel.classList.toggle('hidden', !v);
    renderPill();
    if (v) render();
  }
  function renderPill() {
    const active = G && G.phase !== 'over';
    pill.classList.toggle('hidden', open || !G);
    if (G) pill.querySelector('span').textContent = active ? `${G.title} ${G.phase === 'lobby' ? '– tap to join' : 'in progress'}` : `${G.title} – see result`;
  }
  $('#gameClose').onclick = () => show(false);
  pill.onclick = () => show(true);
  HM.openGames = () => show(true);

  const me = () => HM.me();
  const name = (id) => (id === me() ? 'You' : (G?.players.find((p) => p.id === id)?.name || HM.nameOf(id)));
  const act = (a) => HM.socket().emit('game:act', a);
  const isPlayer = () => !!G?.players.some((p) => p.id === me());

  /* ---------------------------------------------------------------- hub */
  function hub() {
    $('#gameTitle').textContent = 'Games';
    body.replaceChildren(
      h('p', { class: 'muted small' }, 'Pick a game – everyone in the room can join or watch.'),
      h('div', { class: 'ghub' }, ...CATALOG.map((c) =>
        h('button', { class: 'gcard', onclick: () => HM.socket().emit('game:new', { type: c.type }) },
          h('img', { 'data-art': c.art, alt: '' }),
          c.isNew ? h('i', { class: 'gnew' }, 'NEW') : null,
          h('b', {}, c.title), h('small', {}, c.sub)))),
      h('a', { class: 'extlink', href: 'https://www.chess.com/play/online', target: '_blank', rel: 'noopener' },
        h('span', { html: ic('link') }), h('span', {}, h('b', {}, 'Play on Chess.com'), h('small', {}, 'With your own chess.com account – opens in a new tab')), h('span', { html: ic('chevron-right') })),
    );
  }

  /* ---------------------------------------------------------------- lobby / result frame */
  function lobby() {
    const joined = isPlayer();
    const canStart = G.host === me() || HM.isHost();
    return h('div', { class: 'globby' },
      h('img', { class: 'lart', 'data-art': (CATALOG.find((c) => c.type === G.type) || {}).art, alt: '' }),
      h('h3', {}, G.title),
      h('p', { class: 'muted' }, G.min === G.max ? `${G.min} players needed` : `${G.min}–${G.max} players`),
      h('div', { class: 'gplayers' }, ...G.players.map((p) => h('span', { class: 'gp' }, h('i', { style: `background:${HM.avatarBg(p.name)}` }, p.name[0]?.toUpperCase()), p.id === me() ? 'You' : p.name))),
      G.players.length ? null : h('p', { class: 'muted small' }, 'No one yet'),
      h('div', { class: 'row2' },
        joined ? h('button', { class: 'ghost-btn big', onclick: () => HM.socket().emit('game:leave') }, 'Leave') : h('button', { class: 'ghost-btn big', disabled: G.players.length >= G.max, onclick: () => HM.socket().emit('game:join') }, 'Join'),
        canStart ? h('button', { class: 'primary big', disabled: G.players.length < G.min, onclick: () => HM.socket().emit('game:start') }, 'Start') : h('button', { class: 'primary big', disabled: true }, 'Host will start')),
      G.type === 'talk' ? modePicker() : null,
    );
  }
  function overBanner() {
    if (G.phase !== 'over') return null;
    const w = G.winner;
    const txt = w === 'draw' ? 'It’s a draw! 🤝' : w ? `${name(w)} ${name(w) === 'You' ? 'win' : 'wins'}! 🏆` : 'Game over';
    const canEnd = G.host === me() || HM.isHost();
    const canReplay = isPlayer() || canEnd;
    return h('div', { class: 'gover' }, h('b', {}, txt), G.msg ? h('small', {}, G.msg) : null,
      canReplay || canEnd ? h('div', { class: 'row2' },
        canReplay ? h('button', { class: 'primary', onclick: () => act({ type: 'rematch' }) }, 'Play again') : null,
        canEnd ? h('button', { class: 'ghost-btn', onclick: () => HM.socket().emit('game:close') }, 'New game') : null)
        : h('p', { class: 'muted small' }, 'Waiting for the players…'));
  }
  function turnLine(idx) {
    if (G.phase !== 'play') return null;
    const id = G.players[idx]?.id;
    return h('div', { class: 'gturn' + (id === me() ? ' mine' : '') }, id === me() ? 'Your turn!' : `${name(id)}’s turn`);
  }

  /* ---------------------------------------------------------------- tic-tac-toe */
  function tictactoe() {
    const mark = ['X', 'O'];
    const line = new Set(G.line || []);
    return h('div', { class: 'gwrap' },
      h('div', { class: 'vs' }, ...G.players.map((p, i) => h('span', { class: 'vsp' + (G.turn === i && G.phase === 'play' ? ' on' : '') }, h('b', { class: 'm' + i }, mark[i]), p.id === me() ? 'You' : p.name))),
      turnLine(G.turn),
      h('div', { class: 'ttt' }, ...G.board.map((v, i) => h('button', { class: 'cell' + (line.has(i) ? ' win' : ''), disabled: v != null || G.phase !== 'play', onclick: () => act({ cell: i }) }, v == null ? '' : h('b', { class: 'm' + v }, mark[v])))),
      overBanner());
  }

  /* ---------------------------------------------------------------- connect 4 */
  function connect4() {
    const win = new Set((G.line || []).map(([r, c]) => r + ',' + c));
    const grid = h('div', { class: 'c4' });
    for (let c = 0; c < 7; c++) {
      const col = h('button', { class: 'c4col', disabled: G.phase !== 'play', onclick: () => act({ col: c }) });
      for (let r = 0; r < 6; r++) {
        const v = G.board[r][c];
        col.append(h('i', { class: 'disc' + (v == null ? '' : ' p' + v) + (win.has(r + ',' + c) ? ' win' : '') }));
      }
      grid.append(col);
    }
    return h('div', { class: 'gwrap' },
      h('div', { class: 'vs' }, ...G.players.map((p, i) => h('span', { class: 'vsp' + (G.turn === i && G.phase === 'play' ? ' on' : '') }, h('i', { class: 'disc mini p' + i }), p.id === me() ? 'You' : p.name))),
      turnLine(G.turn), grid, overBanner());
  }

  /* ---------------------------------------------------------------- chess */
  const PIECES = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙', k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  let sel = null;
  function chess() {
    if (!G.fen) return h('div');
    const rows = G.fen.split(' ')[0].split('/');
    const board = [];
    for (const row of rows) { const r = []; for (const ch of row) { if (/\d/.test(ch)) for (let k = 0; k < +ch; k++) r.push(null); else r.push(ch); } board.push(r); }
    const myIdx = G.players.findIndex((p) => p.id === me());
    const flip = myIdx === 1;
    const sqName = (r, c) => 'abcdefgh'[c] + (8 - r);
    const targets = sel ? new Set(G.moves.filter((m) => m.startsWith(sel)).map((m) => m.slice(2, 4))) : new Set();
    const froms = new Set(G.moves.map((m) => m.slice(0, 2)));
    const el = h('div', { class: 'chess' + (flip ? ' flip' : '') });
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const r = flip ? 7 - i : i, c = flip ? 7 - j : j;
        const sq = sqName(r, c), p = board[r][c];
        const cls = ['sq', (r + c) % 2 ? 'dk' : 'lt'];
        if (G.last && (G.last.from === sq || G.last.to === sq)) cls.push('last');
        if (sel === sq) cls.push('sel');
        if (targets.has(sq)) cls.push(p ? 'cap' : 'dot');
        el.append(h('button', {
          class: cls.join(' '),
          onclick: () => {
            if (targets.has(sq)) { act({ from: sel, to: sq }); sel = null; return; }
            sel = froms.has(sq) ? sq : null; render();
          },
        }, p ? h('span', { class: 'pc ' + (p === p.toUpperCase() ? 'w' : 'b') }, PIECES[p]) : ''));
      }
    }
    const names = G.players.map((p) => (p.id === me() ? 'You' : p.name));
    return h('div', { class: 'gwrap' },
      h('div', { class: 'vs' }, h('span', { class: 'vsp' + (G.turn === 0 && G.phase === 'play' ? ' on' : '') }, '♔ ', names[0] || '—'), h('span', { class: 'vsp' + (G.turn === 1 && G.phase === 'play' ? ' on' : '') }, '♚ ', names[1] || '—')),
      turnLine(G.turn), G.check && G.phase === 'play' ? h('div', { class: 'gtag' }, 'Check!') : null,
      el,
      h('div', { class: 'ghist muted small' }, (G.history || []).join('  ')),
      G.phase === 'play' && myIdx >= 0 ? h('button', { class: 'ghost-btn small', onclick: async () => { if (await window.HMConfirm('Resign this game?', 'Resign', { danger: true })) act({ type: 'resign' }); } }, 'Resign') : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- ludo */
  const LCOL = { red: '#e53935', green: '#43a047', yellow: '#fbc02d', blue: '#1e88e5' };
  const TRACK = [];
  (() => {
    const add = (r, c) => TRACK.push([r, c]);
    for (let c = 1; c <= 5; c++) add(6, c);
    for (let r = 5; r >= 0; r--) add(r, 6);
    add(0, 7);
    for (let r = 0; r <= 5; r++) add(r, 8);
    for (let c = 9; c <= 14; c++) add(6, c);
    add(7, 14);
    for (let c = 14; c >= 9; c--) add(8, c);
    for (let r = 9; r <= 14; r++) add(r, 8);
    add(14, 7);
    for (let r = 14; r >= 9; r--) add(r, 6);
    for (let c = 5; c >= 0; c--) add(8, c);
    add(7, 0); add(6, 0);
  })();
  const START = { red: 0, green: 13, yellow: 26, blue: 39 };
  const HOME = {
    red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]], green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
    yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]], blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
  };
  const BASE = { red: [0, 0], green: [0, 9], yellow: [9, 9], blue: [9, 0] };
  const FIN = { red: [7.5, 6.6], green: [6.6, 7.5], yellow: [7.5, 8.4], blue: [8.4, 7.5] };
  function tokenXY(color, pos, i) {
    if (pos === -1) { const [r0, c0] = BASE[color]; const o = [[1.7, 1.7], [1.7, 4.3], [4.3, 1.7], [4.3, 4.3]][i]; return [r0 + o[0], c0 + o[1]]; }
    if (pos === 56) return FIN[color];
    if (pos >= 51) { const [r, c] = HOME[color][pos - 51]; return [r + 0.5, c + 0.5]; }
    const [r, c] = TRACK[(START[color] + pos) % 52];
    return [r + 0.5, c + 0.5];
  }
  let boardImg = null;
  function ludoBoardCanvas() {
    if (boardImg) return boardImg;
    const N = 15, S = 600, u = S / N;
    const cv = document.createElement('canvas'); cv.width = cv.height = S;
    const x = cv.getContext('2d');
    x.fillStyle = '#fbf7f0'; x.fillRect(0, 0, S, S);
    const cell = (r, c, fill) => { x.fillStyle = fill; x.fillRect(c * u, r * u, u, u); x.strokeStyle = '#00000030'; x.lineWidth = 1; x.strokeRect(c * u, r * u, u, u); };
    for (const [r, c] of TRACK) cell(r, c, '#fff');
    for (const [col, cells] of Object.entries(HOME)) for (const [r, c] of cells) cell(r, c, LCOL[col]);
    for (const [col, s] of Object.entries(START)) { const [r, c] = TRACK[s]; cell(r, c, LCOL[col]); }
    for (const s of [8, 21, 34, 47]) { const [r, c] = TRACK[s]; x.fillStyle = '#999'; x.font = `${u * 0.7}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('★', (c + 0.5) * u, (r + 0.55) * u); }
    for (const [col, [r0, c0]] of Object.entries(BASE)) {
      x.fillStyle = LCOL[col]; x.fillRect(c0 * u, r0 * u, 6 * u, 6 * u);
      x.fillStyle = '#fff'; x.beginPath(); x.roundRect((c0 + 0.8) * u, (r0 + 0.8) * u, 4.4 * u, 4.4 * u, u * 0.6); x.fill();
      for (const [a, b] of [[1.7, 1.7], [1.7, 4.3], [4.3, 1.7], [4.3, 4.3]]) { x.fillStyle = LCOL[col] + '55'; x.beginPath(); x.arc((c0 + b) * u, (r0 + a) * u, u * 0.55, 0, 7); x.fill(); }
    }
    const cx = 7.5 * u, cy = 7.5 * u;
    const tri = (col, pts) => { x.fillStyle = LCOL[col]; x.beginPath(); x.moveTo(cx, cy); pts.forEach(([a, b]) => x.lineTo(a * u, b * u)); x.closePath(); x.fill(); };
    tri('red', [[6, 6], [6, 9]]); tri('green', [[6, 6], [9, 6]]); tri('yellow', [[9, 6], [9, 9]]); tri('blue', [[6, 9], [9, 9]]);
    boardImg = cv.toDataURL();
    return boardImg;
  }
  const DICE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
  function ludo() {
    const myColor = G.colors?.[me()];
    const turnId = G.players[G.turn]?.id;
    const myTurn = turnId === me() && G.phase === 'play';
    const board = h('div', { class: 'ludo' }, h('img', { src: ludoBoardCanvas(), alt: '' }));
    const seen = {};
    for (const [color, toks] of Object.entries(G.tokens || {})) {
      toks.forEach((pos, i) => {
        let [r, c] = tokenXY(color, pos, i);
        const key = Math.round(r * 2) + ':' + Math.round(c * 2);
        const n = (seen[key] = (seen[key] || 0) + 1) - 1;
        const off = n ? (n % 2 ? 0.18 : -0.18) : 0;
        const can = myTurn && color === myColor && G.rolled && G.movable.includes(i);
        board.append(h('button', {
          class: 'tok' + (can ? ' can' : ''), style: `top:${((r + off) / 15) * 100}%;left:${((c + off) / 15) * 100}%;--tc:${LCOL[color]}`,
          disabled: !can, onclick: () => act({ type: 'move', token: i }),
        }));
      });
    }
    const turnColor = G.colors?.[turnId];
    return h('div', { class: 'gwrap' },
      h('div', { class: 'vs wrap' }, ...G.players.map((p, i) => h('span', { class: 'vsp' + (G.turn === i && G.phase === 'play' ? ' on' : '') }, h('i', { class: 'lchip', style: `background:${LCOL[G.colors[p.id]]}` }), p.id === me() ? 'You' : p.name, G.winners?.includes(p.id) ? ' 🏆' : ''))),
      board,
      h('div', { class: 'ludobar' },
        h('div', { class: 'dice' + (G.dice ? ' num' : ''), style: `--tc:${LCOL[turnColor] || '#fff'}`, title: G.dice ? 'Rolled ' + G.dice : 'Dice' }, G.dice ? String(G.dice) : '🎲'),
        h('div', { class: 'grow' }, h('b', {}, myTurn ? (G.rolled ? 'Pick a token' : 'Your turn – roll the dice') : `${name(turnId)}’s turn`), h('small', { class: 'muted' }, G.log || '')),
        myTurn && !G.rolled ? h('button', { class: 'primary', onclick: () => act({ type: 'roll' }) }, 'Roll') : null),
      overBanner());
  }

  /* ---------------------------------------------------------------- draw & guess */
  const COLORS = ['#111111', '#e50914', '#ff9800', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#ffffff'];
  let pen = { c: '#111111', w: 4 }, cv = null, cx = null, drawing = false, pts = [], flushT = null, lastStrokes = 0;
  function paintStroke(s) {
    if (!cx) return;
    const W = cv.width;
    cx.strokeStyle = s.c; cx.lineWidth = (s.w * W) / 500; cx.lineCap = 'round'; cx.lineJoin = 'round';
    cx.beginPath();
    s.p.forEach(([x, y], i) => (i ? cx.lineTo(x * W, y * W) : cx.moveTo(x * W, y * W)));
    if (s.p.length === 1) cx.lineTo(s.p[0][0] * W + 0.1, s.p[0][1] * W);
    cx.stroke();
  }
  function repaint() { if (!cx) return; cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.width); (G.strokes || []).forEach(paintStroke); lastStrokes = (G.strokes || []).length; }
  HM.onStroke = (s) => { if (G?.type === 'draw') { G.strokes.push(s); paintStroke(s); lastStrokes = G.strokes.length; } };
  function flush() {
    if (pts.length > 1 || (pts.length === 1 && !drawing)) {
      const s = { p: pts.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]), c: pen.c, w: pen.w };
      HM.socket().emit('game:stroke', s);
      G.strokes.push(s); lastStrokes++;
      pts = drawing ? [pts[pts.length - 1]] : [];
    }
  }
  function drawGame() {
    const amDrawer = G.drawer === me();
    const left = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000));
    cv = h('canvas', { class: 'dcanvas', width: 800, height: 800 });
    cx = cv.getContext('2d');
    if (amDrawer && G.phase === 'draw') {
      const pos = (e) => { const r = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
      cv.addEventListener('pointerdown', (e) => { drawing = true; cv.setPointerCapture(e.pointerId); pts = [pos(e)]; clearInterval(flushT); flushT = setInterval(flush, 60); });
      cv.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pos(e); const last = pts[pts.length - 1]; pts.push(p); paintStroke({ p: [last, p], c: pen.c, w: pen.w }); });
      const end = () => { if (!drawing) return; drawing = false; clearInterval(flushT); flush(); setTimeout(render, 0); };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
      cv.style.touchAction = 'none';
    }
    const word = G.word ? G.word.toUpperCase() : (G.mask || '').split('').join(' ');
    const head = h('div', { class: 'dhead' },
      h('span', { class: 'dtimer' }, h('span', { html: ic('timer') }), G.phase === 'draw' || G.phase === 'choose' ? left + 's' : '–'),
      h('b', { class: 'dword' }, G.phase === 'choose' ? (amDrawer ? 'Pick a word' : `${name(G.drawer)} is picking a word…`) : word),
      h('span', { class: 'muted small' }, `Round ${Math.min(G.round, G.totalRounds)}/${G.totalRounds}`));
    const tools = amDrawer && G.phase === 'draw' ? h('div', { class: 'dtools' },
      ...COLORS.map((c) => h('button', { class: 'swatch' + (pen.c === c ? ' on' : ''), style: `background:${c}`, onclick: () => { pen.c = c; render(); } })),
      ...[3, 8, 18].map((w) => h('button', { class: 'size' + (pen.w === w ? ' on' : ''), onclick: () => { pen.w = w; render(); } }, h('i', { style: `width:${w}px;height:${w}px` }))),
      h('button', { class: 'icon-btn sm', title: 'Clear', html: ic('trash-2'), onclick: () => act({ type: 'clear' }) })) : null;
    const choose = amDrawer && G.phase === 'choose' && G.choices ? h('div', { class: 'dchoose' }, ...G.choices.map((w) => h('button', { class: 'primary', onclick: () => act({ type: 'choose', word: w }) }, w))) : null;
    const feed = h('div', { class: 'dfeed' }, ...(G.feed || []).map((f) => h('div', { class: f.sys ? 'fsys' + (f.ok ? ' ok' : '') : 'fmsg' }, f.sys ? f.text : [h('b', {}, f.name + ': '), f.text, f.close ? h('em', {}, ' (close!)') : null])));
    const canGuess = G.phase === 'draw' && !amDrawer && isPlayer() && !G.guessed.includes(me());
    const form = h('form', { class: 'dguess', onsubmit: (e) => { e.preventDefault(); const i = e.target.querySelector('input'); if (i.value.trim()) act({ type: 'guess', text: i.value }); i.value = ''; } },
      h('input', { placeholder: canGuess ? 'Type your guess…' : amDrawer ? 'You are drawing' : 'Chat…', autocomplete: 'off', disabled: amDrawer && G.phase === 'draw' }),
      h('button', { class: 'send', html: ic('send') }));
    const scores = h('div', { class: 'dscores' }, ...G.players.slice().sort((a, b) => (G.scores[b.id] || 0) - (G.scores[a.id] || 0)).map((p) =>
      h('span', { class: 'gp' + (p.id === G.drawer ? ' drawer' : '') + (G.guessed.includes(p.id) ? ' ok' : '') }, p.id === G.drawer ? h('span', { html: ic('pencil') }) : null, (p.id === me() ? 'You' : p.name) + ' · ' + (G.scores[p.id] || 0))));
    setTimeout(() => { repaint(); requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; }); }, 0);
    return h('div', { class: 'gwrap draw' }, head, scores, h('div', { class: 'dstage' }, cv, choose), tools, feed, form, overBanner());
  }

  /* ---------------------------------------------------------------- couple corner */
  function modePicker() {
    return h('div', { class: 'modes' }, ...Object.entries(TALK_MODES).map(([k, v]) =>
      h('button', { class: 'chip' + (G.mode === k ? ' on' : ''), onclick: () => (G.phase === 'lobby' ? HM.socket().emit('game:new', { type: 'talk', mode: k }) : act({ type: 'mode', mode: k })) }, v)));
  }
  function talk() {
    const mine = G.answers?.[me()];
    const answeredN = G.answered.length;
    const subj = G.subject;
    const card = G.card;
    let inner;
    if (G.mode === 'truth') {
      const myTurn = subj === me();
      inner = card
        ? h('div', { class: 'tcard big td-' + card.td }, h('span', { class: 'tdtag' }, card.td === 'dare' ? '🔥 DARE' : '💬 TRUTH'), h('div', {}, card.q.replace(/^(Truth|Dare): /, '')), h('small', { class: 'muted' }, `For ${name(subj)}`))
        : h('div', { class: 'tcard big' }, h('b', {}, myTurn ? 'Your turn – pick one!' : `${name(subj)} is choosing…`),
            h('div', { class: 'tdpick' },
              h('button', { class: 'tdbtn truth', disabled: !myTurn, onclick: () => act({ type: 'pick', which: 'truth' }) }, '💬', h('b', {}, 'Truth')),
              h('button', { class: 'tdbtn dare', disabled: !myTurn, onclick: () => act({ type: 'pick', which: 'dare' }) }, '🔥', h('b', {}, 'Dare'))));
    } else if (card && (card.options || card.people)) {
      const opts = card.people ? G.players.map((p) => ({ v: p.id, label: p.id === me() ? 'Me 🙋' : p.name })) : card.options.map((o) => ({ v: o, label: o }));
      const q = G.mode === 'quiz' ? (subj === me() ? `About you: ${card.q}` : `Guess ${name(subj)}’s answer: ${card.q}`) : card.q;
      inner = h('div', { class: 'tcard' }, h('b', {}, q),
        h('div', { class: 'topts' + (card.people ? ' people' : '') }, ...opts.map((o) => {
          const who = G.revealed ? Object.entries(G.answers).filter(([, v]) => v === o.v).map(([k]) => name(k)) : [];
          return h('button', { class: 'topt' + (mine === o.v ? ' on' : '') + (G.revealed && who.length ? ' got' : ''), disabled: G.revealed || mine != null || !isPlayer(), onclick: () => act({ type: 'answer', value: o.v }) },
            o.label, who.length ? h('small', {}, (card.people ? `${who.length} vote${who.length > 1 ? 's' : ''} · ` : '') + who.join(', ')) : null);
        })));
    } else if (card) {
      inner = h('div', { class: 'tcard' }, h('b', {}, card.q),
        G.revealed
          ? h('div', { class: 'tans' }, ...Object.entries(G.answers).map(([k, v]) => h('div', {}, h('b', {}, name(k) + ': '), v)))
          : mine != null ? h('p', { class: 'muted' }, 'Your answer is saved ✓ – waiting for the others…')
          : h('form', { class: 'tform', onsubmit: (e) => { e.preventDefault(); const t = e.target.querySelector('textarea'); if (t.value.trim()) act({ type: 'answer', value: t.value.trim() }); } },
              h('textarea', { rows: 3, placeholder: 'Write from the heart… (answers show when everyone has replied)', maxlength: 300 }), h('button', { class: 'primary' }, 'Save')));
    }
    let match = null;
    if (G.revealed && (G.mode === 'wyr' || G.mode === 'likely')) {
      const vals = Object.values(G.answers);
      const same = vals.every((v) => v === vals[0]);
      match = h('div', { class: 'gtag' + (same ? ' ok' : '') }, same ? (G.mode === 'likely' ? 'You all agree! 😂' : 'Same choice! 💞') : (G.mode === 'likely' ? 'Votes are split 👀' : 'Different picks 😄'));
    }
    const m = G.meter || {};
    const meter = (G.mode === 'wyr' || G.mode === 'likely' || G.mode === 'quiz') && m.rounds
      ? h('div', { class: 'lovemeter' }, h('span', {}, G.mode === 'quiz' ? '🧠 Know-me score' : '💞 Match meter'), h('div', { class: 'lmbar' }, h('i', { style: `width:${m.pct}%` })), h('b', {}, `${m.pct}%`), h('small', { class: 'muted' }, `${m.same}/${m.rounds}`))
      : null;
    const nextLbl = G.mode === 'truth' ? (card ? 'Done – next player ➜' : null) : 'Next question';
    return h('div', { class: 'gwrap' }, modePicker(), meter,
      G.mode === 'quiz' && Object.keys(G.scores || {}).length ? h('div', { class: 'dscores' }, ...Object.entries(G.scores).map(([k, v]) => h('span', { class: 'gp' }, `${name(k)} · ${v}`))) : null,
      inner, match,
      G.mode !== 'truth' && !G.revealed ? h('p', { class: 'muted small' }, `${answeredN}/${G.players.length} answered`) : null,
      nextLbl ? h('button', { class: G.revealed || G.mode === 'truth' ? 'primary big block' : 'ghost-btn block', onclick: () => act({ type: 'next' }) }, nextLbl) : null);
  }

  /* ---------------------------------------------------------------- rock paper scissors */
  const RPS = { rock: '✊', paper: '✋', scissors: '✌️' };
  function rps() {
    const idx = G.players.findIndex((p) => p.id === me());
    const last = G.last;
    return h('div', { class: 'gwrap' },
      h('div', { class: 'vs' }, ...G.players.map((p, i) => h('span', { class: 'vsp' }, h('b', {}, String(G.score[i])), (p.id === me() ? 'You' : p.name) + (G.phase === 'play' && G.picked[i] ? ' ✓' : '')))),
      h('p', { class: 'muted small' }, `First to ${G.target} wins · Round ${G.round}`),
      last ? h('div', { class: 'rpslast' }, h('span', {}, RPS[last.picks[0]]), h('small', {}, last.w < 0 ? 'Draw!' : `${name(G.players[last.w].id)} won round ${last.round}`), h('span', {}, RPS[last.picks[1]])) : null,
      G.phase === 'play' ? (idx < 0 ? h('p', { class: 'muted' }, 'You are watching') :
        h('div', { class: 'rpsbtns' }, ...Object.entries(RPS).map(([k, e]) => h('button', { class: 'rpsbtn' + (G.myPick === k ? ' on' : ''), disabled: !!G.myPick, onclick: () => act({ pick: k }) }, h('span', {}, e), h('small', {}, k))))) : null,
      G.phase === 'play' && G.myPick ? h('p', { class: 'muted small' }, 'Picked! Waiting for the other player…') : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- memory match */
  function memory() {
    const cur = G.players[G.turn]?.id;
    return h('div', { class: 'gwrap' },
      h('div', { class: 'dscores' }, ...G.players.map((p, i) => h('span', { class: 'gp' + (i === G.turn && G.phase === 'play' ? ' drawer' : '') }, `${p.id === me() ? 'You' : p.name} · ${G.scores[p.id] || 0}`))),
      G.phase === 'play' ? h('div', { class: 'gturn' + (cur === me() ? ' mine' : '') }, cur === me() ? 'Your turn – flip two cards' : `${name(cur)}’s turn`) : null,
      h('div', { class: 'memgrid' }, ...G.cards.map((c, i) => h('button', { class: 'memcard' + (c ? ' up' : '') + (G.matched[i] != null ? ' done p' + G.matched[i] : ''), disabled: !!c || cur !== me() || G.phase !== 'play', onclick: () => act({ card: i }) }, c || '❔'))),
      overBanner());
  }

  /* ---------------------------------------------------------------- snakes & ladders */
  const SNL_COL = ['#e53935', '#43a047', '#fbc02d', '#1e88e5'];
  function snakes() {
    const cur = G.players[G.turn]?.id;
    const at = {};
    G.players.forEach((p, i) => { const v = G.pos[p.id] || 0; (at[v] ||= []).push(i); });
    const board = h('div', { class: 'snlboard' });
    for (let row = 9; row >= 0; row--) {
      for (let col = 0; col < 10; col++) {
        const n = row % 2 === 0 ? row * 10 + col + 1 : row * 10 + (10 - col);
        const j = G.jumps[n];
        board.append(h('div', { class: 'snlcell' + (j ? (j > n ? ' lad' : ' snk') : '') + ((row + col) % 2 ? ' alt' : '') },
          h('small', {}, String(n)), j ? h('em', {}, (j > n ? '🪜' : '🐍') + j) : null,
          ...(at[n] || []).map((i) => h('i', { class: 'snltok', style: `background:${SNL_COL[i]}` }))));
      }
    }
    const start = (at[0] || []);
    return h('div', { class: 'gwrap' },
      h('div', { class: 'dscores' }, ...G.players.map((p, i) => h('span', { class: 'gp' + (i === G.turn && G.phase === 'play' ? ' drawer' : '') }, h('i', { class: 'snltok', style: `background:${SNL_COL[i]}` }), ` ${p.id === me() ? 'You' : p.name} · ${G.pos[p.id] || 0}`))),
      board,
      start.length ? h('p', { class: 'muted small' }, 'Not on the board yet: ' + start.map((i) => name(G.players[i].id)).join(', ')) : null,
      G.phase === 'play' ? h('div', { class: 'ludobar' },
        h('div', { class: 'dice' + (G.dice ? ' num' : ''), style: `--tc:${SNL_COL[G.turn]}` }, G.dice ? String(G.dice) : '🎲'),
        h('div', { class: 'grow' }, h('b', {}, cur === me() ? 'Your turn – roll!' : `${name(cur)}’s turn`), h('small', { class: 'muted' }, G.log[0] || 'Roll a 6 to roll again')),
        cur === me() ? h('button', { class: 'primary', onclick: () => act({ type: 'roll' }) }, 'Roll') : null) : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- word chain */
  function wordchain() {
    const cur = G.players[G.turn]?.id;
    const mine = cur === me();
    const form = h('form', { class: 'dform', onsubmit: (e) => { e.preventDefault(); const i = e.target.querySelector('input'); const v = i.value.trim(); if (v) { act({ word: v }); i.value = ''; } } },
      h('input', { placeholder: mine ? `A word starting with “${(G.need || '').toUpperCase()}”…` : `${name(cur)} is thinking…`, autocomplete: 'off', disabled: !mine || G.phase !== 'play', maxlength: 30 }),
      h('button', { class: 'send', html: ic('send'), disabled: !mine }));
    if (mine) setTimeout(() => form.querySelector('input')?.focus(), 50);
    return h('div', { class: 'gwrap' },
      h('div', { class: 'dscores' }, ...G.players.map((p, i) => h('span', { class: 'gp' + (i === G.turn && G.phase === 'play' ? ' drawer' : '') + (G.lives[p.id] > 0 ? '' : ' out') }, `${p.id === me() ? 'You' : p.name} ${'❤️'.repeat(Math.max(0, G.lives[p.id] || 0)) || '💀'}`))),
      G.phase === 'play' ? h('div', { class: 'wcneed' }, h('small', {}, 'Next word starts with'), h('b', {}, (G.need || '?').toUpperCase()), h('span', { class: 'dtimer' }, h('span', { html: ic('timer') }), Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000)) + 's')) : null,
      h('div', { class: 'wcwords' }, ...(G.words.length ? G.words.map((w) => h('span', { class: 'wcw' }, w.w, h('small', {}, name(w.by)))) : [h('p', { class: 'muted small' }, 'No words yet – 20 seconds per turn, 3 lives each.')])),
      G.phase === 'play' ? form : null,
      overBanner());
  }


  /* ---------------------------------------------------------------- Antakshari */
  const secsLeft = () => Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000));
  function antakshari() {
    const singer = G.players[G.turn]?.id;
    const mine = singer === me();
    let stage;
    if (G.phase !== 'play') stage = null;
    else if (G.stage === 'sing') {
      stage = mine
        ? h('form', { class: 'dform', onsubmit: (e) => { e.preventDefault(); const i = e.target.querySelector('input'); if (i.value.trim()) act({ type: 'sing', song: i.value.trim() }); } },
            h('input', { placeholder: `Song you sang, starting with “${G.letter.toUpperCase()}”`, maxlength: 60, autocomplete: 'off' }), h('button', { class: 'send', html: ic('send') }))
        : h('p', { class: 'muted' }, `🎤 ${name(singer)} is singing a song starting with “${G.letter.toUpperCase()}”… listen on the call!`);
    } else {
      const canVote = isPlayer() && !mine;
      stage = h('div', { class: 'akvote' }, h('p', {}, h('b', {}, name(singer)), ' sang ', h('b', {}, `“${G.song}”`)),
        canVote ? h('div', { class: 'row2' },
          h('button', { class: 'ghost-btn big' + (G.myVote === false ? ' on' : ''), onclick: () => act({ type: 'vote', ok: false }) }, '👎 Wrong'),
          h('button', { class: 'primary big' + (G.myVote === true ? ' on' : ''), onclick: () => act({ type: 'vote', ok: true }) }, '👍 Correct!'))
          : h('p', { class: 'muted small' }, `Waiting for votes · ${G.voted}/${G.players.length - 1}`));
    }
    return h('div', { class: 'gwrap' },
      h('div', { class: 'dscores' }, ...G.players.map((p, i) => h('span', { class: 'gp' + (i === G.turn && G.phase === 'play' ? ' drawer' : '') }, `${p.id === me() ? 'You' : p.name} · ${G.scores[p.id] || 0}`))),
      G.phase === 'play' ? h('div', { class: 'akletter' }, h('small', {}, `Round ${G.round}/${G.rounds} · ${G.stage === 'sing' ? 'Sing a song starting with' : 'Vote now'}`), h('b', {}, G.letter.toUpperCase()), h('span', { class: 'dtimer' }, h('span', { html: ic('timer') }), secsLeft() + 's')) : null,
      stage,
      mine && G.phase === 'play' && G.stage === 'sing' ? h('button', { class: 'linkbtn', onclick: () => act({ type: 'pass' }) }, 'Pass this turn') : null,
      G.log?.length ? h('div', { class: 'aklog' }, ...G.log.slice(0, 4).map((l) => h('div', {}, l.pass ? `⏭ ${name(l.by)} passed` : `${l.ok ? '✅' : '❌'} ${name(l.by)} – “${l.song}”`))) : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- Tambola */
  const tbMarks = new Set();
  function tambola() {
    if (!(G.called || []).length) tbMarks.clear();
    const called = new Set(G.called || []);
    const t = G.ticket;
    const ticket = t ? h('div', { class: 'tbticket' }, ...t.flat().map((n) => n
      ? h('button', { class: 'tbcell' + (tbMarks.has(n) ? ' mark' : '') + (called.has(n) ? ' called' : ''), onclick: (e) => { if (tbMarks.has(n)) tbMarks.delete(n); else tbMarks.add(n); e.currentTarget.classList.toggle('mark'); } }, String(n))
      : h('span', { class: 'tbcell empty' }))) : h('p', { class: 'muted' }, 'You are watching this game');
    const prizes = Object.entries(G.prizeInfo || {}).map(([k, v]) => {
      const by = G.prizes[k];
      return h('button', { class: 'tbprize' + (by ? ' won' : ''), disabled: !!by || !t || G.phase !== 'play', onclick: () => act({ type: 'claim', prize: k }) },
        h('b', {}, v.label), h('small', {}, by ? '🏆 ' + name(by) : `${v.pts} pts`));
    });
    return h('div', { class: 'gwrap' },
      h('div', { class: 'tbnow' },
        h('div', { class: 'tbball' }, G.now ? String(G.now) : '–'),
        h('div', {}, h('b', {}, G.paused ? 'Paused' : G.now ? 'Number called' : 'Starting…'), h('small', { class: 'muted' }, `${G.called.length}/90 called · next in `, h('span', { class: 'dtimer' }, secsLeft() + 's'))),
        G.host === me() && G.phase === 'play' ? h('button', { class: 'ghost-btn small', onclick: () => act({ type: 'pause' }) }, G.paused ? '▶ Resume' : '⏸ Pause') : null),
      h('div', { class: 'tbrecent' }, ...(G.called || []).slice(-8).reverse().map((n, i) => h('span', { class: i === 0 ? 'on' : '' }, String(n)))),
      ticket,
      h('p', { class: 'muted small' }, 'Tap numbers to mark them. Claim a prize when it is complete – the game checks it.'),
      h('div', { class: 'tbprizes' }, ...prizes),
      G.last ? h('div', { class: 'gtag ok' }, `🎉 ${name(G.last.by)} won ${G.prizeInfo[G.last.prize]?.label}!`) : null,
      h('div', { class: 'dscores' }, ...G.players.map((p) => h('span', { class: 'gp' }, `${p.id === me() ? 'You' : p.name} · ${G.scores[p.id] || 0}`))),
      overBanner());
  }

  /* ---------------------------------------------------------------- Match Predictor */
  let predTeams = ['Team A', 'Team B'];
  function predict() {
    const host = G.host === me();
    let main;
    if (G.state === 'idle') {
      main = host
        ? h('div', { class: 'predask' },
            h('b', {}, 'Ask the room a question'),
            h('div', { class: 'row2' },
              h('input', { value: predTeams[0], maxlength: 30, placeholder: 'Team A', oninput: (e) => (predTeams[0] = e.target.value) }),
              h('input', { value: predTeams[1], maxlength: 30, placeholder: 'Team B', oninput: (e) => (predTeams[1] = e.target.value) })),
            h('div', { class: 'predpresets' }, ...G.presets.map((q, i) => h('button', { class: 'chip', onclick: () => act({ type: 'ask', preset: i, teams: predTeams }) }, q))),
            h('form', { class: 'dform', onsubmit: (e) => { e.preventDefault(); const [qi, oi] = e.target.querySelectorAll('input'); act({ type: 'ask', q: qi.value, opts: oi.value.split(',') }); } },
              h('input', { placeholder: 'Your own question', maxlength: 80 }), h('input', { placeholder: 'Options, comma separated', maxlength: 120 }), h('button', { class: 'send', html: ic('send') })))
        : h('p', { class: 'muted' }, `🏏 Waiting for ${name(G.host)} to ask the next question…`);
    } else {
      main = h('div', { class: 'tcard' }, h('b', {}, G.q),
        h('div', { class: 'topts' }, ...G.opts.map((o, i) => h('button', { class: 'topt' + (G.myPick === i ? ' on' : ''), disabled: G.state !== 'open' || !isPlayer(), onclick: () => act({ type: 'pick', i }) },
          o, G.counts ? h('small', {}, `${G.counts[i]} vote${G.counts[i] === 1 ? '' : 's'}`) : null))),
        h('p', { class: 'muted small' }, G.state === 'open' ? `${G.picked} picked · ${host ? 'lock when the over starts' : 'pick before the host locks'}` : host ? 'Tap the right answer when it happens' : 'Locked – waiting for the result'),
        host ? (G.state === 'open'
          ? h('button', { class: 'primary block', onclick: () => act({ type: 'lock' }) }, '🔒 Lock picks')
          : h('div', { class: 'predres' }, ...G.opts.map((o, i) => h('button', { class: 'ghost-btn', onclick: () => act({ type: 'resolve', i }) }, '✓ ' + o)))) : null);
    }
    return h('div', { class: 'gwrap' },
      h('div', { class: 'dscores' }, ...G.players.map((p) => h('span', { class: 'gp' }, `${p.id === me() ? 'You' : p.name} · ${G.scores[p.id] || 0}`))),
      main,
      G.history?.length ? h('div', { class: 'aklog' }, ...G.history.map((x) => h('div', {}, `${x.q} → ${x.a} · ${x.right}/${x.total} right`))) : null,
      host && G.phase === 'play' ? h('button', { class: 'linkbtn', onclick: () => act({ type: 'finish' }) }, 'Finish & show winner') : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- render */

  /* ---------------------------------------------------------------- shared bits for the new games */
  const scoreRow = (cur) => h('div', { class: 'dscores' }, ...G.players.slice().sort((a, b) => (G.scores[b.id] || 0) - (G.scores[a.id] || 0)).map((p) => h('span', { class: 'gp' + (p.id === cur ? ' drawer' : '') }, `${p.id === me() ? 'You' : p.name} · ${G.scores[p.id] || 0}`)));
  const timerEl = () => h('span', { class: 'dtimer' }, h('span', { html: ic('timer') }), Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000)) + 's');

  /* ---------------------------------------------------------------- Emoji Movie Quiz */
  function emojiquiz() {
    const watching = !isPlayer();
    return h('div', { class: 'gwrap' },
      scoreRow(),
      G.phase === 'play' ? h('div', { class: 'eqhead' }, h('small', {}, `Round ${G.round} of ${G.total}`), G.reveal ? h('small', {}, 'Answer') : timerEl()) : null,
      G.phase === 'play' ? h('div', { class: 'eqclue' }, G.clue) : null,
      G.phase === 'play' ? h('div', { class: 'eqopts' }, ...G.opts.map((o, i) => {
        let cls = 'eqopt';
        if (G.mine?.pick === i) cls += ' picked';
        if (G.reveal && i === G.answer) cls += ' right';
        else if (G.reveal && G.mine?.pick === i) cls += ' wrong';
        return h('button', { class: cls, disabled: watching || G.reveal || G.mine != null, onclick: () => act({ pick: i }) }, o);
      })) : null,
      G.phase === 'play' ? h('p', { class: 'muted small center' },
        G.reveal ? (G.mine?.ok ? `Correct! +${G.mine.pts} points 🎉` : G.mine ? 'Not this time 😅' : 'Time up!')
          : watching ? 'You are watching' : G.mine ? `Locked in! ${G.answered}/${G.players.length} answered` : 'Faster answers get more points') : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- Word Scramble */
  function scramble() {
    const watching = !isPlayer();
    const form = h('form', { class: 'dform', onsubmit: (e) => { e.preventDefault(); const i = e.target.querySelector('input'); const v = i.value.trim(); if (v) { act({ word: v }); i.value = ''; } } },
      h('input', { placeholder: watching ? 'You are watching' : 'Type the word…', autocomplete: 'off', autocapitalize: 'characters', disabled: watching || G.reveal, maxlength: 20 }),
      h('button', { class: 'send', html: ic('send'), disabled: watching || G.reveal }));
    if (!watching && !G.reveal && G.phase === 'play') setTimeout(() => form.querySelector('input')?.focus({ preventScroll: true }), 50);
    return h('div', { class: 'gwrap' },
      scoreRow(),
      G.phase === 'play' ? h('div', { class: 'eqhead' }, h('small', {}, `Round ${G.round} of ${G.total} · ${G.len} letters`), G.reveal ? h('small', {}, '') : timerEl()) : null,
      G.phase === 'play' ? h('div', { class: 'scrtiles' + (G.reveal ? ' done' : '') }, ...(G.reveal ? G.word : G.mixed).split('').map((ch, i) => h('span', { style: `--d:${i * 40}ms` }, ch))) : null,
      G.phase === 'play' && G.hint ? h('p', { class: 'muted small center' }, `Hint: starts with “${G.hint}”`) : null,
      G.phase === 'play' && G.reveal ? h('p', { class: 'center eqres' }, G.solved ? `${name(G.solved.by)} got it! +${G.solved.pts}` : 'Nobody got it 😅') : null,
      G.phase === 'play' ? form : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- Reaction Duel */
  let rxT0 = 0, rxKey = '';
  function reaction() {
    const watching = !isPlayer();
    const key = G.round + ':' + G.stage;
    if (G.stage === 'green' && rxKey !== key) { rxKey = key; rxT0 = performance.now(); }
    let pad;
    if (G.phase !== 'play') pad = null;
    else if (G.stage === 'reveal') {
      const L = G.last || { taps: {} };
      pad = h('div', { class: 'rxpad reveal' },
        h('b', {}, L.win ? `${name(L.win)} ${name(L.win) === 'You' ? 'were' : 'was'} fastest! ⚡` : 'Nobody made it'),
        h('div', { class: 'rxlist' }, ...G.players.map((p) => { const t = L.taps[p.id]; return h('span', {}, `${p.id === me() ? 'You' : p.name}: `, h('b', {}, !t ? '—' : t.foul ? `❌ ${t.why}` : t.ms + ' ms')); })));
    } else {
      const green = G.stage === 'green';
      const done = !!G.mine;
      pad = h('button', {
        class: 'rxpad ' + (done ? (G.mine.foul ? 'foul' : 'done') : green ? 'go' : 'wait'), disabled: watching,
        onpointerdown: (e) => { e.preventDefault(); if (watching || done) return; if (green) act({ type: 'tap', ms: Math.round(performance.now() - rxT0) }); else act({ type: 'tap', early: true }); },
      }, done ? (G.mine.foul ? `❌ ${G.mine.why === 'too early' ? 'Too early!' : 'Foul'}` : `✅ ${G.mine.ms} ms`) : green ? 'TAP!' : 'Wait for green…');
    }
    return h('div', { class: 'gwrap' },
      scoreRow(),
      G.phase === 'play' ? h('p', { class: 'muted small center' }, `Round ${G.round} of ${G.total} · tap the moment it turns green – tapping early is a foul`) : null,
      pad, overBanner());
  }

  /* ---------------------------------------------------------------- Dots & Boxes */
  const DB_COL = ['#ff5466', '#4f8cff', '#2fd39a', '#ffd166'];
  function dots() {
    const n = G.n, cur = G.players[G.turn]?.id, mine = cur === me() && G.phase === 'play';
    const grid = h('div', { class: 'dbgrid', style: `--n:${n}` });
    for (let r = 0; r <= n * 2; r++) for (let c = 0; c <= n * 2; c++) {
      const dot = r % 2 === 0 && c % 2 === 0, hor = r % 2 === 0 && c % 2 === 1, ver = r % 2 === 1 && c % 2 === 0;
      if (dot) { grid.append(h('i', { class: 'dbdot' })); continue; }
      if (hor || ver) {
        const kind = hor ? 'h' : 'v', i = hor ? (r / 2) * n + (c - 1) / 2 : ((r - 1) / 2) * (n + 1) + c / 2;
        const owner = (hor ? G.hl : G.vl)[i];
        const last = G.lastLine && G.lastLine.kind === kind + 'l' && G.lastLine.i === i;
        grid.append(h('button', { class: 'dbline ' + kind + (owner != null ? ' set' : '') + (last ? ' last' : ''), style: owner != null ? `--c:${DB_COL[owner]}` : '', disabled: !mine || owner != null, onclick: () => act({ kind, i }) }));
        continue;
      }
      const b = ((r - 1) / 2) * n + (c - 1) / 2, o = G.boxes[b];
      grid.append(h('span', { class: 'dbbox' + (o != null ? ' won' : ''), style: o != null ? `--c:${DB_COL[o]}` : '' }, o != null ? ((G.players[o]?.name || '?')[0] || '').toUpperCase() : ''));
    }
    return h('div', { class: 'gwrap' },
      h('div', { class: 'dscores' }, ...G.players.map((p, i) => h('span', { class: 'gp' + (i === G.turn && G.phase === 'play' ? ' drawer' : ''), style: `box-shadow: inset 3px 0 0 ${DB_COL[i]}` }, `${p.id === me() ? 'You' : p.name} · ${G.scores[p.id] || 0}`))),
      G.phase === 'play' ? h('div', { class: 'gturn' + (mine ? ' mine' : '') }, mine ? 'Your turn – draw a line. Close a box to go again!' : `${name(cur)}’s turn`) : null,
      grid, overBanner());
  }


  /* ---------------------------------------------------------------- Jigsaw Puzzle (co-op) */
  const JIG_COL = ['#ff5466', '#4f8cff', '#2fd39a', '#ffd166', '#a07bff', '#ff9f43', '#22d3ee', '#f472b6'];
  let jigPeek = false;
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  function jigUpload(file) {
    if (!file || !/^image\//.test(file.type)) return HM.toast?.('Pick a photo');
    const url = URL.createObjectURL(file); const im = new Image();
    im.onload = () => {
      const S = 900, c = document.createElement('canvas'); c.width = c.height = S;
      const k = Math.min(im.width, im.height), sx = (im.width - k) / 2, sy = (im.height - k) / 2; // centre square crop
      c.getContext('2d').drawImage(im, sx, sy, k, k, 0, 0, S, S);
      let q = 0.82, d = c.toDataURL('image/jpeg', q);
      while (d.length > 560000 && q > 0.4) { q -= 0.12; d = c.toDataURL('image/jpeg', q); }
      URL.revokeObjectURL(url);
      act({ type: 'image', data: d });
    };
    im.onerror = () => HM.toast?.('Could not read that photo');
    im.src = url;
  }
  function jigsaw() {
    const n = G.n, N = n * n, order = G.order || [];
    const solved = G.phase === 'over';
    const colOf = (id) => JIG_COL[Math.max(0, G.players.findIndex((p) => p.id === id)) % JIG_COL.length];
    const right = order.filter((p, i) => p === i).length;
    const pos = (p) => { const c = p % n, r = Math.floor(p / n); return `${n > 1 ? (c * 100) / (n - 1) : 0}% ${n > 1 ? (r * 100) / (n - 1) : 0}%`; };
    const selBy = {}; for (const [uid, i] of Object.entries(G.sel || {})) selBy[i] = uid;
    const fresh = G.last && Date.now() - G.last.at < 900 ? [G.last.a, G.last.b] : [];
    let img = G.img;
    if (jigBad.has(G.img)) img = jigLocal(G.img);
    else if (/^https:/.test(G.img) && !jigOk.has(G.img)) { const t = new Image(); t.onload = () => jigOk.add(G.img); t.onerror = () => { jigBad.add(G.img); render(); }; t.src = G.img; }
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: (e) => { jigUpload(e.target.files[0]); e.target.value = ''; } });
    const board = h('div', { class: 'jgboard' + (solved ? ' solved' : '') + (jigPeek ? ' peek' : ''), style: `--n:${n};--img:url("${img}")` },
      ...order.map((p, i) => {
        const who = selBy[i];
        return h('button', {
          class: 'jgp' + (p === i ? ' ok' : '') + (who ? ' sel' : '') + (who === me() ? ' mine' : '') + (fresh.includes(i) ? ' swap' : ''),
          style: `background-position:${pos(p)};${who ? `--sc:${colOf(who)}` : ''}`,
          disabled: solved || p === i,
          onclick: () => act({ type: 'pick', i }),
        }, who && who !== me() ? h('i', { class: 'jgwho' }, (name(who) || '?')[0].toUpperCase()) : null);
      }));
    const secs = Math.max(0, Math.round(((G.solvedAt || Date.now()) - G.startedAt) / 1000));
    return h('div', { class: 'gwrap jgwrap' },
      h('div', { class: 'jglevels' }, ...G.levels.map((l, i) => h('button', { class: 'chip' + (i === G.level ? ' on' : ''), onclick: () => i !== G.level && act({ type: 'level', level: i }) }, `${l} ${PUZ_SIDES[i]}×${PUZ_SIDES[i]}`))),
      h('div', { class: 'jgstats' },
        h('span', {}, h('span', { html: ic('timer') }), h('b', { class: 'jgtime' }, mmss(secs))),
        h('span', {}, '🔀 ', h('b', {}, G.moves), ' moves'),
        h('span', {}, '✅ ', h('b', {}, `${right}/${N}`)),
        G.best?.[G.level] ? h('span', { class: 'muted' }, `Best ${mmss(G.best[G.level])}`) : null),
      h('div', { class: 'jgprog' }, h('i', { style: `width:${(right / N) * 100}%` })),
      board,
      solved ? h('div', { class: 'gover jgdone' },
        h('b', {}, `Solved together! 🧩 ${mmss(secs)} · ${G.moves} moves`),
        h('small', {}, G.players.filter((p) => G.helpers?.[p.id]).map((p) => `${p.id === me() ? 'You' : p.name}: ${G.helpers[p.id]}`).join(' · ')),
        h('div', { class: 'row2' },
          G.level < G.levels.length - 1 ? h('button', { class: 'primary', onclick: () => act({ type: 'next' }) }, `Next level → ${G.levels[G.level + 1]}`) : null,
          h('button', { class: 'ghost-btn', onclick: () => act({ type: 'rematch' }) }, G.custom ? 'Same photo again' : 'New photo'),
          h('button', { class: 'ghost-btn', onclick: () => HM.socket().emit('game:close') }, 'Other games')))
        : h('p', { class: 'muted small center' }, 'Tap a piece, then tap where it should go – they swap. Right pieces lock in place. Everyone can help!'),
      h('div', { class: 'jgtools' },
        h('button', { class: 'ghost-btn', onpointerdown: () => { jigPeek = true; board.classList.add('peek'); }, onpointerup: () => { jigPeek = false; board.classList.remove('peek'); }, onpointerleave: () => { jigPeek = false; board.classList.remove('peek'); } }, '👁 Hold to peek'),
        h('button', { class: 'ghost-btn', onclick: () => act({ type: 'random' }) }, '🎲 Random photo'),
        h('button', { class: 'ghost-btn', onclick: () => file.click() }, '📷 My photo'), file));
  }
  const PUZ_SIDES = [3, 4, 5, 6];
  const jigOk = new Set(), jigBad = new Set();
  // same fallback picture for everyone: picked from the photo link
  const jigLocal = (u) => { let x = 0; for (const c of String(u)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return `/art/hero3-${(x % 4) + 1}.webp`; };

  const VIEWS = { tictactoe, connect4, chess, ludo, draw: drawGame, talk, rps, memory, snakes, wordchain, antakshari, tambola, predict, emojiquiz, scramble, reaction, dots, jigsaw };
  let timerT = null;
  // celebrate when a game ends: confetti for everyone, a buzz for the winner
  let lastPhaseKey = '';
  function celebrate() {
    const key = G ? G.type + ':' + G.phase + ':' + (G.solvedAt || G.winner || '') : '';
    const ended = G && G.phase === 'over' && lastPhaseKey && lastPhaseKey !== key && !lastPhaseKey.endsWith(':over:' + (G.solvedAt || G.winner || ''));
    lastPhaseKey = key;
    if (!ended || !open) return;
    const won = G.winner === me() || G.type === 'jigsaw' || (G.winner === 'draw');
    if (G.winner === me() || G.type === 'jigsaw') navigator.vibrate?.([40, 60, 40]);
    const layer = document.createElement('div'); layer.className = 'gconfetti';
    const cols = ['#ff5466', '#ffd166', '#4f8cff', '#2fd39a', '#a07bff', '#fff'];
    for (let i = 0; i < (won ? 70 : 30); i++) {
      const p = document.createElement('i');
      p.style.cssText = `left:${Math.random() * 100}%;background:${cols[i % cols.length]};--x:${(Math.random() - 0.5) * 160}px;--r:${Math.random() * 900}deg;animation-delay:${Math.random() * 0.4}s;animation-duration:${1.6 + Math.random() * 1.2}s`;
      layer.append(p);
    }
    (document.getElementById('gamePanel') || document.body).append(layer);
    setTimeout(() => layer.remove(), 3400);
  }
  function render() {
    renderPill();
    clearInterval(timerT);
    try { celebrate(); } catch {}
    if (!open) return;
    if (!G) return hub();
    $('#gameTitle').textContent = G.title;
    const top = G.host === me() || HM.isHost() ? h('div', { class: 'gtop' },
      h('button', { class: 'ghost-btn small', onclick: () => HM.socket().emit('game:close') }, 'End game')) : '';
    if (G.phase === 'lobby') { body.replaceChildren(lobby(), top); return; }
    if (G.type === 'draw' && drawing) return; // don't interrupt a stroke
    body.replaceChildren(VIEWS[G.type](), top);
    if ((G.type === 'antakshari' || G.type === 'tambola') && G.phase === 'play') timerT = setInterval(() => {
      const el = $('.dtimer', body); if (el && G) el.lastChild.textContent = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000)) + 's';
    }, 500);
    if (G.type === 'jigsaw' && G.phase === 'play') timerT = setInterval(() => { const el = $('.jgtime', body); if (el && G) { const t = Math.max(0, Math.round((Date.now() - G.startedAt) / 1000)); el.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; } }, 1000);
    else if ((G.type === 'emojiquiz' || G.type === 'scramble') && G.phase === 'play' && !G.reveal) timerT = setInterval(() => {
      const el = $('.dtimer', body); if (el && G) el.lastChild.textContent = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000)) + 's';
    }, 500);
    if (G.type === 'wordchain' && G.phase === 'play') timerT = setInterval(() => {
      const el = $('.dtimer', body); if (el && G) el.lastChild.textContent = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000)) + 's';
    }, 500);
    if (G.type === 'draw' && (G.phase === 'draw' || G.phase === 'choose')) timerT = setInterval(() => {
      const el = $('.dtimer', body); if (el && G) el.lastChild.textContent = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000)) + 's';
    }, 500);
  }

  HM.onGame = (g) => {
    const wasNone = !G;
    if (g && G && g.type === 'draw' && G.type === 'draw' && drawing) { G = { ...g, strokes: G.strokes }; return; }
    G = g;
    if (g && wasNone && g.players.some((p) => p.id === me())) show(true);
    // game ended: close the panel instead of throwing the game list onto everyone's screen
    if (!g && !wasNone && open) { show(false); HM.toast('Game ended'); }
    sel = null;
    render();
  };
})();
