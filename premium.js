// Hoomie Premium: ₹99/month or ₹799/year, one 7-day free trial per account, and it is shared with your partner.
// Payments go through Razorpay when RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set on the server.
const crypto = require('crypto');

const PLANS = {
  monthly: { label: 'Monthly', amount: 9900, days: 30 },
  yearly: { label: 'Yearly', amount: 79900, days: 365 },
};
const TRIAL_DAYS = 7;
const DAY = 86400000;
const KEY_ID = () => (process.env.RAZORPAY_KEY_ID || '').trim();
const KEY_SECRET = () => (process.env.RAZORPAY_KEY_SECRET || '').trim();
const payOn = () => !!(KEY_ID() && KEY_SECRET());

module.exports = function setupPremium({ app, wallet, needAcct }) {
  const own = (a) => (a?.premiumUntil || 0) > Date.now();
  // Premium if you paid (or are on trial) – or if your partner (both picked each other) has it
  // Paid plans are switched off. Rooms still use tokens (earned free by watching ads);
  // everything that used to be Premium-only is now open to everyone.
  const PLANS_OFF = true;
  async function status(a) {
    // the admin can still switch Premium on for a single account (free 24h rooms, 25 people)
    if (PLANS_OFF) return a && (a.premAdminUntil || 0) > Date.now() ? { active: true, via: 'admin', until: a.premAdminUntil, plan: 'gift' } : { active: false, off: true };
    if (!a) return { active: false };
    if (own(a)) return { active: true, via: 'self', until: a.premiumUntil, plan: a.premiumPlan || 'trial' };
    if (a.partner) {
      const p = await wallet.get(a.partner).catch(() => null);
      if (p && p.partner === a._id && own(p)) return { active: true, via: 'partner', until: p.premiumUntil, plan: p.premiumPlan || 'trial', partnerName: p.pname || p.name || (p.uname ? '@' + p.uname : 'your partner') };
    }
    return { active: false, trialUsed: !!a.trialUsed };
  }
  const isPremium = async (a) => (await status(a)).active;
  async function grant(id, plan, days) {
    const a = await wallet.get(id);
    if (!a) return null;
    const from = Math.max(a.premiumUntil || 0, Date.now());
    const premiumUntil = from + days * DAY;
    await wallet.setFields(id, { premiumUntil, premiumPlan: plan });
    return premiumUntil;
  }

  app.get('/api/premium', needAcct(async (req, res, a) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ...(await status(a)), trialUsed: !!a.trialUsed, payments: payOn(), plans: Object.entries(PLANS).map(([id, p]) => ({ id, label: p.label, price: p.amount / 100, days: p.days })), trialDays: TRIAL_DAYS });
  }));
  app.post('/api/premium/trial', needAcct(async (req, res, a) => {
    if (a.trialUsed) return res.status(400).json({ error: 'You already used your free trial' });
    if (own(a)) return res.status(400).json({ error: 'You already have Premium' });
    await wallet.setFields(a._id, { trialUsed: true });
    const until = await grant(a._id, 'trial', TRIAL_DAYS);
    res.json({ ok: true, until });
  }));

  // Razorpay: 1) create an order on the server, 2) the page opens Razorpay Checkout, 3) verify the signature here
  app.post('/api/premium/order', needAcct(async (req, res, a) => {
    if (!payOn()) return res.status(503).json({ error: 'Payments are being set up – try the free trial for now' });
    const plan = PLANS[req.body?.plan] ? req.body.plan : null;
    if (!plan) return res.status(400).json({ error: 'Pick a plan' });
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(KEY_ID() + ':' + KEY_SECRET()).toString('base64') },
      body: JSON.stringify({ amount: PLANS[plan].amount, currency: 'INR', receipt: 'hm_' + crypto.randomBytes(6).toString('hex'), notes: { acct: a._id, plan } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) { console.error('razorpay order', j); return res.status(502).json({ error: 'Could not start the payment, please try again' }); }
    await wallet.metaSet('order:' + j.id, { acct: a._id, plan, ts: Date.now(), done: false });
    res.json({ orderId: j.id, amount: j.amount, currency: 'INR', keyId: KEY_ID(), plan, name: a.pname || a.name || '', email: a.email || '' });
  }));
  app.post('/api/premium/verify', needAcct(async (req, res, a) => {
    const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = req.body || {};
    if (!oid || !pid || !sig || !payOn()) return res.status(400).json({ error: 'Payment details missing' });
    const expect = crypto.createHmac('sha256', KEY_SECRET()).update(oid + '|' + pid).digest('hex');
    if (expect.length !== String(sig).length || !crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(String(sig)))) return res.status(400).json({ error: 'Payment could not be verified' });
    const o = await wallet.metaGet('order:' + oid);
    if (!o || o.acct !== a._id) return res.status(400).json({ error: 'Unknown order' });
    if (o.done) return res.json({ ok: true, already: true });
    await wallet.metaSet('order:' + oid, { ...o, done: true, pid, paidAt: Date.now() });
    const until = await grant(a._id, o.plan, PLANS[o.plan].days);
    console.log(`[premium] ${a._id} paid ${o.plan} (${pid})`);
    res.json({ ok: true, until });
  }));

  // Premium extras: watch history and the Daily Couple Question archive
  app.get('/api/premium/history', needAcct(async (req, res, a) => {
    res.set('Cache-Control', 'no-store');
    res.json({ items: (a.history || []).slice().reverse() });
  }));
  app.get('/api/premium/dq-archive', needAcct(async (req, res, a) => {
    res.set('Cache-Control', 'no-store');
    const mine = a.dqLog || [];
    let theirs = [], pname = '';
    if (a.partner) { const p = await wallet.get(a.partner); if (p && p.partner === a._id) { theirs = p.dqLog || []; pname = p.pname || p.name || (p.uname ? '@' + p.uname : 'Partner'); } }
    const byDay = new Map();
    for (const x of mine) byDay.set(x.d, { d: x.d, q: x.q, mine: x.a, theirs: '' });
    for (const x of theirs) { const e = byDay.get(x.d); if (e) e.theirs = x.a; } // only days you both answered show their answer
    res.json({ partner: pname, items: [...byDay.values()].sort((x, y) => (x.d < y.d ? 1 : -1)) });
  }));

  async function addHistory(acctId, item) {
    const a = await wallet.get(acctId).catch(() => null);
    if (!a) return;
    const last = (a.history || [])[(a.history || []).length - 1];
    if (last && last.title === item.title && Date.now() - last.ts < 3600000) return;
    await wallet.setFields(acctId, { histAt: Date.now() }, { history: { $each: [{ ...item, ts: Date.now() }], $slice: -100 } });
  }

  return { status, isPremium, addHistory, PLANS };
};
