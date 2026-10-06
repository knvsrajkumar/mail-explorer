'use strict';
/* ──────────────────────────────────────────────────────────────
   Sign-up, sign-in, one-time codes (OTP), password reset, sign-out, "who am I".
   There is deliberately NO "sign up as admin" / "sign in as admin" option anywhere: everyone signs up as a
   regular user, and only the owner can make someone an admin (Admin console → Users).
   ────────────────────────────────────────────────────────────── */
const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const db = require('./db');
const sec = require('./security');
const U = require('./users');
const { HttpError } = sec;

const router = express.Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* what the browser needs to continue after a code has been sent */
const otpReply = (req, o) => ({
  otpRequired: true, challenge: o.challenge, purpose: o.purpose, email: o.email,
  resendAfter: o.resendAfter, ttlMinutes: config.OTP_TTL_MIN,
  consoleHint: sec.mailMode() === 'console' && sec.isLocalRequest(req)     // "look in the terminal" — only ever shown to someone on this machine
});

function finishLogin(req, res, user) {
  if (user.email.toLowerCase() === config.OWNER_EMAIL) user = U.ensureOwnerAccount() || user;
  db.touchLogin(user.id);
  sec.startSession(req, res, user.id);
  db.addAudit(user, 'login', null, req.ip);
  res.json({ user: U.publicUser(db.getUserById(user.id)) });
}

router.get('/config', (req, res) => res.json({ domain: config.ALLOWED_DOMAIN, signupEnabled: config.ALLOW_SIGNUP, otpLoginEnabled: config.ALLOW_OTP_LOGIN }));

/* ── sign up: details → code by email → account ── */
router.post('/signup', wrap(async (req, res) => {
  if (!config.ALLOW_SIGNUP) throw new HttpError(403, 'Sign-up is turned off. Ask an admin to create your account.');
  if (sec.rateLimited('signup-ip:' + req.ip, 20, 3600 * 1000)) throw new HttpError(429, 'Too many sign-up attempts. Please try again later.');
  const b = req.body || {};
  const email = U.checkEmail(b.email), name = U.checkName(b.name), password = U.checkPassword(b.password, email);
  if (db.getUserByEmail(email)) throw new HttpError(409, 'An account with this email already exists. Try signing in.');
  const o = await sec.issueOtp({ purpose: 'signup', email, payload: { name, passwordHash: await sec.hashPassword(password) }, ip: req.ip });
  db.addAudit(null, 'otp_sent', `sign-up code for ${email}`, req.ip);
  res.json(otpReply(req, o));
}));

/* ── sign in with a password: straight in (no code — the code is only for sign-up and password reset) ── */
router.post('/login', wrap(async (req, res) => {
  const b = req.body || {};
  const email = U.checkEmail(b.email);
  const password = String(b.password == null ? '' : b.password).slice(0, 128);
  const keys = ['login:' + req.ip + ':' + email, 'loginip:' + req.ip];
  const wait = Math.max(...keys.map(sec.lockedFor));
  if (wait) throw new HttpError(429, `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} min.`);
  const user = db.getUserByEmail(email);
  const ok = await sec.verifyPassword(password, user && user.password_hash ? user.password_hash : await sec.dummyHash);
  if (!user || !user.password_hash || !user.active || !ok) {
    sec.recordFail(keys[0], 5, 15 * 60 * 1000);
    sec.recordFail(keys[1], 30, 15 * 60 * 1000);
    db.addAudit(user || null, 'login_failed', user ? null : email, req.ip);
    throw new HttpError(401, 'Incorrect email or password.');
  }
  sec.clearFails(...keys);
  finishLogin(req, res, user);
}));

/* ── sign in with an emailed code instead of a password (the code is confirmed at /otp/verify) ── */
router.post('/login-otp/start', wrap(async (req, res) => {
  if (!config.ALLOW_OTP_LOGIN) throw new HttpError(403, 'Signing in with a code is turned off. Please use your password.');
  if (sec.rateLimited('otp-login-ip:' + req.ip, 20, 3600 * 1000)) throw new HttpError(429, 'Too many requests. Please try again later.');
  const email = U.checkEmail((req.body || {}).email);
  const user = db.getUserByEmail(email);
  if (user && user.active) {
    const o = await sec.issueOtp({ purpose: 'login', email, payload: { userId: user.id }, ip: req.ip });
    db.addAudit(user, 'otp_sent', 'sign-in code', req.ip);
    return res.json(otpReply(req, o));
  }
  // Same-looking answer for unknown or disabled emails (no code is sent), so nobody can find out who has an account.
  res.json({ otpRequired: true, challenge: crypto.randomBytes(24).toString('base64url'), purpose: 'login', email: sec.maskEmail(email),
             resendAfter: config.OTP_RESEND_SECONDS, ttlMinutes: config.OTP_TTL_MIN, consoleHint: false });
}));

/* ── confirm a code (sign-up or sign-in) ── */
router.post('/otp/verify', wrap(async (req, res) => {
  if (sec.rateLimited('otp-verify-ip:' + req.ip, 60, 15 * 60 * 1000)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
  const { challenge, code } = req.body || {};
  const r = sec.checkOtp(challenge, code, ['signup', 'login']);
  if (!r.ok) { db.addAudit(null, 'otp_failed', null, req.ip); throw new HttpError(r.status, r.error); }
  const email = r.row.email;
  if (r.row.purpose === 'login') {
    const user = db.getUserById(r.payload.userId);
    if (!user || !user.active) throw new HttpError(401, 'Incorrect email or password.');
    return finishLogin(req, res, user);
  }
  if (db.getUserByEmail(email)) throw new HttpError(409, 'An account with this email already exists. Try signing in.');
  const user = U.registerUser({ email, name: r.payload.name, passwordHash: r.payload.passwordHash }, req.ip);
  sec.startSession(req, res, user.id);
  res.status(201).json({ user: U.publicUser(db.getUserById(user.id)) });
}));

router.post('/otp/resend', wrap(async (req, res) => {
  res.json(otpReply(req, await sec.resendOtp((req.body || {}).challenge, req.ip)));
}));

/* ── forgot password: email → code → new password ── */
router.post('/reset/start', wrap(async (req, res) => {
  if (sec.rateLimited('reset-ip:' + req.ip, 10, 3600 * 1000)) throw new HttpError(429, 'Too many requests. Please try again later.');
  const email = U.checkEmail((req.body || {}).email);
  const user = db.getUserByEmail(email);
  if (user && user.active && user.password_hash) {
    const o = await sec.issueOtp({ purpose: 'reset', email, payload: { userId: user.id }, ip: req.ip });
    db.addAudit(user, 'otp_sent', 'password reset code', req.ip);
    return res.json(otpReply(req, o));
  }
  // Same-looking answer for unknown or disabled emails, so nobody can find out who has an account.
  res.json({ otpRequired: true, challenge: crypto.randomBytes(24).toString('base64url'), purpose: 'reset', email: sec.maskEmail(email),
             resendAfter: config.OTP_RESEND_SECONDS, ttlMinutes: config.OTP_TTL_MIN, consoleHint: false });
}));

router.post('/reset/confirm', wrap(async (req, res) => {
  if (sec.rateLimited('otp-verify-ip:' + req.ip, 60, 15 * 60 * 1000)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
  const { challenge, code, password } = req.body || {};
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw new HttpError(400, 'Password must be 8–128 characters.');
  const r = sec.checkOtp(challenge, code, ['reset']);
  if (!r.ok) { db.addAudit(null, 'otp_failed', 'password reset', req.ip); throw new HttpError(r.status, r.error); }
  const user = db.getUserById(r.payload.userId);
  if (!user || !user.active) throw new HttpError(400, 'That code is not valid or has expired. Request a new one.');
  U.checkPassword(password, user.email);
  db.updateUser(user.id, { password_hash: await sec.hashPassword(password) });
  db.deleteUserSessions(user.id);                                        // every old sign-in stops working
  db.addAudit(user, 'password_reset_self', null, req.ip);
  res.json({ ok: true });
}));

/* ── signed-in actions ── */
router.post('/logout', (req, res) => {
  if (req.user) db.addAudit(req.user, 'logout', null, req.ip);
  sec.endSession(req, res);
  res.json({ ok: true });
});

router.get('/me', sec.requireAuth, (req, res) => res.json({ user: U.publicUser(req.user) }));

router.post('/change-password', sec.requireAuth, wrap(async (req, res) => {
  if (sec.rateLimited('chpw:' + req.user.id, 10, 15 * 60 * 1000)) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.');
  const { current, password } = req.body || {};
  if (!req.user.password_hash || !(await sec.verifyPassword(String(current == null ? '' : current).slice(0, 128), req.user.password_hash))) throw new HttpError(400, 'Your current password is not correct.');
  U.checkPassword(password, req.user.email);
  db.updateUser(req.user.id, { password_hash: await sec.hashPassword(password) });
  db.deleteOtherSessions(req.user.id, req.sessionHash);                  // other devices are signed out, this one stays
  db.addAudit(req.user, 'password_change', null, req.ip);
  res.json({ ok: true });
}));

module.exports = router;