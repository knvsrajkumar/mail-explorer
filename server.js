'use strict';
/* ──────────────────────────────────────────────────────────────
   Mail Explorer server.   Run:  npm start   →  http://localhost:3000
   server/   config · db · security · users (the rules) · routes-auth · routes-admin · routes-clouds
   public/   login page + the app (shell, Postman console = Mail Explorer, Admin console)
   ────────────────────────────────────────────────────────────── */
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13)) {
  console.error(`\n  Node.js 22.13 or newer is required (you have ${process.versions.node}).\n  Download the current LTS from https://nodejs.org and run this again.\n`);
  process.exit(1);
}

const express = require('express');
const config = require('./server/config');
const db = require('./server/db');
const sec = require('./server/security');
const U = require('./server/users');

if (config.IS_PROD && sec.mailMode() === 'console') {
  console.error('Refusing to start in production without SMTP_HOST in .env — sign-in codes must be emailed, not printed.');
  process.exit(1);
}

const PUBLIC = require('path').join(config.ROOT, 'public');
const app = express();
app.disable('x-powered-by');
if (config.TRUST_PROXY) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  next();
});
app.use('/api/clouds', express.json({ limit: '64kb' }));
app.use(express.json({ limit: '10kb' }));
app.use((req, res, next) => {                                      // block cross-site posts
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) throw 0; } catch (e) { return res.status(403).json({ error: 'Cross-site request blocked.' }); } }
  next();
});
app.use(sec.attachUser);

/* ── public: sign-in page, logo, auth API ── */
app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.set('Cache-Control', 'no-store');
  res.sendFile('login.html', { root: PUBLIC });
});
app.get('/logo.png', (req, res) => res.sendFile('logo.png', { root: PUBLIC }));
app.use('/api/auth', require('./server/routes-auth'));

/* ── everything below needs a signed-in user ── */
app.use(sec.requireAuth);

const AUDIT_ACTIONS = new Set(['export_csv', 'export_excel', 'open_mailbox', 'view_message', 'token_generate', 'clouds_load']);   // events the browser reports
app.post('/api/audit', (req, res) => {
  if (!U.has(req.user, 'postman.use')) return res.status(403).json({ error: 'Not allowed.' });
  const { action, detail } = req.body || {};
  if (!AUDIT_ACTIONS.has(action)) return res.status(400).json({ error: 'Unknown action.' });
  db.addAudit(req.user, action, typeof detail === 'string' ? detail : null, req.ip);
  res.json({ ok: true });
});
app.use('/api/admin', require('./server/routes-admin'));
app.use('/api/clouds', require('./server/routes-clouds'));

/* ── the app: each console's code is only sent to people who may use it ── */
const ASSET_RULES = {
  '/js/app.js':     u => U.has(u, 'postman.use'),                  // the Postman console (Mail Explorer)
  '/js/admin.js':   u => u.role === 'admin'
};
app.use((req, res, next) => {
  const rule = ASSET_RULES[req.path];
  if (rule && !rule(req.user)) return res.status(403).type('text').send('Not allowed');
  next();
});
app.get('/', (req, res) => res.sendFile('index.html', { root: PUBLIC }));
app.use(express.static(PUBLIC, { index: false }));

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
  res.status(404).type('text').send('Not found');
});
app.use((err, req, res, next) => {
  if (err instanceof sec.HttpError) {                                               // our own, deliberately worded messages
    if (err.status >= 500) console.error(err.message);
    return res.status(err.status).json({ error: err.message });
  }
  const status = err && err.status >= 400 && err.status < 500 ? err.status : 500;   // bad JSON, too-large body…
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong.' : status === 413 ? 'Request too large.' : 'Invalid request.' });
});

/* ── start ── */
U.ensureOwnerAccount();
db.purgeExpiredSessions(); db.purgeExpiredOtps();
setInterval(() => { db.purgeExpiredSessions(); db.purgeExpiredOtps(); }, 60 * 60 * 1000).unref();

const server = app.listen(config.PORT, config.HOST, () => {
  console.log(`\n  Mail Explorer is running → http://localhost:${config.PORT}`);
  console.log(`  Sign-in limited to @${config.ALLOWED_DOMAIN} accounts · owner: ${config.OWNER_EMAIL}`);
  console.log(`  Sign-up: ${config.ALLOW_SIGNUP ? 'open (email code required once)' : 'off — admins create accounts'} · sign-in: password${config.ALLOW_OTP_LOGIN ? ' or emailed code' : ' only'}`);
  console.log(`  Codes are ${sec.mailMode() === 'smtp' ? 'emailed via ' + config.SMTP.host : 'PRINTED HERE in this terminal (no SMTP_HOST set in .env)'}`);
  if (config.RELAY_ALLOW_PRIVATE) console.log('  ⚠  Admin-clouds relay may call http:// and private / localhost addresses (RELAY_ALLOW_PRIVATE=true) — for local testing only');
  if (config.RELAY_ALLOWED_HOSTS.length) console.log('  Admin-clouds relay limited to: ' + config.RELAY_ALLOWED_HOSTS.join(', '));
  console.log('');
});
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `\n  Port ${config.PORT} is already in use. Set PORT=3001 in .env (or stop the other program).\n` : e);
  process.exit(1);
});