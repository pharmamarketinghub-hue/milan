'use strict';
/*
 * Hoomie - watch-together server
 * - Rooms (in memory), synced media state, queue, chat, reactions
 * - WebRTC signaling relay (voice / video / screen share / file stream)
 * - Optional: YouTube search (YT_API_KEY), TURN (Cloudflare or static)
 */
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const MAX_USERS = Number(process.env.MAX_USERS) || 12;
const ROOM_RE = /^[a-z0-9-]{3,32}$/;

const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000, maxHttpBufferSize: 2e5 });

app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

/* ---------------- ICE / TURN ---------------- */
let cfIce = null;
let cfIceExpires = 0;

async function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];

  // Cloudflare Realtime TURN (free tier) - short-lived credentials generated server side
  const keyId = process.env.CF_TURN_KEY_ID;
  const token = process.env.CF_TURN_API_TOKEN;
  if (keyId && token) {
    if (!cfIce || Date.now() > cfIceExpires) {
      try {
        const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86400 }),
          signal: AbortSignal.timeout(5000),
        });
        if (r.ok) {
          const j = await r.json();
          const arr = Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
          // Browsers block port 53, drop those URLs
          cfIce = arr.filter(Boolean).map((s) => ({
            ...s,
            urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)),
          }));
          cfIceExpires = Date.now() + 12 * 3600 * 1000;
        } else {
          console.warn('Cloudflare TURN error', r.status);
        }
      } catch (e) {
        console.warn('Cloudflare TURN fetch failed', e.message);
      }
    }
    if (cfIce) list.push(...cfIce);
  }

  // Any static TURN (e.g. metered.ca, own coturn)
  if (process.env.TURN_URLS) {
    list.push({
      urls: process.env.TURN_URLS.split(',').map((s) => s.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || '',
    });
  }
  return list;
}

/* ---------------- HTTP API ---------------- */
app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size }));

app.get('/api/config', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ iceServers: await iceServers(), search: !!process.env.YT_API_KEY, maxUsers: MAX_USERS });
});

app.get('/api/new', (req, res) => res.json({ id: newRoomId() }));

// Create a named room with settings (from the "Create Room" screen)
app.post('/api/rooms', async (req, res) => {
  const b = req.body || {};
  const id = newRoomId();
  const room = makeRoom(id);
  room.name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Watch Party';
  room.private = !!b.private;
  room.key = room.private ? crypto.randomBytes(6).toString('hex') : null;
  room.chatOn = b.chat !== false;
  room.reactionsOn = b.reactions !== false;
  if (b.item) {
    const it = await normalizeItem(b.item);
    if (it && it.kind !== 'file') { setMedia(room, it); room.media.playing = false; }
  }
  rooms.set(id, room);
  room.cleanup = setTimeout(() => { if (room.users.size === 0) rooms.delete(id); }, 60 * 60 * 1000);
  res.json({ id, key: room.key, name: room.name });
});

app.get('/api/rooms/:id', (req, res) => {
  const r = rooms.get(String(req.params.id).toLowerCase());
  if (!r) return res.json({ exists: false });
  res.json({ exists: true, name: r.name, private: r.private, users: r.users.size });
});

const decode = (s) =>
  String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

app.get('/api/search', async (req, res) => {
  const key = process.env.YT_API_KEY;
  if (!key) return res.status(404).json({ error: 'search disabled' });
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json({ items: [] });
  try {
    const u = new URL('https://www.googleapis.com/youtube/v3/search');
    u.search = new URLSearchParams({ part: 'snippet', type: 'video', maxResults: '12', videoEmbeddable: 'true', q, key }).toString();
    const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: j.error?.message || 'search failed' });
    res.json({
      items: (j.items || [])
        .filter((it) => it.id?.videoId)
        .map((it) => ({
          videoId: it.id.videoId,
          title: decode(it.snippet.title),
          channel: decode(it.snippet.channelTitle),
          thumb: it.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${it.id.videoId}/mqdefault.jpg`,
        })),
    });
  } catch (e) {
    res.status(502).json({ error: 'search failed' });
  }
});

const APK_URL = process.env.APK_URL || 'https://github.com/pharmamarketinghub-hue/milan/releases/latest/download/Hoomie.apk';
app.get('/app', (req, res) => res.redirect(302, APK_URL));

app.get('/r/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'room.html')));

/* ---------------- Rooms ---------------- */
const rooms = new Map();

function newRoomId() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  let id;
  do {
    id = Array.from(crypto.randomBytes(7), (b) => a[b % a.length]).join('');
  } while (rooms.has(id));
  return id;
}

function makeRoom(id) {
  return {
    id,
    users: new Map(),
    hostId: null,
    hostOnly: false,
    media: { seq: 0, kind: 'none', playing: false, position: 0, rate: 1, updatedAt: Date.now() },
    queue: [],
    chat: [],
    live: null,
    cleanup: null,
    name: 'Watch Party',
    private: false,
    key: null,
    chatOn: true,
    reactionsOn: true,
    reacts: [],
  };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const cleanName = (n) => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 24) || 'Guest';
const curPos = (m) => (m.playing ? m.position + ((Date.now() - m.updatedAt) / 1000) * (m.rate || 1) : m.position);

function setMedia(room, item) {
  room.media = { ...item, seq: room.media.seq + 1, playing: true, position: 0, rate: 1, updatedAt: Date.now() };
}

function emitMedia(room, by, action) {
  io.to(room.id).emit('media', { media: room.media, by, action, serverNow: Date.now() });
}

function emitQueue(room) {
  io.to(room.id).emit('queue', room.queue);
}

function pushChat(room, msg) {
  room.chat.push(msg);
  if (room.chat.length > 100) room.chat.shift();
  io.to(room.id).emit('chat', msg);
}

function sys(room, text) {
  pushChat(room, { id: crypto.randomUUID(), system: true, text, ts: Date.now() });
}

function next(room, by) {
  if (room.queue.length) {
    setMedia(room, room.queue.shift());
    emitMedia(room, by, 'load');
    emitQueue(room);
  } else {
    const m = room.media;
    m.position = curPos(m);
    m.playing = false;
    m.updatedAt = Date.now();
    emitMedia(room, by, 'pause');
  }
}

async function ytMeta(id) {
  try {
    const url = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id);
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const j = await r.json();
    return { title: j.title, channel: j.author_name };
  } catch {
    return null;
  }
}

async function normalizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.kind === 'youtube') {
    const id = String(item.videoId || '');
    if (!/^[\w-]{11}$/.test(id)) return null;
    const meta = item.title ? { title: String(item.title), channel: String(item.channel || '') } : await ytMeta(id);
    return {
      kind: 'youtube',
      videoId: id,
      title: (meta?.title || 'YouTube video').slice(0, 200),
      channel: (meta?.channel || '').slice(0, 100),
      thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    };
  }
  if (item.kind === 'url') {
    let u;
    try {
      u = new URL(String(item.url));
    } catch {
      return null;
    }
    if (!/^https?:$/.test(u.protocol)) return null;
    const name = decodeURIComponent(u.pathname.split('/').pop() || '') || u.hostname;
    return { kind: 'url', url: u.href, title: String(item.title || name).slice(0, 200) };
  }
  if (item.kind === 'file') {
    const fileName = String(item.fileName || 'video').slice(0, 200);
    return { kind: 'file', fileName, fileSize: Math.max(0, Number(item.fileSize) || 0), title: fileName };
  }
  return null;
}

const roomMeta = (r) => ({ name: r.name, private: r.private, chat: r.chatOn, reactions: r.reactionsOn });

function publicUser(u) {
  return { id: u.id, name: u.name, mic: u.mic, cam: u.cam, streams: u.streams, lowData: u.lowData };
}

/* ---------------- Sockets ---------------- */
io.on('connection', (socket) => {
  let room = null;
  const hits = [];
  const me = () => room && room.users.get(socket.id);
  const canControl = () => !!room && (!room.hostOnly || socket.id === room.hostId);
  const limited = (max = 8, win = 3000) => {
    const now = Date.now();
    while (hits.length && now - hits[0] > win) hits.shift();
    hits.push(now);
    return hits.length > max;
  };

  socket.on('time', (cb) => typeof cb === 'function' && cb(Date.now()));

  socket.on('join', ({ roomId, name, key } = {}, cb) => {
    if (typeof cb !== 'function') cb = () => {};
    if (room) return cb({ error: 'Already joined' });
    roomId = String(roomId || '').toLowerCase();
    if (!ROOM_RE.test(roomId)) return cb({ error: 'Room ka link galat hai' });
    const r = rooms.get(roomId) || makeRoom(roomId);
    if (r.private && key !== r.key) return cb({ error: 'Ye private room hai – sirf invite link se join ho sakta hai.' });
    if (r.users.size >= MAX_USERS) return cb({ error: `Room full hai (max ${MAX_USERS} log)` });
    rooms.set(roomId, r);
    if (r.cleanup) {
      clearTimeout(r.cleanup);
      r.cleanup = null;
    }
    room = r;
    const user = { id: socket.id, name: cleanName(name), mic: false, cam: false, streams: {}, lowData: false };
    room.users.set(socket.id, user);
    if (!room.hostId || !room.users.has(room.hostId)) room.hostId = socket.id;
    socket.join(roomId);
    cb({
      you: socket.id,
      users: [...room.users.values()].map(publicUser),
      hostId: room.hostId,
      hostOnly: room.hostOnly,
      media: room.media,
      queue: room.queue,
      chat: room.chat.slice(-60),
      live: room.live,
      meta: roomMeta(room),
      key: room.key,
      reacts: room.reacts.slice(-40),
      serverNow: Date.now(),
    });
    socket.to(roomId).emit('user-joined', publicUser(user));
    sys(room, `${user.name} joined`);
  });

  socket.on('user:update', (u = {}) => {
    const self = me();
    if (!self) return;
    if (typeof u.mic === 'boolean') self.mic = u.mic;
    if (typeof u.cam === 'boolean') self.cam = u.cam;
    if (typeof u.lowData === 'boolean') self.lowData = u.lowData;
    if (u.streams && typeof u.streams === 'object') {
      const s = {};
      for (const k of ['cam', 'screen', 'file']) if (typeof u.streams[k] === 'string') s[k] = u.streams[k].slice(0, 100);
      self.streams = s;
    }
    io.to(room.id).emit('user-updated', publicUser(self));
  });

  socket.on('signal', ({ to, data } = {}) => {
    if (!room || !room.users.has(to) || !data) return;
    io.to(to).emit('signal', { from: socket.id, data });
  });

  socket.on('media:load', async (item) => {
    if (!room || !canControl() || limited()) return;
    const it = await normalizeItem(item);
    if (!it || !room) return;
    setMedia(room, it);
    emitMedia(room, me()?.name, 'load');
  });

  socket.on('media:ctl', ({ action, position, rate } = {}) => {
    if (!room || !canControl() || limited(20)) return;
    const m = room.media;
    if (m.kind === 'none') return;
    const p = Number.isFinite(position) ? Math.max(0, position) : curPos(m);
    if (action === 'play') {
      m.position = p;
      m.playing = true;
      m.ended = false;
    } else if (action === 'pause') {
      m.position = p;
      m.playing = false;
    } else if (action === 'seek') {
      m.position = p;
      m.ended = false;
    } else if (action === 'rate') {
      m.position = curPos(m);
      m.rate = clamp(Number(rate) || 1, 0.25, 2);
    } else return;
    m.updatedAt = Date.now();
    emitMedia(room, me()?.name, action);
  });

  socket.on('media:ended', ({ seq } = {}) => {
    if (!room) return;
    const m = room.media;
    if (m.seq !== seq || m.ended) return;
    m.ended = true;
    next(room);
  });

  socket.on('media:next', () => {
    if (!room || !canControl() || limited()) return;
    next(room, me()?.name);
  });

  socket.on('queue:add', async (item) => {
    if (!room || !canControl() || limited()) return;
    const it = await normalizeItem(item);
    if (!it || !room || it.kind === 'file') return;
    if (room.queue.length >= 100) return;
    room.queue.push({ ...it, qid: crypto.randomUUID(), by: me()?.name });
    if (room.media.kind === 'none') {
      setMedia(room, room.queue.shift());
      emitMedia(room, me()?.name, 'load');
    }
    emitQueue(room);
  });

  socket.on('queue:remove', (qid) => {
    if (!room || !canControl()) return;
    room.queue = room.queue.filter((q) => q.qid !== qid);
    emitQueue(room);
  });

  socket.on('queue:play', (qid) => {
    if (!room || !canControl()) return;
    const i = room.queue.findIndex((q) => q.qid === qid);
    if (i < 0) return;
    const [it] = room.queue.splice(i, 1);
    setMedia(room, it);
    emitMedia(room, me()?.name, 'load');
    emitQueue(room);
  });

  socket.on('live:start', ({ kind, label } = {}) => {
    if (!room) return;
    if (room.live && room.live.from !== socket.id && !canControl()) return;
    room.live = { from: socket.id, kind: kind === 'file' ? 'file' : 'screen', label: String(label || '').slice(0, 120) };
    const m = room.media;
    if (m.playing) {
      m.position = curPos(m);
      m.playing = false;
      m.updatedAt = Date.now();
      emitMedia(room, me()?.name, 'pause');
    }
    io.to(room.id).emit('live', room.live);
  });

  socket.on('live:stop', () => {
    if (!room || room.live?.from !== socket.id) return;
    room.live = null;
    io.to(room.id).emit('live', null);
  });

  socket.on('chat', (text) => {
    const self = me();
    if (!self || limited(6) || !room.chatOn) return;
    text = String(text || '').trim().slice(0, 500);
    if (!text) return;
    pushChat(room, { id: crypto.randomUUID(), from: socket.id, name: self.name, text, ts: Date.now() });
  });

  const REACTS = new Set(['❤️', '😂', '😮', '😢', '🔥', '👏', '🎉', '😍', '👍', '💯']);
  socket.on('react', (emoji) => {
    const self = me();
    if (!self || !REACTS.has(emoji) || limited(12) || !room.reactionsOn) return;
    const r = { emoji, name: self.name, from: socket.id, ts: Date.now() };
    room.reacts.push(r);
    if (room.reacts.length > 60) room.reacts.shift();
    io.to(room.id).emit('react', r);
  });

  socket.on('host:set', ({ hostOnly } = {}) => {
    if (!room || socket.id !== room.hostId) return;
    room.hostOnly = !!hostOnly;
    io.to(room.id).emit('host', { hostId: room.hostId, hostOnly: room.hostOnly });
  });

  socket.on('room:settings', (s = {}) => {
    if (!room || socket.id !== room.hostId) return;
    if (typeof s.name === 'string' && s.name.trim()) room.name = s.name.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (typeof s.chat === 'boolean') room.chatOn = s.chat;
    if (typeof s.reactions === 'boolean') room.reactionsOn = s.reactions;
    io.to(room.id).emit('meta', roomMeta(room));
  });

  socket.on('host:transfer', (id) => {
    if (!room || socket.id !== room.hostId || !room.users.has(id)) return;
    room.hostId = id;
    io.to(room.id).emit('host', { hostId: room.hostId, hostOnly: room.hostOnly });
    sys(room, `${room.users.get(id).name} ab host hain`);
  });

  socket.on('disconnect', () => {
    if (!room) return;
    const r = room;
    const self = r.users.get(socket.id);
    r.users.delete(socket.id);
    room = null;
    socket.to(r.id).emit('user-left', socket.id);
    if (r.live?.from === socket.id) {
      r.live = null;
      io.to(r.id).emit('live', null);
    }
    if (r.hostId === socket.id) {
      r.hostId = r.users.keys().next().value || null;
      io.to(r.id).emit('host', { hostId: r.hostId, hostOnly: r.hostOnly });
    }
    if (self) sys(r, `${self.name} left`);
    if (r.users.size === 0) {
      // keep the room 10 minutes so a refresh / short drop doesn't lose the queue
      r.cleanup = setTimeout(() => {
        if (r.users.size === 0) rooms.delete(r.id);
      }, 10 * 60 * 1000);
    }
  });
});

server.listen(PORT, () => console.log(`Hoomie running on http://localhost:${PORT}`));
