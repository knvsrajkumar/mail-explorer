'use strict';
/* ──────────────────────────────────────────────────────────────
   Security building blocks: password hashing, sign-in sessions, one-time codes (OTP),
   email delivery, and throttling of repeated attempts.
   ────────────────────────────────────────────────────────────── */
const crypto = require('crypto');
const { promisify } = require('util');
const config = require('./config');
const db = require('./db');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const scrypt = promisify(crypto.scrypt);
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEqual = (a, b) => crypto.timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

/* ── passwords (scrypt, built into Node) ── */
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
async function verifyPassword(pw, stored) {
  try {
    const [alg, saltHex, keyHex] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(keyHex, 'hex');
    const key = await scrypt(pw, Buffer.from(saltHex, 'hex'), expected.length);
    return crypto.timingSafeEqual(key, expected);
  } catch (e) { return false; }
}
const dummyHash = hashPassword('not-a-real-password');          // so an unknown email takes as long as a wrong password

/* ── throttling (in memory) ── */
const fails = new Map();      // key -> { count, until, expires }   (failed attempts → temporary lock)
function lockedFor(key) { const f = fails.get(key); return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0; }
function recordFail(key, max, windowMs) {
  const now = Date.now(), f = fails.get(key);
  const cur = f && f.expires > now ? f : { count: 0, until: 0, expires: now + windowMs };
  if (++cur.count >= max) cur.until = now + windowMs;
  fails.set(key, cur);
}
function clearFails(...keys) { keys.forEach(k => fails.delete(k)); }
const counters = new Map();   // key -> { count, resetAt }        (plain "N per window" limits)
function rateLimited(key, max, windowMs) {
  const now = Date.now();
  let c = counters.get(key);
  if (!c || c.resetAt < now) c = { count: 0, resetAt: now + windowMs };
  c.count++; counters.set(key, c);
  return c.count > max;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, f] of fails) if (f.expires < now) fails.delete(k);
  for (const [k, c] of counters) if (c.resetAt < now) counters.delete(k);
}, 10 * 60 * 1000).unref();

/* ── sessions (cookie holds a random token; the database holds only its hash) ── */
const COOKIE_NAME = 'mx_session';
function readCookie(req, name) {
  const part = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : null;
}
function setSessionCookie(res, token, maxAgeSec) {
  res.append('Set-Cookie', `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${config.COOKIE_SECURE ? '; Secure' : ''}`);
}
function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.createSession(sha256(token), userId, Date.now() + config.SESSION_HOURS * 3600 * 1000, req.ip, String(req.headers['user-agent'] || '').slice(0, 200));
  setSessionCookie(res, token, config.SESSION_HOURS * 3600);
}
function endSession(req, res) {
  const token = readCookie(req, COOKIE_NAME);
  if (token) db.deleteSession(sha256(token));
  setSessionCookie(res, '', 0);
}
function attachUser(req, res, next) {                           // who is signed in?
  const token = readCookie(req, COOKIE_NAME);
  req.sessionHash = token ? sha256(token) : null;
  req.user = token ? db.getSessionUser(req.sessionHash) || null : null;
  next();
}
function requireAuth(req, res, next) {
  if (req.user) { res.set('Cache-Control', 'no-store'); return next(); }
  if (req.path.startsWith('/api/') || (req.originalUrl || '').startsWith('/api/')) return res.status(401).json({ error: 'Please sign in.' });
  res.redirect('/login');
}
const isLocalRequest = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);

/* ── email: OTP codes go out by SMTP, or are printed in the server terminal when SMTP isn't set up ── */
const mailMode = () => config.SMTP.host ? 'smtp' : 'console';
let transporter = null;
const PURPOSE_TEXT = {
  signup: ['Confirm your email', 'finish creating your Mail Explorer account'],
  login:  ['Your sign-in code', 'sign in to Mail Explorer'],
  reset:  ['Reset your password', 'reset your Mail Explorer password']
};
async function sendOtpMail(to, code, purpose) {
  const [title, action] = PURPOSE_TEXT[purpose] || ['Your code', 'continue'];
  if (mailMode() === 'console') {
    console.log(`\n  ✉  [no SMTP configured — code shown here instead of emailed]\n     ${title} for ${to}:  ${code}   (valid ${config.OTP_TTL_MIN} min)\n`);
    return;
  }
  if (!transporter) {
    const nodemailer = require('nodemailer');
    transporter = nodemailer.createTransport({
      host: config.SMTP.host, port: config.SMTP.port, secure: config.SMTP.secure,
      auth: config.SMTP.user ? { user: config.SMTP.user, pass: config.SMTP.pass } : undefined
    });
  }
  const text = `${title}\n\nYour verification code is ${code}\nUse it to ${action}. It expires in ${config.OTP_TTL_MIN} minutes.\n\nIf you didn't ask for this, you can ignore this email.`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:420px;margin:auto;border:1px solid #dbe1f3;border-radius:12px;overflow:hidden">
      <div style="height:4px;background:linear-gradient(90deg,#14204f,#2b4fd8,#8b5cf6)"></div>
      <div style="padding:24px"><div style="font-size:13px;color:#6b7694">Mail Explorer · CloudFuze</div>
      <h2 style="margin:6px 0 14px;color:#14204f;font-size:18px">${title}</h2>
      <div style="font-size:32px;letter-spacing:8px;font-weight:700;color:#2b4fd8;background:#eef1fc;border-radius:10px;padding:14px;text-align:center">${code}</div>
      <p style="font-size:13px;color:#14204f;margin:16px 0 4px">Use it to ${action}. It expires in ${config.OTP_TTL_MIN} minutes.</p>
      <p style="font-size:12px;color:#6b7694">If you didn't ask for this, you can ignore this email.</p></div></div>`;
  try { await transporter.sendMail({ from: config.SMTP.from, to, subject: `${title}: ${code}`, text, html }); }
  catch (e) {
    console.error('Could not send email:', e.message);
    throw new HttpError(502, 'We could not send the email. Please try again, or ask an admin for help.');
  }
}

/* ── one-time codes ── */
const maskEmail = email => { const [l, d] = email.split('@'); return `${l[0]}${'•'.repeat(Math.min(Math.max(l.length - 2, 2), 8))}${l.length > 1 ? l[l.length - 1] : ''}@${d}`; };
const genericOtpError = { ok: false, status: 400, error: 'That code is not valid or has expired. Request a new one.' };

/* Create a code for someone (sign-up, sign-in or password reset) and send it. Returns the "challenge" the browser
   must send back together with the code — so a code only works for the exact request that triggered it. */
async function issueOtp({ purpose, email, payload, ip }) {
  email = email.toLowerCase();
  if (db.countOtpsSince(email, Date.now() - 3600 * 1000) >= 6) throw new HttpError(429, 'Too many codes were requested for this email. Please try again in an hour.');
  if (rateLimited('otp-ip:' + ip, 20, 3600 * 1000)) throw new HttpError(429, 'Too many code requests from this network. Please try again later.');
  db.invalidateOtps(email, purpose);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const challenge = crypto.randomBytes(24).toString('base64url');
  db.insertOtp(purpose, email, sha256(challenge), sha256(challenge + ':' + code), payload, Date.now() + config.OTP_TTL_MIN * 60 * 1000, ip);
  try { await sendOtpMail(email, code, purpose); }
  catch (e) { db.invalidateOtps(email, purpose); throw e; }         // the email never went out, so that code must not stay usable
  return { challenge, purpose, email: maskEmail(email), resendAfter: config.OTP_RESEND_SECONDS };
}

function checkOtp(challenge, code, purposes) {
  const row = (typeof challenge === 'string' && challenge.length >= 20) ? db.getOtp(sha256(challenge)) : null;
  if (!row || row.consumed || !purposes.includes(row.purpose) || row.expires_at < Date.now()) return genericOtpError;
  const max = config.OTP_MAX_ATTEMPTS;
  if (row.attempts >= max) { db.consumeOtp(row.id); return { ok: false, status: 429, error: 'Too many wrong attempts. Please request a new code.' }; }
  const given = sha256(challenge + ':' + String(code == null ? '' : code).trim());
  if (!crypto.timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(given))) {
    db.bumpOtpAttempts(row.id);
    const left = max - row.attempts - 1;
    if (left <= 0) { db.consumeOtp(row.id); return { ok: false, status: 429, error: 'Too many wrong attempts. Please request a new code.' }; }
    return { ok: false, status: 400, error: `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` };
  }
  db.consumeOtp(row.id);
  return { ok: true, row, payload: row.payload ? JSON.parse(row.payload) : {} };
}

async function resendOtp(challenge, ip) {
  const row = (typeof challenge === 'string' && challenge.length >= 20) ? db.getOtp(sha256(challenge)) : null;
  if (!row || row.consumed || Date.now() - row.created_at > 3600 * 1000) throw new HttpError(400, 'This request has expired. Please start again.');
  const wait = Math.ceil((row.created_at + config.OTP_RESEND_SECONDS * 1000 - Date.now()) / 1000);
  if (wait > 0) throw new HttpError(429, `Please wait ${wait} second${wait === 1 ? '' : 's'} before asking for another code.`);
  return issueOtp({ purpose: row.purpose, email: row.email, payload: row.payload ? JSON.parse(row.payload) : undefined, ip });
}

module.exports = {
  HttpError, sha256, safeEqual,
  hashPassword, verifyPassword, dummyHash,
  lockedFor, recordFail, clearFails, rateLimited,
  startSession, endSession, attachUser, requireAuth, readCookie, COOKIE_NAME, isLocalRequest,
  mailMode, issueOtp, checkOtp, resendOtp, maskEmail
};
