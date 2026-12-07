// Social features: @usernames, friends + online status, partner, invites, notifications (in-app + web push),
// and the Daily Couple Question. Data lives on the account document (see wallet.js).
const crypto = require('crypto');
let webpush = null;
try { webpush = require('web-push'); } catch { webpush = null; }

const UNAME_RE = /^[a-z0-9_.]{3,20}$/;
const RESERVED = new Set(['admin', 'hoomie', 'support', 'help', 'team', 'teamhoomie', 'root', 'system', 'official', 'moderator', 'mod', 'staff', 'null', 'undefined']);
const MAX_FRIENDS = 300;

const DAILY_Q = [
  'What is one small thing I do that makes you smile?',
  'Which movie should we watch together next?',
  'What is your favourite memory of us?',
  'If we could travel anywhere tomorrow, where would we go?',
  'What song reminds you of me?',
  'What is something new you want us to try together?',
  'What did you miss most about me today?',
  'What is your dream weekend with me?',
  'Which food should we cook together on a video call?',
  'What is one thing you want to tell me but never said?',
  'What made you laugh today?',
  'What is your favourite thing about our calls?',
  'Where do you see us in five years?',
  'What would be your perfect date night at home?',
  'What is a small habit of mine you secretly love?',
  'Which song should be "our song"?',
  'What is the first thing we will do when we meet next?',
  'What is something you are proud of this week?',
  'Which series should we binge together?',
  'What is your favourite photo of us and why?',
  'What do you want to say to me right now?',
  'What is one goal we should achieve together this year?',
  'What is your comfort food when you miss me?',
  'Which festival should we celebrate together next?',
  'What nickname would you give me today?',
  'What is something about me that surprised you?',
  'What would you plan for my birthday?',
  'What is one thing that always calms you down?',
  'Which game should we play tonight?',
  'What made you fall for me?',
];
const dayKey = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10); // India date
const dailyQ = (d = dayKey()) => DAILY_Q[Math.floor(Date.parse(d) / 86400000) % DAILY_Q.length];

module.exports = function setupSocial({ app, io, wallet, needAcct, wrap, cleanName }) {
  /* ---------------- presence ---------------- */
  const online = new Map(); // acctId -> Set(socket)
  const isOnline = (id) => (online.get(id)?.size || 0) > 0;
  function roomOf(id) {
    for (const s of online.get(id) || []) if (s.data.room) return s.data.room;
    return null;
  }
  // friends see where you are, unless the room is private
  const roomCard = (r) => (r ? { id: r.id, name: r.name, listed: !!r.listed, private: !!r.private } : null);

  /* ---------------- notifications ---------------- */
  let vapid = null;
  async function initPush() {
    if (!webpush) return;
    vapid = await wallet.metaGet('vapid');
    if (!vapid) { vapid = webpush.generateVAPIDKeys(); await wallet.metaSet('vapid', vapid); }
    webpush.setVapidDetails('mailto:teamhoomie@gmail.com', vapid.publicKey, vapid.privateKey);
  }
  initPush().catch((e) => console.error('push init', e.message));

  async function pushTo(acct, payload) {
    if (!webpush || !vapid || !acct?.pushSubs?.length) return;
    const keep = [];
    for (const sub of acct.pushSubs) {
      try { await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 3600 }); keep.push(sub); }
      catch (e) { if (e.statusCode !== 404 && e.statusCode !== 410) keep.push(sub); }
    }
    if (keep.length !== acct.pushSubs.length) await wallet.setFields(acct._id, { pushSubs: keep });
  }
  const who = (a) => ({ id: a._id, uname: a.uname || '', name: a.pname || a.name || (a.uname ? '@' + a.uname : 'Someone'), emoji: a.pemoji || '', color: a.pcolor || '', pic: a.ppic || '' });
  async function notify(toId, type, from, data = {}, push) {
    const to = await wallet.get(toId);
    if (!to) return;
    const n = { id: crypto.randomBytes(6).toString('hex'), t: type, from: from ? who(from) : null, d: data, ts: Date.now(), read: false };
    await wallet.setFields(toId, { notifAt: n.ts }, { notifs: { $each: [n], $slice: -50 } });
    io.to('acct:' + toId).emit('notif', n);
    if (push) pushTo(to, { ...push, tag: type }).catch(() => {});
  }

  /* ---------------- usernames ---------------- */
  const unameErr = async (u, me) => {
    if (!UNAME_RE.test(u)) return 'Use 3–20 letters, numbers, _ or .';
    if (RESERVED.has(u) || u.startsWith('hoomie')) return 'This username is reserved';
    const other = await wallet.findBy('uname', u);
    if (other && other._id !== me) return 'This username is taken';
    return null;
  };
  app.get('/api/username/check', needAcct(async (req, res, a) => {
    const u = String(req.query.u || '').toLowerCase().trim();
    const err = await unameErr(u, a._id);
    res.json({ ok: !err, error: err || undefined });
  }));
  app.post('/api/username', needAcct(async (req, res, a) => {
    const u = String(req.body?.u || '').toLowerCase().trim();
    const err = await unameErr(u, a._id);
    if (err) return res.status(400).json({ error: err });
    await wallet.setFields(a._id, { uname: u });
    res.json({ ok: true, uname: u });
  }));

  /* ---------------- friends ---------------- */
  app.get('/api/social', needAcct(async (req, res, a) => {
    res.set('Cache-Control', 'no-store');
    const friends = await wallet.getMany(a.friends || []);
    const reqs = await wallet.getMany(a.freqIn || []);
    res.json({
      me: { uname: a.uname || '', partner: a.partner || null },
      friends: friends.map((f) => ({
        ...who(f), bio: f.pbio || '', online: isOnline(f._id),
        room: (() => { const r = roomOf(f._id); return r && !r.private ? roomCard(r) : null; })(),
        partner: a.partner === f._id && f.partner === a._id, partnerAsked: a.partner === f._id && f.partner !== a._id,
      })).sort((x, y) => (y.partner - x.partner) || (y.online - x.online) || x.name.localeCompare(y.name)),
      requests: reqs.map(who),
      sent: a.freqOut || [],
      notifs: (a.notifs || []).slice().reverse(),
      unread: (a.notifs || []).filter((n) => !n.read).length,
      pushKey: vapid?.publicKey || null,
    });
  }));
  app.post('/api/friends/request', needAcct(async (req, res, a) => {
    const u = String(req.body?.u || '').toLowerCase().replace(/^@/, '').trim();
    const t = UNAME_RE.test(u) ? await wallet.findBy('uname', u) : null;
    if (!t) return res.status(404).json({ error: 'No one has the username @' + u });
    if (t._id === a._id) return res.status(400).json({ error: 'That is you 🙂' });
    if ((a.friends || []).includes(t._id)) return res.json({ ok: true, already: true });
    if ((a.friends || []).length >= MAX_FRIENDS) return res.status(400).json({ error: 'Friend list is full' });
    if ((a.freqIn || []).includes(t._id)) return accept(a, t, res); // they already asked me
    await wallet.setFields(a._id, { freqOut: [...new Set([...(a.freqOut || []), t._id])].slice(-100) });
    await wallet.setFields(t._id, { freqIn: [...new Set([...(t.freqIn || []), a._id])].slice(-100) });
    notify(t._id, 'freq', a, {}, { title: 'New friend request', body: `${who(a).name} (@${a.uname || 'hoomie'}) wants to be friends`, url: '/?tab=friends' });
    res.json({ ok: true, sent: true });
  }));
  async function accept(a, t, res) {
    await wallet.setFields(a._id, { friends: [...new Set([...(a.friends || []), t._id])], freqIn: (a.freqIn || []).filter((x) => x !== t._id), freqOut: (a.freqOut || []).filter((x) => x !== t._id) });
    await wallet.setFields(t._id, { friends: [...new Set([...(t.friends || []), a._id])], freqIn: (t.freqIn || []).filter((x) => x !== a._id), freqOut: (t.freqOut || []).filter((x) => x !== a._id) });
    notify(t._id, 'faccept', a, {}, { title: 'Friend request accepted 🎉', body: `${who(a).name} is now your friend`, url: '/?tab=friends' });
    res.json({ ok: true, friends: true });
  }
  app.post('/api/friends/respond', needAcct(async (req, res, a) => {
    const id = String(req.body?.id || '');
    if (!(a.freqIn || []).includes(id)) return res.status(400).json({ error: 'No such request' });
    const t = await wallet.get(id);
    if (!t) return res.status(404).json({ error: 'That account no longer exists' });
    if (req.body?.accept) return accept(a, t, res);
    await wallet.setFields(a._id, { freqIn: (a.freqIn || []).filter((x) => x !== id) });
    await wallet.setFields(id, { freqOut: (t.freqOut || []).filter((x) => x !== a._id) });
    res.json({ ok: true });
  }));
  app.post('/api/friends/remove', needAcct(async (req, res, a) => {
    const id = String(req.body?.id || '');
    const t = await wallet.get(id);
    await wallet.setFields(a._id, { friends: (a.friends || []).filter((x) => x !== id), ...(a.partner === id ? { partner: null } : {}) });
    if (t) await wallet.setFields(id, { friends: (t.friends || []).filter((x) => x !== a._id), ...(t.partner === a._id ? { partner: null } : {}) });
    res.json({ ok: true });
  }));
  // partner: both sides pick each other → couple features (Daily Couple Question) unlock
  app.post('/api/friends/partner', needAcct(async (req, res, a) => {
    const id = req.body?.id ? String(req.body.id) : null;
    if (id && !(a.friends || []).includes(id)) return res.status(400).json({ error: 'Add them as a friend first' });
    await wallet.setFields(a._id, { partner: id });
    if (id) {
      const t = await wallet.get(id);
      const mutual = t?.partner === a._id;
      notify(id, mutual ? 'pdone' : 'pask', a, {}, { title: mutual ? 'You are now partners ❤️' : 'Partner request ❤️', body: mutual ? `You and ${who(a).name} are partners on Hoomie` : `${who(a).name} picked you as their partner`, url: '/?tab=friends' });
      return res.json({ ok: true, mutual });
    }
    res.json({ ok: true });
  }));
  // nudge a friend from anywhere ("Miss you")
  app.post('/api/friends/nudge', needAcct(async (req, res, a) => {
    const id = String(req.body?.id || '');
    if (!(a.friends || []).includes(id)) return res.status(400).json({ error: 'Not your friend' });
    const k = 'nudge:' + a._id + ':' + id;
    const last = nudgeT.get(k) || 0;
    if (Date.now() - last < 60000) return res.status(429).json({ error: 'Wait a minute before nudging again' });
    nudgeT.set(k, Date.now());
    io.to('acct:' + id).emit('buzz', { from: who(a) });
    notify(id, 'nudge', a, {}, { title: 'Miss you 💓', body: `${who(a).name} is thinking of you`, url: '/' });
    res.json({ ok: true });
  }));
  const nudgeT = new Map();
  // invite a friend into the room you are in right now
  app.post('/api/friends/invite', needAcct(async (req, res, a) => {
    const id = String(req.body?.id || '');
    if (!(a.friends || []).includes(id)) return res.status(400).json({ error: 'Not your friend' });
    const r = roomOf(a._id);
    if (!r) return res.status(400).json({ error: 'Open a room first, then invite' });
    const url = '/r/' + r.id + (r.private && r.key ? '?k=' + r.key : '');
    notify(id, 'invite', a, { room: r.id, name: r.name, url }, { title: `${who(a).name} invited you 🍿`, body: `Join “${r.name}” on Hoomie`, url });
    res.json({ ok: true });
  }));

  /* ---------------- notifications ---------------- */
  app.post('/api/notifs/read', needAcct(async (req, res, a) => {
    await wallet.setFields(a._id, { notifs: (a.notifs || []).map((n) => ({ ...n, read: true })) });
    res.json({ ok: true });
  }));
  app.post('/api/push/sub', needAcct(async (req, res, a) => {
    const s = req.body?.sub;
    if (!s || typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) return res.status(400).json({ error: 'Bad subscription' });
    const sub = { endpoint: s.endpoint.slice(0, 600), keys: { p256dh: String(s.keys.p256dh).slice(0, 200), auth: String(s.keys.auth).slice(0, 100) } };
    const subs = (a.pushSubs || []).filter((x) => x.endpoint !== sub.endpoint);
    await wallet.setFields(a._id, { pushSubs: [...subs, sub].slice(-5) });
    res.json({ ok: true });
  }));
  app.post('/api/push/test', needAcct(async (req, res, a) => {
    await pushTo(a, { title: 'Hoomie notifications are on 🔔', body: 'You will hear from your friends here.', url: '/' });
    res.json({ ok: true });
  }));

  /* ---------------- Daily Couple Question ---------------- */
  app.get('/api/dq', needAcct(async (req, res, a) => {
    res.set('Cache-Control', 'no-store');
    const d = dayKey();
    const mine = a.dq?.d === d ? a.dq.a : '';
    let partner = null, theirs = null, partnerDone = false;
    if (a.partner) {
      const p = await wallet.get(a.partner);
      if (p && p.partner === a._id) {
        partner = who(p);
        partnerDone = p.dq?.d === d && !!p.dq.a;
        if (mine && partnerDone) theirs = p.dq.a;
      }
    }
    res.json({ date: d, q: dailyQ(d), mine, theirs, partner, partnerDone, streak: a.dqStreak || 0 });
  }));
  app.post('/api/dq', needAcct(async (req, res, a) => {
    const d = dayKey();
    const ans = String(req.body?.a || '').replace(/[<>]/g, '').trim().slice(0, 300);
    if (!ans) return res.status(400).json({ error: 'Write an answer first' });
    const yest = new Date(Date.parse(d) - 86400000).toISOString().slice(0, 10);
    const streak = a.dq?.d === d ? a.dqStreak || 1 : a.dq?.d === yest ? (a.dqStreak || 0) + 1 : 1;
    const log = (a.dqLog || []).filter((x) => x.d !== d);
    log.push({ d, q: dailyQ(d), a: ans });
    await wallet.setFields(a._id, { dq: { d, a: ans }, dqStreak: streak, dqLog: log.slice(-365) });
    if (a.partner) {
      const p = await wallet.get(a.partner);
      if (p && p.partner === a._id) notify(p._id, 'dq', a, {}, { title: 'Daily question ❤️', body: p.dq?.d === d ? `${who(a).name} answered – see both answers now` : `${who(a).name} answered today’s question. Your turn!`, url: '/?tab=dq' });
    }
    res.json({ ok: true, streak });
  }));

  /* ---------------- socket hooks ---------------- */
  return {
    async hello(socket, { id, secret } = {}) {
      const a = id && secret ? await wallet.auth({ get: (h) => (h === 'x-hoomie' ? id + ':' + secret : '') }) : null;
      if (!a) return null;
      socket.data.acct = a._id;
      socket.join('acct:' + a._id);
      if (!online.has(a._id)) online.set(a._id, new Set());
      online.get(a._id).add(socket);
      return a;
    },
    enter(socket, room) { socket.data.room = room; },
    leave(socket) { socket.data.room = null; },
    gone(socket) {
      const id = socket.data.acct;
      if (id && online.has(id)) { online.get(id).delete(socket); if (!online.get(id).size) online.delete(id); }
    },
    isOnline, notify,
  };
};
