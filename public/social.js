// Hoomie social client: one profile button (photo or initial), Profile sheet (photo, name, @username,
// plan, sign-in), friends (add by @username, requests, list), invites to a room, and invite pop-ups.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const L = (k, d) => { try { const v = localStorage.getItem('hoomie.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const S = (k, v) => { try { localStorage.setItem('hoomie.' + k, JSON.stringify(v)); } catch {} };
  const toast = (t) => (window.HM?.toast || window.hoomieToast || console.log)(t);
  const api = (u, b) => window.HW.api(u, b);
  const get = async (u) => { await window.HW.ensure(); const r = await fetch(u, { headers: window.HW.headers() }); return r.json().catch(() => ({})); };
  const inRoom = /^\/r\//.test(location.pathname);
  const roomId = inRoom ? location.pathname.split('/')[2] : null;
  const COLORS = ['#f0203a', '#ff7a1a', '#ffc24b', '#2fbf71', '#21a0f6', '#8a5cf6', '#e0479e'];
  const colorOf = (n) => COLORS[[...String(n || '?')].reduce((h, c) => h + c.charCodeAt(0), 0) % COLORS.length];
  const initial = (n) => ((n || '?').trim()[0] || '?').toUpperCase();

  let data = null;              // last /api/social answer
  const subs = new Set();
  let seenInvites = new Set(L('seenInvites', []));

  function avatar(p, size = 40) {
    const name = p?.name || L('name', '') || '?';
    return p?.pic
      ? `<span class="sav" style="width:${size}px;height:${size}px"><img src="${esc(p.pic)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('b'),{textContent:'${esc(initial(name))}'}))"></span>`
      : `<span class="sav" style="width:${size}px;height:${size}px;background:${colorOf(name)}"><b>${esc(initial(name))}</b></span>`;
  }

  async function load() {
    try {
      const j = await get('/api/social');
      if (!j || j.error) return data;
      data = j;
      S('pic', j.me.pic || null);
      // first time: copy the name typed on the start screen to the profile, so friends see it
      if (!j.me.name && L('name', '')) api('/api/profile', { name: L('name', '') }).then((r) => { if (r.me) { data.me = r.me; paint(); } }).catch(() => {});
      else if (j.me.name && j.me.name !== L('name', '')) S('name', j.me.name);
      paint();
      showInvites();
      subs.forEach((f) => { try { f(data); } catch {} });
    } catch {}
    return data;
  }

  /* ---------- the one profile button (home header) ---------- */
  function paint() {
    const b = $('#meBtn');
    if (!b) return;
    const me = { ...(data?.me || {}), name: data?.me?.name || L('name', '') };
    const badge = (data?.reqIn?.length || 0) + (data?.notifs || []).filter((n) => !n.read && n.type === 'faccept').length;
    b.classList.add('profbtn');
    b.classList.toggle('pro', !!window.HW?.me?.pro);
    b.title = 'Profile & friends';
    b.setAttribute('aria-label', 'Profile and friends');
    b.innerHTML = avatar(me, 38) + (window.HW?.me?.pro ? '<i class="pcrown">👑</i>' : '') + (badge ? `<i class="pbadge">${badge > 9 ? '9+' : badge}</i>` : '');
  }

  /* ---------- profile sheet ---------- */
  function sheet(cls, html) {
    document.querySelector('.' + cls)?.remove();
    const el = document.createElement('div');
    el.className = 'walletsheet socsheet ' + cls;
    el.innerHTML = `<div class="wsbg"></div><div class="wscard"><div class="wsgrab"></div>${html}</div>`;
    document.body.appendChild(el);
    el.querySelector('.wsbg').onclick = () => el.remove();
    return el;
  }

  async function openProfile(tab) {
    if (!data) await load();
    const me = data?.me || {};
    const W = window.HW?.me || {};
    const el = sheet('profsheet', `
      <div class="ptabs"><button data-t="me" class="on">Profile</button><button data-t="friends">Friends${data?.reqIn?.length ? ` <i class="dot">${data.reqIn.length}</i>` : ''}</button></div>
      <section data-p="me">
        <div class="pphoto">
          <label class="pphotobtn" title="Change photo">${avatar({ ...me, name: me.name || L('name', '') }, 96)}<span class="pcam">📷</span><input type="file" accept="image/*" id="pFile" hidden></label>
          ${me.pic ? '<button type="button" class="linkbtn small" id="pDelPic">Remove photo</button>' : '<small class="muted">Tap to add a photo</small>'}
        </div>
        <label class="pfield"><span>Name</span><input id="pName" maxlength="24" value="${esc(me.name || L('name', ''))}" placeholder="Your name"></label>
        <label class="pfield"><span>Username</span><div class="unamebox"><b>@</b><input id="pUname" maxlength="20" value="${esc(me.uname)}" placeholder="pick a username" autocapitalize="off" autocomplete="off" spellcheck="false"></div><small id="pUnameMsg" class="muted">Friends add you with this</small></label>
        <button class="primary big block" id="pSave">Save</button>
        <div class="proline ${W.pro ? 'on' : ''}">${W.pro
          ? `<span class="crown">👑</span><div><b>Hoomie Pro</b><small>Active till ${new Date(W.proUntil).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</small></div>`
          : `<div><b>Free plan</b><small>1 room a day · 2 people · ads</small></div><button class="primary" id="pPro">Get Pro · ₹${W.plan?.proPrice ?? 69}</button>`}</div>
        <button class="ghost-btn block" id="pAcct">${me.google ? '✓ Signed in with Google' : 'Sign in with Google (keep your account)'}</button>
      </section>
      <section data-p="friends" hidden>
        <form class="addfriend" id="pAdd" autocomplete="off"><div class="unamebox"><b>@</b><input id="pAddIn" placeholder="friend’s username" autocapitalize="off" spellcheck="false"></div><button class="primary">Add</button></form>
        ${me.uname ? `<small class="muted block">Your username: <b>@${esc(me.uname)}</b> – share it with friends</small>` : '<small class="muted block">Pick your own @username in Profile first</small>'}
        <div id="pReqs"></div>
        <h4 class="psub">Friends</h4>
        <div id="pFriends"></div>
      </section>`);
    const tabs = el.querySelectorAll('.ptabs button');
    const showTab = (t) => { tabs.forEach((b) => b.classList.toggle('on', b.dataset.t === t)); el.querySelectorAll('section[data-p]').forEach((s) => (s.hidden = s.dataset.p !== t)); };
    tabs.forEach((b) => (b.onclick = () => showTab(b.dataset.t)));
    if (tab) showTab(tab);

    // photo
    $('#pFile', el).onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const pic = await squareJpeg(f, 256);
        const r = await api('/api/profile', { pic });
        if (r.error) return toast(r.error);
        data.me = r.me; S('pic', r.me.pic); paint(); toast('Photo updated ✓'); openProfile();
      } catch { toast('Could not use this photo – try another'); }
    };
    $('#pDelPic', el)?.addEventListener('click', async () => { const r = await api('/api/profile', { pic: null }); if (r.me) { data.me = r.me; S('pic', null); paint(); openProfile(); } });

    // username availability as you type
    let t = 0;
    const msg = $('#pUnameMsg', el);
    $('#pUname', el).oninput = (e) => {
      const v = e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, '');
      clearTimeout(t);
      if (!v || v === me.uname) { msg.textContent = 'Friends add you with this'; msg.className = 'muted'; return; }
      t = setTimeout(async () => { const r = await get('/api/username/check?u=' + encodeURIComponent(v)); msg.textContent = r.ok ? `@${v} is free ✓` : r.error; msg.className = r.ok ? 'ok' : 'bad'; }, 350);
    };
    $('#pSave', el).onclick = async () => {
      const name = $('#pName', el).value.trim(), uname = $('#pUname', el).value.trim();
      if (!name) return toast('Type your name');
      const r = await api('/api/profile', { name, ...(uname ? { uname } : {}) });
      if (r.error) { msg.textContent = r.error; msg.className = 'bad'; return; }
      data.me = r.me; S('name', name); paint(); toast('Profile saved ✓');
      document.dispatchEvent(new CustomEvent('hoomie:profile', { detail: r.me }));
      el.remove();
    };
    $('#pPro', el)?.addEventListener('click', () => { el.remove(); window.HW.openPro(); });
    $('#pAcct', el).onclick = () => { el.remove(); window.HW.openWallet(); };

    // friends
    $('#pAdd', el).onsubmit = async (e) => {
      e.preventDefault();
      const u = $('#pAddIn', el).value.trim().replace(/^@/, '');
      if (!u) return;
      const r = await api('/api/friends/request', { uname: u });
      if (r.error) { toast(r.error); if (r.needUname) showTab('me'); return; }
      toast(r.msg || 'Request sent'); $('#pAddIn', el).value = '';
      await load(); renderFriends(el);
    };
    renderFriends(el);
    if (data?.notifs?.some((n) => !n.read)) api('/api/notifs/read').then(() => { data.notifs.forEach((n) => (n.read = true)); paint(); }).catch(() => {});
  }

  function renderFriends(el) {
    const reqs = $('#pReqs', el), list = $('#pFriends', el);
    if (!reqs || !list) return;
    reqs.innerHTML = (data?.reqIn || []).length ? '<h4 class="psub">Friend requests</h4>' + data.reqIn.map((p) => `
      <div class="frow" data-id="${esc(p.id)}">${avatar(p, 40)}<div class="fmeta"><b>${esc(p.name)}</b><small>@${esc(p.uname)}</small></div>
      <button class="primary small" data-act="yes">Accept</button><button class="ghost-btn small" data-act="no">✕</button></div>`).join('') : '';
    const out = (data?.reqOut || []).map((p) => `<div class="frow pending">${avatar(p, 34)}<div class="fmeta"><b>${esc(p.name)}</b><small>@${esc(p.uname)} · request sent</small></div></div>`).join('');
    list.innerHTML = (data?.friends || []).length
      ? data.friends.map((p) => `<div class="frow" data-id="${esc(p.id)}">${avatar(p, 40)}<div class="fmeta"><b>${esc(p.name)}</b><small>@${esc(p.uname)}</small></div>
          <button class="primary small" data-act="watch">${inRoom ? 'Invite' : 'Watch'}</button><button class="ghost-btn small" data-act="del" title="Remove friend">⋯</button></div>`).join('') + out
      : out + '<p class="muted small empty">No friends yet – add someone by their @username.</p>';
    el.querySelectorAll('.frow[data-id] button').forEach((b) => (b.onclick = async () => {
      const id = b.closest('.frow').dataset.id, act = b.dataset.act;
      if (act === 'yes' || act === 'no') { await api('/api/friends/respond', { id, accept: act === 'yes' }); if (act === 'yes') toast('You are friends now 🎉'); }
      else if (act === 'del') { const p = data.friends.find((x) => x.id === id); if (!confirm(`Remove ${p?.name || 'this friend'} from friends?`)) return; await api('/api/friends/remove', { id }); }
      else if (act === 'watch') return watchWith(id, b);
      await load(); renderFriends(el);
    }));
  }

  // Watch with a friend: in a room → invite; at home → start a room and invite them to it
  async function watchWith(id, btn) {
    btn.disabled = true;
    try {
      if (inRoom) { const r = await api('/api/friends/invite', { id, roomId }); toast(r.error || r.msg || 'Invite sent'); return; }
      const f = data.friends.find((x) => x.id === id);
      const r = await api('/api/rooms', { name: `${(data.me.name || L('name', 'Me')).split(' ')[0]} & ${(f?.name || 'Friend').split(' ')[0]}` });
      if (r.error) { if (r.needPro) window.HW.openPro(r.error); else toast(r.error); return; }
      await api('/api/friends/invite', { id, roomId: r.id });
      location.href = '/r/' + r.id + (r.key ? '?k=' + r.key : '');
    } finally { btn.disabled = false; }
  }

  /* ---------- invites arriving ---------- */
  function showInvites() {
    const inv = (data?.notifs || []).filter((n) => n.type === 'invite' && !seenInvites.has(n.id) && Date.now() - n.ts < 30 * 60000 && n.roomId !== roomId);
    if (!inv.length) return;
    const n = inv[0];
    inv.forEach((x) => seenInvites.add(x.id));
    seenInvites = new Set([...seenInvites].slice(-60)); S('seenInvites', [...seenInvites]);
    document.querySelector('.invpop')?.remove();
    const el = document.createElement('div');
    el.className = 'invpop';
    el.innerHTML = `${avatar(n.from, 42)}<div class="fmeta"><b>${esc(n.from?.name)} invited you</b><small>${esc(n.roomName || 'to watch together')}</small></div><button class="primary small">Join</button><button class="ghost-btn small" aria-label="Close">✕</button>`;
    document.body.appendChild(el);
    const [join, close] = el.querySelectorAll('button');
    join.onclick = () => { location.href = '/r/' + n.roomId + (n.key ? '?k=' + n.key : ''); };
    close.onclick = () => el.remove();
    setTimeout(() => el.remove(), 45000);
  }

  /* ---------- in a room: friends list inside the Invite sheet ---------- */
  function roomInviteList() {
    const sheetEl = $('#inviteSheet .sheet');
    if (!sheetEl) return;
    let box = $('#friendInvite');
    if (!box) { box = document.createElement('div'); box.id = 'friendInvite'; sheetEl.querySelector('.codebox')?.before(box); }
    const fr = data?.friends || [];
    box.innerHTML = fr.length
      ? `<h4 class="psub">Invite friends</h4><div class="finv">${fr.map((p) => `<button class="fchip" data-id="${esc(p.id)}">${avatar(p, 44)}<span>${esc(p.name.split(' ')[0])}</span></button>`).join('')}</div>`
      : `<button class="ghost-btn small block" id="fiAdd">＋ Add friends by @username</button>`;
    box.querySelectorAll('.fchip').forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      const r = await api('/api/friends/invite', { id: b.dataset.id, roomId });
      toast(r.error || '✓ Invite sent to ' + b.querySelector('span').textContent);
      b.classList.add('sent');
    }));
    $('#fiAdd')?.addEventListener('click', () => openProfile('friends'));
  }

  /* ---------- photo → small square JPEG ---------- */
  function squareJpeg(file, size) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(img.width, img.height), c = document.createElement('canvas');
        c.width = c.height = size;
        c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
        URL.revokeObjectURL(img.src);
        res(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = rej;
      img.src = URL.createObjectURL(file);
    });
  }

  window.HS = { load, openProfile, avatar, onChange: (f) => subs.add(f), get data() { return data; } };

  const boot = () => {
    const b = $('#meBtn');
    if (b) { b.onclick = () => openProfile(); paint(); }
    window.HW?.onChange?.(paint);
    load().then(() => { if (inRoom) roomInviteList(); });
    subs.add(() => inRoom && roomInviteList());
    setInterval(() => { if (!document.hidden) load(); }, 25000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
