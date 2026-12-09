'use strict';
/*
 * Hoomie - watch-together server
 * - Rooms (in memory), synced media state, queue, chat, reactions
 * - WebRTC signaling relay (voice / video / screen share / file stream)
 * - Optional: YouTube search (YT_API_KEY), TURN (Cloudflare or static)
 */
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { GAMES, lobbyJoin, lobbyLeave, PREMIUM_TALK, puzzleImage } = require('./games');
const wallet = require('./wallet');

const PORT = process.env.PORT || 3000;
const MAX_USERS = Number(process.env.MAX_USERS) || 12;
const PREMIUM_USERS = 25, PREMIUM_HOURS = 24;
const ROOM_THEMES = ['classic', 'diwali', 'holi', 'valentine', 'night'];
const ROOM_RE = /^[a-z0-9-]{3,32}$/;

const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000, maxHttpBufferSize: 8e5 });

app.disable('x-powered-by');
const jsonSmall = express.json({ limit: '20kb' }), jsonBig = express.json({ limit: '250kb' });
// only the admin web-app editor sends pictures; everything else stays small
app.use((req, res, next) => (req.path === '/api/admin/webapps' || req.path === '/api/admin/promos' ? jsonBig : jsonSmall)(req, res, next));
app.set('trust proxy', 1);
// Behind Cloudflare -> Render the real visitor IP is in CF-Connecting-IP (req.ip would be a Cloudflare edge)
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN', 'Strict-Transport-Security': 'max-age=15552000' });
  next();
});
const clientIp = (req) => String(req.get('cf-connecting-ip') || req.ip || '').trim();
/* ---------- two faces on one server: website (hoomie.in) and web app (app.hoomie.in) ---------- */
const SITE_HOSTS = (process.env.SITE_HOSTS || 'hoomie.in,www.hoomie.in,site.localhost').split(',').map((h) => h.trim());
const hostOf = (req) => String(req.headers.host || '').split(':')[0].toLowerCase();
const isSite = (req) => SITE_HOSTS.includes(hostOf(req));
const appOrigin = (req) => {
  if (process.env.APP_ORIGIN) return process.env.APP_ORIGIN;
  const h = hostOf(req), port = String(req.headers.host || '').split(':')[1];
  if (h.endsWith('localhost')) return `http://app.localhost${port ? ':' + port : ''}`;
  return 'https://app.' + h.replace(/^www\./, '');
};
const SITE_DIR = path.join(__dirname, 'site');
const sitePages = { '/': 'index.html', '/download': 'download.html', '/privacy': 'privacy.html', '/terms': 'terms.html', '/contact': 'contact.html', '/about': 'index.html' };
const fsP = require('fs');
function renderSite(file, req) {
  let html = fsP.readFileSync(path.join(SITE_DIR, file), 'utf8');
  const client = process.env.ADSENSE_CLIENT || '';
  html = html
    .replace(/{{APP}}/g, appOrigin(req))
    .replace(/{{ADSENSE_HEAD}}/g, client ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${client}" crossorigin="anonymous"></script><meta name="google-adsense-account" content="${client}">` : '')
    .replace(/{{ADSENSE_CLIENT}}/g, client)
    .replace(/{{AD_SLOT_1}}/g, process.env.ADSENSE_SLOT_1 || '')
    .replace(/{{AD_SLOT_2}}/g, process.env.ADSENSE_SLOT_2 || '')
    .replace(/{{YEAR}}/g, String(new Date().getFullYear()));
  return html;
}
/* ---------- Google sign-in (OpenID Connect, id_token via form_post – no client secret needed) ---------- */
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '47346132235-j8g25191s5oqb7l9pavk2o906viku1rb.apps.googleusercontent.com'; // public id, not a secret
const gPending = new Map(); // state -> {guest, app, ret, nonce, at}
const gCodes = new Map(); // one-time login code -> {id, secret, at}
setInterval(() => { const t = Date.now() - 15 * 60000; for (const m of [gPending, gCodes]) for (const [k, v] of m) if (v.at < t) m.delete(k); }, 60000).unref();
const rnd = (n = 18) => require('crypto').randomBytes(n).toString('base64url');
const appBase = (req) => process.env.APP_ORIGIN || (isSite(req) ? appOrigin(req) : `${req.protocol}://${req.get('host')}`);
app.get('/api/auth/config', (req, res) => res.json({ google: !!GOOGLE_CLIENT_ID }));
// 1) the page asks for a login ticket (sends its guest account so tokens carry over)
app.post('/api/auth/google/begin', async (req, res) => {
  if (!GOOGLE_CLIENT_ID) return res.status(503).json({ error: 'Google login is not set up yet' });
  const guest = await wallet.auth(req).catch(() => null);
  const state = rnd();
  // only same-site paths ('/x'), never '//host' or '/\host' (those would send the login code to another site)
  const r0 = String(req.body?.ret || '/');
  const ret = /^\/(?![\/\\])[^\s]*$/.test(r0) ? r0.slice(0, 300) : '/';
  gPending.set(state, { guest: guest?._id || null, app: !!req.body?.app, ret, nonce: rnd(), at: Date.now() });
  // the app opens this on the main domain so it leaves the WebView (Google blocks sign-in inside WebViews)
  const site = (process.env.SITE_ORIGIN || appBase(req).replace('://app.', '://'));
  res.json({ url: `${req.body?.app ? site : appBase(req)}/auth/google/go?state=${state}` });
});
// 2) bounce to Google
app.get('/auth/google/go', (req, res) => {
  const p = gPending.get(String(req.query.state || ''));
  if (!p) return res.status(400).send('Login link expired. Please go back and tap "Continue with Google" again.');
  const redirect = (process.env.APP_ORIGIN || appOrigin(req).replace(/^http:\/\/app\.localhost/, 'http://app.localhost')) + '/auth/google/callback';
  const q = new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, redirect_uri: isSite(req) ? redirect : `${appBase(req)}/auth/google/callback`, response_type: 'id_token', response_mode: 'form_post', scope: 'openid email profile', nonce: p.nonce, state: req.query.state, prompt: 'select_account' });
  res.redirect(302, 'https://accounts.google.com/o/oauth2/v2/auth?' + q);
});
// 3) Google posts the signed id_token back here
app.post('/auth/google/callback', express.urlencoded({ extended: false, limit: '20kb' }), async (req, res) => {
  const fail = (msg) => res.status(400).type('html').send(`<meta name="viewport" content="width=device-width"><body style="background:#050506;color:#fff;font-family:sans-serif;padding:30px"><h3>Login failed</h3><p>${msg}</p><a style="color:#ff2d3a" href="/">Back to Hoomie</a></body>`);
  try {
    const p = gPending.get(String(req.body?.state || ''));
    if (!p) return fail('This login link expired. Please try again.');
    gPending.delete(req.body.state);
    if (req.body.error) return fail('Google said: ' + String(req.body.error).replace(/[<>]/g, ''));
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(String(req.body.id_token || '')), { signal: AbortSignal.timeout(8000) });
    const g = await r.json();
    if (!r.ok || g.aud !== GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(g.iss) || g.nonce !== p.nonce || Number(g.exp) * 1000 < Date.now()) return fail('Could not verify your Google account.');
    const login = await wallet.googleLogin(g, p.guest);
    const code = rnd(24);
    gCodes.set(code, { id: login.id, secret: login.secret, at: Date.now() });
    if (p.app) {
      const deep = `intent://auth?code=${code}#Intent;scheme=hoomie;package=com.hoomie.app;S.browser_fallback_url=${encodeURIComponent(appBase(req) + '/?login=' + code)};end`;
      return res.type('html').send(`<meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#050506;color:#fff;font-family:sans-serif;text-align:center;padding:40px 20px"><h2>✅ Signed in</h2><p>Returning to the Hoomie app…</p><p><a href="${deep}" style="display:inline-block;background:#e50914;color:#fff;padding:14px 26px;border-radius:30px;text-decoration:none;font-weight:700">Open Hoomie app</a></p><script>location.href=${JSON.stringify(deep)}</script></body>`);
    }
    res.redirect(302, p.ret + (p.ret.includes('?') ? '&' : '?') + 'login=' + code);
  } catch (e) { console.error('google login', e); fail('Something went wrong. Please try again.'); }
});
// 4) the page swaps the one-time code for its device key
app.post('/api/auth/claim', async (req, res) => {
  const c = gCodes.get(String(req.body?.code || ''));
  if (!c) return res.status(400).json({ error: 'Login expired, please try again' });
  gCodes.delete(req.body.code);
  res.json({ id: c.id, secret: c.secret });
});

// Only the website (hoomie.in) should appear in Google; the web app and onrender host stay out of search
app.use((req, res, next) => {
  if (isSite(req)) return next();
  if (req.path === '/robots.txt') return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});
app.use((req, res, next) => {
  if (!isSite(req)) return next();
  if (req.method !== 'GET') return next();
  // the Android app (older builds point at the main domain) always goes to the web app
  if (/com\.hoomie\.app/.test(String(req.get('x-requested-with') || '')) && !req.path.startsWith('/site/')) return res.redirect(302, appOrigin(req) + req.originalUrl);
  if (req.path === '/ads.txt' || req.path === '/app-ads.txt') {
    const c = (process.env.ADSENSE_CLIENT || '').replace(/^ca-/, '');
    return res.type('text/plain').send(c ? `google.com, ${c}, DIRECT, f08c47fec0942fa0\n` : '');
  }
  if (req.path === '/robots.txt') return res.type('text/plain').send('User-agent: *\nAllow: /\nSitemap: https://hoomie.in/sitemap.xml\n');
  if (req.path === '/sitemap.xml') return res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'download', 'blog', ...(fsP.existsSync(path.join(SITE_DIR, 'blog')) ? fsP.readdirSync(path.join(SITE_DIR, 'blog')).filter((f) => f.endsWith('.html') && f !== 'index.html').map((f) => 'blog/' + f.slice(0, -5)) : []), 'privacy', 'terms', 'contact'].map((p) => `<url><loc>https://hoomie.in/${p}</loc></url>`).join('')}</urlset>`);
  if (req.path === '/apk') return res.redirect(302, APK_URL);
  if (req.path === '/app') return res.redirect(302, '/download');
  if (req.path === '/open') return res.redirect(302, appOrigin(req) + '/');
  // old shared room links on the main domain keep working
  if (req.path.startsWith('/r/')) return res.redirect(301, appOrigin(req) + req.originalUrl);
  if (req.path === '/blog' || req.path === '/blog/') return res.type('html').send(renderSite('blog/index.html', req));
  const bm = req.path.match(/^\/blog\/([a-z0-9-]+)\/?$/);
  if (bm && fsP.existsSync(path.join(SITE_DIR, 'blog', bm[1] + '.html'))) return res.type('html').send(renderSite('blog/' + bm[1] + '.html', req));
  const page = sitePages[req.path.replace(/\/$/, '') || '/'];
  if (page) return res.type('html').send(renderSite(page, req));
  if (req.path.startsWith('/site/')) return res.sendFile(path.join(SITE_DIR, req.path.slice(6)), (e) => e && next());
  next();
});
app.use('/site', express.static(SITE_DIR));
app.use('/art', express.static(path.join(__dirname, 'public', 'art'), { maxAge: '30d', immutable: true }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

/* ---------------- ICE / TURN ---------------- */
let cfIce = null;
let cfIceExpires = 0;

let meteredIce = null, meteredIceExpires = 0;
async function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];

  // Cloudflare Realtime TURN (free tier) - short-lived credentials generated server side
  const keyId = process.env.CF_TURN_KEY_ID;
  const token = process.env.CF_TURN_API_TOKEN;
  if (keyId && token) {
    if (!cfIce || Date.now() > cfIceExpires) {
      try {
        const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86400 }),
          signal: AbortSignal.timeout(5000),
        });
        if (r.ok) {
          const j = await r.json();
          const arr = Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
          // Browsers block port 53, drop those URLs
          cfIce = arr.filter(Boolean).map((s) => ({
            ...s,
            urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)),
          }));
          cfIceExpires = Date.now() + 12 * 3600 * 1000;
        } else {
          console.warn('Cloudflare TURN error', r.status);
        }
      } catch (e) {
        console.warn('Cloudflare TURN fetch failed', e.message);
      }
    }
    if (cfIce) list.push(...cfIce);
  }

  // Metered / Open Relay free TURN (20 GB a month, no card): fetch iceServers with the app's API key
  if (process.env.METERED_APP && process.env.METERED_API_KEY) {
    if (!meteredIce || Date.now() > meteredIceExpires) {
      try {
        const r = await fetch(`https://${process.env.METERED_APP}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`, { signal: AbortSignal.timeout(5000) });
        if (r.ok) {
          const arr = await r.json();
          meteredIce = (Array.isArray(arr) ? arr : []).filter((s) => s && s.urls && s.username);
          meteredIceExpires = Date.now() + 6 * 3600 * 1000;
        } else console.warn('Metered TURN error', r.status);
      } catch (e) { console.warn('Metered TURN fetch failed', e.message); }
    }
    if (meteredIce) list.push(...meteredIce);
  }

  // Own coturn with use-auth-secret: short-lived credentials (TURN REST API)
  if (process.env.TURN_URLS && process.env.TURN_SECRET) {
    const username = Math.floor(Date.now() / 1000 + 24 * 3600) + ':hoomie';
    const credential = crypto.createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
    list.push({ urls: process.env.TURN_URLS.split(',').map((s) => s.trim()).filter(Boolean), username, credential });
  } else if (process.env.TURN_URLS) {
    // Any static TURN (e.g. metered.ca)
    list.push({
      urls: process.env.TURN_URLS.split(',').map((s) => s.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || '',
    });
  }
  return list;
}

// Render free plan sleeps after 15 idle minutes: knock on our own public door every 10 minutes
if (process.env.RENDER && process.env.KEEPALIVE !== 'off') {
  const KA_URL = (process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL || 'https://app.hoomie.in') + '/health';
  setInterval(() => { fetch(KA_URL, { signal: AbortSignal.timeout(15000) }).catch(() => {}); }, 10 * 60 * 1000).unref();
}

/* ---------------- HTTP API ---------------- */
app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size, store: wallet.storeKind() }));

app.get('/api/config', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ iceServers: await iceServers(), search: !!process.env.YT_API_KEY, maxUsers: MAX_USERS, vbrowser: !!process.env.HB_API_KEY });
});

/* ---------- wallet: accounts, tokens, rewarded ads ---------- */
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: 'Server error, please try again' }); });
const needAcct = (fn) => wrap(async (req, res) => {
  const a = await wallet.auth(req);
  if (!a) return res.status(401).json({ error: 'Please sign in again', relogin: true });
  if (a.banned && !req.path.startsWith('/api/me')) return res.status(403).json({ error: 'This account has been blocked. Contact teamhoomie@gmail.com', banned: true });
  return fn(req, res, a);
});
app.post('/api/account', wrap(async (req, res) => {
  const r = await wallet.create(clientIp(req));
  if (r.error) return res.status(429).json(r);
  res.json(r);
}));
// small per-account settings that should follow the user to every device (next-meet date)
app.post('/api/prefs', needAcct(async (req, res, a) => {
  const meet = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.meet || '')) ? req.body.meet : '';
  await wallet.setPrefs(a._id, { meet });
  res.json({ ok: true, meet });
}));
const premium = require('./premium')({ app, wallet, needAcct });
const adminApi = require('./admin')({
  app, wallet, needAcct, wrap,
  getRooms: () => rooms,
  endRoom: (id, reason) => {
    const r = rooms.get(id); if (!r) return false;
    io.to(r.id).emit('room:ended', { reason }); io.in(r.id).disconnectSockets(true);
    vbKill(r); rooms.delete(r.id); wallet.dropRoom(r.id).catch(() => {});
    return true;
  },
});
// the admin panel lives on its own link
app.get(['/hoomie-admin', '/hoomie-admin/'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get(['/admin', '/admin.html'], (req, res) => res.redirect(302, '/hoomie-admin'));
const social = require('./social')({ app, io, wallet, needAcct, wrap, cleanName: (n) => cleanName(n) });
// Profile shown in rooms (name, emoji avatar, colour, short bio) – follows the account to every device
const AV_COLORS = ['#e50914', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#64748b', '#f5f5f4'];
const cleanEmoji = (e) => { const g = [...new Intl.Segmenter().segment(String(e || '').replace(/[<>"'`&\\\s]/g, ''))][0]?.segment || ''; return g.length <= 16 ? g : ''; };
const cleanColor = (c) => (AV_COLORS.includes(String(c)) ? String(c) : '');
const AV_PICS = Array.from({ length: 18 }, (_, i) => 'p' + (i + 1));
const cleanPic = (p) => (AV_PICS.includes(String(p)) ? String(p) : '');
app.post('/api/profile', needAcct(async (req, res, a) => {
  const b = req.body || {};
  const f = {
    pname: String(b.name || '').trim() ? cleanName(b.name) : '',
    pemoji: cleanEmoji(b.emoji),
    pcolor: cleanColor(b.color),
    ppic: cleanPic(b.pic),
    pbio: String(b.bio || '').replace(/[<>`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80),
  };
  await wallet.setPrefs(a._id, f);
  res.json({ ok: true, profile: { name: f.pname, emoji: f.pemoji, color: f.pcolor, pic: f.ppic, bio: f.pbio } });
}));
// Delete this account (tokens, Google link, profile) – the person asked for it in Settings
app.post('/api/account/delete', needAcct(async (req, res, a) => {
  await wallet.removeAcct(a._id);
  res.json({ ok: true });
}));
app.get('/api/me', needAcct(async (req, res, a) => { res.set('Cache-Control', 'no-store'); res.json({ ...wallet.publicAcct(a), premium: await premium.status(a), admin: adminApi.isAdmin(a), banned: !!a.banned }); }));
app.post('/api/ad/start', needAcct(async (req, res, a) => ((await adminApi.getSettings()).rewardAds ? res.json(await wallet.adStart(a)) : res.status(403).json({ error: 'Earning tokens with ads is paused right now' }))));
app.post('/api/ad/claim', needAcct(async (req, res, a) => res.json(await wallet.adClaim(a, req.body?.nonce))));
app.get('/api/ads-config', (req, res) => res.json({
  // Real Hoomie rewarded unit (AdMob app ca-app-pub-9915036948632001~4415002003).
  // Builds before 25 still carry Google's TEST app id, so they keep using the test unit.
  admobRewarded: process.env.ADMOB_REWARDED_ID || 'ca-app-pub-9915036948632001/3881357379',
  admobTesting: false,
  admobTestUnit: 'ca-app-pub-3940256099942544/5224354917',
  admobMinBuild: 25,
  adsenseClient: process.env.ADSENSE_CLIENT || null,
}));

// Extend a running room by another block of hours
app.post('/api/rooms/:id/extend', needAcct(async (req, res, a) => {
  const r = await getRoom(String(req.params.id).toLowerCase());
  if (!r) return res.status(404).json({ error: 'This room has ended' });
  const prem = await premium.isPremium(a);
  const free = prem || !(await adminApi.getSettings()).tokens; // admin can switch tokens off: rooms are free
  const pay = free ? { ok: true, tokens: a.tokens } : await wallet.spend(a, wallet.ROOM_COST);
  if (pay.error) return res.status(402).json(pay);
  const hrs = prem ? PREMIUM_HOURS : wallet.ROOM_HOURS;
  r.expiresAt = Math.max(r.expiresAt || Date.now(), Date.now()) + hrs * 3600000;
  r.warned = false;
  await wallet.saveRoom(roomRecord(r)).catch(() => {});
  io.to(r.id).emit('meta', roomMeta(r));
  sys(r, `Room extended by ${hrs} hours ⏳`);
  res.json({ ...pay, expiresAt: r.expiresAt });
}));

// Create a named room with settings (from the "Create Room" screen) – costs tokens
app.post('/api/rooms', needAcct(async (req, res, acct) => {
  const b = req.body || {};
  const prem = await premium.isPremium(acct);
  const cfg = await adminApi.getSettings();
  const pay = prem || !cfg.tokens ? { ok: true, tokens: acct.tokens } : await wallet.spend(acct, wallet.ROOM_COST);
  if (pay.error) return res.status(402).json(pay);
  const id = newRoomId();
  const room = makeRoom(id);
  room.name = String(b.name || '').replace(/[<>"'`&\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Watch Party';
  room.private = !!b.private;
  room.key = room.private ? crypto.randomBytes(6).toString('hex') : null;
  room.listed = !room.private && !!b.live && cfg.liveRooms !== false;
  room.cat = LIVE_CATS.includes(b.cat) ? b.cat : 'hangout';
  room.desc = String(b.desc || '').replace(/[<>`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (room.listed) room.listedAt = Date.now();
  room.chatOn = b.chat !== false;
  room.reactionsOn = b.reactions !== false;
  const sched = Number(b.scheduledAt);
  if (sched && sched > Date.now() && sched < Date.now() + 60 * 86400000) room.scheduledAt = sched;
  if (b.item) {
    const it = await normalizeItem(b.item);
    if (it && it.kind !== 'file') { setMedia(room, it); room.media.playing = false; }
  }
  room.expiresAt = Date.now() + (prem ? PREMIUM_HOURS : wallet.ROOM_HOURS) * 3600000;
  room.owner = acct._id;
  room.prem = prem;
  room.max = prem ? PREMIUM_USERS : MAX_USERS;
  if (ROOM_THEMES.includes(b.theme)) room.theme = b.theme;
  rooms.set(id, room);
  await wallet.saveRoom(roomRecord(room)).catch(() => {});
  res.json({ id, key: room.key, name: room.name, expiresAt: room.expiresAt, tokens: pay.tokens });
}));

// Live rooms: public rooms whose host chose "Go Live". Anyone can find and join them.
const REPORT_LIMIT = 3;
const LIVE_CATS = ['hangout', 'movies', 'music', 'gaming', 'cricket', 'chat', 'hindi'];
app.get('/api/live', (req, res, next) => { adminApi.getSettings().then((c) => (c.liveRooms === false ? res.set('Cache-Control', 'no-store').json({ rooms: [], off: true }) : next())).catch(() => next()); });
app.get('/api/live', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const now = Date.now();
  const list = [...rooms.values()]
    .filter((r) => r.listed && !r.private && (r.users.size > 0 || fun.ghostLive(r)) && (!r.expiresAt || r.expiresAt > now) && (r.reports?.size || 0) < REPORT_LIMIT)
    .map((r) => {
      const m = r.media || {};
      const host = r.users.get(r.hostId);
      let what = 'Hanging out';
      if (r.live) what = r.live.kind === 'file' ? 'Streaming a movie' : 'Sharing screen';
      else if (r.game) what = 'Playing ' + (r.game.title || 'a game');
      else if (m.kind && m.kind !== 'none') what = (m.playing ? '▶ ' : '⏸ ') + (m.title || 'Watching');
      if (!r.users.size) what = '👻 Only ghosts are watching · ' + (m.title || 'a movie');
      return { id: r.id, name: r.name, cat: r.cat || 'hangout', desc: r.desc || '', users: r.users.size, ghosts: (r.ghosts || []).length, max: r.max || MAX_USERS, featured: false, what: String(what).slice(0, 90), thumb: m.kind === 'youtube' ? m.thumb || null : null, kind: r.live ? 'screen' : r.game ? 'game' : m.kind || 'none', host: host ? host.name : '', av: host ? host.av || null : null, since: r.listedAt || now };
    })
    .sort((a, b) => (b.featured - a.featured) || b.users - a.users || b.since - a.since)
    .slice(0, 40);
  res.json({ rooms: list });
});

app.get('/api/rooms/:id', wrap(async (req, res) => {
  const r = await getRoom(String(req.params.id).toLowerCase());
  if (!r) return res.json({ exists: false });
  // a private room shows its name and head-count only to people who hold the invite key
  if (r.private && String(req.query.k || '') !== r.key) return res.json({ exists: true, name: 'Private room', private: true, users: 0 });
  res.json({ exists: true, name: r.name, private: r.private, users: r.users.size, expiresAt: r.expiresAt });
}));

const decode = (s) =>
  String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

app.get('/api/search', async (req, res) => {
  const key = process.env.YT_API_KEY;
  if (!key) return res.status(404).json({ error: 'search disabled' });
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json({ items: [] });
  try {
    const u = new URL('https://www.googleapis.com/youtube/v3/search');
    u.search = new URLSearchParams({ part: 'snippet', type: 'video', maxResults: '12', videoEmbeddable: 'true', q, key }).toString();
    const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: j.error?.message || 'search failed' });
    res.json({
      items: (j.items || [])
        .filter((it) => it.id?.videoId)
        .map((it) => ({
          videoId: it.id.videoId,
          title: decode(it.snippet.title),
          channel: decode(it.snippet.channelTitle),
          thumb: it.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${it.id.videoId}/mqdefault.jpg`,
        })),
    });
  } catch (e) {
    res.status(502).json({ error: 'search failed' });
  }
});

const APK_URL = process.env.APK_URL || 'https://github.com/pharmamarketinghub-hue/milan/releases/latest/download/Hoomie.apk';
// In the web app, "get the app" goes to the website's download page (ads + countdown), not straight to the APK
app.get('/app', (req, res) => res.redirect(302, (process.env.SITE_ORIGIN || (hostOf(req).endsWith('localhost') ? `http://site.localhost:${String(req.headers.host).split(':')[1] || ''}` : 'https://hoomie.in')) + '/download'));

// Room page with link-preview tags (WhatsApp / Telegram show the room name and a picture)
const ROOM_HTML = fsP.readFileSync(path.join(__dirname, 'public', 'room.html'), 'utf8');
const escHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
app.get('/r/:id', wrap(async (req, res) => {
  let title = 'Join me on Hoomie 🍿';
  try {
    const r = await getRoom(String(req.params.id).toLowerCase());
    if (r && (!r.private || String(req.query.k || '') === r.key)) title = `Join “${r.name}” on Hoomie 🍿`;
  } catch {}
  const desc = 'Watch together in sync, video call, chat and play games. Tap to join – no signup needed.';
  const img = 'https://hoomie.in/site/img/og.jpg';
  const tags = `<meta property="og:type" content="website"><meta property="og:site_name" content="Hoomie"><meta property="og:title" content="${escHtml(title)}"><meta property="og:description" content="${escHtml(desc)}"><meta property="og:image" content="${img}"><meta name="twitter:card" content="summary_large_image"><meta name="description" content="${escHtml(desc)}">`;
  res.set('Cache-Control', 'no-store');
  res.type('html').send(ROOM_HTML.replace('</title>', '</title>\n' + tags));
}));

/* ---------------- Shared virtual browser (Hyperbeam) ---------------- */
const HB_BASES = process.env.HB_BASE ? [process.env.HB_BASE] : ['https://engine.hyperbeam.com/v0', 'https://enginetest.hyperbeam.com/v0'];
let hbBase = HB_BASES[0];
const hbKey = () => String(process.env.HB_API_KEY || '').trim();
// Free plan allows only one running browser: close ones no room is using (e.g. left over after a restart)
async function vbReapOrphans() {
  const inUse = new Set([...rooms.values()].filter((r) => r.users.size).map((r) => r.vb?.session_id).filter(Boolean));
  for (const r of rooms.values()) if (r.vb && !r.users.size) r.vb = null;
  let n = 0;
  try {
    const r = await fetch(hbBase + '/vm', { headers: { Authorization: `Bearer ${hbKey()}` }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return 0;
    const j = await r.json();
    const list = Array.isArray(j) ? j : j.results || j.sessions || [];
    for (const vm of list) {
      const id = vm.id || vm.session_id;
      if (!id || inUse.has(id) || vm.termination_date) continue;
      await fetch(`${hbBase}/vm/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${hbKey()}` } }).catch(() => {});
      n++;
    }
  } catch {}
  if (n) console.log('hyperbeam: closed', n, 'unused browser(s)');
  return n;
}
async function vbCreate(room, url, retried) {
  const body = JSON.stringify({
    start_url: url || 'https://www.google.com', region: process.env.HB_REGION || 'AS', search_engine: 'google', adblock: true,
    width: 1024, height: 576, fps: 24, quality: { mode: 'smooth' },
    tag: 'hoomie-' + room.id, tenant_id: room.id,
    timeout: { inactive: 15 * 60, offline: 3 * 60, absolute: 4 * 3600, warning: 60 },
  });
  // test keys only work on the testing engine, live keys on production: use whichever accepts the key
  const order = [hbBase, ...HB_BASES.filter((b) => b !== hbBase)];
  let last = 0;
  for (const base of order) {
    const r = await fetch(base + '/vm', {
      method: 'POST', headers: { Authorization: `Bearer ${hbKey()}`, 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(20000),
    });
    if (r.ok) { hbBase = base; return r.json(); }
    last = r.status;
    const txt = (await r.text().catch(() => '')).slice(0, 200);
    console.warn('hyperbeam', base, r.status, txt);
    if (/exceeded_vm_limit/.test(txt)) {
      if (!retried && (await vbReapOrphans())) return vbCreate(room, url, true);
      const e = new Error('busy'); e.busy = true; throw e;
    }
    if (r.status !== 401 && r.status !== 403) break;
  }
  throw new Error('Shared browser could not start (' + last + ')');
}
function vbKill(room) {
  const vb = room.vb; room.vb = null;
  if (vb?.session_id && process.env.HB_API_KEY) fetch(`${hbBase}/vm/${vb.session_id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${hbKey()}` } }).catch(() => {});
}
const vbPublic = (room) => (room.vb ? { embedUrl: room.vb.embed_url, by: room.vb.by, at: room.vb.at } : null);

/* ---------------- Rooms ---------------- */
const rooms = new Map();
const roomRecord = (r) => ({ id: r.id, name: r.name, private: r.private, key: r.key, chatOn: r.chatOn, reactionsOn: r.reactionsOn, scheduledAt: r.scheduledAt, expiresAt: r.expiresAt, owner: r.owner, listed: !!r.listed, cat: r.cat || 'hangout', desc: r.desc || '', prem: !!r.prem, max: r.max || MAX_USERS, theme: r.theme || 'classic' });
// Find a live room, or bring a paid one back after a server restart
async function getRoom(id) {
  const live = rooms.get(id);
  if (live) return live.expiresAt && live.expiresAt < Date.now() ? null : live;
  if (!ROOM_RE.test(id)) return null;
  const m = await wallet.loadRoom(id).catch(() => null);
  if (!m) return null;
  if (rooms.has(id)) return rooms.get(id);
  const r = makeRoom(id);
  Object.assign(r, { name: m.name, private: m.private, key: m.key, chatOn: m.chatOn, reactionsOn: m.reactionsOn, scheduledAt: m.scheduledAt || null, expiresAt: m.expiresAt, owner: m.owner, listed: !!m.listed && !m.private, listedAt: m.listed ? Date.now() : null, cat: m.cat || 'hangout', desc: m.desc || '', prem: !!m.prem, max: m.max || MAX_USERS, theme: m.theme || 'classic' });
  rooms.set(id, r);
  return r;
}
// End rooms whose paid time is over; warn 10 minutes before
setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()) {
    if (!r.expiresAt) continue;
    if (r.expiresAt <= now) {
      io.to(r.id).emit('room:ended', { reason: 'Room time is over' });
      io.in(r.id).disconnectSockets(true);
      vbKill(r);
      rooms.delete(r.id);
      wallet.dropRoom(r.id).catch(() => {});
    } else if (!r.warned && r.expiresAt - now < 10 * 60000) {
      r.warned = true;
      sys(r, '⏳ 10 minutes left in this room – anyone can extend it for 5 tokens');
      io.to(r.id).emit('room:warn', { expiresAt: r.expiresAt });
    }
  }
}, 30000).unref();

function newRoomId() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  let id;
  do {
    id = Array.from(crypto.randomBytes(7), (b) => a[b % a.length]).join('');
  } while (rooms.has(id));
  return id;
}

function makeRoom(id) {
  return {
    id,
    users: new Map(),
    hostId: null,
    hostOnly: false,
    media: { seq: 0, kind: 'none', playing: false, position: 0, rate: 1, updatedAt: Date.now() },
    queue: [],
    chat: [],
    live: null,
    cleanup: null,
    name: 'Watch Party',
    private: false,
    key: null,
    chatOn: true,
    reactionsOn: true,
    reacts: [],
    game: null,
    watchlist: [],
    buffering: new Set(),
    waitAll: true,
    scheduledAt: null,
  };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const cleanName = (n) => String(n || '').replace(/[<>"'`&\\]/g, '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'Guest';
const curPos = (m) => (m.playing ? m.position + ((Date.now() - m.updatedAt) / 1000) * (m.rate || 1) : m.position);

function setMedia(room, item) {
  room.media = { ...item, seq: room.media.seq + 1, playing: true, position: 0, rate: 1, updatedAt: Date.now() };
}

function emitMedia(room, by, action) {
  io.to(room.id).emit('media', { media: room.media, by, action, serverNow: Date.now() });
}

function emitQueue(room) {
  io.to(room.id).emit('queue', room.queue);
}

function pushChat(room, msg) {
  room.chat.push(msg);
  if (room.chat.length > 100) room.chat.shift();
  io.to(room.id).emit('chat', msg);
}

function sys(room, text) {
  pushChat(room, { id: crypto.randomUUID(), system: true, text, ts: Date.now() });
}

/* ---------------- fun: soundboard, Shhh!, intermission, guess the ending, ghosts, XP & ranks ---------------- */
const fun = require('./fun')({ app, io, wallet, rooms, needAcct, adminApi, curPos, emitMedia, sys });

function next(room, by) {
  if (room.queue.length) {
    setMedia(room, room.queue.shift());
    emitMedia(room, by, 'load');
    emitQueue(room);
  } else {
    const m = room.media;
    m.position = curPos(m);
    m.playing = false;
    m.updatedAt = Date.now();
    emitMedia(room, by, 'pause');
  }
}

async function ytMeta(id) {
  try {
    const url = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id);
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const j = await r.json();
    return { title: j.title, channel: j.author_name };
  } catch {
    return null;
  }
}

async function normalizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.kind === 'youtube') {
    let id = String(item.videoId || '');
    if (!id && item.url) { const m = String(item.url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/); if (m) id = m[1]; }
    if (!/^[\w-]{11}$/.test(id)) return null;
    const meta = item.title ? { title: String(item.title), channel: String(item.channel || '') } : await ytMeta(id);
    return {
      kind: 'youtube',
      videoId: id,
      title: (meta?.title || 'YouTube video').slice(0, 200),
      channel: (meta?.channel || '').slice(0, 100),
      thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    };
  }
  if (item.kind === 'url') {
    let u;
    try {
      u = new URL(String(item.url));
    } catch {
      return null;
    }
    if (!/^https?:$/.test(u.protocol)) return null;
    const name = decodeURIComponent(u.pathname.split('/').pop() || '') || u.hostname;
    return { kind: 'url', url: u.href, title: String(item.title || name).slice(0, 200) };
  }
  if (item.kind === 'ott') {
    const SERVICES = ['Netflix', 'Prime Video', 'JioHotstar', 'SonyLIV', 'ZEE5', 'Disney+', 'Apple TV+', 'YouTube', 'Other'];
    const service = SERVICES.includes(item.service) ? item.service : 'Other';
    let url = null;
    try { if (item.url) { const u = new URL(String(item.url)); if (/^https?:$/.test(u.protocol)) url = u.href; } } catch {}
    const title = String(item.title || '').trim().slice(0, 120) || service;
    return { kind: 'ott', service, url, title };
  }
  if (item.kind === 'file') {
    const fileName = String(item.fileName || 'video').slice(0, 200);
    return { kind: 'file', fileName, fileSize: Math.max(0, Number(item.fileSize) || 0), title: fileName };
  }
  return null;
}

const roomMeta = (r) => ({ name: r.name, desc: r.desc || '', prem: !!r.prem, max: r.max || MAX_USERS, theme: r.theme || 'classic', cat: r.cat || 'hangout', private: r.private, listed: !!r.listed, hidden: (r.reports?.size || 0) >= REPORT_LIMIT, chat: r.chatOn, reactions: r.reactionsOn, waitAll: r.waitAll, scheduledAt: r.scheduledAt, expiresAt: r.expiresAt || null, roomCost: wallet.ROOM_COST, roomHours: wallet.ROOM_HOURS });

/* ---------- games ---------- */
function gameView(room, uid) {
  const g = room.game;
  if (!g) return null;
  const G = GAMES[g.type];
  return {
    type: g.type, title: G.title, phase: g.phase, min: g.min, max: g.max, winner: g.winner, msg: g.msg, host: g.host, mode: g.mode,
    players: g.players.map((id) => ({ id, name: room.users.get(id)?.name || 'Left' })),
    ...(g.phase === 'lobby' ? {} : G.view(g, uid)),
  };
}
// photos people upload for the Jigsaw Puzzle game
app.get('/gimg/:id', (req, res) => {
  const p = puzzleImage(req.params.id);
  if (!p) return res.status(404).end();
  res.set({ 'Content-Type': p.type, 'Cache-Control': 'private, max-age=43200', 'X-Content-Type-Options': 'nosniff' });
  res.end(p.buf);
});
function sendGame(room) {
  try { fun.onGame(room); } catch {}
  for (const id of room.users.keys()) io.to(id).emit('game', gameView(room, id));
}
function closeGame(room) {
  if (room.game) clearTimeout(room.game._t);
  room.game = null;
  sendGame(room);
}

/* ---------- pause for everyone when someone's internet is slow ---------- */
function autoPause(room, name) {
  const m = room.media;
  if (!room.waitAll || !m.playing || m.kind === 'none') return;
  m.position = curPos(m); m.playing = false; m.autoPaused = true; m.updatedAt = Date.now();
  emitMedia(room, name, 'wait');
  clearTimeout(room.waitTimer);
  room.waitTimer = setTimeout(() => { room.buffering.clear(); autoResume(room); }, 20000);
}
function autoResume(room) {
  const m = room.media;
  if (!m.autoPaused || room.buffering.size) return;
  clearTimeout(room.waitTimer);
  m.autoPaused = false; m.playing = true; m.updatedAt = Date.now();
  emitMedia(room, null, 'resume');
}

function publicUser(u) {
  return { id: u.id, name: u.name, uname: u.uname || '', mic: u.mic, cam: u.cam, streams: u.streams, lowData: u.lowData, av: u.av || null, hand: !!u.hand, speak: !!u.speak, prem: !!u.prem, rk: u.rk || '' };
}

/* ---------------- Sockets ---------------- */
io.on('connection', (socket) => {
  const premiumSocket = async () => { if (!socket.data.acct) return false; const a = await wallet.get(socket.data.acct).catch(() => null); return premium.isPremium(a).catch(() => false); };
  socket.on('hello', async (creds, cb) => {
    if (typeof cb !== 'function') cb = () => {};
    const a = await social.hello(socket, creds || {}).catch(() => null);
    cb(a ? { ok: true, uname: a.uname || '' } : { ok: false });
  });
  let room = null;
  const hitMap = {};
  const me = () => room && room.users.get(socket.id);
  const canControl = () => !!room && (!room.hostOnly || socket.id === room.hostId);
  const limited = (max = 8, win = 3000) => {
    const key = max + ':' + win;
    const hits = (hitMap[key] ||= []);
    const now = Date.now();
    while (hits.length && now - hits[0] > win) hits.shift();
    hits.push(now);
    return hits.length > max;
  };

  socket.on('time', (cb) => typeof cb === 'function' && cb(Date.now()));

  socket.on('join', async ({ roomId, name, key, uid, av } = {}, cb) => {
    if (typeof cb !== 'function') cb = () => {};
    if (room) return cb({ error: 'Already joined' });
    roomId = String(roomId || '').toLowerCase();
    if (!ROOM_RE.test(roomId)) return cb({ error: 'Invalid room link' });
    const r = await getRoom(roomId);
    if (!r) return cb({ error: 'This room has ended or does not exist. Create a new room from the home screen.', ended: true });
    if (room) return cb({ error: 'Already joined' });
    if (r.private && key !== r.key) return cb({ error: 'This is a private room – you can only join with the invite link.' });
    if (r.users.size >= (r.max || MAX_USERS)) return cb({ error: `Room is full (max ${r.max || MAX_USERS} people)` });
    const did = String(uid || '').slice(0, 40);
    if (did && r.banned && r.banned.has(did)) return cb({ error: 'The host removed you from this room.' });
    rooms.set(roomId, r);
    if (r.cleanup) {
      clearTimeout(r.cleanup);
      r.cleanup = null;
    }
    room = r;
    const user = { id: socket.id, name: cleanName(name), mic: false, cam: false, streams: {}, lowData: false, did, av: av && typeof av === 'object' ? { e: cleanEmoji(av.e), c: cleanColor(av.c), p: cleanPic(av.p) } : null };
    if (socket.data.acct) {
      const acc = await wallet.get(socket.data.acct).catch(() => null);
      if (acc?.uname) user.uname = acc.uname;
      user.acct = socket.data.acct;
      user.prem = false; // no paid badges – everything is free
    }
    room.users.set(socket.id, user);
    if (!room.hostId || !room.users.has(room.hostId)) room.hostId = socket.id;
    socket.join(roomId);
    social.enter(socket, room);
    cb({
      you: socket.id,
      users: [...room.users.values()].map(publicUser),
      hostId: room.hostId,
      hostOnly: room.hostOnly,
      media: room.media,
      queue: room.queue,
      chat: room.chat.slice(-60),
      live: room.live,
      meta: roomMeta(room),
      game: null,
      watchlist: room.watchlist,
      key: room.key,
      reacts: room.reacts.slice(-40),
      vb: vbPublic(room),
      serverNow: Date.now(),
    });
    socket.to(roomId).emit('user-joined', publicUser(user));
    socket.emit('game', gameView(room, socket.id));
    sys(room, `${user.name} joined`);
    try { fun.onJoin(room, user, socket); } catch (e) { console.warn('fun.onJoin', e); }
  });

  socket.on('user:update', (u = {}) => {
    const self = me();
    if (!self) return;
    // Live rooms: strangers speak only after the host lets them (raise hand)
    const gated = room.listed && socket.id !== room.hostId && !self.speak;
    if (typeof u.mic === 'boolean') self.mic = gated ? false : u.mic;
    if (typeof u.cam === 'boolean') self.cam = gated ? false : u.cam;
    if (gated && (u.mic || u.cam)) socket.emit('toast', '✋ Raise your hand – the host lets you talk in Live rooms');
    if (typeof u.lowData === 'boolean') self.lowData = u.lowData;
    if (u.streams && typeof u.streams === 'object') {
      const s = {};
      for (const k of ['cam', 'screen', 'file']) if (typeof u.streams[k] === 'string') s[k] = u.streams[k].slice(0, 100);
      self.streams = s;
    }
    io.to(room.id).emit('user-updated', publicUser(self));
  });

  socket.on('signal', ({ to, data } = {}) => {
    if (!room || !room.users.has(to) || !data) return;
    io.to(to).emit('signal', { from: socket.id, data });
  });

  socket.on('media:load', async (item) => {
    if (!room || !canControl() || limited()) return;
    const it = await normalizeItem(item);
    if (!it || !room) return;
    setMedia(room, it);
    emitMedia(room, me()?.name, 'load');
    // watch history (shown to Premium members): what you watched, with whom, in which room
    if (it.kind !== 'none' && it.title) {
      const names = [...room.users.values()].map((u) => u.name);
      for (const u of room.users.values()) if (u.acct) premium.addHistory(u.acct, { title: String(it.title).slice(0, 120), kind: it.kind, thumb: it.thumb || null, room: room.name, with: names.filter((n) => n !== u.name).slice(0, 4) }).catch(() => {});
    }
  });

  socket.on('media:ctl', ({ action, position, rate } = {}) => {
    if (!room || !canControl() || limited(20)) return;
    const m = room.media;
    if (m.kind === 'none') return;
    const p = Number.isFinite(position) ? Math.max(0, position) : curPos(m);
    m.autoPaused = false;
    room.buffering.clear();
    if (action === 'play') {
      m.position = p;
      m.playing = true;
      m.ended = false;
    } else if (action === 'pause') {
      m.position = p;
      m.playing = false;
    } else if (action === 'seek') {
      m.position = p;
      m.ended = false;
    } else if (action === 'rate') {
      m.position = curPos(m);
      m.rate = clamp(Number(rate) || 1, 0.25, 2);
    } else return;
    m.updatedAt = Date.now();
    emitMedia(room, me()?.name, action);
  });

  socket.on('media:ended', ({ seq } = {}) => {
    if (!room) return;
    const m = room.media;
    if (m.seq !== seq || m.ended) return;
    m.ended = true;
    next(room);
  });

  socket.on('ott:countdown', ({ position } = {}) => {
    if (!room || !canControl() || room.media.kind !== 'ott' || limited()) return;
    const m = room.media;
    const at = Date.now() + 4000;
    m.position = Number.isFinite(position) ? Math.max(0, position) : curPos(m);
    m.playing = false; m.updatedAt = Date.now();
    io.to(room.id).emit('ott:countdown', { at, by: me()?.name });
    emitMedia(room, me()?.name, 'pause');
    clearTimeout(room.ottT);
    room.ottT = setTimeout(() => {
      if (room.media !== m) return;
      m.playing = true; m.updatedAt = at;
      emitMedia(room, null, 'play');
    }, 4000);
  });

  socket.on('media:next', () => {
    if (!room || !canControl() || limited()) return;
    next(room, me()?.name);
  });

  socket.on('queue:add', async (item) => {
    if (!room || !canControl() || limited()) return;
    const it = await normalizeItem(item);
    if (!it || !room || it.kind === 'file') return;
    if (room.queue.length >= 100) return;
    room.queue.push({ ...it, qid: crypto.randomUUID(), by: me()?.name });
    if (room.media.kind === 'none') {
      setMedia(room, room.queue.shift());
      emitMedia(room, me()?.name, 'load');
    }
    emitQueue(room);
  });

  socket.on('queue:remove', (qid) => {
    if (!room || !canControl()) return;
    room.queue = room.queue.filter((q) => q.qid !== qid);
    emitQueue(room);
  });

  socket.on('queue:play', (qid) => {
    if (!room || !canControl()) return;
    const i = room.queue.findIndex((q) => q.qid === qid);
    if (i < 0) return;
    const [it] = room.queue.splice(i, 1);
    setMedia(room, it);
    emitMedia(room, me()?.name, 'load');
    emitQueue(room);
  });

  socket.on('live:state', ({ paused } = {}) => {
    if (!room || room.live?.from !== socket.id) return;
    if (!!room.live.paused === !!paused) return;
    room.live.paused = !!paused;
    io.to(room.id).emit('live', room.live);
  });
  socket.on('live:start', ({ kind, label } = {}) => {
    if (!room) return;
    if (room.live && room.live.from !== socket.id && !canControl()) return;
    room.live = { from: socket.id, kind: kind === 'file' ? 'file' : 'screen', label: String(label || '').slice(0, 120) };
    const m = room.media;
    if (m.playing) {
      m.position = curPos(m);
      m.playing = false;
      m.updatedAt = Date.now();
      emitMedia(room, me()?.name, 'pause');
    }
    io.to(room.id).emit('live', room.live);
  });

  socket.on('live:stop', () => {
    if (!room || room.live?.from !== socket.id) return;
    room.live = null;
    io.to(room.id).emit('live', null);
  });

  socket.on('chat', (text) => {
    const self = me();
    if (!self || limited(6) || !room.chatOn) return;
    text = String(text || '').trim().slice(0, 500);
    if (!text) return;
    pushChat(room, { id: crypto.randomUUID(), from: socket.id, name: self.name, text, ts: Date.now() });
  });

  const REACTS = new Set(['❤️', '😂', '😮', '😢', '🔥', '👏', '🎉', '😍', '👍', '💯']);
  socket.on('react', (emoji) => {
    const self = me();
    if (!self || !REACTS.has(emoji) || limited(12) || !room.reactionsOn) return;
    const r = { emoji, name: self.name, from: socket.id, ts: Date.now() };
    room.reacts.push(r);
    if (room.reacts.length > 60) room.reacts.shift();
    io.to(room.id).emit('react', r);
  });

  // Cinema hall mode: throw popcorn / tomatoes / hearts / confetti at the screen
  const THROWS = new Set(['popcorn', 'tomato', 'heart', 'confetti', 'rose']);
  fun.events(socket, { room: () => room, me, limited });
  socket.on('cinema:throw', (item) => {
    const self = me();
    let to = null;
    if (item && typeof item === 'object') { to = room && room.users.has(item.to) && item.to !== socket.id ? item.to : null; item = item.item; }
    if (!self || !THROWS.has(item) || limited(20) || !room.reactionsOn) return;
    const r = room; // admin can switch the cinema hall off for everyone
    adminApi.getSettings().then((c) => { if (c.cinema !== false) io.to(r.id).emit('cinema:throw', { item, from: socket.id, name: self.name, x: Math.random(), to, toName: to ? r.users.get(to)?.name : null }); }).catch(() => {});
    if (self.acct) fun.bump(self.acct, { sthrow: 1 });
  });

  // Live rooms: anyone inside can report; after REPORT_LIMIT different people report, the room leaves the Live list
  socket.on('room:report', ({ reason } = {}, cb) => {
    if (typeof cb !== 'function') cb = () => {};
    if (!room || !room.listed) return cb({ error: 'Only Live rooms can be reported' });
    const me = room.users.get(socket.id);
    const who = (me && me.did) || socket.handshake.address || socket.id;
    (room.reports ||= new Set()).add(who);
    const why = String(reason || '').replace(/[<>]/g, '').slice(0, 120);
    console.warn(`[report] room=${room.id} name="${room.name}" count=${room.reports.size} reason="${why}"`);
    if (room.reports.size >= REPORT_LIMIT && room.listed) {
      room.listed = false;
      sys(room, 'This room was removed from Live after several reports.');
      io.to(room.id).emit('meta', roomMeta(room));
      wallet.saveRoom(roomRecord(room)).catch(() => {});
    }
    cb({ ok: true });
  });
  socket.on('host:live', ({ on } = {}) => {
    if (!room || socket.id !== room.hostId || room.private) return;
    if ((room.reports?.size || 0) >= REPORT_LIMIT) return socket.emit('toast', 'This room was reported and cannot go Live again.');
    room.listed = !!on;
    if (room.listed && !room.listedAt) room.listedAt = Date.now();
    io.to(room.id).emit('meta', roomMeta(room));
    sys(room, room.listed ? 'The host made this room Live 🔴 – anyone can find and join it.' : 'The host took this room off Live.');
    wallet.saveRoom(roomRecord(room)).catch(() => {});
  });
  socket.on('host:set', ({ hostOnly } = {}) => {
    if (!room || socket.id !== room.hostId) return;
    room.hostOnly = !!hostOnly;
    io.to(room.id).emit('host', { hostId: room.hostId, hostOnly: room.hostOnly });
  });

  socket.on('room:theme', async ({ theme } = {}) => {
    if (!room || socket.id !== room.hostId || !ROOM_THEMES.includes(theme)) return;
    room.theme = theme;
    io.to(room.id).emit('meta', roomMeta(room));
    wallet.saveRoom(roomRecord(room)).catch(() => {});
  });
  socket.on('room:settings', (s = {}) => {
    if (!room || socket.id !== room.hostId) return;
    if (typeof s.name === 'string' && s.name.trim()) room.name = s.name.replace(/[<>"'`&\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || room.name;
    if (typeof s.chat === 'boolean') room.chatOn = s.chat;
    if (typeof s.reactions === 'boolean') room.reactionsOn = s.reactions;
    if (typeof s.waitAll === 'boolean') room.waitAll = s.waitAll;
    if (s.scheduledAt === null) room.scheduledAt = null;
    else if (Number(s.scheduledAt) > Date.now()) room.scheduledAt = Number(s.scheduledAt);
    io.to(room.id).emit('meta', roomMeta(room));
  });

  /* ----- games ----- */
  const nameOf = (id) => room?.users.get(id)?.name || 'Koi';
  socket.on('game:new', async ({ type, mode } = {}) => {
    if (!room || !GAMES[type] || limited(6, 4000)) return;
    if (room.game && room.game.phase === 'play' && room.game.players.length) {
      if (socket.id !== room.hostId && socket.id !== room.game.host) return socket.emit('toast', 'A game is already running');
    }
    // Changing the Couple Corner mode in the lobby keeps everyone who already joined
    if (room.game && room.game.type === type && room.game.phase === 'lobby' && mode) {
      if (socket.id !== room.game.host && socket.id !== room.hostId) return socket.emit('toast', 'The game host picks the mode');
      const probe = GAMES[type].create(room, socket.id, { mode });
      room.game.mode = probe.mode;
      return sendGame(room);
    }
    if (room.game) clearTimeout(room.game._t);
    const g = GAMES[type].create(room, socket.id, { mode });
    g.host = socket.id;
    lobbyJoin(g, socket.id);
    room.game = g;
    pushChat(room, { id: crypto.randomUUID(), system: true, text: `${nameOf(socket.id)} started ${GAMES[type].title} – join in Games!`, ts: Date.now() });
    sendGame(room);
  });
  socket.on('game:join', () => {
    if (!room?.game) return;
    const err = lobbyJoin(room.game, socket.id);
    if (err) socket.emit('toast', err);
    sendGame(room);
  });
  socket.on('game:leave', () => {
    if (!room?.game) return;
    lobbyLeave(room.game, socket.id);
    sendGame(room);
  });
  socket.on('game:start', () => {
    const g = room?.game;
    if (!g || g.phase !== 'lobby') return;
    if (socket.id !== g.host && socket.id !== room.hostId) return socket.emit('toast', 'Only the person who created the game can start it');
    if (g.players.length < g.min) return socket.emit('toast', `At least ${g.min} players are needed`);
    GAMES[g.type].start(g, room, () => sendGame(room));
    sendGame(room);
  });
  socket.on('game:act', async (a = {}) => {
    const g = room?.game;
    if (!g || limited(40, 3000)) return;
    const err = GAMES[g.type].act(g, socket.id, a, () => sendGame(room), nameOf);
    if (g.phase !== 'over') g._awarded = false;
    if (err) socket.emit('toast', err);
    sendGame(room);
  });
  socket.on('game:stroke', (st) => {
    const g = room?.game;
    if (!g || g.type !== 'draw' || !st || !Array.isArray(st.p)) return;
    const s = { p: st.p.slice(0, 200).map((q) => [Number(q[0]) || 0, Number(q[1]) || 0]), c: String(st.c || '#fff').slice(0, 9), w: Math.min(40, Number(st.w) || 4) };
    if (GAMES.draw.stroke(g, socket.id, s)) socket.to(room.id).emit('game:stroke', s);
  });
  socket.on('game:close', () => {
    if (!room?.game) return;
    if (socket.id !== room.game.host && socket.id !== room.hostId) return;
    closeGame(room);
  });

  /* ----- watch helpers ----- */
  socket.on('media:buffer', ({ seq, on } = {}) => {
    if (!room || room.media.seq !== seq) return;
    if (on) { room.buffering.add(socket.id); autoPause(room, nameOf(socket.id)); }
    else { room.buffering.delete(socket.id); autoResume(room); }
  });
  socket.on('doodle', (st) => {
    if (!room || !st || !Array.isArray(st.p) || limited(60, 2000)) return;
    socket.to(room.id).emit('doodle', { p: st.p.slice(0, 200), c: String(st.c || '#ff2d3d').slice(0, 9), w: Math.min(20, Number(st.w) || 4) });
  });
  // couple: both hold the heart at the same time → it "connects"
  socket.on('touch', ({ down } = {}) => {
    const self = me();
    if (!self || limited(20, 5000)) return;
    room.touching ||= new Set();
    if (down) room.touching.add(socket.id); else room.touching.delete(socket.id);
    for (const id of room.touching) if (!room.users.has(id)) room.touching.delete(id);
    io.to(room.id).emit('touch', { ids: [...room.touching], match: room.touching.size >= 2 });
  });
  socket.on('goodnight', () => {
    const self = me();
    if (!self || limited(2, 10000)) return;
    io.to(room.id).emit('goodnight', { from: socket.id, name: self.name });
  });
  socket.on('hand', ({ up } = {}) => {
    const self = me();
    if (!self || !room.listed || limited(6, 5000)) return;
    self.hand = !!up;
    io.to(room.id).emit('user-updated', publicUser(self));
    if (up && room.hostId) io.to(room.hostId).emit('toast', `✋ ${self.name} wants to talk`);
  });
  socket.on('hand:allow', ({ id, ok } = {}) => {
    if (!room || socket.id !== room.hostId) return;
    const u = room.users.get(id);
    if (!u) return;
    u.speak = !!ok; u.hand = false;
    if (!ok) { u.mic = false; u.cam = false; io.to(id).emit('force-mute'); }
    io.to(room.id).emit('user-updated', publicUser(u));
    io.to(id).emit('toast', ok ? '🎤 The host let you talk – turn on your mic' : 'The host turned off your mic');
  });
  socket.on('nudge', ({ to } = {}) => {
    const self = me();
    if (!self || limited(4, 5000)) return;
    if (to && room.users.has(to) && to !== socket.id) io.to(to).emit('nudge', { name: self.name });
    else socket.to(room.id).emit('nudge', { name: self.name });
  });
  socket.on('chat:voice', ({ data, dur } = {}) => {
    const self = me();
    if (!self || limited(4) || !room.chatOn) return;
    if (typeof data !== 'string' || !data.startsWith('data:audio/') || data.length > 700000) return socket.emit('toast', 'Voice note is too long (max 60 sec)');
    pushChat(room, { id: crypto.randomUUID(), from: socket.id, name: self.name, voice: data, dur: Math.min(60, Number(dur) || 0), ts: Date.now() });
    // keep memory bounded: only last 15 voice notes keep audio
    const voices = room.chat.filter((m) => m.voice);
    voices.slice(0, Math.max(0, voices.length - 15)).forEach((m) => { m.voice = null; m.text = '🎤 voice note (expired)'; });
  });
  socket.on('watch:add', async ({ text } = {}) => {
    const self = me();
    if (!self || limited()) return;
    text = String(text || '').trim().slice(0, 200);
    if (!text) return;
    let item = null;
    try {
      const u = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
      const host = u.hostname.replace(/^(www|m|music)\./, '');
      const id = host === 'youtu.be' ? u.pathname.split('/')[1] : host === 'youtube.com' ? u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/) || [])[1] : null;
      if (id) item = await normalizeItem({ kind: 'youtube', videoId: id });
    } catch {}
    if (!room) return;
    room.watchlist.push({ wid: crypto.randomUUID(), title: item ? item.title : text, item, thumb: item?.thumb || null, by: self.name, done: false });
    if (room.watchlist.length > 60) room.watchlist.shift();
    io.to(room.id).emit('watchlist', room.watchlist);
  });
  socket.on('watch:toggle', (wid) => {
    if (!room) return;
    const w = room.watchlist.find((x) => x.wid === wid);
    if (w) w.done = !w.done;
    io.to(room.id).emit('watchlist', room.watchlist);
  });
  socket.on('watch:remove', (wid) => {
    if (!room) return;
    room.watchlist = room.watchlist.filter((x) => x.wid !== wid);
    io.to(room.id).emit('watchlist', room.watchlist);
  });
  socket.on('watch:play', (wid) => {
    if (!room || !canControl()) return;
    const w = room.watchlist.find((x) => x.wid === wid);
    if (!w?.item) return;
    setMedia(room, w.item);
    w.done = true;
    emitMedia(room, me()?.name, 'load');
    io.to(room.id).emit('watchlist', room.watchlist);
  });

  socket.on('host:remove', (id) => {
    if (!room || socket.id !== room.hostId || id === socket.id || !room.users.has(id)) return;
    const u = room.users.get(id);
    (room.banned ||= new Set());
    if (u.did) room.banned.add(u.did);
    sys(room, `${u.name} was removed by the host`);
    const target = io.sockets.sockets.get(id);
    if (target) { target.emit('kicked'); setTimeout(() => target.disconnect(true), 300); }
  });

  socket.on('host:transfer', (id) => {
    if (!room || socket.id !== room.hostId || !room.users.has(id)) return;
    room.hostId = id;
    io.to(room.id).emit('host', { hostId: room.hostId, hostOnly: room.hostOnly });
    sys(room, `${room.users.get(id).name} is now the host`);
  });

  socket.on('vb:start', async ({ url } = {}, cb) => {
    if (typeof cb !== 'function') cb = () => {};
    if (!room || !canControl() || limited(3)) return cb({ error: 'Not allowed' });
    if (!process.env.HB_API_KEY) return cb({ error: 'Shared browser is not set up yet' });
    const r = room;
    let u = String(url || '').trim().slice(0, 500);
    if (u && !/^https?:\/\//i.test(u)) u = /\s/.test(u) || !/\./.test(u) ? 'https://www.google.com/search?q=' + encodeURIComponent(u) : 'https://' + u;
    if (r.vb) return cb({ ok: true, vb: vbPublic(r) });
    if (r.vbStarting) return cb({ error: 'Starting… please wait' });
    r.vbStarting = true;
    try {
      const vm = await vbCreate(r, u);
      const who = r.users.get(socket.id)?.name || 'Someone';
      r.vb = { session_id: vm.session_id, embed_url: vm.embed_url, by: who, at: Date.now() };
      io.to(r.id).emit('vb', vbPublic(r));
      sys(r, `🌐 ${who} opened the shared browser – everyone can use it`);
      cb({ ok: true, vb: vbPublic(r) });
    } catch (e) {
      console.warn('vb start', e.message);
      cb(e.busy ? { error: 'The shared browser is busy in another room right now', busy: true } : { error: e.message });
    } finally { r.vbStarting = false; }
  });
  socket.on('vb:stop', () => {
    if (!room || !room.vb || !canControl()) return;
    vbKill(room);
    io.to(room.id).emit('vb', null);
    sys(room, '🌐 Shared browser closed');
  });
  // a client saw the session end (timeout); drop it if it is the current one
  socket.on('vb:ended', ({ embedUrl } = {}) => {
    if (!room || !room.vb || room.vb.embed_url !== embedUrl) return;
    room.vb = null;
    io.to(room.id).emit('vb', null);
  });

  socket.on('disconnect', () => {
    social.gone(socket);
    if (!room) return;
    const r = room;
    const self = r.users.get(socket.id);
    r.users.delete(socket.id);
    room = null;
    try { fun.onLeave(r, self); } catch {}
    socket.to(r.id).emit('user-left', socket.id);
    r.buffering.delete(socket.id);
    autoResume(r);
    if (r.game) {
      const g = r.game;
      lobbyLeave(g, socket.id);
      if (g.phase !== 'lobby' && g.players.includes(socket.id)) {
        const left = g.players.filter((p) => r.users.has(p));
        if (left.length < g.min) { clearTimeout(g._t); g.phase = 'over'; g.winner = left[0] || null; g.msg = `${self?.name || 'A player'} left`; }
      }
      if (!r.users.size) { clearTimeout(g._t); r.game = null; } else sendGame(r);
    }
    if (r.live?.from === socket.id) {
      r.live = null;
      io.to(r.id).emit('live', null);
    }
    if (r.hostId === socket.id) {
      r.hostId = r.users.keys().next().value || null;
      io.to(r.id).emit('host', { hostId: r.hostId, hostOnly: r.hostOnly });
    }
    if (self) sys(r, `${self.name} left`);
    if (r.users.size === 0) {
      // paid rooms stay until their time runs out (they come back from the DB after a restart)
      r.cleanup = setTimeout(() => {
        if (r.users.size === 0) { vbKill(r); rooms.delete(r.id); }
      }, (fun.ghostLive(r) ? 60 : 10) * 60 * 1000);
    }
  });
});

if (process.env.HB_API_KEY) setTimeout(() => vbReapOrphans(), 5000);
wallet.init().finally(() => server.listen(PORT, () => console.log(`Hoomie running on http://localhost:${PORT}`)));
