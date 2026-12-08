// Hoomie wallet client – account, token balance, rewarded ads. Shared by home + room pages.
(function () {
  const KEY = 'hoomie.acct';
  let acct = null;
  try { acct = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  let me = null;
  const subs = new Set();
  let adsCfg = null;

  const headers = () => (acct ? { 'x-hoomie': acct.id + ':' + acct.secret, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' });
  const emit = () => subs.forEach((f) => { try { f(me); } catch {} });
  const toast = (t) => (window.HM?.toast || window.hoomieToast || ((m) => console.log('[Hoomie]', m)))(t);

  /* ---------- in-app dialogs (native confirm()/prompt() are blocked in Android WebView and in-app browsers) ---------- */
  function hmDialog({ title = '', text = '', ok = 'OK', cancel = 'Cancel', value = null, danger = false }) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'hmdlg';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'true');
      const card = document.createElement('div');
      card.className = 'hmdlg-card';
      if (title) { const b = document.createElement('b'); b.textContent = title; card.append(b); }
      if (text) { const p = document.createElement('p'); p.textContent = text; card.append(p); }
      let inp = null;
      if (value != null) {
        inp = document.createElement('input');
        inp.className = 'hmdlg-in'; inp.readOnly = true; inp.value = value;
        inp.onfocus = () => inp.select();
        card.append(inp);
      }
      const row = document.createElement('div');
      row.className = 'hmdlg-row';
      const done = (v) => { wrap.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
      if (cancel) { const c = document.createElement('button'); c.type = 'button'; c.className = 'hmdlg-btn ghost'; c.textContent = cancel; c.onclick = () => done(false); row.append(c); }
      const o = document.createElement('button'); o.type = 'button'; o.className = 'hmdlg-btn' + (danger ? ' danger' : ''); o.textContent = ok; o.onclick = () => done(true); row.append(o);
      card.append(row);
      wrap.append(card);
      wrap.addEventListener('click', (e) => { if (e.target === wrap) done(false); });
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      document.addEventListener('keydown', onKey, true);
      document.body.append(wrap);
      setTimeout(() => (inp || o).focus(), 30);
    });
  }
  window.HMConfirm = (text, ok = 'Yes', opts = {}) => hmDialog({ text, ok, ...opts });
  window.HMCopy = (text, value) => hmDialog({ text, value, ok: 'Done', cancel: null });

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
      setTimeout(() => toast('✅ Signed in with Google – your tokens are saved to your account'), 600);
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
  async function logout() {
    if (!(await window.HMConfirm('Sign out of your Google account on this device?', 'Sign out'))) return;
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
    el.innerHTML = `<button class="gx" aria-label="Close">✕</button><b>Get 40 free tokens</b><p>Sign in with Google: +40 tokens once, and your tokens and rooms stay with you on every phone and laptop.</p>${gBtn('Continue with Google')}`;
    const spot = document.querySelector('#sHome #meetCard');
    if (spot) { el.classList.add('inline'); spot.after(el); } else document.body.appendChild(el);
    el.querySelector('.gx').onclick = () => el.remove();
    el.querySelector('.gbtn').onclick = loginGoogle;
  }

  async function ensure() {
    await claimLogin();
    if (!acct) {
      const r = await fetch('/api/account', { method: 'POST', headers: headers() });
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      acct = { id: j.id, secret: j.secret };
      try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch {}
      setTimeout(() => toast(`🎁 Welcome! You got ${j.tokens} free tokens – sign in with Google for 40 more`), 600);
    }
    return refresh();
  }
  async function refresh() {
    const r = await fetch('/api/me', { headers: headers() });
    if (r.status === 401) { acct = null; try { localStorage.removeItem(KEY); } catch {} return ensure(); }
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
    // old APKs carry Google's test app id – they must keep using the test unit
    const nb = (await window.Capacitor.Plugins?.ScreenShare?.info?.().catch(() => null))?.build || 0;
    const real = nb >= (adsCfg.admobMinBuild || 0) && !adsCfg.admobTesting;
    const unit = real ? adsCfg.admobRewarded : (adsCfg.admobTestUnit || adsCfg.admobRewarded);
    if (!admobReady) { await AdMob.initialize({ initializeForTesting: !real }); admobReady = true; }
    await AdMob.prepareRewardVideoAd({ adId: unit, isTesting: !real });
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
    if (cfg.tokens === false) return; // admin switched tokens off – rooms are free
    document.querySelector('.walletsheet')?.remove();
    const el = document.createElement('div');
    el.className = 'walletsheet';
    el.innerHTML = `<div class="wsbg"></div><div class="wscard">
      <div class="wsgrab"></div>
      ${reason ? `<p class="wsreason">${reason}</p>` : ''}
      <div class="wsbal"><span class="coin">◎</span><b id="wsTokens">${me?.tokens ?? '–'}</b><small>tokens</small></div>
      <ul class="wsinfo">
        <li><b>${me?.roomCost ?? 5} tokens</b> = one room for ${me?.roomHours ?? 5} hours</li>
        <li><b>1 short ad</b> = +1 token</li>
        <li>Anyone in a room can extend it before time runs out</li>
      </ul>
      <button class="primary big block" id="wsAd">▶ Watch ad · +1 token</button>
      <small class="muted" id="wsLeft">${me ? me.adsLeft + ' ads left today' : ''}</small>
      <div class="wsacct" id="wsAcct"></div>
    </div>`;
    document.body.appendChild(el);
    const close = () => el.remove();
    el.querySelector('.wsbg').onclick = close;
    el.querySelector('#wsAd').onclick = () => watchAd();
    (async () => {
      const box = el.querySelector('#wsAcct');
      if (me?.google) {
        box.innerHTML = `<div class="wsuser">${me.google.picture ? `<img src="${me.google.picture}" alt="" referrerpolicy="no-referrer">` : ''}<div><b>${(me.google.name || 'Google account').replace(/</g, '&lt;')}</b><small>${(me.google.email || '').replace(/</g, '&lt;')} · tokens saved</small></div><button class="ghost" id="wsOut">Sign out</button></div>`;
        box.querySelector('#wsOut').onclick = logout;
      } else if (await googleOn()) {
        box.innerHTML = `<p class="wsnote">You are using a guest account. Sign in with Google to get 40 free tokens and keep your tokens and rooms on every device.</p>${gBtn('Continue with Google')}`;
        box.querySelector('.gbtn').onclick = loginGoogle;
      }
    })();
    const upd = (m) => { if (!document.body.contains(el)) return subs.delete(upd); el.querySelector('#wsTokens').textContent = m.tokens; el.querySelector('#wsLeft').textContent = m.adsLeft + ' ads left today'; };
    subs.add(upd);
  }

  function chip() {
    const b = document.createElement('button');
    b.className = 'tokchip';
    b.title = 'Your tokens';
    b.innerHTML = '<span class="coin">◎</span><b>–</b>';
    b.onclick = () => openWallet();
    subs.add((m) => { b.querySelector('b').textContent = m.tokens; b.classList.toggle('low', m.tokens < (m.roomCost || 5)); });
    if (me) b.querySelector('b').textContent = me.tokens;
    return b;
  }

  // settings the Hoomie admin controls (tokens on/off, ads for tokens on/off, offers)
  let cfg = { tokens: true, rewardAds: true, liveRooms: true, promos: [] };
  const cfgReady = fetch('/api/app-config', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
    cfg = { ...cfg, ...j };
    document.documentElement.classList.toggle('no-tokens', cfg.tokens === false);
    document.documentElement.classList.toggle('no-adearn', cfg.rewardAds === false);
    if (me) emit();
    return cfg;
  }).catch(() => cfg);
  window.HW = { ensure, refresh, api, headers, watchAd, openWallet, chip, loginGoogle, logout, onChange: (f) => subs.add(f), get me() { return me; }, get cfg() { return cfg; }, cfgReady };
  // Android app older than the floating-window build: offer a one-tap update
  const APP_BUILD = 26;
  async function updateBanner() {
    try {
      const C = window.Capacitor;
      if (!C?.isNativePlatform?.()) return;
      const hdr = (C.PluginHeaders || []).find((p) => p.name === 'ScreenShare');
      if (!hdr) return;
      // Only nag when the phone itself reports an older build. If the check fails for any reason, stay quiet.
      let have = 0;
      if ((hdr.methods || []).some((m) => m.name === 'info')) {
        let v = null;
        for (let i = 0; i < 3 && !v; i++) { v = await C.Plugins?.ScreenShare?.info?.().catch(() => null); if (!v) await new Promise((r) => setTimeout(r, 800)); }
        if (!v) return;
        have = Number(v.build) || 0;
        if (have >= APP_BUILD) { try { localStorage.removeItem('hoomie.updLater'); } catch {} return; }
      }
      try { const until = Number(localStorage.getItem('hoomie.updLater') || 0); if (until > Date.now()) return; } catch {}
      if (document.querySelector('.updbar')) return;
      const APK = 'https://github.com/pharmamarketinghub-hue/milan/releases/latest/download/Hoomie.apk';
      const el = document.createElement('div');
      el.className = 'updbar';
      el.innerHTML = `<span><b>New Hoomie update</b><small>${have ? `You have build ${have} · new build ${APP_BUILD}. ` : ''}Safer app + new features. If Android says “App not installed”, sign in with Google first (keeps your tokens), uninstall old Hoomie, then install.</small></span><button class="upgo">Update</button><button class="upx" aria-label="Later">✕</button>`;
      el.querySelector('.upgo').onclick = () => {
        const NS = C.Plugins?.ScreenShare;
        if (NS?.openBrowser) NS.openBrowser({ url: APK }).catch(() => window.open(APK, '_blank'));
        else window.open(APK, '_blank');
        toast('Downloading… open the file and tap Install. Your account and tokens stay safe.');
      };
      el.querySelector('.upx').onclick = () => { try { localStorage.setItem('hoomie.updLater', String(Date.now() + 3 * 86400000)); } catch {} el.remove(); };
      document.body.append(el);
    } catch {}
  }
  setTimeout(updateBanner, 2500);

  ensure().then(() => setTimeout(nudge, 3500)).catch((e) => console.warn('wallet', e.message));
})();
