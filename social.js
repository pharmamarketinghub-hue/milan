// Hoomie social: profile (name, @username, photo), friends (request / accept / remove),
// invites to a room, and a small in-app inbox. Data lives on the account document (wallet.js).
const UNAME_RE = /^[a-z0-9_.]{3,20}$/;
const RESERVED = new Set(['admin', 'hoomie', 'support', 'help', 'root', 'system', 'official', 'moderator', 'staff', 'team']);
const MAX_FRIENDS = 300;
const PIC_MAX = 90 * 1024; // data URL size cap (the app resizes photos to 256px first)

module.exports = function setupSocial({ app, wallet, needAcct, wrap, cleanName, roomExists }) {
  const picUrl = (a) => (a.ppic || a.picture ? `/api/pic/${a._id}?v=${a.picV || 1}` : null);
  const card = (a) => ({ id: a._id, name: a.pname || a.name || 'Friend', uname: a.uname || '', pic: picUrl(a) });
  const ids = (x) => (Array.isArray(x) ? x : []);

  async function notify(toId, n) {
    const item = { id: Math.random().toString(36).slice(2, 10), ts: Date.now(), read: false, ...n };
    await wallet.setFields(toId, { notifAt: item.ts }, { notifs: { $each: [item], $slice: -30 } });
  }

  // profile photo (or the Google photo) as an image, so rooms and friend lists can just use <img src>
  app.get('/api/pic/:id', wrap(async (req, res) => {
    const a = await wallet.get(String(req.params.id).slice(0, 40));
    if (!a) return res.status(404).end();
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(a.ppic || '');
    if (m) {
      res.set('Cache-Control', 'public, max-age=604800, immutable');
      return res.type(m[1]).send(Buffer.from(m[2], 'base64'));
    }
    if (a.picture && /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(a.picture)) return res.redirect(302, a.picture);
    res.status(404).end();
  }));

  app.get('/api/social', needAcct(async (req, res, a) => {
    const [friends, reqIn, reqOut] = await Promise.all([wallet.getMany(ids(a.friends)), wallet.getMany(ids(a.freqIn)), wallet.getMany(ids(a.freqOut))]);
    const notifs = ids(a.notifs).slice(-20).reverse();
    const unreadDm = await wallet.dmUnread(a._id, ids(a.friends), a.dmRead || {});
    res.json({
      dmUnread: Object.values(unreadDm).reduce((x, y) => x + y, 0),
      me: { id: a._id, name: a.pname || '', uname: a.uname || '', pic: picUrl(a), google: !!a.googleSub },
      friends: friends.map(card).sort((x, y) => x.name.localeCompare(y.name)),
      reqIn: reqIn.map(card), reqOut: reqOut.map(card),
      notifs, unread: notifs.filter((n) => !n.read).length,
    });
  }));

  app.get('/api/username/check', needAcct(async (req, res, a) => {
    const u = String(req.query.u || '').toLowerCase().trim();
    if (!UNAME_RE.test(u)) return res.json({ ok: false, error: '3–20 letters, numbers, _ or .' });
    if (RESERVED.has(u)) return res.json({ ok: false, error: 'This username is taken' });
    const other = await wallet.findBy('uname', u);
    res.json({ ok: !other || other._id === a._id, error: other && other._id !== a._id ? 'This username is taken' : '' });
  }));

  app.post('/api/profile', needAcct(async (req, res, a) => {
    const b = req.body || {};
    const set = {};
    if (typeof b.name === 'string') set.pname = cleanName(b.name).slice(0, 24);
    if (typeof b.uname === 'string' && b.uname.trim().toLowerCase() !== (a.uname || '')) {
      const u = b.uname.trim().toLowerCase().replace(/^@/, '');
      if (!UNAME_RE.test(u)) return res.status(400).json({ error: 'Username: 3–20 letters, numbers, _ or .' });
      const other = RESERVED.has(u) ? { _id: 'x' } : await wallet.findBy('uname', u);
      if (other && other._id !== a._id) return res.status(409).json({ error: '@' + u + ' is taken – try another' });
      set.uname = u;
    }
    if (b.pic === null) { set.ppic = ''; set.picV = (a.picV || 1) + 1; }
    else if (typeof b.pic === 'string') {
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.pic) || b.pic.length > PIC_MAX) return res.status(400).json({ error: 'Photo is too big – pick another one' });
      set.ppic = b.pic; set.picV = (a.picV || 1) + 1;
    }
    const r = await wallet.setFields(a._id, set);
    res.json({ ok: true, me: { id: r._id, name: r.pname || '', uname: r.uname || '', pic: picUrl(r) } });
  }));

  app.post('/api/friends/request', needAcct(async (req, res, a) => {
    if (!a.uname) return res.status(400).json({ error: 'Pick your own @username first, so friends can find you', needUname: true });
    const u = String(req.body?.uname || '').toLowerCase().trim().replace(/^@/, '');
    const t = UNAME_RE.test(u) ? await wallet.findBy('uname', u) : null;
    if (!t) return res.status(404).json({ error: 'No one with @' + u + ' – check the spelling' });
    if (t._id === a._id) return res.status(400).json({ error: 'That is you 🙂' });
    if (ids(a.friends).includes(t._id)) return res.json({ ok: true, already: true, msg: 'You are already friends' });
    if (ids(a.friends).length >= MAX_FRIENDS) return res.status(400).json({ error: 'Friend list is full' });
    // they already asked you → just become friends
    if (ids(a.freqIn).includes(t._id)) { await accept(a, t); return res.json({ ok: true, msg: `You and @${t.uname} are friends now` }); }
    await wallet.setFields(a._id, { freqOut: [...new Set([...ids(a.freqOut), t._id])].slice(-100) });
    await wallet.setFields(t._id, { freqIn: [...new Set([...ids(t.freqIn), a._id])].slice(-100) });
    await notify(t._id, { type: 'freq', from: card(a) });
    res.json({ ok: true, msg: `Request sent to @${t.uname}` });
  }));

  async function accept(a, t) {
    await wallet.setFields(a._id, { friends: [...new Set([...ids(a.friends), t._id])], freqIn: ids(a.freqIn).filter((x) => x !== t._id), freqOut: ids(a.freqOut).filter((x) => x !== t._id) });
    await wallet.setFields(t._id, { friends: [...new Set([...ids(t.friends), a._id])], freqIn: ids(t.freqIn).filter((x) => x !== a._id), freqOut: ids(t.freqOut).filter((x) => x !== a._id) });
    await notify(t._id, { type: 'faccept', from: card(a) });
  }

  app.post('/api/friends/respond', needAcct(async (req, res, a) => {
    const id = String(req.body?.id || '');
    if (!ids(a.freqIn).includes(id)) return res.status(404).json({ error: 'This request is no longer there' });
    const t = await wallet.get(id);
    if (t && req.body?.accept) { await accept(a, t); return res.json({ ok: true }); }
    await wallet.setFields(a._id, { freqIn: ids(a.freqIn).filter((x) => x !== id) });
    if (t) await wallet.setFields(id, { freqOut: ids(t.freqOut).filter((x) => x !== a._id) });
    res.json({ ok: true });
  }));

  app.post('/api/friends/remove', needAcct(async (req, res, a) => {
    const id = String(req.body?.id || '');
    const t = await wallet.get(id);
    await wallet.setFields(a._id, { friends: ids(a.friends).filter((x) => x !== id), freqOut: ids(a.freqOut).filter((x) => x !== id) });
    if (t) await wallet.setFields(id, { friends: ids(t.friends).filter((x) => x !== a._id), freqIn: ids(t.freqIn).filter((x) => x !== a._id) });
    res.json({ ok: true });
  }));

  // "come watch with me": shows up in the friend's Hoomie (home or room) within half a minute
  const lastInvite = new Map();
  app.post('/api/friends/invite', needAcct(async (req, res, a) => {
    const id = String(req.body?.id || ''), roomId = String(req.body?.roomId || '').slice(0, 20);
    if (!ids(a.friends).includes(id)) return res.status(403).json({ error: 'You can only invite friends' });
    const room = roomExists(roomId);
    if (!room) return res.status(404).json({ error: 'This room has ended' });
    const k = a._id + '>' + id + '>' + roomId;
    if (Date.now() - (lastInvite.get(k) || 0) < 60000) return res.json({ ok: true, msg: 'Already invited' });
    lastInvite.set(k, Date.now());
    if (lastInvite.size > 5000) lastInvite.clear();
    await notify(id, { type: 'invite', from: card(a), roomId, roomName: room.name || '', key: room.private ? room.key : '' });
    res.json({ ok: true, msg: 'Invite sent' });
  }));

  /* ---------- chats with friends (no room needed) ---------- */
  app.get('/api/dm', needAcct(async (req, res, a) => {
    const fr = ids(a.friends);
    const [friends, last, unread] = await Promise.all([wallet.getMany(fr), wallet.dmLast(a._id, fr), wallet.dmUnread(a._id, fr, a.dmRead || {})]);
    const threads = friends.map((f) => ({ ...card(f), last: last[f._id] ? { text: last[f._id].text, ts: last[f._id].ts, mine: last[f._id].from === a._id } : null, unread: unread[f._id] || 0 }));
    threads.sort((x, y) => (y.last?.ts || 0) - (x.last?.ts || 0) || x.name.localeCompare(y.name));
    res.json({ threads });
  }));
  app.get('/api/dm/:id', needAcct(async (req, res, a) => {
    const id = String(req.params.id);
    if (!ids(a.friends).includes(id)) return res.status(403).json({ error: 'You can chat with friends only' });
    const msgs = await wallet.dmList(a._id, id, Number(req.query.after) || 0, 80);
    if (msgs.length || !(a.dmRead || {})[id]) await wallet.setFields(a._id, { dmRead: { ...(a.dmRead || {}), [id]: Date.now() } });
    const f = await wallet.get(id);
    res.json({ friend: f ? card(f) : null, msgs: msgs.map((m) => ({ id: m._id, mine: m.from === a._id, text: m.text, ts: m.ts })) });
  }));
  const dmRate = new Map();
  app.post('/api/dm/:id', needAcct(async (req, res, a) => {
    const id = String(req.params.id);
    if (!ids(a.friends).includes(id)) return res.status(403).json({ error: 'You can chat with friends only' });
    const text = String(req.body?.text || '').replace(/\s+$/g, '').slice(0, 1000);
    if (!text.trim()) return res.status(400).json({ error: 'Empty message' });
    const now = Date.now(), r = (dmRate.get(a._id) || []).filter((t) => now - t < 10000);
    if (r.length >= 12) return res.status(429).json({ error: 'Slow down a little 🙂' });
    r.push(now); dmRate.set(a._id, r);
    if (dmRate.size > 5000) dmRate.clear();
    const m = await wallet.dmAdd(a._id, id, text);
    await wallet.setFields(a._id, { dmRead: { ...(a.dmRead || {}), [id]: now } });
    res.json({ ok: true, msg: { id: m._id, mine: true, text: m.text, ts: m.ts } });
  }));

  app.post('/api/notifs/read', needAcct(async (req, res, a) => {
    await wallet.setFields(a._id, { notifs: ids(a.notifs).map((n) => ({ ...n, read: true })) });
    res.json({ ok: true });
  }));
};
