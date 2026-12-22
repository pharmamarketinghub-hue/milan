// Hoomie wallet: accounts + token balance.
// Storage: MongoDB when MONGODB_URI is set (survives restarts), otherwise a JSON file in DATA_DIR
// (on Render's free plan that file is wiped on every deploy, so set MONGODB_URI for real users).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FREE_TOKENS = Number(process.env.FREE_TOKENS || 50);
const ROOM_COST = Number(process.env.ROOM_COST || 5);
const ROOM_HOURS = Number(process.env.ROOM_HOURS || 5);
const AD_REWARD = 1;
const ADS_PER_DAY = Number(process.env.ADS_PER_DAY || 30);
const AD_MIN_MS = Number(process.env.AD_MIN_MS || 5000);
const SIGNUPS_PER_IP_DAY = Number(process.env.SIGNUPS_PER_IP_DAY || 20);

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- storage ---------- */
let col = null; // mongo collection
const mem = new Map();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA_DIR, 'accounts.json');
let saveT = null;

async function init() {
  if (process.env.MONGODB_URI) {
    try {
      const { MongoClient } = require('mongodb');
      // The password can live in its own env var so the URI itself holds no secret
      let uri = process.env.MONGODB_URI;
      if (process.env.MONGODB_PASSWORD) uri = uri.replace(/<db_password>|<password>/, encodeURIComponent(process.env.MONGODB_PASSWORD.trim()));
      const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
      await client.connect();
      const db = client.db(process.env.MONGODB_DB || 'hoomie');
      col = db.collection('accounts');
      rcol = db.collection('rooms');
      mcol = db.collection('meta');
      dcol = db.collection('dms');
      dcol.createIndex({ pair: 1, ts: -1 }).catch(() => {});
      col.createIndex({ uname: 1 }, { sparse: true }).catch(() => {}); // fast @username lookups
      console.log('Wallet: MongoDB connected');
      return;
    } catch (e) {
      console.error('Wallet: MongoDB failed, using file store –', e.message);
      col = null;
    }
  }
  try {
    const arr = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const a of arr) mem.set(a._id, a);
  } catch {}
  console.log(`Wallet: file store (${mem.size} accounts)`);
}

function persistFile() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(FILE + '.tmp', JSON.stringify([...mem.values()]));
      fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) { console.error('Wallet save failed', e.message); }
  }, 500);
}

async function get(id) {
  if (!id) return null;
  if (col) return col.findOne({ _id: id });
  return mem.get(id) || null;
}
// for the social features: find an account by a field (e.g. its @username), or many by id
async function findBy(field, value) {
  if (col) return col.findOne({ [field]: value });
  for (const a of mem.values()) if (a[field] === value) return a;
  return null;
}
async function getMany(list) {
  list = [...new Set((list || []).filter(Boolean))].slice(0, 300);
  if (!list.length) return [];
  if (col) return col.find({ _id: { $in: list } }).toArray();
  return list.map((i) => mem.get(i)).filter(Boolean);
}
async function insert(doc) {
  if (col) await col.insertOne(doc);
  else { mem.set(doc._id, doc); persistFile(); }
}
// Atomic "add delta if balance stays >= 0". Returns the new doc or null.
async function addTokens(id, delta, extraSet = {}, extraInc = {}) {
  if (col) {
    const filter = { _id: id };
    if (delta < 0) filter.tokens = { $gte: -delta };
    const r = await col.findOneAndUpdate(filter, { $inc: { tokens: delta, ...extraInc }, $set: extraSet }, { returnDocument: 'after' });
    return r && (r.value !== undefined ? r.value : r);
  }
  const a = mem.get(id);
  if (!a || a.tokens + delta < 0) return null;
  a.tokens += delta;
  Object.assign(a, extraSet);
  for (const [k, v] of Object.entries(extraInc)) a[k] = (a[k] || 0) + v;
  persistFile();
  return a;
}

/* ---------- auth ---------- */
const ipSignups = new Map(); // ip -> {day, n}

async function create(ip) {
  const d = today();
  const s = ipSignups.get(ip);
  if (s && s.day === d && s.n >= SIGNUPS_PER_IP_DAY) return { error: 'Too many new accounts from this network today. Try again tomorrow.' };
  ipSignups.set(ip, { day: d, n: (s && s.day === d ? s.n : 0) + 1 });
  const id = 'u_' + crypto.randomBytes(9).toString('base64url');
  const secret = crypto.randomBytes(24).toString('base64url');
  const doc = { _id: id, secret: hash(secret), tokens: FREE_TOKENS, created: Date.now(), adDay: d, adCount: 0, name: '' };
  await insert(doc);
  return { id, secret, tokens: doc.tokens };
}

async function auth(req) {
  const h = String(req.get('x-hoomie') || '');
  const [id, secret] = h.split(':');
  if (!id || !secret) return null;
  const a = await get(id);
  if (!a) return null;
  const hs = hash(secret);
  if (a.secret !== hs && !(a.devSecrets || []).includes(hs)) return null;
  return a;
}

/* ---------- Google sign-in: the account (tokens, rooms) follows the Google login on every device ---------- */
async function findByGoogle(sub) {
  if (col) return col.findOne({ googleSub: sub });
  for (const a of mem.values()) if (a.googleSub === sub) return a;
  return null;
}
async function setFields(id, fields, push) {
  if (col) {
    const upd = { $set: fields };
    if (push) upd.$push = push;
    await col.updateOne({ _id: id }, upd);
    return col.findOne({ _id: id });
  }
  const a = mem.get(id);
  if (!a) return null;
  Object.assign(a, fields);
  if (push) for (const [k, v] of Object.entries(push)) { a[k] = a[k] || []; const items = v.$each || [v]; a[k].push(...items); if (v.$slice) a[k] = a[k].slice(v.$slice); }
  persistFile();
  return a;
}
// Returns {id, secret} for this device. guestId = the anonymous account already on this device (kept if it is new to Google).
async function googleLogin(g, guestId) {
  const profile = { googleSub: g.sub, email: g.email || '', name: g.name || '', picture: g.picture || '', lastLogin: Date.now() };
  let a = await findByGoogle(g.sub);
  let linked = false;
  if (!a && guestId) {
    const guest = await get(guestId);
    if (guest && !guest.googleSub) { a = guest; linked = true; }
  }
  if (!a) {
    const id = 'u_' + crypto.randomBytes(9).toString('base64url');
    const doc = { _id: id, secret: hash(crypto.randomBytes(24).toString('base64url')), tokens: FREE_TOKENS, created: Date.now(), adDay: today(), adCount: 0, ...profile };
    await insert(doc);
    a = doc;
  }
  const secret = crypto.randomBytes(24).toString('base64url');
  // keep the last 10 device keys so the same Google account works on phone, laptop and app together
  await setFields(a._id, profile, { devSecrets: { $each: [hash(secret)], $slice: -10 } });
  return { id: a._id, secret, linked };
}

/* ---------- plans: Free (1 room a day, 2 people, ads) and Pro (₹69 / 30 days) ---------- */
// Defaults; the admin panel can change them (saved in the settings store and loaded at start)
const plan = {
  freeRoomsPerDay: Number(process.env.FREE_ROOMS_PER_DAY || 1),
  freeMaxPeople: Number(process.env.FREE_MAX_PEOPLE || 2),
  proPrice: Number(process.env.PRO_PRICE || 69), // rupees
  proDays: Number(process.env.PRO_DAYS || 30),
};
const istDay = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10); // the day resets at midnight India time
const isPro = (a) => !!a && (a.proUntil || 0) > Date.now();
const roomsToday = (a) => (a.roomDay === istDay() ? a.roomCount || 0 : 0);
// A free account may start FREE_ROOMS_PER_DAY rooms a day; records the use. Returns {ok} or {error}
async function useRoom(a) {
  if (isPro(a)) return { ok: true };
  const fresh = (await get(a._id)) || a;
  const n = roomsToday(fresh);
  if (n >= plan.freeRoomsPerDay) return { error: `Free plan: ${plan.freeRoomsPerDay} room${plan.freeRoomsPerDay > 1 ? 's' : ''} a day – today’s free room${plan.freeRoomsPerDay > 1 ? 's are' : ' is'} used. Unlock all features (₹${plan.proPrice}) for unlimited rooms, or come back tomorrow.`, needPro: true };
  await setFields(a._id, { roomDay: istDay(), roomCount: n + 1 });
  return { ok: true };
}
// Add PRO_DAYS of Pro (on top of any time left). paymentId makes it safe to call twice.
async function grantPro(id, paymentId, days = plan.proDays, amount = plan.proPrice) {
  const a = await get(id);
  if (!a) return null;
  if (paymentId && (a.payments || []).some((p) => p.id === paymentId)) return a;
  const until = Math.max(Date.now(), a.proUntil || 0) + days * 86400000;
  return setFields(id, { proUntil: until }, { payments: { $each: [{ id: paymentId || 'manual', at: Date.now(), amount, days }], $slice: -50 } });
}

function publicAcct(a) {
  const adsToday = a.adDay === today() ? a.adCount || 0 : 0;
  const pro = isPro(a);
  return { id: a._id, pro, proUntil: pro ? a.proUntil : null, plan: { proPrice: plan.proPrice, proDays: plan.proDays, freeRoomsPerDay: plan.freeRoomsPerDay, freeMaxPeople: plan.freeMaxPeople, freeRoomsLeft: pro ? null : Math.max(0, plan.freeRoomsPerDay - roomsToday(a)) }, google: a.googleSub ? { email: a.email, name: a.name, picture: a.picture } : null, tokens: a.tokens, adsLeft: Math.max(0, ADS_PER_DAY - adsToday), roomCost: ROOM_COST, roomHours: ROOM_HOURS, adReward: AD_REWARD };
}

/* ---------- ads ---------- */
const pendingAds = new Map(); // nonce -> {acct, at}
setInterval(() => { const t = Date.now() - 30 * 60000; for (const [k, v] of pendingAds) if (v.at < t) pendingAds.delete(k); }, 60000).unref();

async function adStart(a) {
  const pa = publicAcct(a);
  if (pa.adsLeft <= 0) return { error: `Daily limit reached (${ADS_PER_DAY} ads). Come back tomorrow!` };
  const nonce = crypto.randomBytes(12).toString('base64url');
  pendingAds.set(nonce, { acct: a._id, at: Date.now() });
  return { nonce, minMs: AD_MIN_MS };
}

async function adClaim(a, nonce) {
  const p = pendingAds.get(String(nonce || ''));
  if (!p || p.acct !== a._id) return { error: 'Ad session expired. Please watch again.' };
  if (Date.now() - p.at < AD_MIN_MS) return { error: 'Please watch the full ad.' };
  pendingAds.delete(nonce);
  const d = today();
  const fresh = await get(a._id);
  const count = fresh.adDay === d ? fresh.adCount || 0 : 0;
  if (count >= ADS_PER_DAY) return { error: 'Daily ad limit reached.' };
  const r = await addTokens(a._id, AD_REWARD, { adDay: d, adCount: count + 1 });
  return { ok: true, ...publicAcct(r) };
}

async function spend(a, n) {
  const r = await addTokens(a._id, -n);
  if (!r) return { error: `You need ${n} tokens. Watch a short ad to earn more.`, need: n };
  return { ok: true, ...publicAcct(r) };
}

/* ---------- paid rooms (so a server restart doesn't lose them) ---------- */
let rcol = null;
let mcol = null, dcol = null; // settings key/value, direct messages

/* ---------- settings (admin panel) ---------- */
const mmeta = new Map();
const META_FILE = path.join(DATA_DIR, 'meta.json');
async function metaGet(k) {
  if (mcol) return (await mcol.findOne({ _id: k }))?.v ?? null;
  if (!mmeta.size) { try { for (const [a, b] of Object.entries(JSON.parse(fs.readFileSync(META_FILE, 'utf8')))) mmeta.set(a, b); } catch {} }
  return mmeta.get(k) ?? null;
}
async function metaSet(k, v) {
  if (mcol) { await mcol.updateOne({ _id: k }, { $set: { v } }, { upsert: true }); return; }
  mmeta.set(k, v);
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(META_FILE, JSON.stringify(Object.fromEntries(mmeta))); } catch {}
}

/* ---------- direct messages between friends ---------- */
const mdm = new Map(); // pair -> [msg]
const DM_FILE = path.join(DATA_DIR, 'dms.json');
let dmLoaded = false, dmTimer = null;
function dmFileLoad() { if (dmLoaded) return; dmLoaded = true; try { for (const [a, b] of Object.entries(JSON.parse(fs.readFileSync(DM_FILE, 'utf8')))) mdm.set(a, b); } catch {} }
function dmFileSave() { clearTimeout(dmTimer); dmTimer = setTimeout(() => { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(DM_FILE, JSON.stringify(Object.fromEntries(mdm))); } catch {} }, 500); }
const pairOf = (a, b) => [a, b].sort().join('|');
async function dmAdd(from, to, text) {
  const m = { _id: 'm_' + crypto.randomBytes(6).toString('base64url'), pair: pairOf(from, to), from, text, ts: Date.now() };
  if (dcol) { await dcol.insertOne(m); return m; }
  dmFileLoad();
  const arr = mdm.get(m.pair) || [];
  arr.push(m); mdm.set(m.pair, arr.slice(-300)); dmFileSave();
  return m;
}
async function dmList(a, b, after = 0, limit = 60) {
  const pair = pairOf(a, b);
  if (dcol) return (await dcol.find({ pair, ts: { $gt: after } }).sort({ ts: -1 }).limit(limit).toArray()).reverse();
  dmFileLoad();
  return (mdm.get(pair) || []).filter((m) => m.ts > after).slice(-limit);
}
async function dmLast(me, ids) {
  const out = {};
  if (dcol) {
    const rows = await dcol.aggregate([{ $match: { pair: { $in: ids.map((i) => pairOf(me, i)) } } }, { $sort: { ts: -1 } }, { $group: { _id: '$pair', m: { $first: '$$ROOT' } } }]).toArray();
    for (const r of rows) out[r._id] = r.m;
  } else { dmFileLoad(); for (const i of ids) { const arr = mdm.get(pairOf(me, i)); if (arr?.length) out[pairOf(me, i)] = arr[arr.length - 1]; } }
  return Object.fromEntries(ids.map((i) => [i, out[pairOf(me, i)] || null]));
}
async function dmUnread(me, ids, readMap = {}) {
  const out = {};
  for (const i of ids) {
    const since = readMap[i] || 0;
    if (dcol) out[i] = await dcol.countDocuments({ pair: pairOf(me, i), from: i, ts: { $gt: since } });
    else { dmFileLoad(); out[i] = (mdm.get(pairOf(me, i)) || []).filter((m) => m.from === i && m.ts > since).length; }
  }
  return out;
}

/* ---------- admin helpers ---------- */
async function stats() {
  const now = Date.now(), day = now - 86400000;
  if (col) {
    const [total, pro, google, new24] = await Promise.all([col.estimatedDocumentCount(), col.countDocuments({ proUntil: { $gt: now } }), col.countDocuments({ googleSub: { $exists: true, $ne: null } }), col.countDocuments({ created: { $gt: day } })]);
    return { total, pro, google, new24 };
  }
  const all = [...mem.values()];
  return { total: all.length, pro: all.filter((a) => (a.proUntil || 0) > now).length, google: all.filter((a) => a.googleSub).length, new24: all.filter((a) => (a.created || 0) > day).length };
}
async function search(q, limit = 30) {
  q = String(q || '').trim().toLowerCase();
  const rx = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
  if (col) {
    const filter = rx ? { $or: [{ uname: rx }, { email: rx }, { pname: rx }, { name: rx }, { _id: q }] } : {};
    return col.find(filter, { projection: { ppic: 0, secret: 0, notifs: 0 } }).sort({ created: -1 }).limit(limit).toArray();
  }
  return [...mem.values()].filter((a) => !rx || [a.uname, a.email, a.pname, a.name, a._id].some((v) => v && rx.test(v))).sort((x, y) => (y.created || 0) - (x.created || 0)).slice(0, limit);
}
async function recentPayments(limit = 30) {
  const list = col ? await col.find({ 'payments.0': { $exists: true } }, { projection: { payments: 1, email: 1, uname: 1, pname: 1 } }).limit(500).toArray() : [...mem.values()].filter((a) => a.payments?.length);
  return list.flatMap((a) => a.payments.map((p) => ({ ...p, acct: a._id, who: a.uname ? '@' + a.uname : a.email || a.pname || a._id }))).sort((x, y) => y.at - x.at).slice(0, limit);
}
const rmem = new Map();
async function roomsCol() {
  if (!col) return null;
  return rcol;
}
async function saveRoom(m) {
  const c = await roomsCol();
  if (c) await c.updateOne({ _id: m.id }, { $set: { ...m, _id: m.id } }, { upsert: true });
  else rmem.set(m.id, m);
}
async function loadRoom(id) {
  const c = await roomsCol();
  const m = c ? await c.findOne({ _id: id }) : rmem.get(id);
  if (!m || m.expiresAt < Date.now()) return null;
  return m;
}
async function dropRoom(id) {
  const c = await roomsCol();
  if (c) await c.deleteOne({ _id: id }); else rmem.delete(id);
}

const storeKind = () => (col ? 'mongodb' : 'file');
module.exports = { plan, get PRO_PRICE() { return plan.proPrice; }, get PRO_DAYS() { return plan.proDays; }, get FREE_MAX_PEOPLE() { return plan.freeMaxPeople; }, metaGet, metaSet, dmAdd, dmList, dmLast, dmUnread, stats, search, recentPayments, get, setFields, findBy, getMany, isPro, useRoom, grantPro, googleLogin, storeKind, saveRoom, loadRoom, dropRoom, init, create, auth, publicAcct, adStart, adClaim, spend, ROOM_COST, ROOM_HOURS, FREE_TOKENS };
