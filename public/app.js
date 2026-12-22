/* Hoomie room client */
(() => {
  'use strict';

  /* ---------------- helpers ---------------- */
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const roomId = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '').toLowerCase();
  let roomKey = new URLSearchParams(location.search).get('k') || '';
  const fmtCode = (id) => (/^\d{6}$/.test(id) ? id.slice(0, 3) + ' ' + id.slice(3) : id);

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
    if (document.body.classList.contains('sleephide') && type !== 'force') return;
    const el = h('div', { class: 'toast ' + (type || '') }, msg);
    $('#toasts').append(el);
    setTimeout(() => el.remove(), type === 'err' ? 7000 : 5000);
  }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = h('script', { src }); s.onload = res; s.onerror = rej; document.head.append(s); });
  }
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
  const lockedToast = () => toast('The host has locked the controls.');

  /* ---------------- socket ---------------- */
  let socket;
  function connect() {
    socket = io({ transports: ['websocket', 'polling'] });
    socket.on('connect', () => { setNet(true); doJoin(); });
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
    socket.on('meta', applyMeta);
    socket.on('room:ended', () => roomEnded());
    socket.on('room:warn', () => {});
    socket.on('signal', onSignal);
    socket.on('game', (g) => window.HM.onGame?.(g));
    socket.on('game:stroke', (st) => window.HM.onStroke?.(st));
    socket.on('toast', (t) => toast(String(t)));
    socket.on('watchlist', renderWatchlist);
    socket.on('nudge', onNudge);
    socket.on('memory:start', onBooth);
    socket.on('ott:countdown', ottCountdown);
    socket.on('doodle', (st) => doodleDraw(st, true));
  }

  function doJoin() {
    let myPic = null; try { myPic = JSON.parse(localStorage.getItem('hoomie.pic') || 'null'); } catch {}
    socket.emit('join', { roomId, name: S.name, key: roomKey, pic: myPic }, async (res) => {
      if (res?.error) {
        toast(res.error, 'err');
        $('#joinModal').classList.remove('hidden');
        $('#joinTitle').textContent = 'Could not join';
        $('#joinRoomName').textContent = res.error;
        if (res.needPin) { $('#joinTitle').textContent = '🔒 Enter room PIN'; $('#pinInput').classList.remove('hidden'); $('#pinInput').value = ''; setTimeout(() => $('#pinInput').focus(), 50); }
        socket.disconnect();
        if (res.ended) roomEnded(true);
        return;
      }
      S.me = res.you;
      S.users = new Map(res.users.map((u) => [u.id, u]));
      S.hostId = res.hostId; S.hostOnly = res.hostOnly; S.queue = res.queue;
      S.offset = res.serverNow - Date.now();
      S.joined = true;
      $('#chatList').replaceChildren();
      res.chat.forEach((m) => addChat(m, true));
      renderWatchlist(res.watchlist || []);
      bumpStreak();
      if (new URLSearchParams(location.search).get('games') && !doJoin.opened) { doJoin.opened = true; setTimeout(() => window.HM.openGames?.(), 400); }
      const tool = new URLSearchParams(location.search).get('tool');
      if (tool && !doJoin.toolDone) { doJoin.toolDone = true; setTimeout(() => openTool(tool), 600); }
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

  // keep the home screen's "Continue Watching" card up to date (thumbnail, what's playing)
  function rememberRoom(m) {
    try {
      const list = load('recent', []);
      let r = list.find((x) => x.id === roomId);
      if (!r) { r = { id: roomId, key: roomKey || null, name: S.meta?.name || 'Hoomie', ts: Date.now() }; list.unshift(r); }
      if (S.meta?.name) r.name = S.meta.name;
      if (m && m.kind !== 'none') { r.kind = m.kind === 'url' ? 'link' : m.kind; r.title = m.title || ''; r.thumb = m.thumb || (m.kind === 'youtube' ? null : r.thumb) || null; }
      r.ts = Date.now();
      save('recent', [r, ...list.filter((x) => x !== r)].slice(0, 12));
    } catch {}
  }
  async function applyMedia(m, by, action) {
    if (!m) return;
    if (action === 'wait') toast(`${by || 'Someone'} has slow internet – paused for everyone ⏳`);
    if (action === 'resume') toast('Everyone is ready – playing ▶');
    if (m.seq !== S.media?.seq) bufReported = false;
    S.media = m;
    rememberRoom(m);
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
    const show = (id) => {
      ids.forEach((x) => $('#' + x).classList.toggle('hidden', x !== id));
      // something to watch (not your own share): phones get the wide button and turn wide when rotated
      document.body.classList.toggle('stagebusy', id !== 'stageEmpty' && !(S.live && S.live.from === S.me));
      try { autoWide(); } catch {}
    };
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
      const url = m.url || HOME[m.service];
      $('#ottOpen').classList.toggle('hidden', !url);
      if (url) { $('#ottOpen').href = url; $('#ottOpen').textContent = 'Open ' + m.service; }
      return;
    }
    show('fileVideo');
    if (m.kind === 'file' && !vid.getAttribute('src')) {
      $('#needFileText').textContent = `"${m.fileName}" ${m.fileSize ? '(' + fmtSize(m.fileSize) + ') ' : ''}is playing. If you have the same file, choose it – otherwise ask them to share it again from Movie file.`;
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
  async function toggleMic() {
    if (local.mic) {
      const t = local.mic; local.mic = null;
      for (const p of peers.values()) removeTrackFrom(p, t);
      local.cam.removeTrack(t); t.stop();
    } else {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        local.mic = s.getAudioTracks()[0];
        local.cam.addTrack(local.mic);
        publishCamTrack(local.mic);
      } catch (e) { return toast('Microphone permission was denied. Click the 🔒 in the address bar to allow it.', 'err'); }
    }
    updateMe(); renderTiles(); renderActions();
  }
  // front / back camera. Phones start on the front ("user") camera; the choice is remembered.
  let camFacing = load('camFacing', 'user') === 'environment' ? 'environment' : 'user';
  const camSize = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } };
  async function getCam(facing) {
    try { return await navigator.mediaDevices.getUserMedia({ video: { ...camSize, facingMode: { exact: facing } } }); }
    catch (e) {
      if (e?.name === 'NotAllowedError') throw e;
      return navigator.mediaDevices.getUserMedia({ video: { ...camSize, facingMode: facing } }); // laptops: only one camera, take it
    }
  }
  let switching = false;
  async function switchCam() {
    if (switching) return;
    const next = camFacing === 'user' ? 'environment' : 'user';
    if (!local.camTrack) { camFacing = next; save('camFacing', next); return toggleCam(); }
    switching = true;
    const old = local.camTrack;
    try {
      // many phones can't open both cameras at once, so let go of the current one first
      old.stop();
      let s;
      try { s = await navigator.mediaDevices.getUserMedia({ video: { ...camSize, facingMode: { exact: next } } }); }
      catch { s = null; }
      if (!s) { // this device has no other camera: go back to the one we had
        s = await getCam(camFacing);
        toast('This device has only one camera');
      } else { camFacing = next; save('camFacing', next); }
      const t = s.getVideoTracks()[0];
      // swap the track in every call without renegotiating
      for (const p of peers.values()) {
        const e = p.senders.get(old.id);
        if (!e) continue;
        try { await e.sender.replaceTrack(t); } catch {}
        p.senders.delete(old.id); p.senders.set(t.id, e);
      }
      local.cam.removeTrack(old); local.cam.addTrack(t);
      local.camTrack = t;
    } catch (e) {
      local.cam.removeTrack(old); local.camTrack = null;
      for (const p of peers.values()) removeTrackFrom(p, old);
      toast('Could not switch the camera', 'err');
    } finally { switching = false; updateMe(); renderTiles(); renderActions(); }
  }
  async function toggleCam() {
    if (local.camTrack) {
      const t = local.camTrack; local.camTrack = null;
      for (const p of peers.values()) removeTrackFrom(p, t);
      local.cam.removeTrack(t); t.stop();
    } else {
      try {
        const s = await getCam(camFacing);
        local.camTrack = s.getVideoTracks()[0];
        local.cam.addTrack(local.camTrack);
        publishCamTrack(local.camTrack);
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
    renderActions(); renderStage();
  }

  function stopScreen(silent) {
    if (!local.screen) return;
    const s = local.screen; local.screen = null;
    if (local.native) { const n = local.native; local.native = null; n.cleanup(); }
    unpublishStream(s);
    updateMe();
    if (!silent) socket.emit('live:stop');
    renderActions(); renderStage();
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

  // Ask once for "Do Not Disturb" access, so message pop-ups never appear on the shared screen.
  async function askNotifPrivacy(NS) {
    if (!NS?.privacyStatus || load('privacyAsked', false)) return false;
    let st; try { st = await NS.privacyStatus(); } catch { return false; }
    if (st?.dnd) return false;
    return await new Promise((done) => {
      document.querySelector('.privsheet')?.remove();
      const close = (abort) => { el.remove(); done(abort); };
      const el = h('div', { class: 'sheet-wrap privsheet' },
        h('div', { class: 'sheet' }, h('div', { class: 'grab' }),
          h('h3', {}, '🔒 Hide your notifications'),
          h('p', { class: 'muted small' }, 'While you share, Hoomie can switch on Do Not Disturb so WhatsApp or any other message never pops up for your friends. The top bar with notification icons is also cut out. Allow "Hoomie" on the next screen, then come back.'),
          h('button', { class: 'primary big block', onclick: async () => { save('privacyAsked', true); try { await NS.openPrivacySettings(); } catch {} toast('Turn on Hoomie, come back, then tap Share again'); close(true); } }, 'Allow'),
          h('button', { class: 'linkbtn', onclick: () => { save('privacyAsked', true); close(false); } }, 'Not now – share anyway')));
      document.body.append(el);
    });
  }
  async function startNativeScreen() {
    const NS = nativePlugin('ScreenShare');
    if (await askNotifPrivacy(NS)) return;
    const q = NATIVE_Q[S.quality] || NATIVE_Q.hd;
    const portP = new Promise((res, rej) => {
      const onMsg = (e) => { if (e.data === 'milan-screen' && e.ports?.[0]) { window.removeEventListener('message', onMsg); res(e.ports[0]); } };
      window.addEventListener('message', onMsg);
      setTimeout(() => { window.removeEventListener('message', onMsg); rej(new Error('port timeout')); }, 15000);
    });
    let info;
    try { info = await NS.start({ maxWidth: q.maxWidth, fps: q.fps, quality: q.jpeg, privacy: true }); }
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
  // The movie is never read into memory: the browser plays it straight from the file, and each
  // frame is drawn (scaled down) onto a canvas that is sent to everyone. Big 4K/MKV files used to
  // crash phones because the full-size picture was captured; now the picture is at most 1080p
  // (720p on phones on the free plan) and the sound goes through WebAudio.
  const paid = () => !!window.HW?.me?.pro;
  const markImg = new Image(); markImg.src = '/icons/mark.png';
  const FS = { subs: null, logo: true }; // subtitles cues + logo on/off (paid can turn the logo off)
  const fileCap = () => {
    const phone = isNativeApp() || isMobileWeb();
    if (S.quality === 'saver') return { w: 854, h: 480, fps: 24 };
    if (paid()) return phone ? { w: 1920, h: 1080, fps: 30 } : { w: 1920, h: 1080, fps: S.quality === 'ultra' ? 60 : 30 };
    return phone ? { w: 1280, h: 720, fps: 30 } : { w: 1920, h: 1080, fps: 30 };
  };
  function parseSubs(text) {
    const cues = [];
    const t2s = (t) => { const m = t.trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/); return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] : NaN; };
    for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
      const lines = block.split('\n').filter((l) => l.trim());
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, b] = lines[i].split('-->');
      const start = t2s(a), end = t2s(b.split(' ').filter(Boolean)[0] || '');
      const txt = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{[^}]+\}/g, '').trim();
      if (txt && start < end) cues.push({ start, end, txt });
    }
    return cues.sort((x, y) => x.start - y.start);
  }
  function drawSubs(ctx, W, H, t) {
    const cue = FS.subs?.find((c) => t >= c.start && t <= c.end);
    if (!cue) return;
    const fs = Math.round(H * 0.052);
    ctx.font = `600 ${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, fs * 0.16); ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.fillStyle = '#fff';
    const lines = cue.txt.split('\n').slice(-3);
    lines.forEach((l, i) => { const y = H - H * 0.06 - (lines.length - 1 - i) * fs * 1.2; ctx.strokeText(l, W / 2, y, W * 0.92); ctx.fillText(l, W / 2, y, W * 0.92); });
  }
  // a tiny worker keeps the frames coming while Hoomie is in the background / PiP (page timers get throttled there)
  let tickWorker = null;
  const tickSrc = 'let h;onmessage=(e)=>{clearInterval(h);if(e.data>0)h=setInterval(()=>postMessage(0),e.data)}';
  async function startFileStream(f) {
    if (S.live && S.live.from !== S.me && !canControl()) return toast('Someone else is sharing right now.');
    if (local.screen) stopScreen(true);
    if (local.file) stopFileStream(true);
    const el = $('#streamVideo');
    el.preload = 'auto';
    el.src = URL.createObjectURL(f);
    el.volume = volume;
    const ok = await new Promise((r) => {
      const done = (v) => { el.removeEventListener('loadedmetadata', y); el.removeEventListener('error', n); clearTimeout(tm); r(v); };
      const y = () => done(true), n = () => done(false);
      el.addEventListener('loadedmetadata', y); el.addEventListener('error', n);
      const tm = setTimeout(() => done(el.readyState > 0), 20000);
    });
    if (!ok) { stopFileEl(el); return toast('This file can’t play here. Try an MP4 (H.264) file – some MKV/HEVC files are not supported on this device.', 'err'); }
    try { await el.play(); } catch { stopFileEl(el); return toast('This file can’t play here. Try an MP4 (H.264) file.', 'err'); }

    // picture: scaled canvas
    const cap = fileCap();
    const vw = el.videoWidth || 1280, vh = el.videoHeight || 720, audioOnly = !el.videoWidth;
    const k = Math.min(1, cap.w / vw, cap.h / vh);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((vw * k) / 2) * 2; canvas.height = Math.round((vh * k) / 2) * 2;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    const stream = canvas.captureStream(0);
    const vt = stream.getVideoTracks()[0];
    vt.contentHint = 'motion';
    let lastT = -1;
    const draw = () => {
      if (!local.file || local.file !== out) return;
      const W = canvas.width, H = canvas.height;
      if (audioOnly) {
        ctx.fillStyle = '#0c0c0c'; ctx.fillRect(0, 0, W, H);
        if (markImg.complete) { const mw = W * 0.3, mh = mw * markImg.height / markImg.width; ctx.drawImage(markImg, (W - mw) / 2, H * 0.3, mw, mh); }
        ctx.fillStyle = '#fff'; ctx.font = `600 ${Math.round(H * 0.045)}px system-ui,sans-serif`; ctx.textAlign = 'center'; ctx.fillText(f.name, W / 2, H * 0.8, W * 0.9);
      } else {
        if (el.readyState < 2) return;
        if (el.paused && el.currentTime === lastT) { vt.requestFrame?.(); return; } // keep the stream alive without redrawing
        lastT = el.currentTime;
        ctx.drawImage(el, 0, 0, W, H);
      }
      if (FS.subs) {
        drawSubs(ctx, W, H, el.currentTime);
        const cue = FS.subs.find((c) => el.currentTime >= c.start && el.currentTime <= c.end)?.txt || '';
        const hs = $('#hostSub'); if (hs && hs.textContent !== cue) hs.textContent = cue;
      }
      if ((FS.logo || !paid()) && markImg.complete && markImg.naturalWidth) {
        const mw = Math.max(48, W * 0.085), mh = mw * markImg.height / markImg.width;
        ctx.globalAlpha = 0.55; ctx.drawImage(markImg, W - mw - W * 0.02, H * 0.03, mw, mh); ctx.globalAlpha = 1;
      }
      vt.requestFrame?.();
    };
    try { tickWorker ??= new Worker(URL.createObjectURL(new Blob([tickSrc], { type: 'text/javascript' }))); } catch { tickWorker = null; }
    let timer = null;
    if (tickWorker) { tickWorker.onmessage = draw; tickWorker.postMessage(Math.round(1000 / cap.fps)); }
    else timer = setInterval(draw, Math.round(1000 / cap.fps));

    // sound: WebAudio from the element (you still hear it), no full-size video capture
    let actxF = null, srcNode = null;
    const out = new MediaStream([vt]);
    try {
      actxF = new AudioContext();
      srcNode = actxF.createMediaElementSource(el);
      const dest = actxF.createMediaStreamDestination();
      srcNode.connect(dest); srcNode.connect(actxF.destination);
      if (actxF.state === 'suspended') actxF.resume().catch(() => {});
      for (const t of dest.stream.getAudioTracks()) out.addTrack(t);
    } catch {}
    out._fileStop = () => {
      tickWorker?.postMessage(0); clearInterval(timer);
      vt.stop(); out.getAudioTracks().forEach((t) => t.stop());
      try { srcNode?.disconnect(); actxF?.close(); } catch {}
    };
    el.onerror = () => { if (local.file === out) { toast('The movie stopped: this file could not be read any more.', 'err'); stopFileStream(); } };
    local.file = out;
    draw();
    publishTracks(out, 'file');
    updateMe();
    socket.emit('live:start', { kind: 'file', label: f.name });
    renderActions(); renderStage(); renderFileTools();
    if (canvas.height < vh && (isNativeApp() || isMobileWeb())) toast(`Streaming at ${canvas.height}p so your phone stays smooth.`);
  }
  function stopFileEl(el) {
    el.pause();
    const src = el.getAttribute('src');
    if (src) { URL.revokeObjectURL(src); el.removeAttribute('src'); el.load(); }
  }
  function stopFileStream(silent) {
    if (!local.file) return;
    const cap = local.file; local.file = null;
    unpublishStream(cap);
    cap._fileStop?.();
    // a media element can only be wired into WebAudio once, so use a fresh <video> next time
    const old = $('#streamVideo');
    stopFileEl(old);
    const fresh = old.cloneNode(false); fresh.removeAttribute('src'); old.replaceWith(fresh);
    FS.subs = null;
    updateMe();
    if (!silent) socket.emit('live:stop');
    renderActions(); renderStage(); renderFileTools();
  }
  function renderFileTools() {
    const on = !!local.file;
    $('#fileTools')?.classList.toggle('hidden', !on);
    $('#hostSub')?.classList.toggle('hidden', !on || !FS.subs);
    if ($('#subBtn')) $('#subBtn').textContent = FS.subs ? 'CC Subtitles ✓' : 'CC Subtitles';
    if ($('#logoBtn')) $('#logoBtn').textContent = FS.logo || !paid() ? 'Logo: on' : 'Logo: off';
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
      if (e.button > 0 || document.body.classList.contains('theater')) return;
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
    el.addEventListener('dblclick', () => setHalf(el.classList.contains('halfbig') ? null : el.dataset.id));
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
      el.classList.toggle('rearcam', me && camFacing === 'environment');
      if (me && hasVideo && !el.querySelector('.camflip')) {
        const fb = h('button', { class: 'camflip', title: 'Switch camera', 'aria-label': 'Switch between front and back camera' });
        fb.innerHTML = '<svg class="ic"><use href="/icons.svg#i-switch-camera"/></svg>';
        fb.addEventListener('pointerdown', (e) => e.stopPropagation());
        fb.addEventListener('dblclick', (e) => e.stopPropagation());
        fb.onclick = (e) => { e.stopPropagation(); switchCam(); };
        el.appendChild(fb);
      } else if (!(me && hasVideo)) el.querySelector('.camflip')?.remove();
      const av = el.querySelector('.avatar span');
      av.textContent = u.pic ? '' : ((u.name || '?').trim()[0] || '?').toUpperCase();
      av.style.background = u.pic ? `#222 url("${u.pic}") center/cover` : avatarBg(u.name || '?');
      el.querySelector('.tname').textContent = (id === S.hostId ? '👑 ' : '') + u.name + (me ? ' (You)' : '') + (u.mic ? ' 🎤' : ' 🔇');
      watchLevel(id, stream, el);
    }
    $('#userCount').textContent = S.users.size;
  }

  function applyMeta(meta) {
    if (!meta) return;
    S.meta = meta;
    S.expiresAt = meta.expiresAt || null;
    $('#timeLeft')?.classList.add('hidden'); // rooms are free and stay open while people are inside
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
    const list = $('#peopleList');
    const iAmHost = S.me === S.hostId;
    $('#hostSettings').classList.toggle('hidden', !iAmHost);
    $('#hostOnly').checked = S.hostOnly;
    $('#pCount').textContent = S.users.size;
    const users = [...S.users.values()].sort((a, b) => (a.id === S.hostId ? -1 : b.id === S.hostId ? 1 : 0));
    list.replaceChildren(...users.map((u) =>
      h('div', { class: 'row' },
        h('div', { class: 'av', style: `background:${avatarBg(u.name || '?')}` }, ((u.name || '?').trim()[0] || '?').toUpperCase()),
        h('div', { class: 'grow' },
          h('div', { class: 't' }, u.id === S.me ? 'You' : u.name),
          h('div', { class: 'c' }, [u.id === S.hostId ? 'Host' : 'Joined', u.mic ? '🎤' : null, u.cam ? '📷' : null, u.lowData ? '🐢' : null].filter(Boolean).join(' · '))),
        u.id === S.hostId ? h('span', { class: 'crown' }, '👑') : null,
        iAmHost && u.id !== S.me ? h('button', { class: 'small', onclick: () => socket.emit('host:transfer', u.id) }, 'Make host') : null)));
    $('#userCount').textContent = S.users.size;
    renderInvite();
  }

  /* ---------------- invite ---------------- */
  const inviteUrl = () => location.origin + '/r/' + roomId + (roomKey ? '?k=' + roomKey : '');
  function renderInvite() {
    const url = inviteUrl();
    const name = S.meta?.name || 'Hoomie Room';
    $('#iName').textContent = name;
    $('#iMeta').textContent = `👤 ${S.users.size}/${S.meta?.maxPeople || 12} joined` + (S.meta?.private ? ' · 🔒 Private' : '');
    $('#iLink').textContent = url.replace(/^https?:\/\//, '');
    $('#iCode').textContent = fmtCode(roomId);
    $('#iPin').textContent = roomKey; $('#iPinWrap').classList.toggle('hidden', !roomKey);
    $('#iCodeCopy').onclick = async () => { const t = roomId + (roomKey ? ' (PIN ' + roomKey + ')' : ''); try { await navigator.clipboard.writeText(t); toast('Code copied ✓'); } catch { prompt('Room code:', t); } };
    const msg = `Watch with me 🍿 "${name}" on Hoomie\nRoom code: ${fmtCode(roomId)}${roomKey ? '  PIN: ' + roomKey : ''}\n${url}`;
    $('#iWa').href = 'https://wa.me/?text=' + encodeURIComponent(msg);
    $('#iTg').href = 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(`Watch with me 🍿 "${name}" on Hoomie`);
  }
  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl()); toast('Link copied ✓'); } catch { prompt('Copy this link:', inviteUrl()); }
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
    for (const id of ['btnPlay', 'btnNext', 'btnBack10', 'btnFwd10', 'seek', 'rate', 'playNow', 'addQueue']) $('#' + id).disabled = !ok;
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
    b.classList.toggle('hidden', !sharing); // the Share option lives in "More"; while sharing, Stop sits in the dock
  }

  function stageChat(text) {
    return; // chat never covers the movie – the Chat button shows an unread count instead
    const box = $('#stageChat');
    const el = h('div', {}, text);
    box.append(el);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => el.remove(), 6000);
  }

  /* ---------------- chat & reactions ---------------- */
  let unread = 0;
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
            m.voice ? voiceBubble(m) : h('div', { class: 'bubble' }, m.text))));
    if (!initial && !m.system) stageChat(m.name + ': ' + (m.voice ? '🎤 voice note' : m.text));
    while (list.children.length > 200) list.firstChild.remove();
    if (near || m.from === S.me || initial) list.scrollTop = list.scrollHeight;
    const chatHidden = $('#tab-chat').classList.contains('hidden') || document.body.classList.contains('sidehide') || ((document.body.classList.contains('split') || document.body.classList.contains('theater')) && !document.body.classList.contains('chatopen'));
    if (!initial && !m.system && m.from !== S.me && (chatHidden || document.hidden)) {
      unread++;
      $('#unread').textContent = unread; $('#unread').classList.remove('hidden');
      if (!document.body.classList.contains('chatopen')) fabUnread(unread);
      else if (document.body.classList.contains('sidehide')) fabUnread(unread);
      document.title = `(${unread}) ${S.meta?.name || 'Hoomie'}`;
    }
  }
  function fabUnread(n) { for (const b of [$('#fabUnread'), $('#chatUnread')]) { if (!b) continue; b.textContent = n; b.classList.toggle('hidden', !n); } $('#btnChat')?.classList.toggle('on', document.body.classList.contains('chatopen') || (!document.body.classList.contains('split') && !document.body.classList.contains('sidehide'))); }
  function clearUnread() { fabUnread(0); unread = 0; $('#unread').classList.add('hidden'); document.title = (S.meta?.name || 'Hoomie') + ' · Hoomie'; }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#tab-chat').classList.contains('hidden')) clearUnread(); });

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

  // Full screen = theater: the movie on one side, people + buttons on the other, nothing on top of the movie.
  let halfStarted = false;
  function dockTiles() { const wrap = $('#tiles'); $$('#stage .tile.free').forEach((t) => { t.classList.remove('free', 'big'); t.style.left = t.style.top = ''; wrap.append(t); }); }
  async function setTheater(on) {
    if (on === document.body.classList.contains('theater')) return;
    const NS = isNativeApp() ? nativePlugin('ScreenShare') : null;
    document.body.classList.toggle('theater', on);
    document.body.classList.remove('chatopen');
    if (on) {
      dockTiles();
      if (NS) NS.immersive?.({ on: true, landscape: true }).catch(() => {});
      else { try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); } catch {} try { await screen.orientation?.lock?.('landscape'); } catch {} }
    } else {
      setHalf(null, true);
      if (NS) NS.immersive?.({ on: false }).catch(() => {});
      else { try { screen.orientation?.unlock?.(); } catch {} try { if (document.fullscreenElement) await document.exitFullscreen(); } catch {} }
    }
    setTimeout(() => window.dispatchEvent(new Event('resize')), 120);
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('theater') && !isNativeApp()) setTheater(false); });
  // double-tap someone's video: half the screen for the movie, half for them
  function setHalf(id, quiet) {
    $$('.tile.halfbig').forEach((t) => t.classList.remove('halfbig'));
    if (!id) {
      document.body.classList.remove('half');
      if (halfStarted && !quiet) { halfStarted = false; setTheater(false); }
      halfStarted = false;
      return;
    }
    const el = [...document.querySelectorAll('.tile[data-id]')].find((t) => t.dataset.id === id);
    if (!el) return;
    if (!document.body.classList.contains('theater')) { halfStarted = true; setTheater(true); }
    dockTiles();
    el.classList.add('halfbig'); $('#tiles').prepend(el);
    document.body.classList.add('half');
    setTimeout(() => window.dispatchEvent(new Event('resize')), 120);
  }
  function toggleFullscreen() { setTheater(!document.body.classList.contains('theater')); }
  // Phone turned sideways while something is playing → wide (theater) view; back upright → normal again
  const landPhone = matchMedia('(orientation: landscape) and (max-height: 500px)');
  let autoTheater = false;
  function autoWide() {
    const busy = document.body.classList.contains('stagebusy'), th = document.body.classList.contains('theater');
    if (landPhone.matches && busy && !th) { autoTheater = true; setTheater(true); }
    else if ((!landPhone.matches || !busy) && th && autoTheater) { autoTheater = false; setTheater(false); }
  }
  landPhone.addEventListener?.('change', () => setTimeout(autoWide, 150));
  $('#wideBtn')?.addEventListener('click', (e) => { e.stopPropagation(); autoTheater = false; setTheater(true); });
  let pseudoFs = false;
  function toggleFullscreenOld() {
    const st = $('#stage');
    const NS = isNativeApp() ? nativePlugin('ScreenShare') : null;
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (pseudoFs) {
      pseudoFs = false; st.classList.remove('pseudo-fs');
      NS?.immersive?.({ on: false }).catch(() => {});
      return;
    }
    if (NS || !(st.requestFullscreen || st.webkitRequestFullscreen)) {
      pseudoFs = true; st.classList.add('pseudo-fs');
      NS?.immersive?.({ on: true, landscape: true }).catch(() => {});
      return;
    }
    const p = (st.requestFullscreen || st.webkitRequestFullscreen).call(st);
    Promise.resolve(p).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => { pseudoFs = true; st.classList.add('pseudo-fs'); });
  }

  /* ---------------- toolkit shortcuts from the home screen ---------------- */
  function flash(el) { if (!el) return; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2400); }
  function openTool(tool) {
    const alone = S.users.size < 2;
    if (tool === 'sleep') return setSleep(true);
    if (tool === 'browser') {
      const q = new URLSearchParams(location.search), bu = (q.get('bu') || '').slice(0, 300);
      // web app from home: open the website straight away in the shared browser
      if (bu && q.get('go') && S.config?.vbrowser) { vbStart(bu); return; }
      $('#optBrowser').click(); if (bu) $('#brUrl').value = bu; return;
    }
    if (tool === 'memory') {
      if (!alone) return makeMemory();
      openInvite();
      return toast('📸 Photo booth: invite a friend, turn cameras on, then tap More → Photo booth');
    }
    if (tool === 'nudge') { flash($('#btnNudge')); return toast(alone ? 'Invite your person – then tap 💓 any time to buzz their phone' : 'Tap 💓 to buzz their phone'); }
    if (tool === 'voice') { document.querySelector('[data-tab="chat"]')?.click(); flash($('#btnVoice')); return toast('Tap 🎤 to record, tap again to send'); }
  }

  /* ---------------- room time (free rooms) ---------------- */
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
    const r = await window.HW.api(`/api/rooms/${roomId}/extend`);
    if (r.error) { toast(r.error, 'err'); return; }
    toast(`Room extended by ${hrs} hours ✓`);
  }
  function roomEnded(fromJoin) {
    if (document.querySelector('.endedscreen')) return;
    const el = document.createElement('div');
    el.className = 'endedscreen';
    el.innerHTML = `<div><b>${fromJoin ? 'This room has ended' : 'Room time is over'}</b><p>A room closes when everyone has left for a while. Start a new one from home – it’s free.</p><a class="btn primary big" href="/">Go to Home</a></div>`;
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
      el.innerHTML = `<small>${by ? by + ' started the countdown' : 'Get ready'}</small><b>${left}</b><small>Press play in your app at zero</small>`;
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
  // Hold the Mic button to record a voice note, let go to send, slide away to cancel.
  function wireMicHold() {
    const b = $('#btnMic');
    let t = null, holding = false, sx = 0, sy = 0;
    const pill = $('#voicePill');
    const end = (send) => {
      clearTimeout(t); t = null;
      if (!holding) return;
      holding = false; b.classList.remove('holding'); pill.classList.add('hidden');
      if (!send) recCancelled = true;
      rec?.stop();
    };
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      sx = e.clientX; sy = e.clientY;
      t = setTimeout(async () => {
        t = null; holding = true; b.classList.add('holding');
        b.dataset.swallow = '1';
        navigator.vibrate?.(30);
        pill.classList.remove('hidden'); $('#voiceTime').textContent = '0:00';
        await toggleVoice();
        if (!rec) end(false);
      }, 420);
    });
    window.addEventListener('pointermove', (e) => { if (holding && Math.hypot(e.clientX - sx, e.clientY - sy) > 90) { pill.classList.add('cancel'); } else pill.classList.remove('cancel'); });
    window.addEventListener('pointerup', (e) => { if (t) { clearTimeout(t); t = null; } if (holding) end(Math.hypot(e.clientX - sx, e.clientY - sy) <= 90); pill.classList.remove('cancel'); });
    window.addEventListener('pointercancel', () => end(false));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    // the tap that ends a hold must not also switch the mic
    b.addEventListener('click', (e) => { if (b.dataset.swallow) { delete b.dataset.swallow; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }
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
      $('#voicePill').classList.add('hidden');
      if (recCancelled || dur < 0.8) { if (!recCancelled) toast('Hold the mic a bit longer to record'); return; }
      const fr = new FileReader();
      fr.onload = () => { socket.emit('chat:voice', { data: fr.result, dur: Math.round(dur) }); toast('🎤 Voice note sent'); };
      fr.readAsDataURL(blob);
    };
    rec.start(250);
    $('#recBar').classList.remove('hidden'); $('#chatInput').classList.add('hidden');
    $('#btnVoice').classList.add('live'); $('#btnVoice').innerHTML = ic('send');
    recT = setInterval(() => {
      const t = (Date.now() - recStart) / 1000;
      $('#recTime').textContent = fmt(t);
      $('#voiceTime').textContent = fmt(t);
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
  function onNudge({ name }) {
    if (document.body.classList.contains('sleephide')) return;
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
    } else { stopNoise(); setSleepHide(false); }
  }
  // Hide mode: the phone just looks like a dim bedside clock – no names, faces, app name or pop-ups.
  // The call keeps running underneath. Double-tap the clock to bring the controls back.
  let wakeLk = null, realTitle = document.title;
  async function setSleepHide(on) {
    document.body.classList.toggle('sleephide', on);
    if (on) {
      realTitle = document.title; document.title = 'Clock';
      $('#sleepDate').textContent = new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
      try { wakeLk = await navigator.wakeLock?.request('screen'); } catch {}
      try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.(); } catch {}
    } else {
      document.title = realTitle;
      try { await wakeLk?.release(); } catch {} wakeLk = null;
      try { if (document.fullscreenElement) await document.exitFullscreen(); } catch {}
    }
  }

  /* ---------------- memories: a 4-shot photo booth for everyone in the room ---------------- */
  const BOOTH_THEMES = [
    { name: 'film', bg: '#111', frame: '#1c1c1f', ink: '#f5f5f7', accent: '#ff2d3d', holes: true },
    { name: 'blush', bg: '#ffe3ea', frame: '#fff', ink: '#4a1020', accent: '#ff4d6d', hearts: true },
    { name: 'midnight', bg: '#120b2b', frame: '#1e1446', ink: '#f2ecff', accent: '#9b7bff', stars: true },
  ];
  let boothBusy = false;
  const memKey = 'memories';
  function loadMems() { try { return JSON.parse(localStorage.getItem('hoomie.' + memKey) || '[]'); } catch { return []; } }
  function saveMem(m) {
    const list = loadMems().filter((x) => x.id !== m.id);
    list.unshift(m);
    for (let n = Math.min(list.length, 12); n > 0; n--) { try { localStorage.setItem('hoomie.' + memKey, JSON.stringify(list.slice(0, n))); break; } catch {} }
  }
  function camVideos() {
    return [...document.querySelectorAll('.tile:not(.novideo)')].map((t) => ({ v: t.querySelector('video'), name: S.users.get(t.dataset.id)?.name || '' })).filter((x) => x.v?.videoWidth);
  }
  function shutterSound() {
    try { const c = actx || new AudioContext(); const o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = 1400; g.gain.setValueAtTime(0.15, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.12); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.13); } catch {}
  }
  function boothOverlay(text, flash) {
    const ov = $('#boothOv');
    ov.classList.remove('hidden');
    $('#boothTxt').textContent = text;
    $('#boothTxt').classList.toggle('num', /^\d$/.test(text));
    if (flash) { ov.classList.add('flash'); setTimeout(() => ov.classList.remove('flash'), 220); }
  }
  // someone pressed 📷 – everyone sees the same countdown
  function onBooth({ by, seed }) { runBooth(by, seed, false); }
  async function makeMemory() {
    if (boothBusy) return;
    if (!camVideos().length) return toast('Turn your camera on first 📷 – then tap the camera button again');
    const seed = Math.floor(Math.random() * 1000);
    socket.emit('memory:start', { seed });
    runBooth(S.me, seed, true);
  }
  async function runBooth(by, seed, mine) {
    if (boothBusy) return; boothBusy = true;
    const theme = BOOTH_THEMES[seed % BOOTH_THEMES.length];
    const who = by === S.me ? 'You' : S.users.get(by)?.name || 'Someone';
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const shots = [];
    try {
      boothOverlay(`📸 ${who} started a photo booth – get close!`); await sleep(1200);
      for (let i = 0; i < 4; i++) {
        for (const n of ['3', '2', '1']) { boothOverlay(`${n}`); await sleep(600); }
        boothOverlay(i < 3 ? ['😄 Smile!', '😜 Silly face!', '🥰 Cute one!'][i] : '😎 Last one!', true); shutterSound();
        shots.push(grabShot());
        await sleep(500);
      }
      boothOverlay('✨ Making your strip…');
      const img = await composeStrip(shots, theme);
      $('#boothOv').classList.add('hidden');
      const m = { id: by + ':' + seed, img, ts: Date.now(), room: S.meta?.name || 'Hoomie' };
      saveMem(m); showMemory(m);
    } catch (e) { console.warn('booth', e); $('#boothOv').classList.add('hidden'); toast('Could not take the photo – try again'); }
    finally { boothBusy = false; }
  }
  // one frame: every camera side by side
  function grabShot() {
    const cams = camVideos().slice(0, 4);
    const W = 960, H = 540;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    if (!cams.length) { x.fillStyle = '#333'; x.font = '40px system-ui'; x.textAlign = 'center'; x.fillText('📷 camera off', W / 2, H / 2); return c; }
    const n = cams.length, cw = W / n;
    cams.forEach(({ v }, i) => {
      const r = Math.max(cw / v.videoWidth, H / v.videoHeight), dw = v.videoWidth * r, dh = v.videoHeight * r;
      x.save(); x.beginPath(); x.rect(i * cw, 0, cw, H); x.clip();
      try { x.drawImage(v, i * cw + (cw - dw) / 2, (H - dh) / 2, dw, dh); } catch {}
      x.restore();
      if (i) { x.fillStyle = '#0006'; x.fillRect(i * cw - 2, 0, 4, H); }
    });
    return c;
  }
  async function composeStrip(shots, th) {
    const W = 1080, H = 1920, pad = 70, gap = 26, top = 150, bottom = 300;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d');
    x.fillStyle = th.bg; x.fillRect(0, 0, W, H);
    if (th.holes) { x.fillStyle = '#000'; for (let y = 30; y < H; y += 70) { x.fillRect(18, y, 26, 36); x.fillRect(W - 44, y, 26, 36); } }
    const deco = (sym, n) => { x.font = '44px system-ui'; for (let i = 0; i < n; i++) { x.globalAlpha = 0.35; x.fillText(sym, Math.random() * W, Math.random() * H); } x.globalAlpha = 1; };
    if (th.hearts) deco('❤', 26);
    if (th.stars) deco('✦', 40);
    const sh = (H - top - bottom - gap * 3) / 4, sw = W - pad * 2;
    shots.forEach((s, i) => {
      const y = top + i * (sh + gap);
      x.fillStyle = th.frame; x.beginPath(); x.roundRect(pad - 10, y - 10, sw + 20, sh + 20, 26); x.fill();
      x.save(); x.beginPath(); x.roundRect(pad, y, sw, sh, 18); x.clip();
      const r = Math.max(sw / s.width, sh / s.height), dw = s.width * r, dh = s.height * r;
      x.drawImage(s, pad + (sw - dw) / 2, y + (sh - dh) / 2, dw, dh);
      x.restore();
    });
    x.fillStyle = th.ink; x.textAlign = 'center';
    x.font = 'bold 64px system-ui'; x.fillText(S.meta?.name || 'Movie Night', W / 2, 105);
    x.font = '40px system-ui'; x.fillText([...S.users.values()].map((u) => u.name).join(' · ').slice(0, 44), W / 2, H - 200);
    x.fillStyle = th.accent; x.font = 'bold 40px system-ui';
    x.fillText(new Date().toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) + '  ·  hoomie', W / 2, H - 120);
    return c.toDataURL('image/jpeg', 0.86);
  }
  function showMemory(m) {
    $('#memoryImg').src = m.img; $('#memoryDl').href = m.img;
    $('#memoryDl').download = 'hoomie-' + new Date(m.ts).toISOString().slice(0, 10) + '.jpg';
    $('#memoryShare').onclick = async () => {
      try { const blob = await (await fetch(m.img)).blob(); await navigator.share({ files: [new File([blob], 'hoomie-memory.jpg', { type: 'image/jpeg' })], title: 'Our Hoomie memory' }); }
      catch { toast('Could not share – tap Save instead'); }
    };
    const list = loadMems();
    $('#memGallery').replaceChildren(...list.map((it) => h('button', { type: 'button', class: 'memthumb' + (it.id === m.id ? ' on' : ''), onclick: () => showMemory(it) }, h('img', { src: it.img, alt: '' }))));
    $('#memGalleryWrap').classList.toggle('hidden', list.length < 2);
    $('#memorySheet').classList.remove('hidden');
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    $('#btnInvite').onclick = openInvite;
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
    $('#btnNudge').onclick = () => { socket.emit('nudge'); toast('💓 Sent'); const b = $('#btnNudge'); b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 800); };
    $('#btnDoodle').onclick = () => setDoodle(!doodleOn);
    $('#doodleDone').onclick = () => setDoodle(false);
    $$('#doodleBar .swatch').forEach((b) => (b.onclick = () => { dColor = b.dataset.c; $$('#doodleBar .swatch').forEach((x) => x.classList.toggle('on', x === b)); }));
    $('#btnSleep').onclick = () => setSleep(true);
    $('#sleepExit').onclick = () => setSleep(false);
    $('#sleepHide').onclick = () => setSleepHide(true);
    $('#xMemory').onclick = () => { closeSheet(); setTimeout(makeMemory, 200); };
    $('#xSleep').onclick = () => { closeSheet(); setSleep(true); };
    $('#xDraw').onclick = () => { closeSheet(); setDoodle(true); };
    let lastTap = 0;
    $('#sleepScreen').addEventListener('click', (e) => {
      if (!document.body.classList.contains('sleephide')) return;
      const now = Date.now();
      if (now - lastTap < 400) setSleepHide(false);
      lastTap = now;
    });
    wireMicHold();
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
    document.body.classList.add('split');
    $('#btnLayout').onclick = () => { const on = !document.body.classList.contains('split'); document.body.classList.toggle('split', on); document.body.classList.remove('chatopen'); save('split', on); toast(on ? 'Big screen layout: 75% screen, 25% faces' : 'Classic layout'); setTimeout(setHdr, 50); };
    $('#btnChat').onclick = () => {
      const sheetMode = document.body.classList.contains('theater') || matchMedia('(max-width: 899px), (max-height: 500px)').matches;
      if (!sheetMode) {
        const hide = !document.body.classList.contains('sidehide') || $('#tab-chat').classList.contains('hidden');
        if ($('#tab-chat').classList.contains('hidden')) { document.body.classList.remove('sidehide'); jumpTab('chat'); fabUnread(0); return; }
        document.body.classList.toggle('sidehide', !document.body.classList.contains('sidehide'));
        if (!document.body.classList.contains('sidehide')) { fabUnread(0); setTimeout(() => $('#chatInput').focus(), 50); }
        return;
      }
      $('#chatFab').click();
    };
    $('#btnTheaterExit').onclick = () => setTheater(false);
    // minimise chat in every layout
    $('#sideClose').onclick = () => {
      if (document.body.classList.contains('chatopen')) { document.body.classList.remove('chatopen'); if (history.state?.chat) try { history.back(); } catch {} }
      else document.body.classList.add('sidehide');
      fabUnread(0);
    };
    // tap on the movie closes an open chat sheet
    $('#stage').addEventListener('pointerdown', () => { if (document.body.classList.contains('chatopen')) $('#sideClose').click(); }, true);
    $('#chatFab').onclick = () => {
      const open = !document.body.classList.contains('chatopen');
      document.body.classList.toggle('chatopen', open);
      if (open) { jumpTab('chat'); fabUnread(0); try { history.pushState({ hoomieOv: 1, chat: 1 }, ''); } catch {} setTimeout(() => $('#chatInput').focus({ preventScroll: true }), 260); }
      else if (history.state?.chat) try { history.back(); } catch {}
    };
    window.addEventListener('popstate', () => document.body.classList.remove('chatopen'));
    $$('[data-jump]').forEach((b) => (b.onclick = () => jumpTab(b.dataset.jump)));
    $('#pasteUrl').onclick = async () => { try { $('#urlInput').value = await navigator.clipboard.readText(); } catch { toast('Long-press the box to paste'); } };
    $('#typeYt').onclick = () => $('#urlInput').focus();
    $('#setChat').onchange = (e) => socket.emit('room:settings', { chat: e.target.checked });
    $('#setReact').onchange = (e) => socket.emit('room:settings', { reactions: e.target.checked });
    $('#btnBack10').onclick = () => skip(-10);
    $('#btnFwd10').onclick = () => skip(10);
    // overlay controls: show on tap, hide after a while when playing
    const stage = $('#stage');
    let hideT = null;
    const showCtl = () => {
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
      $('#tDur').textContent = fmt(d);
      const want = m?.playing ? 'pause' : 'play';
      if ($('#btnPlay').dataset.i !== want) { $('#btnPlay').dataset.i = want; $('#btnPlay').innerHTML = ic(want); }
      checkBuffering();
      if (!m?.playing) $('#stage').classList.add('ctl-on');
    }, 250);

    // read-only state for ads.js: is a movie playing for me, am I sharing, am I recording
    window.HoomieRoom = {
      watching: () => { try { return (mode !== 'none' && P.ready() && P.playing()) || !!(S.live && !S.live.paused && !local.screen && !local.file && !local.native); } catch { return false; } },
      sharing: () => !!(local.screen || local.file || local.native) || pipOn || mwOn || !!rec,
    };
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
    $$('#browserSheet .brchips button').forEach((b) => (b.onclick = () => (vbOn() && !brOwnMode ? vbStart(b.dataset.u) : brOpen(b.dataset.u))));
    $('#brOwn').onclick = () => { brOwnMode = true; $('#brOwn').classList.add('hidden'); $('#brHintVb').classList.add('hidden'); $('#brHint').classList.remove('hidden'); };
    $('#vbClose').onclick = () => { if (confirm('Close the shared browser for everyone?')) socket.emit('vb:stop'); };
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
      // one way only: your movie streams live to everyone – nobody else needs the file
      startFileStream(f);
    };
    $('#subBtn')?.addEventListener('click', () => {
      if (FS.subs) { FS.subs = null; renderFileTools(); return toast('Subtitles off'); }
      $('#pickSubs').click();
    });
    $('#pickSubs')?.addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      if (f.size > 5e6) return toast('That subtitle file is too big.', 'err');
      const cues = parseSubs(await f.text());
      if (!cues.length) return toast('No subtitles found. Use an .srt or .vtt file.', 'err');
      FS.subs = cues; renderFileTools(); toast(`Subtitles on (${cues.length} ${cues.length === 1 ? 'line' : 'lines'}). Everyone sees them.`);
    });
    $('#logoBtn')?.addEventListener('click', () => {
      if (!paid()) return window.HW?.openPro?.('Removing the Hoomie logo from your movie is part of the full Hoomie');
      FS.logo = !FS.logo; renderFileTools();
    });
    $('#pickStreamFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; closeSheet(); if (f) startFileStream(f); };

    $('#reactPicker').replaceChildren(...REACTS.map((em) => h('button', { title: 'React', onclick: () => { if (S.meta && !S.meta.reactions) return toast('The host turned reactions off'); socket.emit('react', em); } }, em)));
    $('#reactList').replaceChildren(h('div', { class: 'empty' }, 'No reactions yet – tap an emoji above ❤️'));

    $$('.tabs button[data-tab]').forEach((b) => (b.onclick = () => {
      $$('.tabs button[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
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
      if (localStorage.getItem('hoomie.lowData') == null && c && (c.saveData || /2g|3g/.test(c.effectiveType || '') || (c.downlink && c.downlink < 1.5))) {
        S.lowData = true; setTimeout(() => toast('Slow internet – Low data mode is on for smoother calls (Settings to change)'), 2500);
      }
    } catch {}
    $('#lowData').checked = S.lowData;
    // Ultra quality is part of Hoomie Pro
    if (S.quality === 'ultra' && !window.HW?.me?.pro) { S.quality = 'hd'; $('#quality').value = 'hd'; }
    window.HW?.onChange?.((m) => { if (S.quality === 'ultra' && !m?.pro) { S.quality = 'hd'; $('#quality').value = 'hd'; save('quality', 'hd'); } });
    $('#quality').onchange = (e) => {
      if (e.target.value === 'ultra' && !window.HW?.me?.pro) { e.target.value = S.quality; return window.HW?.openPro?.('Ultra quality (60fps) comes with all features unlocked'); }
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
    if (!$('#pinInput').classList.contains('hidden')) {
      const pin = $('#pinInput').value.replace(/\D/g, '');
      if (!pin) { $('#pinInput').focus(); return toast('Type the 4-digit room PIN'); }
      roomKey = pin;
      const u = new URL(location.href); u.searchParams.set('k', pin); history.replaceState(history.state, '', u);
    }
    $('#joinModal').classList.add('hidden');
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
    try { const r = await fetch('/api/config'); S.config = await r.json(); } catch {}
    connect();
  }

  if (!/^[a-z0-9-]{3,32}$/.test(roomId)) { location.href = '/'; return; }
  window.HM = {
    h, ic, toast, avatarBg,
    socket: () => socket,
    me: () => S.me,
    isHost: () => S.me === S.hostId,
    nameOf: (id) => S.users.get(id)?.name || 'Someone',
  };
  wire();
  renderActions();
  $('#emptyCode').textContent = fmtCode(roomId);
  $('#emptyAdd').onclick = (e) => { e.stopPropagation(); $('#btnAdd').click(); };
  $('#emptyInvite').onclick = (e) => { e.stopPropagation(); $('#btnInvite').click(); };
  $('#joinRoomName').textContent = 'Room code ' + fmtCode(roomId);
  fetch('/api/rooms/' + roomId).then((r) => r.json()).then((j) => {
    if (j.exists) {
      $('#joinTitle').textContent = j.name; $('#roomName').textContent = j.name;
      $('#joinRoomName').textContent = `Code ${fmtCode(roomId)} · 👤 ${j.users} joined` + (j.private ? ' · 🔒 PIN' : '');
      if (j.private && !roomKey) $('#pinInput').classList.remove('hidden');
    } else {
      $('#joinTitle').textContent = 'Room not found';
      $('#joinRoomName').textContent = 'This room has ended or the code is wrong. Go back and check the code.';
    }
  }).catch(() => {});
  if ('serviceWorker' in navigator && !isNativeApp()) navigator.serviceWorker.register('/sw.js').catch(() => {});
  $('#nameInput').value = load('name', '');
  $('#nameInput').focus();
  $('#joinForm').onsubmit = start;
  // one-tap rooms from home (web app, photo booth, sleep): the creator goes straight in
  if (new URLSearchParams(location.search).get('tool') && load('name', '')) setTimeout(() => $('#joinForm').requestSubmit(), 250);
})();
