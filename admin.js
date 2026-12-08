// Hoomie admin: login, app settings, ads & offers, users, rooms and featured web apps.
// Sign-in: username + password (hash kept in the ADMIN_PASS_HASH env var or changed from the panel).
const crypto = require('crypto');

module.exports = function admin({ app, wallet, needAcct, wrap, getRooms, endRoom }) {
  /* ---------------- auth ---------------- */
  const ADMIN_EMAILS = String(process.env.ADMIN_EMAILS || 'teamhoomie@gmail.com').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const isAdmin = (a) => !!(a && a.googleSub && a.email && ADMIN_EMAILS.includes(String(a.email).toLowerCase()));
  const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
  const scrypt = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
  const makeHash = (pw) => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + scrypt(pw, salt); };
  const checkHash = (pw, h) => {
    const [salt, want] = String(h || '').split(':');
    if (!salt || !want) return false;
    const got = Buffer.from(scrypt(pw, salt), 'hex'), w = Buffer.from(want, 'hex');
    return got.length === w.length && crypto.timingSafeEqual(got, w);
  };
  async function creds() {
    const m = await wallet.metaGet('adminCreds').catch(() => null);
    return { user: (m?.user || process.env.ADMIN_USER || 'sahilvyn').toLowerCase(), hash: m?.hash || process.env.ADMIN_PASS_HASH || '' };
  }
  let sessions = null;
  async function sess() { if (!sessions) sessions = (await wallet.metaGet('adminSessions').catch(() => null)) || {}; return sessions; }
  async function saveSess() { const now = Date.now(); for (const [k, v] of Object.entries(sessions)) if (v < now) delete sessions[k]; await wallet.metaSet('adminSessions', sessions); }
  async function validToken(t) { if (!t || t.length < 20) return false; const s = await sess(); const exp = s[sha(t)]; return !!exp && exp > Date.now(); }
  const tries = new Map(); // ip -> [count, firstAt]
  const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  app.post('/api/admin/login', wrap(async (req, res) => {
    const ip = ipOf(req), now = Date.now();
    const t = tries.get(ip) || [0, now];
    if (now - t[1] > 15 * 60000) { t[0] = 0; t[1] = now; }
    if (t[0] >= 6) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
    const c = await creds();
    const ok = c.hash && String(req.body?.user || '').trim().toLowerCase() === c.user && checkHash(String(req.body?.pass || ''), c.hash);
    if (!ok) { t[0]++; tries.set(ip, t); return res.status(401).json({ error: c.hash ? 'Wrong username or password' : 'Admin password is not set on the server yet' }); }
    tries.delete(ip);
    const token = crypto.randomBytes(32).toString('base64url');
    (await sess())[sha(token)] = now + 30 * 86400000;
    await saveSess();
    res.json({ token, user: c.user });
  }));

  const needAdmin = (fn) => wrap(async (req, res) => {
    const t = String(req.get('x-admin-token') || '');
    if (await validToken(t)) return fn(req, res, { token: t });
    const a = await wallet.auth(req).catch(() => null);
    if (isAdmin(a)) return fn(req, res, { acct: a });
    return res.status(401).json({ error: 'Please log in to the admin panel', login: true });
  });

  app.post('/api/admin/logout', needAdmin(async (req, res, who) => {
    if (who.token) { delete (await sess())[sha(who.token)]; await saveSess(); }
    res.json({ ok: true });
  }));
  app.post('/api/admin/password', needAdmin(async (req, res) => {
    const c = await creds();
    if (!checkHash(String(req.body?.old || ''), c.hash)) return res.status(400).json({ error: 'Current password is wrong' });
    const pw = String(req.body?.pass || '');
    if (pw.length < 8) return res.status(400).json({ error: 'New password needs at least 8 characters' });
    const user = String(req.body?.user || c.user).trim().toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 30) || c.user;
    await wallet.metaSet('adminCreds', { user, hash: makeHash(pw) });
    sessions = {}; await saveSess(); // log out everywhere
    res.json({ ok: true, user });
  }));
  app.get('/api/admin/check', needAdmin(async (req, res) => res.json({ ok: true, user: (await creds()).user })));
  app.get('/api/admin/me', needAcct(async (req, res, a) => res.json({ admin: isAdmin(a) })));

  /* ---------------- app settings ---------------- */
  const DEFAULTS = { tokens: true, rewardAds: true, liveRooms: true, cinema: true, announce: '', announceLink: '' };
  let settings = null;
  async function getSettings() {
    if (!settings) settings = { ...DEFAULTS, ...((await wallet.metaGet('appSettings').catch(() => null)) || {}) };
    return settings;
  }
  app.get('/api/admin/settings', needAdmin(async (req, res) => res.json({ settings: await getSettings() })));
  app.post('/api/admin/settings', needAdmin(async (req, res) => {
    const b = req.body || {}, s = { ...(await getSettings()) };
    for (const k of ['tokens', 'rewardAds', 'liveRooms', 'cinema']) if (typeof b[k] === 'boolean') s[k] = b[k];
    if (typeof b.announce === 'string') s.announce = b.announce.replace(/[<>]/g, '').trim().slice(0, 140);
    if (typeof b.announceLink === 'string') s.announceLink = cleanUrl(b.announceLink, true);
    settings = s; await wallet.metaSet('appSettings', s);
    res.json({ settings: s });
  }));

  /* ---------------- shared helpers ---------------- */
  function cleanUrl(v, allowEmpty) {
    v = String(v || '').trim();
    if (!v) return allowEmpty ? '' : '';
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href.slice(0, 500) : ''; } catch { return ''; }
  }
  const cleanImg = (v, max) => (typeof v === 'string' && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < max ? v : '');
  const sendImg = (res, d) => {
    const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(d || '');
    if (!m) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=86400').type(m[1]).send(Buffer.from(m[2], 'base64'));
  };
  // a small editable list kept in the meta collection (web apps, promos)
  function store(key, max, imgMax) {
    let cache = null;
    const all = async () => { if (!cache) { const v = await wallet.metaGet(key).catch(() => null); cache = Array.isArray(v?.list) ? v.list : []; } return cache; };
    const save = async (l) => { cache = l; await wallet.metaSet(key, { list: l }); };
    async function edit(b, fields) {
      const l = [...(await all())];
      if (b.action === 'delete') return save(l.filter((w) => w.id !== b.id));
      if (b.action === 'move') { const i = l.findIndex((w) => w.id === b.id), j = i + (b.dir < 0 ? -1 : 1); if (i >= 0 && j >= 0 && j < l.length) { [l[i], l[j]] = [l[j], l[i]]; await save(l); } return; }
      if (b.action === 'hide') { const w = l.find((x) => x.id === b.id); if (w) { w.hidden = !!b.hidden; await save(l); } return; }
      const img = b.img === undefined ? undefined : cleanImg(b.img, imgMax);
      if (b.img && !img) throw new Error('Image is too big or not a picture');
      const old = b.id && l.find((w) => w.id === b.id);
      if (old) { Object.assign(old, fields); if (img !== undefined) { old.img = img; old.v = (old.v || 1) + 1; } }
      else { if (l.length >= max) throw new Error(`You can have up to ${max}`); l.push({ id: crypto.randomBytes(5).toString('hex'), ...fields, img: img || '', v: 1 }); }
      await save(l);
    }
    return { all, edit };
  }

  /* ---------------- featured web apps ---------------- */
  const webapps = store('webapps', 40, 180000);
  const pubApp = (w) => ({ id: w.id, n: w.n, u: w.u, img: w.img ? `/api/webapps/img/${w.id}?v=${w.v || 1}` : '' });
  app.get('/api/webapps', wrap(async (req, res) => { res.set('Cache-Control', 'public, max-age=60'); res.json({ apps: (await webapps.all()).filter((w) => !w.hidden).map(pubApp) }); }));
  app.get('/api/webapps/img/:id', wrap(async (req, res) => sendImg(res, (await webapps.all()).find((x) => x.id === req.params.id)?.img)));
  app.get('/api/admin/webapps', needAdmin(async (req, res) => res.json({ apps: (await webapps.all()).map((w) => ({ ...pubApp(w), hidden: !!w.hidden })) })));
  app.post('/api/admin/webapps', needAdmin(async (req, res) => {
    const b = req.body || {};
    try {
      if (!b.action) { const n = String(b.n || '').trim().slice(0, 24), u = cleanUrl(b.u); if (!n || !u) return res.status(400).json({ error: 'Enter a name and a valid website link' }); await webapps.edit(b, { n, u }); }
      else await webapps.edit(b);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  }));

  /* ---------------- promos: banner ads and offer slides ---------------- */
  const promos = store('promos', 30, 240000);
  const PLACES = ['hero', 'banner'];
  const pubPromo = (p) => ({ id: p.id, title: p.title, sub: p.sub, link: p.link, place: p.place, img: p.img ? `/api/promos/img/${p.id}?v=${p.v || 1}` : '' });
  app.get('/api/promos/img/:id', wrap(async (req, res) => sendImg(res, (await promos.all()).find((x) => x.id === req.params.id)?.img)));
  app.get('/api/admin/promos', needAdmin(async (req, res) => res.json({ promos: (await promos.all()).map((p) => ({ ...pubPromo(p), hidden: !!p.hidden })) })));
  app.post('/api/admin/promos', needAdmin(async (req, res) => {
    const b = req.body || {};
    try {
      if (!b.action) {
        const title = String(b.title || '').replace(/[<>]/g, '').trim().slice(0, 60);
        const sub = String(b.sub || '').replace(/[<>]/g, '').trim().slice(0, 100);
        const link = cleanUrl(b.link, true);
        const place = PLACES.includes(b.place) ? b.place : 'banner';
        if (!title && !b.img && !b.id) return res.status(400).json({ error: 'Add a title or an image' });
        await promos.edit(b, { title, sub, link, place });
      } else await promos.edit(b);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  }));

  // everything the app needs at start (public)
  app.get('/api/app-config', wrap(async (req, res) => {
    const s = await getSettings();
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ tokens: s.tokens, rewardAds: s.rewardAds, liveRooms: s.liveRooms, cinema: s.cinema !== false, announce: s.announce, announceLink: s.announceLink, promos: (await promos.all()).filter((p) => !p.hidden).map(pubPromo) });
  }));

  /* ---------------- dashboard & rooms ---------------- */
  app.get('/api/admin/stats', needAdmin(async (req, res) => {
    const list = [...getRooms().values()];
    const online = list.reduce((n, r) => n + (r.users?.size || 0), 0);
    res.json({
      users: await wallet.countAccts().catch(() => 0),
      rooms: list.length, online, live: list.filter((r) => r.listed).length,
      list: list.sort((a, b) => (b.users?.size || 0) - (a.users?.size || 0)).slice(0, 100).map((r) => ({
        id: r.id, name: r.name || 'Watch Party', people: r.users?.size || 0, live: !!r.listed, private: !!r.private,
        prem: !!r.prem, expiresAt: r.expiresAt || 0, what: r.media?.title || r.media?.kind || '',
      })),
    });
  }));
  app.post('/api/admin/room/end', needAdmin(async (req, res) => {
    const ok = endRoom(String(req.body?.id || ''), 'This room was closed by Hoomie');
    res.json({ ok });
  }));

  /* ---------------- users ---------------- */
  const view = (u) => u && ({
    id: u._id, uname: u.uname || '', name: u.pname || u.name || '', email: u.email || '', google: !!u.googleSub,
    tokens: u.tokens || 0, created: u.created || 0, lastLogin: u.lastLogin || 0, premUntil: u.premAdminUntil || 0,
    banned: !!u.banned, pic: u.ppic || '', emoji: u.pemoji || '',
  });
  async function findUser(q) {
    q = String(q || '').trim();
    if (!q) return null;
    if (q.startsWith('@')) q = q.slice(1);
    return (await wallet.findBy('uname', q.toLowerCase()).catch(() => null))
      || (q.includes('@') ? await wallet.findBy('email', q).catch(() => null) || await wallet.findBy('email', q.toLowerCase()).catch(() => null) : null)
      || (await wallet.get(q).catch(() => null));
  }
  app.get('/api/admin/user', needAdmin(async (req, res) => {
    const u = await findUser(req.query.q);
    if (!u) return res.status(404).json({ error: 'No user found. Try @username, Gmail or account ID.' });
    res.json({ user: view(u) });
  }));
  app.post('/api/admin/tokens', needAdmin(async (req, res) => {
    const u = await wallet.get(String(req.body?.id || ''));
    if (!u) return res.status(404).json({ error: 'User not found' });
    const delta = Math.trunc(Number(req.body?.delta) || 0);
    if (!delta || Math.abs(delta) > 100000) return res.status(400).json({ error: 'Enter a number of tokens' });
    const tokens = Math.max(0, (u.tokens || 0) + delta);
    await wallet.setFields(u._id, { tokens });
    res.json({ user: view({ ...u, tokens }) });
  }));
  app.post('/api/admin/premium', needAdmin(async (req, res) => {
    const u = await wallet.get(String(req.body?.id || ''));
    if (!u) return res.status(404).json({ error: 'User not found' });
    const days = Math.max(0, Math.min(3650, Math.trunc(Number(req.body?.days) || 0)));
    const premAdminUntil = days ? Math.max(Date.now(), u.premAdminUntil || 0) + days * 86400000 : 0;
    await wallet.setFields(u._id, { premAdminUntil });
    res.json({ user: view({ ...u, premAdminUntil }) });
  }));
  app.post('/api/admin/ban', needAdmin(async (req, res) => {
    const u = await wallet.get(String(req.body?.id || ''));
    if (!u) return res.status(404).json({ error: 'User not found' });
    const banned = !!req.body?.ban;
    await wallet.setFields(u._id, { banned });
    res.json({ user: view({ ...u, banned }) });
  }));

  return { isAdmin, getSettings };
};
