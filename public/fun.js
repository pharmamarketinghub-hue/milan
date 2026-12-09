// Hoomie fun pack: soundboard, voice changer, face filters, seat throws, Shhh!, intermission,
// guess the ending, ghosts and your rank. Loaded after app.js in the room page.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const HMx = () => window.HM || {};
  const store = { get(k, d) { try { const v = localStorage.getItem('hoomie.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('hoomie.' + k, JSON.stringify(v)); } catch {} } };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => HMx().toast?.(m, t);
  let socket = null, ghosts = [], inter = null, guess = { open: false, list: [] };

  /* ======================= SOUNDBOARD (all sounds are made in code) ======================= */
  let AC = null, master = null;
  const ac = () => {
    if (!AC) { AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = 0.55; master.connect(AC.destination); }
    if (AC.state === 'suspended') AC.resume().catch(() => {});
    return AC;
  };
  function tone(f, t, d, type = 'sine', g = 0.3, f2 = null, dest = null) {
    const c = ac(), o = c.createOscillator(), v = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
    v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(g, t + 0.02); v.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(v).connect(dest || master); o.start(t); o.stop(t + d + 0.05); return o;
  }
  function noise(t, d, g = 0.3, type = 'highpass', freq = 6000, q = 0.7) {
    const c = ac(), n = Math.floor(c.sampleRate * d), b = c.createBuffer(1, n, c.sampleRate), ch = b.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), v = c.createGain();
    s.buffer = b; f.type = type; f.frequency.value = freq; f.Q.value = q;
    v.gain.setValueAtTime(g, t); v.gain.exponentialRampToValueAtTime(0.0001, t + d);
    s.connect(f).connect(v).connect(master); s.start(t); s.stop(t + d);
  }
  const SOUNDS = {
    tada() { const t = ac().currentTime; [523, 659, 784].forEach((f, i) => tone(f, t + i * 0.09, 0.25, 'triangle', 0.25)); [1047, 1319, 1568].forEach((f) => tone(f, t + 0.3, 0.9, 'triangle', 0.18)); },
    drum() { const t = ac().currentTime; tone(160, t, 0.18, 'sine', 0.8, 45); tone(160, t + 0.22, 0.18, 'sine', 0.8, 45); noise(t + 0.5, 0.9, 0.35, 'highpass', 7000); },
    horn() { const t = ac().currentTime; [0, 0.22, 0.44].forEach((s, i) => { const d = i === 2 ? 0.7 : 0.18; tone(440, t + s, d, 'sawtooth', 0.22); tone(554, t + s, d, 'sawtooth', 0.18); tone(659, t + s, d, 'sawtooth', 0.12); }); },
    boing() { const t = ac().currentTime; const o = tone(180, t, 0.7, 'sine', 0.5, 700); const l = ac().createOscillator(), lg = ac().createGain(); l.frequency.value = 18; lg.gain.value = 60; l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + 0.75); },
    clap() { const t = ac().currentTime; for (let i = 0; i < 46; i++) noise(t + Math.random() * 1.8, 0.05 + Math.random() * 0.04, 0.25 + Math.random() * 0.2, 'bandpass', 1200 + Math.random() * 1400, 1.2); },
    crickets() { const t = ac().currentTime; for (let k = 0; k < 4; k++) for (let i = 0; i < 3; i++) tone(4400, t + k * 0.5 + i * 0.05, 0.035, 'sine', 0.12); },
    sad() { const t = ac().currentTime; [[233, 0.35], [220, 0.35], [208, 0.35], [196, 1.1]].forEach(([f, d], i) => { const o = tone(f, t + i * 0.42, d, 'sawtooth', 0.22); if (i === 3) { const l = ac().createOscillator(), g = ac().createGain(); l.frequency.value = 6; g.gain.value = 6; l.connect(g).connect(o.frequency); l.start(t + i * 0.42); l.stop(t + i * 0.42 + d); } }); },
    wow() { const c = ac(), t = c.currentTime, o = c.createOscillator(), f = c.createBiquadFilter(), v = c.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(200, t); o.frequency.linearRampToValueAtTime(300, t + 0.4); o.frequency.linearRampToValueAtTime(190, t + 1); f.type = 'bandpass'; f.Q.value = 6; f.frequency.setValueAtTime(400, t); f.frequency.linearRampToValueAtTime(1300, t + 0.45); f.frequency.linearRampToValueAtTime(600, t + 1); v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(0.5, t + 0.08); v.gain.exponentialRampToValueAtTime(0.0001, t + 1.05); o.connect(f).connect(v).connect(master); o.start(t); o.stop(t + 1.1); },
    shh() { const t = ac().currentTime; noise(t, 1.1, 0.35, 'bandpass', 4200, 1.5); },
    steal() { const t = ac().currentTime; tone(900, t, 0.12, 'square', 0.08, 1500); tone(1500, t + 0.12, 0.12, 'square', 0.06, 700); },
  };
  const SFX_LIST = [['tada', '🎉', 'Ta-da'], ['drum', '🥁', 'Ba-dum-tss'], ['horn', '📯', 'Air horn'], ['boing', '🤪', 'Boing'], ['clap', '👏', 'Applause'], ['crickets', '🦗', 'Crickets'], ['sad', '😢', 'Sad trombone'], ['wow', '😮', 'Wooow']];
  const play = (s) => { if (store.get('sfxMute', false) && s !== 'shh') return; try { SOUNDS[s]?.(); } catch {} };

  /* ======================= VOICE CHANGER ======================= */
  const VOICES = [['none', '🙂', 'Normal'], ['chipmunk', '🐿️', 'Chipmunk'], ['deep', '👹', 'Villain'], ['robot', '🤖', 'Robot'], ['echo', '🏔️', 'Echo'], ['radio', '📻', 'Radio']];
  let voice = 'none', vg = null; // vg = { src, dest, nodes:[], out }
  function pitchShifter(c, ratio) {
    // two delay lines swept by sawtooth ramps and cross-faded – a light, real-time pitch shift
    const inp = c.createGain(), out = c.createGain(), win = 0.1, N = Math.floor(c.sampleRate * win * 2);
    const mk = (fn) => { const b = c.createBuffer(1, N, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < N; i++) d[i] = fn(i / N); return b; };
    const shift = ratio > 1 ? (x) => 1 - x : (x) => x; // ramp direction for up / down
    const saw = mk(shift), fade = mk((x) => Math.sin(Math.PI * x) ** 2);
    const depth = Math.abs(1 - ratio) * win * 2;
    const lines = [0, 0.5].map((off) => {
      const d = c.createDelay(1), mod = c.createBufferSource(), mg = c.createGain(), fs = c.createBufferSource(), fg = c.createGain();
      mod.buffer = saw; mod.loop = true; mg.gain.value = depth; mod.connect(mg).connect(d.delayTime);
      fs.buffer = fade; fs.loop = true; fg.gain.value = 0; fs.connect(fg.gain);
      inp.connect(d).connect(fg).connect(out);
      const t = c.currentTime + 0.05 + off * win * 2; mod.start(t); fs.start(t);
      return [d, mod, fs];
    });
    return { inp, out, stop() { lines.forEach(([, m, f]) => { try { m.stop(); f.stop(); } catch {} }); } };
  }
  function buildVoice(kind) {
    const c = ac(); const L = HMx().local; if (!L?.micRaw) return null;
    if (!vg) { vg = { src: c.createMediaStreamSource(new MediaStream([L.micRaw])), dest: c.createMediaStreamDestination(), nodes: [], extra: [] }; vg.out = vg.dest.stream.getAudioTracks()[0]; }
    vg.src.disconnect(); vg.extra.forEach((x) => { try { x.stop?.(); x.disconnect?.(); } catch {} }); vg.extra = [];
    const src = vg.src, dest = vg.dest;
    if (kind === 'chipmunk' || kind === 'deep') {
      const p = pitchShifter(c, kind === 'chipmunk' ? 1.6 : 0.68); src.connect(p.inp); p.out.connect(dest); vg.extra.push(p, p.out);
      if (kind === 'deep') { const lp = c.createBiquadFilter(); lp.type = 'lowshelf'; lp.frequency.value = 300; lp.gain.value = 6; p.out.disconnect(); p.out.connect(lp).connect(dest); vg.extra.push(lp); }
    } else if (kind === 'robot') {
      const rm = c.createGain(), osc = c.createOscillator(); osc.type = 'square'; osc.frequency.value = 55; rm.gain.value = 0; osc.connect(rm.gain); osc.start();
      const d = c.createDelay(0.1), fb = c.createGain(); d.delayTime.value = 0.012; fb.gain.value = 0.55;
      src.connect(rm); rm.connect(d); d.connect(fb).connect(d); d.connect(dest); rm.connect(dest); vg.extra.push(osc, rm, d, fb);
    } else if (kind === 'echo') {
      const d = c.createDelay(1), fb = c.createGain(), wet = c.createGain(); d.delayTime.value = 0.28; fb.gain.value = 0.42; wet.gain.value = 0.6;
      src.connect(dest); src.connect(d); d.connect(fb).connect(d); d.connect(wet).connect(dest); vg.extra.push(d, fb, wet);
    } else if (kind === 'radio') {
      const hp = c.createBiquadFilter(), lp = c.createBiquadFilter(), ws = c.createWaveShaper(), g = c.createGain();
      hp.type = 'highpass'; hp.frequency.value = 600; lp.type = 'lowpass'; lp.frequency.value = 2800;
      const curve = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 3); } ws.curve = curve; g.gain.value = 0.8;
      src.connect(hp).connect(lp).connect(ws).connect(g).connect(dest); vg.extra.push(hp, lp, ws, g);
    } else src.connect(dest);
    return vg.out;
  }
  function setVoice(kind) {
    voice = kind; store.set('voice', kind);
    const H = HMx(), L = H.local;
    if (!L?.micRaw) { renderFun(); return kind !== 'none' && toast('🎤 Turn your mic on – your friends will hear the new voice'); }
    if (kind === 'none') { if (L.mic !== L.micRaw) H.swapTrack(L.mic, L.micRaw); }
    else { const out = buildVoice(kind); if (out && L.mic !== out) H.swapTrack(L.mic, out); }
    renderFun();
    if (kind !== 'none') toast(`${VOICES.find((v) => v[0] === kind)[1]} Your voice is now ${VOICES.find((v) => v[0] === kind)[2]}`);
  }

  /* ======================= FACE FILTERS ======================= */
  const FACES = [['none', '🙂', 'None'], ['shades', '😎', 'Shades'], ['crown', '👑', 'Crown'], ['mooch', '🥸', 'Mooch'], ['love', '😍', 'In love'], ['bunny', '🐰', 'Bunny'], ['party', '🥳', 'Party'], ['clown', '🤡', 'Clown'], ['toon', '🎨', 'Cartoon'], ['retro', '📼', 'Retro']];
  let face = 'none', fv = null; // { video, canvas, ctx, out, timer, box }
  function faceLoop() {
    const f = fv; if (!f) return;
    const { video: v, ctx, canvas: cv } = f;
    if (v.readyState >= 2) {
      const W = cv.width, H = cv.height;
      ctx.filter = face === 'toon' ? 'saturate(2.2) contrast(1.35)' : face === 'retro' ? 'sepia(.85) contrast(1.1) brightness(.95)' : 'none';
      ctx.drawImage(v, 0, 0, W, H); ctx.filter = 'none';
      const b = f.box || { x: W * 0.32, y: H * 0.16, w: W * 0.36, h: H * 0.62 };
      const cx = b.x + b.w / 2, s = b.w;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const em = (ch, x, y, size) => { ctx.font = `${Math.round(size)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; ctx.fillText(ch, x, y); };
      const t = performance.now() / 1000;
      if (face === 'shades') em('🕶️', cx, b.y + b.h * 0.38, s * 0.95);
      if (face === 'crown') em('👑', cx, b.y - s * 0.12, s * 0.7);
      if (face === 'mooch') { ctx.fillStyle = '#1b120c'; ctx.beginPath(); const y = b.y + b.h * 0.66, w = s * 0.34; ctx.ellipse(cx - w / 2, y, w / 2, s * 0.06, -0.25, 0, Math.PI * 2); ctx.ellipse(cx + w / 2, y, w / 2, s * 0.06, 0.25, 0, Math.PI * 2); ctx.fill(); }
      if (face === 'love') { em('😍', cx, b.y + b.h * 0.5, s * 0.25); for (let i = 0; i < 5; i++) { const a = t * 1.5 + i * 1.26; em('💕', cx + Math.cos(a) * s * 0.75, b.y + b.h * 0.35 + Math.sin(a) * s * 0.45, s * 0.2); } }
      if (face === 'bunny') { ctx.fillStyle = '#ffd6e5'; ctx.strokeStyle = '#ff8fb5'; ctx.lineWidth = s * 0.04; [-1, 1].forEach((k) => { ctx.beginPath(); ctx.ellipse(cx + k * s * 0.22, b.y - s * 0.25, s * 0.11, s * 0.32, k * 0.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }); ctx.fillStyle = '#ff7aa8'; ctx.beginPath(); ctx.arc(cx, b.y + b.h * 0.55, s * 0.05, 0, Math.PI * 2); ctx.fill(); }
      if (face === 'party') { ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.moveTo(cx - s * 0.22, b.y + s * 0.02); ctx.lineTo(cx + s * 0.22, b.y + s * 0.02); ctx.lineTo(cx, b.y - s * 0.55); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#ff5466'; ctx.beginPath(); ctx.arc(cx, b.y - s * 0.55, s * 0.06, 0, Math.PI * 2); ctx.fill(); for (let i = 0; i < 8; i++) { const ph = (t * 0.6 + i / 8) % 1; ctx.fillStyle = ['#ff5466', '#4f8cff', '#2fd39a', '#ffd166'][i % 4]; ctx.fillRect((i * 97 + t * 40) % W, ph * H, 8, 12); } }
      if (face === 'clown') { ctx.fillStyle = '#ff2d3d'; ctx.beginPath(); ctx.arc(cx, b.y + b.h * 0.55, s * 0.1, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.arc(cx - s * 0.03, b.y + b.h * 0.52, s * 0.03, 0, Math.PI * 2); ctx.fill(); }
    }
    f.timer = setTimeout(faceLoop, 42);
  }
  async function detectLoop() {
    const f = fv; if (!f || !f.det) return;
    try { const r = await f.det.detect(f.video); if (r && r[0]) { const bb = r[0].boundingBox, k = f.canvas.width / (f.video.videoWidth || f.canvas.width); f.box = { x: bb.x * k, y: bb.y * k, w: bb.width * k, h: bb.height * k }; } } catch {}
    setTimeout(detectLoop, 220);
  }
  function buildFace() {
    const L = HMx().local; if (!L?.camRaw) return null;
    if (!fv) {
      const video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = new MediaStream([L.camRaw]); video.play().catch(() => {});
      const st = L.camRaw.getSettings?.() || {}; const canvas = document.createElement('canvas'); canvas.width = st.width || 640; canvas.height = st.height || 360;
      fv = { video, canvas, ctx: canvas.getContext('2d'), out: null, det: 'FaceDetector' in window ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }) : null };
      fv.out = canvas.captureStream(24).getVideoTracks()[0];
      faceLoop(); detectLoop();
    }
    return fv.out;
  }
  function stopFace() { if (!fv) return; clearTimeout(fv.timer); try { fv.out.stop(); } catch {} fv.video.srcObject = null; fv = null; }
  function setFace(kind) {
    face = kind; store.set('face', kind);
    const H = HMx(), L = H.local;
    if (!L?.camRaw) { renderFun(); return kind !== 'none' && toast('📷 Turn your camera on to wear the filter'); }
    if (kind === 'none') { if (L.camTrack !== L.camRaw) H.swapTrack(L.camTrack, L.camRaw); stopFace(); }
    else { const out = buildFace(); if (out && L.camTrack !== out) H.swapTrack(L.camTrack, out); }
    renderFun();
  }

  /* ======================= SEAT THROWS + SHHH ======================= */
  const layer = () => { let l = $('#funLayer'); if (!l) { l = document.createElement('div'); l.id = 'funLayer'; document.body.append(l); } return l; };
  const seatEl = (id) => document.querySelector(`#fhSeats .fh-seat[data-id="${CSS.escape(id)}"] .fh-av`) || document.querySelector(`#hallSeats .seat[data-id="${CSS.escape(id)}"]`) || document.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
  const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; };
  function flyBetween(fromEl, toEl, ch, opts = {}) {
    const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
    const sx = a.left + a.width / 2, sy = a.top + a.height / 2, ex = b.left + b.width / 2, ey = b.top + b.height / 2;
    const el = document.createElement('span'); el.className = 'funfly'; el.textContent = ch; layer().append(el);
    const peak = Math.min(sy, ey) - 80 - Math.random() * 40;
    const anim = el.animate([
      { transform: `translate(${sx}px, ${sy}px) scale(1.3) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${(sx + ex) / 2}px, ${peak}px) scale(1.1) rotate(${opts.spin ?? 360}deg)`, offset: 0.5 },
      { transform: `translate(${ex}px, ${ey}px) scale(.9) rotate(${(opts.spin ?? 360) * 2}deg)`, opacity: 1 }], { duration: opts.dur || 800, easing: 'cubic-bezier(.33,.66,.5,1)', fill: 'forwards' });
    anim.onfinish = () => { el.remove(); opts.done?.(ex, ey, toEl); };
  }
  function splatAt(x, y, item) {
    const s = document.createElement('span'); s.className = 'funsplat s-' + item; s.style.cssText = `left:${x}px;top:${y}px`;
    s.textContent = item === 'tomato' ? '' : item === 'popcorn' ? '🍿' : item === 'rose' ? '🌸' : item === 'heart' ? '💖' : '✨';
    layer().append(s); setTimeout(() => s.remove(), 1600);
  }
  const VERB = { tomato: 'threw a tomato at', popcorn: 'threw popcorn at', rose: 'threw a rose to', heart: 'sent love to', confetti: 'threw confetti at' };
  function seatThrow(d, emoji) {
    const H = HMx(), me = H.me?.();
    const from = seatEl(d.from), to = seatEl(d.to);
    const land = (x, y, el) => {
      splatAt(x, y, d.item);
      if (el) { el.classList.remove('funhit'); void el.offsetWidth; el.classList.add('funhit'); }
      if (d.to === me) hitMe(d, emoji);
    };
    if (from && to && visible(from) && visible(to)) flyBetween(from, to, emoji, { spin: d.item === 'heart' ? 0 : 540, done: land });
    else if (d.to === me) hitMe(d, emoji);
    if (d.to !== me) toast(`${emoji} ${d.name} ${VERB[d.item] || 'threw at'} ${d.toName || 'someone'}`);
  }
  function hitMe(d, emoji) {
    navigator.vibrate?.(d.item === 'tomato' ? [120, 60, 200] : 60);
    const o = document.createElement('div'); o.className = 'funhitme h-' + d.item;
    o.innerHTML = `<span class="big">${emoji}</span><b>${esc(d.name)} ${esc(VERB[d.item] || 'threw at')} you!</b>`;
    layer().append(o); setTimeout(() => o.classList.add('out'), 1800); setTimeout(() => o.remove(), 2500);
  }
  function seatMenu(id) {
    const H = HMx(); const u = H.users?.().get(id); if (!u) return;
    closeMenu();
    const m = document.createElement('div'); m.id = 'funMenu'; m.className = 'funmenu';
    const self = id === H.me?.();
    m.innerHTML = `<b>${self ? 'Throw at the screen' : esc(u.name)}</b><div class="fmrow">${[['popcorn', '🍿'], ['tomato', '🍅'], ['heart', '❤️'], ['rose', '🌹'], ['confetti', '🎉']].map(([k, e]) => `<button data-t="${k}" title="Throw ${k}">${e}</button>`).join('')}${self ? '' : '<button data-shh="1" class="shh" title="Shhh!">🤫</button>'}</div>`;
    m.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.t) { socket?.emit('cinema:throw', self ? b.dataset.t : { item: b.dataset.t, to: id }); if (self) { m.classList.add('stay'); return; } }
      if (b.dataset.shh) socket?.emit('fun:shh', { to: id });
      closeMenu();
    };
    document.body.append(m);
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  }
  const outside = (e) => { if (!e.target.closest('#funMenu')) closeMenu(); };
  function closeMenu() { $('#funMenu')?.remove(); document.removeEventListener('pointerdown', outside, true); }
  function onShh({ to, toName, name }) {
    const H = HMx(), me = H.me?.();
    play('shh');
    const o = document.createElement('div'); o.className = 'funshh'; o.innerHTML = `<span>🤫</span><b>SHHH!</b><small>${esc(name)} → ${to === me ? 'you' : esc(toName)}</small>`;
    layer().append(o); setTimeout(() => o.remove(), 2000);
    if (to === me) {
      const t = H.local?.mic;
      navigator.vibrate?.([80, 40, 80]);
      if (t && t.enabled) { t.enabled = false; toast(`🤫 ${name} shushed you – your mic is off for 5 seconds`); setTimeout(() => { if (t.readyState === 'live') t.enabled = true; }, 5000); }
    }
  }

  /* ======================= INTERMISSION ======================= */
  let interT = null;
  function renderInter() {
    let o = $('#funInter');
    if (!inter) { o?.remove(); clearInterval(interT); return; }
    const isHost = HMx().isHost?.();
    if (!o) { o = document.createElement('div'); o.id = 'funInter'; o.className = 'funinter'; ($('#stage') || document.body).append(o); }
    o.innerHTML = `<div class="fi-snacks"><span>☕</span><span>🥟</span><span>🍿</span></div><b>INTERMISSION</b><div class="fi-time" id="fiTime"></div><small>Grab chai &amp; samosa – the movie continues on its own</small>
      <div class="fi-btns"><button class="ghost-btn" id="fiGame">🎮 Quick game</button>${isHost ? '<button class="primary" id="fiResume">▶ Resume now</button>' : ''}</div>`;
    $('#fiGame', o).onclick = () => window.HM?.openGames?.();
    if (isHost) $('#fiResume', o).onclick = () => socket?.emit('fun:intermission', { on: false });
    clearInterval(interT);
    const tick = () => { const s = Math.max(0, Math.ceil((inter.endsAt - Date.now()) / 1000)); const el = $('#fiTime'); if (el) el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    tick(); interT = setInterval(tick, 500);
  }

  /* ======================= GHOSTS ======================= */
  function onGhosts(list) { ghosts = Array.isArray(list) ? list : []; HMx().renderHall?.(); }
  function onGhostBack({ name }) {
    play('tada');
    const o = document.createElement('div'); o.className = 'funshh ghostback'; o.innerHTML = `<span>👻</span><b>Welcome back, bhoot!</b><small>${esc(name)} is back from the dead</small>`;
    layer().append(o); setTimeout(() => o.remove(), 2600);
  }
  function onSteal({ ghost, from }) {
    const H = HMx(); if (!H.cinemaOn?.()) return;
    const g = document.querySelector(`#hallSeats .seat[data-id="${CSS.escape('ghost:' + ghost)}"]`), f = seatEl(from);
    if (!g || !f || !visible(g) || !visible(f)) return;
    play('steal');
    flyBetween(f, g, '🍿', { spin: 200, dur: 900, done: (x, y) => { const s = document.createElement('span'); s.className = 'funsteal'; s.style.cssText = `left:${x}px;top:${y}px`; s.textContent = '👻 yum!'; layer().append(s); setTimeout(() => s.remove(), 1500); } });
    if (from === H.me?.()) toast('👻 A ghost stole your popcorn!');
  }

  /* ======================= GUESS THE ENDING ======================= */
  function onGuess(g) { guess = g || { open: false, list: [] }; if (!$('#funSheet')?.classList.contains('hidden')) renderFun(); }

  /* ======================= FUN SHEET ======================= */
  let stats = null;
  async function loadStats() {
    try { const r = await fetch('/api/me/stats', { headers: window.HW?.headers?.() || {} }); if (r.ok) { stats = await r.json(); renderFun(); } } catch {}
  }
  function renderFun() {
    const box = $('#funBody'); if (!box) return;
    const H = HMx(), isHost = H.isHost?.();
    const L = H.local || {};
    const rk = stats?.rank;
    box.innerHTML = `
      ${rk ? `<div class="fun-rank"><span class="fr-e">${rk.emoji}</span><div><b>${esc(rk.name)}</b><small>Level ${rk.level} · ${stats.xp} XP${rk.to ? ` · ${rk.to - stats.xp} XP to ${esc(rk.next)}` : ''}</small><div class="fr-bar"><i style="width:${rk.to ? Math.min(100, ((stats.xp - rk.from) / (rk.to - rk.from)) * 100) : 100}%"></i></div></div><span class="fr-streak">🔥 ${stats.streak}</span></div>` : ''}
      <h4>🔊 Soundboard <button class="linkbtn" id="sfxMute">${store.get('sfxMute', false) ? 'Sounds off' : 'Sounds on'}</button></h4>
      <div class="fun-grid">${SFX_LIST.map(([k, e, n]) => `<button class="fun-b" data-sfx="${k}"><span>${e}</span><small>${n}</small></button>`).join('')}</div>
      <h4>🎙️ Voice changer ${L.micRaw ? '' : '<small class="muted">– turn your mic on</small>'}</h4>
      <div class="fun-chips">${VOICES.map(([k, e, n]) => `<button class="chip${voice === k ? ' on' : ''}" data-voice="${k}">${e} ${n}</button>`).join('')}</div>
      <h4>🎭 Face filters ${L.camRaw ? '' : '<small class="muted">– turn your camera on</small>'}</h4>
      <div class="fun-chips">${FACES.map(([k, e, n]) => `<button class="chip${face === k ? ' on' : ''}" data-face="${k}">${e} ${n}</button>`).join('')}</div>
      <h4>🍅 Throw at a friend</h4>
      <p class="muted small">Turn on the cinema hall 🎬 and tap a friend's seat – throw tomatoes, popcorn, roses or 🤫 Shhh them for 5 seconds.</p>
      <h4>🍿 Intermission</h4>
      ${inter ? `<p class="muted small">Intermission is on.</p>${isHost ? '<button class="ghost-btn" data-inter="off">▶ End intermission</button>' : ''}`
        : isHost ? `<div class="fun-chips"><button class="chip" data-inter="120">2 min</button><button class="chip" data-inter="300">5 min</button><button class="chip" data-inter="600">10 min</button></div>` : '<p class="muted small">The host can start an intermission.</p>'}
      <h4>🔮 Guess the ending</h4>
      ${guess.best ? `<div class="fun-best">🏆 <b>${esc(guess.best.name)}</b> called it: “${esc(guess.best.text)}”</div>` : ''}
      ${!guess.open ? `<form class="fun-guess" id="guessForm"><input id="guessIn" maxlength="200" placeholder="How will it end? Only revealed later…"><button class="primary">🔒 Seal</button></form>` : ''}
      <div class="fun-guesses">${guess.list.map((x) => `<div class="fg${x.mine ? ' mine' : ''}"><span>${guess.open ? '✉️' : '🔒'}</span><div><b>${esc(x.name)}${x.mine ? ' (you)' : ''}</b>${guess.open ? `<p>${esc(x.text)}</p>` : '<p class="muted">Sealed guess</p>'}</div>${guess.open && !x.mine ? `<button class="chip${x.voted ? ' on' : ''}" data-vote="${x.id}">👍 ${x.votes}</button>` : guess.open ? `<small class="muted">👍 ${x.votes}</small>` : ''}</div>`).join('') || '<p class="muted small">No guesses yet – be the first!</p>'}</div>
      ${isHost && guess.list.length ? `<div class="fun-chips">${!guess.open ? '<button class="chip" id="guessOpen">✉️ Open envelopes</button>' : '<button class="chip" id="guessCrown">🔮 Crown the best</button>'}<button class="chip" id="guessClear">New round</button></div>` : ''}
      ${stats ? `<h4>🏅 Badges</h4><div class="fun-badges">${stats.badges.map((b) => `<span class="${b.got ? 'got' : ''}" title="${esc(b.d)}">${b.e}<small>${esc(b.n)}</small></span>`).join('')}</div>` : ''}`;
    box.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.sfx) { socket?.emit('fun:sfx', b.dataset.sfx); }
      else if (b.id === 'sfxMute') { store.set('sfxMute', !store.get('sfxMute', false)); renderFun(); }
      else if (b.dataset.voice) setVoice(b.dataset.voice);
      else if (b.dataset.face) setFace(b.dataset.face);
      else if (b.dataset.inter) socket?.emit('fun:intermission', b.dataset.inter === 'off' ? { on: false } : { on: true, secs: Number(b.dataset.inter) });
      else if (b.dataset.vote) socket?.emit('guess:vote', { id: Number(b.dataset.vote) });
      else if (b.id === 'guessOpen') socket?.emit('guess:open');
      else if (b.id === 'guessCrown') socket?.emit('guess:crown');
      else if (b.id === 'guessClear') socket?.emit('guess:clear');
    };
    const gf = $('#guessForm', box);
    if (gf) gf.onsubmit = (e) => { e.preventDefault(); const v = $('#guessIn', box).value.trim(); if (v) { socket?.emit('guess:add', { text: v }); $('#guessIn', box).value = ''; } };
  }
  function openFun() {
    let s = $('#funSheet');
    if (!s) {
      s = document.createElement('div'); s.id = 'funSheet'; s.className = 'sheet-wrap hidden';
      s.innerHTML = '<div class="sheet funsheet"><div class="grab"></div><div class="fun-head"><h3>🎉 Fun</h3><button class="icon-btn" id="funClose" aria-label="Close">✕</button></div><div id="funBody"></div></div>';
      document.body.append(s);
      s.addEventListener('click', (e) => { if (e.target === s) s.classList.add('hidden'); });
      $('#funClose', s).onclick = () => s.classList.add('hidden');
    }
    s.classList.remove('hidden'); ac(); renderFun(); loadStats();
  }

  /* ======================= wiring ======================= */
  function onSocket(sk) {
    socket = sk;
    sk.on('fun:sfx', ({ s, name, from }) => { play(s); const n = SFX_LIST.find((x) => x[0] === s); if (n && from !== HMx().me?.()) toast(`${n[1]} ${name}: ${n[2]}`); });
    sk.on('fun:shh', onShh);
    sk.on('intermission', (d) => { inter = d; renderInter(); if ($('#funSheet') && !$('#funSheet').classList.contains('hidden')) renderFun(); });
    sk.on('ghosts', onGhosts);
    sk.on('ghost:back', onGhostBack);
    sk.on('ghost:steal', onSteal);
    sk.on('guess', onGuess);
    sk.on('rank', ({ id, rk }) => { const u = HMx().users?.().get(id); if (u) { u.rk = rk; HMx().renderHall?.(); } });
  }
  // re-apply effects after the mic / camera are switched back on
  const micOn = () => { if (voice !== 'none') setTimeout(() => setVoice(voice), 300); };
  const micOff = () => { if (vg) { try { vg.src.disconnect(); vg.extra.forEach((x) => { try { x.stop?.(); } catch {} }); vg.out.stop(); } catch {} vg = null; } };
  const camOn = () => { if (face !== 'none') setTimeout(() => setFace(face), 300); };
  const camOff = () => stopFace();
  voice = 'none'; face = store.get('face', 'none'); // voices start normal each time (less surprising)

  /* ======================= HALL: drag your seat, seat size ======================= */
  const SIZES = [34, 44, 58, 76, 96];
  let seatSize = store.get('seatSize', 1);
  const applySize = () => { const hall = document.getElementById('hall'); if (hall) hall.style.setProperty('--seat', SIZES[seatSize] + 'px'); };
  applySize();
  document.getElementById('seatSmaller')?.addEventListener('click', () => { seatSize = Math.max(0, seatSize - 1); store.set('seatSize', seatSize); applySize(); });
  document.getElementById('seatBigger')?.addEventListener('click', () => { seatSize = Math.min(SIZES.length - 1, seatSize + 1); store.set('seatSize', seatSize); applySize(); });
  let drag = null, dragEndAt = 0;
  const justDragged = () => Date.now() - dragEndAt < 400;
  const seatsBox = document.getElementById('hallSeats');
  if (seatsBox) {
    seatsBox.addEventListener('pointerdown', (e) => {
      const seat = e.target.closest('.seat.movable'); if (!seat) return;
      drag = { seat, id: seat.dataset.id, x: e.clientX, y: e.clientY, on: false, pid: e.pointerId };
    });
    window.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      if (!drag.on) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 10) return;
        drag.on = true; drag.seat.classList.add('dragging');
        const g = drag.seat.querySelector('.sav').cloneNode(true); g.className = 'sav seatghostdrag';
        g.querySelectorAll('video').forEach((v) => v.remove()); if (!g.textContent.trim()) g.textContent = '🎬';
        g.style.cssText = `background:${drag.seat.querySelector('.sav').style.background}`; layer().append(g); drag.g = g;
      }
      e.preventDefault();
      drag.g.style.transform = `translate(${e.clientX - 28}px, ${e.clientY - 28}px)`;
      document.querySelectorAll('#hallSeats .seat.droptarget').forEach((x) => x.classList.remove('droptarget'));
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('#hallSeats .seat');
      if (over && over !== drag.seat && !over.classList.contains('ghost')) over.classList.add('droptarget');
    }, { passive: false });
    const end = (e) => {
      if (!drag || (e.pointerId != null && e.pointerId !== drag.pid)) return;
      if (drag.on) {
        dragEndAt = Date.now();
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('#hallSeats .seat');
        if (over && over !== drag.seat && over.dataset.idx != null && !over.classList.contains('ghost')) { socket?.emit('seat:move', { id: drag.id, to: Number(over.dataset.idx) }); navigator.vibrate?.(20); }
        drag.g?.remove(); drag.seat.classList.remove('dragging');
        document.querySelectorAll('#hallSeats .seat.droptarget').forEach((x) => x.classList.remove('droptarget'));
      }
      drag = null;
    };
    window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }

  window.HMFUN = { justDragged, onSocket, micOn, micOff, camOn, camOff, seatMenu, seatThrow, ghosts: () => ghosts, open: openFun, play };
  const btn = document.getElementById('btnFun'); if (btn) btn.onclick = openFun;
})();
