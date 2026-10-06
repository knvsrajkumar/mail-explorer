/* ════════════════════════════════════════════════════
   SETTINGS (page size) — persisted via localStorage, controlled inline
   at the pagination row next to each list. Messages and Events each have
   their OWN independent page size — changing one never affects the other.
════════════════════════════════════════════════════ */
const Settings = { pageSize: 25, eventsPageSize: 25 };
const STANDARD_PAGE_SIZES = [25, 50, 100];
// Which Settings key each control prefix reads/writes.
const PAGESIZE_SETTING_KEY = { ol: 'pageSize', gm: 'pageSize', 'ol-events': 'eventsPageSize', 'gm-events': 'eventsPageSize' };
function loadSettings() {
  try {
    const raw = localStorage.getItem('mailExplorerSettings');
    if (raw) Object.assign(Settings, JSON.parse(raw));
  } catch(e) {}
  syncPageSizeControls();
}
const PAGESIZE_MAX = { ol: 999, gm: 500, 'ol-events': 999, 'gm-events': 999 };   // Gmail's messages.list caps at 500
function pageSizeNoun(prefix) { return PAGESIZE_SETTING_KEY[prefix] === 'eventsPageSize' ? 'events' : 'messages'; }

/* Re-fetch whichever list a page-size control belongs to (only if it is on screen right now),
   so a new size takes effect immediately, with no manual step. */
function reloadListForPrefix(prefix) {
  const onScreen = id => { const e = document.getElementById(id); return !!(e && e.offsetParent !== null); };
  if (prefix === 'ol' && OL.currentFolder && onScreen('ol-mails-view')) {
    const token = document.getElementById('ol-token').value.trim();
    OL.mailsAll = []; OL.mailsNextLink = null;
    document.getElementById('ol-mails-cnt').textContent = '';
    ColFilter.keep = 'ol-mails-tbody';
    const _rot = startLoadingRows('ol-mails-tbody', 7, []);
    outlookLoadMails(token, true, _rot);
    return true;
  }
  if (prefix === 'gm' && GM.currentLabel && onScreen('gm-mails-view')) {
    GM.mailsAll = []; GM.mailsNextToken = null;
    document.getElementById('gm-mails-cnt').textContent = '';
    ColFilter.keep = 'gm-mails-tbody';
    const _rot = startLoadingRows('gm-mails-tbody', 6, []);
    gmailLoadPage(null, true, _rot);
    return true;
  }
  if (prefix === 'ol-events' && OL.currentCalendar && onScreen('ol-events-view')) {
    const token = document.getElementById('ol-token').value.trim();
    OL.events = []; OL.eventsNextLink = null;
    document.getElementById('ol-events-cnt').textContent = '';
    ColFilter.keep = 'ol-events-tbody';
    const _rot = startLoadingRows('ol-events-tbody', 8, []);
    outlookLoadEvents(token, true, _rot);
    return true;
  }
  if (prefix === 'gm-events' && GM.currentCalendar && onScreen('gm-events-view')) {
    GM.events = []; GM.eventsNextToken = null;
    document.getElementById('gm-events-cnt').textContent = '';
    ColFilter.keep = 'gm-events-tbody';
    const _rot = startLoadingRows('gm-events-tbody', 7, []);
    gmailLoadEvents(true, _rot);
    return true;
  }
  return false;
}
function applyPageSize(prefix, n, persist) {
  const key = PAGESIZE_SETTING_KEY[prefix];
  const changed = Settings[key] !== n;
  Settings[key] = n;
  if (persist) { try { localStorage.setItem('mailExplorerSettings', JSON.stringify(Settings)); } catch(e) {} }
  syncPageSizeControls();
  if (!changed) { showToast(`Page size is already ${n}.`, 'info'); return; }
  const reloading = reloadListForPrefix(prefix);
  showToast(reloading ? `Loading ${n} ${pageSizeNoun(prefix)}…` : `Page size set to ${n} — applies next time you load ${pageSizeNoun(prefix)}.`, 'info');
}
function onInlinePageSizeChange(val, prefix) {
  const customInput = document.getElementById(prefix + '-pagesize-custom');
  if (val === 'custom') {
    if (customInput) { customInput.style.display = 'inline-block'; customInput.focus(); }
    return;
  }
  if (customInput) customInput.style.display = 'none';
  applyPageSize(prefix, parseInt(val, 10) || 25, true);
}
/* Typing / spinner clicks are debounced so we don't re-fetch on every keystroke. */
let _customPageSizeTimer = null;
function onCustomPageSizeInput(prefix) {
  clearTimeout(_customPageSizeTimer);
  _customPageSizeTimer = setTimeout(() => onCustomPageSizeChange(prefix), 700);
}
function onCustomPageSizeChange(prefix) {
  clearTimeout(_customPageSizeTimer);
  const input = document.getElementById(prefix + '-pagesize-custom');
  let n = parseInt(input.value, 10);
  if (!(n > 0)) return;                       // empty / invalid: wait for a real number
  const max = PAGESIZE_MAX[prefix];
  if (n > max) { n = max; input.value = max; showToast(`Maximum page size here is ${max}${prefix === 'gm' ? ' (Gmail API limit)' : ''}.`, 'info'); }
  // Custom values are session-only on purpose — not written to localStorage.
  applyPageSize(prefix, n, false);
}
function syncPageSizeControls() {
  ['ol', 'gm', 'ol-events', 'gm-events'].forEach(prefix => {
    const sel = document.getElementById(prefix + '-pagesize-inline');
    const customInput = document.getElementById(prefix + '-pagesize-custom');
    if (!sel) return;
    const value = Settings[PAGESIZE_SETTING_KEY[prefix]];
    if (STANDARD_PAGE_SIZES.includes(value)) {
      sel.value = String(value);
      if (customInput) customInput.style.display = 'none';
    } else {
      sel.value = 'custom';
      if (customInput) { customInput.style.display = 'inline-block'; customInput.value = value; }
    }
  });
}
loadSettings();

/* ════════════════════════════════════════════════════
   SHARED UTILITIES
════════════════════════════════════════════════════ */
async function callApi(url, token) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) {
    const txt = await r.text().catch(()=>'');
    throw new Error(`HTTP ${r.status} — ${r.statusText}\n${txt.slice(0,300)}`);
  }
  return r.json();
}
function avatarHtml(text, size) {
  const t = (text || '?').trim();
  const parts = t.split(/[\s@._-]+/).filter(Boolean);
  const initials = ((parts[0]||'?')[0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  let h = 0; for (const c of t) h = (h * 31 + c.charCodeAt(0)) % 360;
  const sz = size ? `;width:${size}px;height:${size}px;font-size:${Math.round(size * .4)}px` : '';
  return `<span class="avatar" style="background:hsl(${h},55%,48%)${sz}">${esc(initials)}</span>`;
}

/* Translate common Graph/Google error codes into plain-English explanations,
   instead of showing the raw JSON to the person using the tool. */
function friendlyApiError(rawMessage) {
  const msg = rawMessage || '';
  if (msg.includes('MailboxNotEnabledForRESTAPI')) {
    return 'This account has no active Exchange mailbox — it may be unlicensed, soft-deleted, or hosted on-premises. Note: the "Active/Inactive" status only reflects whether the Azure AD account itself is enabled, not whether a working mailbox exists. Try a different user.';
  }
  if (msg.includes('ErrorNonExistentMailbox') || msg.includes('MailboxInactive')) {
    return 'This mailbox does not exist or is inactive on the mail server. It cannot be queried even though the account is enabled.';
  }
  if (msg.includes('ResourceNotFound') || msg.includes('ItemNotFound') || msg.includes('HTTP 404')) {
    return 'Not found — this item may have been deleted, moved, or the ID is no longer valid.';
  }
  if (msg.includes('Authorization_RequestDenied') || msg.includes('insufficientPrivileges') || msg.includes('HTTP 403')) {
    return 'Access denied — the token is missing a permission scope required for this request.';
  }
  if (msg.includes('InvalidAuthenticationToken') || msg.includes('invalid_grant') || msg.includes('HTTP 401')) {
    return 'The access token is invalid or has expired — generate a new one and try again.';
  }
  if (msg.includes('accountNotFound') || msg.includes('userNotFound') || msg.includes('Not Found')) {
    return 'This user or resource could not be found — it may have been removed.';
  }
  return rawMessage;
}

/* Once we've actually tried and confirmed a user has no working mailbox, remember it —
   so the Users list stops implying "Active" without qualification for that person. */
function isMailboxUnavailableError(msg) {
  msg = msg || '';
  return msg.includes('MailboxNotEnabledForRESTAPI') || msg.includes('ErrorNonExistentMailbox') || msg.includes('MailboxInactive');
}
function outlookFlagMailboxIssue(errMsg) {
  if (!OL.currentUser || !isMailboxUnavailableError(errMsg)) return;
  const u = OL.users.find(x => x.id === OL.currentUser.id);
  if (u) u.mailboxUnavailable = true;
}
function isGmailMailboxUnavailableError(msg) {
  msg = msg || '';
  return msg.includes('failedPrecondition') || msg.includes('Mail service not enabled') || msg.includes('HTTP 400');
}
function gmailFlagMailboxIssue(errMsg) {
  if (!GM.currentUser || !isGmailMailboxUnavailableError(errMsg)) return;
  const u = GM.users.find(x => x.primaryEmail === GM.currentUser.email);
  if (u) u.mailboxUnavailable = true;
}

/* ── Mailbox storage usage (best-effort — requires Reports.Read.All / admin.reports.usage.readonly) ── */
function parseCsv(text) {
  const lines = text.trim().split('\n').map(l => l.replace(/\r$/, ''));
  if (!lines.length) return [];
  const splitLine = (line) => {
    const cells = []; let cur = ''; let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { inQuotes = !inQuotes; }
      else if (c === ',' && !inQuotes) { cells.push(cur); cur = ''; }
      else { cur += c; }
    }
    cells.push(cur);
    return cells;
  };
  const headers = splitLine(lines[0]);
  return lines.slice(1).filter(l => l.trim()).map(line => {
    const cells = splitLine(line);
    const row = {};
    headers.forEach((h, i) => row[h] = cells[i]);
    return row;
  });
}

let _outlookMailboxUsageCache = null;
async function outlookGetMailboxUsage(token, upn) {
  if (!_outlookMailboxUsageCache) {
    const r = await fetch(`https://graph.microsoft.com/v1.0/reports/getMailboxUsageDetail(period='D7')`, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error(`HTTP ${r.status} — ${r.statusText}`);
    const csvText = await r.text();
    _outlookMailboxUsageCache = parseCsv(csvText);
  }
  return _outlookMailboxUsageCache.find(row => (row['User Principal Name']||'').toLowerCase() === (upn||'').toLowerCase()) || null;
}

async function gmailGetMailboxUsage(adminToken, email) {
  const d = new Date(); d.setDate(d.getDate() - 3); // usage reports lag a few days
  const date = d.toISOString().slice(0, 10);
  const data = await callApi(`https://admin.googleapis.com/admin/reports/v1/usage/users/${encodeURIComponent(email)}/dates/${date}?parameters=accounts:used_quota_in_mb`, adminToken);
  const params = data.usageReports?.[0]?.parameters || [];
  const p = params.find(x => x.name === 'accounts:used_quota_in_mb');
  return p ? p.intValue : null;
}

function showErr(id, msg)  { showToast(friendlyApiError(msg), 'error'); }
function hideErr(id)       { /* no-op: errors now surface as toasts, which auto-dismiss */ }
function showProg(id) {
  const e = document.getElementById(id); if (e) e.style.display = 'block';
  const t = document.getElementById(id.replace('-wrap','-text')); if (t) t.style.display = 'block';
}
function hideProg(id) {
  const e = document.getElementById(id); if (e) e.style.display = 'none';
  const t = document.getElementById(id.replace('-wrap','-text')); if (t) { t.style.display = 'none'; t.textContent = ''; }
}
function setProg(id, pct, text) {
  const e = document.getElementById(id); if (e) e.style.width = pct + '%';
  if (text != null) { const t = document.getElementById(id + '-text'); if (t) t.textContent = text; }
}

function show(...ids) { ids.forEach(id => { const e=document.getElementById(id); if(e) e.style.display=''; }); }
function hide(...ids) { ids.forEach(id => { const e=document.getElementById(id); if(e) e.style.display='none'; }); }

/* Rotating "what's happening now" status text for table loading rows.
   Cycles through 2-3 short messages every ~900ms until stopLoadingRows() clears it. */
/* Animated placeholder rows while a list loads (so the layout doesn't jump when data arrives).
   Returns the tbody id, which stopLoadingRows() uses to remove them again. */
function startLoadingRows(tbodyId, colspan, messages) {
  // A fresh load of a different list clears that table's ID filter; a page-size reload keeps it.
  if (ColFilter.keep === tbodyId) ColFilter.keep = null; else ColFilter.reset(tbodyId);
  Peek.reset(tbodyId);
  const el = document.getElementById(tbodyId);
  if (el) {
    const cells = Array.from({ length: colspan }, (_, c) =>
      `<td><div class="skeleton-bar" style="width:${c === 0 ? 24 : 55 + ((c * 17) % 40)}%"></div></td>`).join('');
    el.innerHTML = Array.from({ length: 6 }, () => `<tr class="skeleton-row">${cells}</tr>`).join('');
  }
  return tbodyId;
}
function stopLoadingRows(tbodyId) {
  const el = document.getElementById(tbodyId);
  if (el) el.querySelectorAll('tr.skeleton-row').forEach(r => r.remove());
}

function getHeader(msg, name) {
  const h = (msg.payload?.headers || []).find(h => h.name?.toLowerCase() === name.toLowerCase());
  return h ? h.value : '—';
}

function b64UrlDecode(data) {
  const base64 = data.replace(/-/g,'+').replace(/_/g,'/');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

function gmailExtractBody(payload) {
  if (!payload) return {content:'', type:'text'};
  if (payload.mimeType === 'text/html' && payload.body?.data) return {content:b64UrlDecode(payload.body.data), type:'html'};
  if (payload.mimeType === 'text/plain' && payload.body?.data) return {content:b64UrlDecode(payload.body.data), type:'text'};
  if (payload.parts) {
    for (const p of payload.parts) if (p.mimeType==='text/html' && p.body?.data) return {content:b64UrlDecode(p.body.data), type:'html'};
    for (const p of payload.parts) if (p.mimeType==='text/plain' && p.body?.data) return {content:b64UrlDecode(p.body.data), type:'text'};
    for (const p of payload.parts) { const nested = gmailExtractBody(p); if (nested.content) return nested; }
  }
  return {content:'', type:'text'};
}

function gmailExtractAttachments(payload) {
  const out = [];
  (function walk(p) {
    if (!p) return;
    if (p.filename) out.push({ name: p.filename, size: p.body?.size, mimeType: p.mimeType, attachmentId: p.body?.attachmentId });
    if (p.parts) p.parts.forEach(walk);
  })(payload);
  return out;
}

/* ── Details Modal (shared: mail + event detail) ── */
function openDetailsModal(title, html, rawObj) {
  document.getElementById('detailsModalTitle').textContent = title;
  document.getElementById('detailsModalBody').innerHTML = html;
  document.getElementById('detailsModalOverlay').style.display = 'flex';
  window.__detailsRawObj = rawObj || null;
  document.getElementById('detailsCopyJsonBtn').style.display = rawObj ? 'inline-block' : 'none';
  document.getElementById('detailsViewJsonBtn').style.display = rawObj ? 'inline-block' : 'none';
}
function closeDetailsModal() { document.getElementById('detailsModalOverlay').style.display = 'none'; }
function viewDetailsJson() {
  if (!window.__detailsRawObj) return;
  const json = JSON.stringify(window.__detailsRawObj, null, 2);
  document.getElementById('toastDetailTitle').textContent = '📄 Raw JSON';
  document.getElementById('toastDetailBody').innerHTML = `<pre style="white-space:pre-wrap; word-break:break-word; font-size:12px; margin:0">${esc(json)}</pre>`;
  document.getElementById('toastDetailModalOverlay').style.display = 'flex';
}
function copyDetailsJson() {
  if (!window.__detailsRawObj) return;
  const btn = document.getElementById('detailsCopyJsonBtn');
  navigator.clipboard.writeText(JSON.stringify(window.__detailsRawObj, null, 2)).then(() => {
    const original = btn.textContent;
    btn.textContent = '✓ Copied';
    setTimeout(() => { btn.textContent = original; }, 900);
  }).catch(() => {});
}
function detailsRows(obj) {
  return '<table>' + Object.entries(obj).map(([k,v]) =>
    `<tr><td class="label">${esc(k)}</td><td>${esc(v) || '—'}</td></tr>`).join('') + '</table>';
}

function formatBytes(n) {
  if (n == null) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024*1024) return (n/1024).toFixed(1) + ' KB';
  return (n/(1024*1024)).toFixed(1) + ' MB';
}
function attachmentsHtml(atts, ctx) {
  if (!atts || !atts.length) return '';
  return `<div class="section-hdr" style="margin-top:16px;font-size:13px">📎 Attachments (${atts.length})</div>` +
    '<table>' + atts.map(a => {
      const mime = a.contentType || a.mimeType || '';
      const label = esc(a.name || a.filename || '(unnamed)');
      const attId = a.id || a.attachmentId;
      const nameHtml = (ctx && attId)
        ? `<span class="name-link" onclick="viewAttachment('${ctx.platform}','${esc(ctx.msgId)}','${esc(attId)}','${label}','${esc(mime)}')">${label}</span>`
        : label;
      return `<tr><td class="label">${nameHtml}</td><td>${esc(formatBytes(a.size))}${mime ? ' · '+esc(mime) : ''}</td></tr>`;
    }).join('') + '</table>';
}

/* ── Attachment preview / download ── */
function base64UrlToBlob(b64url, mimeType) {
  const b64 = b64url.replace(/-/g,'+').replace(/_/g,'/');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}
const TEXT_PREVIEW_TYPES = ['text/', 'application/json', 'application/xml'];
function openAttachmentModal(title) {
  document.getElementById('attachmentModalTitle').textContent = title;
  document.getElementById('attachmentModalBody').innerHTML = '<div class="empty-state">Loading…</div>';
  document.getElementById('attachmentModalOverlay').style.display = 'flex';
}
function closeAttachmentModal() { document.getElementById('attachmentModalOverlay').style.display = 'none'; }
async function viewAttachment(platform, msgId, attId, name, mimeType) {
  openAttachmentModal('📎 ' + name);
  const body = document.getElementById('attachmentModalBody');
  try {
    let base64, size;
    if (platform === 'outlook') {
      const token = document.getElementById('ol-token').value.trim();
      const data = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/messages/${msgId}/attachments/${attId}`, token);
      base64 = data.contentBytes; size = data.size; mimeType = mimeType || data.contentType;
    } else {
      const token = GM_TOKENS.user;
      const data = await callApi(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(GM.currentUser.email)}/messages/${msgId}/attachments/${attId}`, token);
      base64 = data.data; size = data.size;
    }
    if (!base64) { body.innerHTML = '<div class="err-box visible">Could not read this attachment\'s content.</div>'; return; }
    const blob = base64UrlToBlob(base64, mimeType);
    const url = URL.createObjectURL(blob);
    let preview;
    if (mimeType && mimeType.startsWith('image/')) {
      preview = `<img src="${url}" style="max-width:100%;border-radius:8px;border:1px solid var(--cf-border)">`;
    } else if (mimeType && TEXT_PREVIEW_TYPES.some(t => mimeType.startsWith(t))) {
      const text = await blob.text();
      const truncated = text.length > 20000;
      preview = `<pre style="white-space:pre-wrap;max-height:360px;overflow:auto;background:var(--cf-blue-light);padding:12px;border-radius:8px;font-size:12px">${esc(text.slice(0, 20000))}</pre>` +
        (truncated ? '<div style="font-size:11px;color:var(--cf-muted);margin-top:6px">Preview truncated — download to see the full file.</div>' : '');
    } else {
      preview = `<div class="empty-state">No inline preview for this file type — download it instead.</div>`;
    }
    preview += `<div style="margin-top:14px;display:flex;align-items:center;gap:10px">
      <a href="${url}" download="${esc(name)}" class="fetch-btn blue" style="text-decoration:none">⬇️ Download</a>
      <span style="font-size:12px;color:var(--cf-muted)">${esc(formatBytes(size))}${mimeType ? ' · '+esc(mimeType) : ''}</span>
    </div>`;
    body.innerHTML = preview;
  } catch(e) {
    body.innerHTML = `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`;
  }
}

/* ════════════════════════════════════════════════════
   TAB SWITCH
════════════════════════════════════════════════════ */
function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  if (tab === 'outlook') {
    document.querySelector('.tab-btn:first-child').classList.add('active');
    document.getElementById('panel-outlook').classList.add('active');
  } else {
    document.querySelector('.tab-btn.gmail').classList.add('active');
    document.getElementById('panel-gmail').classList.add('active');
  }
}

/* ════════════════════════════════════════════════════
   OUTLOOK STATE
════════════════════════════════════════════════════ */
const OL = {
  users: [], statusFilter: new Set(), roleFilter: new Set(), adminIds: new Set(),
  currentUser: null, sub: 'mail',
  currentFolder: null, folders: [], childState: {},
  mailsAll: [], mailsNextLink: null,
  calendars: [], currentCalendar: null, events: [], eventsNextLink: null,
  contactFolders: [], contactsFolder: null, contacts: [],
  sortField: null, sortDir: 1
};

/* ── Fetch Users ── */
async function outlookFetchUsers() {
  const token = document.getElementById('ol-token').value.trim();
  if (!token) { showErr('ol-err', 'Paste your Outlook access token first.'); return; }

  hideErr('ol-err');
  hide('ol-hub-view');
  showProg('ol-progress-wrap'); setProg('ol-progress', 10, 'Connecting to Microsoft Graph…');
  document.getElementById('ol-fetch-btn').disabled = true;

  OL.users = []; OL.statusFilter = new Set(); OL.roleFilter = new Set(); OL.childState = {};

  let url = 'https://graph.microsoft.com/v1.0/users?$top=999&$select=id,displayName,userPrincipalName,mail,accountEnabled,jobTitle,department,companyName,officeLocation,city,country,mobilePhone,businessPhones,createdDateTime,userType';
  try {
    while (url) {
      const data = await callApi(url, token);
      OL.users.push(...(data.value || []));
      url = data['@odata.nextLink'] || null;
      setProg('ol-progress', Math.min(85, 10 + OL.users.length / 50), `Fetching users… (${OL.users.length} loaded so far)`);
    }
  } catch(e) {
    showErr('ol-err', 'Error fetching users: ' + e.message);
    hideProg('ol-progress-wrap');
    document.getElementById('ol-fetch-btn').disabled = false;
    return;
  }

  setProg('ol-progress', 90, 'Checking admin roles…');
  OL.adminIds = await outlookLoadAdminIds(token);
  OL.users.forEach(u => u.isAdmin = OL.adminIds.has(u.id));

  setProg('ol-progress', 100, `Done — ${OL.users.length} users loaded.`);
  setTimeout(() => hideProg('ol-progress-wrap'), 600);

  show('ol-users-view');
  show('ol-stats', 'ol-status-note', 'ol-search-wrap', 'ol-table-wrap');
  document.getElementById('ol-search').value = '';
  ['ol-fs-active','ol-fs-inactive','ol-fr-admin','ol-fr-user'].forEach(id => document.getElementById(id).checked = false);
  document.getElementById('ol-filters-panel').style.display = 'none';
  updateOlBadges();
  olRenderUsers();
  document.getElementById('ol-fetch-btn').disabled = false;
}

/* Admin role detection via directory roles — non-fatal if the token lacks Directory.Read.All */
async function outlookLoadAdminIds(token) {
  const adminIds = new Set();
  try {
    const rolesData = await callApi(`https://graph.microsoft.com/v1.0/directoryRoles?$select=id,displayName`, token);
    for (const role of (rolesData.value || [])) {
      let murl = `https://graph.microsoft.com/v1.0/directoryRoles/${role.id}/members?$select=id`;
      while (murl) {
        const data = await callApi(murl, token);
        (data.value || []).forEach(m => { if (m.id) adminIds.add(m.id); });
        murl = data['@odata.nextLink'] || null;
      }
    }
  } catch(e) { /* no permission to read directory roles — leave everyone as "User" */ }
  return adminIds;
}

function updateOlBadges() {
  const total    = OL.users.length;
  const active   = OL.users.filter(u => u.accountEnabled !== false).length;
  const inactive = total - active;
  const admins   = OL.users.filter(u => u.isAdmin).length;
  const users    = total - admins;
  document.getElementById('ol-badge-all').textContent      = 'Total: ' + total;
  document.getElementById('ol-badge-active').textContent   = 'Active: ' + active;
  document.getElementById('ol-badge-inactive').textContent = 'Inactive: ' + inactive;
  document.getElementById('ol-badge-admins').textContent   = 'Admins: ' + admins;
  document.getElementById('ol-badge-users').textContent    = 'Users: ' + users;
  document.getElementById('ol-fc-active').textContent   = active;
  document.getElementById('ol-fc-inactive').textContent = inactive;
  document.getElementById('ol-fc-admin').textContent    = admins;
  document.getElementById('ol-fc-user').textContent     = users;
}

function outlookToggleFiltersPanel() {
  const p = document.getElementById('ol-filters-panel');
  p.style.display = p.style.display === 'none' ? 'block' : 'none';
}
function outlookToggleStatus(type) {
  OL.statusFilter.has(type) ? OL.statusFilter.delete(type) : OL.statusFilter.add(type);
  olRenderUsers();
}
function outlookToggleRole(type) {
  OL.roleFilter.has(type) ? OL.roleFilter.delete(type) : OL.roleFilter.add(type);
  olRenderUsers();
}
function outlookClearFilters() {
  OL.statusFilter.clear(); OL.roleFilter.clear();
  ['ol-fs-active','ol-fs-inactive','ol-fr-admin','ol-fr-user'].forEach(id => document.getElementById(id).checked = false);
  olRenderUsers();
}

/* Single-select stat badges: clicking one clears the others and drives the same filter Sets */
function outlookStatClick(type) {
  OL.statusFilter.clear(); OL.roleFilter.clear();
  if (type === 'active' || type === 'inactive') OL.statusFilter.add(type);
  if (type === 'admin' || type === 'user') OL.roleFilter.add(type);
  ['ol-fs-active','ol-fs-inactive','ol-fr-admin','ol-fr-user'].forEach(id => document.getElementById(id).checked = false);
  if (type === 'active')   document.getElementById('ol-fs-active').checked = true;
  if (type === 'inactive') document.getElementById('ol-fs-inactive').checked = true;
  if (type === 'admin')    document.getElementById('ol-fr-admin').checked = true;
  if (type === 'user')     document.getElementById('ol-fr-user').checked = true;
  olRenderUsers();
}

/* Highlights at most one stat badge, matching the current filter Sets */
function outlookSyncStatBadges() {
  const s = OL.statusFilter, r = OL.roleFilter;
  let active = 'all';
  if (s.size === 0 && r.size === 0) active = 'all';
  else if (s.size === 1 && r.size === 0) active = s.has('active') ? 'active' : 'inactive';
  else if (r.size === 1 && s.size === 0) active = r.has('admin') ? 'admin' : 'user';
  else active = null;
  const idMap = { all:'ol-badge-all', active:'ol-badge-active', inactive:'ol-badge-inactive', admin:'ol-badge-admins', user:'ol-badge-users' };
  Object.entries(idMap).forEach(([t, id]) => document.getElementById(id).classList.toggle('selected', t === active));
}

function outlookSortBy(field) {
  if (OL.sortField === field) OL.sortDir = -OL.sortDir; else { OL.sortField = field; OL.sortDir = 1; }
  olRenderUsers();
}
function outlookApplySort(list) {
  if (!OL.sortField) return list;
  const email = (u) => u.mail || u.userPrincipalName || '';
  const getters = {
    email: email,
    id: (u) => u.id || '',
    role: (u) => u.isAdmin ? 1 : 0,
    status: (u) => u.mailboxUnavailable ? 2 : (u.accountEnabled !== false ? 0 : 1)
  };
  const get = getters[OL.sortField];
  const sorted = [...list].sort((a, b) => {
    const av = get(a), bv = get(b);
    if (typeof av === 'string') return av.localeCompare(bv) * OL.sortDir;
    return (av - bv) * OL.sortDir;
  });
  ['email','id','role','status'].forEach(f => {
    const el = document.getElementById('ol-sort-' + f);
    if (el) el.textContent = f === OL.sortField ? (OL.sortDir === 1 ? ' ▲' : ' ▼') : '';
  });
  return sorted;
}
function olRenderUsers() {
  outlookSyncStatBadges();
  const q = (document.getElementById('ol-search').value||'').toLowerCase();
  let list = OL.users;
  if (OL.statusFilter.size) list = list.filter(u => OL.statusFilter.has(u.accountEnabled !== false ? 'active' : 'inactive'));
  if (OL.roleFilter.size)   list = list.filter(u => OL.roleFilter.has(u.isAdmin ? 'admin' : 'user'));
  if (q) list = list.filter(u =>
    (u.displayName||'').toLowerCase().includes(q) ||
    (u.userPrincipalName||'').toLowerCase().includes(q) ||
    (u.mail||'').toLowerCase().includes(q) ||
    (u.id||'').toLowerCase().includes(q)
  );
  list = outlookApplySort(list);

  const email = (u) => u.mail || u.userPrincipalName || '';
  const tbody = document.getElementById('ol-tbody');
  document.getElementById('ol-showing-count').textContent = `Showing ${list.length} of ${OL.users.length}`;
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state">No users found</div></td></tr>';
    return;
  }
  tbody.innerHTML = list.map((u,i) => `
    <tr>
      <td>${i+1}</td>
      <td style="color:var(--cf-blue-dark); cursor:pointer" onclick="outlookOpenUserHub('${esc(u.id)}','${esc(u.displayName||email(u))}')">${avatarHtml(u.displayName||email(u))}${esc(email(u))}</td>
      <td class="id-cell">${esc(u.id)}</td>
      <td><button class="btn-mini" onclick="outlookShowUserInfo('${esc(u.id)}')">ℹ️ Info</button></td>
      <td><button class="btn-mini" onclick="outlookOpenUserHub('${esc(u.id)}','${esc(u.displayName||email(u))}')">📂 Data</button></td>
      <td><span class="role-pill ${u.isAdmin ? 'admin' : 'user'}">${u.isAdmin ? 'Admin' : 'User'}</span></td>
      <td>${u.mailboxUnavailable ? '<span class="nomailbox-badge" title="Confirmed: this account has no working mailbox">No Mailbox</span>' : (u.accountEnabled!==false ? '<span class="active-badge">Active</span>' : '<span class="inactive-badge">Inactive</span>')}</td>
    </tr>`).join('');
}

/* ── User Info modal (reuses the shared Details modal) ── */
async function outlookShowUserInfo(userId) {
  openDetailsModal('👤 User Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = document.getElementById('ol-token').value.trim();
    const fields = 'id,displayName,mail,userPrincipalName,accountEnabled,jobTitle,department,companyName,officeLocation,city,country,mobilePhone,businessPhones,createdDateTime,userType,assignedLicenses';
    const u = await callApi(`https://graph.microsoft.com/v1.0/users/${userId}?$select=${fields}`, token);
    let html = detailsRows({
      'Display Name': u.displayName,
      'Email': u.mail,
      'UPN': u.userPrincipalName,
      'Member ID': u.id,
      'Status': u.accountEnabled !== false ? 'Active' : 'Inactive',
      'Role': OL.adminIds.has(u.id) ? 'Admin' : 'User',
      'Job Title': u.jobTitle,
      'Department': u.department,
      'Company': u.companyName,
      'Office': u.officeLocation,
      'City': u.city,
      'Country': u.country,
      'Mobile': u.mobilePhone,
      'Business Phones': (u.businessPhones||[]).join(', '),
      'User Type': u.userType,
      'Licenses Assigned': (u.assignedLicenses||[]).length,
      'Created': u.createdDateTime ? new Date(u.createdDateTime).toLocaleString() : ''
    });
    try {
      const groupsData = await callApi(`https://graph.microsoft.com/v1.0/users/${userId}/memberOf?$select=displayName`, token);
      const groups = (groupsData.value || []).map(g => g.displayName).filter(Boolean);
      if (groups.length) {
        html += `<div class="section-hdr" style="margin-top:16px;font-size:13px">👥 Group Memberships (${groups.length})</div>`;
        html += `<div class="mail-body-box" style="max-height:160px">${groups.map(esc).join('<br>')}</div>`;
      }
    } catch(e) { /* group lookup is best-effort; skip silently if permission is missing */ }
    try {
      const usage = await outlookGetMailboxUsage(token, u.userPrincipalName);
      if (usage) {
        const usedBytes = parseInt(usage['Storage Used (Byte)'], 10) || 0;
        const totalBytes = parseInt(usage['Prohibit Send/Receive Quota (Byte)'], 10) || 0;
        html += `<div class="section-hdr" style="margin-top:16px;font-size:13px">💾 Mailbox Storage</div>`;
        if (totalBytes) {
          const pct = Math.min(100, Math.round((usedBytes / totalBytes) * 100));
          const barColor = pct >= 90 ? 'var(--cf-red)' : (pct >= 75 ? '#e0a83e' : 'var(--cf-green)');
          html += `<div style="margin-bottom:12px">
            <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--cf-muted);margin-bottom:4px">
              <span>${esc(formatBytes(usedBytes))} used of ${esc(formatBytes(totalBytes))}</span><span>${pct}%</span>
            </div>
            <div style="background:var(--cf-border);border-radius:6px;height:8px;overflow:hidden">
              <div style="width:${pct}%;height:100%;background:${barColor}"></div>
            </div>
          </div>`;
        }
        html += detailsRows({
          'Item Count': usage['Item Count'],
          'Issue Warning Quota': formatBytes(parseInt(usage['Issue Warning Quota (Byte)'], 10) || 0),
          'Last Activity Date': usage['Last Activity Date']
        });
      }
    } catch(e) { /* storage report is best-effort; needs Reports.Read.All -- skip silently if unavailable */ }
    openDetailsModal('👤 User Info', html, u);
  } catch(e) { openDetailsModal('👤 User Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ── CSV Export ── */
function downloadCSV(rows, filename, note) {
  const csv = rows.map(r => r.map(v => `"${(v+'').replace(/"/g,'""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type:'text/csv'}));
  a.download = filename; a.click();
  auditLog('export_csv', `${filename} (${Math.max(rows.length - 1, 0)} rows)`);
  showToast(note || `Exported ${filename} (${Math.max(rows.length - 1, 0)} rows)`, 'success');
}

/* ── Multi-sheet Excel export (SheetJS) — bundles whatever is currently loaded ── */
function exportWorkbook(sheets, filename) {
  if (typeof XLSX === 'undefined') { showToast('The Excel export library failed to load — check your internet connection.', 'error'); return; }
  const wb = XLSX.utils.book_new();
  sheets.forEach(({name, rows}) => {
    if (!rows || rows.length <= 1) return;
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  });
  if (!wb.SheetNames.length) { showToast('Nothing loaded yet to export — fetch some data first.', 'error'); return; }
  XLSX.writeFile(wb, filename);
  auditLog('export_excel', filename);
  showToast(`Exported ${filename}`, 'success');
}
/* Rows to export for a list: honours the ID-column filter, then (for paginated lists) keeps only as
   many records as the page size the user selected — a 25-per-page selection exports 25 rows. */
function exportSlice(tbodyId, arr, idFn, limit, noun) {
  const filtered = ColFilter.applyToData(tbodyId, arr, idFn);
  const list = limit ? filtered.slice(0, limit) : filtered;
  const parts = [];
  if (ColFilter.isActive(tbodyId)) parts.push('filter applied');
  if (limit && filtered.length > limit) parts.push(`limited to the page size of ${limit}`);
  const note = `Exported ${list.length} of ${arr.length} loaded ${noun}` + (parts.length ? ` (${parts.join(', ')})` : '');
  return { list, note };
}
function exportListCSV({ tbody, data, idFn, limit = 0, noun, header, row, filename }) {
  if (!data.length) return;
  const { list, note } = exportSlice(tbody, data, idFn, limit, noun);
  if (!list.length) { showToast('No records match the filter — nothing to export.', 'error'); return; }
  downloadCSV([header, ...list.map((item, i) => row(item, i))], filename, note);
}

function outlookExportExcel() {
  const users   = ColFilter.applyToData('ol-tbody', OL.users, u => u.id);
  const folders = ColFilter.applyToData('ol-folders-tbody', OL.folders, f => f.id);
  const mails   = ColFilter.applyToData('ol-mails-tbody', OL.mailsAll, m => m.id).slice(0, Settings.pageSize);
  const sheets = [
    { name: 'Users', rows: [['#','Email ID','Member ID','Role','Status'],
      ...users.map((u,i) => [i+1, u.mail||u.userPrincipalName||'', u.id||'', u.isAdmin?'Admin':'User', u.mailboxUnavailable?'No Mailbox':(u.accountEnabled!==false?'Active':'Inactive')])] },
    { name: 'Folders', rows: [['#','Folder Name','Folder ID','Total','Unread'],
      ...folders.map((f,i) => [i+1, f.displayName||'', f.id||'', f.totalItemCount??0, f.unreadItemCount??0])] },
    { name: 'Messages', rows: [['#','Subject','From','Date','Read','Message ID'],
      ...mails.map((m,i) => [i+1, m.subject||'', m.from?.emailAddress?.address||'', m.receivedDateTime||'', m.isRead?'Read':'Unread', m.id||''])] },
  ];
  exportWorkbook(sheets, 'outlook-report.xlsx');
}
function gmailExportExcel() {
  const users  = ColFilter.applyToData('gm-tbody', GM.users, u => u.id);
  const labels = ColFilter.applyToData('gm-labels-tbody', GM.labels, l => l.id);
  const mails  = ColFilter.applyToData('gm-mails-tbody', GM.mailsAll, m => m.id).slice(0, Settings.pageSize);
  const sheets = [
    { name: 'Users', rows: [['#','Email','User ID','Role','Status'],
      ...users.map((u,i) => [i+1, u.primaryEmail||'', u.id||'', u.isAdmin?'Admin':'User', u.mailboxUnavailable?'No Mailbox':(!u.suspended?'Active':'Suspended')])] },
    { name: 'Labels', rows: [['#','Label Name','Label ID','Type','Messages','Unread'],
      ...labels.map((l,i) => [i+1, l.name||'', l.id||'', l.type||'', l.messagesTotal??'', l.messagesUnread??''])] },
    { name: 'Messages', rows: [['#','Subject','From','Date','Message ID'],
      ...mails.map((m,i) => [i+1, getHeader(m,'Subject'), getHeader(m,'From'), getHeader(m,'Date'), m.id||''])] },
  ];
  exportWorkbook(sheets, 'gmail-report.xlsx');
}

function outlookExportCSV() {
  exportListCSV({ tbody: 'ol-tbody', data: OL.users, idFn: u => u.id, noun: 'users', filename: 'outlook-users.csv',
    header: ['#','Email ID','Member ID','Role','Status'],
    row: (u,i) => [i+1, u.mail||u.userPrincipalName||'', u.id||'', u.isAdmin?'Admin':'User', u.mailboxUnavailable ? 'No Mailbox' : (u.accountEnabled!==false?'Active':'Inactive')] });
}
function outlookExportFoldersCSV() {
  exportListCSV({ tbody: 'ol-folders-tbody', data: OL.folders, idFn: f => f.id, noun: 'folders', filename: 'outlook-folders.csv',
    header: ['#','Folder Name','Folder ID','Total','Unread'],
    row: (f,i) => [i+1, f.displayName||'', f.id||'', f.totalItemCount??0, f.unreadItemCount??0] });
}
function outlookExportMailsCSV() {
  exportListCSV({ tbody: 'ol-mails-tbody', data: OL.mailsAll, idFn: m => m.id, limit: Settings.pageSize, noun: 'messages', filename: 'outlook-messages.csv',
    header: ['#','Subject','From','Date','Read','Message ID'],
    row: (m,i) => [i+1, m.subject||'', m.from?.emailAddress?.address||'', m.receivedDateTime||'', m.isRead?'Read':'Unread', m.id||''] });
}
function outlookExportEventsCSV() {
  exportListCSV({ tbody: 'ol-events-tbody', data: OL.events, idFn: e => e.id, limit: Settings.eventsPageSize, noun: 'events', filename: 'outlook-events.csv',
    header: ['#','Subject','Organizer','Start','End','Location','Event ID'],
    row: (e,i) => [i+1, e.subject||'', e.organizer?.emailAddress?.address||'', e.start?.dateTime||'', e.end?.dateTime||'', e.location?.displayName||'', e.id||''] });
}
function outlookExportContactsCSV() {
  exportListCSV({ tbody: 'ol-contacts-tbody', data: OL.contacts, idFn: c => c.id, noun: 'contacts', filename: 'outlook-contacts.csv',
    header: ['#','Name','Email','Phone','Company','Contact ID'],
    row: (c,i) => [i+1, c.displayName||'', (c.emailAddresses||[]).map(e=>e.address).join('; '), (c.businessPhones||[]).join('; ')||c.mobilePhone||'', c.companyName||'', c.id||''] });
}

/* ── User Hub (Mail / Calendar / Contacts) ── */
function outlookOpenUserHub(userId, displayName) {
  auditLog('open_mailbox', 'outlook: ' + displayName);
  OL.currentUser = { id: userId, displayName };
  OL.folders = []; OL.childState = {}; OL.currentFolder = null; OL.mailsAll = []; OL.mailsNextLink = null;
  OL.calendars = []; OL.currentCalendar = null; OL.events = [];
  OL.contactFolders = []; OL.contactsFolder = null; OL.contacts = [];

  hide('ol-users-view');
  show('ol-hub-view');
  outlookHubBreadcrumb();
  outlookSwitchSub('mail');
}

function outlookHubBreadcrumb() {
  document.getElementById('ol-hub-bc').innerHTML = `
    <span class="bc-item" onclick="outlookBackToUsers()">Users</span>
    <span class="bc-sep">›</span>
    <span class="bc-item current">${esc(OL.currentUser.displayName)}</span>`;
}

function outlookBackToUsers() {
  hideErr('ol-err');
  hide('ol-hub-view');
  show('ol-users-view');
  olRenderUsers();
}

function outlookSwitchSub(sub) {
  OL.sub = sub;
  document.querySelectorAll('#ol-subnav .subnav-btn').forEach(b => b.classList.toggle('active', b.dataset.sub === sub));
  hide('ol-sub-mail','ol-sub-calendar','ol-sub-contacts');
  show('ol-sub-'+sub);
  if (sub === 'mail' && !OL.folders.length) outlookLoadFoldersRoot();
  if (sub === 'calendar' && !OL.calendars.length) outlookLoadCalendarsRoot();
  if (sub === 'contacts' && !OL.contactFolders.length) outlookLoadContactFoldersRoot();
}

/* Re-fetch the root list of whichever section (Mail/Calendar/Contacts) is currently open */
function outlookRefreshHub() {
  if (OL.sub === 'mail') { OL.folders = []; outlookLoadFoldersRoot(); }
  else if (OL.sub === 'calendar') { OL.calendars = []; outlookLoadCalendarsRoot(); }
  else if (OL.sub === 'contacts') { OL.contactFolders = []; outlookLoadContactFoldersRoot(); }
}

/* ══════════════════ MAIL: Folders -> Messages ══════════════════ */
function outlookMailSubBc(view, folderName) {
  const bc = document.getElementById('ol-mail-subbc');
  if (view === 'folders') bc.innerHTML = `<span class="bc-item current">Folders</span>`;
  else bc.innerHTML = `<span class="bc-item" onclick="outlookBackToFolders()">Folders</span> <span class="bc-sep">›</span> <span class="bc-item current">${esc(folderName)}</span>`;
}

async function outlookLoadFoldersRoot() {
  const token = document.getElementById('ol-token').value.trim();
  hide('ol-mails-view'); show('ol-folders-view');
  hideErr('ol-folder-err');
  outlookMailSubBc('folders');
  document.getElementById('ol-folders-search').value = '';
  const _rot = startLoadingRows('ol-folders-tbody', 7, ['Connecting to Microsoft Graph…', 'Fetching folder list…', 'Organizing folders…']);
  try {
    const data = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/mailFolders?$top=100`, token);
    OL.folders = data.value || [];
    document.getElementById('ol-folders-cnt').textContent = `(${OL.folders.length})`;
    stopLoadingRows(_rot);
    renderOlFolders();
  } catch(e) {
    stopLoadingRows(_rot);
    outlookFlagMailboxIssue(e.message);
    showErr('ol-folder-err', 'Error loading folders: ' + e.message);
    document.getElementById('ol-folders-tbody').innerHTML = '';
  }
}

function outlookFlatFolders(folders) {
  let r = [];
  for (const f of folders) {
    r.push(f);
    if (OL.childState[f.id]?.rows) r = r.concat(outlookFlatFolders(OL.childState[f.id].rows));
  }
  return r;
}

function outlookFolderRowHtml(f, index, depth, cs) {
  const hasChild = f.childFolderCount > 0;
  const indent = depth > 0 ? '↳ ' : '';
  const expandBtn = (depth === 0 && hasChild)
    ? `<button class="expand-btn" onclick="event.stopPropagation();outlookToggleChild('${esc(f.id)}')">${cs && cs.open ? '▾ Collapse' : '▸ Child folders'}</button>`
    : '';
  return `
    <tr class="${depth>0?'child-row':'folder-row'}">
      <td>${index!=null ? index+1 : ''}</td>
      <td>${indent}<span class="name-link" onclick="outlookOpenMails('${esc(f.id)}','${esc(f.displayName)}')">${esc(f.displayName)}</span> ${expandBtn}</td>
      <td class="id-cell">${esc(f.id)}</td>
      <td><span class="count-pill">${f.totalItemCount??0}</span></td>
      <td><span class="count-pill">${f.unreadItemCount??0}</span></td>
      <td><button class="btn-mini" onclick="outlookShowFolderInfo('${esc(f.id)}')">ℹ️</button></td>
      <td><button class="btn-mini" onclick="outlookOpenMails('${esc(f.id)}','${esc(f.displayName)}')">📂</button></td>
    </tr>`;
}

function renderOlFolders() {
  const q = (document.getElementById('ol-folders-search').value||'').toLowerCase();
  if (q) {
    const flat = outlookFlatFolders(OL.folders).filter(f => (f.displayName||'').toLowerCase().includes(q) || (f.id||'').toLowerCase().includes(q));
    document.getElementById('ol-folders-tbody').innerHTML = flat.length
      ? flat.map((f,i)=>outlookFolderRowHtml(f,i,0)).join('')
      : '<tr><td colspan="7"><div class="empty-state">No folders found</div></td></tr>';
    return;
  }
  const rows = [];
  OL.folders.forEach((f, i) => {
    const cs = OL.childState[f.id];
    rows.push(outlookFolderRowHtml(f, i, 0, cs));
    if (cs && cs.open && cs.rows) {
      cs.rows.forEach((cf) => rows.push(outlookFolderRowHtml(cf, null, 1)));
    }
  });
  document.getElementById('ol-folders-tbody').innerHTML = rows.join('') ||
    '<tr><td colspan="7"><div class="empty-state">No folders</div></td></tr>';
}

async function outlookToggleChild(folderId) {
  const token = document.getElementById('ol-token').value.trim();
  const cs = OL.childState[folderId];
  if (cs && cs.open) { OL.childState[folderId].open = false; renderOlFolders(); return; }
  if (cs && cs.loaded) { OL.childState[folderId].open = true; renderOlFolders(); return; }
  OL.childState[folderId] = { loading: true, open: false, loaded: false, rows: [] };
  renderOlFolders();
  try {
    const data = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/mailFolders/${folderId}/childFolders?$top=100`, token);
    OL.childState[folderId] = { loaded: true, open: true, rows: data.value||[] };
  } catch(e) {
    OL.childState[folderId] = { loaded: true, open: false, rows: [] };
    showErr('ol-folder-err', 'Error loading child folders: ' + e.message);
  }
  renderOlFolders();
}

async function outlookShowFolderInfo(folderId) {
  openDetailsModal('📁 Folder Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = document.getElementById('ol-token').value.trim();
    const f = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/mailFolders/${folderId}?$select=id,displayName,parentFolderId,childFolderCount,unreadItemCount,totalItemCount,isHidden`, token);
    openDetailsModal('📁 Folder Info', detailsRows({
      'Folder Name': f.displayName,
      'Folder ID': f.id,
      'Parent Folder ID': f.parentFolderId,
      'Total Items': f.totalItemCount,
      'Unread Items': f.unreadItemCount,
      'Child Folders': f.childFolderCount,
      'Hidden': f.isHidden ? 'Yes' : 'No'
    }), f);
  } catch(e) { openDetailsModal('📁 Folder Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ── Mail: Messages ── */
async function outlookOpenMails(folderId, folderName) {
  const token = document.getElementById('ol-token').value.trim();
  OL.currentFolder = { id: folderId, displayName: folderName };
  OL.mailsNextLink = null; OL.mailsAll = [];

  hide('ol-folders-view'); show('ol-mails-view');
  hideErr('ol-mail-err');
  outlookMailSubBc('mails', folderName);
  document.getElementById('ol-mails-search').value = '';
  document.getElementById('ol-mails-cnt').textContent = '';
  const _rot = startLoadingRows('ol-mails-tbody', 7, ['Requesting messages…', 'Parsing message headers…', 'Almost done…']);

  await outlookLoadMails(token, true, _rot);
}

function outlookBackToFolders() {
  hideErr('ol-mail-err');
  hide('ol-mails-view'); show('ol-folders-view');
  outlookMailSubBc('folders');
}

async function outlookLoadMails(token, first=false, _rot=null) {
  const url = first
    ? `https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/mailFolders/${OL.currentFolder.id}/messages?$top=${Settings.pageSize}&$select=id,subject,from,receivedDateTime,isRead,hasAttachments,importance,toRecipients,bodyPreview&$orderby=receivedDateTime desc`
    : OL.mailsNextLink;
  try {
    const data = await callApi(url, token);
    OL.mailsAll = OL.mailsAll.concat(data.value || []);
    OL.mailsNextLink = data['@odata.nextLink'] || null;
    if (_rot) stopLoadingRows(_rot);
    olRenderMails();
  } catch(e) {
    if (_rot) stopLoadingRows(_rot);
    showErr('ol-mail-err', 'Error loading messages: ' + e.message);
  }
}

function olRenderMails() {
  const q = (document.getElementById('ol-mails-search').value||'').toLowerCase();
  let list = OL.mailsAll;
  if (q) list = list.filter(m =>
    (m.subject||'').toLowerCase().includes(q) ||
    (m.from?.emailAddress?.address||'').toLowerCase().includes(q) ||
    (m.id||'').toLowerCase().includes(q)
  );
  const tbody = document.getElementById('ol-mails-tbody');
  document.getElementById('ol-mails-cnt').textContent = `(${OL.mailsAll.length} loaded)`;
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state">No messages found</div></td></tr>'; return; }
  let html = list.map((m, i) => `
    <tr>
      <td>${i+1}</td>
      <td>${esc(m.subject||'(no subject)')}</td>
      <td>${esc(m.from?.emailAddress?.address||'—')}</td>
      <td data-v="${esc(m.receivedDateTime||'')}" style="white-space:nowrap;font-size:12px">${m.receivedDateTime ? new Date(m.receivedDateTime).toLocaleString() : '—'}</td>
      <td>${m.isRead ? '<span class="active-badge">Read</span>' : '<span class="inactive-badge">Unread</span>'}</td>
      <td class="id-cell">${esc(m.id)}</td>
      <td><button class="btn-mini" onclick="outlookShowMailDetail('${esc(m.id)}')">ℹ️</button></td>
    </tr>`).join('');
  tbody.innerHTML = html;
}

/* ── Mail: full message detail modal ── */
async function outlookShowMailDetail(msgId) {
  auditLog('view_message', 'outlook message ' + msgId);
  openDetailsModal('📧 Message Details', '<div class="empty-state">Loading…</div>');
  try {
    const token = document.getElementById('ol-token').value.trim();
    const m = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/messages/${msgId}`, token);
    const to      = (m.toRecipients||[]).map(r=>r.emailAddress?.address).join(', ');
    const cc      = (m.ccRecipients||[]).map(r=>r.emailAddress?.address).join(', ');
    const bcc     = (m.bccRecipients||[]).map(r=>r.emailAddress?.address).join(', ');
    const replyTo = (m.replyTo||[]).map(r=>r.emailAddress?.address).join(', ');
    let html = detailsRows({
      'Subject': m.subject,
      'From': m.from?.emailAddress?.address,
      'Sender': m.sender?.emailAddress?.address,
      'To': to, 'Cc': cc, 'Bcc': bcc, 'Reply-To': replyTo,
      'Received': m.receivedDateTime ? new Date(m.receivedDateTime).toLocaleString() : '',
      'Sent': m.sentDateTime ? new Date(m.sentDateTime).toLocaleString() : '',
      'Created': m.createdDateTime ? new Date(m.createdDateTime).toLocaleString() : '',
      'Last Modified': m.lastModifiedDateTime ? new Date(m.lastModifiedDateTime).toLocaleString() : '',
      'Importance': m.importance,
      'Is Read': m.isRead ? 'Yes' : 'No',
      'Is Draft': m.isDraft ? 'Yes' : 'No',
      'Has Attachments': m.hasAttachments ? 'Yes' : 'No',
      'Categories': (m.categories||[]).join(', '),
      'Inference Classification': m.inferenceClassification,
      'Flag Status': m.flag?.flagStatus,
      'Delivery Receipt Requested': m.isDeliveryReceiptRequested ? 'Yes' : 'No',
      'Read Receipt Requested': m.isReadReceiptRequested ? 'Yes' : 'No',
      'Message ID': msgId,
      'Internet Message ID': m.internetMessageId,
      'Conversation ID': m.conversationId,
      'Conversation Index': m.conversationIndex,
      'Parent Folder ID': m.parentFolderId,
      'Change Key': m.changeKey
    });
    if (m.webLink) html += `<div style="margin:-6px 0 10px"><a href="${esc(m.webLink)}" target="_blank" rel="noopener" class="name-link">🔗 Open in Outlook Web</a></div>`;
    if (m.body?.content) {
      html += m.body.contentType === 'html'
        ? `<div class="mail-body-box">${m.body.content}</div>`
        : `<div class="mail-body-box" style="white-space:pre-wrap">${esc(m.body.content)}</div>`;
    }
    if (m.hasAttachments) {
      try {
        const attData = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/messages/${msgId}/attachments?$select=id,name,size,contentType`, token);
        html += attachmentsHtml(attData.value, { platform: 'outlook', msgId });
      } catch(e) { /* attachment list is best-effort; skip silently if it fails */ }
    }
    openDetailsModal('📧 Message Details', html, m);
  } catch(e) { openDetailsModal('📧 Message Details', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ══════════════════ CALENDAR: Calendars -> Events ══════════════════ */
function outlookCalSubBc(view, calName) {
  const bc = document.getElementById('ol-cal-subbc');
  if (view === 'calendars') bc.innerHTML = `<span class="bc-item current">Calendars</span>`;
  else bc.innerHTML = `<span class="bc-item" onclick="outlookBackToCalendars()">Calendars</span> <span class="bc-sep">›</span> <span class="bc-item current">${esc(calName)}</span>`;
}

async function outlookLoadCalendarsRoot() {
  const token = document.getElementById('ol-token').value.trim();
  hide('ol-events-view'); show('ol-calendars-view');
  hideErr('ol-cal-err');
  outlookCalSubBc('calendars');
  document.getElementById('ol-calendars-search').value = '';
  const _rot = startLoadingRows('ol-calendars-tbody', 5, ['Connecting to Microsoft Graph…', 'Fetching calendars…']);
  try {
    const data = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/calendars?$select=id,name,color,isDefaultCalendar,canEdit,canShare,owner`, token);
    OL.calendars = data.value || [];
    document.getElementById('ol-calendars-cnt').textContent = `(${OL.calendars.length})`;
    stopLoadingRows(_rot);
    renderOlCalendars();
  } catch(e) {
    stopLoadingRows(_rot);
    outlookFlagMailboxIssue(e.message);
    showErr('ol-cal-err', 'Error loading calendars: ' + e.message);
    document.getElementById('ol-calendars-tbody').innerHTML = '';
  }
}

function renderOlCalendars() {
  const q = (document.getElementById('ol-calendars-search').value||'').toLowerCase();
  let list = OL.calendars;
  if (q) list = list.filter(c => (c.name||'').toLowerCase().includes(q) || (c.id||'').toLowerCase().includes(q));
  const tbody = document.getElementById('ol-calendars-tbody');
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="5"><div class="empty-state">No calendars found</div></td></tr>'; return; }
  tbody.innerHTML = list.map((c,i)=>`
    <tr>
      <td>${i+1}</td>
      <td><span class="name-link" onclick="outlookOpenCalendarEvents('${esc(c.id)}','${esc(c.name)}')">${esc(c.name)}</span>${c.isDefaultCalendar ? ' <span class="count-pill">Default</span>' : ''}</td>
      <td class="id-cell">${esc(c.id)}</td>
      <td><button class="btn-mini" onclick="outlookShowCalendarInfo('${esc(c.id)}')">ℹ️</button></td>
      <td><button class="btn-mini" onclick="outlookOpenCalendarEvents('${esc(c.id)}','${esc(c.name)}')">📂</button></td>
    </tr>`).join('');
}

async function outlookShowCalendarInfo(calendarId) {
  openDetailsModal('📅 Calendar Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = document.getElementById('ol-token').value.trim();
    const c = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/calendars/${calendarId}?$select=id,name,color,hexColor,isDefaultCalendar,canEdit,canShare,canViewPrivateItems,owner`, token);
    openDetailsModal('📅 Calendar Info', detailsRows({
      'Name': c.name,
      'Calendar ID': c.id,
      'Color': c.color,
      'Hex Color': c.hexColor,
      'Default Calendar': c.isDefaultCalendar ? 'Yes' : 'No',
      'Can Edit': c.canEdit ? 'Yes' : 'No',
      'Can Share': c.canShare ? 'Yes' : 'No',
      'Can View Private Items': c.canViewPrivateItems ? 'Yes' : 'No',
      'Owner': c.owner?.address
    }), c);
  } catch(e) { openDetailsModal('📅 Calendar Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

function outlookBackToCalendars() {
  hideErr('ol-events-err');
  hide('ol-events-view'); show('ol-calendars-view');
  outlookCalSubBc('calendars');
}

async function outlookOpenCalendarEvents(calendarId, calName) {
  const token = document.getElementById('ol-token').value.trim();
  OL.currentCalendar = { id: calendarId, name: calName };
  OL.events = []; OL.eventsNextLink = null;
  hide('ol-calendars-view'); show('ol-events-view');
  hideErr('ol-events-err');
  outlookCalSubBc('events', calName);
  document.getElementById('ol-events-search').value = '';
  document.getElementById('ol-events-cnt').textContent = '';
  const _rot = startLoadingRows('ol-events-tbody', 8, ['Fetching events…', 'Sorting by date…', 'Almost done…']);
  await outlookLoadEvents(token, true, _rot);
}
async function outlookLoadEvents(token, first=false, _rot=null) {
  const url = first
    ? `https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/calendars/${OL.currentCalendar.id}/events?$top=${Settings.eventsPageSize}&$select=id,subject,organizer,start,end,location,isAllDay,isCancelled,isOnlineMeeting,showAs,attendees,bodyPreview,type&$orderby=start/dateTime desc`
    : OL.eventsNextLink;
  try {
    const data = await callApi(url, token);
    OL.events = OL.events.concat(data.value || []);
    OL.eventsNextLink = data['@odata.nextLink'] || null;
    if (_rot) stopLoadingRows(_rot);
    renderOlEvents();
  } catch(e) {
    if (_rot) stopLoadingRows(_rot);
    showErr('ol-events-err', 'Error loading events: ' + e.message);
    document.getElementById('ol-events-tbody').innerHTML = '';
  }
}

function renderOlEvents() {
  const q = (document.getElementById('ol-events-search').value||'').toLowerCase();
  let list = OL.events;
  if (q) list = list.filter(e =>
    (e.subject||'').toLowerCase().includes(q) ||
    (e.organizer?.emailAddress?.address||'').toLowerCase().includes(q) ||
    (e.id||'').toLowerCase().includes(q)
  );
  const tbody = document.getElementById('ol-events-tbody');
  document.getElementById('ol-events-cnt').textContent = `(${OL.events.length} loaded)`;
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="8"><div class="empty-state">No events found</div></td></tr>'; return; }
  let html = list.map((e,i)=>`
    <tr>
      <td>${i+1}</td>
      <td>${esc(e.subject||'(no subject)')}</td>
      <td>${esc(e.organizer?.emailAddress?.address||'—')}</td>
      <td data-v="${esc(e.start?.dateTime||'')}" style="white-space:nowrap;font-size:12px">${e.start?.dateTime ? new Date(e.start.dateTime).toLocaleString() : '—'}</td>
      <td data-v="${esc(e.end?.dateTime||'')}" style="white-space:nowrap;font-size:12px">${e.end?.dateTime ? new Date(e.end.dateTime).toLocaleString() : '—'}</td>
      <td>${esc(e.location?.displayName||'—')}</td>
      <td class="id-cell">${esc(e.id)}</td>
      <td><button class="btn-mini" onclick="outlookShowEventDetail('${esc(e.id)}')">ℹ️</button></td>
    </tr>`).join('');
  tbody.innerHTML = html;
}

async function outlookShowEventDetail(eventId) {
  openDetailsModal('📅 Event Details', '<div class="empty-state">Loading…</div>');
  try {
    const token = document.getElementById('ol-token').value.trim();
    const ev = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/events/${eventId}?$select=subject,organizer,attendees,start,end,location,isAllDay,body`, token);
    const attendees = (ev.attendees||[]).map(a=>a.emailAddress?.address).join(', ');
    let html = detailsRows({
      'Subject': ev.subject,
      'Event ID': eventId,
      'Organizer': ev.organizer?.emailAddress?.address,
      'Attendees': attendees,
      'Start': ev.start?.dateTime ? new Date(ev.start.dateTime).toLocaleString() : '',
      'End': ev.end?.dateTime ? new Date(ev.end.dateTime).toLocaleString() : '',
      'Location': ev.location?.displayName,
      'All Day': ev.isAllDay ? 'Yes' : 'No'
    });
    if (ev.body?.content) {
      html += ev.body.contentType === 'html'
        ? `<div class="mail-body-box">${ev.body.content}</div>`
        : `<div class="mail-body-box" style="white-space:pre-wrap">${esc(ev.body.content)}</div>`;
    }
    openDetailsModal('📅 Event Details', html, ev);
  } catch(e) { openDetailsModal('📅 Event Details', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ══════════════════ CONTACTS: Contact Folders -> Contacts ══════════════════ */
function outlookCfSubBc(view, folderName) {
  const bc = document.getElementById('ol-cf-subbc');
  if (view === 'folders') bc.innerHTML = `<span class="bc-item current">Contact Folders</span>`;
  else bc.innerHTML = `<span class="bc-item" onclick="outlookBackToContactFolders()">Contact Folders</span> <span class="bc-sep">›</span> <span class="bc-item current">${esc(folderName)}</span>`;
}

async function outlookLoadContactFoldersRoot() {
  const token = document.getElementById('ol-token').value.trim();
  hide('ol-contacts-view'); show('ol-contact-folders-view');
  hideErr('ol-contacts-err');
  outlookCfSubBc('folders');
  document.getElementById('ol-cf-search').value = '';
  const _rot = startLoadingRows('ol-cf-tbody', 5, ['Fetching contact folders…', 'Almost there…']);
  try {
    const data = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/contactFolders?$top=100&$select=id,displayName,parentFolderId`, token);
    OL.contactFolders = data.value || [];
    document.getElementById('ol-cf-cnt').textContent = `(${OL.contactFolders.length + 1})`;
  } catch(e) {
    OL.contactFolders = [];
    outlookFlagMailboxIssue(e.message);
    showErr('ol-contacts-err', 'Error loading contact folders: ' + e.message);
    document.getElementById('ol-cf-cnt').textContent = '(1)';
  }
  stopLoadingRows(_rot);
  renderOlContactFolders();
}

function renderOlContactFolders() {
  const q = (document.getElementById('ol-cf-search').value||'').toLowerCase();
  const rows = [];
  if (!q || 'all contacts'.includes(q)) {
    rows.push(`
      <tr>
        <td>${rows.length+1}</td>
        <td>📇 <span class="name-link" onclick="outlookOpenContacts(null,'All Contacts')">All Contacts</span> <span class="count-pill">root</span></td>
        <td class="id-cell">—</td>
        <td></td>
        <td><button class="btn-mini" onclick="outlookOpenContacts(null,'All Contacts')">📂</button></td>
      </tr>`);
  }
  let list = OL.contactFolders;
  if (q) list = list.filter(f => (f.displayName||'').toLowerCase().includes(q) || (f.id||'').toLowerCase().includes(q));
  list.forEach((f) => {
    rows.push(`
      <tr>
        <td>${rows.length+1}</td>
        <td>📁 <span class="name-link" onclick="outlookOpenContacts('${esc(f.id)}','${esc(f.displayName)}')">${esc(f.displayName)}</span></td>
        <td class="id-cell">${esc(f.id)}</td>
        <td><button class="btn-mini" onclick="outlookShowContactFolderInfo('${esc(f.id)}')">ℹ️</button></td>
        <td><button class="btn-mini" onclick="outlookOpenContacts('${esc(f.id)}','${esc(f.displayName)}')">📂</button></td>
      </tr>`);
  });
  document.getElementById('ol-cf-tbody').innerHTML = rows.join('') || '<tr><td colspan="5"><div class="empty-state">No contact folders found</div></td></tr>';
}

async function outlookShowContactFolderInfo(folderId) {
  openDetailsModal('📇 Contact Folder Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = document.getElementById('ol-token').value.trim();
    const f = await callApi(`https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/contactFolders/${folderId}?$select=id,displayName,parentFolderId`, token);
    openDetailsModal('📇 Contact Folder Info', detailsRows({
      'Folder Name': f.displayName,
      'Folder ID': f.id,
      'Parent Folder ID': f.parentFolderId
    }), f);
  } catch(e) { openDetailsModal('📇 Contact Folder Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

function outlookBackToContactFolders() {
  hideErr('ol-contacts-err');
  hide('ol-contacts-view'); show('ol-contact-folders-view');
  outlookCfSubBc('folders');
}

async function outlookOpenContacts(folderId, folderName) {
  const token = document.getElementById('ol-token').value.trim();
  OL.contactsFolder = folderId;
  hide('ol-contact-folders-view'); show('ol-contacts-view');
  hideErr('ol-contacts-err');
  outlookCfSubBc('contacts', folderName);
  document.getElementById('ol-contacts-search').value = '';
  const _rot = startLoadingRows('ol-contacts-tbody', 7, ['Fetching contacts…', 'Loading contact details…', 'Almost done…']);
  const url = folderId
    ? `https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/contactFolders/${folderId}/contacts?$top=200&$select=id,displayName,emailAddresses,businessPhones,mobilePhone,companyName,jobTitle,department`
    : `https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/contacts?$top=200&$select=id,displayName,emailAddresses,businessPhones,mobilePhone,companyName,jobTitle,department`;
  try {
    const data = await callApi(url, token);
    OL.contacts = data.value || [];
    document.getElementById('ol-contacts-cnt').textContent = `(${OL.contacts.length})`;
    stopLoadingRows(_rot);
    renderOlContacts();
  } catch(e) {
    stopLoadingRows(_rot);
    showErr('ol-contacts-err', 'Error loading contacts: ' + e.message);
    document.getElementById('ol-contacts-tbody').innerHTML = '';
  }
}

function renderOlContacts() {
  const q = (document.getElementById('ol-contacts-search').value||'').toLowerCase();
  let list = OL.contacts;
  if (q) list = list.filter(c =>
    (c.displayName||'').toLowerCase().includes(q) ||
    (c.emailAddresses||[]).some(e=>(e.address||'').toLowerCase().includes(q)) ||
    (c.id||'').toLowerCase().includes(q)
  );
  const tbody = document.getElementById('ol-contacts-tbody');
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state">No contacts found</div></td></tr>'; return; }
  tbody.innerHTML = list.map((c,i)=>`
    <tr>
      <td>${i+1}</td>
      <td>${esc(c.displayName||'—')}</td>
      <td>${esc((c.emailAddresses||[]).map(e=>e.address).join(', ')||'—')}</td>
      <td>${esc((c.businessPhones||[]).join(', ') || c.mobilePhone || '—')}</td>
      <td>${esc(c.companyName||'—')}</td>
      <td class="id-cell">${esc(c.id)}</td>
      <td><button class="btn-mini" onclick="outlookShowContactInfo('${esc(c.id)}')">ℹ️</button></td>
    </tr>`).join('');
}

async function outlookShowContactInfo(contactId) {
  openDetailsModal('👤 Contact Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = document.getElementById('ol-token').value.trim();
    const url = OL.contactsFolder
      ? `https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/contactFolders/${OL.contactsFolder}/contacts/${contactId}`
      : `https://graph.microsoft.com/v1.0/users/${OL.currentUser.id}/contacts/${contactId}`;
    const c = await callApi(url, token);
    openDetailsModal('👤 Contact Info', detailsRows({
      'Display Name': c.displayName,
      'Contact ID': c.id,
      'Email(s)': (c.emailAddresses||[]).map(e=>e.address).join(', '),
      'Business Phones': (c.businessPhones||[]).join(', '),
      'Mobile Phone': c.mobilePhone,
      'Company': c.companyName,
      'Job Title': c.jobTitle,
      'Department': c.department,
      'Personal Notes': c.personalNotes
    }), c);
  } catch(e) { openDetailsModal('👤 Contact Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ════════════════════════════════════════════════════
   GMAIL STATE
════════════════════════════════════════════════════ */
const GM = {
  users: [], statusFilter: new Set(), roleFilter: new Set(),
  currentUser: null, sub: 'mail',
  labels: [], currentLabel: null, mailsAll: [], mailsNextToken: null,
  calendars: [], currentCalendar: null, events: [], eventsNextToken: null, contacts: [],
  sortField: null, sortDir: 1
};

/* ── Single input, dropdown-selected token storage ── */
const GM_TOKENS = { admin: '', user: '' };

function gmailSwitchTokenType() {
  const type = document.getElementById('gm-token-type').value;
  document.getElementById('gm-token-label').textContent =
    type === 'admin' ? 'Admin Token (Directory API)' : 'User Token (per-user)';
  document.getElementById('gm-token-input').placeholder =
    type === 'admin' ? 'ya29.a0A... (admin token)' : "ya29.a0A... (token minted for the user you're viewing)";
  document.getElementById('gm-token-input').value = GM_TOKENS[type];
  document.getElementById('gm-fetch-btn').textContent = type === 'admin' ? 'Fetch Users' : 'Fetch Data';
}

function gmailStoreToken() {
  const type = document.getElementById('gm-token-type').value;
  GM_TOKENS[type] = document.getElementById('gm-token-input').value.trim();
}

/* ── Fetch Users ── */
async function gmailFetchUsers() {
  const type = document.getElementById('gm-token-type').value;
  if (type === 'user') { return gmailFetchSingleUserData(); }

  const adminToken = GM_TOKENS.admin;
  if (!adminToken) { showErr('gm-err', 'Select "Admin" in the dropdown and paste your Admin token first.'); return; }

  hideErr('gm-err');
  hide('gm-hub-view');
  showProg('gm-progress-wrap'); setProg('gm-progress', 10, 'Connecting to Admin Directory API…');
  document.getElementById('gm-fetch-btn').disabled = true;

  GM.users = []; GM.statusFilter = new Set(); GM.roleFilter = new Set();

  let url = 'https://admin.googleapis.com/admin/directory/v1/users?customer=my_customer&maxResults=500&projection=basic';
  try {
    while (url) {
      const data = await callApi(url, adminToken);
      GM.users.push(...(data.users || []));
      url = data.nextPageToken
        ? 'https://admin.googleapis.com/admin/directory/v1/users?customer=my_customer&maxResults=500&projection=basic&pageToken=' + data.nextPageToken
        : null;
      setProg('gm-progress', Math.min(90, 10 + GM.users.length / 50), `Fetching users… (${GM.users.length} loaded so far)`);
    }
  } catch(e) {
    const isPermIssue = /403|401|insufficientPermissions|Not Authorized|forbidden/i.test(e.message);
    const msg = isPermIssue
      ? 'This doesn\'t look like a valid Admin Directory token (or it lacks the admin.directory.user.readonly scope). If you actually have a per-user token instead, switch the dropdown to "User" — that skips the directory list entirely and goes straight into that one mailbox.'
      : 'Error fetching users: ' + e.message;
    showErr('gm-err', msg);
    hideProg('gm-progress-wrap');
    document.getElementById('gm-fetch-btn').disabled = false;
    return;
  }

  setProg('gm-progress', 100, `Done — ${GM.users.length} users loaded.`);
  setTimeout(() => hideProg('gm-progress-wrap'), 600);

  show('gm-users-view', 'gm-stats', 'gm-status-note', 'gm-search-wrap', 'gm-table-wrap');
  document.getElementById('gm-search').value = '';
  ['gm-fs-active','gm-fs-inactive','gm-fr-admin','gm-fr-user'].forEach(id => document.getElementById(id).checked = false);
  document.getElementById('gm-filters-panel').style.display = 'none';
  updateGmBadges();
  gmRenderUsers();
  document.getElementById('gm-fetch-btn').disabled = false;
}

function updateGmBadges() {
  const total    = GM.users.length;
  const active   = GM.users.filter(u => !u.suspended).length;
  const inactive = total - active;
  const admins   = GM.users.filter(u => u.isAdmin).length;
  const users    = total - admins;
  document.getElementById('gm-badge-all').textContent      = 'Total: ' + total;
  document.getElementById('gm-badge-active').textContent   = 'Active: ' + active;
  document.getElementById('gm-badge-inactive').textContent = 'Suspended: ' + inactive;
  document.getElementById('gm-badge-admins').textContent   = 'Admins: ' + admins;
  document.getElementById('gm-badge-users').textContent    = 'Users: ' + users;
  document.getElementById('gm-fc-active').textContent   = active;
  document.getElementById('gm-fc-inactive').textContent = inactive;
  document.getElementById('gm-fc-admin').textContent    = admins;
  document.getElementById('gm-fc-user').textContent     = users;
}

function gmailToggleFiltersPanel() {
  const p = document.getElementById('gm-filters-panel');
  p.style.display = p.style.display === 'none' ? 'block' : 'none';
}
function gmailToggleStatus(type) {
  GM.statusFilter.has(type) ? GM.statusFilter.delete(type) : GM.statusFilter.add(type);
  gmRenderUsers();
}
function gmailToggleRole(type) {
  GM.roleFilter.has(type) ? GM.roleFilter.delete(type) : GM.roleFilter.add(type);
  gmRenderUsers();
}
function gmailClearFilters() {
  GM.statusFilter.clear(); GM.roleFilter.clear();
  ['gm-fs-active','gm-fs-inactive','gm-fr-admin','gm-fr-user'].forEach(id => document.getElementById(id).checked = false);
  gmRenderUsers();
}

/* Single-select stat badges: clicking one clears the others and drives the same filter Sets */
function gmailStatClick(type) {
  GM.statusFilter.clear(); GM.roleFilter.clear();
  if (type === 'active' || type === 'inactive') GM.statusFilter.add(type);
  if (type === 'admin' || type === 'user') GM.roleFilter.add(type);
  ['gm-fs-active','gm-fs-inactive','gm-fr-admin','gm-fr-user'].forEach(id => document.getElementById(id).checked = false);
  if (type === 'active')   document.getElementById('gm-fs-active').checked = true;
  if (type === 'inactive') document.getElementById('gm-fs-inactive').checked = true;
  if (type === 'admin')    document.getElementById('gm-fr-admin').checked = true;
  if (type === 'user')     document.getElementById('gm-fr-user').checked = true;
  gmRenderUsers();
}

/* Highlights at most one stat badge, matching the current filter Sets */
function gmailSyncStatBadges() {
  const s = GM.statusFilter, r = GM.roleFilter;
  let active = 'all';
  if (s.size === 0 && r.size === 0) active = 'all';
  else if (s.size === 1 && r.size === 0) active = s.has('active') ? 'active' : 'inactive';
  else if (r.size === 1 && s.size === 0) active = r.has('admin') ? 'admin' : 'user';
  else active = null;
  const idMap = { all:'gm-badge-all', active:'gm-badge-active', inactive:'gm-badge-inactive', admin:'gm-badge-admins', user:'gm-badge-users' };
  Object.entries(idMap).forEach(([t, id]) => document.getElementById(id).classList.toggle('selected', t === active));
}

function gmailSortBy(field) {
  if (GM.sortField === field) GM.sortDir = -GM.sortDir; else { GM.sortField = field; GM.sortDir = 1; }
  gmRenderUsers();
}
function gmailApplySort(list) {
  if (!GM.sortField) return list;
  const getters = {
    email: (u) => u.primaryEmail || '',
    id: (u) => u.id || '',
    role: (u) => u.isAdmin ? 1 : 0,
    status: (u) => u.mailboxUnavailable ? 2 : (!u.suspended ? 0 : 1)
  };
  const get = getters[GM.sortField];
  const sorted = [...list].sort((a, b) => {
    const av = get(a), bv = get(b);
    if (typeof av === 'string') return av.localeCompare(bv) * GM.sortDir;
    return (av - bv) * GM.sortDir;
  });
  ['email','id','role','status'].forEach(f => {
    const el = document.getElementById('gm-sort-' + f);
    if (el) el.textContent = f === GM.sortField ? (GM.sortDir === 1 ? ' ▲' : ' ▼') : '';
  });
  return sorted;
}
function gmRenderUsers() {
  gmailSyncStatBadges();
  const q = (document.getElementById('gm-search').value||'').toLowerCase();
  let list = GM.users;
  if (GM.statusFilter.size) list = list.filter(u => GM.statusFilter.has(!u.suspended ? 'active' : 'inactive'));
  if (GM.roleFilter.size)   list = list.filter(u => GM.roleFilter.has(u.isAdmin ? 'admin' : 'user'));
  if (q) list = list.filter(u =>
    (u.name?.fullName||'').toLowerCase().includes(q) ||
    (u.primaryEmail||'').toLowerCase().includes(q) ||
    (u.id||'').toLowerCase().includes(q)
  );
  list = gmailApplySort(list);

  const tbody = document.getElementById('gm-tbody');
  document.getElementById('gm-showing-count').textContent = `Showing ${list.length} of ${GM.users.length}`;
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state">No users found</div></td></tr>';
    return;
  }
  tbody.innerHTML = list.map((u,i) => `
    <tr>
      <td>${i+1}</td>
      <td style="color:var(--cf-red); cursor:pointer" onclick="gmailOpenUserHub('${esc(u.primaryEmail)}','${esc(u.name?.fullName||u.primaryEmail)}')">${avatarHtml(u.name?.fullName||u.primaryEmail)}${esc(u.primaryEmail)}</td>
      <td class="id-cell">${esc(u.id)}</td>
      <td><button class="btn-mini" onclick="gmailShowUserInfo('${esc(u.id)}')">ℹ️ Info</button></td>
      <td><button class="btn-mini" onclick="gmailOpenUserHub('${esc(u.primaryEmail)}','${esc(u.name?.fullName||u.primaryEmail)}')">📂 Data</button></td>
      <td><span class="role-pill ${u.isAdmin ? 'admin' : 'user'}">${u.isAdmin ? 'Admin' : 'User'}</span></td>
      <td>${u.mailboxUnavailable ? '<span class="nomailbox-badge" title="Confirmed: this account has no working Gmail service">No Mailbox</span>' : (!u.suspended ? '<span class="active-badge">Active</span>' : '<span class="inactive-badge">Suspended</span>')}</td>
    </tr>`).join('');
}

/* ── User Info modal (Admin Directory API, reuses shared Details modal) ── */
async function gmailShowUserInfo(userKey) {
  openDetailsModal('👤 User Info', '<div class="empty-state">Loading…</div>');
  try {
    const u = await callApi(`https://admin.googleapis.com/admin/directory/v1/users/${encodeURIComponent(userKey)}`, GM_TOKENS.admin);
    let html = detailsRows({
      'Name': u.name?.fullName,
      'Email': u.primaryEmail,
      'User ID': u.id,
      'Status': !u.suspended ? 'Active' : 'Suspended',
      'Role': u.isAdmin ? 'Admin' : 'User',
      'Org Unit': u.orgUnitPath,
      'Last Login': u.lastLoginTime ? new Date(u.lastLoginTime).toLocaleString() : '',
      'Created': u.creationTime ? new Date(u.creationTime).toLocaleString() : '',
      'Phone': (u.phones||[]).map(p=>p.value).join(', ')
    });
    try {
      const groupsData = await callApi(`https://admin.googleapis.com/admin/directory/v1/groups?userKey=${encodeURIComponent(u.primaryEmail)}`, GM_TOKENS.admin);
      const groups = (groupsData.groups || []).map(g => g.name || g.email).filter(Boolean);
      if (groups.length) {
        html += `<div class="section-hdr" style="margin-top:16px;font-size:13px">👥 Group Memberships (${groups.length})</div>`;
        html += `<div class="mail-body-box" style="max-height:160px">${groups.map(esc).join('<br>')}</div>`;
      }
    } catch(e) { /* group lookup is best-effort; skip silently if permission is missing */ }
    try {
      const quotaMb = await gmailGetMailboxUsage(GM_TOKENS.admin, u.primaryEmail);
      if (quotaMb != null) {
        html += `<div class="section-hdr" style="margin-top:16px;font-size:13px">💾 Mailbox Storage</div>`;
        html += detailsRows({ 'Used (Gmail + Drive + Photos)': quotaMb + ' MB' });
        html += `<div style="font-size:11px;color:var(--cf-muted);margin-top:-4px">Google Workspace pools storage org-wide, so a per-user total isn't exposed by this API.</div>`;
      }
    } catch(e) { /* usage report is best-effort; needs admin.reports.usage.readonly -- skip silently if unavailable */ }
    openDetailsModal('👤 User Info', html, u);
  } catch(e) { openDetailsModal('👤 User Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ── User Info for the mailbox that is open (works with a plain per-user token, no admin needed) ── */
/* Each source needs different permissions, so every one is tried independently and whatever the token
   is allowed to read gets shown. */
async function gmailFetchOwnerInfo() {
  const token = GM_TOKENS.user;
  const src = {};
  const attempt = async (name, url) => {
    try { src[name] = { ok: true, data: await callApi(url, token) }; }
    catch (e) { src[name] = { ok: false, error: friendlyApiError(e.message) }; }
  };
  await Promise.all([
    attempt('Gmail profile',    'https://gmail.googleapis.com/gmail/v1/users/me/profile'),
    attempt('Google account',   'https://openidconnect.googleapis.com/v1/userinfo'),
    attempt('Primary calendar', 'https://www.googleapis.com/calendar/v3/calendars/primary')
  ]);
  return src;
}
async function gmailShowHubUserInfo() {
  const email = GM.currentUser && GM.currentUser.email;
  // Opened from the admin directory: same full profile as the Info button in the Users list.
  if (GM_TOKENS.admin && email && email !== 'me') { gmailShowUserInfo(email); return; }
  if (!GM_TOKENS.user) { openDetailsModal('👤 User Info', '<div class="err-box visible">Paste a User token first.</div>'); return; }
  openDetailsModal('👤 User Info', '<div class="empty-state">Loading…</div>');
  const src = await gmailFetchOwnerInfo();
  const prof = src['Gmail profile'].ok ? src['Gmail profile'].data : {};
  const acct = src['Google account'].ok ? src['Google account'].data : {};
  const cal  = src['Primary calendar'].ok ? src['Primary calendar'].data : {};
  const rows = {
    'Name': acct.name,
    'Email': prof.emailAddress || acct.email || cal.id,
    'Email verified': acct.email_verified == null ? '' : (acct.email_verified ? 'Yes' : 'No'),
    'Google account ID': acct.sub,
    'Workspace domain': acct.hd,
    'Locale': acct.locale,
    'Time zone': cal.timeZone,
    'Total messages': prof.messagesTotal,
    'Total threads': prof.threadsTotal,
    'History ID': prof.historyId
  };
  const shown = Object.fromEntries(Object.entries(rows).filter(([, v]) => v != null && v !== ''));
  const failed = Object.entries(src).filter(([, r]) => !r.ok);
  let html = Object.keys(shown).length
    ? detailsRows(shown)
    : '<div class="err-box visible">This token isn\'t allowed to read any profile details. Generate it with a Gmail, Calendar or profile/email scope.</div>';
  html += `<div class="section-hdr" style="margin-top:16px;font-size:13px">🔎 Where this came from</div>` +
    Object.entries(src).map(([name, r]) => r.ok
      ? `<div style="font-size:12px;color:var(--cf-text);margin-top:4px">✅ ${esc(name)}</div>`
      : `<div style="font-size:12px;color:var(--cf-muted);margin-top:4px">⚠️ ${esc(name)} — ${esc(String(r.error).split('\n')[0].slice(0, 150))}</div>`).join('');
  const raw = {};
  Object.entries(src).forEach(([name, r]) => { if (r.ok) raw[name] = r.data; });
  openDetailsModal('👤 User Info', html, Object.keys(raw).length ? raw : null);
}
/* In User mode the header would otherwise just say "(token owner)": look up the real address in the background. */
async function gmailResolveTokenOwner() {
  const token = GM_TOKENS.user;
  if (!token) return;
  let who = null;
  try { who = (await callApi('https://gmail.googleapis.com/gmail/v1/users/me/profile', token)).emailAddress; } catch (e) {}
  if (!who) { try { who = (await callApi('https://openidconnect.googleapis.com/v1/userinfo', token)).email; } catch (e) {} }
  if (who && GM.currentUser && GM.currentUser.email === 'me') { GM.currentUser.displayName = who; gmailHubBreadcrumb(); }
}

function gmailExportCSV() {
  exportListCSV({ tbody: 'gm-tbody', data: GM.users, idFn: u => u.id, noun: 'users', filename: 'gmail-users.csv',
    header: ['#','Email','User ID','Role','Status'],
    row: (u,i) => [i+1, u.primaryEmail||'', u.id||'', u.isAdmin?'Admin':'User', u.mailboxUnavailable ? 'No Mailbox' : (!u.suspended?'Active':'Suspended')] });
}
function gmailExportLabelsCSV() {
  exportListCSV({ tbody: 'gm-labels-tbody', data: GM.labels, idFn: l => l.id, noun: 'labels', filename: 'gmail-labels.csv',
    header: ['#','Label Name','Label ID','Type','Messages','Unread'],
    row: (l,i) => [i+1, l.name||'', l.id||'', l.type||'', l.messagesTotal??'', l.messagesUnread??''] });
}
function gmailExportMailsCSV() {
  exportListCSV({ tbody: 'gm-mails-tbody', data: GM.mailsAll, idFn: m => m.id, limit: Settings.pageSize, noun: 'messages', filename: 'gmail-messages.csv',
    header: ['#','Subject','From','Date','Message ID'],
    row: (m,i) => [i+1, getHeader(m,'Subject'), getHeader(m,'From'), getHeader(m,'Date'), m.id||''] });
}
function gmailExportEventsCSV() {
  exportListCSV({ tbody: 'gm-events-tbody', data: GM.events, idFn: e => e.id, limit: Settings.eventsPageSize, noun: 'events', filename: 'gmail-events.csv',
    header: ['#','Title','Organizer','Start','Location','Event ID'],
    row: (e,i) => [i+1, e.summary||'', e.organizer?.email||'', e.start?.dateTime||e.start?.date||'', e.location||'', e.id||''] });
}
function gmailExportContactsCSV() {
  exportListCSV({ tbody: 'gm-contacts-tbody', data: GM.contacts, idFn: c => c.resourceName, noun: 'contacts', filename: 'gmail-contacts.csv',
    header: ['#','Name','Email','Phone','Organization','Contact ID'],
    row: (c,i) => [i+1, c.names?.[0]?.displayName||'', (c.emailAddresses||[]).map(e=>e.value).join('; '), (c.phoneNumbers||[]).map(p=>p.value).join('; '), c.organizations?.[0]?.name||'', c.resourceName||''] });
}

/* ── User Hub (Mail / Calendar / Contacts) ── */
/* "User" mode: skip the directory list entirely and jump straight into one mailbox,
   using only the per-user token — no Admin token or directory access required at all. */
function gmailFetchSingleUserData() {
  const token = GM_TOKENS.user;
  hideErr('gm-err');
  if (!token) { showErr('gm-err', 'Paste the User token first.'); return; }

  // Gmail's API accepts the literal value "me" for whichever mailbox the token belongs to.
  hide('gm-users-view');
  GM.users = [];
  gmailOpenUserHub('me', '(token owner)');
  gmailResolveTokenOwner();
}

function gmailOpenUserHub(email, displayName) {
  auditLog('open_mailbox', 'gmail: ' + (email === 'me' ? '(token owner)' : email));
  GM.currentUser = { email, displayName };
  GM.labels = []; GM.currentLabel = null; GM.mailsAll = []; GM.mailsNextToken = null;
  GM.calendars = []; GM.currentCalendar = null; GM.events = []; GM.contacts = [];

  hide('gm-users-view');
  show('gm-hub-view');
  gmailHubBreadcrumb();
  gmailSwitchSub('mail');
}

function gmailHubBreadcrumb() {
  document.getElementById('gm-hub-bc').innerHTML = `
    <span class="bc-item" onclick="gmailBackToUsers()">Users</span>
    <span class="bc-sep">›</span>
    <span class="bc-item current">${esc(GM.currentUser.displayName)}</span>`;
}

function gmailBackToUsers() {
  hideErr('gm-err');
  hide('gm-hub-view');
  show('gm-users-view');
  gmRenderUsers();
}

function gmailSwitchSub(sub) {
  GM.sub = sub;
  document.querySelectorAll('#gm-subnav .subnav-btn').forEach(b => b.classList.toggle('active', b.dataset.sub === sub));
  hide('gm-sub-mail','gm-sub-calendar','gm-sub-contacts');
  show('gm-sub-'+sub);
  if (sub === 'mail' && !GM.labels.length) gmailLoadLabelsRoot();
  if (sub === 'calendar' && !GM.calendars.length) gmailLoadCalendarsRoot();
  if (sub === 'contacts' && !GM.contacts.length) gmailLoadContacts();
}

/* Re-fetch the root list of whichever section (Mail/Calendar/Contacts) is currently open */
function gmailRefreshHub() {
  if (GM.sub === 'mail') { GM.labels = []; gmailLoadLabelsRoot(); }
  else if (GM.sub === 'calendar') { GM.calendars = []; gmailLoadCalendarsRoot(); }
  else if (GM.sub === 'contacts') { GM.contacts = []; gmailLoadContacts(); }
}

function gmailRequireToken(errId) {
  const t = GM_TOKENS.user;
  if (!t) showErr(errId, 'Select "User" in the dropdown and paste a token minted for this user.');
  return t;
}
function gmailUserModeHint(errMessage, fallbackMsg) {
  const isPermIssue = /403|401|insufficientPermissions|Not Authorized|forbidden/i.test(errMessage);
  const type = document.getElementById('gm-token-type').value;
  if (isPermIssue && type === 'user') {
    return 'This token can\'t access this mailbox directly — it may be an Admin Directory token rather than a per-user token. If you meant to browse the user directory instead, switch the dropdown to "Admin".';
  }
  return fallbackMsg;
}

/* ══════════════════ MAIL: Labels -> Messages ══════════════════ */
function gmailMailSubBc(view, labelName) {
  const bc = document.getElementById('gm-mail-subbc');
  if (view === 'labels') bc.innerHTML = `<span class="bc-item current">Labels</span>`;
  else bc.innerHTML = `<span class="bc-item" onclick="gmailBackToLabels()">Labels</span> <span class="bc-sep">›</span> <span class="bc-item current">${esc(labelName)}</span>`;
}

async function gmailLoadLabelsRoot() {
  hide('gm-mails-view'); show('gm-labels-view');
  hideErr('gm-label-err');
  gmailMailSubBc('labels');
  document.getElementById('gm-labels-search').value = '';
  const token = gmailRequireToken('gm-label-err');
  if (!token) { document.getElementById('gm-labels-tbody').innerHTML = '<tr><td colspan="7"><div class="empty-state">Gmail token required</div></td></tr>'; return; }

  const _rot = startLoadingRows('gm-labels-tbody', 8, ['Connecting to Gmail…', 'Fetching labels…', 'Counting messages…']);
  try {
    const data = await callApi(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(GM.currentUser.email)}/labels`, token);
    GM.labels = (data.labels || []).sort((a,b) => (a.name||'').localeCompare(b.name||''));
    document.getElementById('gm-labels-cnt').textContent = `(${GM.labels.length})`;
    stopLoadingRows(_rot);
    renderGmLabels();
  } catch(e) {
    stopLoadingRows(_rot);
    gmailFlagMailboxIssue(e.message);
    showErr('gm-label-err', gmailUserModeHint(e.message, 'Error loading labels: ' + e.message));
    document.getElementById('gm-labels-tbody').innerHTML = '';
  }
}

function renderGmLabels() {
  const q = (document.getElementById('gm-labels-search').value||'').toLowerCase();
  let list = GM.labels;
  if (q) list = list.filter(l => (l.name||'').toLowerCase().includes(q) || (l.id||'').toLowerCase().includes(q));
  const tbody = document.getElementById('gm-labels-tbody');
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="8"><div class="empty-state">No labels found</div></td></tr>'; return; }
  tbody.innerHTML = list.map((l,i) => `
    <tr>
      <td>${i+1}</td>
      <td><span class="name-link" onclick="gmailOpenMails('${esc(l.id)}','${esc(l.name)}')">${esc(l.name)}</span></td>
      <td class="id-cell">${esc(l.id)}</td>
      <td style="font-size:11px;color:#6b7280">${esc(l.type||'user')}</td>
      <td>${l.messagesTotal!=null ? `<span class="count-pill">${l.messagesTotal}</span>` : '—'}</td>
      <td>${l.messagesUnread!=null ? `<span class="count-pill">${l.messagesUnread}</span>` : '—'}</td>
      <td><button class="btn-mini" onclick="gmailShowLabelInfo('${esc(l.id)}')">ℹ️</button></td>
      <td><button class="btn-mini" onclick="gmailOpenMails('${esc(l.id)}','${esc(l.name)}')">📂</button></td>
    </tr>`).join('');
}

/* ── Mail: Messages ── */
/* Per-label detail (the bulk labels.list() call doesn't include message counts —
   only labels.get() on a specific label does, which is also what lets you copy its raw JSON) */
async function gmailShowLabelInfo(labelId) {
  openDetailsModal('🏷️ Label Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = GM_TOKENS.user;
    const l = await callApi(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(GM.currentUser.email)}/labels/${encodeURIComponent(labelId)}`, token);
    const html = detailsRows({
      'Name': l.name,
      'Label ID': l.id,
      'Type': l.type,
      'Total Messages': l.messagesTotal,
      'Unread Messages': l.messagesUnread,
      'Total Threads': l.threadsTotal,
      'Unread Threads': l.threadsUnread,
      'Message List Visibility': l.messageListVisibility,
      'Label List Visibility': l.labelListVisibility,
      'Background Color': l.color?.backgroundColor,
      'Text Color': l.color?.textColor
    });
    openDetailsModal('🏷️ Label Info', html, l);
  } catch(e) { openDetailsModal('🏷️ Label Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

async function gmailOpenMails(labelId, labelName) {
  GM.currentLabel = { id: labelId, name: labelName };
  GM.mailsNextToken = null; GM.mailsAll = [];

  hide('gm-labels-view'); show('gm-mails-view');
  hideErr('gm-mail-err');
  gmailMailSubBc('mails', labelName);
  document.getElementById('gm-mails-search').value = '';
  document.getElementById('gm-mails-cnt').textContent = '';
  const _rot = startLoadingRows('gm-mails-tbody', 6, ['Requesting message list…', 'Fetching message details…', 'Almost done…']);

  await gmailLoadPage(null, true, _rot);
}

function gmailBackToLabels() {
  hideErr('gm-mail-err');
  hide('gm-mails-view'); show('gm-labels-view');
  gmailMailSubBc('labels');
}

async function gmailLoadPage(pageToken, first=false, _rot=null) {
  const token = GM_TOKENS.user;
  const email = GM.currentUser.email;
  const labelId = GM.currentLabel.id;

  let url = `https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(email)}/messages?labelIds=${encodeURIComponent(labelId)}&maxResults=${Settings.pageSize}`;
  if (pageToken) url += '&pageToken=' + pageToken;

  try {
    const listData = await callApi(url, token);
    const msgIds = (listData.messages || []).map(m => m.id);
    GM.mailsNextToken = listData.nextPageToken || null;

    if (!msgIds.length) {
      if (_rot) stopLoadingRows(_rot);
      if (first) document.getElementById('gm-mails-tbody').innerHTML = '<tr><td colspan="6"><div class="empty-state">No messages in this label</div></td></tr>';
      return;
    }

    const details = [];
    for (let i = 0; i < msgIds.length; i += 5) {
      const batch = msgIds.slice(i, i+5);
      const results = await Promise.all(batch.map(id =>
        callApi(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(email)}/messages/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`, token)
          .catch(() => null)
      ));
      details.push(...results.filter(Boolean));
    }
    GM.mailsAll = GM.mailsAll.concat(details);
    if (_rot) stopLoadingRows(_rot);
    gmRenderMails();
  } catch(e) {
    if (_rot) stopLoadingRows(_rot);
    showErr('gm-mail-err', 'Error loading messages: ' + e.message);
  }
}

function gmRenderMails() {
  const q = (document.getElementById('gm-mails-search').value||'').toLowerCase();
  let list = GM.mailsAll;
  if (q) list = list.filter(m =>
    (getHeader(m,'Subject')||'').toLowerCase().includes(q) ||
    (getHeader(m,'From')||'').toLowerCase().includes(q) ||
    (m.id||'').toLowerCase().includes(q)
  );
  const tbody = document.getElementById('gm-mails-tbody');
  document.getElementById('gm-mails-cnt').textContent = `(${GM.mailsAll.length} loaded)`;
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="6"><div class="empty-state">No messages found</div></td></tr>'; return; }
  let html = list.map((m,i) => `
    <tr>
      <td>${i+1}</td>
      <td>${esc(getHeader(m,'Subject')||'(no subject)')}</td>
      <td>${esc(getHeader(m,'From'))}</td>
      <td data-v="${esc(getHeader(m,'Date'))}" style="white-space:nowrap;font-size:12px">${esc(getHeader(m,'Date'))}</td>
      <td class="id-cell">${esc(m.id)}</td>
      <td><button class="btn-mini" onclick="gmailShowMailDetail('${esc(m.id)}')">ℹ️</button></td>
    </tr>`).join('');
  tbody.innerHTML = html;
}

/* ── Mail: full message detail modal ── */
async function gmailShowMailDetail(msgId) {
  auditLog('view_message', 'gmail message ' + msgId);
  openDetailsModal('📧 Message Details', '<div class="empty-state">Loading…</div>');
  try {
    const token = GM_TOKENS.user;
    const email = GM.currentUser.email;
    const m = await callApi(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(email)}/messages/${msgId}?format=full`, token);
    let html = detailsRows({
      'Subject': getHeader(m,'Subject'),
      'From': getHeader(m,'From'),
      'To': getHeader(m,'To'),
      'Cc': getHeader(m,'Cc'),
      'Bcc': getHeader(m,'Bcc'),
      'Reply-To': getHeader(m,'Reply-To'),
      'Date': getHeader(m,'Date'),
      'Snippet': m.snippet,
      'Labels': (m.labelIds||[]).join(', '),
      'Is Unread': (m.labelIds||[]).includes('UNREAD') ? 'Yes' : 'No',
      'Size (estimated)': formatBytes(m.sizeEstimate),
      'Internal Date': m.internalDate ? new Date(parseInt(m.internalDate,10)).toLocaleString() : '',
      'Message ID': msgId,
      'Thread ID': m.threadId,
      'History ID': m.historyId
    });
    const body = gmailExtractBody(m.payload);
    if (body.content) {
      html += body.type === 'html'
        ? `<div class="mail-body-box">${body.content}</div>`
        : `<div class="mail-body-box" style="white-space:pre-wrap">${esc(body.content)}</div>`;
    }
    html += attachmentsHtml(gmailExtractAttachments(m.payload), { platform: 'gmail', msgId });
    openDetailsModal('📧 Message Details', html, m);
  } catch(e) { openDetailsModal('📧 Message Details', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ══════════════════ CALENDAR: Calendars -> Events ══════════════════ */
function gmailCalSubBc(view, calName) {
  const bc = document.getElementById('gm-cal-subbc');
  if (view === 'calendars') bc.innerHTML = `<span class="bc-item current">Calendars</span>`;
  else bc.innerHTML = `<span class="bc-item" onclick="gmailBackToCalendars()">Calendars</span> <span class="bc-sep">›</span> <span class="bc-item current">${esc(calName)}</span>`;
}

async function gmailLoadCalendarsRoot() {
  hide('gm-events-view'); show('gm-calendars-view');
  hideErr('gm-cal-err');
  gmailCalSubBc('calendars');
  document.getElementById('gm-calendars-search').value = '';
  const token = gmailRequireToken('gm-cal-err');
  if (!token) { document.getElementById('gm-calendars-tbody').innerHTML = '<tr><td colspan="5"><div class="empty-state">Gmail token required</div></td></tr>'; return; }

  const _rot = startLoadingRows('gm-calendars-tbody', 5, ['Connecting to Google Calendar…', 'Fetching calendars…']);
  try {
    const data = await callApi(`https://www.googleapis.com/calendar/v3/users/me/calendarList`, token);
    GM.calendars = data.items || [];
    document.getElementById('gm-calendars-cnt').textContent = `(${GM.calendars.length})`;
    stopLoadingRows(_rot);
    renderGmCalendars();
  } catch(e) {
    stopLoadingRows(_rot);
    gmailFlagMailboxIssue(e.message);
    showErr('gm-cal-err', gmailUserModeHint(e.message, 'Error loading calendars: ' + e.message));
    document.getElementById('gm-calendars-tbody').innerHTML = '';
  }
}

function renderGmCalendars() {
  const q = (document.getElementById('gm-calendars-search').value||'').toLowerCase();
  let list = GM.calendars;
  if (q) list = list.filter(c => (c.summary||'').toLowerCase().includes(q) || (c.id||'').toLowerCase().includes(q));
  const tbody = document.getElementById('gm-calendars-tbody');
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="5"><div class="empty-state">No calendars found</div></td></tr>'; return; }
  tbody.innerHTML = list.map((c,i)=>`
    <tr>
      <td>${i+1}</td>
      <td><span class="name-link" onclick="gmailOpenCalendarEvents('${esc(c.id)}','${esc(c.summary)}')">${esc(c.summary)}</span>${c.primary ? ' <span class="count-pill">Primary</span>' : ''}</td>
      <td class="id-cell">${esc(c.id)}</td>
      <td><button class="btn-mini" onclick="gmailShowCalendarInfo('${esc(c.id)}')">ℹ️</button></td>
      <td><button class="btn-mini" onclick="gmailOpenCalendarEvents('${esc(c.id)}','${esc(c.summary)}')">📂</button></td>
    </tr>`).join('');
}

async function gmailShowCalendarInfo(calendarId) {
  openDetailsModal('📅 Calendar Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = GM_TOKENS.user;
    const c = await callApi(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}`, token);
    openDetailsModal('📅 Calendar Info', detailsRows({
      'Summary': c.summary,
      'Calendar ID': c.id,
      'Description': c.description,
      'Time Zone': c.timeZone,
      'Location': c.location
    }), c);
  } catch(e) { openDetailsModal('📅 Calendar Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

function gmailBackToCalendars() {
  hideErr('gm-events-err');
  hide('gm-events-view'); show('gm-calendars-view');
  gmailCalSubBc('calendars');
}

async function gmailOpenCalendarEvents(calendarId, calName) {
  GM.currentCalendar = { id: calendarId, name: calName };
  GM.events = []; GM.eventsNextToken = null;
  hide('gm-calendars-view'); show('gm-events-view');
  hideErr('gm-events-err');
  gmailCalSubBc('events', calName);
  document.getElementById('gm-events-search').value = '';
  document.getElementById('gm-events-cnt').textContent = '';
  const _rot = startLoadingRows('gm-events-tbody', 7, ['Fetching events…', 'Sorting by date…', 'Almost done…']);
  await gmailLoadEvents(true, _rot);
}
async function gmailLoadEvents(first=false, _rot=null) {
  const token = GM_TOKENS.user;
  const calendarId = GM.currentCalendar.id;
  let url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?maxResults=${Settings.eventsPageSize}&singleEvents=true&orderBy=startTime`;
  if (!first && GM.eventsNextToken) url += `&pageToken=${encodeURIComponent(GM.eventsNextToken)}`;
  try {
    const data = await callApi(url, token);
    GM.events = GM.events.concat(data.items || []);
    GM.eventsNextToken = data.nextPageToken || null;
    if (_rot) stopLoadingRows(_rot);
    renderGmEvents();
  } catch(e) {
    if (_rot) stopLoadingRows(_rot);
    showErr('gm-events-err', 'Error loading events: ' + e.message);
    document.getElementById('gm-events-tbody').innerHTML = '';
  }
}

function renderGmEvents() {
  const q = (document.getElementById('gm-events-search').value||'').toLowerCase();
  let list = GM.events;
  if (q) list = list.filter(e =>
    (e.summary||'').toLowerCase().includes(q) ||
    (e.organizer?.email||'').toLowerCase().includes(q) ||
    (e.id||'').toLowerCase().includes(q)
  );
  const tbody = document.getElementById('gm-events-tbody');
  document.getElementById('gm-events-cnt').textContent = `(${GM.events.length} loaded)`;
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state">No events found</div></td></tr>'; return; }
  let html = list.map((e,i)=>`
    <tr>
      <td>${i+1}</td>
      <td>${esc(e.summary||'(no title)')}</td>
      <td>${esc(e.organizer?.email||'—')}</td>
      <td data-v="${esc(e.start?.dateTime || e.start?.date || '')}" style="white-space:nowrap;font-size:12px">${esc(e.start?.dateTime || e.start?.date || '—')}</td>
      <td>${esc(e.location||'—')}</td>
      <td class="id-cell">${esc(e.id)}</td>
      <td><button class="btn-mini" onclick="gmailShowEventDetail('${esc(e.id)}')">ℹ️</button></td>
    </tr>`).join('');
  tbody.innerHTML = html;
}

async function gmailShowEventDetail(eventId) {
  openDetailsModal('📅 Event Details', '<div class="empty-state">Loading…</div>');
  try {
    const token = GM_TOKENS.user;
    const calendarId = GM.currentCalendar?.id || 'primary';
    const ev = await callApi(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${eventId}`, token);
    const attendees = (ev.attendees||[]).map(a=>a.email).join(', ');
    let html = detailsRows({
      'Title': ev.summary,
      'Event ID': eventId,
      'Organizer': ev.organizer?.email,
      'Attendees': attendees,
      'Start': ev.start?.dateTime || ev.start?.date,
      'End': ev.end?.dateTime || ev.end?.date,
      'Location': ev.location
    });
    if (ev.description) html += `<div class="mail-body-box" style="white-space:pre-wrap">${esc(ev.description)}</div>`;
    openDetailsModal('📅 Event Details', html, ev);
  } catch(e) { openDetailsModal('📅 Event Details', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* ══════════════════ CONTACTS (People API, flat) ══════════════════ */
async function gmailLoadContacts() {
  hideErr('gm-contacts-err');
  document.getElementById('gm-contacts-search').value = '';
  const token = gmailRequireToken('gm-contacts-err');
  if (!token) { document.getElementById('gm-contacts-tbody').innerHTML = '<tr><td colspan="7"><div class="empty-state">Gmail token required</div></td></tr>'; return; }

  const _rot = startLoadingRows('gm-contacts-tbody', 7, ['Connecting to People API…', 'Fetching contacts…', 'Almost done…']);
  try {
    const data = await callApi(`https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations&pageSize=300`, token);
    GM.contacts = data.connections || [];
    document.getElementById('gm-contacts-cnt').textContent = `(${GM.contacts.length})`;
    stopLoadingRows(_rot);
    renderGmContacts();
  } catch(e) {
    stopLoadingRows(_rot);
    showErr('gm-contacts-err', gmailUserModeHint(e.message, 'Error loading contacts: ' + e.message));
    document.getElementById('gm-contacts-tbody').innerHTML = '';
  }
}

function renderGmContacts() {
  const q = (document.getElementById('gm-contacts-search').value||'').toLowerCase();
  let list = GM.contacts;
  if (q) list = list.filter(c =>
    (c.names?.[0]?.displayName||'').toLowerCase().includes(q) ||
    (c.emailAddresses||[]).some(e=>(e.value||'').toLowerCase().includes(q)) ||
    (c.resourceName||'').toLowerCase().includes(q)
  );
  const tbody = document.getElementById('gm-contacts-tbody');
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="7"><div class="empty-state">No contacts found</div></td></tr>'; return; }
  tbody.innerHTML = list.map((c,i)=>{
    const name  = c.names?.[0]?.displayName || '—';
    const email = (c.emailAddresses||[]).map(e=>e.value).join(', ') || '—';
    const phone = (c.phoneNumbers||[]).map(p=>p.value).join(', ') || '—';
    const org   = c.organizations?.[0]?.name || '—';
    return `<tr>
      <td>${i+1}</td>
      <td>${esc(name)}</td>
      <td>${esc(email)}</td>
      <td>${esc(phone)}</td>
      <td>${esc(org)}</td>
      <td class="id-cell">${esc(c.resourceName)}</td>
      <td><button class="btn-mini" onclick="gmailShowContactInfo('${esc(c.resourceName)}')">ℹ️</button></td>
    </tr>`;
  }).join('');
}

async function gmailShowContactInfo(resourceName) {
  openDetailsModal('👤 Contact Info', '<div class="empty-state">Loading…</div>');
  try {
    const token = GM_TOKENS.user;
    const c = await callApi(`https://people.googleapis.com/v1/${resourceName}?personFields=names,emailAddresses,phoneNumbers,organizations,addresses,birthdays,biographies`, token);
    openDetailsModal('👤 Contact Info', detailsRows({
      'Name': c.names?.[0]?.displayName,
      'Contact ID': c.resourceName,
      'Email(s)': (c.emailAddresses||[]).map(e=>e.value).join(', '),
      'Phone(s)': (c.phoneNumbers||[]).map(p=>p.value).join(', '),
      'Organization': c.organizations?.[0]?.name,
      'Title': c.organizations?.[0]?.title,
      'Address': (c.addresses||[]).map(a=>a.formattedValue).join('; '),
      'Birthday': c.birthdays?.[0]?.text,
      'Notes': c.biographies?.[0]?.value
    }), c);
  } catch(e) { openDetailsModal('👤 Contact Info', `<div class="err-box visible">${esc(friendlyApiError(e.message))}</div>`); }
}

/* Close filter dropdowns when clicking outside them */
document.addEventListener('click', function(e) {
  const olPanel = document.getElementById('ol-filters-panel');
  if (olPanel && olPanel.style.display === 'block' && !e.target.closest('.filters-dd')) olPanel.style.display = 'none';
  const gmPanel = document.getElementById('gm-filters-panel');
  if (gmPanel && gmPanel.style.display === 'block' && !e.target.closest('.filters-dd')) gmPanel.style.display = 'none';
});

/* Click-to-copy on every .id-cell (Member ID, Folder ID, Message ID, Event ID, Contact ID, Label ID, Calendar ID) */
document.addEventListener('click', function(e) {
  const cell = e.target.closest('.id-cell');
  if (!cell || cell.classList.contains('copied')) return;
  const text = cell.textContent.trim();
  if (!text || text === '—') return;
  navigator.clipboard.writeText(text).then(() => {
    const original = cell.textContent;
    cell.textContent = '✓ Copied';
    cell.classList.add('copied');
    setTimeout(() => { cell.textContent = original; cell.classList.remove('copied'); }, 900);
  }).catch(() => {});
});

/* IDs are now truncated with ellipsis to save space — lazily add a native
   hover tooltip showing the full value the first time each cell is hovered. */
document.addEventListener('mouseover', function(e) {
  const cell = e.target.closest('.id-cell');
  if (cell && !cell.title) cell.title = cell.textContent.trim();
});

/* Escape key closes the Details modal (and any open filter dropdowns) */
document.addEventListener('keydown', function(e) {
  if (e.key !== 'Escape') return;
  if (ColFilter.isOpen()) { ColFilter.close(); return; }
  const toastModal = document.getElementById('toastDetailModalOverlay');
  if (toastModal && toastModal.style.display === 'flex') { closeToastDetailModal(); return; }
  const attModal = document.getElementById('attachmentModalOverlay');
  if (attModal && attModal.style.display === 'flex') { closeAttachmentModal(); return; }
  const modal = document.getElementById('detailsModalOverlay');
  if (modal && modal.style.display === 'flex') { closeDetailsModal(); return; }
  if (document.querySelector('.export-menu.open')) { closeExportDropdowns(); return; }
  const olPanel = document.getElementById('ol-filters-panel');
  if (olPanel && olPanel.style.display === 'block') { olPanel.style.display = 'none'; return; }
  const gmPanel = document.getElementById('gm-filters-panel');
  if (gmPanel && gmPanel.style.display === 'block') { gmPanel.style.display = 'none'; }
});

/* ════════════════════════════════════════════════════
   Browser Back/Forward should step ONE level back inside the tool
   (Messages -> Folders -> Hub -> Users), not leave the page entirely.
   This file has no history entries by default, so without this,
   pressing Back exits the app instead of navigating within it.
════════════════════════════════════════════════════ */
function isVisible(id) {
  const el = document.getElementById(id);
  return el && el.style.display !== 'none';
}
window.addEventListener('popstate', function() {
  if (isVisible('ol-hub-view')) {
    if (OL.sub === 'mail' && isVisible('ol-mails-view')) outlookBackToFolders();
    else if (OL.sub === 'calendar' && isVisible('ol-events-view')) outlookBackToCalendars();
    else if (OL.sub === 'contacts' && isVisible('ol-contacts-view')) outlookBackToContactFolders();
    else outlookBackToUsers();
  } else if (isVisible('gm-hub-view')) {
    if (GM.sub === 'mail' && isVisible('gm-mails-view')) gmailBackToLabels();
    else if (GM.sub === 'calendar' && isVisible('gm-events-view')) gmailBackToCalendars();
    else gmailBackToUsers();
  }
  history.pushState({navGuard: true}, '');
});
history.pushState({navGuard: true}, '');

/* ════════════════════════════════════════════════════
   Drag-to-resize columns. A small handle is appended to the right edge
   of every <th> (except the last in its row); dragging it resizes that
   column. On drag start, every column in that row is frozen to its
   current pixel width and the table's width is switched from 100% to
   auto, so resizing one column doesn't cause the others to silently
   rescale under table-layout:fixed.
════════════════════════════════════════════════════ */
/* ── Export dropdown (CSV / Excel) ── */
function toggleExportDropdown(id) {
  const menu = document.querySelector('#' + id + ' .export-menu');
  const isOpen = menu.classList.contains('open');
  closeExportDropdowns();
  if (!isOpen) menu.classList.add('open');
}
function closeExportDropdowns() {
  document.querySelectorAll('.export-menu.open').forEach(m => m.classList.remove('open'));
}
document.addEventListener('click', function(e) {
  if (!e.target.closest('.export-dropdown')) closeExportDropdowns();
});

/* ════════════════════════════════════════════════════
   Column filters. Every data column gets a funnel button in its header, and the operators offered
   depend on the kind of column: text (is / contains), ID (is / is not / contains … for a LIST of IDs),
   date (on / before / after / between), number (equals / greater / less) or a fixed set of choices.
   Filters hide non-matching rows of the loaded records, and exports honour them.
════════════════════════════════════════════════════ */
const ColFilter = {
  state: {},      // tbodyId -> { columnIndex -> filter }
  keep: null,     // tbodyId whose filters should survive the next startLoadingRows()
  cur: null,      // the column the popover is currently open for
  svg: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 2h14l-5.5 6.5V14l-3-1.5V8.5z"/></svg>',
  OPS: {
    text:   [['is', 'is'], ['contains', 'contains']],
    id:     [['is', 'is'], ['isNot', 'is not'], ['contains', 'contains'], ['notContains', 'does not contain'], ['startsWith', 'starts with'], ['endsWith', 'ends with']],
    choice: [['is', 'is'], ['isNot', 'is not']],
    date:   [['on', 'is on'], ['before', 'is before'], ['after', 'is after'], ['between', 'is between']],
    number: [['eq', 'equals'], ['gt', 'greater than'], ['lt', 'less than']]
  },
  typeOf(label) {
    if (!label || /^(#|Info|Data)$/i.test(label)) return null;
    if (label === 'Email ID') return 'text';                 // that column is the address itself, not an identifier
    if (/\bID$/.test(label)) return 'id';
    if (/^(Date|Start|End)$/i.test(label)) return 'date';
    if (/^(Total|Unread|Messages)$/i.test(label)) return 'number';
    if (/^(Read|Role|Status|Type)$/i.test(label)) return 'choice';
    return 'text';
  },
  opLabel(type, op) { return (this.OPS[type].find(o => o[0] === op) || [op, op])[1]; },
  parse(raw) { return [...new Set((raw || '').split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean))]; },
  isActive(tb) { const st = this.state[tb]; return !!(st && Object.keys(st).length); },
  cellText(td) {
    if (td.classList.contains('id-cell')) {
      const t = (td.classList.contains('copied') ? td.title : td.textContent).trim();
      return t === '—' ? '' : t;
    }
    return td.textContent.trim();
  },
  dayOf(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); },
  dayFromInput(str) { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d).getTime(); },

  test(f, td) {
    if (!td) return false;
    const text = this.cellText(td).toLowerCase();
    switch (f.type) {
      case 'id': {
        const v = f.values;
        if (f.op === 'is') return v.includes(text);
        if (f.op === 'isNot') return !v.includes(text);
        if (f.op === 'contains') return v.some(x => text.includes(x));
        if (f.op === 'notContains') return !v.some(x => text.includes(x));
        if (f.op === 'startsWith') return v.some(x => text.startsWith(x));
        return v.some(x => text.endsWith(x));
      }
      case 'text': return f.op === 'is' ? text === f.value : text.includes(f.value);
      case 'choice': return f.op === 'is' ? f.values.includes(text) : !f.values.includes(text);
      case 'number': {
        const n = parseFloat(text);
        if (isNaN(n)) return false;
        return f.op === 'eq' ? n === f.num : f.op === 'gt' ? n > f.num : n < f.num;
      }
      case 'date': {
        const t = td.dataset.v ? new Date(td.dataset.v) : null;
        if (!t || isNaN(t)) return false;
        const day = this.dayOf(t);
        if (f.op === 'on') return day === f.from;
        if (f.op === 'before') return day < f.from;
        if (f.op === 'after') return day > f.from;
        return day >= f.from && day <= f.to;
      }
    }
    return true;
  },
  applyToDom(tb) {
    const tbody = document.getElementById(tb);
    if (!tbody) return { total: 0, shown: 0 };
    tbody.querySelectorAll('tr.cf-empty').forEach(r => r.remove());
    const cols = Object.entries(this.state[tb] || {});
    const rows = Array.from(tbody.querySelectorAll('tr')).filter(tr => tr.querySelector('.id-cell'));
    let shown = 0;
    rows.forEach(tr => {
      const ok = cols.every(([idx, f]) => this.test(f, tr.children[idx]));
      if (ok) { shown++; if (tr.dataset.cfHidden) { tr.style.display = ''; delete tr.dataset.cfHidden; } }
      else { tr.style.display = 'none'; tr.dataset.cfHidden = '1'; }
    });
    if (cols.length && rows.length && !shown) {
      const n = tbody.closest('table').querySelectorAll('thead th').length;
      tbody.insertAdjacentHTML('afterbegin', `<tr class="cf-empty"><td colspan="${n}"><div class="empty-state">No loaded records match the filter</div></td></tr>`);
    }
    if (typeof Peek !== 'undefined') Peek.refresh(tb);
    return { total: rows.length, shown };
  },
  /* For exports: the records whose rows are currently visible, so a filtered table exports what you see. */
  applyToData(tb, arr, idFn) {
    if (!this.isActive(tb)) return arr;
    const tbody = document.getElementById(tb);
    const visible = new Set(Array.from(tbody.querySelectorAll('tr'))
      .filter(tr => tr.style.display !== 'none' && tr.querySelector('.id-cell'))
      .map(tr => this.cellText(tr.querySelector('.id-cell'))));
    return arr.filter(x => visible.has(String(idFn(x) == null ? '' : idFn(x))));
  },
  describe(f) {
    const op = this.opLabel(f.type, f.op);
    if (f.type === 'id') return `${op} · ${f.values.length} value${f.values.length === 1 ? '' : 's'}`;
    if (f.type === 'choice') return `${op} · ${f.values.length} option${f.values.length === 1 ? '' : 's'}`;
    if (f.type === 'text') return `${op} "${f.raw}"`;
    if (f.type === 'number') return `${op} ${f.raw}`;
    return `${op} ${f.rawFrom}${f.op === 'between' ? ' – ' + f.rawTo : ''}`;
  },
  refreshButtons(tb) {
    document.querySelectorAll('.col-filter-btn').forEach(btn => {
      if (btn.dataset.cfTbody !== tb) return;
      const f = (this.state[tb] || {})[btn.dataset.cfCol];
      btn.classList.toggle('active', !!f);
      const count = f && (f.type === 'id' || f.type === 'choice') ? `<span>${f.values.length}</span>` : '';
      btn.innerHTML = this.svg + count;
      btn.title = f ? `Filter: ${this.describe(f)} — click to edit` : 'Filter by ' + btn.dataset.cfLabel;
    });
  },
  reset(tb) {
    if (!this.state[tb]) return;
    delete this.state[tb];
    this.refreshButtons(tb);
    this.applyToDom(tb);
  },

  /* ── popover ── */
  pop() {
    let pop = document.getElementById('colFilterPopover');
    if (pop) return pop;
    pop = document.createElement('div');
    pop.id = 'colFilterPopover';
    pop.className = 'col-filter-pop';
    pop.innerHTML = `
      <div class="cf-title">Filter <span id="cfColName"></span></div>
      <select id="cfOp" class="token-select" style="width:100%;margin-top:8px"></select>
      <div id="cfBody"></div>
      <div class="cf-hint" id="cfHint"></div>
      <div class="cf-actions">
        <button type="button" class="btn-mini" id="cfClear">Clear</button>
        <button type="button" class="btn-mini cf-apply" id="cfApply">Apply</button>
      </div>`;
    document.body.appendChild(pop);
    document.getElementById('cfApply').addEventListener('click', () => this.apply());
    document.getElementById('cfClear').addEventListener('click', () => this.clear());
    pop.addEventListener('change', e => { if (e.target.id === 'cfOp') this.syncOpUi(); });
    pop.addEventListener('input', e => { if (e.target.id === 'cfText' && this.cur && this.cur.type === 'id') this.updateHint(); });
    pop.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      const t = e.target;
      if (t.tagName === 'TEXTAREA' ? (e.ctrlKey || e.metaKey) : (t.tagName === 'INPUT')) { e.preventDefault(); this.apply(); }
    });
    return pop;
  },
  isOpen() { const pop = document.getElementById('colFilterPopover'); return !!(pop && pop.style.display === 'block'); },
  close() { const pop = document.getElementById('colFilterPopover'); if (pop) pop.style.display = 'none'; },
  updateHint() {
    const hint = document.getElementById('cfHint');
    if (!this.cur || this.cur.type !== 'id') { hint.textContent = ''; return; }
    const n = this.parse(document.getElementById('cfText').value).length;
    hint.textContent = n ? `${n} unique value${n === 1 ? '' : 's'} detected · Ctrl+Enter to apply` : 'Nothing entered yet';
  },
  syncOpUi() {
    if (!this.cur || this.cur.type !== 'date') return;
    const between = document.getElementById('cfOp').value === 'between';
    document.getElementById('cfToRow').style.display = between ? '' : 'none';
    document.getElementById('cfFromLab').textContent = between ? 'From' : 'Date';
  },
  fillBody(f) {
    const { type, tb, idx } = this.cur;
    const body = document.getElementById('cfBody');
    if (type === 'id') {
      body.innerHTML = `<textarea id="cfText" rows="5" placeholder="Paste one or more IDs — separate with commas, spaces or new lines">${esc(f ? f.raw : '')}</textarea>`;
    } else if (type === 'text') {
      body.innerHTML = `<input type="text" id="cfText" placeholder="Type text…" value="${esc(f ? f.raw : '')}">`;
    } else if (type === 'number') {
      body.innerHTML = `<input type="number" id="cfNum" placeholder="Type a number…" value="${esc(f ? f.raw : '')}">`;
    } else if (type === 'date') {
      body.innerHTML = `
        <div class="cf-row"><span class="cf-lab" id="cfFromLab">Date</span><input type="date" id="cfFrom" value="${esc(f ? f.rawFrom : '')}"></div>
        <div class="cf-row" id="cfToRow" style="display:none"><span class="cf-lab">To</span><input type="date" id="cfTo" value="${esc(f ? (f.rawTo || '') : '')}"></div>`;
    } else {
      const seen = new Map();
      document.getElementById(tb).querySelectorAll('tr').forEach(tr => {
        if (!tr.querySelector('.id-cell')) return;
        const t = this.cellText(tr.children[idx]);
        if (t) seen.set(t.toLowerCase(), t);
      });
      const chosen = new Set(f ? f.values : []);
      const opts = [...seen.entries()].sort((x, y) => x[1].localeCompare(y[1]));
      body.innerHTML = opts.length
        ? `<div class="cf-checks">${opts.map(([k, label]) => `<label><input type="checkbox" value="${esc(label)}" ${chosen.has(k) ? 'checked' : ''}> ${esc(label)}</label>`).join('')}</div>`
        : '<div class="cf-hint">No values loaded yet.</div>';
    }
  },
  openFor(btn) {
    const tb = btn.dataset.cfTbody, idx = btn.dataset.cfCol, type = btn.dataset.cfType, label = btn.dataset.cfLabel;
    const pop = this.pop();
    if (this.isOpen() && this.cur && this.cur.tb === tb && this.cur.idx === idx) { this.close(); return; }
    this.cur = { tb, idx, type, label };
    const f = (this.state[tb] || {})[idx];
    document.getElementById('cfColName').textContent = label;
    const sel = document.getElementById('cfOp');
    sel.innerHTML = this.OPS[type].map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
    sel.value = f ? f.op : this.OPS[type][0][0];
    this.fillBody(f);
    this.syncOpUi();
    this.updateHint();
    pop.style.display = 'block';
    const r = btn.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 12)) + 'px';
    pop.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 12)) + 'px';
    const first = pop.querySelector('#cfText, #cfNum, #cfFrom');
    if (first) first.focus();
  },
  readForm() {
    const { type } = this.cur;
    const op = document.getElementById('cfOp').value;
    if (type === 'id') {
      const raw = document.getElementById('cfText').value, values = this.parse(raw);
      return values.length ? { type, op, values, raw } : null;
    }
    if (type === 'text') {
      const raw = document.getElementById('cfText').value.trim();
      return raw ? { type, op, value: raw.toLowerCase(), raw } : null;
    }
    if (type === 'number') {
      const raw = document.getElementById('cfNum').value, num = parseFloat(raw);
      return isNaN(num) ? null : { type, op, num, raw };
    }
    if (type === 'choice') {
      const values = Array.from(document.querySelectorAll('#cfBody input:checked')).map(cb => cb.value.toLowerCase());
      return values.length ? { type, op, values } : null;
    }
    const rawFrom = document.getElementById('cfFrom').value;
    if (!rawFrom) return null;
    const f = { type, op, rawFrom, rawTo: '', from: this.dayFromInput(rawFrom) };
    if (op === 'between') {
      const rawTo = document.getElementById('cfTo').value;
      if (!rawTo) return 'incomplete';
      f.rawTo = rawTo; f.to = this.dayFromInput(rawTo);
      if (f.to < f.from) { [f.from, f.to] = [f.to, f.from]; [f.rawFrom, f.rawTo] = [f.rawTo, f.rawFrom]; }
    }
    return f;
  },
  apply() {
    const f = this.readForm();
    if (f === 'incomplete') { showToast('Pick both dates for "is between".', 'info'); return; }
    if (!f) { this.clear(); return; }
    const { tb, idx } = this.cur;
    (this.state[tb] = this.state[tb] || {})[idx] = f;
    this.refreshButtons(tb);
    const res = this.applyToDom(tb);
    this.close();
    showToast(`Filter applied — showing ${res.shown} of ${res.total} loaded records.`, res.shown ? 'success' : 'info');
  },
  clear() {
    const { tb, idx } = this.cur;
    const had = !!(this.state[tb] && this.state[tb][idx]);
    if (had) { delete this.state[tb][idx]; if (!Object.keys(this.state[tb]).length) delete this.state[tb]; }
    this.refreshButtons(tb);
    this.applyToDom(tb);
    this.close();
    if (had) showToast('Filter cleared.', 'info');
  },

  init() {
    document.querySelectorAll('table').forEach(table => {
      const tbody = table.querySelector('tbody');
      if (!tbody || !tbody.id) return;
      let added = false;
      table.querySelectorAll('thead th').forEach(th => {
        const label = Array.from(th.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
        const type = this.typeOf(label);
        if (!type || th.querySelector('.col-filter-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'col-filter-btn';
        btn.dataset.cfTbody = tbody.id;
        btn.dataset.cfCol = String(Array.from(th.parentElement.children).indexOf(th));
        btn.dataset.cfType = type;
        btn.dataset.cfLabel = label;
        btn.title = 'Filter by ' + label;
        btn.innerHTML = this.svg;
        btn.addEventListener('click', ev => { ev.stopPropagation(); this.openFor(btn); });
        th.appendChild(btn);
        added = true;
      });
      if (added) {
        // Re-apply filters whenever the table body is re-rendered (search, sort, page-size reload, …).
        const obs = new MutationObserver(() => {
          if (!this.isActive(tbody.id)) return;
          obs.disconnect(); this.applyToDom(tbody.id); obs.observe(tbody, { childList: true });
        });
        obs.observe(tbody, { childList: true });
      }
    });
    document.addEventListener('click', e => {
      if (this.isOpen() && !e.target.closest('#colFilterPopover') && !e.target.closest('.col-filter-btn')) this.close();
    });
    window.addEventListener('scroll', e => {
      const pop = document.getElementById('colFilterPopover');
      if (this.isOpen() && !(pop && pop.contains(e.target))) this.close();
    }, true);
  }
};
ColFilter.init();

/* ════════════════════════════════════════════════════
   Row quick peek: click a row to open its key details right underneath it (click again to close).
   Uses the data the list already holds. Buttons, ID cells (click-to-copy), name links and any other
   cell with its own click action keep doing what they did, and selecting text won't toggle a row.
════════════════════════════════════════════════════ */
const peekPerson = p => { const e = p && (p.emailAddress || p); if (!e) return ''; return (e.name && e.address && e.name !== e.address) ? `${e.name} <${e.address}>` : (e.address || e.name || ''); };
const peekDate = v => { if (!v) return ''; const d = new Date(v); return isNaN(d) ? String(v) : d.toLocaleString(); };
const peekYN = v => v == null ? '' : (v ? 'Yes' : 'No');
const peekList = (arr, max = 6) => { arr = (arr || []).filter(Boolean); return arr.length > max ? arr.slice(0, max).join(', ') + ` … +${arr.length - max} more` : arr.join(', '); };
const peekHdr = (m, n) => { const v = getHeader(m, n); return v === '—' ? '' : v; };
const peekAttendees = list => list == null ? '' : (list.length ? `${list.length}: ` + peekList(list.map(a => a.emailAddress ? peekPerson(a) : (a.email || a.displayName))) : 'None');

const Peek = {
  open: {},   // tbodyId -> Set of row IDs that are expanded
  cfg: {
    'ol-tbody': { find: id => OL.users.find(u => u.id === id), render: u => ({ fields: [
      ['Name', u.displayName], ['Email', u.mail || u.userPrincipalName],
      ['Sign-in name', u.userPrincipalName && u.userPrincipalName !== u.mail ? u.userPrincipalName : ''],
      ['Job title', u.jobTitle], ['Department', u.department], ['Company', u.companyName], ['Office', u.officeLocation],
      ['Location', [u.city, u.country].filter(Boolean).join(', ')], ['Mobile', u.mobilePhone], ['Business phone', (u.businessPhones || []).join(', ')],
      ['User type', u.userType], ['Created', peekDate(u.createdDateTime)],
      ['Account', u.accountEnabled !== false ? 'Active' : 'Disabled'], ['Role', u.isAdmin ? 'Admin' : 'User'], ['Mailbox', u.mailboxUnavailable ? 'No mailbox' : ''] ] }) },
    'ol-folders-tbody': { find: id => OL.folders.find(f => f.id === id) || Object.values(OL.childState).flatMap(c => c.rows || []).find(f => f.id === id),
      render: f => ({ fields: [['Folder', f.displayName], ['Total items', f.totalItemCount], ['Unread', f.unreadItemCount], ['Child folders', f.childFolderCount], ['Hidden', peekYN(f.isHidden)], ['Parent folder ID', f.parentFolderId]] }) },
    'ol-mails-tbody': { find: id => OL.mailsAll.find(m => m.id === id), render: m => ({ fields: [
      ['From', peekPerson(m.from)], ['To', peekList((m.toRecipients || []).map(peekPerson))], ['Received', peekDate(m.receivedDateTime)],
      ['Status', m.isRead ? 'Read' : 'Unread'], ['Importance', m.importance], ['Attachments', peekYN(m.hasAttachments)] ], note: ['Preview', m.bodyPreview] }) },
    'ol-calendars-tbody': { find: id => OL.calendars.find(c => c.id === id), render: c => ({ fields: [
      ['Calendar', c.name], ['Default', peekYN(c.isDefaultCalendar)], ['Colour', c.hexColor || c.color], ['Can edit', peekYN(c.canEdit)], ['Can share', peekYN(c.canShare)], ['Owner', peekPerson(c.owner)] ] }) },
    'ol-events-tbody': { find: id => OL.events.find(e => e.id === id), render: e => ({ fields: [
      ['Organizer', peekPerson(e.organizer)], ['Starts', peekDate(e.start && e.start.dateTime)], ['Ends', peekDate(e.end && e.end.dateTime)], ['All day', peekYN(e.isAllDay)],
      ['Location', e.location && e.location.displayName], ['Online meeting', peekYN(e.isOnlineMeeting)], ['Show as', e.showAs], ['Type', e.type],
      ['Cancelled', e.isCancelled ? 'Yes' : ''], ['Attendees', peekAttendees(e.attendees)] ], note: ['Preview', e.bodyPreview] }) },
    'ol-cf-tbody': { find: id => OL.contactFolders.find(f => f.id === id), render: f => ({ fields: [['Folder', f.displayName], ['Parent folder ID', f.parentFolderId]] }) },
    'ol-contacts-tbody': { find: id => OL.contacts.find(c => c.id === id), render: c => ({ fields: [
      ['Name', c.displayName], ['Email', (c.emailAddresses || []).map(e => e.address).join(', ')],
      ['Phone', [].concat(c.businessPhones || [], c.mobilePhone ? [c.mobilePhone] : []).join(', ')], ['Company', c.companyName], ['Job title', c.jobTitle], ['Department', c.department] ] }) },
    'gm-tbody': { find: id => GM.users.find(u => u.id === id), render: u => ({ fields: [
      ['Name', u.name && u.name.fullName], ['Email', u.primaryEmail], ['User ID', u.id], ['Org unit', u.orgUnitPath],
      ['Role', u.isAdmin ? 'Admin' : 'User'], ['Status', u.suspended ? 'Suspended' : 'Active'], ['Suspension reason', u.suspensionReason],
      ['Last login', u.lastLoginTime ? (new Date(u.lastLoginTime).getTime() <= 0 ? 'Never' : peekDate(u.lastLoginTime)) : ''],
      ['Created', peekDate(u.creationTime)], ['2-step verification', peekYN(u.isEnrolledIn2Sv)], ['Recovery email', u.recoveryEmail] ] }) },
    'gm-labels-tbody': { find: id => GM.labels.find(l => l.id === id), render: l => ({ fields: [
      ['Label', l.name], ['Type', l.type], ['Shown in label list', l.labelListVisibility], ['Shown in message list', l.messageListVisibility], ['Colour', l.color && l.color.backgroundColor] ] }) },
    'gm-mails-tbody': { find: id => GM.mailsAll.find(m => m.id === id), render: m => ({ fields: [
      ['From', peekHdr(m, 'From')], ['To', peekHdr(m, 'To')], ['Date', peekHdr(m, 'Date')], ['Labels', (m.labelIds || []).join(', ')],
      ['Size', formatBytes(m.sizeEstimate)], ['Thread ID', m.threadId] ], note: ['Snippet', m.snippet] }) },
    'gm-calendars-tbody': { find: id => GM.calendars.find(c => c.id === id), render: c => ({ fields: [
      ['Calendar', c.summary], ['Primary', peekYN(c.primary)], ['Description', c.description], ['Time zone', c.timeZone], ['Access role', c.accessRole], ['Colour', c.backgroundColor], ['Shown in list', peekYN(c.selected)] ] }) },
    'gm-events-tbody': { find: id => GM.events.find(e => e.id === id), render: e => ({ fields: [
      ['Organizer', e.organizer && (e.organizer.email || e.organizer.displayName)], ['Starts', peekDate(e.start && (e.start.dateTime || e.start.date))], ['Ends', peekDate(e.end && (e.end.dateTime || e.end.date))],
      ['Location', e.location], ['Status', e.status], ['Attendees', peekAttendees(e.attendees)], ['Recurring', (e.recurringEventId || e.recurrence) ? 'Yes' : ''],
      ['Meet link', e.hangoutLink], ['Created', peekDate(e.created)], ['Updated', peekDate(e.updated)] ],
      note: ['Description', e.description ? String(e.description).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200) : ''] }) },
    'gm-contacts-tbody': { find: id => GM.contacts.find(c => c.resourceName === id), render: c => ({ fields: [
      ['Name', c.names && c.names[0] && c.names[0].displayName], ['Email', (c.emailAddresses || []).map(e => e.value).join(', ')], ['Phone', (c.phoneNumbers || []).map(x => x.value).join(', ')],
      ['Company', c.organizations && c.organizations[0] && c.organizations[0].name], ['Job title', c.organizations && c.organizations[0] && c.organizations[0].title], ['Resource name', c.resourceName] ] }) }
  },
  rowId(tr) { const c = tr.querySelector('.id-cell'); return c ? ColFilter.cellText(c) : ''; },
  html(tb, obj) {
    const { fields, note } = this.cfg[tb].render(obj);
    const items = fields.filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `<div class="peek-item"><div class="peek-k">${esc(k)}</div><div class="peek-v">${esc(v)}</div></div>`).join('');
    const noteHtml = note && note[1] ? `<div class="peek-note"><div class="peek-k">${esc(note[0])}</div><div class="peek-text">${esc(note[1])}</div></div>` : '';
    return `<div class="peek-box">${items || noteHtml ? '' : '<div class="peek-v">No extra details were loaded for this row.</div>'}<div class="peek-grid">${items}</div>${noteHtml}</div>`;
  },
  isExpanded(tr) { const n = tr.nextElementSibling; return !!(n && n.classList.contains('peek-row')); },
  expand(tr, tb, id) {
    if (this.isExpanded(tr)) return true;
    const obj = this.cfg[tb].find(id);
    if (!obj) return false;
    const cols = tr.closest('table').querySelectorAll('thead th').length;
    tr.classList.add('peek-open');
    // The hidden spacer row keeps the zebra striping of the rows below unchanged.
    tr.insertAdjacentHTML('afterend', `<tr class="peek-row"><td colspan="${cols}">${this.html(tb, obj)}</td></tr><tr class="peek-spacer" style="display:none"></tr>`);
    (this.open[tb] = this.open[tb] || new Set()).add(id);
    return true;
  },
  collapse(tr, tb, id) {
    if (this.isExpanded(tr)) {
      const row = tr.nextElementSibling, spacer = row.nextElementSibling;
      if (spacer && spacer.classList.contains('peek-spacer')) spacer.remove();
      row.remove();
    }
    tr.classList.remove('peek-open');
    if (this.open[tb]) this.open[tb].delete(id);
  },
  toggle(tr, tb) {
    const id = this.rowId(tr);
    if (!id) return;
    if (this.isExpanded(tr)) this.collapse(tr, tb, id); else this.expand(tr, tb, id);
    this.syncVisibility(tb);
  },
  syncVisibility(tb) {
    const tbody = document.getElementById(tb);
    if (!tbody) return;
    tbody.querySelectorAll('tr.peek-row').forEach(r => { const parent = r.previousElementSibling; r.style.display = parent && parent.style.display === 'none' ? 'none' : ''; });
  },
  /* After a re-render (sort, search, filter…) reopen the rows that were open. */
  restore(tb) {
    const ids = this.open[tb];
    if (!ids || !ids.size) return;
    document.getElementById(tb).querySelectorAll('tr').forEach(tr => {
      if (tr.classList.contains('peek-row') || !tr.querySelector('.id-cell')) return;
      const id = this.rowId(tr);
      if (ids.has(id) && !this.isExpanded(tr)) this.expand(tr, tb, id);
    });
  },
  refresh(tb) { if (!this.cfg[tb]) return; this.restore(tb); this.syncVisibility(tb); },
  reset(tb) {
    delete this.open[tb];
    const tbody = document.getElementById(tb);
    if (tbody) tbody.querySelectorAll('tr.peek-row, tr.peek-spacer').forEach(r => r.remove());
  },
  init() {
    Object.keys(this.cfg).forEach(tb => {
      const tbody = document.getElementById(tb);
      if (!tbody) return;
      const obs = new MutationObserver(() => {
        if (!this.open[tb] || !this.open[tb].size) return;
        obs.disconnect(); this.refresh(tb); obs.observe(tbody, { childList: true });
      });
      obs.observe(tbody, { childList: true });
    });
    document.addEventListener('click', e => {
      const tr = e.target.closest('tbody tr');
      if (!tr || !tr.parentElement.id || !this.cfg[tr.parentElement.id] || !tr.querySelector('.id-cell')) return;
      for (let el = e.target; el && el !== tr; el = el.parentElement) {          // leave real controls alone
        if (el.matches('button, a, input, select, textarea, label, .id-cell, .name-link, [onclick]')) return;
      }
      if (String(window.getSelection()).trim()) return;                         // the user is selecting text
      this.toggle(tr, tr.parentElement.id);
    });
  }
};
Peek.init();

function initColumnResize() {
  document.querySelectorAll('table thead tr').forEach(tr => {
    const ths = tr.querySelectorAll('th');
    ths.forEach((th, i) => {
      if (i === ths.length - 1) return;
      if (th.querySelector('.col-resize-handle')) return;
      const handle = document.createElement('span');
      handle.className = 'col-resize-handle';
      th.appendChild(handle);
    });
  });
}
initColumnResize();

let _colResize = null;
document.addEventListener('mousedown', function(e) {
  if (!e.target.classList.contains('col-resize-handle')) return;
  const th = e.target.parentElement;
  const tr = th.parentElement;
  const table = tr.closest('table');
  Array.from(tr.children).forEach(cell => { cell.style.width = cell.offsetWidth + 'px'; });
  table.style.width = 'auto';
  e.target.classList.add('active');
  _colResize = { th, handle: e.target, startX: e.clientX, startWidth: th.offsetWidth };
  document.body.style.cursor = 'col-resize';
  e.preventDefault();
});
document.addEventListener('mousemove', function(e) {
  if (!_colResize) return;
  const delta = e.clientX - _colResize.startX;
  _colResize.th.style.width = Math.max(40, _colResize.startWidth + delta) + 'px';
});
document.addEventListener('mouseup', function() {
  if (!_colResize) return;
  _colResize.handle.classList.remove('active');
  _colResize = null;
  document.body.style.cursor = '';
});

/* ════════════════════════════════════════════════════
   MANAGE CLOUDS — two sections only:
     1. Server      the Server URL + the bearer token of the person signed in to that server  → "Load clouds"
     2. Manage clouds   every cloud is listed:  Mail · Outlook / Gmail · [Refresh token]
   "Refresh token" opens a pop-up in the centre of the page with the token to copy (Esc or ✕ closes it),
   and you carry on as usual: paste it in the token box. Calls go through our server (/api/clouds/relay) so
   browser CORS rules can't block them; nothing is stored: the bearer token and tokens only live in this page.
════════════════════════════════════════════════════ */

/* ── EDIT THESE 3 LINES to match your service. They are added after the Server URL. ──
   (Use the real paths — DevTools → Network shows the requests CloudFuze's own web app makes.) */
const CLOUDS_LIST_PATH    = '/clouds';             // the address that lists the clouds, e.g. '/admin/clouds'  ('' = the Server URL itself)
const CLOUDS_TOKEN_PATH   = '/clouds/{id}/token';  // the address behind "Refresh token"; {id} {email} {type} are filled in (a full https://… address also works)
const CLOUDS_TOKEN_METHOD = 'GET';                 // 'GET' or 'POST'
/* If the list path above answers "404 not found", these are tried too (the one that works is remembered). */
const CLOUDS_LIST_FALLBACKS = ['', '/admin/clouds', '/cloud', '/clouds/list'];

const CLOUDS = { items: [], filter: 'all' };
const CLOUDS_STORE = 'mailExplorerClouds';
const $c = id => document.getElementById(id);

function cloudsInit() {
  if (!$c('clouds-extra-css')) {
    const st = document.createElement('style'); st.id = 'clouds-extra-css';
    st.textContent = `
      .clouds-section + .clouds-section { margin-top: 16px; padding-top: 16px; border-top: 1px dashed var(--cf-border); }
      .clouds-sec-title { display: flex; align-items: center; gap: 9px; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: .07em; color: var(--cf-muted); margin-bottom: 10px; }
      .clouds-step { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: var(--cf-blue); color: #fff; font-size: 11px; letter-spacing: 0; }
      .clouds-sec-title .cnt { text-transform: none; letter-spacing: 0; font-weight: 600; font-size: 12px; }
      .clouds-empty { padding: 20px; text-align: center; font-size: 13px; color: var(--cf-muted); border: 1px dashed var(--cf-border); border-radius: 10px; }
      .clouds-table thead th:first-child { width: auto; }
      .clouds-table tbody td:first-child, html[data-theme="dark"] .clouds-table tbody td:first-child { width: auto; white-space: normal; font-size: 13px; color: var(--cf-text) !important; word-break: break-all; }
      .clouds-pop-meta { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; font-size: 14px; font-weight: 700; color: var(--cf-text); word-break: break-all; }
      .clouds-token-box { width: 100%; min-height: 140px; resize: vertical; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.55; word-break: break-all; }`;
    document.head.appendChild(st);
  }
  const url = $c('clouds-url'), bearer = $c('clouds-bearer');
  if (url) { url.setAttribute('autocomplete', 'off'); url.setAttribute('name', 'mx-server-url'); url.setAttribute('spellcheck', 'false'); }          // stop the browser filling a saved login in here
  if (bearer) { bearer.setAttribute('autocomplete', 'new-password'); bearer.setAttribute('name', 'mx-server-bearer'); }
  const old = $c('clouds-card') && $c('clouds-card').querySelector('details'); if (old) old.style.display = 'none';                                  // (older page layout)
  try { const saved = JSON.parse(localStorage.getItem(CLOUDS_STORE) || '{}'); if (url && /^https?:\/\//i.test(saved.url || '')) url.value = saved.url; } catch (e) {}
}
function cloudsSave(listPath) {
  try { localStorage.setItem(CLOUDS_STORE, JSON.stringify({ url: $c('clouds-url').value.trim(), listPath: listPath == null ? '' : listPath })); } catch (e) {}
}
function cloudsSavedListPath() { try { const s = JSON.parse(localStorage.getItem(CLOUDS_STORE) || '{}'); return s.url === $c('clouds-url').value.trim() && s.listPath ? s.listPath : null; } catch (e) { return null; } }
function cloudsToggle() {
  const body = $c('clouds-body'), open = body.style.display === 'none';
  body.style.display = open ? '' : 'none';
  $c('clouds-caret').textContent = open ? '▾' : '▸';
}

async function cloudsRelay(method, url, bearer, body) {
  const headers = { Accept: 'application/json' };
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  const r = await fetch('/api/clouds/relay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, url, headers, body }) });
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `The request could not be made (HTTP ${r.status}).`);
  return data;
}
const cloudsJson = text => { try { return JSON.parse(text); } catch (e) { return null; } };

/* The list can come back as [...] or wrapped in {data:[...]}, {clouds:[...]}, {result:{items:[...]}} … */
function cloudsExtractList(j, depth) {
  depth = depth || 0;
  if (Array.isArray(j)) return j;
  if (!j || typeof j !== 'object' || depth > 3) return null;
  for (const k of ['data', 'clouds', 'adminClouds', 'items', 'result', 'results', 'content', 'records', 'list', 'response', 'payload']) {
    if (k in j) { const r = cloudsExtractList(j[k], depth + 1); if (r) return r; }
  }
  for (const v of Object.values(j)) if (Array.isArray(v)) return v;
  for (const v of Object.values(j)) if (v && typeof v === 'object') { const r = cloudsExtractList(v, depth + 1); if (r) return r; }
  return null;
}
const CLOUDS_EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
function cloudsNormalize(item, i) {
  if (typeof item === 'string') item = { email: item };
  const pick = (...keys) => { for (const k of keys) { const v = item[k]; if (v != null && v !== '' && typeof v !== 'object') return String(v); } return ''; };
  let email = pick('email', 'adminEmail', 'adminEmailId', 'emailId', 'cloudEmail', 'userEmail', 'username', 'userName', 'login', 'name', 'displayName');
  if (!CLOUDS_EMAIL.test(email)) { const m = JSON.stringify(item).match(CLOUDS_EMAIL); if (m) email = m[0]; }
  const kind = pick('cloudName', 'cloudType', 'type', 'provider', 'service', 'serviceType', 'cloud', 'product', 'platform');
  const text = (kind + ' ' + pick('name')).toUpperCase();
  const type = /OUTLOOK|OFFICE ?365|O365|EXCHANGE|MICROSOFT|AZURE|MS_?365|GRAPH/.test(text) ? 'outlook' : /GMAIL|GOOGLE|GSUITE|G_?SUITE|WORKSPACE|GAPPS/.test(text) ? 'gmail' : 'unknown';
  return { i, email: email || '(no email in the list)', type, kind, id: pick('id', 'cloudId', '_id', 'uuid', 'cloudID', 'adminCloudId'), token: pick('accessToken', 'access_token', 'token', 'bearerToken') };
}
function cloudsFindToken(text) {
  const looks = v => typeof v === 'string' && /^[A-Za-z0-9._~+\/=-]{20,}$/.test(v.trim());
  const keys = ['access_token', 'accessToken', 'token', 'jwt', 'bearer', 'bearerToken', 'authToken', 'id_token', 'refresh_token', 'refreshToken'];
  const walk = (o, d) => {
    if (!o || typeof o !== 'object' || d > 4) return '';
    for (const k of keys) if (looks(o[k])) return o[k].trim();
    for (const v of Object.values(o)) { const r = walk(v, d + 1); if (r) return r; }
    return '';
  };
  const j = cloudsJson(text);
  if (j !== null) return typeof j === 'string' ? (looks(j) ? j.trim() : '') : walk(j, 0);
  const t = String(text || '').trim().replace(/^"|"$/g, '');
  return looks(t) ? t : '';
}

/* ── section 1 → "Load clouds" ── */
async function cloudsLoad() {
  const server = $c('clouds-url').value.trim().replace(/\/+$/, ''), bearer = $c('clouds-bearer').value.trim(), btn = $c('clouds-load-btn');
  if (!server) { showToast('Enter the Server URL first.', 'error'); return; }
  if (!/^https?:\/\//i.test(server)) { showToast('The Server URL must be a web address starting with https:// (it looks like something else was typed or filled in there).', 'error'); return; }
  if (!bearer) { showToast('Enter the bearer token of the user signed in to that server.', 'error'); return; }
  btn.disabled = true; btn.textContent = 'Loading…';
  try {
    const paths = [...new Set([cloudsSavedListPath(), CLOUDS_LIST_PATH, ...CLOUDS_LIST_FALLBACKS].filter(p => p != null))];
    const tried = []; let res = null, usedPath = null;
    for (const p of paths) {
      const r = await cloudsRelay('GET', server + p, bearer);
      tried.push(`${server + p}  →  HTTP ${r.status}`);
      if (r.status === 401 || r.status === 403) throw new Error(`The server rejected your bearer token (HTTP ${r.status}) at ${server + p}. Check the token (it may have expired) and try again.`);
      if (r.status === 404 || r.status === 405) continue;                     // not the right address — try the next one
      res = r; usedPath = p; break;
    }
    if (!res) throw new Error('No list of clouds was found. Addresses tried:\n' + tried.join('\n') + '\n\nSet CLOUDS_LIST_PATH (top of the "MANAGE CLOUDS" section in app.js) to the real path.');
    if (res.status >= 400) throw new Error(`${server + usedPath} answered HTTP ${res.status}: ${(res.body || '').slice(0, 300)}`);
    const list = cloudsExtractList(cloudsJson(res.body));
    if (!list) throw new Error(`The answer from ${server + usedPath} was not a list of clouds. Here is what came back:\n\n` + (res.body || '(empty)').slice(0, 600));
    CLOUDS.items = list.map(cloudsNormalize); CLOUDS.filter = 'all';
    cloudsSave(usedPath); auditLog('clouds_load', `${CLOUDS.items.length} clouds`);
    $c('clouds-search').value = '';
    cloudsRender();
    showToast(`Loaded ${CLOUDS.items.length} cloud${CLOUDS.items.length === 1 ? '' : 's'}.` + (usedPath !== CLOUDS_LIST_PATH ? ` (list found at "${usedPath || 'Server URL'}")` : ''), 'success');
  } catch (e) { showToast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = 'Load clouds'; }
}

/* ── section 2: the list ── */
function cloudsSetFilter(f) { CLOUDS.filter = f; cloudsRender(); }
function cloudsRender() {
  const all = CLOUDS.items, q = ($c('clouds-search').value || '').toLowerCase();
  const n = t => all.filter(c => t === 'all' || c.type === t).length;
  $c('clouds-count').textContent = all.length ? `(${all.length})` : '';
  $c('clouds-empty').style.display = all.length ? 'none' : '';
  $c('clouds-empty').textContent = 'No clouds were found on that server.';
  $c('clouds-list').style.display = all.length ? '' : 'none';
  $c('clouds-pills').innerHTML = [['all', 'All'], ['outlook', 'Outlook'], ['gmail', 'Gmail']].concat(n('unknown') ? [['unknown', 'Other']] : [])
    .map(([k, l]) => `<span class="pill ${CLOUDS.filter === k ? 'active' : ''}" onclick="cloudsSetFilter('${k}')">${l} (${n(k)})</span>`).join('');
  const list = all.filter(c => (CLOUDS.filter === 'all' || c.type === CLOUDS.filter) && (!q || c.email.toLowerCase().includes(q)));
  const label = c => c.type === 'outlook' ? '<span class="cloud-type outlook">☁ Outlook</span>' : c.type === 'gmail' ? '<span class="cloud-type gmail">📧 Gmail</span>'
    : `<span class="cloud-type">Other</span>${c.kind ? ' <span style="font-size:11px;color:var(--cf-muted)">' + esc(c.kind) + '</span>' : ''}`;
  $c('clouds-list').querySelector('tbody').innerHTML = list.length ? list.map(c => `
    <tr>
      <td>${esc(c.email)}</td>
      <td>${label(c)}</td>
      <td style="white-space:nowrap"><button class="btn-mini clouds-gen" onclick="cloudsRefresh(${c.i}, this)">🔄 Refresh token</button></td>
    </tr>`).join('') : '<tr><td colspan="3"><div class="empty-state">No clouds match</div></td></tr>';
}

/* ── "Refresh token" → ask the server → show the token in a pop-up ── */
async function cloudsRefresh(i, btn) {
  const c = CLOUDS.items[i];
  if (!c) return;
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Refreshing…';
  try {
    let token = c.token;                                          // some lists already include the token
    if (!token) {
      const base = $c('clouds-url').value.trim().replace(/\/+$/, ''), bearer = $c('clouds-bearer').value.trim();
      const tmpl = /^https?:/i.test(CLOUDS_TOKEN_PATH) ? CLOUDS_TOKEN_PATH : base + CLOUDS_TOKEN_PATH;
      if (/\{id\}/.test(tmpl) && !c.id) throw new Error('This cloud has no id in the list, so {id} cannot be filled in. Use {email} in CLOUDS_TOKEN_PATH (top of the "MANAGE CLOUDS" section in app.js).');
      const url = tmpl.replace(/\{id\}/g, encodeURIComponent(c.id)).replace(/\{email\}/g, encodeURIComponent(c.email)).replace(/\{type\}/g, encodeURIComponent(c.type));
      const method = CLOUDS_TOKEN_METHOD;
      const res = await cloudsRelay(method, url, bearer, method === 'POST' ? { id: c.id, email: c.email, type: c.type } : undefined);
      if (res.status === 401 || res.status === 403) throw new Error(`The server rejected your bearer token (HTTP ${res.status}).`);
      if (res.status >= 400) throw new Error(`The token address answered HTTP ${res.status}: ${(res.body || '').slice(0, 300)}\n\nAddress used: ${url.replace(/[?#].*$/, '')} (${method})\nIf that is not the right address or method, change CLOUDS_TOKEN_PATH / CLOUDS_TOKEN_METHOD (top of the "MANAGE CLOUDS" section in app.js).`);
      token = cloudsFindToken(res.body);
      if (!token) throw new Error(`The answer did not contain a token.\n\nAddress used: ${url.replace(/[?#].*$/, '')} (${method})\nWhat came back: ${(res.body || '(empty)').slice(0, 400)}\n\nIf that is not the right address or method, change CLOUDS_TOKEN_PATH / CLOUDS_TOKEN_METHOD (top of the "MANAGE CLOUDS" section in app.js).`);
    }
    auditLog('token_generate', `${c.type}: ${c.email}`);
    cloudsShowToken(c, token);
  } catch (e) { showToast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = old; }
}

/* The pop-up: centred, closes with Esc, ✕ or a click outside. Copy it and carry on as usual. */
function cloudsShowToken(c, token) {
  const badge = c.type === 'outlook' ? '<span class="cloud-type outlook">☁ Outlook</span>' : c.type === 'gmail' ? '<span class="cloud-type gmail">📧 Gmail</span>' : '<span class="cloud-type">Cloud</span>';
  const use = [];
  if (c.type !== 'gmail') use.push({ label: 'Use in Outlook', onClick: () => { cloudsUseToken('outlook', token, c); } });
  if (c.type !== 'outlook') use.push({ label: 'Use in Gmail', onClick: () => { cloudsUseToken('gmail', token, c); } });
  openDialog({ title: '🔑 Refresh token', width: 660,
    html: `<div class="clouds-pop-meta">${badge}<span>${esc(c.email)}</span></div>
      <textarea class="clouds-token-box" id="cloudsTokenBox" readonly spellcheck="false">${esc(token)}</textarea>
      <p class="hint">Copy it and use it as usual — paste it into the token box. It is shown only here and is not saved anywhere.</p>`,
    onMount: d => { const box = d.el.querySelector('#cloudsTokenBox'); box.focus(); box.select(); },
    buttons: [{ label: 'Close' }, ...use, { label: '📋 Copy token', cls: 'primary', onClick: async d => {
      const box = d.el.querySelector('#cloudsTokenBox'), me = d.el.querySelector('.dlg-foot .btn.primary');
      try { await navigator.clipboard.writeText(token); } catch (e) { box.focus(); box.select(); try { document.execCommand('copy'); } catch (e2) {} }
      me.textContent = '✓ Copied'; setTimeout(() => { if (me.isConnected) me.textContent = '📋 Copy token'; }, 1500);
      return false;                                              // stay open
    } }] });
}

/* Optional shortcut from the pop-up: same result as pasting the token yourself and pressing "Fetch Users". */
function cloudsUseToken(type, token, c) {
  if (type === 'outlook') {
    switchTab('outlook');
    $c('ol-token').value = token;
    showToast(`Token ready for ${c.email} — fetching users…`, 'success');
    outlookFetchUsers();
  } else {
    switchTab('gmail');
    $c('gm-token-type').value = 'admin'; gmailSwitchTokenType();
    $c('gm-token-input').value = token; gmailStoreToken();
    showToast(`Token ready for ${c.email} — fetching users…`, 'success');
    gmailFetchUsers();
  }
}
cloudsInit();