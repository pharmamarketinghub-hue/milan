/* Hoomie games – client UI (boards, dice, canvas, cards). Server is authoritative. */
(() => {
  'use strict';
  const HM = window.HM;
  const $ = (s, r = document) => r.querySelector(s);
  const h = HM.h;
  const ic = HM.ic;

  const CATALOG = [
    { type: 'ludo', title: 'Ludo', sub: '2–4 players', art: 'dice' },
    { type: 'chess', title: 'Chess', sub: '2 players', art: 'chess' },
    { type: 'draw', title: 'Draw & Guess', sub: 'Draw and guess', art: 'palette' },
    { type: 'tictactoe', title: 'Tic-Tac-Toe', sub: 'Quick classic', art: 'cross' },
    { type: 'connect4', title: 'Connect 4', sub: 'Get four in a row', art: 'circle' },
    { type: 'talk', title: 'Party Questions', sub: 'Would You Rather · Truth/Dare · Quiz', art: 'party' },
  ];
  const TALK_MODES = { wyr: 'Would You Rather', daily: 'Daily Question', quiz: 'How well do you know me?', truth: 'Truth or Dare' };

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
          h('img', { src: '/art3d/' + c.art + '.webp', alt: '', class: 'g3d' }),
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
      h('img', { class: 'lart g3d', src: '/art3d/' + ((CATALOG.find((c) => c.type === G.type) || {}).art || 'gamepad') + '.webp', alt: '' }),
      h('h3', {}, G.title),
      h('p', { class: 'muted' }, G.min === G.max ? `${G.min} players needed` : `${G.min}–${G.max} players`),
      h('div', { class: 'gplayers' }, ...G.players.map((p) => h('span', { class: 'gp' }, h('i', { style: `background:${p.bot ? '#6b6f80' : HM.avatarBg(p.name)}` }, p.bot ? '🤖' : p.name[0]?.toUpperCase()), p.id === me() ? 'You' : p.name))),
      G.players.length ? null : h('p', { class: 'muted small' }, 'No one yet'),
      h('div', { class: 'row2' },
        joined ? h('button', { class: 'ghost-btn big', onclick: () => HM.socket().emit('game:leave') }, 'Leave') : h('button', { class: 'ghost-btn big', disabled: G.players.length >= G.max, onclick: () => HM.socket().emit('game:join') }, 'Join'),
        canStart ? h('button', { class: 'primary big', disabled: G.players.length < G.min, onclick: () => HM.socket().emit('game:start') }, 'Start') : h('button', { class: 'primary big', disabled: true }, 'Host will start')),
      G.type === 'talk' ? modePicker() : null,
      G.type === 'ludo' && canStart ? h('div', { class: 'row2' },
        h('button', { class: 'ghost-btn', disabled: G.players.length >= G.max, onclick: () => HM.socket().emit('game:bot', { add: true }) }, '+ Add bot'),
        G.players.some((p) => p.bot) ? h('button', { class: 'ghost-btn', onclick: () => HM.socket().emit('game:bot', { add: false }) }, 'Remove bot') : null) : null,
      G.type === 'ludo' ? h('p', { class: 'muted small' }, 'Play with friends in the room, add bots, or mix both. If someone leaves mid-game, a bot plays for them.') : null,
    );
  }
  function overBanner() {
    if (G.phase !== 'over') return null;
    const w = G.winner;
    const txt = w === 'draw' ? 'It’s a draw! 🤝' : w ? `${name(w)} ${name(w) === 'You' ? 'win' : 'wins'}! 🏆` : 'Game over';
    return h('div', { class: 'gover' }, h('b', {}, txt), G.msg ? h('small', {}, G.msg) : null,
      h('div', { class: 'row2' },
        h('button', { class: 'primary', onclick: () => act({ type: 'rematch' }) }, 'Play again'),
        h('button', { class: 'ghost-btn', onclick: () => HM.socket().emit('game:close') }, 'New game')));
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
  const PIECES = { K: '♚\uFE0E', Q: '♛\uFE0E', R: '♜\uFE0E', B: '♝\uFE0E', N: '♞\uFE0E', P: '♟\uFE0E', k: '♚\uFE0E', q: '♛\uFE0E', r: '♜\uFE0E', b: '♝\uFE0E', n: '♞\uFE0E', p: '♟\uFE0E' };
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
      G.phase === 'play' && myIdx >= 0 ? h('button', { class: 'ghost-btn small', onclick: () => confirm('Resign this game?') && act({ type: 'resign' }) }, 'Resign') : null,
      overBanner());
  }

  /* ---------------------------------------------------------------- ludo */
  const LCOL = { red: '#ff5f78', green: '#3cc98a', yellow: '#f7bd2a', blue: '#4aa0f5' };
  let L3 = window.HoomieLudo3D;
  if (!L3) { const sc = document.createElement('script'); sc.src = '/ludo3d.js?v=1'; sc.onload = () => { L3 = window.HoomieLudo3D; if (G?.type === 'ludo') render(); }; document.head.append(sc); }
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
    const turnColor = G.colors?.[turnId];
    if (L3 && !L3.ready && !L3.failed) { L3.onReady = () => render(); L3.load(); }
    if (L3?.ready) {
      L3.update(G, me(), { pick: (t) => act({ type: 'move', token: t }), roll: () => act({ type: 'roll' }), name: (id) => (id === me() ? 'You' : name(id)) });
      const r = L3.record();
      return h('div', { class: 'gwrap' },
        h('div', { class: 'vs wrap' }, ...G.players.map((p, i) => h('span', { class: 'vsp' + (G.turn === i && G.phase === 'play' ? ' on' : '') }, h('i', { class: 'lchip', style: `background:${LCOL[G.colors[p.id]]}` }), p.id === me() ? 'You' : p.name, p.bot || (G.auto || []).includes(p.id) ? ' 🤖' : '', G.winners?.includes(p.id) ? ' 🏆' : ''))),
        L3.el,
        h('div', { class: 'ludobar' },
          h('div', { class: 'dice', style: `--tc:${LCOL[turnColor] || '#fff'}` }, G.dice ? DICE[G.dice] : '🎲'),
          h('div', { class: 'grow' }, h('b', {}, myTurn ? (G.rolled ? 'Tap a glowing buddy' : 'Your turn – roll the dice') : `${name(turnId)}’s turn`), h('small', { class: 'muted' }, G.log || 'Drag the board sideways to spin it')),
          myTurn && !G.rolled ? h('button', { class: 'primary', onclick: () => act({ type: 'roll' }) }, 'Roll') : null),
        L3.oddsEl,
        r.g ? h('p', { class: 'muted small' }, `Your Ludo record on this device: ${r.w} won of ${r.g} (${Math.round((100 * r.w) / r.g)}%)`) : null,
        overBanner());
    }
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
          disabled: !can, onpointerdown: (e) => { if (can) { e.preventDefault(); act({ type: 'move', token: i }); } },
        }));
      });
    }
    return h('div', { class: 'gwrap' },
      h('div', { class: 'vs wrap' }, ...G.players.map((p, i) => h('span', { class: 'vsp' + (G.turn === i && G.phase === 'play' ? ' on' : '') }, h('i', { class: 'lchip', style: `background:${LCOL[G.colors[p.id]]}` }), p.id === me() ? 'You' : p.name, G.winners?.includes(p.id) ? ' 🏆' : ''))),
      board,
      h('div', { class: 'ludobar' },
        h('div', { class: 'dice', style: `--tc:${LCOL[turnColor] || '#fff'}` }, G.dice ? DICE[G.dice] : '🎲'),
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
    const card = G.card || {};
    let inner;
    if (G.mode === 'truth') {
      inner = h('div', { class: 'tcard big' }, card.q);
    } else if (card.options) {
      const q = G.mode === 'quiz' ? (subj === me() ? `About you: ${card.q}` : `Guess ${name(subj)}’s answer: ${card.q}`) : card.q;
      inner = h('div', { class: 'tcard' }, h('b', {}, q),
        h('div', { class: 'topts' }, ...card.options.map((o) => {
          const who = G.revealed ? Object.entries(G.answers).filter(([, v]) => v === o).map(([k]) => name(k)) : [];
          return h('button', { class: 'topt' + (mine === o ? ' on' : ''), disabled: G.revealed || mine != null || !isPlayer(), onclick: () => act({ type: 'answer', value: o }) }, o, who.length ? h('small', {}, who.join(', ')) : null);
        })));
    } else {
      inner = h('div', { class: 'tcard' }, h('b', {}, card.q),
        G.revealed
          ? h('div', { class: 'tans' }, ...Object.entries(G.answers).map(([k, v]) => h('div', {}, h('b', {}, name(k) + ': '), v)))
          : mine != null ? h('p', { class: 'muted' }, 'Your answer is saved ✓ – waiting for the others…')
          : h('form', { class: 'tform', onsubmit: (e) => { e.preventDefault(); const t = e.target.querySelector('textarea'); if (t.value.trim()) act({ type: 'answer', value: t.value.trim() }); } },
              h('textarea', { rows: 3, placeholder: 'Write from the heart… (answers show when everyone has replied)', maxlength: 300 }), h('button', { class: 'primary' }, 'Save')));
    }
    let match = null;
    if (G.revealed && card.options && G.mode === 'wyr') {
      const vals = Object.values(G.answers);
      match = h('div', { class: 'gtag' + (vals.every((v) => v === vals[0]) ? ' ok' : '') }, vals.every((v) => v === vals[0]) ? 'Same choice! 💞' : 'Different picks 😄');
    }
    return h('div', { class: 'gwrap' }, modePicker(),
      G.mode === 'quiz' && Object.keys(G.scores || {}).length ? h('div', { class: 'dscores' }, ...Object.entries(G.scores).map(([k, v]) => h('span', { class: 'gp' }, `${name(k)} · ${v}`))) : null,
      inner, match,
      G.mode !== 'truth' && !G.revealed ? h('p', { class: 'muted small' }, `${answeredN}/${G.players.length} answered`) : null,
      h('button', { class: G.revealed || G.mode === 'truth' ? 'primary big block' : 'ghost-btn block', onclick: () => act({ type: 'next' }) }, G.mode === 'truth' ? 'Next card' : 'Next question'));
  }

  /* ---------------------------------------------------------------- render */
  const VIEWS = { tictactoe, connect4, chess, ludo, draw: drawGame, talk };
  let timerT = null;
  function render() {
    renderPill();
    if (!open) return;
    clearInterval(timerT);
    if (!G) return hub();
    $('#gameTitle').textContent = G.title;
    const top = h('div', { class: 'gtop' },
      h('button', { class: 'ghost-btn small', onclick: () => HM.socket().emit('game:close'), disabled: !(G.host === me() || HM.isHost()) }, 'End game'));
    if (G.phase === 'lobby') { body.replaceChildren(lobby(), top); return; }
    if (G.type === 'draw' && drawing) return; // don't interrupt a stroke
    body.replaceChildren(VIEWS[G.type](), top);
    if (G.type === 'draw' && (G.phase === 'draw' || G.phase === 'choose')) timerT = setInterval(() => {
      const el = $('.dtimer', body); if (el) el.lastChild.textContent = Math.max(0, Math.ceil((G.endsAt - Date.now()) / 1000)) + 's';
    }, 500);
  }

  HM.onGame = (g) => {
    const wasNone = !G;
    if (g && g.phase === 'over' && G && G.phase !== 'over') window.HoomieAds?.maybe('game', 0.6);
    if (g && G && g.type === 'draw' && G.type === 'draw' && drawing) { G = { ...g, strokes: G.strokes }; return; }
    G = g;
    if (g && wasNone && g.players.some((p) => p.id === me())) show(true);
    sel = null;
    render();
  };
})();
