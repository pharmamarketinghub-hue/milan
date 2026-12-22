// Hoomie Pro: ₹69 for 30 days – unlimited rooms, more people, Ultra quality, no ads.
// Payments go through Razorpay Checkout once RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set on the server
// (Render → Environment). Until then the Pro screen says payments are coming soon.
const crypto = require('crypto');

const KEY_ID = () => (process.env.RAZORPAY_KEY_ID || '').trim();
const KEY_SECRET = () => (process.env.RAZORPAY_KEY_SECRET || '').trim();
const WEBHOOK_SECRET = () => (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
const payOn = () => !!(KEY_ID() && KEY_SECRET());
const safeEq = (a, b) => { a = String(a); b = String(b); return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); };

module.exports = function setupPro({ app, wallet, needAcct, wrap }) {
  const orders = new Map(); // orderId -> {acct, at}  (also kept on the account, so a restart is fine)
  setInterval(() => { const t = Date.now() - 6 * 3600000; for (const [k, v] of orders) if (v.at < t) orders.delete(k); }, 600000).unref();

  app.get('/api/pro', (req, res) => res.json({ payOn: payOn(), price: wallet.PRO_PRICE, days: wallet.PRO_DAYS, freeMaxPeople: wallet.FREE_MAX_PEOPLE }));

  // 1) the page asks for an order
  app.post('/api/pro/order', needAcct(async (req, res, a) => {
    if (!payOn()) return res.status(503).json({ error: 'Payments are being set up – this will be available very soon.' });
    if (!a.googleSub) return res.status(400).json({ error: 'Sign in with Google first, so your unlocked features stay with you on every device.', needLogin: true });
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(KEY_ID() + ':' + KEY_SECRET()).toString('base64') },
      body: JSON.stringify({ amount: wallet.PRO_PRICE * 100, currency: 'INR', receipt: 'hm_' + crypto.randomBytes(6).toString('hex'), notes: { acct: a._id, plan: 'pro30' } }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok || !j.id) { console.error('razorpay order failed', r && r.status, j && j.error && j.error.description); return res.status(502).json({ error: 'Could not start the payment, please try again' }); }
    orders.set(j.id, { acct: a._id, at: Date.now() });
    await wallet.setFields(a._id, { lastOrder: j.id }).catch(() => {});
    res.json({ orderId: j.id, amount: j.amount, currency: 'INR', keyId: KEY_ID(), name: a.name || '', email: a.email || '' });
  }));

  // 2) Razorpay Checkout returns here; the signature proves the payment is real
  app.post('/api/pro/verify', needAcct(async (req, res, a) => {
    const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = req.body || {};
    if (!oid || !pid || !sig || !payOn()) return res.status(400).json({ error: 'Payment details missing' });
    const expect = crypto.createHmac('sha256', KEY_SECRET()).update(oid + '|' + pid).digest('hex');
    if (!safeEq(expect, sig)) return res.status(400).json({ error: 'Payment could not be verified' });
    const o = orders.get(oid);
    if ((o && o.acct !== a._id) || (!o && a.lastOrder !== oid)) return res.status(400).json({ error: 'This payment belongs to another order' });
    orders.delete(oid);
    const r = await wallet.grantPro(a._id, pid);
    res.json({ ok: true, ...wallet.publicAcct(r) });
  }));

  // 3) optional webhook (Razorpay dashboard → Webhooks → payment.captured), in case the page closed before step 2
  app.post('/api/pro/webhook', wrap(async (req, res) => {
    if (!WEBHOOK_SECRET()) return res.status(404).end();
    const raw = req.rawBody || Buffer.from('');
    const expect = crypto.createHmac('sha256', WEBHOOK_SECRET()).update(raw).digest('hex');
    if (!safeEq(expect, req.get('x-razorpay-signature') || '')) return res.status(400).end();
    let ev = {};
    try { ev = JSON.parse(raw.toString('utf8')); } catch {}
    const p = ev?.payload?.payment?.entity;
    if (ev.event === 'payment.captured' && p?.notes?.acct && p.amount >= wallet.PRO_PRICE * 100) await wallet.grantPro(p.notes.acct, p.id);
    res.json({ ok: true });
  }));

  return { payOn };
};
