/* Hoomie – cute 3D Ludo board (three.js). Draws the server's game state, animates hops,
   dice and captures, and estimates live win chances. Falls back to the 2D board if WebGL is missing. */
(() => {
  'use strict';
  const SLOT = { red: 0, green: 1, yellow: 2, blue: 3 }; // yard: top-left, top-right, bottom-right, bottom-left
  const COL = {
    red: { hex: 0xff5f78, css: '#ff5f78', lt: '#ffaab6' }, green: { hex: 0x3fd18f, css: '#3cc98a', lt: '#9ae8c2' },
    yellow: { hex: 0xffc53a, css: '#f7bd2a', lt: '#ffe08a' }, blue: { hex: 0x4aa6ff, css: '#4aa0f5', lt: '#a6d2ff' },
  };
  const STARTS = { red: 0, green: 13, yellow: 26, blue: 39 };
  const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
  const PATH = [];
  const seg = (x, y, dx, dy, n) => { for (let i = 0; i < n; i++) PATH.push([x + dx * i, y + dy * i]); };
  seg(1, 6, 1, 0, 5); seg(6, 5, 0, -1, 6); seg(7, 0, 0, 0, 1); seg(8, 0, 0, 1, 6); seg(9, 6, 1, 0, 6); seg(14, 7, 0, 0, 1);
  seg(14, 8, -1, 0, 6); seg(8, 9, 0, 1, 6); seg(7, 14, 0, 0, 1); seg(6, 14, 0, -1, 6); seg(5, 8, -1, 0, 6); seg(0, 7, 0, 0, 1); seg(0, 6, 0, 0, 1);
  const HOME = [(k) => [1 + k, 7], (k) => [7, 1 + k], (k) => [13 - k, 7], (k) => [7, 13 - k]];
  const YO = [[0, 0], [9, 0], [9, 9], [0, 9]], SLOTS = [[2, 2], [4, 2], [2, 4], [4, 4]];
  const FIN = [[-0.95, 0], [0, -0.95], [0.95, 0], [0, 0.95]], OFF4 = [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]];
  const CAM_AZ = [-Math.PI / 2, Math.PI, Math.PI / 2, 0];
  const TOP = 0.26;

  const webgl = (() => { try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl'))); } catch { return false; } })();
  const L3 = { ready: false, failed: !webgl, colors: COL, el: null, oddsEl: document.createElement('div') };
  L3.oddsEl.className = 'lodds';
  const st = document.createElement('style'); st.textContent = `.ludo3d{position:relative;width:min(480px,94vw);aspect-ratio:1;border-radius:18px;overflow:hidden;background:radial-gradient(110% 90% at 50% 30%,#3a2630,#15151c 75%)}.ludo3d canvas{display:block;width:100%!important;height:100%!important;touch-action:pan-y;cursor:grab}.lodds{width:100%;background:var(--panel);border-radius:16px;padding:10px 12px}.lodds-h{font-weight:700;margin-bottom:4px}.lodds-r{display:grid;grid-template-columns:12px minmax(0,90px) minmax(0,1fr) 48px;gap:8px;align-items:center;margin:6px 0;font-size:14px}.lodds-r i{width:12px;height:12px;border-radius:50%}.lodds-r span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lodds-bar{height:10px;border-radius:6px;background:#ffffff1a;overflow:hidden}.lodds-bar b{display:block;height:100%;border-radius:6px;transition:width .4s}.lodds-v{text-align:right;font-weight:700;font-variant-numeric:tabular-nums}.lodds-n{opacity:.6;font-size:12px}`; document.head.append(st);
  window.HoomieLudo3D = L3;

  L3.load = () => {
    if (L3.failed || L3.ready || L3._loading) return;
    L3._loading = true;
    const done = () => { try { if (!window.THREE) throw new Error('no three'); init(); L3.ready = true; } catch (e) { console.warn('3D Ludo off:', e); L3.failed = true; } L3.onReady?.(); };
    if (window.THREE) return done();
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'; s.onload = done; s.onerror = () => { const v = document.createElement('script'); v.src = '/vendor/three.min.js'; v.onload = done; v.onerror = () => { L3.failed = true; L3.onReady?.(); }; document.head.append(v); };
    document.head.append(s);
  };

  /* ------------------------------------------------------------------ rules for the win-chance simulation */
  function simLegal(tok, r) { const out = []; tok.forEach((p, t) => { if ((p < 0 && r === 6) || (p >= 0 && p + r <= 56)) out.push(t); }); return out; }
  function simThreat(T, color, idx) {
    for (const c in T) { if (c === color) continue; for (const q of T[c]) { if (q < 0 || q > 50) continue; const d = (idx - (STARTS[c] + q) % 52 + 52) % 52; if (d >= 1 && d <= 6 && q + d <= 50) return true; } }
    return false;
  }
  function simPick(T, color, r, ms) {
    let best = ms[0], bs = -1e9;
    for (const t of ms) {
      const p = T[color][t], np = p < 0 ? 0 : p + r; let s = np + Math.random() * 40;
      if (np === 56) s += 1000; if (p < 0) s += 300; if (np > 50 && p <= 50) s += 150;
      if (np <= 50) { const idx = (STARTS[color] + np) % 52; if (SAFE.has(idx)) s += 80; else { for (const c in T) if (c !== color) for (const q of T[c]) if (q >= 0 && q <= 50 && (STARTS[c] + q) % 52 === idx) s += 500; if (simThreat(T, color, idx)) s -= 220; } }
      if (s > bs) { bs = s; best = t; }
    }
    return best;
  }
  function simulate(base, order, turn) {
    const T = {}; for (const c in base) T[c] = base[c].slice();
    let ti = turn, guard = 0;
    while (guard++ < 4000) {
      const c = order[ti]; let six = 0;
      for (;;) {
        const r = 1 + ((Math.random() * 6) | 0); if (r === 6 && ++six === 3) break;
        let extra = r === 6; const ms = simLegal(T[c], r);
        if (ms.length) {
          const t = simPick(T, c, r, ms), p = T[c][t], np = p < 0 ? 0 : p + r; T[c][t] = np;
          if (np <= 50) { const idx = (STARTS[c] + np) % 52; if (!SAFE.has(idx)) for (const o in T) if (o !== c) T[o].forEach((q, k) => { if (q >= 0 && q <= 50 && (STARTS[o] + q) % 52 === idx) { T[o][k] = -1; extra = true; } }); }
          if (np === 56) { extra = true; if (T[c].every((q) => q === 56)) return c; }
        }
        if (!extra) break;
      }
      ti = (ti + 1) % order.length;
    }
    return order[turn];
  }
  let oddsGen = 0;
  function runOdds(G, nameOf) {
    const gen = ++oddsGen;
    const rows = G.players.map((p) => ({ id: p.id, color: G.colors[p.id], name: nameOf(p.id) }));
    const paint = (pct, note) => {
      L3.oddsEl.innerHTML = '';
      const h = document.createElement('div'); h.className = 'lodds-h'; h.textContent = 'Win chance'; L3.oddsEl.append(h);
      for (const r of rows) {
        const row = document.createElement('div'); row.className = 'lodds-r';
        const dot = document.createElement('i'); dot.style.background = COL[r.color].css;
        const nm = document.createElement('span'); nm.textContent = r.name;
        const bar = document.createElement('div'); bar.className = 'lodds-bar';
        const b = document.createElement('b'); b.style.width = (pct[r.id] || 0).toFixed(1) + '%'; b.style.background = COL[r.color].css; bar.append(b);
        const v = document.createElement('span'); v.className = 'lodds-v'; const x = pct[r.id] || 0; v.textContent = x.toFixed(x > 0 && x < 10 ? 1 : 0) + '%';
        row.append(dot, nm, bar, v); L3.oddsEl.append(row);
      }
      const n = document.createElement('small'); n.className = 'lodds-n'; n.textContent = note; L3.oddsEl.append(n);
    };
    if (G.phase === 'over') { const pct = {}; G.players.forEach((p) => (pct[p.id] = p.id === G.winner ? 100 : 0)); return paint(pct, 'Game over'); }
    const alive = G.players.map((p) => p.id).filter((id) => !(G.winners || []).includes(id));
    const order = alive.map((id) => G.colors[id]);
    let turn = Math.max(0, order.indexOf(G.colors[G.players[G.turn]?.id]));
    const byColor = {}; for (const id of alive) byColor[G.colors[id]] = id;
    const wins = {}; let n = 0; const N = 400;
    const step = () => {
      if (gen !== oddsGen) return;
      const t0 = performance.now();
      while (n < N && performance.now() - t0 < 10) { const c = simulate(G.tokens, order, turn); wins[byColor[c]] = (wins[byColor[c]] || 0) + 1; n++; }
      const pct = {}; for (const id in wins) pct[id] = (100 * wins[id]) / n;
      paint(pct, `From ${n} quick simulated finishes of this game`);
      if (n < N) setTimeout(step, 0);
    };
    setTimeout(step, 40);
  }
  // per-device record
  const REC = 'hoomie.ludo.rec';
  const rec = () => { try { return JSON.parse(localStorage.getItem(REC)) || { g: 0, w: 0 }; } catch { return { g: 0, w: 0 }; } };
  L3.record = rec;

  /* ------------------------------------------------------------------ scene */
  let R, scene, cam, dice, plate, tokens = {}, az = 0, pol = 0.72, rad = 24;
  const tweens = [];
  const anim = (ms, fn) => new Promise((res) => tweens.push({ t0: performance.now(), ms: Math.max(1, ms), fn, res }));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let rolling = false, movable = [], looping = false;

  function init() {
    const T = window.THREE;
    L3.el = document.createElement('div'); L3.el.className = 'ludo3d';
    R = new T.WebGLRenderer({ antialias: true, alpha: true });
    R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); R.shadowMap.enabled = true; R.shadowMap.type = T.PCFSoftShadowMap;
    L3.el.append(R.domElement);
    scene = new T.Scene(); cam = new T.PerspectiveCamera(38, 1, 0.1, 120);
    scene.add(new T.HemisphereLight(0xffffff, 0xffcfb8, 0.78));
    const sun = new T.DirectionalLight(0xffffff, 0.8); sun.position.set(-7, 16, 9); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11 }); sun.shadow.bias = -0.0005; scene.add(sun);

    // board texture
    const S = 1050, C = 70, cv = document.createElement('canvas'); cv.width = cv.height = S; const x = cv.getContext('2d');
    const rr = (X, Y, W, H, r, f) => { x.fillStyle = f; x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + W, Y, X + W, Y + H, r); x.arcTo(X + W, Y + H, X, Y + H, r); x.arcTo(X, Y + H, X, Y, r); x.arcTo(X, Y, X + W, Y, r); x.fill(); };
    const circ = (X, Y, r, f) => { x.fillStyle = f; x.beginPath(); x.arc(X, Y, r, 0, 7); x.fill(); };
    const star = (X, Y, r, f) => { x.fillStyle = f; x.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * 0.45 : r; x.lineTo(X + Math.cos(a) * q, Y + Math.sin(a) * q); } x.fill(); };
    const cell = (a, b, f) => { x.fillStyle = f; x.fillRect(a * C, b * C, C, C); x.strokeStyle = '#ead9c9'; x.lineWidth = 3; x.strokeRect(a * C + 1.5, b * C + 1.5, C - 3, C - 3); };
    const BYSLOT = ['red', 'green', 'yellow', 'blue'];
    x.fillStyle = '#fffaf4'; x.fillRect(0, 0, S, S);
    YO.forEach(([ox, oy], s) => {
      const c = COL[BYSLOT[s]];
      x.fillStyle = c.css; x.fillRect(ox * C, oy * C, 6 * C, 6 * C); rr((ox + 0.6) * C, (oy + 0.6) * C, 4.8 * C, 4.8 * C, 34, '#fffaf4');
      for (const [a, b] of SLOTS) { circ((ox + a) * C, (oy + b) * C, 0.6 * C, c.lt); circ((ox + a) * C, (oy + b) * C, 0.42 * C, '#fffaf4'); }
    });
    PATH.forEach(([a, b]) => cell(a, b, '#fffaf4'));
    BYSLOT.forEach((col, s) => { cell(...PATH[STARTS[col]], COL[col].lt); for (let k = 0; k < 5; k++) cell(...HOME[s](k), COL[col].lt); });
    SAFE.forEach((i) => { const [a, b] = PATH[i]; star((a + 0.5) * C, (b + 0.5) * C, C * 0.36, [0, 13, 26, 39].includes(i) ? '#ffffffcc' : '#d9c5b3'); });
    const tri = (pts, f) => { x.fillStyle = f; x.beginPath(); pts.forEach(([a, b]) => x.lineTo(a * C, b * C)); x.fill(); };
    tri([[6, 6], [6, 9], [7.5, 7.5]], COL.red.css); tri([[6, 6], [9, 6], [7.5, 7.5]], COL.green.css); tri([[9, 6], [9, 9], [7.5, 7.5]], COL.yellow.css); tri([[6, 9], [9, 9], [7.5, 7.5]], COL.blue.css);
    const tex = new T.CanvasTexture(cv); tex.anisotropy = R.capabilities.getMaxAnisotropy();
    const top = new T.Mesh(new T.PlaneGeometry(15, 15), new T.MeshStandardMaterial({ map: tex, roughness: 0.8 })); top.rotation.x = -Math.PI / 2; top.position.y = TOP - 0.005; top.receiveShadow = true; scene.add(top);
    const base = new T.Mesh(new T.BoxGeometry(15.8, 0.5, 15.8), new T.MeshStandardMaterial({ color: 0xff8f8f, roughness: 0.6 })); base.castShadow = base.receiveShadow = true; scene.add(base);
    const ground = new T.Mesh(new T.CircleGeometry(30, 48), new T.ShadowMaterial({ opacity: 0.3 })); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.25; ground.receiveShadow = true; scene.add(ground);

    // cute buddies
    const SPH = new T.SphereGeometry(1, 24, 18);
    const BLACK = new T.MeshStandardMaterial({ color: 0x2a1f2a, roughness: 0.3 }), WHITE = new T.MeshBasicMaterial({ color: 0xffffff });
    const PINK = new T.MeshStandardMaterial({ color: 0xff8fa8, roughness: 0.6, transparent: true, opacity: 0.85 });
    const buddy = (color) => {
      const g = new T.Group(), m = new T.MeshStandardMaterial({ color: COL[color].hex, roughness: 0.32 }), dk = new T.MeshStandardMaterial({ color: new T.Color(COL[color].hex).multiplyScalar(0.72), roughness: 0.5 });
      const add = (geo, mat, X, Y, Z, sx, sy, sz) => { const o = new T.Mesh(geo, mat); o.position.set(X, Y, Z); if (sx) o.scale.set(sx, sy, sz); o.castShadow = true; g.add(o); return o; };
      add(new T.CylinderGeometry(0.3, 0.33, 0.1, 28), dk, 0, 0.05, 0);
      add(SPH, m, 0, 0.36, 0, 0.3, 0.34, 0.3); add(SPH, m, 0, 0.78, 0, 0.24, 0.23, 0.24);
      add(SPH, m, -0.15, 0.97, 0, 0.075, 0.075, 0.075); add(SPH, m, 0.15, 0.97, 0, 0.075, 0.075, 0.075);
      for (const s of [-1, 1]) { add(SPH, BLACK, s * 0.085, 0.81, 0.212, 0.045, 0.052, 0.03); add(SPH, WHITE, s * 0.085 - 0.015, 0.83, 0.24, 0.014, 0.014, 0.01); add(SPH, PINK, s * 0.15, 0.75, 0.178, 0.045, 0.028, 0.02); }
      const sm = new T.Mesh(new T.TorusGeometry(0.04, 0.011, 8, 16, Math.PI), BLACK); sm.position.set(0, 0.745, 0.232); sm.rotation.z = Math.PI; g.add(sm);
      const ring = new T.Mesh(new T.TorusGeometry(0.4, 0.045, 10, 40), new T.MeshBasicMaterial({ color: 0xffffff })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04; ring.visible = false; g.add(ring);
      g.visible = false; scene.add(g); return { g, ring };
    };
    for (const color of Object.keys(COL)) tokens[color] = [0, 1, 2, 3].map((t) => { const b = buddy(color); const tk = { ...b, color, t, x: 0, z: 0, y: TOP, s: 1 }; b.g.traverse((o) => (o.userData.tk = tk)); return tk; });

    // dice
    const face = (n) => {
      const k = document.createElement('canvas'); k.width = k.height = 128; const d = k.getContext('2d'); d.fillStyle = '#fffdf9'; d.fillRect(0, 0, 128, 128);
      const P = { 1: [[64, 64]], 2: [[36, 36], [92, 92]], 3: [[34, 34], [64, 64], [94, 94]], 4: [[36, 36], [92, 36], [36, 92], [92, 92]], 5: [[34, 34], [94, 34], [64, 64], [34, 94], [94, 94]], 6: [[38, 32], [90, 32], [38, 64], [90, 64], [38, 96], [90, 96]] }[n];
      d.fillStyle = n === 1 ? '#ff5f78' : '#3a2a33'; for (const [a, b] of P) { d.beginPath(); d.arc(a, b, n === 1 ? 16 : 11, 0, 7); d.fill(); }
      d.strokeStyle = '#efe2d6'; d.lineWidth = 6; d.strokeRect(3, 3, 122, 122);
      return new T.MeshStandardMaterial({ map: new T.CanvasTexture(k), roughness: 0.4 });
    };
    dice = new T.Mesh(new T.BoxGeometry(0.95, 0.95, 0.95), [3, 4, 1, 6, 2, 5].map(face)); dice.castShadow = true; dice.rotation.order = 'YXZ'; scene.add(dice);
    plate = new T.Mesh(new T.TorusGeometry(0.75, 0.07, 12, 48), new T.MeshStandardMaterial({ color: 0xffffff, emissive: 0x222222 })); plate.rotation.x = -Math.PI / 2; plate.position.y = TOP + 0.05; scene.add(plate);

    new ResizeObserver(() => {
      const w = L3.el.clientWidth, h = L3.el.clientHeight; if (!w || !h) return;
      R.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); rad = Math.min(44, 23.5 / Math.min(1, Math.pow(w / h, 0.85))); upCam();
    }).observe(L3.el);
    bindInput(T);
  }
  function upCam() { cam.position.set(rad * Math.sin(pol) * Math.sin(az), rad * Math.cos(pol), rad * Math.sin(pol) * Math.cos(az)); cam.lookAt(0, -0.3, 0); }

  function loop(now) {
    if (!L3.el?.isConnected) { looping = false; return; }
    requestAnimationFrame(loop);
    for (let i = tweens.length - 1; i >= 0; i--) { const w = tweens[i], k = Math.min(1, (now - w.t0) / w.ms); w.fn(k); if (k >= 1) { tweens.splice(i, 1); w.res(); } }
    if (document.hidden) return;
    for (const c in tokens) for (const tk of tokens[c]) {
      const mv = movable.includes(tk); tk.ring.visible = mv;
      tk.g.position.set(tk.x, tk.y + (mv ? Math.abs(Math.sin(now / 170)) * 0.18 : 0), tk.z); tk.g.scale.setScalar(tk.s); tk.g.rotation.y = az;
      if (mv) tk.ring.scale.setScalar(1 + Math.sin(now / 200) * 0.08);
    }
    if (!rolling) { dice.position.set(0, 1.75 + Math.sin(now / 520) * 0.09, 0); dice.rotation.y += L3.canRoll ? 0.02 : 0.004; }
    R.render(scene, cam);
  }
  function startLoop() { if (!looping && L3.el?.isConnected) { looping = true; requestAnimationFrame(loop); } }

  function spot(color, t, p) {
    const s = SLOT[color];
    if (p < 0) { const [ox, oy] = YO[s], [a, b] = SLOTS[t]; return { x: ox + a - 7.5, z: oy + b - 7.5, k: 'y' + color + t, s: 1 }; }
    if (p <= 50) { const i = (STARTS[color] + p) % 52, [a, b] = PATH[i]; return { x: a - 7, z: b - 7, k: 't' + i, s: 1 }; }
    if (p <= 55) { const [a, b] = HOME[s](p - 51); return { x: a - 7, z: b - 7, k: 'h' + color + p, s: 1 }; }
    return { x: FIN[s][0] + OFF4[t][0], z: FIN[s][1] + OFF4[t][1], k: 'f' + color + t, s: 0.55 };
  }
  function layout(T, ms) {
    const groups = {};
    for (const c in T) T[c].forEach((p, t) => { const s = spot(c, t, p); (groups[s.k] = groups[s.k] || []).push([tokens[c][t], s]); });
    const jobs = [];
    for (const k in groups) {
      const Lg = groups[k], n = Lg.length;
      Lg.forEach(([tk, s], i) => {
        const a = (i * 2 * Math.PI) / n + 0.6, r = n > 1 ? 0.21 : 0, tx = s.x + Math.cos(a) * r, tz = s.z + Math.sin(a) * r, ts = n > 1 ? s.s * 0.74 : s.s;
        if (!ms) Object.assign(tk, { x: tx, z: tz, s: ts, y: TOP });
        else { const fx = tk.x, fz = tk.z, fs = tk.s; jobs.push(anim(ms, (q) => { tk.x = fx + (tx - fx) * q; tk.z = fz + (tz - fz) * q; tk.s = fs + (ts - fs) * q; })); }
      });
    }
    return Promise.all(jobs);
  }
  const hop = (tk, to, ms, h = 0.6) => { const fx = tk.x, fz = tk.z, fs = tk.s; return anim(ms, (q) => { tk.x = fx + (to.x - fx) * q; tk.z = fz + (to.z - fz) * q; tk.y = TOP + Math.sin(Math.PI * q) * h; tk.s = fs + (to.s - fs) * q; }).then(() => { tk.y = TOP; }); };
  const ROT = { 1: [0, 0], 6: [Math.PI, 0], 2: [-Math.PI / 2, 0], 5: [Math.PI / 2, 0], 3: [0, Math.PI / 2], 4: [0, -Math.PI / 2] };
  async function rollAnim(v, sp) {
    rolling = true;
    const [rx, rz] = ROT[v], TAU = 2 * Math.PI, sx = dice.rotation.x % TAU, sz = dice.rotation.z % TAU, sy = dice.rotation.y % TAU;
    const tx = rx + TAU * (2 + ((Math.random() * 2) | 0)), tz = rz + TAU * (1 + ((Math.random() * 2) | 0)), ty = az + TAU;
    await anim(700 * sp, (q) => { const e = 1 - Math.pow(1 - q, 3); dice.rotation.set(sx + (tx - sx) * e, sy + (ty - sy) * e, sz + (tz - sz) * e); dice.position.y = 1.75 + Math.sin(Math.PI * q) * 1.6; });
    rolling = false;
  }

  function bindInput(T) {
    const ray = new T.Raycaster(), ndc = new T.Vector2(), el = R.domElement; let drag = null;
    el.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, az, pol, moved: false }; });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 8) drag.moved = true;
      if (drag.moved) { az = drag.az - dx * 0.008; if (e.pointerType === 'mouse') pol = Math.min(1.2, Math.max(0.22, drag.pol - dy * 0.005)); upCam(); }
    });
    el.addEventListener('pointercancel', () => (drag = null));
    el.addEventListener('pointerup', (e) => {
      const d = drag; drag = null; if (!d || d.moved) return;
      const r = el.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, cam);
      if (movable.length) {
        const hit = ray.intersectObjects(movable.map((m) => m.g), true)[0];
        // generous touch target: nearest movable token to the tap on the board plane
        let tk = hit?.object.userData.tk;
        if (!tk) {
          const p = new T.Vector3(); ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -TOP), p);
          let best = 0.7; for (const m of movable) { const dd = Math.hypot(m.x - p.x, m.z - p.z); if (dd < best) { best = dd; tk = m; } }
        }
        if (tk) { movable = []; L3.cb?.pick(tk.t); return; }
      }
      if (L3.canRoll && ray.intersectObject(dice).length) { L3.canRoll = false; L3.cb?.roll(); }
    });
  }

  /* ------------------------------------------------------------------ sync with server state */
  let prev = null, sig = '', rollId = -1, lastPhase = null, queue = Promise.resolve(), pending = 0;
  const copy = (T) => { const o = {}; for (const c in T) o[c] = T[c].slice(); return o; };
  L3.update = (G, me, cb) => {
    if (!L3.ready) return;
    L3.cb = cb; startLoop();
    const mySig = G.players.map((p) => p.id + ':' + G.colors[p.id]).join(',');
    const allHome = (T) => Object.values(T).every((a) => a.every((p) => p === -1));
    const fresh = mySig !== sig || !prev || (allHome(G.tokens) && !allHome(prev));
    const myColor = G.colors[me], turnId = G.players[G.turn]?.id, myTurn = G.phase === 'play' && turnId === me;
    L3.canRoll = myTurn && !G.rolled;
    // record (this device)
    if (G.phase === 'over' && lastPhase === 'play' && myColor) { const r = rec(); r.g++; if (G.winner === me) r.w++; try { localStorage.setItem(REC, JSON.stringify(r)); } catch { /* private mode */ } }
    lastPhase = G.phase;
    runOdds(G, cb.name);
    if (fresh) {
      sig = mySig; prev = copy(G.tokens); rollId = G.rollId;
      for (const c in tokens) tokens[c].forEach((tk) => (tk.g.visible = !!G.tokens[c]));
      az = myColor ? CAM_AZ[SLOT[myColor]] : 0; upCam();
      layout(G.tokens, 0);
    }
    const before = prev, after = copy(G.tokens), newRoll = G.rollId !== rollId && G.dice ? G.dice : 0;
    prev = after; rollId = G.rollId;
    const turnColor = G.colors[turnId];
    movable = [];
    pending++;
    queue = queue.then(async () => {
      const sp = pending > 1 ? 0.35 : 1;
      if (turnColor) plate.material.color.setHex(COL[turnColor].hex);
      if (newRoll && !fresh) await rollAnim(newRoll, sp);
      if (!fresh) {
        const caps = [];
        for (const c in after) after[c].forEach((p, t) => {
          const o = before[c]?.[t]; if (o == null || o === p) return;
          if (p === -1) caps.push([c, t]);
        });
        for (const c in after) for (let t = 0; t < 4; t++) {
          const o = before[c]?.[t], p = after[c][t]; if (o == null || o === p || p === -1) continue;
          const steps = o < 0 ? [0] : Array.from({ length: Math.max(0, p - o) }, (_, i) => o + 1 + i);
          for (const s of steps) await hop(tokens[c][t], spot(c, t, s), 160 * sp, o < 0 ? 1 : 0.55);
        }
        if (caps.length) await Promise.all(caps.map(([c, t]) => hop(tokens[c][t], spot(c, t, -1), 600 * sp, 2.4)));
        await layout(after, 180 * sp);
      }
      if (myTurn && G.rolled && myColor && prev === after) movable = (G.movable || []).map((t) => tokens[myColor][t]);
    }).catch((e) => console.warn(e)).finally(() => pending--);
  };
})();
