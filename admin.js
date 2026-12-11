// Hoomie admin (hoomie.in/admin): plans & prices, ads on/off, web apps for everyone, users (search, give/take Pro), payments, live stats.
// Sign-in: username + password. The username is ADMIN_USER (default "sahilvyn"); the password is kept only as a
// salted scrypt hash – in ADMIN_PASS_HASH (Render → Environment) or, once changed from the panel, in the settings store.
const path = require('path');
const crypto = require('crypto');
const scrypt = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
const makeHash = (pw) => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + scrypt(pw, salt); };
const checkHash = (pw, stored) => {
  const [salt, want] = String(stored || '').split(':');
  if (!salt || !want || want.length !== 64) return false;
  const got = Buffer.from(scrypt(pw, salt), 'hex'), w = Buffer.from(want, 'hex');
  return got.length === w.length && crypto.timingSafeEqual(got, w);
};

const DEFAULT_APPS = [
  { id: 'yt', name: 'YouTube', url: 'https://www.youtube.com' },
  { id: 'cricbuzz', name: 'Cricbuzz', url: 'https://www.cricbuzz.com' },
];

function normUrl(u) {
  u = String(u || '').trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol) || !/\./.test(x.hostname) || x.hostname.length > 100) return null;
    if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(x.hostname)) return null;
    return x.href.slice(0, 300);
  } catch { return null; }
}
const nameFromUrl = (u) => { try { const h = new URL(u).hostname.replace(/^www\.|^m\./, ''); const n = h.split('.')[0]; return n.charAt(0).toUpperCase() + n.slice(1); } catch { return 'Web app'; } };
const cleanApp = (x, i) => { const url = normUrl(x?.url); if (!url) return null; return { id: String(x.id || 'a' + Date.now().toString(36) + i).replace(/[^\w-]/g, '').slice(0, 24) || 'a' + i, name: String(x.name || nameFromUrl(url)).trim().slice(0, 24) || nameFromUrl(url), url }; };

module.exports = function setupAdmin({ app, wallet, needAcct, wrap, rooms, io }) {
  const settings = { webApps: DEFAULT_APPS, adsOn: true };
  /* ---------- username + password sign-in, kept in a signed HttpOnly cookie for 12 hours ---------- */
  const ADMIN_USER = () => (process.env.ADMIN_USER || 'sahilvyn').trim().toLowerCase();
  let passHash = null; // from the settings store once changed in the panel
  const currentHash = () => passHash || process.env.ADMIN_PASS_HASH || '';
  const COOKIE = 'hm_adm', TTL = 12 * 3600000;
  const sign = (exp) => crypto.createHmac('sha256', 'hoomie-admin|' + currentHash()).update('adm|' + exp).digest('hex');
  const tokenOk = (t) => {
    const [exp, sig] = String(t || '').split('.');
    if (!currentHash() || !exp || !sig || Number(exp) < Date.now()) return false;
    const want = sign(exp);
    return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
  };
  const cookieOf = (req) => (String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '=')) || '').slice(COOKIE.length + 1);
  const isAdminReq = (req) => tokenOk(decodeURIComponent(cookieOf(req)));
  const setCookie = (res, val, maxAge) => res.set('Set-Cookie', `${COOKIE}=${encodeURIComponent(val)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.floor(maxAge / 1000)}`);
  const needAdmin = (fn) => wrap(async (req, res) => (isAdminReq(req) ? fn(req, res, { email: 'admin' }) : res.status(401).json({ error: 'Please sign in again', login: true })));
  const fails = new Map(); // ip -> [times]
  const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  app.post('/api/admin/login', wrap(async (req, res) => {
    const ip = ipOf(req), now = Date.now();
    const f = (fails.get(ip) || []).filter((t) => now - t < 15 * 60000);
    if (f.length >= 8) return res.status(429).json({ error: 'Too many wrong tries – wait 15 minutes' });
    const user = String(req.body?.user || '').trim().toLowerCase(), pass = String(req.body?.pass || '');
    if (!currentHash()) return res.status(503).json({ error: 'Admin password is not set up on the server yet (ADMIN_PASS_HASH)' });
    if (user !== ADMIN_USER() || !checkHash(pass, currentHash())) {
      f.push(now); fails.set(ip, f); if (fails.size > 5000) fails.clear();
      await new Promise((r) => setTimeout(r, 600));
      return res.status(401).json({ error: 'Wrong username or password' });
    }
    fails.delete(ip);
    const exp = now + TTL;
    setCookie(res, exp + '.' + sign(exp), TTL);
    console.log('admin signed in from', ip);
    res.json({ ok: true });
  }));
  app.post('/api/admin/logout', (req, res) => { setCookie(res, '', 0); res.json({ ok: true }); });
  app.post('/api/admin/password', needAdmin(async (req, res) => {
    const { old, pass } = req.body || {};
    if (!checkHash(String(old || ''), currentHash())) return res.status(400).json({ error: 'Current password is wrong' });
    if (String(pass || '').length < 8) return res.status(400).json({ error: 'New password: at least 8 characters' });
    passHash = makeHash(pass);
    await wallet.metaSet('adminPass', passHash);
    const exp = Date.now() + TTL;
    setCookie(res, exp + '.' + sign(exp), TTL); // the old sessions stop working, this one stays signed in
    res.json({ ok: true });
  }));

  // load saved settings once at start
  (async () => {
    try {
      const s = await wallet.metaGet('settings');
      if (s) applySettings(s, false);
      passHash = (await wallet.metaGet('adminPass')) || null;
    } catch (e) { console.error('settings load', e.message); }
  })();
  function applySettings(s, strict = true) {
    const num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : (strict && v !== undefined ? NaN : d); };
    const p = s.plan || {};
    const next = {
      proPrice: num(p.proPrice, 1, 100000, wallet.plan.proPrice),
      proDays: num(p.proDays, 1, 3650, wallet.plan.proDays),
      freeRoomsPerDay: num(p.freeRoomsPerDay, 0, 100, wallet.plan.freeRoomsPerDay),
      freeMaxPeople: num(p.freeMaxPeople, 2, 12, wallet.plan.freeMaxPeople),
    };
    if (Object.values(next).some((v) => Number.isNaN(v))) throw new Error('Check the plan numbers (price 1+, days 1+, free people 2–12)');
    Object.assign(wallet.plan, next);
    if (Array.isArray(s.webApps)) settings.webApps = s.webApps.map(cleanApp).filter(Boolean).slice(0, 40);
    if (typeof s.adsOn === 'boolean') settings.adsOn = s.adsOn;
  }
  const snapshot = () => ({ plan: { ...wallet.plan }, webApps: settings.webApps, adsOn: settings.adsOn });

  /* ---------- public ---------- */
  app.get('/api/webapps', needAcct(async (req, res, a) => res.json({ global: settings.webApps, mine: (a.webapps || []).slice(0, 20) })));
  app.post('/api/webapps', needAcct(async (req, res, a) => {
    const url = normUrl(req.body?.url);
    if (!url) return res.status(400).json({ error: 'Paste a website link, e.g. hotstar.com' });
    const mine = (a.webapps || []).filter((x) => x.url !== url);
    if (mine.length >= 20) return res.status(400).json({ error: 'You can keep 20 web apps – remove one first' });
    const item = cleanApp({ id: 'm' + Date.now().toString(36), name: req.body?.name, url }, 0);
    await wallet.setFields(a._id, { webapps: [...mine, item] });
    res.json({ ok: true, app: item });
  }));
  app.post('/api/webapps/remove', needAcct(async (req, res, a) => {
    await wallet.setFields(a._id, { webapps: (a.webapps || []).filter((x) => x.id !== req.body?.id) });
    res.json({ ok: true });
  }));

  /* ---------- admin ---------- */
  app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
  app.get('/api/admin/me', (req, res) => res.json({ admin: isAdminReq(req), setup: !!currentHash() }));
  app.get('/api/admin/overview', needAdmin(async (req, res) => {
    const live = [...rooms.values()];
    res.json({
      stats: await wallet.stats(),
      live: { rooms: live.filter((r) => r.users.size).length, people: live.reduce((n, r) => n + r.users.size, 0), proRooms: live.filter((r) => r.pro && r.users.size).length, online: io.engine.clientsCount },
      payments: await wallet.recentPayments(25),
      payOn: !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      settings: snapshot(),
    });
  }));
  app.post('/api/admin/settings', needAdmin(async (req, res) => {
    try { applySettings(req.body || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
    await wallet.metaSet('settings', snapshot());
    res.json({ ok: true, settings: snapshot() });
  }));
  app.get('/api/admin/users', needAdmin(async (req, res) => {
    const list = await wallet.search(req.query.q, 40);
    res.json({ users: list.map((u) => ({ id: u._id, name: u.pname || u.name || '', uname: u.uname || '', email: u.email || '', created: u.created || 0, proUntil: (u.proUntil || 0) > Date.now() ? u.proUntil : null, friends: (u.friends || []).length, paid: (u.payments || []).filter((p) => !/^admin/.test(p.id)).length })) });
  }));
  app.post('/api/admin/users/pro', needAdmin(async (req, res, a) => {
    const id = String(req.body?.id || ''), days = Math.round(Number(req.body?.days));
    const u = await wallet.get(id);
    if (!u) return res.status(404).json({ error: 'User not found' });
    if (days > 0 && days <= 3650) await wallet.grantPro(id, 'admin_' + Date.now(), days, 0);
    else if (days === 0) await wallet.setFields(id, { proUntil: 0 });
    else return res.status(400).json({ error: 'Days: 1–3650, or 0 to remove Pro' });
    const r = await wallet.get(id);
    console.log(`admin set Pro for ${id}: ${days} days`);
    res.json({ ok: true, proUntil: (r.proUntil || 0) > Date.now() ? r.proUntil : null });
  }));

  return { adsOn: () => settings.adsOn, webApps: () => settings.webApps };
};
