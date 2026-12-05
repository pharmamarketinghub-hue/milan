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
  const ic = (n, cls = '') => `<svg class="ic ${cls}"><use href="/icons.svg#i-${n}"/></svg>`;
  const fmt = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    const hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = String(t % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };
  const fmtSize = (b) => (!b ? '' : b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(0) + ' MB');
  const load = (k, d) => { try { const v = localStorage.getItem('hoomie.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem('hoomie.' + k, JSON.stringify(v)); } catch {} };
  function toast(msg, type) {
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
  const lockedToast = () => toast('Host ne controls lock kiye hain – sirf host chala sakta hai.');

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
    socket.on('chat', (m) => addChat(m));
    socket.on('react', (r) => { floatReact(r.emoji, r.name); addReact(r); });
    socket.on('meta', applyMeta);
    socket.on('signal', onSignal);
    socket.on('game', (g) => window.HM.onGame?.(g));
    socket.on('game:stroke', (st) => window.HM.onStroke?.(st));
    socket.on('toast', (t) => toast(String(t)));
    socket.on('watchlist', renderWatchlist);
    socket.on('nudge', onNudge);
    socket.on('doodle', (st) => doodleDraw(st, true));
  }

  function doJoin() {
    socket.emit('join', { roomId, name: S.name, key: roomKey }, async (res) => {
      if (res?.error) {
        toast(res.error, 'err');
        $('#joinModal').classList.remove('hidden');
        $('#joinTitle').textContent = 'Join nahi ho paaya';
        $('#joinRoomName').textContent = res.error;
        socket.disconnect();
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
      applyMeta(res.meta);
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

  function setNet(ok) { $('#netDot').classList.toggle('ok', ok); if (!ok && S.joined) toast('Connection toot gaya – dobara jod rahe hain…', 'err'); }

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
      s.onerror = () => toast('YouTube load nahi hua – internet check karein', 'err');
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
    const msg = { 2: 'Video ID galat hai', 5: 'Ye video browser me nahi chal sakta', 100: 'Video nahi mila ya private hai', 101: 'Is video ke owner ne doosri websites par chalana band kiya hai', 150: 'Is video ke owner ne doosri websites par chalana band kiya hai' }[e.data];
    toast((msg || 'YouTube error ' + e.data) + '. Agla item chalaya ja raha hai (ya screen share use karein).', 'err');
    if (S.media) socket.emit('media:ended', { seq: S.media.seq });
  }

  const P = {
    ready() {
      if (mode === 'youtube') return ytReady && typeof ytPlayer?.getCurrentTime === 'function';
      if (mode === 'file' || mode === 'url') return vid.readyState >= 1;
      return false;
    },
    cur() { return mode === 'youtube' ? ytPlayer.getCurrentTime() || 0 : vid.currentTime || 0; },
    dur() { return mode === 'youtube' ? ytPlayer.getDuration() || 0 : isFinite(vid.duration) ? vid.duration : 0; },
    playing() {
      if (mode === 'youtube') { const s = ytPlayer.getPlayerState(); return s === 1 || s === 3; }
      return !vid.paused && !vid.ended;
    },
    play() {
      if (mode === 'youtube') ytPlayer.playVideo();
      else vid.play()?.catch((err) => { if (err.name === 'NotAllowedError') showTap(() => { vid.play(); syncNow(true); }); });
    },
    pause() { if (mode === 'youtube') ytPlayer.pauseVideo(); else vid.pause(); },
    seek(t) { if (mode === 'youtube') ytPlayer.seekTo(t, true); else vid.currentTime = t; },
    rate(r) {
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
    if (action === 'wait') toast(`${by || 'Kisi'} ka internet slow hai – video sabke liye ruka hai ⏳`);
    if (action === 'resume') toast('Sab ready – video chal pada ▶');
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
      ? 'Ye file browser me nahi chal rahi (format/codec support nahi). MP4 (H.264) try karein.'
      : 'Ye link play nahi hua. Website dikhane ke liye Screen share → Chrome Tab use karein.', 'err');
  });

  let stuckTicks = 0;
  function syncNow(force) {
    const m = S.media;
    if (!m || m.kind === 'none' || mode !== m.kind || !P.ready()) return;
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

  function renderStage() {
    const ids = ['stageEmpty', 'ytWrap', 'fileVideo', 'liveVideo', 'streamVideo'];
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
      if (mine && live.kind === 'file') { $('#liveText').textContent = 'Aap file stream kar rahe hain' + (live.label ? ': ' + live.label : ''); show('streamVideo'); return; }
      const stream = mine ? local.screen : remoteStream(live.from, live.kind);
      $('#liveText').textContent = (mine ? `Aap ${what} kar rahe hain` : `${u?.name || 'Koi'} ${what} kar rahe hain`) + (stream ? '' : ' · connect ho raha hai…');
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
    if (!m || m.kind === 'none') return show('stageEmpty');
    if (m.kind === 'youtube') return show('ytWrap');
    show('fileVideo');
    if (m.kind === 'file' && !vid.getAttribute('src')) {
      $('#needFileText').textContent = `"${m.fileName}" ${m.fileSize ? '(' + fmtSize(m.fileSize) + ') ' : ''}chal rahi hai. Aapke paas same file hai to choose karein – nahi to jisne chalayi hai usse "File stream" use karne ko kahein.`;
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
        toast(`${u?.name || 'Ek user'} se direct connection nahi ban paa raha. (TURN server lagane se theek hoga)`, 'err');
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
    } catch (e) { console.warn('addTrack', e); }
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
    const low = !!S.users.get(p.id)?.lowData;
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
        params.degradationPreference = S.contentMode === 'detail' ? 'maintain-resolution' : 'maintain-framerate';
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
      } catch (e) { return toast('Mic ki permission nahi mili. Browser ke address bar me 🔒 par click karke allow karein.', 'err'); }
    }
    updateMe(); renderTiles(); renderActions();
  }
  async function toggleCam() {
    if (local.camTrack) {
      const t = local.camTrack; local.camTrack = null;
      for (const p of peers.values()) removeTrackFrom(p, t);
      local.cam.removeTrack(t); t.stop();
    } else {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } } });
        local.camTrack = s.getVideoTracks()[0];
        local.cam.addTrack(local.camTrack);
        publishCamTrack(local.camTrack);
      } catch (e) { return toast('Camera ki permission nahi mili.', 'err'); }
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

  async function startScreen() {
    if (local.screen || local.file) { stopScreen(); stopFileStream(); return; }
    if (S.live && S.live.from !== S.me && !canControl()) return toast('Koi aur abhi share kar raha hai.');
    if (isNativeApp() && nativePlugin('ScreenShare')) return startNativeScreen();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      if (/Android/i.test(navigator.userAgent)) return toast(h('span', {}, 'Phone ke browser se screen share nahi hota. ', h('a', { href: '/app' }, 'Hoomie Android app download karo'), ' – usse phone ki screen aur awaaz dono jaati hai.'), 'err');
      return toast('Is device/browser me screen share nahi hota. Computer par Chrome ya Edge use karein.', 'err');
    }
    const q = QUALITY[S.quality] || QUALITY.hd;
    let s;
    try {
      s = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2, sampleRate: 48000 },
        systemAudio: 'include', surfaceSwitching: 'include', selfBrowserSurface: 'exclude',
      });
    } catch (e) {
      if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Screen share shuru nahi hua: ' + e.message, 'err');
      return;
    }
    const vt = s.getVideoTracks()[0];
    if (vt) { vt.contentHint = S.contentMode; vt.addEventListener('ended', () => stopScreen()); }
    if (!s.getAudioTracks().length) toast('Awaaz nahi jaa rahi. Awaaz ke liye share karte waqt "Chrome Tab" chunein aur "Also share tab audio" ON rakhein.');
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
  const NATIVE_Q = { hd: { maxWidth: 1280, fps: 20, jpeg: 72 }, ultra: { maxWidth: 1600, fps: 30, jpeg: 80 }, saver: { maxWidth: 854, fps: 12, jpeg: 60 } };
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

  async function startNativeScreen() {
    const NS = nativePlugin('ScreenShare');
    const q = NATIVE_Q[S.quality] || NATIVE_Q.hd;
    const portP = new Promise((res, rej) => {
      const onMsg = (e) => { if (e.data === 'milan-screen' && e.ports?.[0]) { window.removeEventListener('message', onMsg); res(e.ports[0]); } };
      window.addEventListener('message', onMsg);
      setTimeout(() => { window.removeEventListener('message', onMsg); rej(new Error('port timeout')); }, 15000);
    });
    let info;
    try { info = await NS.start({ maxWidth: q.maxWidth, fps: q.fps, quality: q.jpeg }); }
    catch (e) {
      if (!/denied|cancel/i.test(String(e?.message || e))) toast('Screen share shuru nahi hua: ' + (e?.message || e), 'err');
      return;
    }
    let port;
    try { port = await portP; } catch { toast('Screen share connect nahi hua, dobara try karein.', 'err'); NS.stop().catch(() => {}); return; }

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
      toast('Is phone par app ki awaaz share nahi ho sakti (Android 10+ chahiye) – sirf screen jaayegi.');
    }

    let decoding = false, pending = null, lastBmp = null;
    const b64 = (str) => { const bin = atob(str); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
    const drawFrame = (buf) => {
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

    local.native = {
      cleanup() {
        clearInterval(keep);
        try { writer?.close(); } catch {}
        try { port.close(); } catch {}
        stoppedL?.remove?.();
        NS.stop().catch(() => {});
        try { node?.disconnect(); actx2?.close(); } catch {}
        lastBmp?.close?.();
      },
    };
    goLive(stream);
    toast('Phone ki screen share ho rahi hai. Ab koi bhi app kholo – sab dekh rahe hain. Rokne ke liye Hoomie me "Stop" dabao.');
  }

  /* ---------------- file stream (only you have the file) ---------------- */
  async function startFileStream(f) {
    if (S.live && S.live.from !== S.me && !canControl()) return toast('Koi aur abhi share kar raha hai.');
    if (local.screen) stopScreen(true);
    if (local.file) stopFileStream(true);
    const el = $('#streamVideo');
    el.src = URL.createObjectURL(f);
    el.volume = volume;
    try { await el.play(); } catch { toast('Ye file browser me nahi chal rahi. MP4 (H.264) try karein.', 'err'); return; }
    const cap = el.captureStream ? el.captureStream() : el.mozCaptureStream?.();
    if (!cap) return toast('Is browser me file stream nahi hota. Chrome use karein.', 'err');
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
    renderActions(); renderStage();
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
    renderActions(); renderStage();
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
  function renderTiles() {
    const wrap = $('#tiles');
    for (const el of [...wrap.children]) if (!S.users.has(el.dataset.id)) { dropMeter(el.dataset.id); el.remove(); }
    for (const [id, u] of S.users) {
      let el = [...wrap.children].find((x) => x.dataset.id === id);
      if (!el) {
        el = h('div', { class: 'tile', 'data-id': id }, h('video', { autoplay: true, playsinline: true }), h('div', { class: 'avatar' }, h('span')), h('div', { class: 'tname' }));
        wrap.append(el);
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
      av.textContent = ((u.name || '?').trim()[0] || '?').toUpperCase();
      av.style.background = avatarBg(u.name || '?');
      el.querySelector('.tname').textContent = (id === S.hostId ? '👑 ' : '') + u.name + (me ? ' (Aap)' : '') + (u.mic ? ' 🎤' : ' 🔇');
      watchLevel(id, stream, el);
    }
    $('#userCount').textContent = S.users.size;
  }

  function applyMeta(meta) {
    if (!meta) return;
    S.meta = meta;
    $('#roomName').textContent = meta.name;
    document.title = meta.name + ' · Hoomie';
    $('#joinRoomName').textContent = meta.name;
    const chatOff = !meta.chat;
    $('#chatInput').disabled = chatOff;
    $('#chatInput').placeholder = chatOff ? 'Host ne chat band kiya hai' : 'Type a message…';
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
        iAmHost && u.id !== S.me ? h('button', { class: 'small', onclick: () => socket.emit('host:transfer', u.id) }, 'Host banao') : null)));
    $('#userCount').textContent = S.users.size;
    renderInvite();
  }

  /* ---------------- invite ---------------- */
  const inviteUrl = () => location.origin + '/r/' + roomId + (roomKey ? '?k=' + roomKey : '');
  function renderInvite() {
    const url = inviteUrl();
    const name = S.meta?.name || 'Hoomie Room';
    $('#iName').textContent = name;
    $('#iMeta').textContent = `👤 ${S.users.size}/12 joined` + (S.meta?.private ? ' · 🔒 Private' : '');
    $('#iLink').textContent = url.replace(/^https?:\/\//, '');
    const msg = `Mere saath dekho 🍿 "${name}" – Hoomie par join karo: ${url}`;
    $('#iWa').href = 'https://wa.me/?text=' + encodeURIComponent(msg);
    $('#iTg').href = 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(`Mere saath dekho 🍿 "${name}" – Hoomie par`);
  }
  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl()); toast('Link copy ho gaya ✓'); } catch { prompt('Link copy karo:', inviteUrl()); }
  }
  async function shareInvite() {
    if (navigator.share) { try { await navigator.share({ title: 'Hoomie', text: `Mere saath dekho 🍿 "${S.meta?.name || 'Hoomie'}"`, url: inviteUrl() }); } catch {} }
    else window.open($('#iWa').href, '_blank');
  }
  function openInvite() { renderInvite(); $('#inviteSheet').classList.remove('hidden'); }

  function renderQueue() {
    const list = $('#queueList');
    const c = $('#qCount');
    c.textContent = S.queue.length; c.classList.toggle('hidden', !S.queue.length);
    if (!S.queue.length) return list.replaceChildren(h('div', { class: 'empty' }, 'Queue khaali hai. Link paste karke "+ Queue" dabao.'));
    list.replaceChildren(...S.queue.map((q, i) =>
      h('div', { class: 'row' },
        q.thumb ? h('img', { src: q.thumb, alt: '', loading: 'lazy' }) : h('span', {}, '🎞'),
        h('div', { class: 'grow' }, h('div', { class: 't', title: q.title }, `${i + 1}. ${q.title}`), h('div', { class: 'c' }, q.by ? 'by ' + q.by : '')),
        h('button', { class: 'small', title: 'Abhi chalao', onclick: () => (canControl() ? socket.emit('queue:play', q.qid) : lockedToast()) }, '▶'),
        h('button', { class: 'small', title: 'Hatao', onclick: () => (canControl() ? socket.emit('queue:remove', q.qid) : lockedToast()) }, '✕'))));
  }

  const ACTION_TEXT = { play: 'ne play kiya', pause: 'ne pause kiya', seek: 'ne aage/peeche kiya', rate: 'ne speed badli', load: 'ne chalaya', wait: 'ka internet slow – sabke liye ruka ⏳', resume: '' };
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
  }

  function stageChat(text) {
    const box = $('#stageChat');
    const el = h('div', {}, text);
    box.append(el);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => el.remove(), 6000);
  }

  /* ---------------- chat & reactions ---------------- */
  let unread = 0;
  function addChat(m, initial) {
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
    const chatHidden = $('#tab-chat').classList.contains('hidden');
    if (!initial && !m.system && m.from !== S.me && (chatHidden || document.hidden)) {
      unread++;
      $('#unread').textContent = unread; $('#unread').classList.remove('hidden');
      document.title = `(${unread}) ${S.meta?.name || 'Hoomie'}`;
    }
  }
  function clearUnread() { unread = 0; $('#unread').classList.add('hidden'); document.title = (S.meta?.name || 'Hoomie') + ' · Hoomie'; }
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
    if (host === 'youtube.com') return { error: 'Is YouTube link me video nahi mila. Kisi ek video/gaane ka link paste karein (playlist/channel nahi).' };
    if (/\.(mp4|webm|m4v|mov|ogv|ogg|mp3|m4a|aac|wav|flac|m3u8)$/i.test(u.pathname)) return { kind: 'url', url: u.href };
    return { site: u.href };
  }

  function submitInput(toQueue) {
    const input = $('#urlInput');
    const r = parseInput(input.value);
    if (!r) return;
    if (r.search) return doSearch(r.search);
    if (r.error) return toast(r.error, 'err');
    if (r.site) return toast('Ye video ka direct link nahi hai. Website saath dekhne ke liye: 🖥 Screen share → "Chrome Tab" chunein → us website ka tab select karein.');
    if (!canControl()) return lockedToast();
    socket.emit(toQueue ? 'queue:add' : 'media:load', r);
    if (toQueue) toast('Queue me add ho gaya');
    input.value = '';
    $('#searchResults').classList.add('hidden');
    closeSheet();
  }

  async function doSearch(q) {
    const box = $('#searchResults');
    if (!S.config.search) {
      return toast('Naam se search abhi on nahi hai. YouTube / YT Music app me gaana kholo → Share → Copy link → yahan paste karo.');
    }
    box.classList.remove('hidden');
    box.replaceChildren(h('div', { class: 'empty' }, 'Dhoondh rahe hain…'));
    try {
      const r = await fetch('/api/search?q=' + encodeURIComponent(q));
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (!j.items.length) return box.replaceChildren(h('div', { class: 'empty' }, 'Kuch nahi mila'));
      box.replaceChildren(
        h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', {}, 'Results'), h('button', { class: 'small ghost', onclick: () => box.classList.add('hidden') }, '✕')),
        ...j.items.map((it) => {
          const item = { kind: 'youtube', videoId: it.videoId, title: it.title, channel: it.channel };
          return h('div', { class: 'sitem' },
            h('img', { src: it.thumb, alt: '', loading: 'lazy' }),
            h('div', { class: 'meta' }, h('div', { class: 't', title: it.title }, it.title), h('div', { class: 'c' }, it.channel)),
            h('button', { class: 'small primary', onclick: () => { if (!canControl()) return lockedToast(); socket.emit('media:load', item); box.classList.add('hidden'); closeSheet(); } }, '▶'),
            h('button', { class: 'small', onclick: () => { if (!canControl()) return lockedToast(); socket.emit('queue:add', item); toast('Queue me add: ' + it.title); } }, '+'));
        }));
    } catch (e) {
      box.replaceChildren(h('div', { class: 'empty' }, 'Search nahi hua: ' + (e.message || 'error')));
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
    if (S.meta && !S.meta.chat) return toast('Host ne chat band kiya hai');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { return toast('Mic ki permission nahi mili', 'err'); }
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
    if (!S.watchlist.length) return box.replaceChildren(h('div', { class: 'empty' }, 'Watchlist khaali hai – upar movie ya link daalo 🍿'));
    box.replaceChildren(...S.watchlist.slice().reverse().map((w) =>
      h('div', { class: 'row' + (w.done ? ' done' : '') },
        w.thumb ? h('img', { src: w.thumb, alt: '', loading: 'lazy' }) : h('div', { class: 'wl-ic', html: ic('clapperboard') }),
        h('div', { class: 'grow' }, h('div', { class: 't', title: w.title }, w.title), h('div', { class: 'c' }, (w.done ? '✓ Dekh liya · ' : '') + 'by ' + w.by)),
        w.item ? h('button', { class: 'icon-btn sm', title: 'Abhi chalao', html: ic('play'), onclick: () => (canControl() ? socket.emit('watch:play', w.wid) : lockedToast()) }) : null,
        h('button', { class: 'icon-btn sm', title: 'Dekh liya', html: ic('check'), onclick: () => socket.emit('watch:toggle', w.wid) }),
        h('button', { class: 'icon-btn sm', title: 'Hatao', html: ic('trash-2'), onclick: () => socket.emit('watch:remove', w.wid) }))));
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
      '&dates=' + gcal(d) + '/' + gcal(new Date(at + 2 * 3600000)) + '&details=' + encodeURIComponent('Saath dekhne ke liye join karo: ' + inviteUrl());
    const tick = () => {
      const ms = at - Date.now();
      if (ms <= 0) { $('#schedText').textContent = `${name} shuru ho gaya! 🍿`; return; }
      const hh = Math.floor(ms / 3600000), mm = Math.floor((ms % 3600000) / 60000), ss = Math.floor((ms % 60000) / 1000);
      $('#schedText').textContent = `${name} shuru hone mein ${hh ? hh + 'h ' : ''}${mm}m ${hh ? '' : ss + 's'} · ${d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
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
    if (st.n >= 2) { $('#streak').classList.remove('hidden'); $('#streak b').textContent = st.n; $('#streak').title = `${st.n} din lagataar saath 🔥`; }
  }

  /* ---------------- nudge ---------------- */
  function onNudge({ name }) {
    navigator.vibrate?.([120, 80, 120, 80, 220]);
    toast(`💓 ${name} ne aapko yaad kiya`);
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
    if (on) toast('Video par ungli se draw karo – sabko dikhega ✏️');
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
      if (!local.mic) toast('Tip: Mic on karo taaki baat ho sake 🎤');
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
    if (!frames.length) { x.fillStyle = '#1a1a1d'; x.fillRect(pad, top, W - pad * 2, 760); x.fillStyle = '#9a9aa3'; x.font = '42px system-ui'; x.textAlign = 'center'; x.fillText('Camera on karo – photo mein aaoge 📷', W / 2, top + 380); }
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
      catch { toast('Share nahi hua – Save dabao'); }
    };
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    $('#btnInvite').onclick = openInvite;
    $('#btnGames').onclick = () => window.HM.openGames?.();
    $('#btnVoice').onclick = toggleVoice;
    $('#recCancel').onclick = () => { recCancelled = true; rec?.stop(); };
    $('#watchForm').onsubmit = (e) => { e.preventDefault(); const v = $('#watchInput').value.trim(); if (v) socket.emit('watch:add', { text: v }); $('#watchInput').value = ''; };
    $('#btnNudge').onclick = () => { socket.emit('nudge'); toast('💓 Yaad bhej diya'); const b = $('#btnNudge'); b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 800); };
    $('#btnDoodle').onclick = () => setDoodle(!doodleOn);
    $('#doodleDone').onclick = () => setDoodle(false);
    $$('#doodleBar .swatch').forEach((b) => (b.onclick = () => { dColor = b.dataset.c; $$('#doodleBar .swatch').forEach((x) => x.classList.toggle('on', x === b)); }));
    $('#btnSleep').onclick = () => setSleep(true);
    $('#sleepExit').onclick = () => setSleep(false);
    $$('#sounds .chip').forEach((b) => (b.onclick = () => { $$('#sounds .chip').forEach((x) => x.classList.toggle('on', x === b)); makeNoise(b.dataset.s); }));
    $('#btnMemory').onclick = makeMemory;
    $('#memorySheet').addEventListener('click', (e) => { if (e.target.id === 'memorySheet') e.currentTarget.classList.add('hidden'); });
    $('#setWait').onchange = (e) => socket.emit('room:settings', { waitAll: e.target.checked });
    $('#setSchedBtn').onclick = () => { const v = $('#setSched').value; socket.emit('room:settings', { scheduledAt: v ? new Date(v).getTime() : null }); toast(v ? 'Schedule set ✓' : 'Schedule hata diya'); };
    window.addEventListener('resize', () => { if (doodleOn) sizeDoodle(); });
    $('#inviteBtn2').onclick = openInvite;
    $('#inviteSheet').addEventListener('click', (e) => { if (e.target.id === 'inviteSheet') e.currentTarget.classList.add('hidden'); });
    $('#iCopy').onclick = copyInvite; $('#iCopy2').onclick = copyInvite;
    $('#iShare').onclick = shareInvite; $('#iMore').onclick = shareInvite;
    $('#btnMore').onclick = () => jumpTab('settings');
    $$('[data-jump]').forEach((b) => (b.onclick = () => jumpTab(b.dataset.jump)));
    $('#pasteUrl').onclick = async () => { try { $('#urlInput').value = await navigator.clipboard.readText(); } catch { toast('Long press karke paste karo'); } };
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

    $('#btnMic').onclick = toggleMic;
    $('#btnCam').onclick = toggleCam;
    $('#btnScreen').onclick = () => startScreen();
    $('#optScreen').onclick = () => { closeSheet(); startScreen(); };
    $('#stopLive').onclick = () => { if (local.screen) stopScreen(); else if (local.file) stopFileStream(); };
    $('#btnAdd').onclick = () => { $('#addSheet').classList.remove('hidden'); setTimeout(() => !isMobileWeb() && !isNativeApp() && $('#urlInput').focus(), 50); };
    $('#addSheet').addEventListener('click', (e) => { if (e.target.id === 'addSheet') closeSheet(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSheet(); $('#inviteSheet').classList.add('hidden'); } });
    if (isNativeApp()) { $('#optScreenTitle').textContent = 'Phone Screen'; $('#optScreenSub').textContent = 'Koi bhi app + awaaz'; }
    else if (isMobileWeb()) { $('#optScreenTitle').textContent = 'Phone Screen'; $('#optScreenSub').textContent = 'Android app se'; }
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
        if (m.fileSize && f.size !== m.fileSize) toast('Dhyan dein: ye file size alag hai – shayad doosra version ho, sync thoda alag ho sakta hai.');
        loadedSeq = -1;
        applyMedia(m);
        return;
      }
      pickingForNeed = false;
      if (!canControl()) return lockedToast();
      socket.emit('media:load', { kind: 'file', fileName: f.name, fileSize: f.size });
      toast('Doosron ko bhi same file choose karni hogi. Agar unke paas nahi hai to "📡 File stream" use karein.');
    };
    $('#pickStreamFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; closeSheet(); if (f) startFileStream(f); };

    $('#reactPicker').replaceChildren(...REACTS.map((em) => h('button', { title: 'React', onclick: () => { if (S.meta && !S.meta.reactions) return toast('Host ne reactions band kiye hain'); socket.emit('react', em); } }, em)));
    $('#reactList').replaceChildren(h('div', { class: 'empty' }, 'Abhi koi reaction nahi – upar emoji dabao ❤️'));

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
    $('#lowData').checked = S.lowData;
    $('#quality').onchange = (e) => {
      S.quality = e.target.value; save('quality', S.quality);
      const q = QUALITY[S.quality];
      local.screen?.getVideoTracks()[0]?.applyConstraints({ width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } }).catch(() => {});
      reapplyAll();
      toast('Quality badal di');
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
    connect();
  }

  if (!/^[a-z0-9-]{3,32}$/.test(roomId)) { location.href = '/'; return; }
  window.HM = {
    h, ic, toast, avatarBg,
    socket: () => socket,
    me: () => S.me,
    isHost: () => S.me === S.hostId,
    nameOf: (id) => S.users.get(id)?.name || 'Koi',
  };
  wire();
  renderActions();
  $('#joinRoomName').textContent = 'Room: ' + roomId;
  fetch('/api/rooms/' + roomId).then((r) => r.json()).then((j) => {
    if (j.exists) { $('#joinTitle').textContent = j.name; $('#joinRoomName').textContent = `👤 ${j.users} joined` + (j.private ? ' · 🔒 Private' : ''); $('#roomName').textContent = j.name; }
  }).catch(() => {});
  if ('serviceWorker' in navigator && !isNativeApp()) navigator.serviceWorker.register('/sw.js').catch(() => {});
  $('#nameInput').value = load('name', '');
  $('#nameInput').focus();
  $('#joinForm').onsubmit = start;
})();
