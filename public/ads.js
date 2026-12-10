// Hoomie ads: Monetag vignette on page loads (web + Android app) and AdMob video interstitials
// on Android at random breaks and mid-movie. Never while you share your screen, in PiP/split,
// in Sleep mode or while recording a voice note. Each ad network turns on only when its id is set.
(() => {
  const GAP = 5 * 60e3;               // at least 5 min between two video ads
  const MOVIE_MIN = 20, MOVIE_MAX = 30; // mid-movie ad every 20–30 min of watching
  const ls = { get: (k) => { try { return +localStorage.getItem(k) || 0; } catch { return 0; } }, set: (k, v) => { try { localStorage.setItem(k, String(v)); } catch {} } };
  let cfg = null;
  const getCfg = async () => cfg || (cfg = await fetch('/api/ads-config').then((r) => r.json()).catch(() => ({})));
  const AdMob = () => window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.AdMob;
  const body = () => document.body?.classList || { contains: () => false };

  const isPro = () => !!window.HW?.me?.pro;
  function busy() {
    const R = window.HoomieRoom;
    if (isPro()) return true; // Hoomie Pro: no ads at all
    if (document.hidden) return true;
    if (['sleephide', 'pip', 'mw', 'recording'].some((c) => body().contains(c))) return true;
    if (R?.sharing?.()) return true;           // your screen goes to friends: never cover it with an ad
    if (document.querySelector('.adfull')) return true; // a rewarded ad is already open
    return false;
  }

  /* ---------- Monetag vignette: Monetag decides how often it shows ---------- */
  async function monetag() {
    const c = await getCfg();
    const zone = String(c.monetagZone || '').replace(/\D/g, '');
    if (!zone || busy()) return;
    const s = document.createElement('script');
    s.dataset.zone = zone;
    s.src = 'https://n6wxm.com/vignette.min.js';
    (document.body || document.documentElement).appendChild(s);
  }

  /* ---------- Monetag In-Page Push: small picture ads that pop in now and then (web app + Android app) ---------- */
  async function inpage() {
    const c = await getCfg();
    const zone = String(c.monetagInpage || '').replace(/\D/g, '');
    if (!zone) return;
    const s = document.createElement('script');
    s.dataset.zone = zone;
    s.src = 'https://nap5k.com/tag.min.js';
    (document.body || document.documentElement).appendChild(s);
  }
  // Monetag puts its ads in iframes right under <html>: hide them whenever an ad must not show
  // (screen share, PiP/split, Sleep mode, voice note), so they never reach friends' screens
  const st = document.createElement('style');
  st.textContent = 'html.noads > iframe, html.noads > div:not([id]) { display: none !important; }';
  document.documentElement.appendChild(st);
  setInterval(() => document.documentElement.classList.toggle('noads', busy() && !document.hidden), 700);

  /* ---------- AdMob video interstitial (Android app) ---------- */
  let ready = false, loading = null, showing = false;
  async function prepare() {
    const A = AdMob(), c = await getCfg();
    if (!A || !c.admobInterstitial) return false;
    if (ready) return true;
    if (!loading) loading = (async () => {
      try {
        if (!window.__admobInit) { await A.initialize({ initializeForTesting: !!c.admobTesting }); window.__admobInit = true; }
        await A.prepareInterstitial({ adId: c.admobInterstitial, isTesting: false });
        ready = true;
      } catch { ready = false; }
      loading = null;
    })();
    await loading;
    return ready;
  }
  async function video(reason) {
    if (showing || busy() || Date.now() - ls.get('adLastVideo') < GAP) return false;
    if (!(await prepare())) return false;
    if (busy()) return false;
    showing = true;
    try { await AdMob().showInterstitial(); ls.set('adLastVideo', Date.now()); }
    catch {}
    showing = false; ready = false;
    prepare(); // load the next one in the background
    return true;
  }

  /* ---------- when ads come ---------- */
  // random breaks: leaving a room, a game ending, opening the app
  function maybe(reason, chance = 0.5) { if (Math.random() < chance) setTimeout(() => video(reason), 600 + Math.random() * 1500); }

  // mid-movie: count only minutes actually spent watching, then show at a random 20–30 min mark
  let watched = 0, nextAt = (MOVIE_MIN + Math.random() * (MOVIE_MAX - MOVIE_MIN)) * 60;
  setInterval(() => {
    const R = window.HoomieRoom;
    if (!R?.watching?.() || busy()) return;
    watched += 5;
    if (watched >= nextAt) {
      video('movie').then((ok) => {
        if (ok) { watched = 0; nextAt = (MOVIE_MIN + Math.random() * (MOVIE_MAX - MOVIE_MIN)) * 60; }
        else watched = nextAt - 60; // try again in about a minute
      });
    }
  }, 5000);

  window.HoomieAds = { video, maybe, monetag, inpage };
  const boot = async () => {
    try { await window.HW?.ensure?.(); } catch {}
    if (isPro()) return; // no ad scripts are even loaded for Pro
    setTimeout(monetag, 1500 + Math.random() * 2500);
    setTimeout(inpage, 4000 + Math.random() * 4000);
    prepare();
    if (!/\/r\//.test(location.pathname)) maybe('open', 0.35);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
