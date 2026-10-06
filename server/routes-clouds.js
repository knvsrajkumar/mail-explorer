'use strict';
/* ──────────────────────────────────────────────────────────────
   "Admin clouds" relay:  POST /api/clouds/relay
   The Mail Explorer page gives the server a URL + your bearer token; the server makes the call and hands the
   answer back — so browser CORS rules can't get in the way. Used to list your admin clouds and to generate a
   token for one of them. Nothing is stored: the bearer token and the answers are never written to the database.

   Safety: a server that fetches URLs for people can be tricked into reaching internal systems (SSRF), so:
   https only; private, loopback and link-local addresses are refused — checked again at connection time
   (defeats DNS tricks) and on every redirect; only GET / POST and a short list of headers; size and time limits.
   The owner can restrict it further with RELAY_ALLOWED_HOSTS (e.g. *.cloudfuze.com) in .env.
   ────────────────────────────────────────────────────────────── */
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');
const express = require('express');
const config = require('./config');
const db = require('./db');
const U = require('./users');
const { HttpError, rateLimited } = require('./security');

const router = express.Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
router.use((req, res, next) => U.has(req.user, 'postman.use') ? next() : res.status(403).json({ error: "You don't have access to the Postman console." }));

/* ── address safety ── */
function isPrivateV4(ip) {
  const [a, b, c] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
         (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 168) ||
         (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return isPrivateV4(ip);
  const v = String(ip).toLowerCase();
  if (v === '::' || v === '::1') return true;
  let m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);                       // IPv4 written inside IPv6
  if (m) return isPrivateV4(m[1]);
  m = v.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (m) { const hi = parseInt(m[1], 16), lo = parseInt(m[2], 16); return isPrivateV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`); }
  return v.startsWith('::') || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v) || v.startsWith('64:ff9b:') || v.startsWith('2001:db8') || v.startsWith('2002:');
}
const BLOCKED = 'That address is on a private or internal network, which the Postman console blocks for safety. (The owner can allow it for local testing with RELAY_ALLOW_PRIVATE=true in .env.)';
const blocked = () => Object.assign(new HttpError(403, BLOCKED), { blocked: true });

function guardedLookup(hostname, options, cb) {                           // runs when the connection is really made
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!config.RELAY_ALLOW_PRIVATE && addrs.some(a => isPrivateAddress(a.address))) return cb(Object.assign(new Error('blocked'), { code: 'PRIVATE_BLOCKED' }));
    const fam = options && options.family;
    const list = fam === 4 || fam === 6 ? addrs.filter(a => a.family === fam) : addrs;
    if (!list.length) return cb(Object.assign(new Error('no address'), { code: 'ENOTFOUND' }));
    if (options && options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}
const hostAllowed = host => config.RELAY_ALLOWED_HOSTS.some(p => p.startsWith('*.') ? (host.endsWith(p.slice(1)) && host.length > p.length - 1) : p.startsWith('.') ? host.endsWith(p) : host === p);
function checkTarget(u) {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HttpError(400, 'Only https:// addresses are allowed.');
  if (u.protocol === 'http:' && !config.RELAY_ALLOW_PRIVATE) throw new HttpError(400, 'Use an https:// address — plain http would expose your token.');
  if (!u.hostname) throw new HttpError(400, 'That URL has no host name.');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!config.RELAY_ALLOW_PRIVATE && ((net.isIP(host) && isPrivateAddress(host)) || /^localhost$|\.localhost$/i.test(host))) throw blocked();
  if (config.RELAY_ALLOWED_HOSTS.length && !hostAllowed(host)) throw new HttpError(403, "That host isn't on the allowed list (RELAY_ALLOWED_HOSTS in .env).");
}

/* ── one HTTP round trip ── */
function requestOnce(u, { method, headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (err, val) => { if (settled) return; settled = true; err ? reject(err) : resolve(val); };
    const req = lib.request(u, { method, headers, agent: false, lookup: guardedLookup }, res => {
      const chunks = []; let total = 0, truncated = false;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const done = () => finish(null, { status: res.statusCode, statusText: res.statusMessage, rawHeaders: res.rawHeaders, buffer: Buffer.concat(chunks), truncated });
      stream.on('data', c => {
        total += c.length;
        if (total > config.RELAY_MAX_RESPONSE_BYTES) { truncated = true; res.destroy(); return; }
        chunks.push(c);
      });
      stream.on('end', done);
      stream.on('close', () => { if (truncated) done(); });
      stream.on('error', e => truncated ? done() : finish(e));
      res.on('aborted', () => { if (!truncated) finish(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })); });
    });
    req.on('error', e => finish(e));
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    if (body && body.length) req.write(body);
    req.end();
  });
}

const NO_SET = new Set(['host', 'content-length', 'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'expect', 'proxy-connection']);
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const TEXTY = /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded|graphql|yaml|x-yaml|soap\+xml)|.*[+\/](json|xml)\b)/i;

function describeError(e) {
  if (e.code === 'PRIVATE_BLOCKED' || e.blocked) return [403, BLOCKED];
  const map = {
    ENOTFOUND: 'Could not find that host (the name does not resolve).', EAI_AGAIN: 'Could not look up that host right now (DNS problem).',
    ECONNREFUSED: 'The server refused the connection.', ETIMEDOUT: 'The request timed out.', ECONNRESET: 'The connection was closed by the server.',
    CERT_HAS_EXPIRED: "The server's HTTPS certificate has expired.", DEPTH_ZERO_SELF_SIGNED_CERT: "The server's HTTPS certificate is self-signed, so it isn't trusted.",
    SELF_SIGNED_CERT_IN_CHAIN: "The server's HTTPS certificate chain isn't trusted.", UNABLE_TO_VERIFY_LEAF_SIGNATURE: "The server's HTTPS certificate can't be verified.",
    ERR_TLS_CERT_ALTNAME_INVALID: "The server's HTTPS certificate doesn't match the host name."
  };
  if (e instanceof HttpError) return [e.status, e.message];
  return [502, map[e.code] || `Request failed: ${e.message}`];
}

async function sendRequest(def) {
  let method = String(def.method || 'GET').toUpperCase();                  // may change on a 303 redirect
  if (!METHODS.has(method)) throw new HttpError(400, 'Unsupported method.');
  if (typeof def.url !== 'string' || !def.url || def.url.length > 4096) throw new HttpError(400, 'Enter a valid URL.');
  let url;
  try { url = new URL(def.url.trim()); } catch (e) { throw new HttpError(400, 'That is not a valid URL (include http:// or https://).'); }
  checkTarget(url);

  const headers = {};
  const list = Array.isArray(def.headers) ? def.headers.slice(0, 60) : [];
  for (const h of list) {
    const k = String((h && h.key) || '').trim(), v = String((h && h.value) == null ? '' : h.value);
    if (!k) continue;
    if (!TOKEN.test(k)) throw new HttpError(400, `Invalid header name: ${k}`);
    if (/[\r\n]/.test(v)) throw new HttpError(400, `Invalid header value for ${k}.`);
    if (NO_SET.has(k.toLowerCase())) continue;
    headers[k] = v;
  }
  if (!Object.keys(headers).some(k => k.toLowerCase() === 'accept-encoding')) headers['Accept-Encoding'] = 'identity';
  if (!Object.keys(headers).some(k => k.toLowerCase() === 'user-agent')) headers['User-Agent'] = 'MailExplorer-Postman/1.0';
  let body = (def.body != null && def.body !== '' && !['GET', 'HEAD'].includes(method)) ? Buffer.from(String(def.body), 'utf8') : null;
  if (body && body.length > 1024 * 1024) throw new HttpError(400, 'The request body is too large (limit 1 MB).');

  const follow = def.followRedirects !== false;
  const timeoutMs = Math.min(Math.max(Number(def.timeoutMs) || config.RELAY_DEFAULT_TIMEOUT_MS, 1000), 60000);
  const started = Date.now();
  const hops = [];
  for (let hop = 0; ; hop++) {
    const left = timeoutMs - (Date.now() - started);
    if (left <= 0) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    const h = { ...headers };
    if (body) h['Content-Length'] = String(body.length);
    const r = await requestOnce(url, { method, headers: h, body, timeoutMs: left });
    hops.push({ url: `${url.origin}${url.pathname}`, status: r.status });
    const loc = r.rawHeaders.find((x, i) => i % 2 === 0 && x.toLowerCase() === 'location') ? r.rawHeaders[r.rawHeaders.findIndex((x, i) => i % 2 === 0 && x.toLowerCase() === 'location') + 1] : null;
    if (follow && [301, 302, 303, 307, 308].includes(r.status) && loc) {
      if (hop >= 5) throw new HttpError(400, 'Too many redirects (more than 5).');
      let next;
      try { next = new URL(loc, url); } catch (e) { throw new HttpError(502, 'The server sent an invalid redirect address.'); }
      checkTarget(next);                                                  // a redirect can't be used to reach a private address
      if (next.origin !== url.origin) for (const k of Object.keys(headers)) if (/^(authorization|cookie|proxy-authorization)$/i.test(k)) delete headers[k];
      if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === 'POST')) {
        method = 'GET'; body = null;
        for (const k of Object.keys(headers)) if (/^content-(type|length)$/i.test(k)) delete headers[k];
      }
      url = next;
      continue;
    }
    const pairs = [];
    for (let i = 0; i < r.rawHeaders.length; i += 2) pairs.push([r.rawHeaders[i], r.rawHeaders[i + 1]]);
    const ct = String((pairs.find(p => p[0].toLowerCase() === 'content-type') || [])[1] || '');
    const binary = r.buffer.includes(0) || (!!ct && !TEXTY.test(ct) && /^(image|audio|video|font)\/|octet-stream|zip|pdf|gzip|msword|officedocument/i.test(ct));
    const DISPLAY = 1024 * 1024;
    const shown = binary ? null : r.buffer.subarray(0, DISPLAY).toString('utf8');
    return {
      status: r.status, statusText: r.statusText || '', headers: pairs, body: shown, isBinary: binary,
      size: r.buffer.length, truncated: r.truncated || (!binary && r.buffer.length > DISPLAY),
      timeMs: Date.now() - started, finalUrl: url.href, redirects: hops.length - 1
    };
  }
}

const ALLOWED_HEADERS = new Set(['authorization', 'accept', 'content-type', 'x-api-key']);
router.post('/relay', wrap(async (req, res) => {
  if (rateLimited('relay:' + req.user.id, 60, 60 * 1000)) throw new HttpError(429, 'Too many requests. Wait a moment and try again.');
  const b = req.body || {};
  const method = String(b.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') throw new HttpError(400, 'Only GET and POST are supported.');
  const headers = [];
  for (const [k, v] of Object.entries(b.headers && typeof b.headers === 'object' ? b.headers : {})) {
    if (!ALLOWED_HEADERS.has(String(k).toLowerCase())) throw new HttpError(400, `The header "${k}" is not allowed.`);
    headers.push({ key: k, value: String(v) });
  }
  let body = b.body;
  if (body != null && typeof body === 'object') { body = JSON.stringify(body); if (!headers.some(h => h.key.toLowerCase() === 'content-type')) headers.push({ key: 'Content-Type', value: 'application/json' }); }
  if (body != null && String(body).length > 65536) throw new HttpError(400, 'The request body is too large.');
  let target = '(invalid url)';
  try { const u = new URL(String(b.url || '')); target = `${u.host}${u.pathname}`; } catch (e) { /* reported by sendRequest */ }
  try {
    const out = await sendRequest({ method, url: b.url, headers, body, followRedirects: b.followRedirects, timeoutMs: b.timeoutMs });
    db.addAudit(req.user, 'cloud_api', `${method} ${target} → ${out.status}`, req.ip);
    res.json(out);
  } catch (e) {
    const [status, message] = describeError(e);
    db.addAudit(req.user, 'cloud_api', `${method} ${target} → ${e.blocked || e.code === 'PRIVATE_BLOCKED' ? 'blocked' : 'failed'}`, req.ip);
    res.status(status).json({ error: message });
  }
}));

module.exports = router;
module.exports.isPrivateAddress = isPrivateAddress;
module.exports.sendRequest = sendRequest;       // exported for the tests
module.exports.checkTarget = checkTarget;
