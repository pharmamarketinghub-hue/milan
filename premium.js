// Our Story: watch history and the Daily Couple Question archive, free for everyone.
// (Paid Premium plans and Razorpay payments have been removed.)
module.exports = function setupPremium({ app, wallet, needAcct }) {
  // Premium no longer exists: every account is a normal account
  const status = async () => ({ active: false, off: true });
  const isPremium = async () => false;

  app.get('/api/premium', needAcct(async (req, res) => { res.set('Cache-Control', 'no-store'); res.json(await status()); }));

  // Watch history and the Daily Couple Question archive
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

  return { status, isPremium, addHistory };
};
