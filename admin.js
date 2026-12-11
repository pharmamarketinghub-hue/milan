// Hoomie admin: plans & prices, ads on/off, web apps for everyone, users (search, give/take Pro), payments, live stats.
// Admins = Google accounts whose email is in ADMIN_EMAILS (Render → Environment, comma separated).
const path = require('path');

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
  const admins = () => (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const isAdmin = (a) => !!(a && a.googleSub && a.email && admins().includes(String(a.email).toLowerCase()));
  const needAdmin = (fn) => needAcct(async (req, res, a) => (isAdmin(a) ? fn(req, res, a) : res.status(403).json({ error: 'Admins only' })));

  // load saved settings once at start
  (async () => {
    try {
      const s = await wallet.metaGet('settings');
      if (s) applySettings(s, false);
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
  app.get('/api/admin/me', needAcct(async (req, res, a) => res.json({ admin: isAdmin(a), signedIn: !!a.googleSub, email: a.email || '', setup: admins().length > 0 })));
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
    console.log(`admin ${a.email} set Pro for ${id}: ${days} days`);
    res.json({ ok: true, proUntil: (r.proUntil || 0) > Date.now() ? r.proUntil : null });
  }));

  return { adsOn: () => settings.adsOn, webApps: () => settings.webApps };
};
