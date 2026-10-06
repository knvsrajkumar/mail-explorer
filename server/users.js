'use strict';
/* ──────────────────────────────────────────────────────────────
   Accounts, roles and permissions — the rules live here, once. The website (routes-admin.js) and the
   command line (scripts/admin.js) both go through these functions, so they can never disagree.

   ROLES        user  – regular account.   admin – can open the Admin console.
   PERMISSIONS  what each person may actually do. An admin only gets what the owner ticks; "*" means everything.
   OWNER        config.OWNER_EMAIL. Always an active admin with full access; nobody — not even another
                admin with every permission — can change, disable, delete or take over that account.
   ────────────────────────────────────────────────────────────── */
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const sec = require('./security');
const { HttpError } = sec;

/* The catalogue shown in the UI and used for checks. `for` = which roles can hold it. */
const PERMISSIONS = [
  { key: 'postman.use',   label: 'Postman console',   group: 'Tools',         for: ['user', 'admin'], help: 'Use the Postman console (Mail Explorer: Outlook & Gmail data, Admin clouds)' },
  { key: 'users.view',    label: 'View users',        group: 'Admin console', for: ['admin'],         help: 'See the users list' },
  { key: 'users.create',  label: 'Create users',      group: 'Admin console', for: ['admin'],         help: 'Add regular users' },
  { key: 'users.edit',    label: 'Edit users',        group: 'Admin console', for: ['admin'],         help: 'Rename, enable / disable, reset passwords, sign out everywhere (regular users only)' },
  { key: 'users.delete',  label: 'Delete users',      group: 'Admin console', for: ['admin'],         help: 'Remove regular users' },
  { key: 'activity.view', label: 'View activity log', group: 'Admin console', for: ['admin'],         help: 'See sign-ins, exports and admin actions' }
];
const PERM_KEYS = PERMISSIONS.map(p => p.key);
const forRole = role => PERMISSIONS.filter(p => p.for.includes(role)).map(p => p.key);
const USER_DEFAULT = ['postman.use'];

const SYSTEM = { id: null, email: '(command line)', role: 'admin', isSystem: true };   // the person at the keyboard running scripts/admin.js

/* ── who is who ── */
const isOwnerAccount = u => !!u && !u.isSystem && String(u.email).toLowerCase() === config.OWNER_EMAIL;   // the protected account
const isOwner = u => !!u && (u.isSystem === true || isOwnerAccount(u));                                   // has owner-level powers

function parsePerms(text) {
  try { const v = JSON.parse(text); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; } catch (e) { return []; }
}
const isFull = u => isOwnerAccount(u) || (u.role === 'admin' && parsePerms(u.permissions).includes('*'));

/* the permissions someone really has right now */
function effective(u) {
  if (isFull(u)) return [...PERM_KEYS];
  const stored = parsePerms(u.permissions);
  return stored.filter(k => forRole(u.role).includes(k));
}
const has = (u, key) => !!u && (u.isSystem === true || effective(u).includes(key));

const wantsAll = input => input === '*' || input === true || (Array.isArray(input) && input.includes('*'));
function normalizePerms(role, input) {
  if (role === 'admin') {
    if (wantsAll(input)) return ['*'];
    return [...new Set((Array.isArray(input) ? input : USER_DEFAULT).filter(k => PERM_KEYS.includes(k)))];
  }
  if (wantsAll(input)) return forRole('user');
  return [...new Set((Array.isArray(input) ? input : USER_DEFAULT).filter(k => forRole('user').includes(k)))];
}
const describePerms = perms => perms.includes('*') ? 'full access' : (perms.length ? perms.join(', ') : 'no permissions');

function publicUser(u) {
  return {
    id: u.id, email: u.email, name: u.name, role: u.role,
    isOwner: isOwnerAccount(u), full: isFull(u), permissions: effective(u),
    active: !!u.active, provider: u.provider, createdAt: u.created_at, lastLoginAt: u.last_login_at
  };
}

/* ── validation ── */
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EMAIL_RE = new RegExp('^[a-z0-9._%+-]{1,64}@' + escapeRe(config.ALLOWED_DOMAIN) + '$');
const normalizeEmail = v => String(v == null ? '' : v).trim().toLowerCase();
function checkEmail(v) {
  const e = normalizeEmail(v);
  if (e.length > 254 || !EMAIL_RE.test(e)) throw new HttpError(400, `Use an @${config.ALLOWED_DOMAIN} email address.`);
  return e;
}
function checkName(v) {
  const n = String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
  if (!n || n.length > 80) throw new HttpError(400, 'Please enter a name (up to 80 characters).');
  return n;
}
function checkPassword(pw, email) {
  const p = String(pw == null ? '' : pw);
  if (p.length < 8 || p.length > 128) throw new HttpError(400, 'Password must be 8–128 characters.');
  if (email && p.toLowerCase() === email.toLowerCase()) throw new HttpError(400, "Password can't be the same as the email.");
  return p;
}
function generatePassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 12; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

/* ── who may manage whom ── */
function canManage(actor, target) {
  if (isOwnerAccount(target)) return false;       // nobody manages the owner
  if (isOwner(actor)) return true;                // the owner manages everyone else
  return target.role === 'user';                  // a delegated admin only manages regular users
}
const need = (actor, key, what) => { if (!has(actor, key)) throw new HttpError(403, `You don't have permission to ${what}.`); };
const getTarget = id => { const t = db.getUserById(Number(id)); if (!t) throw new HttpError(404, 'User not found.'); return t; };
const same = (a, b) => !!a && !!b && a.id != null && a.id === b.id;

/* ── actions (each one is written to the activity log) ── */
async function createUser(actor, input, ip) {
  need(actor, 'users.create', 'create users');
  const email = checkEmail(input.email), name = checkName(input.name);
  if (db.getUserByEmail(email)) throw new HttpError(409, 'An account with this email already exists.');
  const generated = input.password ? null : generatePassword();
  const password = checkPassword(input.password || generated, email);
  const ownerEmail = email === config.OWNER_EMAIL;
  const wantsAdmin = input.role === 'admin';
  if ((wantsAdmin || input.permissions !== undefined) && !isOwner(actor)) throw new HttpError(403, 'Only the owner can create admins or choose permissions.');
  if (input.role !== undefined && !['admin', 'user'].includes(input.role)) throw new HttpError(400, 'Role must be "admin" or "user".');
  const role = (ownerEmail || wantsAdmin) ? 'admin' : 'user';
  const perms = ownerEmail ? ['*'] : normalizePerms(role, input.permissions);
  const id = db.insertUser(email, name, await sec.hashPassword(password), role, perms);
  db.addAudit(actor, 'user_create', `${email} as ${role} (${describePerms(perms)})`, ip);
  return { user: publicUser(db.getUserById(id)), generatedPassword: generated };
}

function updateUser(actor, id, patch, ip) {
  patch = patch || {};
  const target = getTarget(id);
  const ownerFields = patch.role !== undefined || patch.permissions !== undefined;
  if (isOwnerAccount(target)) {
    if (ownerFields || patch.active !== undefined) throw new HttpError(403, 'The owner account is always an active admin with full access and cannot be changed.');
    if (!isOwner(actor)) throw new HttpError(403, "You can't change the owner account.");
  } else {
    need(actor, 'users.edit', 'edit users');
    if (!canManage(actor, target)) throw new HttpError(403, 'You can only manage regular users.');
  }
  if (ownerFields && !isOwner(actor)) throw new HttpError(403, 'Only the owner can change roles and permissions.');
  if (patch.role !== undefined && !['admin', 'user'].includes(patch.role)) throw new HttpError(400, 'Role must be "admin" or "user".');

  const changes = {}, log = [];
  if (patch.name !== undefined) {
    const n = checkName(patch.name);
    if (n !== target.name) { changes.name = n; log.push(['user_update', `${target.email}: name "${target.name}" → "${n}"`]); }
  }
  if (patch.active !== undefined) {
    const active = patch.active ? 1 : 0;
    if (!active && same(actor, target)) throw new HttpError(400, "You can't disable your own account.");
    if (active !== target.active) { changes.active = active; log.push([active ? 'user_enable' : 'user_disable', target.email]); }
  }
  if (ownerFields) {
    const newRole = patch.role !== undefined ? patch.role : target.role;
    let perms;
    if (newRole === target.role) perms = normalizePerms(newRole, patch.permissions !== undefined ? patch.permissions : parsePerms(target.permissions));
    else if (newRole === 'user') {
      perms = normalizePerms('user', patch.permissions !== undefined ? patch.permissions : parsePerms(target.permissions));   // demoted people keep the tools they had
      if (!perms.length && patch.permissions === undefined) perms = [...USER_DEFAULT];
    } else perms = normalizePerms('admin', patch.permissions);                                                                // promoted: exactly what was chosen (tools only if nothing)
    const before = effective(target), after = effective({ ...target, role: newRole, permissions: JSON.stringify(perms) });
    if (newRole !== target.role) {
      changes.role = newRole;
      log.push(['role_change', `${target.email}: ${target.role} → ${newRole} (${describePerms(perms)})`]);
    } else if (JSON.stringify(parsePerms(target.permissions)) !== JSON.stringify(perms)) {
      const added = after.filter(k => !before.includes(k)), removed = before.filter(k => !after.includes(k));
      log.push(['permissions_change', `${target.email}: ${[...added.map(k => '+' + k), ...removed.map(k => '−' + k)].join(' ') || describePerms(perms)}`]);
    }
    changes.permissions = JSON.stringify(perms);
  }
  if (!Object.keys(changes).length) return publicUser(target);
  db.updateUser(target.id, changes);
  if (changes.active === 0) db.deleteUserSessions(target.id);          // disabled people are signed out at once
  log.forEach(([action, detail]) => db.addAudit(actor, action, detail, ip));
  return publicUser(db.getUserById(target.id));
}

function deleteUser(actor, id, ip) {
  const target = getTarget(id);
  if (isOwnerAccount(target)) throw new HttpError(403, 'The owner account cannot be deleted.');
  if (same(actor, target)) throw new HttpError(400, "You can't delete your own account.");
  need(actor, 'users.delete', 'delete users');
  if (!canManage(actor, target)) throw new HttpError(403, 'You can only manage regular users.');
  db.deleteUser(target.id);
  db.addAudit(actor, 'user_delete', `${target.email} (${target.role})`, ip);
  return { ok: true };
}

async function resetPassword(actor, id, password, ip) {
  const target = getTarget(id);
  if (isOwnerAccount(target)) { if (!isOwner(actor)) throw new HttpError(403, "You can't change the owner account."); }
  else { need(actor, 'users.edit', 'reset passwords'); if (!canManage(actor, target)) throw new HttpError(403, 'You can only manage regular users.'); }
  const generated = password ? null : generatePassword();
  const pw = checkPassword(password || generated, target.email);
  db.updateUser(target.id, { password_hash: await sec.hashPassword(pw) });
  db.deleteUserSessions(target.id);                                    // old sign-ins stop working
  db.addAudit(actor, 'password_reset', target.email, ip);
  return { ok: true, generatedPassword: generated };
}

function revokeSessions(actor, id, ip) {
  const target = getTarget(id);
  if (isOwnerAccount(target)) { if (!isOwner(actor)) throw new HttpError(403, "You can't change the owner account."); }
  else { need(actor, 'users.edit', 'sign users out'); if (!canManage(actor, target)) throw new HttpError(403, 'You can only manage regular users.'); }
  db.deleteUserSessions(target.id);
  db.addAudit(actor, 'sessions_revoked', target.email, ip);
  return { ok: true };
}

/* Self sign-up (after the email code is confirmed). The owner's email always becomes the owner account. */
function registerUser({ email, name, passwordHash }, ip) {
  const ownerEmail = email === config.OWNER_EMAIL;
  const id = db.insertUser(email, name, passwordHash, ownerEmail ? 'admin' : 'user', ownerEmail ? ['*'] : USER_DEFAULT);
  const user = db.getUserById(id);
  db.addAudit(user, 'signup', ownerEmail ? 'owner account' : null, ip);
  return user;
}

/* The owner is always an active admin with full access — re-asserted on every start and every sign-in. */
function ensureOwnerAccount() {
  const u = db.getUserByEmail(config.OWNER_EMAIL);
  if (!u) return null;
  if (u.role !== 'admin' || !u.active || u.permissions !== '["*"]') {
    db.updateUser(u.id, { role: 'admin', active: 1, permissions: '["*"]' });
    db.addAudit({ id: null, email: '(system)' }, 'owner_enforced', config.OWNER_EMAIL, null);
  }
  return db.getUserByEmail(config.OWNER_EMAIL);
}

module.exports = {
  PERMISSIONS, PERM_KEYS, USER_DEFAULT, SYSTEM,
  isOwner, isOwnerAccount, isFull, effective, has, parsePerms, normalizePerms, describePerms, publicUser,
  normalizeEmail, checkEmail, checkName, checkPassword, generatePassword, canManage,
  createUser, updateUser, deleteUser, resetPassword, revokeSessions, registerUser, ensureOwnerAccount,
  listUsers: filters => db.listUsers(filters).map(publicUser)
};
