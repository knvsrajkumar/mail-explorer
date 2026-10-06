#!/usr/bin/env node
'use strict';
/* ════════════════════════════════════════════════════════════════════════════
   Mail Explorer — command-line admin.  EVERYTHING the Admin console does, plus extras.
   Run it from the project folder (stop nothing — the server can stay running):

       npm run admin -- <command> [arguments] [--options]

   It works directly on the database file, so only someone with access to this machine can use it —
   which makes it the owner's tool. It uses the same rules as the website (server/users.js): the owner
   account can never be demoted, disabled or deleted, and the one thing it can do that the website can't
   is reset the owner's password if it is ever lost.

   ── PEOPLE ─────────────────────────────────────────────────────────────────
   list [--role admin|user] [--status active|disabled] [--search text] [--json]
   show <email>
   create <email> --name "Full Name" [--password P] [--role admin|user] [--full | --perms a,b,c]
        (no --password → one is generated and printed once; an admin with no --full/--perms gets tools only)
   rename <email> --name "New Name"
   set-role <email> admin|user [--full | --perms a,b,c]
   set-perms <email> --full | --perms a,b,c
   enable <email>          disable <email>      (disabling also signs the person out)
   reset-password <email> [--password P]        (no --password → generated and printed once)
   revoke-sessions <email>                      (sign the person out everywhere)
   delete <email> [--yes]
   perms                                        (list every permission key)

   ── BULK ───────────────────────────────────────────────────────────────────
   export-users [file.csv]                      (CSV of everyone; no passwords exist to export)
   import-users <file.csv> [--dry-run]          (columns: email,name[,role][,permissions][,password])
        permissions: "*" for full access, or keys separated by ";" e.g.  users.view;activity.view

   ── ACTIVITY & CLEAN-UP ────────────────────────────────────────────────────
   audit [--limit 50] [--action login] [--search text] [--hours 24] [--json]
   sessions                                     (who is signed in right now)
   purge-audit --older-than-days 90 [--yes]     (delete old activity-log rows)
   purge-audit --all [--yes]                    (empty the whole activity log completely)
   cleanup                                      (remove expired sign-ins and old one-time codes)

   ── EXAMPLES ───────────────────────────────────────────────────────────────
   npm run admin -- list --role admin
   npm run admin -- create asha@cloudfuze.com --name "Asha Rao"
   npm run admin -- create dev@cloudfuze.com --name "Dev Lead" --role admin --perms users.view,activity.view,postman.use
   npm run admin -- set-role asha@cloudfuze.com admin --full
   npm run admin -- set-perms dev@cloudfuze.com --perms users.view,users.edit
   npm run admin -- set-role dev@cloudfuze.com user
   npm run admin -- disable asha@cloudfuze.com
   npm run admin -- audit --hours 24 --action login_failed
   npm run admin -- import-users people.csv --dry-run
   ════════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const readline = require('readline');
const config = require('../server/config');
const db = require('../server/db');
const U = require('../server/users');

/* ── tiny argument parser: positional words + --flag / --key value ── */
const argv = process.argv.slice(2);
const cmd = argv.shift();
const pos = [], opt = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    if (['full', 'yes', 'json', 'dry-run', 'all'].includes(k)) opt[k] = true;
    else opt[k] = argv[++i];
  } else pos.push(a);
}

const out = console.log;
const fail = msg => { console.error('\n  ✗ ' + msg + '\n'); process.exit(1); };
const permsFromOptions = () => opt.full ? '*' : (opt.perms !== undefined ? opt.perms.split(',').map(s => s.trim()).filter(Boolean) : undefined);
const findUser = email => { const u = db.getUserByEmail(U.normalizeEmail(email)); if (!u) fail(`No user with email ${email}`); return u; };
const need = (v, what) => { if (!v) fail(`Missing ${what}. Run "npm run admin -- help" for usage.`); return v; };
const when = s => s ? s.replace('T', ' ').slice(0, 19) : '—';
const pad = (s, n) => String(s == null ? '' : s).slice(0, n).padEnd(n);
const accessOf = u => u.isOwner ? 'FULL (owner)' : u.full ? 'FULL' : (u.permissions.length ? u.permissions.join(',') : 'none');

function table(rows, cols) {
  if (!rows.length) return out('  (nothing to show)');
  const w = cols.map(c => Math.min(c.w, Math.max(c.h.length, ...rows.map(r => String(c.get(r) == null ? '' : c.get(r)).length))));
  out('  ' + cols.map((c, i) => pad(c.h, w[i])).join('  '));
  out('  ' + w.map(n => '─'.repeat(n)).join('  '));
  rows.forEach(r => out('  ' + cols.map((c, i) => pad(c.get(r), w[i])).join('  ')));
}
const confirm = async question => {
  if (opt.yes) return true;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise(res => rl.question(`  ${question} Type "yes" to continue: `, res)); rl.close();
  return answer.trim().toLowerCase() === 'yes';
};
function parseCsv(text) {                                   // handles "quoted, values" and "" escapes
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some(x => x.trim())) rows.push(row);
  return rows;
}
const csvCell = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);

const commands = {
  help() { const t = fs.readFileSync(__filename, 'utf8'); out(t.slice(t.indexOf('/*'), t.indexOf('*/')).split('\n').slice(1, -1).map(l => l.replace(/^   ?/, '')).join('\n')); },

  perms() { table(U.PERMISSIONS, [{ h: 'KEY', w: 16, get: p => p.key }, { h: 'FOR', w: 12, get: p => p.for.join(' + ') }, { h: 'WHAT IT ALLOWS', w: 80, get: p => p.help }]); out('\n  "*" = every permission (full access, admins only).'); },

  list() {
    const users = U.listUsers({ search: opt.search, role: opt.role, status: opt.status });
    if (opt.json) return out(JSON.stringify(users, null, 2));
    table(users, [{ h: 'EMAIL', w: 40, get: u => u.email }, { h: 'NAME', w: 22, get: u => u.name }, { h: 'ROLE', w: 6, get: u => u.role }, { h: 'STATUS', w: 8, get: u => u.active ? 'active' : 'disabled' }, { h: 'LAST SIGN-IN', w: 19, get: u => when(u.lastLoginAt) }, { h: 'ACCESS', w: 60, get: accessOf }]);
    out(`\n  ${users.length} account(s)`);
  },

  show() {
    const u = U.publicUser(findUser(need(pos[0], 'email')));
    out(`\n  ${u.name} <${u.email}>${u.isOwner ? '   ★ OWNER' : ''}\n  role: ${u.role}   status: ${u.active ? 'active' : 'DISABLED'}   sign-in: ${u.provider}\n  created: ${when(u.createdAt)}   last sign-in: ${when(u.lastLoginAt)}\n  access: ${accessOf(u)}\n  permissions: ${u.permissions.join(', ') || '(none)'}\n  sessions open: ${db.raw.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND expires_at > ?').get(u.id, Date.now()).n}\n`);
  },

  async create() {
    const email = need(pos[0], 'email'); const r = await U.createUser(U.SYSTEM, { email, name: need(opt.name, '--name "Full Name"'), password: opt.password, role: opt.role, permissions: permsFromOptions() });
    out(`\n  ✓ Created ${r.user.email} as ${r.user.role} (${accessOf(r.user)})`);
    if (r.generatedPassword) out(`  One-time password (shown only now): ${r.generatedPassword}`);
    if (r.user.role === 'admin' && opt.perms === undefined && !opt.full) out('  Note: no --full / --perms given, so this admin has the tools only. Grant powers with: set-perms');
    out('');
  },

  rename() { const u = U.updateUser(U.SYSTEM, findUser(need(pos[0], 'email')).id, { name: need(opt.name, '--name "New Name"') }); out(`\n  ✓ Now named "${u.name}"\n`); },

  'set-role'() {
    const role = need(pos[1], 'role (admin or user)');
    const u = U.updateUser(U.SYSTEM, findUser(need(pos[0], 'email')).id, { role, permissions: permsFromOptions() });
    out(`\n  ✓ ${u.email} is now ${u.role} (${accessOf(u)})\n`);
  },
  'set-perms'() {
    const perms = permsFromOptions(); if (perms === undefined) fail('Give --full or --perms a,b,c');
    const u = U.updateUser(U.SYSTEM, findUser(need(pos[0], 'email')).id, { permissions: perms });
    out(`\n  ✓ ${u.email}: ${accessOf(u)}\n`);
  },
  enable() { const u = U.updateUser(U.SYSTEM, findUser(need(pos[0], 'email')).id, { active: true }); out(`\n  ✓ ${u.email} enabled\n`); },
  disable() { const u = U.updateUser(U.SYSTEM, findUser(need(pos[0], 'email')).id, { active: false }); out(`\n  ✓ ${u.email} disabled and signed out\n`); },

  async 'reset-password'() {
    const u = findUser(need(pos[0], 'email')); const r = await U.resetPassword(U.SYSTEM, u.id, opt.password || null);
    out(`\n  ✓ Password reset for ${u.email}; they were signed out everywhere.`);
    if (r.generatedPassword) out(`  New one-time password (shown only now): ${r.generatedPassword}`);
    out('');
  },
  'revoke-sessions'() { const u = findUser(need(pos[0], 'email')); U.revokeSessions(U.SYSTEM, u.id); out(`\n  ✓ ${u.email} signed out everywhere\n`); },

  async delete() {
    const u = findUser(need(pos[0], 'email'));
    if (!(await confirm(`Delete ${u.email} (${u.name}) and their saved requests?`))) return out('  Cancelled.');
    U.deleteUser(U.SYSTEM, u.id); out(`\n  ✓ Deleted ${u.email}\n`);
  },

  'export-users'() {
    const users = U.listUsers({});
    const csv = ['email,name,role,permissions,active,created,last_sign_in', ...users.map(u => [u.email, u.name, u.role, u.full ? '*' : u.permissions.join(';'), u.active ? 1 : 0, u.createdAt, u.lastLoginAt || ''].map(csvCell).join(','))].join('\n') + '\n';
    if (pos[0]) { fs.writeFileSync(pos[0], csv); out(`\n  ✓ ${users.length} account(s) written to ${pos[0]}\n`); } else process.stdout.write(csv);
  },

  async 'import-users'() {
    const file = need(pos[0], 'CSV file'); if (!fs.existsSync(file)) fail(`File not found: ${file}`);
    const [head, ...rows] = parseCsv(fs.readFileSync(file, 'utf8')); const cols = head.map(h => h.trim().toLowerCase());
    if (!cols.includes('email') || !cols.includes('name')) fail('The first row must contain at least: email,name');
    const get = (r, k) => (r[cols.indexOf(k)] || '').trim();
    let ok = 0, bad = 0; const made = [];
    for (const r of rows) {
      const email = get(r, 'email'); const permText = get(r, 'permissions');
      const input = { email, name: get(r, 'name'), role: get(r, 'role') || undefined, password: get(r, 'password') || undefined, permissions: permText ? (permText === '*' ? '*' : permText.split(';').map(s => s.trim()).filter(Boolean)) : undefined };
      try {
        if (opt['dry-run']) { U.checkEmail(email); U.checkName(input.name); if (db.getUserByEmail(U.normalizeEmail(email))) throw new Error('already exists'); out(`  ✓ would create ${email}`); ok++; continue; }
        const res = await U.createUser(U.SYSTEM, input); ok++; made.push([res.user.email, res.generatedPassword || '(from file)']); out(`  ✓ created ${res.user.email} as ${res.user.role}`);
      } catch (e) { bad++; out(`  ✗ ${email || '(blank)'}: ${e.message}`); }
    }
    out(`\n  ${opt['dry-run'] ? 'Dry run — nothing was changed. ' : ''}${ok} ok, ${bad} skipped.`);
    const gen = made.filter(m => m[1] !== '(from file)');
    if (gen.length) { out('\n  One-time passwords (shown only now — pass them on securely):'); gen.forEach(m => out(`    ${pad(m[0], 42)} ${m[1]}`)); }
    out('');
  },

  audit() {
    const rows = db.listAudit({ limit: opt.limit || 50, action: opt.action, search: opt.search, hours: opt.hours });
    if (opt.json) return out(JSON.stringify(rows, null, 2));
    table(rows, [{ h: 'TIME (UTC)', w: 19, get: r => when(r.created_at) }, { h: 'PERSON', w: 36, get: r => r.email || '—' }, { h: 'ACTION', w: 20, get: r => r.action }, { h: 'DETAIL', w: 70, get: r => r.detail || '' }, { h: 'IP', w: 15, get: r => r.ip || '' }]);
    out(`\n  ${rows.length} row(s), newest first`);
  },

  sessions() {
    const rows = db.raw.prepare('SELECT u.email, COUNT(*) n, MAX(s.created_at) latest FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.expires_at > ? GROUP BY u.id ORDER BY latest DESC').all(Date.now());
    table(rows, [{ h: 'EMAIL', w: 42, get: r => r.email }, { h: 'OPEN SIGN-INS', w: 13, get: r => r.n }, { h: 'LATEST (UTC)', w: 19, get: r => when(r.latest) }]);
  },

  async 'purge-audit'() {
    const days = Number(opt['older-than-days']);
    if (!opt.all && !(days > 0)) fail('Give --older-than-days N, or --all to empty the whole log');
    if (!(await confirm(opt.all ? 'Delete EVERYTHING in the activity log?' : `Delete activity-log rows older than ${days} days?`))) return out('  Cancelled.');
    const n = opt.all ? db.purgeAuditAll() : db.purgeAuditOlderThan(days);
    out(`\n  ✓ Deleted ${n} row(s)\n`);
  },

  cleanup() { const a = db.purgeExpiredSessions().changes, b = db.purgeExpiredOtps().changes; out(`\n  ✓ Removed ${a} expired sign-in(s) and ${b} old code(s)\n`); }
};

(async () => {
  const run = commands[cmd || 'help'];
  if (!run) fail(`Unknown command "${cmd}". Run "npm run admin -- help".`);
  try { await run(); } catch (e) { fail(e.message || String(e)); }
  db.close();
})();