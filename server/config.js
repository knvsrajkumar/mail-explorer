'use strict';
/* ──────────────────────────────────────────────────────────────
   Settings. Read from ".env" (copy .env.example to .env), with safe defaults.
   Every other file gets its settings from here.
   ────────────────────────────────────────────────────────────── */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function loadEnv(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return; }
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv(path.join(ROOT, '.env'));

const env = process.env;
const bool = (v, d) => (v === undefined || v === '') ? d : /^(1|true|yes|on)$/i.test(String(v).trim());
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

module.exports = {
  ROOT,
  PORT: num(env.PORT, 3000),
  HOST: env.HOST || '127.0.0.1',                               // localhost only unless you change it
  IS_PROD: env.NODE_ENV === 'production',
  TRUST_PROXY: bool(env.TRUST_PROXY, false),
  COOKIE_SECURE: env.NODE_ENV === 'production' || bool(env.COOKIE_SECURE, false),   // needs HTTPS

  DB_FILE: env.DB_FILE || path.join(ROOT, 'data', 'app.db'),

  /* who may sign in, and the one account that is always admin and can never be changed by anyone else */
  ALLOWED_DOMAIN: (env.ALLOWED_DOMAIN || 'cloudfuze.com').trim().toLowerCase().replace(/^@/, ''),
  OWNER_EMAIL: (env.OWNER_EMAIL || 'sairaj.kanigicharla@cloudfuze.com').trim().toLowerCase(),
  ALLOW_SIGNUP: bool(env.ALLOW_SIGNUP, true),                  // false = only admins can create accounts
  SESSION_HOURS: num(env.SESSION_HOURS, 12),

  /* one-time codes (OTP): always used to confirm a new account and to reset a password.
     Signing in with a password never asks for one. */
  ALLOW_OTP_LOGIN: bool(env.ALLOW_OTP_LOGIN, true),            // true = the login page also offers "Email code" (sign in with a code instead of a password)
  OTP_TTL_MIN: num(env.OTP_TTL_MIN, 10),                       // how long a code works
  OTP_MAX_ATTEMPTS: num(env.OTP_MAX_ATTEMPTS, 5),              // wrong guesses before a code is cancelled
  OTP_RESEND_SECONDS: num(env.OTP_RESEND_SECONDS, 30),         // wait before asking for another code

  /* email delivery for OTP codes. Without SMTP_HOST the code is printed in the server terminal instead. */
  SMTP: {
    host: env.SMTP_HOST || '',
    port: num(env.SMTP_PORT, 587),
    secure: bool(env.SMTP_SECURE, false),                      // true for port 465
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || env.SMTP_USER || 'Mail Explorer <no-reply@' + ((env.ALLOWED_DOMAIN || 'cloudfuze.com').replace(/^@/, '')) + '>'
  },

  /* "Admin clouds" relay: the server calls your clouds URL for the browser (so browser CORS rules don't block it) */
  RELAY_ALLOW_PRIVATE: bool(env.RELAY_ALLOW_PRIVATE, false),       // true = allow http:// and localhost / private networks (local testing only)
  RELAY_ALLOWED_HOSTS: (env.RELAY_ALLOWED_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),   // e.g. *.cloudfuze.com ; empty = any public https host
  RELAY_MAX_RESPONSE_BYTES: 2 * 1024 * 1024,
  RELAY_DEFAULT_TIMEOUT_MS: 30000
};