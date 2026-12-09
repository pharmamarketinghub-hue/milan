// Hoomie "fun" features: soundboard, Shhh!, intermission, guess the ending, ghosts, and XP / ranks / streaks / badges.
const SFX = new Set(['tada', 'drum', 'horn', 'boing', 'clap', 'crickets', 'sad', 'wow']);
const RANKS = [
  [0, 'Newbie', '🐣'], [100, 'Popcorn Rookie', '🍿'], [400, 'Couch Buddy', '🛋️'], [1000, 'Movie Buff', '🎬'],
  [2500, 'Cinephile', '🎞️'], [5000, 'Hall Legend', '🏆'], [10000, 'Hoomie Icon', '👑'],
];
const BADGES = [
  ['night', '🦉', 'Night Owl', 'Watched after midnight', (a) => !!a.snight],
  ['streak3', '🔥', 'On Fire', '3-day streak', (a) => (a.sbest || 0) >= 3],
  ['streak7', '⚡', 'Unstoppable', '7-day streak', (a) => (a.sbest || 0) >= 7],
  ['streak30', '💎', 'Diamond', '30-day streak', (a) => (a.sbest || 0) >= 30],
  ['gamer', '🎮', 'Game Master', '10 game wins', (a) => (a.swins || 0) >= 10],
  ['puzzle', '🧩', 'Puzzler', '5 puzzles solved', (a) => (a.spuz || 0) >= 5],
  ['tomato', '🍅', 'Tomato Thrower', '50 throws', (a) => (a.sthrow || 0) >= 50],
  ['host', '🎤', 'Party Host', 'Hosted 10 rooms', (a) => (a.shost || 0) >= 10],
  ['marathon', '🍿', 'Marathon', '10 hours watched', (a) => (a.smin || 0) >= 600],
  ['oracle', '🔮', 'Fortune Teller', 'Best ending guess', (a) => (a.sguess || 0) >= 1],
];
const rankOf = (xp) => { let r = RANKS[0], i = 0; RANKS.forEach((x, k) => { if (xp >= x[0]) { r = x; i = k; } }); const next = RANKS[i + 1]; return { name: r[1], emoji: r[2], level: i + 1, xp, from: r[0], to: next ? next[0] : null, next: next ? next[1] : null }; };
const istDay = (t = Date.now()) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);
const istHour = (t = Date.now()) => new Date(t + 5.5 * 3600e3).getUTCHours();

module.exports = function setupFun({ app, io, wallet, rooms, needAcct, adminApi, curPos, emitMedia, sys }) {
  /* ---------------- stats: buffered, flushed to the account every 2 minutes ---------------- */
  const pend = new Map(); // acct -> { inc: {}, night, day }
  const bump = (acct, inc, extra = {}) => {
    if (!acct) return;
    const p = pend.get(acct) || { inc: {} };
    for (const [k, v] of Object.entries(inc)) p.inc[k] = (p.inc[k] || 0) + v;
    if (extra.night) p.night = true;
    if (extra.day) p.day = true;
    pend.set(acct, p);
  };
  async function flush() {
    const batch = [...pend.entries()]; pend.clear();
    for (const [acct, p] of batch) {
      try {
        const a = await wallet.get(acct); if (!a) continue;
        const set = {};
        if (p.night && !a.snight) set.snight = true;
        let xpInc = p.inc.sx || 0;
        if (p.day) { // daily streak: counts days with real watching together
          const today = istDay(), yest = istDay(Date.now() - 86400e3);
          if (a.slast !== today) {
            const streak = a.slast === yest ? (a.sdays || 0) + 1 : 1;
            Object.assign(set, { slast: today, sdays: streak, sbest: Math.max(a.sbest || 0, streak) });
            xpInc += 10;
          }
        }
        const inc = { ...p.inc, sx: xpInc };
        for (const k of Object.keys(inc)) if (!inc[k]) delete inc[k];
        await wallet.addTokens(acct, 0, set, inc);
      } catch (e) { console.warn('fun.flush', e.message); /* try again next time */ for (const [k, v] of Object.entries(p.inc)) bump(acct, { [k]: v }); }
    }
  }
  setInterval(flush, 120e3).unref();
  // every minute: people watching together (2+ in the room, or a Live room) earn watch time + XP
  setInterval(() => {
    const night = (() => { const h = istHour(); return h >= 0 && h < 4; })();
    for (const r of rooms.values()) {
      if (!r.users.size) continue;
      const watching = (r.media && r.media.kind !== 'none' && r.media.playing) || !!r.live;
      if (!watching || (r.users.size < 2 && !r.listed)) continue;
      for (const u of r.users.values()) if (u.acct) bump(u.acct, { smin: 1, sx: 2 }, { night, day: true });
    }
  }, 60e3).unref();

  const statsOf = (a) => {
    const rank = rankOf(a.sx || 0);
    return {
      rank, xp: a.sx || 0, minutes: a.smin || 0, streak: a.slast === istDay() || a.slast === istDay(Date.now() - 86400e3) ? a.sdays || 0 : 0, best: a.sbest || 0,
      wins: a.swins || 0, puzzles: a.spuz || 0, throws: a.sthrow || 0, hosted: a.shost || 0,
      badges: BADGES.map(([id, e, n, d, ok]) => ({ id, e, n, d, got: !!ok(a) })),
    };
  };
  app.get('/api/me/stats', needAcct(async (req, res, a) => { res.set('Cache-Control', 'no-store'); await flush().catch(() => {}); const fresh = (await wallet.get(a._id)) || a; res.json(statsOf(fresh)); }));
  let lbCache = { at: 0, list: [] };
  app.get('/api/leaderboard', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (Date.now() - lbCache.at > 60e3) {
        const top = await wallet.topBy('sx', 20);
        lbCache = { at: Date.now(), list: top.filter((a) => (a.sx || 0) > 0).map((a, i) => ({ pos: i + 1, name: a.uname ? '@' + a.uname : (a.pname || 'Hoomie fan'), xp: a.sx || 0, rank: rankOf(a.sx || 0), streak: a.sdays || 0 })) };
      }
      res.json({ list: lbCache.list });
    } catch { res.json({ list: [] }); }
  });

  /* ---------------- cinema seats: everyone sees the same seating; people can move ---------------- */
  const seatsOf = (r) => { r.seats = r.seats || {}; for (const id of Object.keys(r.seats)) if (!r.users.has(id)) delete r.seats[id]; return r.seats; };
  function giveSeat(r, uid) {
    const S = seatsOf(r); if (S[uid] != null) return;
    const taken = new Set(Object.values(S)); let i = 0; while (taken.has(i)) i++; S[uid] = i;
  }
  const sendSeats = (r) => io.to(r.id).emit('seats', seatsOf(r));

  /* ---------------- ghosts: people who left keep a seat as a ghost ---------------- */
  const GHOST_MS = 3 * 3600e3;
  const ghostsOf = (r) => { r.ghosts = (r.ghosts || []).filter((g) => Date.now() - g.at < GHOST_MS); return r.ghosts; };
  const ghostView = (r) => ghostsOf(r).map((g) => ({ k: g.k, name: g.name, av: g.av || null }));
  function onLeave(r, u) {
    if (r.seats && u) { delete r.seats[u.id]; sendSeats(r); }
    if (!u) return;
    const k = u.did || u.acct || u.name;
    const list = ghostsOf(r).filter((g) => g.k !== k);
    list.push({ k, name: u.name, av: u.av, at: Date.now() });
    r.ghosts = list.slice(-8);
    io.to(r.id).emit('ghosts', ghostView(r));
  }
  function onJoin(r, u, socket) {
    const k = u.did || u.acct || u.name;
    const list = ghostsOf(r);
    const g = list.find((x) => x.k === k);
    if (g) { r.ghosts = list.filter((x) => x !== g); io.to(r.id).emit('ghost:back', { name: u.name, id: u.id }); }
    socket.emit('ghosts', ghostView(r));
    giveSeat(r, u.id); sendSeats(r);
    if (r.inter) socket.emit('intermission', r.inter);
    socket.emit('guess', guessView(r));
    if (u.acct) wallet.get(u.acct).then((a) => { if (a) { u.rk = rankOf(a.sx || 0).emoji; io.to(r.id).emit('rank', { id: u.id, rk: u.rk }); } }).catch(() => {});
    // hosting a room that friends actually join earns XP once per room
    if (r.users.size >= 2 && !r._hostAward) { const h = r.users.get(r.hostId); if (h?.acct) { r._hostAward = true; bump(h.acct, { shost: 1, sx: 10 }); } }
  }
  // ghosts steal popcorn every now and then (everyone sees the same steal)
  setInterval(() => {
    for (const r of rooms.values()) {
      const gs = ghostsOf(r);
      if (!gs.length || !r.users.size || Math.random() > 0.35) continue;
      const users = [...r.users.keys()];
      io.to(r.id).emit('ghost:steal', { ghost: gs[Math.floor(Math.random() * gs.length)].k, from: users[Math.floor(Math.random() * users.length)] });
    }
  }, 45e3).unref();

  /* ---------------- games: winners get XP ---------------- */
  function onGame(r) {
    const g = r.game;
    if (!g || g.phase !== 'over' || g._awarded) return;
    g._awarded = true;
    if (g.type === 'jigsaw') { for (const id of g.players) { const u = r.users.get(id); if (u?.acct) bump(u.acct, { spuz: 1, sx: 15 }); } return; }
    const w = r.users.get(g.winner);
    if (w?.acct) bump(w.acct, { swins: 1, sx: 20 });
  }
  function onRestart(g) { if (g) g._awarded = false; }

  /* ---------------- guess the ending ---------------- */
  function guessView(r) {
    const G = r.guess || { list: [], open: false };
    return { open: G.open, list: G.list.map((x) => ({ id: x.id, name: x.name, text: G.open ? x.text : null, votes: G.open ? x.votes.size : 0, mine: false })), best: G.best || null };
  }
  const sendGuess = (r) => { for (const id of r.users.keys()) { const v = guessView(r); v.list.forEach((x) => { const own = (r.guess?.list || []).find((y) => y.id === x.id); x.mine = own?.by === id; x.voted = !!own?.votes.has(id); }); io.to(id).emit('guess', v); } };

  /* ---------------- socket events ---------------- */
  function events(socket, ctx) {
    const { room, me, limited } = ctx;
    const last = {};
    const every = (k, ms) => { const t = Date.now(); if (t - (last[k] || 0) < ms) return false; last[k] = t; return true; };
    socket.on('fun:sfx', (s) => {
      const r = room(), u = me();
      if (!r || !u || !SFX.has(s) || !r.reactionsOn || !every('sfx', 1500)) return;
      io.to(r.id).emit('fun:sfx', { s, from: socket.id, name: u.name });
    });
    socket.on('fun:shh', ({ to } = {}) => {
      const r = room(), u = me();
      if (!r || !u || !r.users.has(to) || to === socket.id) return;
      if (!every('shh', 20000)) return socket.emit('toast', '🤫 You can Shhh again in a few seconds');
      io.to(r.id).emit('fun:shh', { to, toName: r.users.get(to).name, from: socket.id, name: u.name });
    });
    socket.on('seat:move', ({ id, to } = {}) => {
      const r = room(); if (!r || !every('seat', 250)) return;
      id = id || socket.id; to = Number(to);
      if (!r.users.has(id) || !(to >= 0 && to < 40) || !Number.isInteger(to)) return;
      if (id !== socket.id && socket.id !== r.hostId) return socket.emit('toast', 'Only the host can move other people');
      const S = seatsOf(r); giveSeat(r, id);
      const from = S[id]; if (from === to) return;
      const other = Object.keys(S).find((k) => S[k] === to);
      if (other) S[other] = from; // swap places
      S[id] = to; sendSeats(r);
    });
    socket.on('fun:throwcount', () => { const u = me(); if (u?.acct && every('tc', 300)) bump(u.acct, { sthrow: 1 }); });
    socket.on('fun:intermission', ({ on, secs } = {}) => {
      const r = room(); if (!r || socket.id !== r.hostId) return socket.emit('toast', 'Only the host can start an intermission');
      const m = r.media;
      if (on) {
        const s = Math.min(600, Math.max(30, Number(secs) || 120));
        r.inter = { endsAt: Date.now() + s * 1000, by: me()?.name, was: !!m?.playing };
        if (m && m.kind !== 'none' && m.playing) { m.position = curPos(m); m.playing = false; m.updatedAt = Date.now(); emitMedia(r, me()?.name, 'pause'); }
        clearTimeout(r._interT);
        r._interT = setTimeout(() => endInter(r), s * 1000);
        io.to(r.id).emit('intermission', r.inter);
        sys(r, '🍿 Intermission! Back in ' + Math.round(s / 60) + ' min');
      } else endInter(r);
    });
    function endInter(r) {
      clearTimeout(r._interT);
      if (!r.inter) return;
      const was = r.inter.was; r.inter = null;
      const m = r.media;
      if (was && m && m.kind !== 'none' && !m.playing) { m.playing = true; m.updatedAt = Date.now(); emitMedia(r, 'Intermission', 'play'); }
      io.to(r.id).emit('intermission', null);
    }
    socket.on('guess:add', ({ text } = {}) => {
      const r = room(), u = me(); if (!r || !u) return;
      const t = String(text || '').replace(/[<>]/g, '').trim().slice(0, 200); if (t.length < 3) return socket.emit('toast', 'Write a little more');
      r.guess = r.guess || { list: [], open: false, n: 0 };
      if (r.guess.open) return socket.emit('toast', 'The envelopes are already open');
      const own = r.guess.list.find((x) => x.by === socket.id);
      if (own) own.text = t; else r.guess.list.push({ id: ++r.guess.n, by: socket.id, acct: u.acct, name: u.name, text: t, votes: new Set() });
      sendGuess(r);
      io.to(r.id).emit('toast', `🔒 ${u.name} sealed an ending guess`);
    });
    socket.on('guess:open', () => {
      const r = room(); if (!r?.guess?.list.length) return;
      if (socket.id !== r.hostId) return socket.emit('toast', 'The host opens the envelopes');
      r.guess.open = true; sendGuess(r); io.to(r.id).emit('toast', '✉️ Envelopes opened – vote for the best guess!');
    });
    socket.on('guess:vote', ({ id } = {}) => {
      const r = room(); if (!r?.guess?.open) return;
      const x = r.guess.list.find((y) => y.id === Number(id)); if (!x || x.by === socket.id) return;
      for (const y of r.guess.list) y.votes.delete(socket.id);
      x.votes.add(socket.id); sendGuess(r);
    });
    socket.on('guess:crown', () => {
      const r = room(); if (!r?.guess?.open || socket.id !== r.hostId) return;
      const top = r.guess.list.slice().sort((a, b) => b.votes.size - a.votes.size)[0]; if (!top || !top.votes.size) return socket.emit('toast', 'No votes yet');
      r.guess.best = { name: top.name, text: top.text };
      if (top.acct) bump(top.acct, { sguess: 1, sx: 25 });
      sendGuess(r); io.to(r.id).emit('fun:sfx', { s: 'tada', from: socket.id, name: 'Hoomie' });
    });
    socket.on('guess:clear', () => { const r = room(); if (!r || socket.id !== r.hostId) return; r.guess = null; sendGuess(r); });
  }

  /* ---------------- Live list: rooms where only ghosts are left keep "playing" ---------------- */
  const ghostLive = (r) => r.listed && !r.private && !r.users.size && ghostsOf(r).length && r.media && r.media.kind !== 'none' && r.media.playing;

  return { events, onJoin, onLeave, onGame, onRestart, ghostLive, ghostView, rankOf, bump };
};
