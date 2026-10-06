/* ════════════════════════════════════════════════════════════════════════════
   ADMIN CONSOLE — only sent to admins. What an admin can SEE and DO here depends on the permissions the owner
   ticked for them; the server enforces every rule again, so hiding a button is only about tidiness.
   Only the owner can change roles and permissions, and nobody can change the owner.
   ════════════════════════════════════════════════════════════════════════════ */
window.AD = (() => {
  const S = { built: false, tab: null, catalog: null, users: [], q: '', role: '', status: '', activity: [], aq: '', aAction: '', aHours: '24', overview: null };
  const host = () => document.getElementById('view-admin');
  const body = () => document.getElementById('adBody');

  /* how each recorded action is shown in the activity log */
  const ACT = {
    login: ['ok', 'Signed in'], logout: ['muted', 'Signed out'], login_failed: ['bad', 'Failed sign-in'], signup: ['info', 'Account created'],
    otp_sent: ['muted', 'Code sent'], otp_failed: ['bad', 'Wrong code'], password_reset_self: ['warn', 'Password reset (self)'], password_change: ['info', 'Password changed'],
    user_create: ['info', 'User created'], user_update: ['muted', 'User edited'], user_enable: ['ok', 'User enabled'], user_disable: ['warn', 'User disabled'], user_delete: ['bad', 'User deleted'],
    role_change: ['purple', 'Role changed'], permissions_change: ['purple', 'Permissions changed'], password_reset: ['warn', 'Password reset'], sessions_revoked: ['warn', 'Signed out everywhere'],
    cloud_api: ['info', 'Cloud API call'], token_generate: ['purple', 'Token generated'], clouds_load: ['muted', 'Clouds loaded'], activity_cleared: ['warn', 'Log cleared'], export_csv: ['purple', 'Export CSV'], export_excel: ['purple', 'Export Excel'], open_mailbox: ['warn', 'Opened mailbox'], view_message: ['warn', 'Viewed message'], owner_enforced: ['muted', 'Owner restored']
  };
  const chip = (action) => { const [c, l] = ACT[action] || ['muted', action]; return `<span class="chip ${c}">${esc(l)}</span>`; };

  /* what I may do to a given person (the server re-checks all of this) */
  const iAmOwner = () => !!ME.isOwner;
  const manageable = u => !u.isOwner && (iAmOwner() || u.role === 'user');
  const canEdit = u => u.isOwner ? (iAmOwner() && u.id === ME.id) : (can('users.edit') && manageable(u));
  const canTouch = u => !u.isOwner && can('users.edit') && manageable(u);
  const canDelete = u => !u.isOwner && u.id !== ME.id && can('users.delete') && manageable(u);

  const tabs = () => [
    { id: 'overview', label: '📊 Overview', show: true },
    { id: 'users', label: '👥 Users', show: can('users.view') },
    { id: 'activity', label: '🕘 Activity', show: can('activity.view') }
  ].filter(t => t.show);

  function build() {
    host().innerHTML = `<div class="console">
      <div class="console-head"><div><h2>🛡️ Admin console</h2><p>Manage who can sign in, what they can use, and see what has been happening.</p></div><div class="subtabs" id="adTabs"></div></div>
      <div id="adBody"></div></div>`;
    host().addEventListener('click', onClick);
    host().addEventListener('input', onInput);
    host().addEventListener('change', onInput);
    S.built = true;
  }

  async function open() {
    if (!S.built) build();
    if (!S.catalog) { try { S.catalog = await api('/api/admin/permissions'); } catch (e) { showToast(e.message, 'error'); return; } }
    const t = tabs(); show((t.find(x => x.id === S.tab) || t[0]).id);
  }
  function show(tab) {
    S.tab = tab;
    document.getElementById('adTabs').innerHTML = tabs().map(t => `<button class="subtab ${t.id === tab ? 'active' : ''}" data-act="tab" data-id="${t.id}">${t.label}</button>`).join('');
    ({ overview: loadOverview, users: loadUsers, activity: loadActivity })[tab]();
  }
  const loading = () => { body().innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div>'; };

  /* ───────────────────────── Overview ───────────────────────── */
  async function loadOverview() {
    loading();
    try { S.overview = await api('/api/admin/overview'); } catch (e) { body().innerHTML = `<div class="empty-card"><div style="font-size:38px">🔒</div><h3>Nothing to show yet</h3><p>${esc(e.message)}</p></div>`; return; }
    const o = S.overview, stat = (n, label, cls, icon) => `<div class="stat-card ${cls || ''}"><div class="stat-icon">${icon}</div><div><div class="stat-num">${n}</div><div class="stat-label">${label}</div></div></div>`;
    let cards = '';
    if (o.users) cards += stat(o.users.total, 'People', '', '👥') + stat(o.users.admins, 'Admins', 'purple', '🛡️') + stat(o.users.disabled, 'Disabled', o.users.disabled ? 'warn' : '', '⛔');
    if (o.activity) cards += stat(o.activity.signIns24h, 'Sign-ins · 24 h', 'ok', '✅') + stat(o.activity.failed24h, 'Failed sign-ins · 24 h', o.activity.failed24h ? 'bad' : '', '⚠️') + stat(o.activity.tokens24h, 'Tokens generated · 24 h', '', '🔑') + stat(o.activity.exports24h, 'Exports · 24 h', '', '📤');
    const recent = o.activity ? `<div class="card"><div class="card-title">Recent activity</div>${o.activity.recent.length ? o.activity.recent.map(e => `<div class="feed-row">${avatarHtml(e.email || '?', 28)}<div class="feed-main"><div>${chip(e.action)} <b>${esc(e.email || 'someone not signed in')}</b></div><div class="feed-detail">${esc(e.detail || '')}</div></div><div class="feed-time" title="${esc(fmtTime(e.created_at))}">${esc(timeAgo(e.created_at))}</div></div>`).join('') : '<p class="muted-text">Nothing has happened yet.</p>'}</div>` : '';
    const access = `<div class="card"><div class="card-title">Your access ${ME.isOwner ? '<span class="chip purple">👑 Owner</span>' : ''}</div>
      <p class="muted-text" style="margin:0 0 10px">${ME.isOwner ? 'You are the owner: always an active admin with everything, and nobody can change that.' : ME.full ? 'You have full access, except changing roles and permissions (owner only).' : 'You can do what is ticked below. Ask the owner if you need more.'}</p>
      ${S.catalog.permissions.map(p => `<div class="perm-line ${can(p.key) ? 'on' : 'off'}"><span>${can(p.key) ? '✓' : '–'}</span><div><b>${esc(p.label)}</b><small>${esc(p.help)}</small></div></div>`).join('')}</div>`;
    body().innerHTML = `<div class="stat-grid">${cards}</div><div class="two-col">${recent}${access}</div>`;
  }

  /* ───────────────────────── Users ───────────────────────── */
  async function loadUsers() {
    body().innerHTML = `<div class="toolbar">
        <input class="search" id="adQ" placeholder="🔍  Search name or email…" value="${esc(S.q)}" autocomplete="off">
        <select class="token-select sm" id="adRole"><option value="">All roles</option><option value="admin">Admins</option><option value="user">Users</option></select>
        <select class="token-select sm" id="adStatus"><option value="">Any status</option><option value="active">Active</option><option value="disabled">Disabled</option></select>
        <span class="grow"></span><span class="muted-text" id="adCount"></span>
        <button class="btn" data-act="refresh">🔄 Refresh</button>
        ${can('users.create') ? '<button class="btn primary" data-act="new">＋ New user</button>' : ''}</div>
      <div class="card flush"><div class="tbl-scroll"><table class="grid"><thead><tr><th style="width:300px">Person</th><th style="width:110px">Role</th><th>Access</th><th style="width:100px">Status</th><th style="width:130px">Last sign-in</th><th style="width:190px">Actions</th></tr></thead><tbody id="adUsers"><tr><td colspan="6"><div class="skeleton-card" style="margin:10px"></div></td></tr></tbody></table></div></div>`;
    document.getElementById('adRole').value = S.role; document.getElementById('adStatus').value = S.status;
    await refreshUsers();
  }
  async function refreshUsers() {
    try { S.users = (await api(`/api/admin/users?q=${encodeURIComponent(S.q)}&role=${S.role}&status=${S.status}`)).users; } catch (e) { showToast(e.message, 'error'); return; }
    const tb = document.getElementById('adUsers'); if (!tb) return;
    document.getElementById('adCount').textContent = `${S.users.length} ${S.users.length === 1 ? 'person' : 'people'}`;
    tb.innerHTML = S.users.length ? S.users.map(userRow).join('') : '<tr><td colspan="6"><div class="empty-state">No one matches</div></td></tr>';
  }
  function accessChips(u) {
    if (u.isOwner) return '<span class="chip purple">Full access</span> <span class="chip muted" title="The owner can never be changed">🔒 locked</span>';
    if (u.full) return '<span class="chip purple">Full access</span>';
    const label = k => (S.catalog.permissions.find(p => p.key === k) || { label: k }).label;
    const adminPerms = u.permissions.filter(k => k !== 'postman.use');
    const tool = `<span class="chip ${u.permissions.includes('postman.use') ? 'info' : 'off'}">${u.permissions.includes('postman.use') ? '✓' : '✕'} ${esc(label('postman.use'))}</span>`;
    const extra = u.role === 'admin'
      ? (adminPerms.length ? ` <span class="chip purple" title="${esc(adminPerms.map(label).join(', '))}">${adminPerms.length} admin permission${adminPerms.length === 1 ? '' : 's'}</span>` : ' <span class="chip muted">No admin permissions yet</span>')
      : '';
    return tool + extra;
  }
  function userRow(u) {
    const btn = (act, icon, title, cls) => `<button class="icon-act ${cls || ''}" data-act="${act}" data-id="${u.id}" title="${title}">${icon}</button>`;
    const acts = [];
    if (canEdit(u)) acts.push(btn('edit', '✏️', u.isOwner ? 'Rename' : 'Edit'));
    if (canTouch(u)) { acts.push(btn('reset', '🔑', 'Reset password')); acts.push(btn('signout', '🚪', 'Sign out everywhere')); if (u.id !== ME.id) acts.push(btn('toggle', u.active ? '⛔' : '✅', u.active ? 'Disable' : 'Enable')); }
    if (canDelete(u)) acts.push(btn('delete', '🗑️', 'Delete', 'danger'));
    return `<tr class="${u.active ? '' : 'row-off'}"><td><div class="person">${avatarHtml(u.name || u.email, 34)}<div><b>${esc(u.name)}${u.id === ME.id ? ' <span class="chip muted">you</span>' : ''}</b><small>${esc(u.email)}</small></div></div></td>
      <td><span class="role-pill ${u.role === 'admin' ? 'admin' : 'user'}">${u.isOwner ? '👑 Owner' : u.role === 'admin' ? 'Admin' : 'User'}</span></td>
      <td>${accessChips(u)}</td><td><span class="${u.active ? 'active-badge' : 'inactive-badge'}">${u.active ? 'Active' : 'Disabled'}</span></td>
      <td title="${esc(fmtTime(u.lastLoginAt))}">${esc(timeAgo(u.lastLoginAt))}</td><td class="acts">${acts.join('') || '<span class="muted-text">—</span>'}</td></tr>`;
  }

  /* ── role + permission editor (owner only) ── */
  function PermEditor({ role, full, perms }) {
    const cat = S.catalog.permissions, st = { role, mode: full ? 'full' : 'custom', perms: new Set(perms || S.catalog.userDefaults) };
    const el = document.createElement('div'); el.className = 'pe';
    const group = (name, role2) => { const items = cat.filter(p => p.group === name && p.for.includes(role2)); return items.length ? `<div class="pe-group"><div class="pe-gname">${name}</div>${items.map(p => `<label class="chk"><input type="checkbox" data-k="${p.key}" ${st.perms.has(p.key) ? 'checked' : ''}><span><b>${esc(p.label)}</b><small>${esc(p.help)}</small></span></label>`).join('')}</div>` : ''; };
    function render() {
      const adm = st.role === 'admin';
      el.innerHTML = `<div class="seg" data-pe="role"><button type="button" data-r="user" class="${!adm ? 'on' : ''}">User</button><button type="button" data-r="admin" class="${adm ? 'on' : ''}">Admin</button></div>
        <p class="hint">${adm ? 'Admins can open the Admin console, but only see and do what you allow below.' : 'Regular users can use the tools you allow below. They never see the Admin console.'}</p>
        ${adm ? `<div class="mode"><label class="rad"><input type="radio" name="peMode" value="full" ${st.mode === 'full' ? 'checked' : ''}><span><b>Full access</b><small>Every permission — except changing roles and the owner (owner only)</small></span></label>
          <label class="rad"><input type="radio" name="peMode" value="custom" ${st.mode === 'custom' ? 'checked' : ''}><span><b>Custom</b><small>Only what you tick</small></span></label></div>` : ''}
        ${(adm && st.mode === 'full') ? '<p class="hint ok">Everything is allowed for this admin.</p>' : group('Tools', st.role) + (adm ? group('Admin console', 'admin') : '')}`;
    }
    el.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b && b.dataset.r !== st.role) { st.role = b.dataset.r; if (st.role === 'user') st.mode = 'custom'; render(); } });
    el.addEventListener('change', e => { if (e.target.name === 'peMode') { st.mode = e.target.value; render(); } else if (e.target.dataset.k) { e.target.checked ? st.perms.add(e.target.dataset.k) : st.perms.delete(e.target.dataset.k); } });
    render();
    return { el, get: () => ({ role: st.role, permissions: (st.role === 'admin' && st.mode === 'full') ? '*' : [...st.perms].filter(k => cat.find(p => p.key === k && p.for.includes(st.role))) }) };
  }
  const passwordResult = (title, email, pw) => openDialog({ title, width: 440, buttons: [{ label: 'Done', cls: 'primary' }],
    html: `<p class="dlg-text">One-time password for <b>${esc(email)}</b>. <b>It is shown only now</b> — copy it and pass it on securely. They sign in with it (plus the code we email them) and can change it from their account menu.</p>
      <div class="secret"><code id="pwBox">${esc(pw)}</code><button class="btn sm" id="pwCopy">Copy</button></div>`,
    onMount: d => { d.el.querySelector('#pwCopy').onclick = () => copyText(pw, 'Password copied.'); } });
  const genPassword = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', r = crypto.getRandomValues(new Uint32Array(12)); return [...r].map(n => a[n % a.length]).join(''); };

  function newUserDialog() {
    const domain = ME.email.split('@')[1]; let pe = null;
    openDialog({ title: 'New user', width: iAmOwner() ? 560 : 460,
      html: `<div class="form-grid"><label class="fld"><span>Full name</span><input id="nuName" autocomplete="off"></label>
        <label class="fld"><span>Email</span><input id="nuEmail" placeholder="name@${esc(domain)}" autocomplete="off"></label></div>
        <label class="fld" style="margin-top:12px"><span>Password <em>(leave empty to generate one)</em></span><div class="inline"><input id="nuPw" type="text" autocomplete="off" placeholder="Generated for you"><button class="btn sm" type="button" id="nuGen">Generate</button></div></label>
        ${iAmOwner() ? '<div class="sep"></div><div id="nuPe"></div>' : '<p class="hint">New people start as regular users. Only the owner can make someone an admin.</p>'}`,
      onMount: d => { if (iAmOwner()) { pe = PermEditor({ role: 'user', full: false, perms: S.catalog.userDefaults }); d.el.querySelector('#nuPe').appendChild(pe.el); } d.el.querySelector('#nuGen').onclick = () => { d.el.querySelector('#nuPw').value = genPassword(); }; d.el.querySelector('#nuName').focus(); },
      buttons: [{ label: 'Cancel' }, { label: 'Create user', cls: 'primary', onClick: async d => {
        const q = s => d.el.querySelector(s).value.trim(); const input = { name: q('#nuName'), email: q('#nuEmail') }; const pw = d.el.querySelector('#nuPw').value; if (pw) input.password = pw;
        if (!input.name || !input.email) { d.error('Enter a name and an email.'); return false; }
        if (pe) Object.assign(input, pe.get());
        d.busy(true);
        try { const r = await api('/api/admin/users', { body: input }); showToast(`Created ${r.user.email}.`, 'success'); if (r.generatedPassword) passwordResult('User created', r.user.email, r.generatedPassword); await refreshUsers(); }
        catch (e) { d.busy(false); d.error(e.message); return false; }
      } }] });
  }
  function editUserDialog(u) {
    let pe = null; const owner = iAmOwner() && !u.isOwner;
    openDialog({ title: `Edit ${u.name}`, width: owner ? 560 : 440,
      html: `<label class="fld"><span>Full name</span><input id="euName" value="${esc(u.name)}"></label><p class="hint" style="margin-top:6px">${esc(u.email)}</p>
        ${owner ? '<div class="sep"></div><div id="euPe"></div>' : (u.isOwner ? '<p class="hint">The owner is always an active admin with full access. That cannot be changed.</p>' : '')}`,
      onMount: d => { if (owner) { pe = PermEditor({ role: u.role, full: u.full, perms: u.permissions }); d.el.querySelector('#euPe').appendChild(pe.el); } },
      buttons: [{ label: 'Cancel' }, { label: 'Save changes', cls: 'primary', onClick: async d => {
        const patch = {}; const name = d.el.querySelector('#euName').value.trim(); if (name !== u.name) patch.name = name;
        if (pe) { const g = pe.get(); if (g.role !== u.role || JSON.stringify(g.permissions) !== JSON.stringify(u.full ? '*' : u.permissions)) { patch.role = g.role; patch.permissions = g.permissions; } }
        if (!Object.keys(patch).length) return;
        d.busy(true);
        try { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: patch }); showToast('Saved. The change applies on their next click.', 'success'); await refreshUsers(); }
        catch (e) { d.busy(false); d.error(e.message); return false; }
      } }] });
  }
  function resetDialog(u) {
    openDialog({ title: `Reset password — ${u.name}`, width: 460,
      html: `<p class="dlg-text">They will be signed out everywhere and must use the new password next time.</p>
        <label class="rad"><input type="radio" name="rp" value="gen" checked><span><b>Generate one for me</b><small>A random 12-character password is shown once</small></span></label>
        <label class="rad"><input type="radio" name="rp" value="own"><span><b>I'll type one</b></span></label><input id="rpPw" type="text" placeholder="At least 8 characters" style="display:none;margin-top:8px" autocomplete="off">`,
      onMount: d => { d.el.addEventListener('change', e => { if (e.target.name === 'rp') d.el.querySelector('#rpPw').style.display = e.target.value === 'own' ? '' : 'none'; }); },
      buttons: [{ label: 'Cancel' }, { label: 'Reset password', cls: 'primary', onClick: async d => {
        const own = d.el.querySelector('input[name=rp]:checked').value === 'own', pw = d.el.querySelector('#rpPw').value;
        if (own && pw.length < 8) { d.error('The password must be at least 8 characters.'); return false; }
        d.busy(true);
        try { const r = await api(`/api/admin/users/${u.id}/reset-password`, { body: own ? { password: pw } : {} }); showToast(`Password reset for ${u.email}.`, 'success'); if (r.generatedPassword) passwordResult('Password reset', u.email, r.generatedPassword); }
        catch (e) { d.busy(false); d.error(e.message); return false; }
      } }] });
  }
  async function act(name, id) {
    const u = S.users.find(x => x.id === Number(id)); if (!u) return;
    try {
      if (name === 'edit') return editUserDialog(u);
      if (name === 'reset') return resetDialog(u);
      if (name === 'signout') { if (await confirmDialog({ title: 'Sign out everywhere?', message: `<b>${esc(u.name)}</b> will be signed out of every device.`, confirm: 'Sign them out' })) { await api(`/api/admin/users/${u.id}/revoke-sessions`, { body: {} }); showToast(`${u.email} signed out everywhere.`, 'success'); } return; }
      if (name === 'toggle') {
        if (u.active && !(await confirmDialog({ title: 'Disable this person?', message: `<b>${esc(u.name)}</b> will be signed out immediately and cannot sign in until you enable them again.`, confirm: 'Disable', danger: true }))) return;
        await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }); showToast(`${u.email} ${u.active ? 'disabled' : 'enabled'}.`, 'success'); return refreshUsers();
      }
      if (name === 'delete') {
        if (!(await confirmDialog({ title: 'Delete this person?', message: `This permanently removes <b>${esc(u.name)}</b> (${esc(u.email)}). This cannot be undone.`, confirm: 'Delete permanently', danger: true }))) return;
        await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); showToast(`${u.email} deleted.`, 'success'); return refreshUsers();
      }
    } catch (e) { showToast(e.message, 'error'); }
  }

  /* ───────────────────────── Activity ───────────────────────── */
  async function loadActivity() {
    body().innerHTML = `<div class="toolbar">
        <input class="search" id="aQ" placeholder="🔍  Search person, action or detail…" value="${esc(S.aq)}" autocomplete="off">
        <select class="token-select sm" id="aAction"><option value="">All actions</option>${Object.entries(ACT).map(([k, v]) => `<option value="${k}">${v[1]}</option>`).join('')}</select>
        <select class="token-select sm" id="aHours"><option value="1">Last hour</option><option value="24">Last 24 hours</option><option value="168">Last 7 days</option><option value="720">Last 30 days</option><option value="">All time</option></select>
        <span class="grow"></span><span class="muted-text" id="aCount"></span>
        <button class="btn" data-act="refresh">🔄 Refresh</button><button class="btn" data-act="export">⬇ Export CSV</button>${ME.isOwner ? '<button class="btn" data-act="clear" title="Owner only">🧹 Clear log</button>' : ''}</div>
      <div class="card flush"><div class="tbl-scroll"><table class="grid"><thead><tr><th style="width:170px">Time</th><th style="width:250px">Person</th><th style="width:190px">Action</th><th>Detail</th><th style="width:120px">IP</th></tr></thead><tbody id="aRows"><tr><td colspan="5"><div class="skeleton-card" style="margin:10px"></div></td></tr></tbody></table></div></div>`;
    document.getElementById('aAction').value = S.aAction; document.getElementById('aHours').value = S.aHours;
    await refreshActivity();
  }
  async function refreshActivity() {
    try { S.activity = (await api(`/api/admin/activity?limit=500&q=${encodeURIComponent(S.aq)}&action=${S.aAction}&hours=${S.aHours}`)).entries; } catch (e) { showToast(e.message, 'error'); return; }
    const tb = document.getElementById('aRows'); if (!tb) return;
    document.getElementById('aCount').textContent = `${S.activity.length}${S.activity.length >= 500 ? '+' : ''} entries`;
    tb.innerHTML = S.activity.length ? S.activity.map(e => `<tr><td style="white-space:nowrap;font-size:12px" title="${esc(fmtTime(e.created_at))}">${esc(timeAgo(e.created_at))} <small class="muted-text">· ${esc(fmtTime(e.created_at).split(',')[1] || '')}</small></td>
        <td class="wrap"><div class="person">${avatarHtml(e.email || '?', 26)}<span>${esc(e.email || '—')}</span></div></td><td>${chip(e.action)}</td><td class="wrap detail">${esc(e.detail || '')}</td><td style="font-size:12px">${esc(e.ip || '')}</td></tr>`).join('')
      : '<tr><td colspan="5"><div class="empty-state">Nothing matches</div></td></tr>';
  }
  function exportActivity() {
    const rows = [['Time (UTC)', 'Person', 'Action', 'Detail', 'IP'], ...S.activity.map(e => [e.created_at, e.email || '', e.action, e.detail || '', e.ip || ''])];
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'activity-log.csv'; a.click();
    showToast(`Exported ${S.activity.length} entries.`, 'success');
  }

  function clearActivityDialog() {
    openDialog({ title: '🧹 Clear the activity log', width: 460,
      html: `<p class="dlg-text">This <b>permanently deletes</b> entries from the activity log and cannot be undone. The clearing itself is recorded (who, and how many), so it can never be done silently.</p>
        <label class="rad"><input type="radio" name="clr" value="7"><span><b>Older than 7 days</b><small>Keeps the last week</small></span></label>
        <label class="rad"><input type="radio" name="clr" value="30" checked><span><b>Older than 30 days</b></span></label>
        <label class="rad"><input type="radio" name="clr" value="90"><span><b>Older than 90 days</b></span></label>
        <label class="rad"><input type="radio" name="clr" value="all"><span><b>Everything</b><small>Empties the whole log</small></span></label>`,
      buttons: [{ label: 'Cancel' }, { label: 'Clear', cls: 'danger', onClick: async d => {
        const v = d.el.querySelector('input[name=clr]:checked').value; d.busy(true);
        try {
          const r = await api('/api/admin/activity', { method: 'DELETE', body: v === 'all' ? { all: true } : { olderThanDays: Number(v) } });
          showToast(`Cleared ${r.removed} ${r.removed === 1 ? 'entry' : 'entries'}.`, 'success'); await refreshActivity();
        } catch (e) { d.busy(false); d.error(e.message); return false; }
      } }] });
  }

  /* ── events ── */
  let timer = null;
  function onClick(e) {
    const t = e.target.closest('[data-act]'); if (!t) return; const a = t.dataset.act;
    if (a === 'tab') return show(t.dataset.id);
    if (a === 'refresh') return S.tab === 'users' ? refreshUsers() : refreshActivity();
    if (a === 'new') return newUserDialog();
    if (a === 'export') return exportActivity();
    if (a === 'clear') return clearActivityDialog();
    act(a, t.dataset.id);
  }
  function onInput(e) {
    const id = e.target.id; if (!id) return;
    if (id === 'adRole') { S.role = e.target.value; refreshUsers(); } else if (id === 'adStatus') { S.status = e.target.value; refreshUsers(); }
    else if (id === 'aAction') { S.aAction = e.target.value; refreshActivity(); } else if (id === 'aHours') { S.aHours = e.target.value; refreshActivity(); }
    else if (id === 'adQ' || id === 'aQ') { clearTimeout(timer); timer = setTimeout(() => { if (id === 'adQ') { S.q = e.target.value; refreshUsers(); } else { S.aq = e.target.value; refreshActivity(); } }, 300); }
  }
  return { open };
})();