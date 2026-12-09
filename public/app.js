/* Hoomie room client */
(() => {
  'use strict';

  /* ---------------- helpers ---------------- */
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const roomId = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '').toLowerCase();
  const roomKey = new URLSearchParams(location.search).get('k') || '';

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const IMG_ICONS = { mic: 'mic', 'mic-off': 'mic-off', video: 'camera', 'video-off': 'camera-off', cast: 'screen', smartphone: 'screen', 'user-plus': 'invite', 'share-2': 'invite', settings: 'settings', 'message-circle': 'chat', users: 'people', 'gamepad-2': 'games', clapperboard: 'movie', link: 'link', 'folder-open': 'file', radio: 'live' };
  const ic = (n, cls = '') => (IMG_ICONS[n] ? `<i class="ic img i-${IMG_ICONS[n]} ${cls}"></i>` : `<svg class="ic ${cls}"><use href="/icons.svg#i-${n}"/></svg>`);
  const fmt = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    const hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = String(t % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };
  const fmtSize = (b) => (!b ? '' : b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(0) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
  const load = (k, d) => { try { const v = localStorage.getItem('hoomie.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem('hoomie.' + k, JSON.stringify(v)); } catch {} };
  function toast(msg, type) {
    if (typeof msg === 'string' && document.getElementById('stage')?.classList.contains('fshall')) { try { fhFeed(msg); } catch {} if (type !== 'err') return; }
    const el = h('div', { class: 'toast ' + (type || '') }, msg);
    $('#toasts').append(el);
    setTimeout(() => el.remove(), type === 'err' ? 7000 : 5000);
  }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = h('script', { src }); s.onload = res; s.onerror = rej; document.head.append(s); });
  }
  const avOf = (u) => (/^p\d{1,2}$/.test(u?.av?.p || '') ? { bg: `center/cover no-repeat url(/art/av/${u.av.p}.webp)`, ch: '' } : { bg: u?.av?.c ? `linear-gradient(135deg, ${u.av.c}, ${u.av.c}cc)` : avatarBg(u?.name || '?'), ch: u?.av?.e || ((u?.name || '?').trim()[0] || '?').toUpperCase() });
  const avatarBg = (s) => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) | 0; const hue = Math.abs(x) % 360; return `linear-gradient(135deg, hsl(${hue} 70% 45%), hsl(${(hue + 50) % 360} 75% 50%))`; };
  const colorFor = (s) => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) | 0; return `hsl(${Math.abs(x) % 360} 80% 72%)`; };

  /* ---------------- state ---------------- */
  const QUALITY = {
    hd: { w: 1920, h: 1080, fps: 30, bitrate: 4500000, low: 900000 },
    ultra: { w: 1920, h: 1080, fps: 60, bitrate: 8000000, low: 1500000 },
    saver: { w: 1280, h: 720, fps: 15, bitrate: 1200000, low: 450000 },
  };
  const CAM = { bitrate: 700000, low: 150000 };
  const REACTS = ['❤️', '😂', '😮', '😢', '🔥', '👏', '😍', '💯'];

  const S = {
    me: null, name: '', users: new Map(), hostId: null, hostOnly: false,
    media: null, queue: [], live: null, offset: 0, joined: false,
    config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], search: false },
    quality: load('quality', 'hd'), contentMode: load('contentMode', 'motion'), lowData: load('lowData', false),
  };
  const local = { cam: new MediaStream(), mic: null, camTrack: null, screen: null, file: null, native: null };
  const serverNow = () => Date.now() + S.offset;
  const canControl = () => !S.hostOnly || S.me === S.hostId;
  let lockT = 0;
  const lockedToast = () => { if (Date.now() - lockT < 1500) return; lockT = Date.now(); toast('🔒 Only the host can play, pause or skip right now.'); };

  async function reportRoom() {
    const reasons = ['Adult or sexual content', 'Violence or hate', 'Harassment or bullying', 'Pirated movie / copyright', 'Spam or scam', 'Someone under 13'];
    const pick = await new Promise((done) => {
      const wrap = h('div', { class: 'hmdlg', role: 'dialog', 'aria-modal': 'true' });
      const close = (v) => { wrap.remove(); done(v); };
      wrap.append(h('div', { class: 'hmdlg-card reportcard' },
        h('b', {}, '⚑ Report this Live room'),
        h('p', { class: 'muted small' }, 'Reports are anonymous. When several people report a room, it is removed from Live.'),
        ...reasons.map((r) => h('button', { class: 'ghost-btn block', onclick: () => close(r) }, r)),
        h('button', { class: 'linkbtn', onclick: () => close(null) }, 'Cancel')));
      wrap.onclick = (e) => { if (e.target === wrap) close(null); };
      document.body.append(wrap);
    });
    if (!pick) return;
    socket.emit('room:report', { reason: pick }, (r) => toast(r?.ok ? 'Thanks – your report was sent. You can also leave the room.' : (r?.error || 'Could not send the report')));
  }

  /* ---------------- socket ---------------- */
  let socket;
  function connect() {
    socket = io({ transports: ['websocket', 'polling'] });
    try { window.HMFUN?.onSocket?.(socket); } catch (e) { console.warn(e); }
    socket.on('connect', () => {
      setNet(true);
      let creds = null; try { creds = JSON.parse(localStorage.getItem('hoomie.acct') || 'null'); } catch {}
      if (creds?.id && creds?.secret) socket.emit('hello', { id: creds.id, secret: creds.secret }, () => doJoin());
      else doJoin();
    });
    socket.on('touch', onTouch);
    socket.on('goodnight', onGoodnight);
    socket.on('force-mute', () => { if (local.mic) toggleMic(); if (local.camTrack) toggleCam(); });
    socket.on('disconnect', () => { setNet(false); resetPeers(); });
    socket.on('user-joined', (u) => {
      S.users.set(u.id, u);
      if (hasLocalTracks()) getPeer(u.id);
      renderPeople(); renderTiles();
    });
    socket.on('user-left', (id) => { S.users.delete(id); closePeer(id); renderPeople(); renderTiles(); renderStage(); });
    socket.on('user-updated', (u) => {
      const old = S.users.get(u.id);
      S.users.set(u.id, u);
      if (old && old.lowData !== u.lowData && peers.has(u.id)) reapply(peers.get(u.id));
      renderPeople(); renderTiles(); renderStage();
    });
    socket.on('host', ({ hostId, hostOnly }) => { S.hostId = hostId; S.hostOnly = hostOnly; renderPeople(); renderTiles(); renderControls(); });
    socket.on('media', ({ media, by, action }) => applyMedia(media, by, action));
    socket.on('queue', (q) => { S.queue = q; renderQueue(); });
    socket.on('live', onLive);
    socket.on('vb', (d) => setVb(d));
    socket.on('chat', (m) => addChat(m));
    socket.on('react', (r) => { floatReact(r.emoji, r.name); addReact(r); });
    socket.on('cinema:throw', throwFx);
    socket.on('seats', (m) => { S.seats = m || {}; renderHall(); });
    socket.on('meta', applyMeta);
    socket.on('room:ended', () => roomEnded());
    socket.on('room:warn', () => { toast('⏳ 10 minutes left – tap the timer to extend'); $('#timeLeft')?.classList.add('warn'); });
    socket.on('signal', onSignal);
    socket.on('game', (g) => window.HM.onGame?.(g));
    socket.on('game:stroke', (st) => window.HM.onStroke?.(st));
    socket.on('toast', (t) => toast(String(t)));
    socket.on('watchlist', renderWatchlist);
    socket.on('nudge', onNudge);
    socket.on('kicked', () => {
      if (document.querySelector('.endedscreen')) return;
      const el = h('div', { class: 'endedscreen' }, h('div', {}, h('b', {}, 'You were removed from this room'), h('p', {}, 'The host removed you. You can start your own room from home.'), h('a', { class: 'btn primary big', href: '/' }, 'Go to Home')));
      document.body.append(el);
    });
    socket.on('ott:countdown', ottCountdown);
    socket.on('doodle', (st) => doodleDraw(st, true));
  }

  function doJoin() {
    let uid = ''; try { uid = JSON.parse(localStorage.getItem('hoomie.acct') || 'null')?.id || ''; } catch {}
    const prof = load('profile', null);
    socket.emit('join', { roomId, name: S.name, key: roomKey, uid, av: prof && (prof.emoji || prof.color || prof.pic) ? { e: prof.emoji || '', c: prof.color || '', p: prof.pic || '' } : null }, async (res) => {
      if (res?.error) {
        socket.disconnect();
        if (res.ended) { $('#joinModal').classList.add('hidden'); return roomEnded(true); }
        toast(res.error, 'err');
        $('#joinModal').classList.remove('hidden');
        $('#joinTitle').textContent = 'Could not join';
        $('#joinRoomName').textContent = res.error;
        socket.disconnect();
        if (res.ended) roomEnded(true);
        return;
      }
      S.me = res.you;
      S.users = new Map(res.users.map((u) => [u.id, u]));
      S.hostId = res.hostId; S.hostOnly = res.hostOnly; S.queue = res.queue;
      S.offset = res.serverNow - Date.now();
      S.joined = true;
      try { // remember this room so a reload re-joins without the name screen
        const rec = (load('recent', []) || []).filter((r) => r && r.id !== roomId);
        rec.unshift({ id: roomId, key: roomKey || null, name: res.meta?.name || 'Room', icon: '▶', ts: Date.now() });
        save('recent', rec.slice(0, 12));
      } catch {}
      $('#chatList').replaceChildren();
      res.chat.forEach((m) => addChat(m, true));
      renderWatchlist(res.watchlist || []);
      bumpStreak();
      if (new URLSearchParams(location.search).get('games') && !doJoin.opened) { doJoin.opened = true; setTimeout(() => window.HM.openGames?.(), 400); }
      const tool = new URLSearchParams(location.search).get('tool');
      if (tool && !doJoin.toolDone) { doJoin.toolDone = true; setTimeout(() => openTool(tool), 600); }
      try { if (localStorage.getItem('hoomie.cinema') && !cinemaOn && cinemaAllowed) setCinema(true); } catch {}
      applyMeta(res.meta);
      setVb(res.vb || null);
      $('#reactList').replaceChildren();
      (res.reacts || []).forEach((r) => addReact(r, true));
      syncClock();
      updateMe();
      if (hasLocalTracks()) for (const id of S.users.keys()) if (id !== S.me) getPeer(id);
      if (local.screen) socket.emit('live:start', { kind: 'screen' });
      else if (local.file) socket.emit('live:start', { kind: 'file' });
      renderPeople(); renderQueue(); renderTiles(); renderControls(); renderActions();
      S.live = res.live;
      await applyMedia(res.media);
      onLive(res.live);
    });
  }

  async function syncClock() {
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now(), d0 = Date.now();
      const s = await new Promise((r) => socket.timeout(3000).emit('time', (err, t) => r(err ? null : t)));
      const rtt = performance.now() - t0;
      if (s != null) samples.push({ rtt, off: s - (d0 + rtt / 2) });
    }
    samples.sort((a, b) => a.rtt - b.rtt);
    if (samples[0]) S.offset = samples[0].off;
  }
  setInterval(() => socket?.connected && syncClock(), 60000);

  function setNet(ok) { $('#netDot').classList.toggle('ok', ok); if (!ok && S.joined) toast('Connection lost – reconnecting…', 'err'); }

  function updateMe() {
    if (!socket?.connected) return;
    socket.emit('user:update', {
      mic: !!local.mic, cam: !!local.camTrack, lowData: !!S.lowData,
      streams: { cam: local.cam.id, screen: local.screen?.id, file: local.file?.id },
    });
  }

  /* ---------------- media player (YouTube / video element) ---------------- */
  const vid = $('#fileVideo');
  let ytPlayer = null, ytReady = false, ytApi = null, mode = 'none', loadedSeq = -1, hls = null;
  const localFiles = new Map();
  let volume = load('vol', 0.8);

  function loadYTApi() {
    return (ytApi ||= new Promise((res) => {
      window.onYouTubeIframeAPIReady = () => res();
      const s = h('script', { src: 'https://www.youtube.com/iframe_api' });
      s.onerror = () => toast('YouTube failed to load – check your internet', 'err');
      document.head.append(s);
    }));
  }

  async function ytLoad(videoId, start, play) {
    await loadYTApi();
    if (!ytPlayer) {
      await new Promise((res) => {
        ytPlayer = new YT.Player('ytHost', {
          width: '100%', height: '100%', videoId,
          playerVars: { autoplay: play ? 1 : 0, controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3, modestbranding: 1, fs: 0, start: Math.floor(start) },
          events: {
            onReady: () => { ytReady = true; ytPlayer.setVolume(Math.round(volume * 100)); res(); },
            onStateChange: onYTState,
            onError: onYTError,
          },
        });
      });
    } else if (play) ytPlayer.loadVideoById({ videoId, startSeconds: start });
    else ytPlayer.cueVideoById({ videoId, startSeconds: start });
  }
  function onYTState(e) {
    if (e.data === 1) hideTap();
    if (e.data === 0 && mode === 'youtube' && S.media) socket.emit('media:ended', { seq: S.media.seq });
  }
  function onYTError(e) {
    const msg = { 2: 'Invalid video ID', 5: 'This video can’t play in the browser', 100: 'Video not found or private', 101: 'The owner of this video does not allow it to be played on other sites', 150: 'The owner of this video does not allow it to be played on other sites' }[e.data];
    toast((msg || 'YouTube error ' + e.data) + '. Playing the next item (or use screen share).', 'err');
    if (S.media) socket.emit('media:ended', { seq: S.media.seq });
  }

  const P = {
    ready() {
      if (mode === 'ott') return true;
      if (mode === 'youtube') return ytReady && typeof ytPlayer?.getCurrentTime === 'function';
      if (mode === 'file' || mode === 'url') return vid.readyState >= 1;
      return false;
    },
    cur() { return mode === 'ott' ? expected() : mode === 'youtube' ? ytPlayer.getCurrentTime() || 0 : vid.currentTime || 0; },
    dur() { return mode === 'ott' ? 0 : mode === 'youtube' ? ytPlayer.getDuration() || 0 : isFinite(vid.duration) ? vid.duration : 0; },
    playing() {
      if (mode === 'ott') return !!S.media?.playing;
      if (mode === 'youtube') { const s = ytPlayer.getPlayerState(); return s === 1 || s === 3; }
      return !vid.paused && !vid.ended;
    },
    play() {
      if (mode === 'ott') return;
      if (mode === 'youtube') ytPlayer.playVideo();
      else vid.play()?.catch((err) => { if (err.name === 'NotAllowedError') showTap(() => { vid.play(); syncNow(true); }); });
    },
    pause() { if (mode === 'ott') return; if (mode === 'youtube') ytPlayer.pauseVideo(); else vid.pause(); },
    seek(t) { if (mode === 'ott') return; if (mode === 'youtube') ytPlayer.seekTo(t, true); else vid.currentTime = t; },
    rate(r) {
      if (mode === 'ott') return;
      if (mode === 'youtube') { if (ytPlayer.getPlaybackRate() !== r) ytPlayer.setPlaybackRate(r); }
      else if (vid.playbackRate !== r) vid.playbackRate = r;
    },
  };
  function setVolume(v) {
    volume = v; save('vol', v);
    if (ytPlayer && ytReady) ytPlayer.setVolume(Math.round(v * 100));
    vid.volume = v; $('#liveVideo').volume = v; $('#streamVideo').volume = v;
  }

  function expected() {
    const m = S.media;
    if (!m) return 0;
    const t = m.playing ? m.position + ((serverNow() - m.updatedAt) / 1000) * (m.rate || 1) : m.position;
    return Math.max(0, t);
  }

  async function applyMedia(m, by, action) {
    if (!m) return;
    if (action === 'wait') toast(`${by || 'Someone'} has slow internet – paused for everyone ⏳`);
    if (action === 'resume') toast('Everyone is ready – playing ▶');
    if (m.seq !== S.media?.seq) bufReported = false;
    S.media = m;
    renderNowPlaying(by, action);
    renderControls();
    if (m.seq !== loadedSeq) {
      loadedSeq = m.seq;
      await loadItem(m);
      if (loadedSeq !== m.seq) return;
    }
    renderStage();
    syncNow(true);
  }

  async function loadItem(m) {
    hideTap();
    if (m.kind !== 'youtube' && ytPlayer && ytReady) { try { ytPlayer.stopVideo(); } catch {} }
    if (m.kind !== 'file' && m.kind !== 'url') clearVid();
    mode = m.kind;
    renderStage();
    if (m.kind === 'youtube') await ytLoad(m.videoId, expected(), m.playing && !S.live);
    else if (m.kind === 'url') await setVidSrc(m.url);
    else if (m.kind === 'file') {
      const f = findLocalFile(m);
      if (f) await setVidSrc(URL.createObjectURL(f));
      else clearVid();
    }
  }

  async function setVidSrc(url) {
    clearVid();
    if (/\.m3u8(\?|#|$)/i.test(url) && !vid.canPlayType('application/vnd.apple.mpegurl')) {
      try {
        await loadScript('https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js');
        if (window.Hls?.isSupported()) { hls = new Hls(); hls.loadSource(url); hls.attachMedia(vid); return; }
      } catch {}
    }
    vid.src = url;
  }
  function clearVid() {
    if (hls) { hls.destroy(); hls = null; }
    const src = vid.getAttribute('src');
    if (src) {
      vid.pause();
      if (src.startsWith('blob:')) URL.revokeObjectURL(src);
      vid.removeAttribute('src');
      vid.load();
    }
  }
  const fileKey = (name, size) => name + '|' + size;
  function findLocalFile(m) { return localFiles.get(fileKey(m.fileName, m.fileSize)) || localFiles.get('name:' + m.fileName) || null; }

  vid.addEventListener('loadedmetadata', () => { renderStage(); syncNow(true); });
  vid.addEventListener('ended', () => { if (S.media) socket.emit('media:ended', { seq: S.media.seq }); });
  vid.addEventListener('error', () => {
    if (!vid.getAttribute('src') && !hls) return;
    toast(mode === 'file'
      ? 'This file can’t play in the browser (unsupported format). Try an MP4 (H.264) file.'
      : 'This link couldn’t be played. To show a website use Share → Chrome Tab.', 'err');
  });

  let stuckTicks = 0;
  function syncNow(force) {
    const m = S.media;
    if (!m || m.kind === 'none' || mode !== m.kind || !P.ready()) return;
    if (mode === 'ott') return;
    const shouldPlay = m.playing && !S.live;
    const d = P.dur();
    const exp = expected();
    const target = d ? Math.min(exp, Math.max(0, d - 0.25)) : exp;
    if (Math.abs(P.cur() - target) > (force ? 0.4 : 1.2)) P.seek(target);
    P.rate(m.rate || 1);
    if (shouldPlay && !P.playing()) P.play();
    if (!shouldPlay && P.playing()) P.pause();
    // autoplay blocked detection (YouTube)
    if (mode === 'youtube' && shouldPlay) {
      const st = ytPlayer.getPlayerState();
      stuckTicks = st === -1 || st === 5 || st === 2 ? stuckTicks + 1 : 0;
      if (stuckTicks >= 2) showTap(() => { ytPlayer.playVideo(); setTimeout(() => syncNow(true), 400); });
    } else stuckTicks = 0;
  }
  setInterval(() => syncNow(false), 2000);

  let tapAction = null;
  function showTap(fn) { tapAction = fn; $('#tapPlay').classList.remove('hidden'); }
  function hideTap() { $('#tapPlay').classList.add('hidden'); stuckTicks = 0; }
  $('#tapPlay').addEventListener('click', () => { hideTap(); tapAction?.(); });

  /* ---------------- live (screen / file stream) ---------------- */
  function onLive(live) {
    S.live = live || null;
    if (S.live && S.live.from !== S.me) {
      if (local.screen) stopScreen(true);
      if (local.file) stopFileStream(true);
    }
    renderStage();
    syncNow(true);
  }

  function remoteStream(userId, kind) {
    const u = S.users.get(userId), p = peers.get(userId);
    const sid = u?.streams?.[kind];
    return (sid && p?.remote.get(sid)) || null;
  }

  /* ---------------- shared virtual browser (Hyperbeam) ---------------- */
  let vbClient = null, vbUrl = null, vbLoading = null, brFallback = null;
  async function setVb(d) {
    const url = d?.embedUrl || null;
    if (url === vbUrl) return;
    vbUrl = url;
    try { vbClient?.destroy(); } catch {}
    vbClient = null;
    $('#vbHost').replaceChildren();
    $('#vbWrap').classList.toggle('hidden', !url);
    if (!url) return;
    $('#vbText').textContent = `🌐 ${d.by ? d.by + '’s' : 'Shared'} browser · everyone can tap & type`;
    const host = document.createElement('div');
    $('#vbHost').append(host);
    try {
      const mod = await (vbLoading ||= import('/vendor/hyperbeam.js'));
      if (vbUrl !== url) return;
      vbClient = await mod.default(host, url, {
        volume,
        onDisconnect: (e) => { if (e?.type && e.type !== 'request' && vbUrl === url) { socket.emit('vb:ended', { embedUrl: url }); toast('Shared browser closed (inactive)'); } },
      });
    } catch (e) {
      console.warn('vb', e);
      if (vbUrl === url) toast('Shared browser could not load – try again');
    }
  }
  function vbStart(u) {
    $('#browserSheet').classList.add('hidden');
    toast('Opening shared browser…');
    const c = navigator.connection || {};
    const net = c.saveData || /2g|3g/.test(c.effectiveType || '') || (c.downlink && c.downlink < 2) || S.lowData ? 'low'
      : c.downlink >= 8 && !isMobileWeb() && !isNativeApp() ? 'hd' : 'mid';
    socket.emit('vb:start', { url: u, net }, (r) => {
      if (!r?.error) return;
      if (r.busy) { toast('Shared browser is busy right now – opening your own browser to share instead'); brFallback?.(u || 'google.com'); return; }
      toast(r.error);
    });
  }

  function renderStage() {
    const ids = ['stageEmpty', 'ytWrap', 'fileVideo', 'liveVideo', 'streamVideo', 'ottStage'];
    $('#stage')?.classList.toggle('ottmode', !S.live && S.media?.kind === 'ott');
    const show = (id) => ids.forEach((x) => $('#' + x).classList.toggle('hidden', x !== id));
    const lv = $('#liveVideo');
    $('#needFile').classList.add('hidden');
    const live = S.live;
    if (live) {
      const mine = live.from === S.me;
      const u = S.users.get(live.from);
      const what = live.kind === 'file' ? 'file stream' : 'screen share';
      $('#liveBanner').classList.remove('hidden');
      $('#stopLive').classList.toggle('hidden', !mine);
      $('#controls').classList.add('disabled');
      if (mine && live.kind === 'file') { $('#liveText').textContent = 'You are streaming a file' + (live.label ? ': ' + live.label : ''); show('streamVideo'); return; }
      const stream = mine ? local.screen : remoteStream(live.from, live.kind);
      $('#liveText').textContent = live.paused && live.kind !== 'file'
        ? (mine ? '⏸ Paused while you are in Hoomie – open the other app to continue' : `⏸ ${u?.name || 'Someone'} is chatting in Hoomie – screen paused`)
        : (mine ? `You are ${what === 'screen share' ? 'sharing your screen' : 'streaming a file'}` : `${u?.name || 'Someone'} is ${what === 'screen share' ? 'sharing their screen' : 'streaming a file'}`) + (stream ? '' : ' · connecting…');
      if (lv.srcObject !== stream) lv.srcObject = stream;
      lv.muted = mine;
      lv.volume = volume;
      if (stream && lv.paused) lv.play().catch(() => showTap(() => lv.play()));
      show('liveVideo');
      return;
    }
    $('#liveBanner').classList.add('hidden');
    $('#controls').classList.remove('disabled');
    if (lv.srcObject) lv.srcObject = null;
    const m = S.media;
    if (!m || m.kind === 'none' || m.kind === 'ott') $('#controls').classList.add('disabled');
    if (!m || m.kind === 'none') return show('stageEmpty');
    if (m.kind === 'youtube') return show('ytWrap');
    if (m.kind === 'ott') {
      show('ottStage');
      $('#ottSvc').textContent = m.service;
      $('#ottTitle').textContent = m.title;
      const HOME = { Netflix: 'https://www.netflix.com', 'Prime Video': 'https://www.primevideo.com', JioHotstar: 'https://www.hotstar.com', SonyLIV: 'https://www.sonyliv.com', ZEE5: 'https://www.zee5.com', 'Disney+': 'https://www.disneyplus.com', 'Apple TV+': 'https://tv.apple.com', YouTube: 'https://www.youtube.com' };
      const q = encodeURIComponent(m.title || '');
      const SEARCH = { Netflix: 'https://www.netflix.com/search?q=' + q, 'Prime Video': 'https://www.primevideo.com/search/?phrase=' + q, YouTube: 'https://www.youtube.com/results?search_query=' + q };
      const url = m.url || (m.title && SEARCH[m.service]) || HOME[m.service];
      $('#ottOpen').classList.toggle('hidden', !url);
      if (url) { $('#ottOpen').href = url; $('#ottOpen').textContent = 'Open ' + m.service; }
      return;
    }
    show('fileVideo');
    if (m.kind === 'file' && !vid.getAttribute('src')) {
      $('#needFileText').textContent = `"${m.fileName}" ${m.fileSize ? '(' + fmtSize(m.fileSize) + ') ' : ''}is playing. If you have the same file, choose it – otherwise ask them to use "File stream".`;
      $('#needFile').classList.remove('hidden');
    }
  }

  /* ---------------- WebRTC (mesh, perfect negotiation) ---------------- */
  const peers = new Map();

  function* localTracks() {
    for (const t of local.cam.getTracks()) yield [t, local.cam, 'cam'];
    if (local.screen) for (const t of local.screen.getTracks()) yield [t, local.screen, 'screen'];
    if (local.file) for (const t of local.file.getTracks()) yield [t, local.file, 'file'];
  }
  function hasLocalTracks() { for (const _ of localTracks()) return true; return false; }

  function getPeer(id) {
    if (peers.has(id)) return peers.get(id);
    const pc = new RTCPeerConnection({ iceServers: S.config.iceServers });
    const p = { id, pc, polite: S.me > id, makingOffer: false, ignoreOffer: false, senders: new Map(), remote: new Map() };
    peers.set(id, p);
    pc.onnegotiationneeded = async () => {
      try {
        p.makingOffer = true;
        await pc.setLocalDescription();
        socket.emit('signal', { to: id, data: { description: pc.localDescription } });
      } catch (e) { console.warn('negotiation', e); } finally { p.makingOffer = false; }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate) socket.emit('signal', { to: id, data: { candidate } }); };
    pc.ontrack = ({ track, streams }) => {
      const s = streams[0] || new MediaStream([track]);
      p.remote.set(s.id, s);
      s.onremovetrack = () => { renderTiles(); renderStage(); };
      track.onunmute = () => { renderTiles(); renderStage(); };
      track.onended = () => { renderTiles(); renderStage(); };
      renderTiles(); renderStage();
    };
    pc.onsignalingstatechange = () => { if (pc.signalingState === 'stable') reapply(p); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        pc.restartIce();
        const u = S.users.get(id);
        toast(`Can’t connect directly to ${u?.name || 'a user'}. (A TURN server will fix this)`, 'err');
      }
    };
    for (const [t, s, k] of localTracks()) addTrackTo(p, t, s, k);
    return p;
  }

  async function onSignal({ from, data }) {
    if (!S.users.has(from)) return;
    const p = getPeer(from), pc = p.pc;
    try {
      if (data.description) {
        const d = data.description;
        const collision = d.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision;
        if (p.ignoreOffer) return;
        await pc.setRemoteDescription({ type: d.type, sdp: mungeOpus(d.sdp) });
        if (d.type === 'offer') {
          await pc.setLocalDescription();
          socket.emit('signal', { to: from, data: { description: pc.localDescription } });
        }
      } else if (data.candidate) {
        try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!p.ignoreOffer) console.warn(e); }
      }
    } catch (e) { console.warn('signal', e); }
  }

  // ask for stereo, high-bitrate Opus (better music / movie sound)
  function mungeOpus(sdp) {
    return sdp.replace(/a=fmtp:(\d+) (.*useinbandfec=1.*)/g, (m, pt, rest) =>
      rest.includes('stereo=1') ? m : `a=fmtp:${pt} ${rest};stereo=1;sprop-stereo=1;maxaveragebitrate=256000`);
  }

  function addTrackTo(p, track, stream, kind) {
    if (p.senders.has(track.id)) return;
    try {
      const sender = p.pc.addTrack(track, stream);
      p.senders.set(track.id, { sender, kind });
      if (track.kind === 'video' && kind !== 'cam') preferSharpCodec(p.pc, sender);
    } catch (e) { console.warn('addTrack', e); }
  }
  // Screen / file video: VP9 keeps text and motion sharper at the same bitrate (~30-40% less data than VP8).
  // Phones keep their hardware codec (VP9 software encoding heats them up).
  function preferSharpCodec(pc, sender) {
    if (isNativeApp() || isMobileWeb()) return;
    try {
      const tr = pc.getTransceivers().find((t) => t.sender === sender);
      const caps = (RTCRtpReceiver.getCapabilities?.('video') || RTCRtpSender.getCapabilities?.('video'))?.codecs;
      if (!tr?.setCodecPreferences || !caps) return;
      const rank = (c) => (/vp9/i.test(c.mimeType) ? (/profile-id=0/.test(c.sdpFmtpLine || '') || !c.sdpFmtpLine ? 0 : 1) : /h264/i.test(c.mimeType) ? 2 : /vp8/i.test(c.mimeType) ? 3 : /av1/i.test(c.mimeType) ? 4 : 5);
      tr.setCodecPreferences([...caps].sort((a, b) => rank(a) - rank(b)));
    } catch (e) { console.warn('codec pref', e); }
  }
  function removeTrackFrom(p, track) {
    const e = p.senders.get(track.id);
    if (!e) return;
    try { p.pc.removeTrack(e.sender); } catch {}
    p.senders.delete(track.id);
  }

  async function applyEnc(p, { sender, kind }) {
    const t = sender.track;
    if (!t) return;
    const low = !!S.users.get(p.id)?.lowData || !!p.netLow;
    const params = sender.getParameters();
    if (!params.encodings || !params.encodings.length) return;
    const e = params.encodings[0];
    if (t.kind === 'video') {
      if (kind === 'cam') {
        e.maxBitrate = low ? CAM.low : CAM.bitrate;
        e.scaleResolutionDownBy = low ? 2 : 1;
      } else {
        const q = QUALITY[S.quality] || QUALITY.hd;
        e.maxBitrate = low ? q.low : q.bitrate;
        e.scaleResolutionDownBy = low && S.quality !== 'saver' ? 1.5 : 1;
        e.maxFramerate = q.fps;
        params.degradationPreference = S.contentMode === 'detail' ? 'maintain-resolution' : low ? 'balanced' : 'maintain-framerate';
      }
    } else {
      e.maxBitrate = kind === 'cam' ? 48000 : low ? 96000 : 192000;
    }
    try { await sender.setParameters(params); }
    catch {
      delete params.degradationPreference;
      try { await sender.setParameters(params); } catch {}
    }
  }
  // Watch each viewer's real connection while sharing: on a weak link switch to the low-data
  // profile (smaller picture, steady motion) instead of a blocky full-size one; switch back when it recovers.
  setInterval(async () => {
    for (const p of peers.values()) {
      const scr = [...p.senders.values()].find((e) => e.kind !== 'cam' && e.sender.track?.kind === 'video');
      if (!scr) { p.netBad = p.netGood = 0; continue; }
      try {
        let reason = '', avail = 0;
        (await scr.sender.getStats()).forEach((r) => {
          if (r.type === 'outbound-rtp' && r.kind === 'video') reason = r.qualityLimitationReason || reason;
          if (r.type === 'candidate-pair' && r.nominated && r.availableOutgoingBitrate) avail = r.availableOutgoingBitrate;
        });
        const q = QUALITY[S.quality] || QUALITY.hd;
        const weak = reason === 'bandwidth' || (avail && avail < q.low * 1.2);
        if (weak) { p.netBad = (p.netBad || 0) + 1; p.netGood = 0; } else { p.netGood = (p.netGood || 0) + 1; p.netBad = 0; }
        if (!p.netLow && p.netBad >= 2) { p.netLow = true; reapply(p); }
        else if (p.netLow && p.netGood >= 5 && (!avail || avail > q.low * 2.5)) { p.netLow = false; reapply(p); }
      } catch {}
    }
  }, 3000);
  function reapply(p) { for (const e of p.senders.values()) applyEnc(p, e); }
  function reapplyAll() { for (const p of peers.values()) reapply(p); }

  function closePeer(id) {
    const p = peers.get(id);
    if (!p) return;
    try { p.pc.close(); } catch {}
    peers.delete(id);
    dropMeter(id);
  }
  function resetPeers() { for (const id of [...peers.keys()]) closePeer(id); }

  function publishTracks(stream, kind) {
    for (const id of S.users.keys()) {
      if (id === S.me) continue;
      if (peers.has(id)) { const p = peers.get(id); for (const t of stream.getTracks()) addTrackTo(p, t, stream, kind); }
      else getPeer(id);
    }
  }
  function unpublishStream(stream) {
    for (const t of stream.getTracks()) {
      for (const p of peers.values()) removeTrackFrom(p, t);
      t.stop();
    }
  }

  /* ---------------- mic / camera ---------------- */
  const gated = () => S.meta?.listed && S.me !== S.hostId && !S.users.get(S.me)?.speak;
  async function toggleMic() {
    if (!local.mic && gated()) return raiseHand();
    if (local.mic) {
      const t = local.mic; local.mic = null;
      for (const p of peers.values()) removeTrackFrom(p, t);
      local.cam.removeTrack(t); t.stop();
      if (local.micRaw && local.micRaw !== t) local.micRaw.stop();
      local.micRaw = null; try { window.HMFUN?.micOff?.(); } catch {}
    } else {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        local.mic = local.micRaw = s.getAudioTracks()[0];
        local.cam.addTrack(local.mic);
        publishCamTrack(local.mic);
        try { window.HMFUN?.micOn?.(); } catch {}
      } catch (e) { return toast('Microphone permission was denied. Click the 🔒 in the address bar to allow it.', 'err'); }
    }
    updateMe(); renderTiles(); renderActions();
  }
  async function toggleCam() {
    if (!local.camTrack && gated()) return raiseHand();
    if (local.camTrack) {
      const t = local.camTrack; local.camTrack = null;
      for (const p of peers.values()) removeTrackFrom(p, t);
      local.cam.removeTrack(t); t.stop();
      if (local.camRaw && local.camRaw !== t) local.camRaw.stop();
      local.camRaw = null; try { window.HMFUN?.camOff?.(); } catch {}
    } else {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } } });
        local.camTrack = local.camRaw = s.getVideoTracks()[0];
        local.cam.addTrack(local.camTrack);
        publishCamTrack(local.camTrack);
        try { window.HMFUN?.camOn?.(); } catch {}
      } catch (e) { return toast('Camera permission was denied.', 'err'); }
    }
    updateMe(); renderTiles(); renderActions();
  }
  function publishCamTrack(track) {
    for (const id of S.users.keys()) {
      if (id === S.me) continue;
      if (peers.has(id)) addTrackTo(peers.get(id), track, local.cam, 'cam');
      else getPeer(id);
    }
  }

  /* ---------------- screen share ---------------- */
  const isNativeApp = () => !!window.Capacitor?.isNativePlatform?.();
  function nativePlugin(name) {
    const C = window.Capacitor;
    if (!C) return null;
    if (C.Plugins?.[name]) return C.Plugins[name];
    try { return C.registerPlugin ? C.registerPlugin(name) : null; } catch { return null; }
  }
  const isMobileWeb = () => !isNativeApp() && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  async function startScreen(opts = {}) {
    if (local.screen || local.file) { stopScreen(); stopFileStream(); if (!opts.browser) return; }
    if (S.live && S.live.from !== S.me && !canControl()) return toast('Someone else is sharing right now.');
    if (isNativeApp() && nativePlugin('ScreenShare')) return startNativeScreen();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      if (/Android/i.test(navigator.userAgent)) return toast(h('span', {}, 'Phone browsers can’t share the screen. ', h('a', { href: '/app' }, 'download the Hoomie Android app'), ' – it shares your phone screen and sound.'), 'err');
      return toast('Screen sharing isn’t supported here. Use Chrome or Edge on a computer.', 'err');
    }
    const q = QUALITY[S.quality] || QUALITY.hd;
    let s;
    try {
      s = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps }, ...(opts.browser ? { displaySurface: 'browser' } : {}) },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2, sampleRate: 48000 },
        systemAudio: 'include', surfaceSwitching: 'include', selfBrowserSurface: 'exclude',
        ...(opts.browser ? { preferCurrentTab: false, monitorTypeSurfaces: 'exclude' } : {}),
      });
    } catch (e) {
      if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Screen share could not start: ' + e.message, 'err');
      return;
    }
    const vt = s.getVideoTracks()[0];
    if (vt) { vt.contentHint = S.contentMode; vt.addEventListener('ended', () => stopScreen()); }
    if (!s.getAudioTracks().length) toast('No sound is being shared. For sound, pick a "Chrome Tab" and turn on "Also share tab audio".');
    goLive(s);
  }

  function goLive(s) {
    if (local.file) stopFileStream(true);
    local.screen = s;
    publishTracks(s, 'screen');
    updateMe();
    socket.emit('live:start', { kind: 'screen' });
    renderActions(); renderStage(); renderFsHall();
  }

  function stopScreen(silent) {
    if (!local.screen) return;
    const s = local.screen; local.screen = null;
    if (local.native) { const n = local.native; local.native = null; n.cleanup(); }
    unpublishStream(s);
    updateMe();
    if (!silent) socket.emit('live:stop');
    renderActions(); renderStage(); renderFsHall();
  }

  /* Android app: phone screen + app audio.
     Native side (MediaProjection) sends JPEG frames + PCM audio over a WebMessagePort;
     we paint frames on a canvas and play PCM into a MediaStream, then share it like any screen. */
  const NATIVE_Q = { hd: { maxWidth: 1280, fps: 24, jpeg: 85 }, ultra: { maxWidth: 1600, fps: 30, jpeg: 90 }, saver: { maxWidth: 960, fps: 15, jpeg: 78 } };
  const PCM_WORKLET = `
    class MilanPcm extends AudioWorkletProcessor {
      constructor() {
        super(); this.len = 48000 * 2 * 2; this.buf = new Float32Array(this.len); this.w = 0; this.r = 0; this.n = 0; this.started = false;
        this.port.onmessage = (e) => {
          const s = new Int16Array(e.data);
          for (let k = 0; k < s.length; k++) { this.buf[this.w] = s[k] / 32768; this.w = (this.w + 1) % this.len; }
          this.n = Math.min(this.len, this.n + s.length);
          if (this.n > 48000) { const drop = (this.n - 14400) & ~1; this.r = (this.r + drop) % this.len; this.n -= drop; }
        };
      }
      process(_, outputs) {
        const L = outputs[0][0], R = outputs[0][1] || L;
        if (!this.started && this.n >= 5760) this.started = true;
        for (let i = 0; i < L.length; i++) {
          if (this.started && this.n >= 2) { L[i] = this.buf[this.r]; R[i] = this.buf[(this.r + 1) % this.len]; this.r = (this.r + 2) % this.len; this.n -= 2; }
          else { L[i] = 0; R[i] = 0; if (this.n < 2) this.started = false; }
        }
        return true;
      }
    }
    registerProcessor('milan-pcm', MilanPcm);`;

  // Android: Hoomie floats as a small window (picture-in-picture) while you share another app
  let pipOn = false, mwOn = false;
  const inHoomie = () => document.visibilityState === 'visible' && !pipOn && !mwOn;
  window.addEventListener('hoomie-mw', (e) => { mwOn = !!e.detail; document.body.classList.toggle('mw', mwOn); });
  // Android: open an app next to Hoomie (split screen) while sharing
  const SPLIT_APPS = [['YouTube', 'com.google.android.youtube', 'https://www.youtube.com'], ['Chrome', 'com.android.chrome', 'https://www.google.com'], ['Instagram', 'com.instagram.android', 'https://www.instagram.com/reels/'], ['Netflix', 'com.netflix.mediaclient', 'https://www.netflix.com'], ['Hotstar', 'in.startv.hotstar', 'https://www.hotstar.com'], ['Prime Video', 'com.amazon.avod.thirdpartyclient', 'https://www.primevideo.com']];
  function offerSplit() {
    const NS = nativePlugin('ScreenShare');
    if (!NS?.openSplit) return;
    document.querySelector('.splitsheet')?.remove();
    const close = () => el.remove();
    const el = h('div', { class: 'sheet-wrap splitsheet', onclick: (e) => { if (e.target === el) close(); } },
      h('div', { class: 'sheet' }, h('div', { class: 'grab' }),
        h('h3', {}, '📱 Split screen'),
        h('p', { class: 'muted small' }, 'Open the app next to Hoomie: the app is shared, and you still see faces & chat. Drag the middle bar to make the app bigger (75%).'),
        h('div', { class: 'brchips' }, ...SPLIT_APPS.map(([n, pkg, url]) => h('button', { type: 'button', onclick: async () => { close(); try { const r = await NS.openSplit({ pkg, url }); if (!r?.multiWindow) setTimeout(() => !mwOn && toast('If it opened full screen: open Recents, tap the Hoomie icon → Split screen'), 2500); } catch { toast(n + ' is not installed'); } } }, n))),
        h('button', { type: 'button', class: 'linkbtn', onclick: close }, 'No thanks – I’ll switch apps myself')));
    document.body.append(el);
  }
  window.addEventListener('hoomie-pip', (e) => { pipOn = !!e.detail; document.body.classList.toggle('pip', pipOn); renderPip(); });
  function renderPip() {
    let v = $('#pipView');
    if (!pipOn) { v?.remove(); return; }
    if (!v) { v = h('div', { id: 'pipView' }); document.body.append(v); }
    const others = [...S.users.keys()].filter((id) => id !== S.me);
    const faces = others.map((id) => {
      const st = remoteStream(id, 'cam');
      const u = S.users.get(id);
      if (!st) return h('div', { class: 'pipface noc' }, h('b', {}, (u?.name || '?').slice(0, 1).toUpperCase()), h('small', {}, u?.name || ''));
      const vid = h('video', { autoplay: true, playsinline: true });
      vid.muted = true; vid.srcObject = st; vid.play().catch(() => {});
      return h('div', { class: 'pipface' }, vid, h('small', {}, u?.name || ''));
    });
    const last = [...S.chatLog || []].filter((m) => !m.system).slice(-2);
    v.replaceChildren(h('div', { class: 'pipfaces' }, ...(faces.length ? faces : [h('div', { class: 'pipface noc' }, h('small', {}, 'Waiting for your person…'))])),
      h('div', { class: 'pipchat' }, ...last.map((m) => h('p', {}, h('b', {}, (m.name || '') + ': '), m.text || (m.voice ? '🎤 voice note' : '')))));
  }

  async function startNativeScreen() {
    const NS = nativePlugin('ScreenShare');
    const q = NATIVE_Q[S.quality] || NATIVE_Q.hd;
    const portP = new Promise((res, rej) => {
      const onMsg = (e) => { if (e.data === 'milan-screen' && e.ports?.[0]) { window.removeEventListener('message', onMsg); res(e.ports[0]); } };
      window.addEventListener('message', onMsg);
      setTimeout(() => { window.removeEventListener('message', onMsg); rej(new Error('port timeout')); }, 15000);
    });
    // Android 14+: sharing "A single app" keeps the floating window (faces + chat) private
    const andV = +((navigator.userAgent.match(/Android (\d+)/) || [])[1] || 0);
    if (andV >= 14 && window.HMConfirm) {
      let skip = false; try { skip = localStorage.getItem('hoomie.singleAppTip') === '1'; } catch {}
      if (!skip) {
        const ok = await HMConfirm('On the next screen, pick “A single app” and choose the app to share (YouTube, Chrome…). Your floating window with faces & chat then stays private: only you see it.', 'Got it', { title: '🔒 Keep your faces private', cancel: 'Don’t show again' });
        if (!ok) { try { localStorage.setItem('hoomie.singleAppTip', '1'); } catch {} }
      }
    }
    let info;
    try { info = await NS.start({ maxWidth: q.maxWidth, fps: q.fps, quality: q.jpeg }); }
    catch (e) {
      if (!/denied|cancel/i.test(String(e?.message || e))) toast('Screen share could not start: ' + (e?.message || e), 'err');
      return;
    }
    let port;
    try { port = await portP; } catch { toast('Screen share could not connect, please try again.', 'err'); NS.stop().catch(() => {}); return; }

    const canvas = document.createElement('canvas');
    canvas.width = info.width || 720; canvas.height = info.height || 1280;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Prefer a track generator (keeps working while the app is in the background); canvas as fallback
    let writer = null, stream;
    if (window.MediaStreamTrackGenerator && window.VideoFrame) {
      try {
        const gen = new MediaStreamTrackGenerator({ kind: 'video' });
        writer = gen.writable.getWriter();
        stream = new MediaStream([gen]);
      } catch { writer = null; }
    }
    if (!stream) stream = canvas.captureStream(q.fps);
    stream.getVideoTracks().forEach((t) => (t.contentHint = 'motion'));
    const pushFrame = (bmp) => {
      if (writer) {
        try { writer.write(new VideoFrame(bmp, { timestamp: Math.round(performance.now() * 1000) })).catch(() => {}); } catch {}
      } else {
        if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
        ctx.drawImage(bmp, 0, 0);
      }
    };

    // audio
    let actx2 = null, node = null;
    if (info.audio) {
      try {
        actx2 = new AudioContext({ sampleRate: 48000 });
        await actx2.audioWorklet.addModule(URL.createObjectURL(new Blob([PCM_WORKLET], { type: 'text/javascript' })));
        node = new AudioWorkletNode(actx2, 'milan-pcm', { numberOfInputs: 0, outputChannelCount: [2] });
        const dest = actx2.createMediaStreamDestination();
        dest.channelCount = 2;
        node.connect(dest);
        await actx2.resume();
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      } catch (e) { console.warn('pcm', e); }
    } else {
      toast('App sound can’t be shared on this phone (needs Android 10+) – only the screen will be shared.');
    }

    let decoding = false, pending = null, lastBmp = null;
    const b64 = (str) => { const bin = atob(str); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
    const drawFrame = (buf) => {
      if (inHoomie()) return; // sharer is back in Hoomie: keep the last frame of the other app, don't mirror Hoomie
      if (decoding) { pending = buf; return; }
      decoding = true;
      createImageBitmap(new Blob([buf], { type: 'image/jpeg' }))
        .then((bmp) => {
          pushFrame(bmp);
          lastBmp?.close?.(); lastBmp = bmp;
        })
        .catch(() => {})
        .finally(() => { decoding = false; if (pending) { const p = pending; pending = null; drawFrame(p); } });
    };
    port.onmessage = (e) => {
      const buf = typeof e.data === 'string' ? b64(e.data) : e.data;
      if (!(buf instanceof ArrayBuffer) || buf.byteLength < 2) return;
      const type = new Uint8Array(buf, 0, 1)[0];
      if (type === 1) drawFrame(buf.slice(1));
      else if (type === 2 && node) node.port.postMessage(buf.slice(1), []);
    };
    port.start?.();
    // repaint the last frame every second so new viewers / static screens still get pictures
    const keep = setInterval(() => { if (lastBmp && !decoding) pushFrame(lastBmp); }, 1000);
    const stoppedL = await NS.addListener('stopped', () => stopScreen());

    NS.setPip?.({ on: true }).catch(() => {});
    const onVis = () => socket.emit('live:state', { paused: inHoomie() });
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('hoomie-pip', onVis);
    setTimeout(onVis, 300);
    local.native = {
      cleanup() {
        clearInterval(keep);
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('hoomie-pip', onVis);
        NS.setPip?.({ on: false }).catch(() => {});
        try { writer?.close(); } catch {}
        try { port.close(); } catch {}
        stoppedL?.remove?.();
        NS.stop().catch(() => {});
        try { node?.disconnect(); actx2?.close(); } catch {}
        lastBmp?.close?.();
      },
    };
    goLive(stream);
    toast('Your phone screen is being shared. Open any app – everyone can see it. Tap "Stop" in Hoomie to end.');
    setTimeout(offerSplit, 600);
  }

  /* ---------------- file stream (only you have the file) ---------------- */
  async function startFileStream(f) {
    if (S.live && S.live.from !== S.me && !canControl()) return toast('Someone else is sharing right now.');
    if (local.screen) stopScreen(true);
    if (local.file) stopFileStream(true);
    const el = $('#streamVideo');
    el.src = URL.createObjectURL(f);
    el.volume = volume;
    try { await el.play(); } catch { toast('This file can’t play in the browser. Try an MP4 (H.264) file.', 'err'); return; }
    const cap = el.captureStream ? el.captureStream() : el.mozCaptureStream?.();
    if (!cap) return toast('This browser can’t stream files. Please use Chrome.', 'err');
    if (!cap.getTracks().length) await new Promise((r) => { cap.addEventListener('addtrack', r, { once: true }); setTimeout(r, 1500); });
    cap.getVideoTracks().forEach((t) => (t.contentHint = 'motion'));
    cap.addEventListener('addtrack', (e) => {
      if (local.file !== cap) return;
      for (const p of peers.values()) addTrackTo(p, e.track, cap, 'file');
    });
    local.file = cap;
    publishTracks(cap, 'file');
    updateMe();
    socket.emit('live:start', { kind: 'file', label: f.name });
    renderActions(); renderStage(); renderFsHall();
  }
  function stopFileStream(silent) {
    if (!local.file) return;
    const cap = local.file; local.file = null;
    unpublishStream(cap);
    const el = $('#streamVideo');
    el.pause();
    const src = el.getAttribute('src');
    if (src) { URL.revokeObjectURL(src); el.removeAttribute('src'); el.load(); }
    updateMe();
    if (!silent) socket.emit('live:stop');
    renderActions(); renderStage(); renderFsHall();
  }

  /* ---------------- speaking indicator ---------------- */
  let actx = null;
  const meters = new Map();
  function watchLevel(id, stream, el) {
    const at = stream?.getAudioTracks().find((t) => t.readyState === 'live');
    const cur = meters.get(id);
    if (cur && cur.key === at?.id) { cur.el = el; return; }
    dropMeter(id);
    if (!at || !actx) return;
    try {
      const src = actx.createMediaStreamSource(new MediaStream([at]));
      const an = actx.createAnalyser(); an.fftSize = 512; src.connect(an);
      meters.set(id, { key: at.id, src, an, el, buf: new Uint8Array(an.fftSize) });
    } catch {}
  }
  function dropMeter(id) { const m = meters.get(id); if (m) { try { m.src.disconnect(); } catch {} meters.delete(id); } }
  setInterval(() => {
    for (const m of meters.values()) {
      m.an.getByteTimeDomainData(m.buf);
      let s = 0; for (const x of m.buf) { const d = (x - 128) / 128; s += d * d; }
      m.el.classList.toggle('speaking', Math.sqrt(s / m.buf.length) > 0.035);
    }
  }, 150);

  /* ---------------- render ---------------- */
  // Face boxes: drag anywhere on the video, double-tap to make bigger/smaller
  function makeTileMovable(el) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      const stage = $('#stage');
      const r = el.getBoundingClientRect();
      const ox = e.clientX - r.left, oy = e.clientY - r.top, sx = e.clientX, sy = e.clientY;
      let moved = false;
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        if (!moved) { moved = true; if (el.parentElement !== stage) { stage.append(el); el.classList.add('free'); } el.classList.add('dragging'); }
        const b = stage.getBoundingClientRect();
        const x = Math.max(0, Math.min(b.width - el.offsetWidth, ev.clientX - b.left - ox));
        const y = Math.max(0, Math.min(b.height - el.offsetHeight, ev.clientY - b.top - oy));
        el.style.left = x + 'px'; el.style.top = y + 'px';
        ev.preventDefault();
      };
      const up = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        el.classList.remove('dragging');
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      };
      window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
    el.addEventListener('dblclick', () => {
      el.classList.toggle('big');
      if (el.classList.contains('free')) { // keep it inside the stage after resizing
        const b = $('#stage').getBoundingClientRect();
        el.style.left = Math.min(parseFloat(el.style.left) || 0, b.width - el.offsetWidth) + 'px';
        el.style.top = Math.min(parseFloat(el.style.top) || 0, b.height - el.offsetHeight) + 'px';
      }
    });
  }

  function renderTiles() {
    const wrap = $('#tiles');
    const all = () => [...$('#stage').querySelectorAll('.tile[data-id]')];
    for (const el of all()) if (!S.users.has(el.dataset.id)) { dropMeter(el.dataset.id); el.remove(); }
    for (const [id, u] of S.users) {
      let el = all().find((x) => x.dataset.id === id);
      if (!el) {
        el = h('div', { class: 'tile', 'data-id': id }, h('video', { autoplay: true, playsinline: true }), h('div', { class: 'avatar' }, h('span')), h('div', { class: 'tname' }));
        wrap.append(el);
        makeTileMovable(el);
      }
      const me = id === S.me;
      const v = el.querySelector('video');
      const stream = me ? local.cam : remoteStream(id, 'cam');
      if (v.srcObject !== stream) v.srcObject = stream;
      v.muted = me;
      if (stream && v.paused) v.play().catch(() => {});
      const hasVideo = me ? !!local.camTrack : !!(u.cam && stream && stream.getVideoTracks().some((t) => t.readyState === 'live'));
      el.classList.toggle('novideo', !hasVideo);
      el.classList.toggle('me', me);
      const av = el.querySelector('.avatar span');
      const ao = avOf(u);
      av.textContent = ao.ch;
      av.style.background = ao.bg;
      el.querySelector('.tname').textContent = (id === S.hostId ? '👑 ' : '') + u.name + (me ? ' (You)' : '') + (u.mic ? ' 🎤' : ' 🔇');
      watchLevel(id, stream, el);
    }
    $('#userCount').textContent = S.users.size;
    renderFsHall();
    renderHall();
  }

  function applyMeta(meta) {
    if (!meta) return;
    S.meta = meta;
    S.expiresAt = meta.expiresAt || null;
    $('#timeLeft')?.classList.toggle('hidden', !S.expiresAt);
    if (S.expiresAt && S.expiresAt - Date.now() > 10 * 60000) $('#timeLeft')?.classList.remove('warn');
    $('#roomName').textContent = meta.name;
    document.title = meta.name + ' · Hoomie';
    $('#joinRoomName').textContent = meta.name;
    const chatOff = !meta.chat;
    $('#chatInput').disabled = chatOff;
    $('#chatInput').placeholder = chatOff ? 'The host turned chat off' : 'Type a message…';
    $('#reactBar').classList.toggle('noreact', !meta.reactions);
    $('#setChat').checked = !!meta.chat;
    $('#setWait').checked = meta.waitAll !== false;
    renderSchedule();
    $('#setReact').checked = !!meta.reactions;
    document.body.dataset.theme = meta.theme || 'classic';
    if ($('#setTheme')) $('#setTheme').value = meta.theme || 'classic';
    $('#liveBadge')?.classList.toggle('hidden', !meta.listed);
    $('#btnReport')?.classList.toggle('hidden', !meta.listed || S.me === S.hostId);
    if ($('#setLive')) { $('#setLive').checked = !!meta.listed; $('#setLiveRow').classList.toggle('hidden', !!meta.private || !!meta.hidden); }
    renderInvite();
  }

  function addReact(r, initial) {
    const list = $('#reactList');
    if (list.firstChild?.classList?.contains('empty')) list.replaceChildren();
    const time = new Date(r.ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    list.prepend(h('div', { class: 'row react-row' },
      h('div', { class: 'av', style: `background:${avatarBg(r.name || '?')}` }, ((r.name || '?').trim()[0] || '?').toUpperCase()),
      h('div', { class: 'grow' }, h('div', { class: 't' }, r.from === S.me ? 'You' : r.name), h('div', { class: 'c' }, time)),
      h('span', { class: 'remoji' }, r.emoji)));
    while (list.children.length > 60) list.lastChild.remove();
  }

  function renderPeople() {
    renderHall();
    const list = $('#peopleList');
    const iAmHost = S.me === S.hostId;
    $('#hostSettings').classList.toggle('hidden', !iAmHost);
    $('#hostOnly').checked = S.hostOnly;
    $('#pCount').textContent = S.users.size;
    const users = [...S.users.values()].sort((a, b) => (a.id === S.hostId ? -1 : b.id === S.hostId ? 1 : 0));
    list.replaceChildren(...users.map((u) =>
      h('div', { class: 'row' },
        h('div', { class: 'av', style: `background:${avOf(u).bg}` }, avOf(u).ch),
        h('div', { class: 'grow' },
          h('div', { class: 't' }, u.id === S.me ? 'You' : u.name, u.uname ? h('small', { class: 'uname' }, ' @' + u.uname) : null, u.hand ? ' ✋' : ''),
          h('div', { class: 'c' }, [u.id === S.hostId ? 'Host' : 'Joined', u.mic ? '🎤' : null, u.cam ? '📷' : null, u.lowData ? '🐢' : null].filter(Boolean).join(' · '))),
        u.id === S.hostId ? h('span', { class: 'crown' }, '👑') : null,
        S.meta?.listed && S.me === S.hostId && u.id !== S.me && (u.hand || u.speak)
          ? h('button', { class: 'small ' + (u.speak ? 'danger' : 'primary'), onclick: () => socket.emit('hand:allow', { id: u.id, ok: !u.speak }) }, u.speak ? 'Mute' : 'Let talk') : null,
        iAmHost && u.id !== S.me ? h('button', { class: 'small', onclick: () => socket.emit('host:transfer', u.id) }, 'Make host') : null,
        iAmHost && u.id !== S.me ? h('button', { class: 'small danger', title: 'Remove from room', onclick: async () => { if (await window.HMConfirm(`Remove ${u.name} from this room? They won't be able to join again.`, 'Remove', { danger: true })) socket.emit('host:remove', u.id); } }, 'Remove') : null)));
    $('#userCount').textContent = S.users.size;
    renderInvite();
  }

  /* ---------------- invite ---------------- */
  const inviteUrl = () => location.origin + '/r/' + roomId + (roomKey ? '?k=' + roomKey : '');
  // invite Hoomie friends straight into this room (they get a notification)
  async function loadInviteFriends() {
    const box = $('#iFriends');
    if (!box || !window.HW?.me) return;
    let j; try { j = await fetch('/api/social', { headers: window.HW.headers(), cache: 'no-store' }).then((r) => r.json()); } catch { return; }
    const fr = (j.friends || []).slice(0, 30);
    if (!fr.length) { box.replaceChildren(h('p', { class: 'muted small' }, 'Add friends by @username on the home screen (👥) to invite them here in one tap.')); return; }
    box.replaceChildren(h('b', {}, 'Invite friends'), ...fr.map((f) => h('div', { class: 'frrow' },
      h('span', { class: 'fav', style: f.color ? `background:linear-gradient(135deg,${f.color},${f.color}bb)` : '' }, f.emoji || (f.name || '?').replace('@', '')[0]?.toUpperCase() || '?'),
      h('div', { class: 'grow' }, h('b', {}, f.name + (f.partner ? ' ❤️' : '')), h('small', {}, f.online ? 'Online' : 'Offline')),
      h('button', { class: 'primary small', onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        const r = await window.HW.api('/api/friends/invite', { id: f.id });
        b.textContent = r.error ? 'Try again' : 'Invited ✓'; if (r.error) { b.disabled = false; toast(r.error); }
      } }, 'Invite'))));
  }
  function renderInvite() {
    const url = inviteUrl();
    const name = S.meta?.name || 'Hoomie Room';
    $('#iName').textContent = name;
    $('#iMeta').textContent = `👤 ${S.users.size}/12 joined` + (S.meta?.private ? ' · 🔒 Private' : '');
    $('#iLink').textContent = url.replace(/^https?:\/\//, '');
    const msg = `Watch with me 🍿 "${name}" – join on Hoomie: ${url}`;
    $('#iWa').href = 'https://wa.me/?text=' + encodeURIComponent(msg);
    $('#iTg').href = 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(`Watch with me 🍿 "${name}" on Hoomie`);
  }
  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl()); toast('Link copied ✓'); } catch { window.HMCopy('Copy this link:', inviteUrl()); }
  }
  async function shareInvite() {
    if (navigator.share) { try { await navigator.share({ title: 'Hoomie', text: `Watch with me 🍿 "${S.meta?.name || 'Hoomie'}"`, url: inviteUrl() }); } catch {} }
    else window.open($('#iWa').href, '_blank');
  }
  function openInvite() { renderInvite(); $('#inviteSheet').classList.remove('hidden'); }

  function renderQueue() {
    const list = $('#queueList');
    const c = $('#qCount');
    c.textContent = S.queue.length; c.classList.toggle('hidden', !S.queue.length);
    if (!S.queue.length) return list.replaceChildren(h('div', { class: 'empty' }, 'The queue is empty. Paste a link and tap "Queue".'));
    list.replaceChildren(...S.queue.map((q, i) =>
      h('div', { class: 'row' },
        q.thumb ? h('img', { src: q.thumb, alt: '', loading: 'lazy' }) : h('span', {}, '🎞'),
        h('div', { class: 'grow' }, h('div', { class: 't', title: q.title }, `${i + 1}. ${q.title}`), h('div', { class: 'c' }, q.by ? 'by ' + q.by : '')),
        h('button', { class: 'small', title: 'Play now', onclick: () => (canControl() ? socket.emit('queue:play', q.qid) : lockedToast()) }, '▶'),
        h('button', { class: 'small', title: 'Remove', onclick: () => (canControl() ? socket.emit('queue:remove', q.qid) : lockedToast()) }, '✕'))));
  }

  const ACTION_TEXT = { play: 'played', pause: 'paused', seek: 'skipped', rate: 'changed the speed', load: 'started this', wait: 'has slow internet – paused for everyone ⏳', resume: '' };
  function renderNowPlaying(by, action) {
    const m = S.media, el = $('#nowPlaying');
    if (!m || m.kind === 'none') return el.replaceChildren();
    const icon = m.kind === 'youtube' ? '▶' : m.kind === 'file' ? '📁' : '🔗';
    el.replaceChildren(icon + ' ', h('b', {}, m.title || ''), m.channel ? ' · ' + m.channel : '', by && action ? h('span', {}, `  —  ${by} ${ACTION_TEXT[action] || ''}`) : '');
  }

  function renderControls() {
    const ok = canControl();
    for (const id of ['btnPlay', 'btnNext', 'btnBack10', 'btnFwd10', 'seek', 'rate', 'playNow', 'addQueue']) { const el = $('#' + id); el.disabled = false; el.classList.toggle('locked', !ok); el.setAttribute('aria-disabled', String(!ok)); }
    if (S.media) $('#rate').value = String(S.media.rate || 1);
  }

  function renderActions() {
    $('#btnMic').classList.toggle('on', !!local.mic);
    $('#btnMic .ic-wrap').innerHTML = ic(local.mic ? 'mic' : 'mic-off');
    $('#btnCam').classList.toggle('on', !!local.camTrack);
    $('#btnCam .ic-wrap').innerHTML = ic(local.camTrack ? 'video' : 'video-off');
    const sharing = !!(local.screen || local.file);
    const b = $('#btnScreen');
    b.classList.toggle('live', sharing);
    b.querySelector('.ic-wrap').innerHTML = ic(sharing ? 'x' : 'cast');
    b.querySelector('.lb').textContent = sharing ? 'Stop' : 'Share';
  }

  function fhFeed(text, who) {
    const box = $('#fhFeed'); if (!box || !$('#stage').classList.contains('fshall')) return;
    const el = who ? h('div', {}, h('b', {}, who + ' '), text) : h('div', {}, text);
    box.append(el);
    while (box.children.length > 5) box.firstChild.remove();
    setTimeout(() => el.classList.add('out'), 7000); setTimeout(() => el.remove(), 7700);
  }
  function stageChat(text) {
    { const i = text.indexOf(': '); if (i > 0 && i < 40) fhFeed(text.slice(i + 2), text.slice(0, i)); else fhFeed(text); }
    const box = $('#stageChat');
    const el = h('div', {}, text);
    box.append(el);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => el.remove(), 6000);
  }

  /* ---------------- chat & reactions ---------------- */
  let unread = 0;
  // Turns http(s) links in chat text into safe clickable links (text nodes only, never HTML)
  function linkify(text) {
    const out = [];
    const t = String(text || '');
    const re = /https?:\/\/[^\s<>"']+/g;
    let last = 0, mm;
    while ((mm = re.exec(t))) {
      if (mm.index > last) out.push(t.slice(last, mm.index));
      const url = mm[0].replace(/[.,!?)]+$/, '');
      out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow', class: 'chatlink' }, url));
      last = mm.index + url.length;
    }
    if (last < t.length) out.push(t.slice(last));
    return out.length ? out : [t];
  }
  function addChat(m, initial) {
    (S.chatLog ||= []).push(m); if (S.chatLog.length > 20) S.chatLog.shift(); if (pipOn) setTimeout(renderPip, 0);
    const list = $('#chatList');
    const near = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const mine = m.from === S.me;
    list.append(m.system
      ? h('div', { class: 'sys' }, m.text)
      : h('div', { class: 'msg' + (mine ? ' mine' : '') },
          h('div', { class: 'av', style: `background:${avatarBg(m.name || '?')}` }, ((m.name || '?').trim()[0] || '?').toUpperCase()),
          h('div', { class: 'mb' },
            h('div', { class: 'mh' }, h('b', {}, mine ? 'You' : m.name), h('span', { class: 'ts' }, time)),
            m.voice ? voiceBubble(m) : h('div', { class: 'bubble' }, ...linkify(m.text)))));
    if (!initial && !m.system) stageChat(m.name + ': ' + (m.voice ? '🎤 voice note' : m.text));
    while (list.children.length > 200) list.firstChild.remove();
    if (near || m.from === S.me || initial) list.scrollTop = list.scrollHeight;
    const chatHidden = $('#tab-chat').classList.contains('hidden') || (document.body.classList.contains('split') && !document.body.classList.contains('chatopen'));
    if (!initial && !m.system && m.from !== S.me && (chatHidden || document.hidden)) {
      unread++;
      $('#unread').textContent = unread; $('#unread').classList.remove('hidden');
      if (!document.body.classList.contains('chatopen')) fabUnread(unread);
      document.title = `(${unread}) ${S.meta?.name || 'Hoomie'}`;
    }
  }
  function fabUnread(n) { const b = $('#fabUnread'); if (!b) return; b.textContent = n; b.classList.toggle('hidden', !n); }
  function clearUnread() { fabUnread(0); unread = 0; $('#unread').classList.add('hidden'); document.title = (S.meta?.name || 'Hoomie') + ' · Hoomie'; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#tab-chat').classList.contains('hidden')) clearUnread(); });

  /* ---------------- cinema hall mode ---------------- */
  const THROW_EMOJI = { popcorn: '🍿', tomato: '🍅', heart: '❤️', rose: '🌹', confetti: '🎉' };
  let cinemaOn = false;
  function setCinema(on) {
    cinemaOn = !!on;
    // the theatre needs the full-height layout (seats sit under the screen)
    if (cinemaOn) { setCinema.split = document.body.classList.contains('split'); document.body.classList.remove('split'); }
    else if (setCinema.split) document.body.classList.add('split');
    document.body.classList.toggle('cinema', cinemaOn);
    $('#btnCinemaTop')?.classList.toggle('on', cinemaOn);
    $('#hall').classList.toggle('hidden', !cinemaOn);
    try { localStorage.setItem('hoomie.cinema', cinemaOn ? '1' : ''); } catch {}
    if (cinemaOn) { renderHall(); toast('🎬 Cinema hall – tap your seat to throw popcorn at the screen, or a friend’s seat to throw at them'); }
  }
  // one muted <video> per person for the cinema seats (sound keeps playing from the normal call tile)
  const seatVids = new Map();
  function seatVideo(u) {
    const me = u.id === S.me;
    const stream = me ? local.cam : remoteStream(u.id, 'cam');
    const live = me ? !!local.camTrack : !!(u.cam && stream && stream.getVideoTracks().some((t) => t.readyState === 'live'));
    let v = seatVids.get(u.id);
    if (!live) { if (v) { v.srcObject = null; seatVids.delete(u.id); } return null; }
    if (!v) { v = h('video', { autoplay: true, playsinline: true, class: 'seatcam' + (me ? ' mirror' : '') }); seatVids.set(u.id, v); }
    v.muted = true;
    if (v.srcObject !== stream) v.srcObject = stream;
    setTimeout(() => v.paused && v.play().catch(() => {}), 0);
    return v;
  }
  function renderHall() {
    if (!cinemaOn) return;
    const seats = S.seats || {};
    const people = [...S.users.values()];
    const ghostList = (window.HMFUN?.ghosts?.() || []).map((g) => ({ id: 'ghost:' + g.k, name: g.name, ghost: true }));
    // as many seats as people (at least 2, always an even number): 2, 4, 6…
    const maxIdx = Math.max(-1, ...people.map((u) => (seats[u.id] ?? -1)));
    let N = Math.max(2, people.length + ghostList.length, maxIdx + 1); if (N % 2) N++;
    const slots = Array(N).fill(null);
    for (const u of people) { const k = seats[u.id]; if (k != null && k < N && !slots[k]) slots[k] = u; }
    for (const u of [...people.filter((u) => !slots.includes(u)), ...ghostList]) { const k = slots.indexOf(null); if (k >= 0) slots[k] = u; else slots.push(u); }
    const perRow = slots.length <= 4 ? slots.length : slots.length <= 8 ? 4 : 6;
    const rows = []; for (let k = 0; k < slots.length; k += perRow) rows.push(slots.slice(k, k + perRow).map((u, c) => [u, k + c]));
    const canMove = (u) => u && !u.ghost && (u.id === S.me || S.me === S.hostId);
    $('#hallSeats').style.setProperty('--per', perRow);
    $('#hallSeats').replaceChildren(...rows.map((row, ri) => h('div', { class: 'hrow', style: `--ri:${ri}` }, ...row.map(([u, idx]) => {
      if (!u) return h('div', { class: 'seat empty', 'data-idx': idx }, h('i', { class: 'back' }));
      if (u.ghost) return h('div', { class: 'seat ghost', 'data-id': u.id, 'data-idx': idx }, h('span', { class: 'sav' }, '👻'), h('i', { class: 'back' }), h('small', {}, (u.name || '').split(' ')[0].slice(0, 10)));
      const av = avOf(u);
      const cv = seatVideo(u); // their camera sits in the seat, not on the movie
      return h('div', { class: 'seat' + (u.id === S.me ? ' me' : '') + (cv ? ' cam' : '') + (canMove(u) ? ' movable' : ''), 'data-id': u.id, 'data-idx': idx, onclick: () => !window.HMFUN?.justDragged?.() && window.HMFUN?.seatMenu?.(u.id) },
        h('span', { class: 'sav', style: `background:${cv ? '#000' : av.bg}` }, cv || av.ch),
        h('i', { class: 'back' }),
        h('small', {}, (u.id === S.me ? 'You' : (u.name || '').split(' ')[0].slice(0, 10)) + (u.rk ? ' ' + u.rk : '')));
    }))));
  }
  function throwFx(d) {
    const { item, from, name, x } = d;
    const emoji = THROW_EMOJI[item]; if (!emoji) return;
    if (d.to && window.HMFUN?.seatThrow) return window.HMFUN.seatThrow(d, emoji);
    const st = $('#stage');
    const fsh = st.classList.contains('fshall');
    if (!cinemaOn && !fsh) return floatReact(emoji, name);
    const layer = $('#throwLayer'), stage = layer.getBoundingClientRect();
    const seat = document.querySelector(fsh ? `#fhSeats .fh-seat[data-id="${CSS.escape(from)}"] .fh-av` : `#hallSeats .seat[data-id="${CSS.escape(from)}"]`);
    const sr = seat ? seat.getBoundingClientRect() : { left: stage.left + stage.width / 2, top: stage.bottom + 120, width: 0, height: 0 };
    const sx = sr.left + sr.width / 2 - stage.left, sy = sr.top + sr.height / 2 - stage.top;
    const tx = stage.width * (0.2 + 0.6 * (x ?? Math.random())), ty = stage.height * (0.25 + 0.38 * Math.random());
    const seatEl = fsh ? seat?.closest('.fh-seat') : seat;
    if (seatEl) { seatEl.classList.remove('threw'); void seatEl.offsetWidth; seatEl.classList.add('threw'); }
    // how many pieces fly, and how they fly
    const n = item === 'popcorn' ? 6 : item === 'confetti' ? 3 : 1;
    const dur = item === 'heart' ? 1100 : item === 'rose' ? 1050 : item === 'tomato' ? 820 : 760;
    for (let k = 0; k < n; k++) {
      const el = h('span', { class: 'thrown t-' + item }, item === 'confetti' ? '🎉' : emoji);
      layer.append(el);
      const jx = (Math.random() - 0.5) * (item === 'popcorn' ? 70 : 24), jy = (Math.random() - 0.5) * (item === 'popcorn' ? 40 : 14);
      const ex = tx + jx, ey = ty + jy;
      const peak = Math.min(sy, ey) - 70 - Math.random() * 60; // nice high arc
      const spin = (item === 'tomato' ? 540 : item === 'rose' ? 200 : item === 'heart' ? 0 : 720) * (Math.random() > 0.5 ? 1 : -1);
      const s0 = item === 'heart' ? 0.7 : 1.5, s1 = item === 'heart' ? 1.5 : 1.15, s2 = item === 'heart' ? 1.25 : 0.8; // big near you, smaller at the screen
      const kf = item === 'heart'
        ? [ // hearts float up and drift, like they are blown
          { transform: `translate(${sx}px, ${sy}px) scale(${s0})`, opacity: 0 },
          { transform: `translate(${sx + (ex - sx) * 0.3 - 30}px, ${sy - 40}px) scale(1)`, opacity: 1, offset: 0.2 },
          { transform: `translate(${(sx + ex) / 2 + 30}px, ${peak}px) scale(${s1})`, opacity: 1, offset: 0.6 },
          { transform: `translate(${ex}px, ${ey}px) scale(${s2})`, opacity: 1 }]
        : [
          { transform: `translate(${sx}px, ${sy}px) scale(${s0}) rotate(0deg)`, opacity: 0.2 },
          { transform: `translate(${sx + (ex - sx) * 0.12}px, ${sy - 30}px) scale(${s0}) rotate(${spin * 0.15}deg)`, opacity: 1, offset: 0.1 },
          { transform: `translate(${(sx + ex) / 2}px, ${peak}px) scale(${s1}) rotate(${spin * 0.55}deg)`, opacity: 1, offset: 0.55 },
          { transform: `translate(${ex}px, ${ey}px) scale(${s2}) rotate(${spin}deg)`, opacity: 1 }];
      const anim = el.animate(kf, { duration: dur + k * 70, delay: k * 70, easing: 'cubic-bezier(.33,.66,.5,1)', fill: 'forwards' });
      // a soft shadow under the flying thing
      const sh = h('i', { class: 'tshadow' }); layer.append(sh);
      sh.animate([{ transform: `translate(${sx}px, ${sy + 26}px) scale(1.2)`, opacity: 0.35 }, { transform: `translate(${ex}px, ${ey + 22}px) scale(.6)`, opacity: 0.25 }], { duration: dur + k * 70, delay: k * 70, easing: 'cubic-bezier(.33,.66,.5,1)', fill: 'forwards' }).onfinish = () => sh.remove();
      anim.onfinish = () => impact(el, item, ex, ey, k);
    }
  }
  // what happens when it hits the screen
  function impact(el, item, x, y, k) {
    const layer = $('#throwLayer');
    const end = () => el.remove();
    if (item === 'tomato') {
      el.animate([{ transform: `translate(${x}px, ${y}px) scale(.8)` }, { transform: `translate(${x}px, ${y}px) scale(1.5, .45)`, opacity: 1 }, { transform: `translate(${x}px, ${y + 6}px) scale(1.7, .2)`, opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' }).onfinish = end;
      const sp = h('span', { class: 'splat', style: `left:${x}px;top:${y}px` });
      layer.append(sp); setTimeout(() => sp.classList.add('drip'), 30); setTimeout(() => sp.remove(), 2800);
      for (let i = 0; i < 9; i++) { // juice drops flying out
        const d = h('i', { class: 'juice', style: `left:${x}px;top:${y}px` }); layer.append(d);
        const a = Math.random() * Math.PI * 2, r = 30 + Math.random() * 60;
        d.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * r}px), calc(-50% + ${Math.sin(a) * r * 0.7}px)) scale(.9)`, opacity: 1, offset: 0.5 }, { transform: `translate(calc(-50% + ${Math.cos(a) * r * 1.1}px), calc(-50% + ${Math.sin(a) * r * 0.7 + 60}px)) scale(.4)`, opacity: 0 }], { duration: 700 + Math.random() * 300, easing: 'cubic-bezier(.2,.7,.5,1)', fill: 'forwards' }).onfinish = () => d.remove();
      }
      shake(7); navigator.vibrate?.(35);
      return;
    }
    if (item === 'popcorn') {
      // bounce off the screen and fall down
      el.animate([{ transform: `translate(${x}px, ${y}px) scale(.8)` }, { transform: `translate(${x + (Math.random() - 0.5) * 60}px, ${y - 30}px) scale(.85) rotate(${Math.random() * 300}deg)`, offset: 0.3 }, { transform: `translate(${x + (Math.random() - 0.5) * 90}px, ${y + 140 + Math.random() * 80}px) scale(.7) rotate(${Math.random() * 600}deg)`, opacity: 0 }], { duration: 900, easing: 'cubic-bezier(.3,0,.7,1)', fill: 'forwards' }).onfinish = end;
      if (!k) { shake(2); burst(x, y, ['🍿'], 4, 50, 70); }
      return;
    }
    if (item === 'heart') {
      el.animate([{ transform: `translate(${x}px, ${y}px) scale(1.25)` }, { transform: `translate(${x}px, ${y}px) scale(2)`, offset: 0.35 }, { transform: `translate(${x}px, ${y}px) scale(2.6)`, opacity: 0 }], { duration: 520, easing: 'ease-out', fill: 'forwards' }).onfinish = end;
      for (let i = 0; i < 8; i++) { // little hearts rising
        const p = h('span', { class: 'mini', style: `left:${x}px;top:${y}px` }, ['❤️', '💕', '💖'][i % 3]); layer.append(p);
        const dx = (Math.random() - 0.5) * 140, up = 80 + Math.random() * 110;
        p.animate([{ transform: 'translate(-50%,-50%) scale(.4)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx * 0.5}px), calc(-50% - ${up * 0.5}px)) scale(1)`, opacity: 1, offset: 0.4 }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% - ${up}px)) scale(.7)`, opacity: 0 }], { duration: 1300 + Math.random() * 600, easing: 'ease-out', fill: 'forwards' }).onfinish = () => p.remove();
      }
      return;
    }
    if (item === 'rose') {
      el.animate([{ transform: `translate(${x}px, ${y}px) scale(.8)` }, { transform: `translate(${x}px, ${y + 10}px) scale(.9) rotate(20deg)`, offset: 0.3 }, { transform: `translate(${x + 20}px, ${y + 170}px) scale(.7) rotate(80deg)`, opacity: 0 }], { duration: 1400, easing: 'ease-in', fill: 'forwards' }).onfinish = end;
      for (let i = 0; i < 9; i++) { // petals drift down, swaying
        const p = h('span', { class: 'mini petal', style: `left:${x}px;top:${y}px` }, '🌸'); layer.append(p);
        const dx = (Math.random() - 0.5) * 160, sw = 20 + Math.random() * 30;
        p.animate([{ transform: 'translate(-50%,-50%) rotate(0deg) scale(.6)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx * 0.4 + sw}px), calc(-50% + 40px)) rotate(120deg) scale(.8)`, opacity: 1, offset: 0.3 }, { transform: `translate(calc(-50% + ${dx * 0.7 - sw}px), calc(-50% + 110px)) rotate(240deg) scale(.7)`, opacity: 0.9, offset: 0.65 }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + 190px)) rotate(360deg) scale(.6)`, opacity: 0 }], { duration: 2200 + Math.random() * 900, easing: 'ease-in-out', fill: 'forwards' }).onfinish = () => p.remove();
      }
      return;
    }
    // confetti: pop, then paper falls with gravity
    el.animate([{ transform: `translate(${x}px, ${y}px) scale(.8)` }, { transform: `translate(${x}px, ${y}px) scale(1.6)`, opacity: 0 }], { duration: 300, fill: 'forwards' }).onfinish = end;
    if (k) return;
    const cols = ['#ff5466', '#ffd166', '#4f8cff', '#2fd39a', '#f4f2ef', '#a07bff'];
    for (let i = 0; i < 34; i++) {
      const p = h('i', { class: 'bit', style: `left:${x}px;top:${y}px;background:${cols[i % cols.length]}` }); layer.append(p);
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4, v = 60 + Math.random() * 120;
      const px = Math.cos(a) * v, py = Math.sin(a) * v;
      p.animate([{ transform: 'translate(-50%,-50%) rotate(0deg)', opacity: 1 }, { transform: `translate(calc(-50% + ${px}px), calc(-50% + ${py}px)) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: 0.35 }, { transform: `translate(calc(-50% + ${px * 1.3}px), calc(-50% + ${py + 220}px)) rotate(${Math.random() * 900}deg)`, opacity: 0 }], { duration: 1600 + Math.random() * 700, easing: 'cubic-bezier(.15,.6,.6,1)', fill: 'forwards' }).onfinish = () => p.remove();
    }
  }
  function burst(x, y, chars, count, spread, fall) {
    const layer = $('#throwLayer');
    for (let i = 0; i < count; i++) {
      const p = h('span', { class: 'mini', style: `left:${x}px;top:${y}px` }, chars[i % chars.length]); layer.append(p);
      const dx = (Math.random() - 0.5) * spread * 2, up = 20 + Math.random() * 40;
      p.animate([{ transform: 'translate(-50%,-50%) scale(.5)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx * 0.6}px), calc(-50% - ${up}px)) scale(.8) rotate(90deg)`, opacity: 1, offset: 0.3 }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${fall + Math.random() * 60}px)) scale(.6) rotate(300deg)`, opacity: 0 }], { duration: 1000 + Math.random() * 400, easing: 'cubic-bezier(.3,0,.7,1)', fill: 'forwards' }).onfinish = () => p.remove();
    }
  }
  function shake(px) {
    const t = $('#stage').querySelector('#streamVideo:not(.hidden), #liveVideo:not(.hidden), #fileVideo:not(.hidden), #ytWrap:not(.hidden)');
    if (!t || !t.animate) return;
    t.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${px}px, ${-px / 2}px)` }, { transform: `translate(${-px}px, ${px / 2}px)` }, { transform: `translate(${px / 2}px, 0)` }, { transform: 'translate(0,0)' }], { duration: 260, easing: 'ease-out' });
  }
  let lastThrow = 0;
  $$('#hallThrow button').forEach((b) => (b.onclick = () => {
    if (S.meta && !S.meta.reactions) return toast('Reactions are turned off in this room');
    if (Date.now() - lastThrow < 350) return; lastThrow = Date.now();
    socket?.emit('cinema:throw', b.dataset.t);
  }));
  // the admin can switch the 3D hall off for everyone
  let cinemaAllowed = true;
  window.HW?.cfgReady?.then((c) => {
    cinemaAllowed = c.cinema !== false;
    ['#btnCinemaTop'].forEach((s) => $(s)?.classList.toggle('hidden', !cinemaAllowed));
    if (!cinemaAllowed && cinemaOn) setCinema(false);
    syncFsHall();
  });
  if ($('#btnCinemaTop')) $('#btnCinemaTop').onclick = () => setCinema(!cinemaOn);

  /* ---------------- full-screen theatre: movie 80% + hall panel 20% (landscape) ---------------- */
  let fsHallOff = (() => { try { return localStorage.getItem('hoomie.fshall') === 'off'; } catch { return false; } })();
  let fsLocked = false;
  const inFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement) || $('#stage').classList.contains('pseudo-fs');
  function syncFsHall() {
    const st = $('#stage'); if (!st) return;
    const fs = inFs(), land = innerWidth > innerHeight, can = fs && cinemaAllowed;
    st.classList.toggle('port', fs && !land);
    st.classList.toggle('fsmode', fs);
    $('#fsBtn').title = fs ? 'Exit full screen' : 'Full screen';
    $('#fsBtn').innerHTML = `<svg class="ic"><use href="/icons.svg#i-${fs ? 'minimize' : 'maximize'}"/></svg>`;
    st.classList.toggle('fshall', can && !fsHallOff);
    st.classList.toggle('fsh-hidden', can && fsHallOff);
    if (!fs && fsLocked) setFsLock(false);
    if (can && !fsHallOff) renderFsHall();
  }
  function renderFsHall() {
    const wrap = $('#fhSeats'); if (!wrap || !$('#stage').classList.contains('fshall')) return;
    const ids = [...S.users.keys()].sort((x, y) => (y === S.me) - (x === S.me));
    for (const el of [...wrap.children]) if (!S.users.has(el.dataset.id)) el.remove();
    ids.forEach((id, i) => {
      const u = S.users.get(id); const me = id === S.me;
      let el = [...wrap.children].find((x) => x.dataset.id === id);
      if (!el) el = h('div', { class: 'fh-seat', 'data-id': id }, h('div', { class: 'fh-av' }, h('span', { class: 'fh-ch' })), h('i', { class: 'fh-chair' }), h('small'));
      if (wrap.children[i] !== el) wrap.insertBefore(el, wrap.children[i] || null);
      el.classList.toggle('me', me);
      const stream = me ? local.cam : remoteStream(id, 'cam');
      const hasVideo = me ? !!local.camTrack : !!(u.cam && stream && stream.getVideoTracks().some((t) => t.readyState === 'live'));
      const av = el.querySelector('.fh-av'), ao = avOf(u);
      let v = av.querySelector('video');
      if (hasVideo) {
        if (!v) { v = h('video', { autoplay: true, playsinline: true }); av.append(v); }
        v.muted = true; // the sound already plays from the normal call tile
        if (v.srcObject !== stream) v.srcObject = stream;
        if (v.paused) v.play().catch(() => {});
      } else if (v) { v.srcObject = null; v.remove(); }
      av.style.background = hasVideo ? '#000' : ao.bg;
      av.querySelector('.fh-ch').textContent = hasVideo ? '' : ao.ch;
      el.querySelector('small').textContent = (me ? 'You' : (u.name || '').split(' ')[0].slice(0, 10)) + (u.mic ? '' : ' 🔇');
    });
    const meU = S.users.get(S.me);
    $('#fhBtns [data-f="mic"]')?.classList.toggle('off', !meU?.mic);
    $('#fhBtns [data-f="cam"]')?.classList.toggle('off', !local.camTrack);
    $('#fhBtns [data-f="stop"]')?.classList.toggle('hidden', !(local.file || local.screen));
  }
  function setFsLock(on) {
    fsLocked = !!on;
    const st = $('#stage');
    st.classList.toggle('fs-locked', fsLocked);
    if (fsLocked) st.classList.remove('ctl-on');
    $('#fhLock').textContent = fsLocked ? '🔒' : '🔓';
    $('#fhLock').title = fsLocked ? 'Unlock' : 'Lock screen';
    const sv = $('#streamVideo'); if (sv) sv.controls = !fsLocked;
    $('#fhChat')?.classList.add('hidden');
    if (fsLocked) fhFeed('🔒 Screen locked – tap 🔒 to unlock'); else fhFeed('🔓 Unlocked');
  }
  // while locked, taps on the movie do nothing (no accidental pause / seek / exit)
  ['click', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'dblclick'].forEach((ev) => $('#stage').addEventListener(ev, (e) => {
    if (!fsLocked || e.target.closest('#fhLock')) return;
    e.stopPropagation(); if (e.cancelable && ev !== 'touchstart') e.preventDefault();
  }, true));
  $('#fhLock').onclick = (e) => { e.stopPropagation(); setFsLock(!fsLocked); };
  $('#fhHide').onclick = (e) => { e.stopPropagation(); fsHallOff = true; try { localStorage.setItem('hoomie.fshall', 'off'); } catch {} syncFsHall(); };
  $('#fhShow').onclick = (e) => { e.stopPropagation(); fsHallOff = false; try { localStorage.setItem('hoomie.fshall', ''); } catch {} syncFsHall(); };
  $$('#fhBtns button').forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    if (b.dataset.t) {
      if (S.meta && !S.meta.reactions) return toast('Reactions are turned off in this room');
      if (Date.now() - lastThrow < 350) return; lastThrow = Date.now();
      return socket?.emit('cinema:throw', b.dataset.t);
    }
    const f = b.dataset.f;
    if (f === 'mic') $('#btnMic').click();
    else if (f === 'cam') $('#btnCam').click();
    else if (f === 'exit') toggleFullscreen();
    else if (f === 'stop') $('#stopLive').click();
    else if (f === 'chat') { const c = $('#fhChat'); c.classList.toggle('hidden'); if (!c.classList.contains('hidden')) $('#fhChatIn').focus(); }
    setTimeout(renderFsHall, 400);
  }));
  $('#fhChat').onsubmit = (e) => {
    e.preventDefault(); e.stopPropagation();
    const t = $('#fhChatIn').value.trim(); if (!t) return;
    $('#chatInput').value = t; $('#chatForm').requestSubmit ? $('#chatForm').requestSubmit() : $('#chatForm').dispatchEvent(new Event('submit', { cancelable: true }));
    $('#fhChatIn').value = '';
  };
  ['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, () => setTimeout(syncFsHall, 60)));
  addEventListener('resize', () => syncFsHall());
  addEventListener('orientationchange', () => setTimeout(syncFsHall, 300));

  function floatReact(emoji, name) {
    const el = h('div', { class: 'floater', style: `left:${8 + Math.random() * 80}%` }, emoji, h('small', {}, name));
    $('#reactLayer').append(el);
    setTimeout(() => el.remove(), 2700);
  }

  /* ---------------- input / search ---------------- */
  function parseInput(raw) {
    const s = raw.trim();
    if (!s) return null;
    let u;
    try { if (/\s/.test(s)) throw 0; u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return { search: s }; }
    if (!u.hostname.includes('.')) return { search: s };
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = u.pathname.split('/')[1];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com')
      id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/) || [])[1];
    if (id && /^[\w-]{11}$/.test(id)) return { kind: 'youtube', videoId: id };
    if (host === 'youtube.com') return { error: 'No video found in this YouTube link. Paste a link to a single video or song (not a playlist or channel).' };
    if (/\.(mp4|webm|m4v|mov|ogv|ogg|mp3|m4a|aac|wav|flac|m3u8)$/i.test(u.pathname)) return { kind: 'url', url: u.href };
    return { site: u.href };
  }

  function submitInput(toQueue) {
    const input = $('#urlInput');
    const r = parseInput(input.value);
    if (!r) return;
    if (r.search) return doSearch(r.search);
    if (r.error) return toast(r.error, 'err');
    if (r.site) return toast('That’s not a direct video link. To watch a website together: Share → "Chrome Tab" → pick that site’s tab.');
    if (!canControl()) return lockedToast();
    socket.emit(toQueue ? 'queue:add' : 'media:load', r);
    if (toQueue) toast('Added to queue');
    input.value = '';
    $('#searchResults').classList.add('hidden');
    closeSheet();
  }

  async function doSearch(q) {
    const box = $('#searchResults');
    if (!S.config.search) {
      return toast('Search by name isn’t enabled yet. In the YouTube app open the video → Share → Copy link → paste it here.');
    }
    box.classList.remove('hidden');
    box.replaceChildren(h('div', { class: 'empty' }, 'Searching…'));
    try {
      const r = await fetch('/api/search?q=' + encodeURIComponent(q));
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (!j.items.length) return box.replaceChildren(h('div', { class: 'empty' }, 'Nothing found'));
      box.replaceChildren(
        h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', {}, 'Results'), h('button', { class: 'small ghost', onclick: () => box.classList.add('hidden') }, '✕')),
        ...j.items.map((it) => {
          const item = { kind: 'youtube', videoId: it.videoId, title: it.title, channel: it.channel };
          return h('div', { class: 'sitem' },
            h('img', { src: it.thumb, alt: '', loading: 'lazy' }),
            h('div', { class: 'meta' }, h('div', { class: 't', title: it.title }, it.title), h('div', { class: 'c' }, it.channel)),
            h('button', { class: 'small primary', onclick: () => { if (!canControl()) return lockedToast(); socket.emit('media:load', item); box.classList.add('hidden'); closeSheet(); } }, '▶'),
            h('button', { class: 'small', onclick: () => { if (!canControl()) return lockedToast(); socket.emit('queue:add', item); toast('Added to queue: ' + it.title); } }, '+'));
        }));
    } catch (e) {
      box.replaceChildren(h('div', { class: 'empty' }, 'Search failed: ' + (e.message || 'error')));
    }
  }

  function closeSheet() { $('#addSheet').classList.add('hidden'); }
  let seekingNow = () => false;
  function skip(sec) {
    const m = S.media;
    if (!m || m.kind === 'none' || !P.ready()) return;
    if (!canControl()) return lockedToast();
    const d = P.dur();
    const t = Math.max(0, Math.min(d ? d - 1 : Infinity, P.cur() + sec));
    socket.emit('media:ctl', { action: 'seek', position: t });
  }
  function jumpTab(tab) {
    $(`.tabs button[data-tab="${tab}"]`)?.click();
    if (window.matchMedia('(max-width: 899px)').matches) $('#side').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let pseudoFs = false;
  function toggleFullscreen() {
    const st = $('#stage');
    const NS = isNativeApp() ? nativePlugin('ScreenShare') : null;
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (pseudoFs) {
      pseudoFs = false; st.classList.remove('pseudo-fs'); document.body.classList.remove('pfs');
      NS?.immersive?.({ on: false }).catch(() => {});
      setTimeout(syncFsHall, 60); setTimeout(syncFsHall, 700);
      return;
    }
    if (NS || !(st.requestFullscreen || st.webkitRequestFullscreen)) {
      pseudoFs = true; st.classList.add('pseudo-fs'); document.body.classList.add('pfs');
      NS?.immersive?.({ on: true, landscape: true }).catch(() => {});
      setTimeout(syncFsHall, 60); setTimeout(syncFsHall, 700);
      return;
    }
    const p = (st.requestFullscreen || st.webkitRequestFullscreen).call(st);
    Promise.resolve(p).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => { pseudoFs = true; st.classList.add('pseudo-fs'); document.body.classList.add('pfs'); setTimeout(syncFsHall, 60); });
  }

  /* ---------------- toolkit shortcuts from the home screen ---------------- */
  function flash(el) { if (!el) return; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2400); }
  function openTool(tool) {
    const alone = S.users.size < 2;
    if (tool === 'sleep') return setSleep(true);
    if (tool === 'touch') { flash($('#btnTouch')); return toast(alone ? 'Invite your person – then both press and hold ❤ together' : 'Press and hold ❤ together – your phones buzz when you connect'); }
    if (tool === 'night') return alone ? (flash($('#btnNight')), toast('Invite your person – then tap 🌙 to say good night')) : socket.emit('goodnight');
    if (tool === 'browser') {
      const bu = (new URLSearchParams(location.search).get('bu') || '').slice(0, 300);
      // a web app tile was tapped: open it straight away in the shared browser, no extra taps
      if (bu && S.config?.vbrowser) { const q = new URLSearchParams(location.search); q.delete('tool'); q.delete('bu'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '')); return vbStart(bu); }
      $('#optBrowser').click(); if (bu) $('#brUrl').value = bu; return;
    }
    if (tool === 'file') { $('#addSheet').classList.remove('hidden'); const t = $('#pickStreamFile')?.closest('label'); if (t) { t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 2400); } return toast('Tap “My movie file” and pick a video – everyone in the room will see it'); }
    if (tool === 'memory') return alone ? (toast('Memories work best together – invite your person, turn cameras on, then tap 📷'), flash($('#btnMemory'))) : makeMemory();
    if (tool === 'nudge') { flash($('#btnNudge')); return toast(alone ? 'Invite your person – then tap 💓 any time to buzz their phone' : 'Tap 💓 to buzz their phone'); }
    if (tool === 'voice') { document.querySelector('[data-tab="chat"]')?.click(); flash($('#btnVoice')); return toast('Tap 🎤 to record, tap again to send'); }
  }

  /* ---------------- room time (tokens) ---------------- */
  setInterval(() => {
    if (!S.expiresAt) return;
    const ms = S.expiresAt - (typeof serverNow === 'function' ? serverNow() : Date.now());
    const m = Math.max(0, Math.floor(ms / 60000));
    const el = $('#timeLeftTxt');
    if (el) el.textContent = m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
    $('#timeLeft')?.classList.toggle('warn', ms < 10 * 60000);
  }, 1000);
  async function extendRoom() {
    const cost = S.meta?.roomCost || 5, hrs = S.meta?.roomHours || 5;
    if (!window.HW) return;
    const me = window.HW.me || (await window.HW.ensure());
    if (me.tokens < cost) return window.HW.openWallet(`Extending needs ${cost} tokens – you have ${me.tokens}. Watch short ads to earn tokens.`);
    if (!(await window.HMConfirm(`Add ${hrs} more hours to this room for ${cost} tokens? You have ${me.tokens}.`, 'Extend'))) return;
    const r = await window.HW.api(`/api/rooms/${roomId}/extend`);
    if (r.error) { if (r.status === 402) window.HW.openWallet(r.error); else toast(r.error, 'err'); return; }
    toast(`Room extended by ${hrs} hours ✓ (${r.tokens} tokens left)`);
  }
  function roomEnded(fromJoin) {
    if (document.querySelector('.endedscreen')) return;
    const el = document.createElement('div');
    el.className = 'endedscreen';
    el.innerHTML = `<div><b>${fromJoin ? 'This room has ended' : 'Room time is over'}</b><p>Rooms run for ${S.meta?.roomHours || 5} hours on ${S.meta?.roomCost || 5} tokens. Start a new one from home – your tokens are waiting.</p><a class="btn primary big" href="/">Go to Home</a></div>`;
    document.body.appendChild(el);
    try { peers?.forEach?.((p) => p.pc?.close?.()); } catch {}
  }

  /* ---------------- OTT sync ---------------- */
  const hms = (t) => { t = Math.max(0, Math.floor(t)); return `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
  setInterval(() => {
    if (S.media?.kind !== 'ott') return;
    $('#ottClock').textContent = hms(expected());
    $('#ottStatus').textContent = S.media.playing ? '● Playing in sync' : 'Paused';
    $('#ottStatus').classList.toggle('on', !!S.media.playing);
    $('#ottGo').textContent = S.media.playing ? 'Pause for everyone' : '3-2-1 Play together';
  }, 250);
  function ottCountdown({ at, by }) {
    const el = $('#ottCount');
    el.classList.remove('hidden');
    const tick = () => {
      const left = Math.ceil((at - serverNow()) / 1000);
      if (left <= 0) { el.textContent = 'PLAY ▶'; navigator.vibrate?.(200); setTimeout(() => el.classList.add('hidden'), 900); return; }
      el.replaceChildren(h('small', {}, by ? by + ' started the countdown' : 'Get ready'), h('b', {}, String(left)), h('small', {}, 'Press play in your app at zero'));
      setTimeout(tick, 100);
    };
    tick();
  }

  /* ---------------- pause for everyone (buffer report) ---------------- */
  let bufSince = 0, bufReported = false;
  function bufferedAhead() {
    try {
      if (mode === 'youtube') return ytPlayer.getVideoLoadedFraction() * ytPlayer.getDuration() - ytPlayer.getCurrentTime();
      const b = vid.buffered; return b.length ? b.end(b.length - 1) - vid.currentTime : 0;
    } catch { return 0; }
  }
  function checkBuffering() {
    const m = S.media;
    if (!m || !socket?.connected || !P.ready() || S.live) return;
    const stalled = mode === 'youtube' ? ytPlayer.getPlayerState() === 3 : (m.playing && vid.readyState < 3 && !vid.paused);
    if (m.playing && stalled) {
      bufSince ||= Date.now();
      if (!bufReported && Date.now() - bufSince > 1800) { bufReported = true; socket.emit('media:buffer', { seq: m.seq, on: true }); }
    } else {
      bufSince = 0;
      if (bufReported && (m.playing || bufferedAhead() > 4)) { bufReported = false; socket.emit('media:buffer', { seq: m.seq, on: false }); }
    }
  }

  /* ---------------- voice notes ---------------- */
  function voiceBubble(m) {
    const a = new Audio(m.voice);
    const btn = h('button', { class: 'vplay', html: ic('play') });
    const bar = h('i', {});
    const wrap = h('div', { class: 'bubble voice' }, btn, h('span', { class: 'vbar' }, bar), h('small', {}, fmt(m.dur || 0)));
    btn.onclick = () => { if (a.paused) { a.play(); } else a.pause(); };
    a.onplay = () => (btn.innerHTML = ic('pause'));
    a.onpause = a.onended = () => (btn.innerHTML = ic('play'));
    a.ontimeupdate = () => { bar.style.width = (a.currentTime / (a.duration || m.dur || 1)) * 100 + '%'; };
    return wrap;
  }
  let rec = null, recChunks = [], recStart = 0, recT = null, recCancelled = false;
  async function toggleVoice() {
    if (rec) { rec.stop(); return; }
    if (S.meta && !S.meta.chat) return toast('The host turned chat off');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { return toast('Microphone permission was denied', 'err'); }
    const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    rec = new MediaRecorder(stream, { mimeType: mime || undefined, audioBitsPerSecond: 32000 });
    recChunks = []; recStart = Date.now(); recCancelled = false;
    rec.ondataavailable = (e) => e.data.size && recChunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(recT);
      $('#recBar').classList.add('hidden'); $('#chatInput').classList.remove('hidden');
      $('#btnVoice').classList.remove('live'); $('#btnVoice').innerHTML = ic('mic');
      const dur = (Date.now() - recStart) / 1000;
      const blob = new Blob(recChunks, { type: rec.mimeType || 'audio/webm' });
      rec = null;
      if (recCancelled || dur < 0.8) return;
      const fr = new FileReader();
      fr.onload = () => socket.emit('chat:voice', { data: fr.result, dur: Math.round(dur) });
      fr.readAsDataURL(blob);
    };
    rec.start(250);
    $('#recBar').classList.remove('hidden'); $('#chatInput').classList.add('hidden');
    $('#btnVoice').classList.add('live'); $('#btnVoice').innerHTML = ic('send');
    recT = setInterval(() => {
      const t = (Date.now() - recStart) / 1000;
      $('#recTime').textContent = fmt(t);
      if (t >= 60) rec?.stop();
    }, 250);
  }

  /* ---------------- watchlist ---------------- */
  function renderWatchlist(list) {
    S.watchlist = list || [];
    const box = $('#watchList');
    if (!S.watchlist.length) return box.replaceChildren(h('div', { class: 'empty' }, 'Your watchlist is empty – add a movie or link above 🍿'));
    box.replaceChildren(...S.watchlist.slice().reverse().map((w) =>
      h('div', { class: 'row' + (w.done ? ' done' : '') },
        w.thumb ? h('img', { src: w.thumb, alt: '', loading: 'lazy' }) : h('div', { class: 'wl-ic', html: ic('clapperboard') }),
        h('div', { class: 'grow' }, h('div', { class: 't', title: w.title }, w.title), h('div', { class: 'c' }, (w.done ? '✓ Watched · ' : '') + 'by ' + w.by)),
        w.item ? h('button', { class: 'icon-btn sm', title: 'Play now', html: ic('play'), onclick: () => (canControl() ? socket.emit('watch:play', w.wid) : lockedToast()) }) : null,
        h('button', { class: 'icon-btn sm', title: 'Watched', html: ic('check'), onclick: () => socket.emit('watch:toggle', w.wid) }),
        h('button', { class: 'icon-btn sm', title: 'Remove', html: ic('trash-2'), onclick: () => socket.emit('watch:remove', w.wid) }))));
  }

  /* ---------------- schedule ---------------- */
  let schedT = null;
  function renderSchedule() {
    clearInterval(schedT);
    const at = S.meta?.scheduledAt;
    $('#schedBanner').classList.toggle('hidden', !at || at < Date.now() - 3600000);
    if (!at) return;
    const name = S.meta?.name || 'Movie Night';
    const d = new Date(at);
    const z = (n) => String(n).padStart(2, '0');
    const gcal = (t) => `${t.getUTCFullYear()}${z(t.getUTCMonth() + 1)}${z(t.getUTCDate())}T${z(t.getUTCHours())}${z(t.getUTCMinutes())}00Z`;
    $('#schedCal').href = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(name + ' – Hoomie') +
      '&dates=' + gcal(d) + '/' + gcal(new Date(at + 2 * 3600000)) + '&details=' + encodeURIComponent('Join to watch together: ' + inviteUrl());
    const tick = () => {
      const ms = at - Date.now();
      if (ms <= 0) { $('#schedText').textContent = `${name} has started! 🍿`; return; }
      const hh = Math.floor(ms / 3600000), mm = Math.floor((ms % 3600000) / 60000), ss = Math.floor((ms % 60000) / 1000);
      $('#schedText').textContent = `${name} starts in ${hh ? hh + 'h ' : ''}${mm}m ${hh ? '' : ss + 's'} · ${d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
    };
    tick(); schedT = setInterval(tick, 1000);
  }

  /* ---------------- streak (this device) ---------------- */
  function bumpStreak() {
    const key = 'streak.' + roomId;
    const today = new Date().toDateString();
    const yest = new Date(Date.now() - 86400000).toDateString();
    let st = load(key, { last: null, n: 0 });
    if (st.last !== today) { st = { last: today, n: st.last === yest ? st.n + 1 : 1 }; save(key, st); }
    if (st.n >= 2) { $('#streak').classList.remove('hidden'); $('#streak b').textContent = st.n; $('#streak').title = `${st.n} days in a row together 🔥`; }
  }

  /* ---------------- nudge ---------------- */
  function raiseHand() {
    const meU = S.users.get(S.me);
    const up = !meU?.hand;
    socket.emit('hand', { up });
    toast(up ? '✋ Hand raised – the host will let you talk' : 'Hand lowered');
  }
  /* ---- couple: Touch Heart + Good Night ---- */
  function onTouch({ ids, match }) {
    const btn = $('#btnTouch');
    if (!btn) return;
    const other = ids.some((id) => id !== S.me);
    btn.classList.toggle('other', other);
    if (match && !btn.dataset.matched) {
      btn.dataset.matched = '1';
      try { navigator.vibrate?.([80, 60, 80, 60, 200]); } catch {}
      const fx = h('div', { class: 'touchfx' }, h('div', { class: 'tfheart' }, '❤️'), h('b', {}, 'Connected ❤️'), h('small', {}, 'You are both holding the heart'));
      document.body.append(fx); setTimeout(() => fx.remove(), 2600);
    }
    if (!match) delete btn.dataset.matched;
    if (other && !ids.includes(S.me) && !btn.dataset.hinted) { btn.dataset.hinted = '1'; toast('💞 Someone is holding the heart – press and hold ❤️ too'); setTimeout(() => delete btn.dataset.hinted, 15000); }
  }
  function onGoodnight({ from, name }) {
    const fx = h('div', { class: 'gnfx' }, h('div', { class: 'gnmoon' }, '🌙'), h('b', {}, from === S.me ? 'Good night sent 🌙' : `${name} says good night 🌙`), h('small', {}, 'Sleep together keeps the call on with soft sounds'),
      h('div', { class: 'row2' }, h('button', { class: 'ghost-btn', onclick: () => fx.remove() }, 'Close'), h('button', { class: 'primary', onclick: () => { fx.remove(); $('#btnSleep')?.click(); } }, 'Sleep together')));
    document.body.append(fx);
    try { navigator.vibrate?.(60); } catch {}
    setTimeout(() => fx.remove(), 9000);
  }
  function onNudge({ name }) {
    navigator.vibrate?.([120, 80, 120, 80, 220]);
    toast(`💓 ${name} is missing you`);
    const fx = $('#nudgeFx');
    for (let i = 0; i < 14; i++) {
      const el = h('span', { style: `left:${10 + Math.random() * 80}%;animation-delay:${Math.random() * 0.6}s;font-size:${22 + Math.random() * 26}px` }, '❤');
      fx.append(el); setTimeout(() => el.remove(), 3200);
    }
  }

  /* ---------------- doodle on the video ---------------- */
  const dcv = $('#doodle');
  const dctx = dcv.getContext('2d');
  let doodleOn = false, dColor = '#ff2d3d', dPts = [], dDown = false, dFlush = null;
  function sizeDoodle() { const r = dcv.getBoundingClientRect(); if (dcv.width !== Math.round(r.width) || dcv.height !== Math.round(r.height)) { dcv.width = Math.round(r.width); dcv.height = Math.round(r.height); } }
  function doodleDraw(st, remote) {
    sizeDoodle();
    const W = dcv.width, H = dcv.height;
    dctx.strokeStyle = st.c; dctx.lineWidth = st.w; dctx.lineCap = 'round'; dctx.lineJoin = 'round';
    dctx.shadowColor = st.c; dctx.shadowBlur = 8;
    dctx.beginPath(); st.p.forEach(([x, y], i) => (i ? dctx.lineTo(x * W, y * H) : dctx.moveTo(x * W, y * H))); dctx.stroke();
    clearTimeout(doodleDraw.t);
    doodleDraw.t = setTimeout(() => { dcv.classList.add('fade'); setTimeout(() => { dctx.clearRect(0, 0, dcv.width, dcv.height); dcv.classList.remove('fade'); }, 700); }, 4000);
  }
  function setDoodle(on) {
    doodleOn = on;
    $('#stage').classList.toggle('doodling', on);
    $('#doodleBar').classList.toggle('hidden', !on);
    $('#btnDoodle').classList.toggle('on', on);
    if (on) toast('Draw on the video – everyone will see it ✏️');
  }
  const dpos = (e) => { const r = dcv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  dcv.addEventListener('pointerdown', (e) => {
    if (!doodleOn) return;
    dDown = true; dcv.setPointerCapture(e.pointerId); dPts = [dpos(e)];
    dFlush = setInterval(() => { if (dPts.length > 1) { const st = { p: dPts, c: dColor, w: 5 }; socket.emit('doodle', st); dPts = [dPts[dPts.length - 1]]; } }, 60);
  });
  dcv.addEventListener('pointermove', (e) => {
    if (!dDown) return;
    const p = dpos(e), last = dPts[dPts.length - 1];
    dPts.push(p); doodleDraw({ p: [last, p], c: dColor, w: 5 });
  });
  const dEnd = () => { if (!dDown) return; dDown = false; clearInterval(dFlush); if (dPts.length > 1) socket.emit('doodle', { p: dPts, c: dColor, w: 5 }); dPts = []; };
  dcv.addEventListener('pointerup', dEnd); dcv.addEventListener('pointercancel', dEnd);

  /* ---------------- sleep together ---------------- */
  let noise = null, clockT = null;
  function makeNoise(kind) {
    stopNoise();
    if (kind === 'off') return;
    const ctx = new AudioContext();
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch); let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = kind === 'fan' ? w : (last + 0.02 * w) / 1.02; d[i] = kind === 'fan' ? w * 0.25 : last * 3.5; }
    }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = kind === 'rain' ? 6000 : kind === 'ocean' ? 900 : 1600;
    const gain = ctx.createGain(); gain.gain.value = 0.35;
    src.connect(filt).connect(gain).connect(ctx.destination);
    if (kind === 'ocean') { const lfo = ctx.createOscillator(); const lg = ctx.createGain(); lfo.frequency.value = 0.12; lg.gain.value = 0.25; lfo.connect(lg).connect(gain.gain); lfo.start(); }
    src.start();
    noise = ctx;
  }
  function stopNoise() { try { noise?.close(); } catch {} noise = null; }
  function setSleep(on) {
    $('#sleepScreen').classList.toggle('hidden', !on);
    clearInterval(clockT);
    if (on) {
      const tick = () => { $('#sleepClock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
      tick(); clockT = setInterval(tick, 10000);
      $('#sleepUsers').replaceChildren(...[...S.users.values()].map((u) => h('span', { class: 'gp' }, h('i', { style: `background:${avatarBg(u.name)}` }, (u.name[0] || '?').toUpperCase()), u.id === S.me ? 'You' : u.name, u.mic ? ' 🎤' : '')));
      if (!local.mic) toast('Tip: turn your mic on so you can talk 🎤');
    } else stopNoise();
  }

  /* ---------------- memory card ---------------- */
  async function makeMemory() {
    const W = 1080, H = 1350;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#2a0306'); g.addColorStop(0.6, '#0b0b0d'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    const frames = [];
    const vids = [...document.querySelectorAll('.tile:not(.novideo) video')].filter((v) => v.videoWidth);
    const lv = $('#liveVideo'); const fv = $('#fileVideo');
    const main = [lv, fv].find((v) => !v.classList.contains('hidden') && v.videoWidth);
    if (main) frames.push(main);
    frames.push(...vids);
    const pad = 70, top = 200;
    if (!frames.length) { x.fillStyle = '#1a1a1d'; x.fillRect(pad, top, W - pad * 2, 760); x.fillStyle = '#9a9aa3'; x.font = '42px system-ui'; x.textAlign = 'center'; x.fillText('Turn your camera on to be in the photo 📷', W / 2, top + 380); }
    const cols = frames.length > 1 ? 2 : 1;
    const cw = (W - pad * 2 - (cols - 1) * 24) / cols, chh = frames.length > 2 ? 360 : 760;
    frames.slice(0, 4).forEach((v, i) => {
      const cx = pad + (i % cols) * (cw + 24), cy = top + Math.floor(i / cols) * (chh + 24);
      x.save(); x.beginPath(); x.roundRect(cx, cy, cw, chh, 28); x.clip();
      const r = Math.max(cw / v.videoWidth, chh / v.videoHeight);
      const dw = v.videoWidth * r, dh = v.videoHeight * r;
      try { x.drawImage(v, cx + (cw - dw) / 2, cy + (chh - dh) / 2, dw, dh); } catch {}
      x.restore();
    });
    const logo = new Image(); logo.src = '/icons/mark.png';
    await new Promise((r) => { logo.onload = r; logo.onerror = r; });
    try { x.drawImage(logo, pad, 60, 140, 140 * (logo.height / logo.width || 0.63)); } catch {}
    x.fillStyle = '#fff'; x.font = 'bold 56px system-ui'; x.textAlign = 'left'; x.fillText('Hoomie', pad + 160, 130);
    x.textAlign = 'center'; x.font = 'bold 54px system-ui'; x.fillText(S.meta?.name || 'Movie Night', W / 2, H - 230);
    x.fillStyle = '#c9c9cf'; x.font = '36px system-ui';
    x.fillText([...S.users.values()].map((u) => u.name).join(' · '), W / 2, H - 170);
    x.fillText(new Date().toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) + (S.media?.title ? ' · ' + S.media.title.slice(0, 30) : ''), W / 2, H - 115);
    x.fillStyle = '#ff2d3d'; x.font = '40px system-ui'; x.fillText('❤ Watch Together. Feel Closer.', W / 2, H - 50);
    const url = c.toDataURL('image/png');
    $('#memoryImg').src = url; $('#memoryDl').href = url;
    $('#memorySheet').classList.remove('hidden');
    $('#memoryShare').onclick = async () => {
      try { const blob = await (await fetch(url)).blob(); await navigator.share({ files: [new File([blob], 'hoomie-memory.png', { type: 'image/png' })], title: 'Hoomie memory' }); }
      catch { toast('Could not share – tap Save instead'); }
    };
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    $('#btnInvite').onclick = () => { openInvite(); loadInviteFriends(); };
    $('#btnGames').onclick = () => window.HM.openGames?.();
    $('#timeLeft')?.addEventListener('click', extendRoom);
    $('#ottStart').onclick = () => {
      if (!canControl()) return lockedToast();
      const title = $('#ottTitleIn').value.trim();
      if (!title) return toast('Enter the movie or show name');
      socket.emit('media:load', { kind: 'ott', service: $('#ottService').value, title, url: $('#ottUrlIn').value.trim() });
      setTimeout(() => socket.emit('media:ctl', { action: 'pause', position: 0 }), 300);
      closeSheet();
    };
    $('#ottGo').onclick = () => { if (!canControl()) return lockedToast(); if (S.media?.playing) socket.emit('media:ctl', { action: 'pause', position: expected() }); else socket.emit('ott:countdown', { position: expected() }); };
    $('#btnVoice').onclick = toggleVoice;
    $('#recCancel').onclick = () => { recCancelled = true; rec?.stop(); };
    $('#watchForm').onsubmit = (e) => { e.preventDefault(); const v = $('#watchInput').value.trim(); if (v) socket.emit('watch:add', { text: v }); $('#watchInput').value = ''; };
    const sendNudge = (to, name) => { socket.emit('nudge', to ? { to } : {}); toast('💓 Sent' + (name ? ' to ' + name : '')); const b = $('#btnNudge'); b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 800); };
    $('#btnNudge').onclick = () => {
      const others = [...S.users.values()].filter((u) => u.id !== S.me);
      if (others.length <= 1) return sendNudge(others[0]?.id, others[0]?.name);
      // more than one person: choose who gets the buzz
      const wrap = h('div', { class: 'hmdlg' });
      const close = () => wrap.remove();
      wrap.onclick = (e) => { if (e.target === wrap) close(); };
      wrap.append(h('div', { class: 'hmdlg-card' }, h('b', {}, '💓 Who are you missing?'),
        h('div', { class: 'nudgepick' }, ...others.map((u) => h('button', { type: 'button', onclick: () => { close(); sendNudge(u.id, u.name); } }, h('i', { style: `background:${avatarBg(u.name)}` }, (u.name[0] || '?').toUpperCase()), u.name))),
        h('div', { class: 'hmdlg-row' }, h('button', { type: 'button', class: 'hmdlg-btn ghost', onclick: close }, 'Cancel'))));
      document.body.append(wrap);
    };
    $('#btnDoodle').onclick = () => setDoodle(!doodleOn);
    $('#doodleDone').onclick = () => setDoodle(false);
    $$('#doodleBar .swatch').forEach((b) => (b.onclick = () => { dColor = b.dataset.c; $$('#doodleBar .swatch').forEach((x) => x.classList.toggle('on', x === b)); }));
    $('#btnSleep').onclick = () => setSleep(true);
    $('#sleepExit').onclick = () => setSleep(false);
    $$('#sounds .chip').forEach((b) => (b.onclick = () => { $$('#sounds .chip').forEach((x) => x.classList.toggle('on', x === b)); makeNoise(b.dataset.s); }));
    $('#btnMemory').onclick = makeMemory;
    $('#memorySheet').addEventListener('click', (e) => { if (e.target.id === 'memorySheet') e.currentTarget.classList.add('hidden'); });
    $('#setWait').onchange = (e) => socket.emit('room:settings', { waitAll: e.target.checked });
    $('#setSchedBtn').onclick = () => { const v = $('#setSched').value; socket.emit('room:settings', { scheduledAt: v ? new Date(v).getTime() : null }); toast(v ? 'Schedule set ✓' : 'Schedule removed'); };
    window.addEventListener('resize', () => { if (doodleOn) sizeDoodle(); });
    $('#inviteBtn2').onclick = openInvite;
    $('#inviteSheet').addEventListener('click', (e) => { if (e.target.id === 'inviteSheet') e.currentTarget.classList.add('hidden'); });
    $('#iCopy').onclick = copyInvite; $('#iCopy2').onclick = copyInvite;
    $('#iShare').onclick = shareInvite; $('#iMore').onclick = shareInvite;
    $('#btnMore').onclick = () => { if (document.body.classList.contains('split')) document.body.classList.add('chatopen'); jumpTab('settings'); };
    // 75 / 25 split layout on phones (on by default; header button switches it)
    const setHdr = () => document.documentElement.style.setProperty('--hdr', ($('.rhead')?.offsetHeight || 56) + 'px');
    setHdr(); window.addEventListener('resize', setHdr);
    document.body.classList.toggle('split', true);
    // the 75/25 layout is now always on (its toggle button was removed)
    $('#chatFab').onclick = () => {
      const open = !document.body.classList.contains('chatopen');
      document.body.classList.toggle('chatopen', open);
      if (open) { jumpTab('chat'); fabUnread(0); try { history.pushState({ hoomieOv: 1, chat: 1 }, ''); } catch {} }
      else if (history.state?.chat) try { history.back(); } catch {}
    };
    window.addEventListener('popstate', () => document.body.classList.remove('chatopen'));
    $$('[data-jump]').forEach((b) => (b.onclick = () => jumpTab(b.dataset.jump)));
    $('#pasteUrl').onclick = async () => { try { $('#urlInput').value = await navigator.clipboard.readText(); } catch { toast('Long-press the box to paste'); } };
    $('#typeYt').onclick = () => $('#urlInput').focus();
    $('#setChat').onchange = (e) => socket.emit('room:settings', { chat: e.target.checked });
    $('#setLive').onchange = (e) => socket.emit('host:live', { on: e.target.checked });
    $('#setTheme')?.addEventListener('change', (e) => socket.emit('room:theme', { theme: e.target.value }));
    $('#btnReport').onclick = reportRoom;
    const tb = $('#btnTouch');
    if (tb) {
      const down = (e) => { e.preventDefault(); tb.classList.add('holding'); socket.emit('touch', { down: true }); };
      const up = () => { if (!tb.classList.contains('holding')) return; tb.classList.remove('holding'); socket.emit('touch', { down: false }); };
      tb.addEventListener('pointerdown', down); tb.addEventListener('pointerup', up); tb.addEventListener('pointerleave', up); tb.addEventListener('pointercancel', up);
      tb.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    $('#btnNight')?.addEventListener('click', () => socket.emit('goodnight'));
    $('#setReact').onchange = (e) => socket.emit('room:settings', { reactions: e.target.checked });
    $('#btnBack10').onclick = () => skip(-10);
    $('#btnFwd10').onclick = () => skip(10);
    // overlay controls: show on tap, hide after a while when playing
    const stage = $('#stage');
    let hideT = null;
    const showCtl = () => {
      if (stage.classList.contains('fs-locked')) return;
      stage.classList.add('ctl-on');
      clearTimeout(hideT);
      hideT = setTimeout(() => { if (S.media?.playing && !seekingNow()) stage.classList.remove('ctl-on'); }, 3500);
    };
    stage.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showCtl(); });
    stage.addEventListener('click', (e) => {
      if (e.target.closest('.ovl button, .ovl input, .ovl select, .tiles, .overlay, .livebanner, #exitFs')) { showCtl(); return; }
      if (stage.classList.contains('ctl-on') && e.target.closest('#ytShield, #fileVideo, .ovl')) { stage.classList.remove('ctl-on'); return; }
      showCtl();
    });
    showCtl();

    $('#playNow').onclick = () => submitInput(false);
    $('#addQueue').onclick = () => submitInput(true);
    $('#urlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitInput(false); });

    $('#btnPlay').onclick = () => {
      const m = S.media;
      if (!m || m.kind === 'none') return;
      if (!canControl()) return lockedToast();
      socket.emit('media:ctl', { action: m.playing ? 'pause' : 'play', position: P.ready() ? P.cur() : expected() });
    };
    $('#btnNext').onclick = () => (canControl() ? socket.emit('media:next') : lockedToast());
    const seek = $('#seek');
    let seeking = false;
    seekingNow = () => seeking;
    seek.addEventListener('input', () => { seeking = true; const d = P.ready() ? P.dur() : 0; $('#tCur').textContent = fmt((seek.value / 1000) * d); });
    seek.addEventListener('change', () => {
      seeking = false;
      const d = P.ready() ? P.dur() : 0;
      if (!d) return;
      if (!canControl()) return lockedToast();
      socket.emit('media:ctl', { action: 'seek', position: (seek.value / 1000) * d });
    });
    $('#rate').onchange = (e) => (canControl() ? socket.emit('media:ctl', { action: 'rate', rate: Number(e.target.value) }) : lockedToast());
    $('#vol').value = Math.round(volume * 100);
    $('#vol').oninput = (e) => setVolume(e.target.value / 100);
    $('#btnFs').onclick = toggleFullscreen;
    $('#exitFs').onclick = toggleFullscreen;
    $('#fsBtn').onclick = (e) => { e.stopPropagation(); toggleFullscreen(); };
    $('#ytShield').addEventListener('dblclick', () => $('#btnFs').click());

    document.addEventListener('keydown', (e) => {
      if (e.target.matches('input, select, textarea')) return;
      if (e.code === 'Space') { e.preventDefault(); $('#btnPlay').click(); }
      if (e.key === 'f') $('#btnFs').click();
    });

    setInterval(() => {
      const m = S.media;
      const ready = P.ready();
      const d = ready ? P.dur() : 0;
      const c = ready ? P.cur() : expected();
      if (!seeking) { $('#tCur').textContent = fmt(c); seek.value = d ? Math.round((c / d) * 1000) : 0; }
      $('#tDur').textContent = fmt(Math.round(d));
      const want = m?.playing ? 'pause' : 'play';
      if ($('#btnPlay').dataset.i !== want) { $('#btnPlay').dataset.i = want; $('#btnPlay').innerHTML = ic(want); }
      checkBuffering();
      if (!m?.playing) $('#stage').classList.add('ctl-on');
    }, 250);

    $('#btnMic').onclick = toggleMic;
    $('#btnCam').onclick = toggleCam;
    $('#btnScreen').onclick = () => startScreen();
    $('#optScreen').onclick = () => { closeSheet(); startScreen(); };
    /* ---- Browse together: open a site in Chrome and share it live ---- */
    const brToUrl = (q) => {
      q = String(q || '').trim();
      if (!q) return 'https://www.google.com';
      if (/^https?:\/\//i.test(q)) return q;
      if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(q) && !/\s/.test(q)) return 'https://' + q;
      return 'https://www.google.com/search?q=' + encodeURIComponent(q);
    };
    brFallback = (u) => brOpen(brToUrl(u));
    const brOpen = async (url) => {
      if (S.live && S.live.from !== S.me && !canControl()) return toast('Someone else is sharing right now.');
      if (isNativeApp() && nativePlugin('ScreenShare')) {
        $('#browserSheet').classList.add('hidden');
        await startScreen({ browser: true });
        if (!local.screen) return;
        try { await nativePlugin('ScreenShare').openBrowser({ url }); } catch { toast('Could not open the browser', 'err'); }
        socket.emit('chat', '🌐 Browsing together: ' + url.replace(/^https?:\/\//, '').slice(0, 60));
        return;
      }
      if (isMobileWeb() || !navigator.mediaDevices?.getDisplayMedia) {
        return toast(h('span', {}, 'Browse together needs Chrome on a computer or the ', h('a', { href: '/app' }, 'Hoomie Android app'), '.'), 'err');
      }
      window.open(url, '_blank', 'noopener');
      $('#brStep2').classList.remove('hidden');
      $('#brHint').classList.add('hidden');
      brLast = url;
    };
    let brLast = '';
    $('#optBrowser').onclick = () => { closeSheet(); brOwnMode = false; const v = vbOn(); $('#brStep2').classList.add('hidden'); $('#brHint').classList.toggle('hidden', v); $('#brHintVb').classList.toggle('hidden', !v); $('#brOwn').classList.toggle('hidden', !v || isMobileWeb()); $('#browserSheet').classList.remove('hidden'); setTimeout(() => !isMobileWeb() && !isNativeApp() && $('#brUrl').focus(), 50); };
    $('#browserSheet').addEventListener('click', (e) => { if (e.target.id === 'browserSheet') $('#browserSheet').classList.add('hidden'); });
    const vbOn = () => !!S.config?.vbrowser;
    let brOwnMode = false;
    $('#brForm').onsubmit = (e) => { e.preventDefault(); const v = $('#brUrl').value; if (vbOn() && !brOwnMode) vbStart(v.trim()); else brOpen(brToUrl(v)); };
    // "My web apps" saved on the home screen show up here too
    try {
      const mine = JSON.parse(localStorage.getItem('hoomie.webapps') || '[]').filter((w) => w && /^https?:\/\//.test(w.u)).slice(0, 24);
      const box = $('#myWebApps');
      if (box && mine.length) { box.replaceChildren(...mine.map((w) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.u = w.u; b.textContent = '★ ' + w.n; return b; })); box.classList.remove('hidden'); }
    } catch {}
    // featured apps from the Hoomie team
    fetch('/api/webapps').then((r) => r.json()).then((j) => {
      const box = $('#myWebApps'); if (!box) return;
      const go = (u) => (vbOn() && !brOwnMode ? vbStart(u) : brOpen(u));
      for (const w of (j.apps || []).filter((x) => /^https?:\/\//.test(x.u)).slice(0, 24)) { const b = document.createElement('button'); b.type = 'button'; b.dataset.u = w.u; b.textContent = w.n; b.onclick = () => go(w.u); box.prepend(b); }
      if (box.children.length) box.classList.remove('hidden');
    }).catch(() => {});
    $$('#browserSheet .brchips button').forEach((b) => (b.onclick = () => (vbOn() && !brOwnMode ? vbStart(b.dataset.u) : brOpen(b.dataset.u))));
    $('#brOwn').onclick = () => { brOwnMode = true; $('#brOwn').classList.add('hidden'); $('#brHintVb').classList.add('hidden'); $('#brHint').classList.remove('hidden'); };
    $('#vbClose').onclick = async () => { if (await window.HMConfirm('Close the shared browser for everyone?', 'Close', { danger: true })) socket.emit('vb:stop'); };
    $('#vbFull').onclick = () => { const w = $('#vbWrap'); if (document.fullscreenElement) document.exitFullscreen(); else (w.requestFullscreen || w.webkitRequestFullscreen)?.call(w); };
    $('#brShare').onclick = async () => {
      $('#browserSheet').classList.add('hidden');
      await startScreen({ browser: true });
      if (local.screen && brLast) socket.emit('chat', '🌐 Browsing together: ' + brLast.replace(/^https?:\/\//, '').slice(0, 60));
    };
    $('#stopLive').onclick = () => { if (local.screen) stopScreen(); else if (local.file) stopFileStream(); };
    $('#btnAdd').onclick = () => { $('#addSheet').classList.remove('hidden'); setTimeout(() => !isMobileWeb() && !isNativeApp() && $('#urlInput').focus(), 50); };
    $('#addSheet').addEventListener('click', (e) => { if (e.target.id === 'addSheet') closeSheet(); });
    // Overlays (sheets, sleep screen): Escape and the phone's Back button close them instead of leaving the room
    const OVS = ['#addSheet', '#inviteSheet', '#memorySheet', '#browserSheet', '#gamePanel', '#sleepScreen'];
    const openOv = () => OVS.find((s) => !$(s).classList.contains('hidden'));
    const closeOv = (s) => (s === '#sleepScreen' ? setSleep(false) : s === '#gamePanel' ? $('#gameClose').click() : $(s).classList.add('hidden'));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const s = openOv(); if (s) closeOv(s); else document.body.classList.remove('chatopen'); } });
    let ovPushed = false;
    const ovObs = new MutationObserver(() => {
      const s = openOv();
      if (s && !ovPushed) { ovPushed = true; try { history.pushState({ hoomieOv: 1 }, ''); } catch {} }
      else if (!s && ovPushed) { ovPushed = false; if (history.state && history.state.hoomieOv) try { history.back(); } catch {} }
    });
    OVS.forEach((s) => ovObs.observe($(s), { attributes: true, attributeFilter: ['class'] }));
    window.addEventListener('popstate', () => { const s = openOv(); if (s) { ovPushed = false; closeOv(s); } });
    if (isNativeApp()) { $('#optScreenTitle').textContent = 'Phone Screen'; $('#optScreenSub').textContent = 'Any app + sound'; }
    else if (isMobileWeb()) { $('#optScreenTitle').textContent = 'Phone Screen'; $('#optScreenSub').textContent = 'Needs Android app'; }
    if (isMobileWeb() && /Android/i.test(navigator.userAgent) && !load('bannerClosed', false)) $('#appBanner').classList.remove('hidden');
    $('#closeBanner').onclick = () => { $('#appBanner').classList.add('hidden'); save('bannerClosed', true); };

    let pickingForNeed = false;
    $('#pickNeedFile').onclick = () => { pickingForNeed = true; $('#pickSyncFile').click(); };
    $('#pickSyncFile').onchange = (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      closeSheet();
      if (!f) { pickingForNeed = false; return; }
      localFiles.set(fileKey(f.name, f.size), f);
      localFiles.set('name:' + f.name, f);
      const m = S.media;
      if (m?.kind === 'file' && (pickingForNeed || (!vid.getAttribute('src') && (f.name === m.fileName || f.size === m.fileSize)))) {
        pickingForNeed = false;
        localFiles.set(fileKey(m.fileName, m.fileSize), f);
        if (m.fileSize && f.size !== m.fileSize) toast('Note: this file has a different size – it may be another version, so sync could be slightly off.');
        loadedSeq = -1;
        applyMedia(m);
        return;
      }
      pickingForNeed = false;
      if (!canControl()) return lockedToast();
      socket.emit('media:load', { kind: 'file', fileName: f.name, fileSize: f.size });
      toast('Others need to pick the same file. If they don’t have it, use "File stream".');
    };
    $('#pickStreamFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; closeSheet(); if (f) startFileStream(f); };

    $('#reactPicker').replaceChildren(...REACTS.map((em) => h('button', { title: 'React ' + em, 'aria-label': 'React ' + em, onclick: () => { if (S.meta && !S.meta.reactions) return toast('The host turned reactions off'); socket.emit('react', em); } }, em)));
    $('#reactList').replaceChildren(h('div', { class: 'empty' }, 'No reactions yet – tap an emoji above ❤️'));

    $$('.tabs button').forEach((b) => (b.onclick = () => {
      $$('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
      $$('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== 'tab-' + b.dataset.tab));
      if (b.dataset.tab === 'chat') { clearUnread(); const l = $('#chatList'); l.scrollTop = l.scrollHeight; }
    }));
    $('#chatForm').onsubmit = (e) => {
      e.preventDefault();
      const i = $('#chatInput');
      if (i.value.trim()) socket.emit('chat', i.value);
      i.value = '';
    };
    $('#hostOnly').onchange = (e) => socket.emit('host:set', { hostOnly: e.target.checked });

    $('#quality').value = S.quality;
    $('#contentMode').value = S.contentMode;
    // Slow internet and no choice made yet: switch on Low data automatically (smaller videos sent to you, smoother calls)
    try {
      const c = navigator.connection;
      if (localStorage.getItem('hoomie.lowData') == null && c && (c.saveData || /(^|-)2g|^3g/.test(c.effectiveType || ''))) {
        S.lowData = true; setTimeout(() => toast('Slow internet – Low data mode is on for smoother calls (Settings to change)'), 2500);
      }
    } catch {}
    $('#lowData').checked = S.lowData;
    $('#quality').onchange = (e) => {
      S.quality = e.target.value; save('quality', S.quality);
      const q = QUALITY[S.quality];
      local.screen?.getVideoTracks()[0]?.applyConstraints({ width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } }).catch(() => {});
      reapplyAll();
      toast('Quality updated');
    };
    $('#contentMode').onchange = (e) => {
      S.contentMode = e.target.value; save('contentMode', S.contentMode);
      local.screen?.getVideoTracks().forEach((t) => (t.contentHint = S.contentMode));
      reapplyAll();
    };
    $('#lowData').onchange = (e) => { S.lowData = e.target.checked; save('lowData', S.lowData); updateMe(); };
  }

  /* ---------------- start ---------------- */
  async function start(e) {
    e.preventDefault();
    S.name = $('#nameInput').value.trim() || 'Guest ' + Math.floor(100 + Math.random() * 900);
    save('name', S.name);
    $('#joinModal').classList.add('hidden');
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
    try { const r = await fetch('/api/config'); S.config = await r.json(); } catch {}
    if (!S.config.search && $('#urlInput')) $('#urlInput').placeholder = 'Paste a YouTube link';
    connect();
  }

  if (!/^[a-z0-9-]{3,32}$/.test(roomId)) { location.href = '/'; return; }
  window.HM = {
    h, ic, toast, avatarBg,
    socket: () => socket,
    users: () => S.users,
    local, peers, S,
    cinemaOn: () => cinemaOn,
    renderHall: () => { try { renderHall(); renderFsHall(); } catch {} },
    swapTrack(oldT, newT) { // send a different mic/camera track to everyone without hanging up
      if (!oldT || !newT || oldT === newT) return;
      for (const p of peers.values()) {
        const e = p.senders.get(oldT.id);
        if (e) { e.sender.replaceTrack(newT).catch(() => {}); p.senders.delete(oldT.id); p.senders.set(newT.id, e); }
      }
      try { local.cam.removeTrack(oldT); local.cam.addTrack(newT); } catch {}
      if (local.mic === oldT) local.mic = newT;
      if (local.camTrack === oldT) local.camTrack = newT;
      renderTiles();
    },
    me: () => S.me,
    isHost: () => S.me === S.hostId,
    nameOf: (id) => S.users.get(id)?.name || 'Someone',
  };
  wire();
  renderActions();
  $('#joinRoomName').textContent = 'Room: ' + roomId;
  fetch('/api/rooms/' + roomId + (roomKey ? '?k=' + encodeURIComponent(roomKey) : '')).then((r) => r.json()).then((j) => {
    if (j.exists) { $('#joinTitle').textContent = j.name; $('#joinRoomName').textContent = `👤 ${j.users} joined` + (j.private ? ' · 🔒 Private' : ''); $('#roomName').textContent = j.name; }
  }).catch(() => {});
  if ('serviceWorker' in navigator && !isNativeApp()) navigator.serviceWorker.register('/sw.js').catch(() => {});
  $('#nameInput').value = load('name', '');
  $('#nameInput').focus();
  $('#joinForm').onsubmit = start;
  // Returning to a room you were already in (page reload, or the host after "Enter room"): join straight away
  try {
    const known = load('name', '') && (load('recent', []) || []).some((r) => r && r.id === roomId);
    if (known) start({ preventDefault() {} });
  } catch {}
})();
