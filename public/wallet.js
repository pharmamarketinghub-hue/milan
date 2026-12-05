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
  const toast = (t) => (window.HM?.toast || window.hoomieToast || alert)(t);

  async function ensure() {
    if (!acct) {
      const r = await fetch('/api/account', { method: 'POST', headers: headers() });
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      acct = { id: j.id, secret: j.secret };
      try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch {}
      setTimeout(() => toast(`🎁 Welcome! You got ${j.tokens} free tokens`), 600);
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
      <div class="wsbal"><span class="coin">◎</span><b id="wsTokens">${me?.tokens ?? '–'}</b><small>tokens</small></div>
      <ul class="wsinfo">
        <li><b>${me?.roomCost ?? 5} tokens</b> = one room for ${me?.roomHours ?? 5} hours</li>
        <li><b>1 short ad</b> = +1 token</li>
        <li>Anyone in a room can extend it before time runs out</li>
      </ul>
      <button class="primary big block" id="wsAd">▶ Watch ad · +1 token</button>
      <small class="muted" id="wsLeft">${me ? me.adsLeft + ' ads left today' : ''}</small>
    </div>`;
    document.body.appendChild(el);
    const close = () => el.remove();
    el.querySelector('.wsbg').onclick = close;
    el.querySelector('#wsAd').onclick = () => watchAd();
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

  window.HW = { ensure, refresh, api, headers, watchAd, openWallet, chip, onChange: (f) => subs.add(f), get me() { return me; } };
  ensure().catch((e) => console.warn('wallet', e.message));
})();
