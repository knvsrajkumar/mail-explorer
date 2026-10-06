/* ════════════════════════════════════════════════════
   SHELL — loaded first on every page: navigation, who is signed in, permissions, theme, dialogs, toasts.
   It only loads the code of a console the signed-in person may use (the server refuses to send app.js /
   admin.js to anyone else). The "Postman" console is the Mail Explorer.
════════════════════════════════════════════════════ */
const esc = s => s == null ? '' : String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtTime = s => { if (!s) return '—'; const d = new Date(String(s).replace(' ', 'T') + 'Z'); return isNaN(d) ? String(s) : d.toLocaleString(); };   // the database stores UTC
function timeAgo(s) {
  if (!s) return 'Never';
  const d = new Date(String(s).replace(' ', 'T') + 'Z'), sec = Math.round((Date.now() - d) / 1000);
  if (isNaN(sec)) return String(s);
  if (sec < 45) return 'just now';
  if (sec < 3600) return Math.round(sec / 60) + ' min ago';
  if (sec < 86400) return Math.round(sec / 3600) + ' h ago';
  if (sec < 86400 * 30) return Math.round(sec / 86400) + ' d ago';
  return d.toLocaleDateString();
}
function avatarHtml(text, size) {
  const t = (text || '?').trim(), parts = t.split(/[\s@._-]+/).filter(Boolean);
  const initials = ((parts[0] || '?')[0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  let h = 0; for (const c of t) h = (h * 31 + c.charCodeAt(0)) % 360;
  const sz = size ? `;width:${size}px;height:${size}px;font-size:${Math.round(size * .4)}px` : '';
  return `<span class="avatar" style="background:hsl(${h},55%,48%)${sz}">${esc(initials)}</span>`;
}

/* ── theme (remembered in this browser) ── */
function applyTheme(theme) {
  const btn = document.getElementById('themeToggleBtn');
  if (theme === 'dark') { document.documentElement.setAttribute('data-theme', 'dark'); if (btn) btn.textContent = '☀️'; }
  else { document.documentElement.removeAttribute('data-theme'); if (btn) btn.textContent = '🌙'; }
}
function toggleDarkMode() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('mailExplorerTheme', next); } catch (e) {}
  applyTheme(next);
}
(function initTheme() { let saved = 'light'; try { saved = localStorage.getItem('mailExplorerTheme') || 'light'; } catch (e) {} applyTheme(saved); })();

/* ── toasts ── */
function showToast(message, type) {
  type = type || 'info';
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast toast-' + type;
  toast.textContent = message;
  toast.title = 'Click to read the full message';
  toast.onclick = () => openToastDetailModal(message, type);
  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 4500);
}
function openToastDetailModal(message, type) {
  const titles = { error: '⚠️ Error Details', success: '✅ Success', info: 'ℹ️ Notice' };
  document.getElementById('toastDetailTitle').textContent = titles[type] || titles.info;
  document.getElementById('toastDetailBody').textContent = message;
  document.getElementById('toastDetailModalOverlay').style.display = 'flex';
}
function closeToastDetailModal() { document.getElementById('toastDetailModalOverlay').style.display = 'none'; }

/* ── talking to our own server: returns the answer, or throws an Error with the server's message ── */
async function api(path, opts) {
  opts = opts || {};
  const hasBody = opts.body !== undefined;
  const r = await fetch(path, { method: opts.method || (hasBody ? 'POST' : 'GET'), headers: hasBody ? { 'Content-Type': 'application/json' } : {}, body: hasBody ? JSON.stringify(opts.body) : undefined });
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
  let data = {}; try { data = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error((data && data.error) || `Request failed (HTTP ${r.status})`);
  return data || {};
}
function auditLog(action, detail) {                          // events worth keeping in the activity log (names / ids only — never secrets)
  fetch('/api/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, detail }) })
    .then(r => { if (r.status === 401) location.href = '/login'; }).catch(() => {});
}
async function signOut() { try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (e) {} location.href = '/login'; }
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); showToast(okMsg || 'Copied', 'success'); }
  catch (e) { showToast('Could not copy — select the text and copy it manually.', 'error'); }
}

/* ── dialogs ──  buttons: [{ label, cls, onClick(d) }]  — a button without onClick just closes; onClick returning false keeps it open */
function openDialog(o) {
  const ov = document.createElement('div');
  ov.className = 'modal-overlay dlg'; ov.style.display = 'flex'; ov.style.zIndex = 650;
  ov.innerHTML = `<div class="modal-box" style="width:${o.width || 520}px">
      <div class="modal-header"><h3>${esc(o.title)}</h3><button class="modal-close" type="button" aria-label="Close">✕</button></div>
      <div class="modal-body">${o.html || ''}</div><div class="dlg-err" hidden></div><div class="dlg-foot"></div></div>`;
  document.body.appendChild(ov);
  const onKey = e => { if (e.key === 'Escape' && [...document.querySelectorAll('.modal-overlay.dlg')].pop() === ov) { e.stopPropagation(); d.close(); } };
  const d = {
    el: ov,
    close() { document.removeEventListener('keydown', onKey, true); if (ov.parentNode) { ov.remove(); if (o.onClose) o.onClose(); } },
    error(msg) { const e = ov.querySelector('.dlg-err'); e.textContent = msg || ''; e.hidden = !msg; },
    busy(b) { ov.querySelectorAll('.dlg-foot button').forEach(x => { x.disabled = !!b; }); }
  };
  document.addEventListener('keydown', onKey, true);
  ov.querySelector('.modal-close').onclick = () => d.close();
  ov.addEventListener('mousedown', e => { if (e.target === ov) d.close(); });
  const foot = ov.querySelector('.dlg-foot');
  (o.buttons || [{ label: 'OK', cls: 'primary' }]).forEach(b => {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'btn ' + (b.cls || ''); el.textContent = b.label;
    el.onclick = async () => { if (!b.onClick) return d.close(); const keep = await b.onClick(d); if (keep !== false) d.close(); };
    foot.appendChild(el);
  });
  if (o.onMount) o.onMount(d);
  const first = ov.querySelector('.modal-body input:not([type=checkbox]):not([type=radio]):not([disabled]), .modal-body textarea');
  if (first) setTimeout(() => { if (!ov.contains(document.activeElement)) first.focus(); }, 30);   // never steal focus from a field already being typed in
  return d;
}
function confirmDialog(o) {
  return new Promise(resolve => {
    const text = (o.title || '') + ' ' + (o.message || '');
    const danger = o.danger != null ? o.danger : /delet|permanent/i.test(text);
    openDialog({ title: o.title || 'Are you sure?', width: 440, html: `<div class="dlg-text">${o.message || ''}</div>`,
      onClose: () => resolve(false),
      buttons: [{ label: 'Cancel', onClick: () => { resolve(false); } },
                { label: o.confirm || o.confirmText || 'Confirm', cls: danger ? 'danger' : 'primary', onClick: () => { resolve(true); } }] });
  });
}

/* ── who is signed in, permissions and navigation ── */
let ME = null;
const can = k => !!(ME && Array.isArray(ME.permissions) && ME.permissions.includes(k));
const VIEWS = { postman: { id: 'view-mail', label: '📮 Postman' }, admin: { id: 'view-admin', label: '🛡️ Admin console' } };
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = src; s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load ' + src)); document.body.appendChild(s);
  });
}

function renderHeader(allowed) {
  document.getElementById('mainNav').innerHTML = allowed.map(v => `<button class="nav-pill" data-view="${v}" onclick="showView('${v}')"${v === 'postman' ? ' title="Mail Explorer — Outlook &amp; Gmail"' : ''}>${VIEWS[v].label}</button>`).join('');
  const roleLabel = ME.isOwner ? '👑 Owner' : ME.role === 'admin' ? 'Admin' : 'User';
  const box = document.getElementById('userMenu');
  box.innerHTML = `
    <button class="user-chip" id="ucBtn" type="button" aria-haspopup="true">${avatarHtml(ME.name, 30)}
      <span class="uc-text"><b>${esc((ME.name || '').split(' ')[0])}</b><small>${roleLabel}</small></span><span class="caret">▾</span></button>
    <div class="menu" id="ucMenu" hidden>
      <div class="menu-head"><b>${esc(ME.name)}</b><span>${esc(ME.email)}</span></div>
      <button type="button" data-m="pw">🔑 Change password</button>
      <button type="button" data-m="out">↪ Sign out</button>
    </div>`;
  const menu = document.getElementById('ucMenu');
  document.getElementById('ucBtn').onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  menu.onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; menu.hidden = true; if (b.dataset.m === 'out') signOut(); else changePasswordDialog(); };
  document.addEventListener('click', e => { if (!e.target.closest('#userMenu')) menu.hidden = true; });
}

function changePasswordDialog() {
  openDialog({ title: '🔑 Change password', width: 440,
    html: `<div class="form-grid one"><label class="fld"><span>Current password</span><input id="cpCur" type="password" autocomplete="current-password"></label>
      <label class="fld"><span>New password <em>(8 or more characters)</em></span><input id="cpNew" type="password" autocomplete="new-password"></label>
      <label class="fld"><span>Repeat the new password</span><input id="cpNew2" type="password" autocomplete="new-password"></label></div>
      <p class="hint">Other devices where you are signed in will be signed out. This one stays signed in.</p>`,
    buttons: [{ label: 'Cancel' }, { label: 'Change password', cls: 'primary', onClick: async d => {
      const v = id => d.el.querySelector(id).value;
      if (!v('#cpCur') || !v('#cpNew')) { d.error('Fill in all the fields.'); return false; }
      if (v('#cpNew').length < 8) { d.error('The new password must be at least 8 characters.'); return false; }
      if (v('#cpNew') !== v('#cpNew2')) { d.error('The two new passwords do not match.'); return false; }
      d.busy(true);
      try { await api('/api/auth/change-password', { body: { current: v('#cpCur'), password: v('#cpNew') } }); showToast('Password changed.', 'success'); }
      catch (e) { d.busy(false); d.error(e.message); return false; }
    } }] });
}

function showView(name) {
  if (!VIEWS[name]) return;
  Object.entries(VIEWS).forEach(([k, v]) => { const el = document.getElementById(v.id); if (el) el.style.display = k === name ? '' : 'none'; });
  document.getElementById('view-none').style.display = 'none';
  document.querySelectorAll('#mainNav .nav-pill').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  try { localStorage.setItem('mailExplorerView', name); } catch (e) {}
  if (name === 'admin' && window.AD) AD.open();
}

async function boot() {
  let data;
  try { data = await api('/api/auth/me'); } catch (e) { return; }
  if (!data || !data.user) return;
  ME = data.user;
  const allowed = [];
  if (can('postman.use')) allowed.push('postman');
  if (ME.role === 'admin') allowed.push('admin');
  renderHeader(allowed);
  try {
    if (allowed.includes('postman')) await loadScript('/js/app.js');
    if (allowed.includes('admin')) await loadScript('/js/admin.js');
  } catch (e) { showToast(e.message, 'error'); }
  if (!allowed.length) { document.getElementById('view-none').style.display = ''; return; }
  let saved = null; try { saved = localStorage.getItem('mailExplorerView'); } catch (e) {}
  showView(allowed.includes(saved) ? saved : allowed[0]);
}
boot();