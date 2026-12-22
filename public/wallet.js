// Hoomie account client – guest account + Google sign-in. Shared by home + room pages. (Coins/tokens removed.)
(function () {
  const KEY = 'hoomie.acct';
  let acct = null;
  try { acct = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  let me = null;
  const subs = new Set();
  let adsCfg = null;

  const headers = () => (acct ? { 'x-hoomie': acct.id + ':' + acct.secret, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' });
  const emit = () => subs.forEach((f) => { try { f(me); } catch {} });
  const toast = (t) => (window.HM?.toast || window.hoomieToast || alert)(t);

  /* ---------- Google sign-in ---------- */
  let authCfg = null;
  const isApp = () => !!window.Capacitor?.isNativePlatform?.() || /HoomieApp/.test(navigator.userAgent);
  async function claimLogin() {
    const u = new URL(location.href);
    const code = u.searchParams.get('login');
    if (!code) return;
    u.searchParams.delete('login');
    history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
    try {
      const r = await fetch('/api/auth/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const j = await r.json();
      if (j.error) return setTimeout(() => toast(j.error), 500);
      acct = { id: j.id, secret: j.secret };
      try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch {}
      setTimeout(() => toast('✅ Signed in with Google'), 600);
    } catch {}
  }
  async function loginGoogle() {
    try {
      const r = await fetch('/api/auth/google/begin', { method: 'POST', headers: headers(), body: JSON.stringify({ app: isApp(), ret: location.pathname + location.search }) });
      const j = await r.json();
      if (j.error) return toast(j.error);
      location.href = j.url;
    } catch { toast('Could not start Google login, check your internet'); }
  }
  function logout() {
    if (!confirm('Sign out of your Google account on this device?')) return;
    acct = null; me = null;
    try { localStorage.removeItem(KEY); } catch {}
    location.reload();
  }
  async function googleOn() {
    if (!authCfg) authCfg = await fetch('/api/auth/config').then((r) => r.json()).catch(() => ({}));
    return !!authCfg.google;
  }
  function gBtn(label) {
    return `<button class="gbtn" type="button"><svg viewBox="0 0 48 48" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg><span>${label}</span></button>`;
  }
  // gentle one-time nudge on the home screen for guests
  async function nudge() {
    if (location.pathname !== '/' || !(await googleOn()) || !me || me.google) return;
    try { if (localStorage.getItem('hoomie.gnudge') === new Date().toDateString()) return; localStorage.setItem('hoomie.gnudge', new Date().toDateString()); } catch {}
    const el = document.createElement('div');
    el.className = 'gnudge';
    el.innerHTML = `<button class="gx" aria-label="Close">✕</button><b>Keep your rooms on every device</b><p>Sign in with Google so your name and rooms stay with you on every phone and laptop.</p>${gBtn('Continue with Google')}`;
    document.body.appendChild(el);
    el.querySelector('.gx').onclick = () => el.remove();
    el.querySelector('.gbtn').onclick = loginGoogle;
  }

  // one shared promise, so two callers at page load never create two guest accounts
  let ensureP = null;
  function ensure() {
    if (!ensureP) ensureP = ensureOnce().finally(() => { ensureP = null; });
    return ensureP;
  }
  async function ensureOnce() {
    await claimLogin();
    if (!acct) {
      const r = await fetch('/api/account', { method: 'POST', headers: headers() });
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      acct = { id: j.id, secret: j.secret };
      try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch {}
      // (coins removed: no welcome-token toast)
    }
    return refresh();
  }
  async function refresh() {
    const r = await fetch('/api/me', { headers: headers() });
    if (r.status === 401) { acct = null; try { localStorage.removeItem(KEY); } catch {} return ensureOnce(); }
    me = await r.json();
    emit();
    return me;
  }
  async function api(url, body) {
    await (me ? Promise.resolve() : ensure());
    const r = await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({ error: 'Server error' }));
    if (typeof j.tokens === 'number' && me) { me.tokens = j.tokens; if (typeof j.adsLeft === 'number') me.adsLeft = j.adsLeft; emit(); }
    return { status: r.status, ...j };
  }

  /* ---------- rewarded ad ---------- */
  const native = () => window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.AdMob;
  let admobReady = false;

  async function showNativeAd() {
    const AdMob = window.Capacitor.Plugins.AdMob;
    adsCfg = adsCfg || (await (await fetch('/api/ads-config')).json());
    if (!admobReady) { await AdMob.initialize({ initializeForTesting: adsCfg.admobTesting }); admobReady = true; }
    await AdMob.prepareRewardVideoAd({ adId: adsCfg.admobRewarded, isTesting: adsCfg.admobTesting });
    const reward = await AdMob.showRewardVideoAd();
    return !!reward;
  }

  function showWebAd(minMs) {
    // Placeholder until AdSense (needs hoomie.in) is approved – a short sponsored card with a timer.
    return new Promise((resolve) => {
      const secs = Math.max(15, Math.ceil(minMs / 1000));
      const el = document.createElement('div');
      el.className = 'adfull';
      el.innerHTML = `<div class="adbox"><span class="adtag">Sponsored · demo</span>
        <img src="/icons/mark.png" alt=""><b>Hoomie – Watch together, feel closer</b>
        <p>Movies, games and calls with your person, wherever they are.</p>
        <div class="adbar"><i></i></div><button class="primary" disabled>Reward in ${secs}s</button>
        <button class="adclose" title="Close">✕</button></div>`;
      document.body.appendChild(el);
      const btn = el.querySelector('.primary'), bar = el.querySelector('.adbar i');
      const t0 = Date.now();
      const iv = setInterval(() => {
        const left = Math.max(0, secs - Math.floor((Date.now() - t0) / 1000));
        bar.style.width = Math.min(100, ((Date.now() - t0) / (secs * 1000)) * 100) + '%';
        if (left > 0) btn.textContent = `Reward in ${left}s`;
        else { clearInterval(iv); btn.disabled = false; btn.textContent = 'Claim +1 token'; }
      }, 200);
      btn.onclick = () => { el.remove(); resolve(true); };
      el.querySelector('.adclose').onclick = () => { clearInterval(iv); el.remove(); resolve(false); };
    });
  }

  let adBusy = false;
  async function watchAd() {
    if (adBusy) return;
    adBusy = true;
    try {
      const s = await api('/api/ad/start');
      if (s.error) return toast(s.error);
      let ok = false;
      if (native()) {
        try { ok = await showNativeAd(); } catch (e) { toast('No ad available right now, try again in a minute'); return; }
      } else ok = await showWebAd(s.minMs);
      if (!ok) return toast('Watch the full ad to get your token');
      const wait = s.minMs - 0;
      const c = await api('/api/ad/claim', { nonce: s.nonce });
      if (c.error) {
        if (/full ad/.test(c.error)) { await new Promise((r) => setTimeout(r, wait)); const c2 = await api('/api/ad/claim', { nonce: s.nonce }); if (!c2.error) return toast('+1 token 🎉'); }
        return toast(c.error);
      }
      toast('+1 token 🎉');
    } finally { adBusy = false; }
  }

  /* ---------- wallet sheet ---------- */
  function openWallet(reason) {
    document.querySelector('.walletsheet')?.remove();
    const el = document.createElement('div');
    el.className = 'walletsheet';
    el.innerHTML = `<div class="wsbg"></div><div class="wscard">
      <div class="wsgrab"></div>
      ${reason ? `<p class="wsreason">${reason}</p>` : ''}
      <h3 class="wstitle">Your account</h3>
      ${me?.pro
        ? `<div class="proline on"><span class="crown">👑</span><div><b>All features unlocked</b><small>Till ${new Date(me.proUntil).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</small></div></div>`
        : `<div class="proline"><div><b>Free plan</b><small>${me?.plan?.freeRoomsPerDay ?? 1} room a day · ${me?.plan?.freeMaxPeople ?? 2} people · with ads</small></div><button class="primary" id="wsPro">Unlock all · ₹${me?.plan?.proPrice ?? 69}</button></div>`}
      <div class="wsacct" id="wsAcct"></div>
    </div>`;
    document.body.appendChild(el);
    const close = () => el.remove();
    el.querySelector('.wsbg').onclick = close;
    el.querySelector('#wsPro')?.addEventListener('click', () => { close(); openPro(); });
    (async () => {
      const box = el.querySelector('#wsAcct');
      if (me?.google) {
        box.innerHTML = `<div class="wsuser">${me.google.picture ? `<img src="${me.google.picture}" alt="" referrerpolicy="no-referrer">` : ''}<div><b>${(me.google.name || 'Google account').replace(/</g, '&lt;')}</b><small>${(me.google.email || '').replace(/</g, '&lt;')}</small></div><button class="ghost" id="wsOut">Sign out</button></div>`;
        box.querySelector('#wsOut').onclick = logout;
      } else if (await googleOn()) {
        box.innerHTML = `<p class="wsnote">You are using a guest account. Sign in to keep your rooms on every device.</p>${gBtn('Continue with Google')}`;
        box.querySelector('.gbtn').onclick = loginGoogle;
      }
    })();
  }

  /* ---------- Hoomie Pro (₹69 / 30 days, Razorpay) ---------- */
  let proCfg = null;
  const loadScript = (src) => new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  function openPro(reason) {
    document.querySelector('.prosheet')?.remove();
    const price = me?.plan?.proPrice ?? 69, days = me?.plan?.proDays ?? 30;
    const el = document.createElement('div');
    el.className = 'walletsheet prosheet';
    el.innerHTML = `<div class="wsbg"></div><div class="wscard">
      <div class="wsgrab"></div>
      ${reason ? `<p class="wsreason">${reason}</p>` : ''}
      <div class="prohead"><span class="crown big">👑</span><h3>Unlock all of Hoomie</h3><p><b>₹${price}</b> for ${days} days</p></div>
      <table class="procmp"><thead><tr><th></th><th>Free</th><th>Unlocked</th></tr></thead><tbody>
        <tr><td>Rooms</td><td>1 a day</td><td><b>Unlimited</b></td></tr>
        <tr><td>People in a room</td><td>2</td><td><b>Up to 12</b></td></tr>
        <tr><td>Screen share quality</td><td>HD</td><td><b>Ultra · 60fps</b></td></tr>
        <tr><td>Ads</td><td>Yes</td><td><b>No ads</b></td></tr>
        <tr><td>Movie file stream</td><td>HD · logo on</td><td><b>Full HD · logo off</b></td></tr>
        <tr><td>Room waits after everyone leaves</td><td>5 hours</td><td><b>24 hours</b></td></tr>
      </tbody></table>
      <button class="primary big block" id="proBuy">${me?.pro ? `Add ${days} more days · ₹${price}` : `Unlock all · ₹${price}`}</button>
      <small class="muted center block">One-time payment by UPI, card or net banking. No auto-renewal.</small>
    </div>`;
    document.body.appendChild(el);
    const close = () => el.remove();
    el.querySelector('.wsbg').onclick = close;
    el.querySelector('#proBuy').onclick = () => buyPro(el.querySelector('#proBuy'), close);
  }
  async function buyPro(btn, close) {
    if (!proCfg) proCfg = await fetch('/api/pro').then((r) => r.json()).catch(() => ({}));
    if (!proCfg.payOn) return toast('Payments are being set up – this will be available very soon.');
    if (!me?.google) {
      if (await googleOn()) { toast('Sign in with Google first, so your unlocked features stay with you on every device'); setTimeout(loginGoogle, 900); }
      return;
    }
    // Inside the Android app, UPI apps open better from the browser: pay on app.hoomie.in with the same Google account
    if (isApp()) {
      const url = location.origin + '/?pro=1';
      const NS = window.Capacitor?.Plugins?.ScreenShare;
      if (NS?.openBrowser) NS.openBrowser({ url }).catch(() => window.open(url, '_blank')); else window.open(url, '_blank');
      return toast('Pay in the browser with the same Google account – everything unlocks here too');
    }
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Opening payment…';
    try {
      const o = await api('/api/pro/order');
      if (o.error) return toast(o.error);
      await loadScript('https://checkout.razorpay.com/v1/checkout.js');
      const rz = new window.Razorpay({
        key: o.keyId, order_id: o.orderId, amount: o.amount, currency: o.currency,
        name: 'Hoomie', description: `All features for ${me?.plan?.proDays ?? 30} days`,
        prefill: { name: o.name || '', email: o.email || '' }, theme: { color: '#f0203a' },
        handler: async (resp) => {
          const v = await api('/api/pro/verify', resp);
          if (v.error) return toast(v.error);
          await refresh();
          close?.();
          toast('👑 Everything is unlocked! Ads are off and your rooms are unlimited.');
          setTimeout(() => location.reload(), 1500);
        },
      });
      rz.on('payment.failed', (e) => toast('Payment failed: ' + (e?.error?.description || 'please try again')));
      rz.open();
    } catch { toast('Could not open the payment, check your internet and try again'); }
    finally { btn.disabled = false; btn.textContent = old; }
  }

  function chip() {
    const b = document.createElement('button');
    // account button (no coins any more): Google photo when signed in, a person icon for guests
    b.className = 'acctchip';
    b.title = 'Your account';
    b.setAttribute('aria-label', 'Your account');
    const paint = (m) => { b.classList.toggle('pro', !!m?.pro); b.innerHTML = (m?.google?.picture ? `<img src="${m.google.picture}" alt="" referrerpolicy="no-referrer">` : '<svg class="ic"><use href="/icons.svg#i-users"/></svg>') + (m?.pro ? '<i class="pcrown">👑</i>' : ''); };
    paint(me); subs.add(paint);
    b.onclick = () => openWallet();
    return b;
  }

  window.HW = { ensure, refresh, api, headers, watchAd, openWallet, openPro, chip, loginGoogle, logout, onChange: (f) => subs.add(f), get me() { return me; } };
  // Android app older than the floating-window build: offer a one-tap update
  const APP_BUILD = 23;
  async function updateBanner() {
    try {
      const C = window.Capacitor;
      if (!C?.isNativePlatform?.()) return;
      const hdr = (C.PluginHeaders || []).find((p) => p.name === 'ScreenShare');
      if (!hdr) return;
      if ((hdr.methods || []).some((m) => m.name === 'info')) {
        const v = await C.Plugins?.ScreenShare?.info?.().catch(() => null);
        if ((v?.build || 0) >= APP_BUILD) return;
      }
      if (sessionStorage.getItem('hoomie.updLater')) return;
      const APK = 'https://github.com/pharmamarketinghub-hue/milan/releases/latest/download/Hoomie.apk';
      const el = document.createElement('div');
      el.className = 'updbar';
      el.innerHTML = '<span><b>New Hoomie update</b><small>New: your notifications stay hidden while you share your screen</small></span><button class="upgo">Update</button><button class="upx" aria-label="Later">✕</button>';
      el.querySelector('.upgo').onclick = () => {
        const NS = C.Plugins?.ScreenShare;
        if (NS?.openBrowser) NS.openBrowser({ url: APK }).catch(() => window.open(APK, '_blank'));
        else window.open(APK, '_blank');
        toast('Downloading… open the file and tap Install. Your account stays safe.');
      };
      el.querySelector('.upx').onclick = () => { sessionStorage.setItem('hoomie.updLater', '1'); el.remove(); };
      document.body.append(el);
    } catch {}
  }
  setTimeout(updateBanner, 2500);

  ensure().then(() => { if (/[?&]pro=1/.test(location.search)) { history.replaceState(null, '', location.pathname); setTimeout(() => openPro(), 400); } setTimeout(nudge, 3500); }).catch((e) => console.warn('wallet', e.message));
})();
