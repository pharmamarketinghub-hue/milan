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
const FREE_ROOMS_PER_DAY = Number(process.env.FREE_ROOMS_PER_DAY || 1);
const FREE_MAX_PEOPLE = Number(process.env.FREE_MAX_PEOPLE || 2);
const PRO_PRICE = Number(process.env.PRO_PRICE || 69); // rupees
const PRO_DAYS = Number(process.env.PRO_DAYS || 30);
const istDay = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10); // the day resets at midnight India time
const isPro = (a) => !!a && (a.proUntil || 0) > Date.now();
const roomsToday = (a) => (a.roomDay === istDay() ? a.roomCount || 0 : 0);
// A free account may start FREE_ROOMS_PER_DAY rooms a day; records the use. Returns {ok} or {error}
async function useRoom(a) {
  if (isPro(a)) return { ok: true };
  const fresh = (await get(a._id)) || a;
  const n = roomsToday(fresh);
  if (n >= FREE_ROOMS_PER_DAY) return { error: `Free plan: ${FREE_ROOMS_PER_DAY} room a day – your free room for today is used. Get Hoomie Pro (₹${PRO_PRICE}) for unlimited rooms, or come back tomorrow.`, needPro: true };
  await setFields(a._id, { roomDay: istDay(), roomCount: n + 1 });
  return { ok: true };
}
// Add PRO_DAYS of Pro (on top of any time left). paymentId makes it safe to call twice.
async function grantPro(id, paymentId) {
  const a = await get(id);
  if (!a) return null;
  if (paymentId && (a.payments || []).some((p) => p.id === paymentId)) return a;
  const until = Math.max(Date.now(), a.proUntil || 0) + PRO_DAYS * 86400000;
  return setFields(id, { proUntil: until }, { payments: { $each: [{ id: paymentId || 'manual', at: Date.now(), amount: PRO_PRICE }], $slice: -50 } });
}

function publicAcct(a) {
  const adsToday = a.adDay === today() ? a.adCount || 0 : 0;
  const pro = isPro(a);
  return { id: a._id, pro, proUntil: pro ? a.proUntil : null, plan: { proPrice: PRO_PRICE, proDays: PRO_DAYS, freeRoomsPerDay: FREE_ROOMS_PER_DAY, freeMaxPeople: FREE_MAX_PEOPLE, freeRoomsLeft: pro ? null : Math.max(0, FREE_ROOMS_PER_DAY - roomsToday(a)) }, google: a.googleSub ? { email: a.email, name: a.name, picture: a.picture } : null, tokens: a.tokens, adsLeft: Math.max(0, ADS_PER_DAY - adsToday), roomCost: ROOM_COST, roomHours: ROOM_HOURS, adReward: AD_REWARD };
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
module.exports = { get, setFields, findBy, getMany, isPro, useRoom, grantPro, FREE_MAX_PEOPLE, PRO_PRICE, PRO_DAYS, googleLogin, storeKind, saveRoom, loadRoom, dropRoom, init, create, auth, publicAcct, adStart, adClaim, spend, ROOM_COST, ROOM_HOURS, FREE_TOKENS };
