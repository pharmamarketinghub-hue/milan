// Hoomie admin: users (tokens, premium, ban) and featured web apps for everyone.
// Only Google-linked accounts whose email is in ADMIN_EMAILS can use /api/admin/*.
const crypto = require('crypto');

module.exports = function admin({ app, wallet, needAcct, wrap }) {
  const ADMINS = String(process.env.ADMIN_EMAILS || 'teamhoomie@gmail.com')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const isAdmin = (a) => !!(a && a.googleSub && a.email && ADMINS.includes(String(a.email).toLowerCase()));
  const needAdmin = (fn) => needAcct(async (req, res, a) => {
    if (!isAdmin(a)) return res.status(403).json({ error: 'Admins only' });
    return fn(req, res, a);
  });

  const view = (u) => u && ({
    id: u._id,
    uname: u.uname || '',
    name: u.pname || u.name || '',
    email: u.email || '',
    google: !!u.googleSub,
    tokens: u.tokens || 0,
    created: u.created || 0,
    lastLogin: u.lastLogin || 0,
    premUntil: u.premAdminUntil || 0,
    banned: !!u.banned,
    pic: u.ppic || '',
    emoji: u.pemoji || '',
  });

  async function findUser(q) {
    q = String(q || '').trim();
    if (!q) return null;
    if (q.startsWith('@')) q = q.slice(1);
    const lower = q.toLowerCase();
    return (await wallet.findBy('uname', lower).catch(() => null))
      || (q.includes('@') ? await wallet.findBy('email', q).catch(() => null) : null)
      || (await wallet.get(q).catch(() => null));
  }

  app.get('/api/admin/me', needAcct(async (req, res, a) => res.json({ admin: isAdmin(a) })));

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

  app.post('/api/admin/ban', needAdmin(async (req, res, me) => {
    const u = await wallet.get(String(req.body?.id || ''));
    if (!u) return res.status(404).json({ error: 'User not found' });
    if (u._id === me._id) return res.status(400).json({ error: 'You cannot block yourself' });
    const banned = !!req.body?.ban;
    await wallet.setFields(u._id, { banned });
    res.json({ user: view({ ...u, banned }) });
  }));

  /* ---------- featured web apps (shown to every user) ---------- */
  let cache = null;
  async function list() {
    if (cache) return cache;
    const v = await wallet.metaGet('webapps').catch(() => null);
    cache = Array.isArray(v?.list) ? v.list : [];
    return cache;
  }
  async function save(l) { cache = l; await wallet.metaSet('webapps', { list: l }); }
  const cleanUrl = (v) => {
    v = String(v || '').trim();
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href.slice(0, 500) : ''; } catch { return ''; }
  };
  const cleanImg = (v) => (typeof v === 'string' && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 180000 ? v : '');
  const pub = (w) => ({ id: w.id, n: w.n, u: w.u, img: w.img ? `/api/webapps/img/${w.id}?v=${w.v || 1}` : '' });

  app.get('/api/webapps', wrap(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ apps: (await list()).filter((w) => !w.hidden).map(pub) });
  }));
  app.get('/api/webapps/img/:id', wrap(async (req, res) => {
    const w = (await list()).find((x) => x.id === req.params.id);
    const m = w && /^data:(image\/[a-z]+);base64,(.+)$/.exec(w.img || '');
    if (!m) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=86400').type(m[1]).send(Buffer.from(m[2], 'base64'));
  }));
  app.get('/api/admin/webapps', needAdmin(async (req, res) => res.json({ apps: (await list()).map((w) => ({ ...pub(w), hidden: !!w.hidden })) })));
  app.post('/api/admin/webapps', needAdmin(async (req, res) => {
    const b = req.body || {};
    const l = [...(await list())];
    if (b.action === 'delete') { await save(l.filter((w) => w.id !== b.id)); return res.json({ ok: true }); }
    if (b.action === 'move') {
      const i = l.findIndex((w) => w.id === b.id), j = i + (b.dir < 0 ? -1 : 1);
      if (i >= 0 && j >= 0 && j < l.length) { [l[i], l[j]] = [l[j], l[i]]; await save(l); }
      return res.json({ ok: true });
    }
    if (b.action === 'hide') { const w = l.find((x) => x.id === b.id); if (w) { w.hidden = !!b.hidden; await save(l); } return res.json({ ok: true }); }
    const n = String(b.n || '').trim().slice(0, 24);
    const u = cleanUrl(b.u);
    if (!n || !u) return res.status(400).json({ error: 'Enter a name and a valid website link' });
    const img = b.img === undefined ? undefined : cleanImg(b.img);
    if (b.img && !img) return res.status(400).json({ error: 'Image is too big or not a picture' });
    const old = b.id && l.find((w) => w.id === b.id);
    if (old) { old.n = n; old.u = u; if (img !== undefined) { old.img = img; old.v = (old.v || 1) + 1; } }
    else { if (l.length >= 40) return res.status(400).json({ error: 'You can have up to 40 web apps' }); l.push({ id: crypto.randomBytes(5).toString('hex'), n, u, img: img || '', v: 1 }); }
    await save(l);
    res.json({ ok: true });
  }));

  return { isAdmin };
};
