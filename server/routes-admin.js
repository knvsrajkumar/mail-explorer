'use strict';
/* ──────────────────────────────────────────────────────────────
   Admin console API. Everything needs the admin role AND the specific permission for that action;
   the real rules (who may manage whom, owner-only role changes…) are in users.js.
   ────────────────────────────────────────────────────────────── */
const express = require('express');
const config = require('./config');
const db = require('./db');
const U = require('./users');
const { HttpError } = require('./security');

const router = express.Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.use((req, res, next) => (req.user && req.user.role === 'admin') ? next() : res.status(403).json({ error: 'Admins only.' }));
const perm = key => (req, res, next) => U.has(req.user, key) ? next()
  : res.status(403).json({ error: `You don't have permission: ${(U.PERMISSIONS.find(p => p.key === key) || {}).label || key}.` });

router.get('/permissions', (req, res) => res.json({ permissions: U.PERMISSIONS, userDefaults: U.USER_DEFAULT, ownerEmail: config.OWNER_EMAIL, me: U.publicUser(req.user) }));

router.get('/overview', wrap(async (req, res) => {
  const out = {};
  if (U.has(req.user, 'users.view')) { const c = db.countUsers(); out.users = { total: c.total || 0, admins: c.admins || 0, disabled: c.disabled || 0 }; }
  if (U.has(req.user, 'activity.view')) {
    out.activity = {
      signIns24h: db.countAuditSince('login', 24), failed24h: db.countAuditSince('login_failed', 24),
      tokens24h: db.countAuditSince('token_generate', 24),
      exports24h: db.countAuditSince('export_csv', 24) + db.countAuditSince('export_excel', 24),
      recent: db.listAudit({ limit: 8 })
    };
  }
  if (!out.users && !out.activity) throw new HttpError(403, 'No admin permissions have been given to you yet. Ask the owner.');
  res.json(out);
}));

router.get('/users', perm('users.view'), (req, res) =>
  res.json({ users: U.listUsers({ search: String(req.query.q || '').slice(0, 100), role: req.query.role, status: req.query.status }) }));

router.post('/users', perm('users.create'), wrap(async (req, res) => res.status(201).json(await U.createUser(req.user, req.body || {}, req.ip))));
router.patch('/users/:id', perm('users.edit'), wrap(async (req, res) => res.json({ user: U.updateUser(req.user, req.params.id, req.body || {}, req.ip) })));
router.post('/users/:id/reset-password', perm('users.edit'), wrap(async (req, res) => res.json(await U.resetPassword(req.user, req.params.id, (req.body || {}).password || null, req.ip))));
router.post('/users/:id/revoke-sessions', perm('users.edit'), wrap(async (req, res) => res.json(U.revokeSessions(req.user, req.params.id, req.ip))));
router.delete('/users/:id', perm('users.delete'), wrap(async (req, res) => res.json(U.deleteUser(req.user, req.params.id, req.ip))));

router.get('/activity', perm('activity.view'), (req, res) => res.json({ entries: db.listAudit({
  limit: req.query.limit, action: req.query.action || undefined, search: String(req.query.q || '').slice(0, 100) || undefined, hours: Number(req.query.hours) || undefined }) }));

/* Clearing the activity log is owner-only, so nobody else can erase the record of their own actions.
   It really empties the log: nothing is left behind. */
router.delete('/activity', wrap(async (req, res) => {
  if (!U.isOwner(req.user)) throw new HttpError(403, 'Only the owner can clear the activity log.');
  const b = req.body || {};
  let removed;
  if (b.all === true) { removed = db.purgeAuditAll(); }
  else if (Number.isInteger(b.olderThanDays) && b.olderThanDays >= 1 && b.olderThanDays <= 3650) { removed = db.purgeAuditOlderThan(b.olderThanDays); }
  else throw new HttpError(400, 'Choose what to clear: everything, or entries older than a number of days.');
  res.json({ removed });
}));

module.exports = router;