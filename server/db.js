'use strict';
/* ──────────────────────────────────────────────────────────────
   Database (SQLite, one file: data/app.db). Created and upgraded automatically on start.

   users          who can sign in: role (admin | user) + permissions (JSON list, or ["*"] = full access)
   sessions       who is signed in (only a hash of the cookie token is stored)
   audit_log      who did what (IDs / file names only — never passwords, tokens or mailbox content)
   otp_codes      one-time sign-up / sign-in / password-reset codes (stored hashed, expire in minutes)
   ────────────────────────────────────────────────────────────── */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');          // built into Node 22.13+, nothing to install
const config = require('./config');

fs.mkdirSync(path.dirname(config.DB_FILE), { recursive: true });
const db = new DatabaseSync(config.DB_FILE);
// DELETE journal mode (SQLite's default) rather than WAL: every change is written straight into app.db,
// so a database viewer (e.g. the VS Code "SQLite Viewer" extension) sees current data.
db.exec('PRAGMA journal_mode = DELETE;');

const USERS_TABLE = name => `
  CREATE TABLE ${name} (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    name          TEXT    NOT NULL,
    password_hash TEXT,
    provider      TEXT    NOT NULL DEFAULT 'password',
    provider_id   TEXT,
    role          TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    permissions   TEXT    NOT NULL DEFAULT '["postman.use"]',
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    last_login_at TEXT
  )`;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    ip         TEXT,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    email      TEXT,
    action     TEXT NOT NULL,
    detail     TEXT,
    ip         TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
  CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action);
  CREATE TABLE IF NOT EXISTS otp_codes (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    purpose        TEXT    NOT NULL,
    email          TEXT    NOT NULL COLLATE NOCASE,
    challenge_hash TEXT    NOT NULL UNIQUE,
    code_hash      TEXT    NOT NULL,
    payload        TEXT,
    expires_at     INTEGER NOT NULL,
    attempts       INTEGER NOT NULL DEFAULT 0,
    consumed       INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    ip             TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_otp_email ON otp_codes(email, purpose);
`;

/* Version 1 of this project had role 'member' and no permissions column. Upgrade it in place:
   people keep their accounts and sign-ins; old admins keep full access; 'member' becomes 'user'. */
function migrateV1() {
  db.exec('PRAGMA foreign_keys = OFF;');                  // so dropping the old table doesn't cascade into sessions
  db.exec('BEGIN');
  try {
    db.exec(USERS_TABLE('users_v2'));
    db.exec(`
      INSERT INTO users_v2 (id, email, name, password_hash, provider, provider_id, role, permissions, active, created_at, updated_at, last_login_at)
      SELECT id, email, name, password_hash, provider, provider_id,
             CASE role WHEN 'admin' THEN 'admin' ELSE 'user' END,
             CASE role WHEN 'admin' THEN '["*"]' ELSE '["postman.use"]' END,
             active, created_at, created_at, last_login_at
      FROM users`);
    db.exec('DROP TABLE users');
    db.exec('ALTER TABLE users_v2 RENAME TO users');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const hasTable = name => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
if (hasTable('users') && !db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'permissions')) migrateV1();
if (!hasTable('users')) db.exec(USERS_TABLE('users'));
db.exec(SCHEMA);
db.exec('PRAGMA foreign_keys = ON;');

/* ── queries ── */
const q = {
  userById:     db.prepare('SELECT * FROM users WHERE id = ?'),
  userByEmail:  db.prepare('SELECT * FROM users WHERE email = ?'),
  insertUser:   db.prepare('INSERT INTO users (email, name, password_hash, role, permissions) VALUES (?, ?, ?, ?, ?)'),
  deleteUser:   db.prepare('DELETE FROM users WHERE id = ?'),
  touchLogin:   db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?"),
  insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)'),
  sessionUser:  db.prepare(`
    SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  deleteOtherSessions: db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  insertAudit:  db.prepare('INSERT INTO audit_log (user_id, email, action, detail, ip) VALUES (?, ?, ?, ?, ?)'),
  insertOtp:    db.prepare('INSERT INTO otp_codes (purpose, email, challenge_hash, code_hash, payload, expires_at, created_at, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  otpByChallenge: db.prepare('SELECT * FROM otp_codes WHERE challenge_hash = ?'),
  otpAttempt:   db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?'),
  otpConsume:   db.prepare('UPDATE otp_codes SET consumed = 1 WHERE id = ?'),
  otpInvalidate: db.prepare('UPDATE otp_codes SET consumed = 1 WHERE email = ? AND purpose = ? AND consumed = 0'),
  otpCountSince: db.prepare('SELECT COUNT(*) AS n FROM otp_codes WHERE email = ? AND created_at > ?'),
  otpPurge:     db.prepare('DELETE FROM otp_codes WHERE expires_at < ?'),
};

const USER_COLUMNS = new Set(['name', 'password_hash', 'role', 'permissions', 'active', 'provider', 'provider_id']);

module.exports = {
  raw: db,

  /* users */
  getUserById: id => q.userById.get(id),
  getUserByEmail: email => q.userByEmail.get(email),
  insertUser: (email, name, passwordHash, role, permissions) => Number(q.insertUser.run(email, name, passwordHash, role, JSON.stringify(permissions)).lastInsertRowid),
  updateUser(id, fields) {
    const keys = Object.keys(fields).filter(k => USER_COLUMNS.has(k));
    if (!keys.length) return;
    const sql = `UPDATE users SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`;
    db.prepare(sql).run(...keys.map(k => (k === 'permissions' && typeof fields[k] !== 'string') ? JSON.stringify(fields[k]) : fields[k]), id);
  },
  deleteUser: id => q.deleteUser.run(id),
  touchLogin: id => q.touchLogin.run(id),
  listUsers({ search, role, status } = {}) {
    const where = [], args = [];
    if (search) { where.push('(email LIKE ? OR name LIKE ?)'); args.push(`%${search}%`, `%${search}%`); }
    if (role === 'admin' || role === 'user') { where.push('role = ?'); args.push(role); }
    if (status === 'active') where.push('active = 1');
    if (status === 'disabled') where.push('active = 0');
    return db.prepare(`SELECT * FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id LIMIT 2000`).all(...args);
  },
  countUsers: () => db.prepare('SELECT COUNT(*) AS total, SUM(role = \'admin\') AS admins, SUM(active = 0) AS disabled FROM users').get(),

  /* sessions */
  createSession: (tokenHash, userId, expiresAt, ip, ua) => q.insertSession.run(tokenHash, userId, expiresAt, ip, ua),
  getSessionUser: tokenHash => q.sessionUser.get(tokenHash, Date.now()),
  deleteSession: tokenHash => q.deleteSession.run(tokenHash),
  deleteUserSessions: userId => q.deleteUserSessions.run(userId),
  deleteOtherSessions: (userId, keepHash) => q.deleteOtherSessions.run(userId, keepHash),
  purgeExpiredSessions: () => q.purgeSessions.run(Date.now()),

  /* audit log */
  addAudit: (user, action, detail, ip) => q.insertAudit.run(user && user.id ? user.id : null, user ? user.email : null, action, detail ? String(detail).slice(0, 300) : null, ip || null),
  listAudit({ limit, action, search, hours } = {}) {
    const where = [], args = [];
    if (action) { where.push('action = ?'); args.push(action); }
    if (search) { where.push("(IFNULL(email,'') || ' ' || action || ' ' || IFNULL(detail,'') || ' ' || IFNULL(ip,'')) LIKE ?"); args.push(`%${search}%`); }
    if (hours) { where.push("created_at >= datetime('now', ?)"); args.push(`-${Number(hours)} hours`); }
    const lim = Math.min(Math.max(Number(limit) || 200, 1), 2000);
    return db.prepare(`SELECT id, user_id, email, action, detail, ip, created_at FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${lim}`).all(...args);
  },
  countAuditSince: (action, hours) => db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND created_at >= datetime('now', ?)").get(action, `-${Number(hours)} hours`).n,
  purgeAuditOlderThan: days => db.prepare("DELETE FROM audit_log WHERE created_at < datetime('now', ?)").run(`-${Number(days)} days`).changes,
  purgeAuditAll: () => db.prepare('DELETE FROM audit_log').run().changes,

  /* one-time codes */
  insertOtp: (purpose, email, challengeHash, codeHash, payload, expiresAt, ip) => q.insertOtp.run(purpose, email, challengeHash, codeHash, payload ? JSON.stringify(payload) : null, expiresAt, Date.now(), ip || null),
  getOtp: challengeHash => q.otpByChallenge.get(challengeHash),
  bumpOtpAttempts: id => q.otpAttempt.run(id),
  consumeOtp: id => q.otpConsume.run(id),
  invalidateOtps: (email, purpose) => q.otpInvalidate.run(email, purpose),
  countOtpsSince: (email, sinceMs) => q.otpCountSince.get(email, sinceMs).n,
  purgeExpiredOtps: () => q.otpPurge.run(Date.now() - 3600 * 1000),


  close: () => db.close()
};