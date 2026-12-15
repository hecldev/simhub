const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SCENARIO_SCHEMA, SERVER_OWNED_FIELDS, validateScenario } = require('./scenario-schema');
// Cross-field rules shared with the editor and the tests (dates, timings,
// readiness). The same file is served to the browser.
const rules = require('./public/js/rules.js');
const insightsModel = require('./public/js/insights-model.js');
const { createAuditLog, verifyAuditDir } = require('./lib/audit');
const totp = require('./lib/totp');
const { buildInfo } = require('./lib/version');
const umami = require('./lib/umami');
// Worked out once: which version and build this process is running.
const BUILD = buildInfo();

const app = express();
const PORT = process.env.PORT || 3000;

// Set TRUST_PROXY=1 (or the number of proxy hops) when running behind a
// reverse proxy (nginx, Caddy, ...) so req.ip reflects the real client for
// login throttling rather than the proxy's address. Off by default because
// trusting proxy headers without a proxy lets clients spoof their IP.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
}

// --- Security helpers ---

// Promisified scrypt so password checks never block the event loop.
function scryptAsync(plain, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(plain), salt, 64, (err, derived) => {
      if (err) reject(err); else resolve(derived);
    });
  });
}

// Hash a plaintext password using scrypt with a per-user random salt.
// Format: scrypt$<saltHex>$<hashHex>
async function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(plain, salt)).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

// Synchronous variant used only at startup (defaults + legacy migration),
// where blocking is harmless and async plumbing would complicate boot.
function hashPasswordSync(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function isHashed(stored) {
  return typeof stored === 'string' && stored.startsWith('scrypt$');
}

// Constant-time password verification. Transparently supports legacy
// plaintext records (pre-migration) so existing accounts keep working.
async function verifyPassword(plain, stored) {
  if (typeof stored !== 'string') return false;
  if (!isHashed(stored)) {
    return stored === plain;
  }
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const derived = (await scryptAsync(plain, salt)).toString('hex');
  const hashBuf = Buffer.from(hash, 'hex');
  const derivedBuf = Buffer.from(derived, 'hex');
  if (hashBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(hashBuf, derivedBuf);
}

// Hash verified for unknown accounts so login latency does not reveal
// whether an email exists (timing-based account enumeration).
const DUMMY_HASH = hashPasswordSync(crypto.randomBytes(16).toString('hex'));

const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,24}$/;
function isValidEmail(email) {
  return typeof email === 'string' && EMAIL_RE.test(email);
}

// Admin: full access. Editor: a programme-scoped middle tier that can
// create/edit/delete scenarios within its allocated programmes only.
// Read-Only: view everything, change nothing.
const VALID_ROLES = ['Admin', 'Editor', 'Read-Only'];

// Restrict identifiers used to build filesystem paths to a safe charset.
// Prevents path traversal (e.g. "../../server") via client-supplied ids.
const VALID_ID = /^[A-Za-z0-9_-]+$/;
function isValidId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && VALID_ID.test(id);
}

// Strip the password field before sending a user object to the client.
// createdAt/lastLogin may be absent on accounts that predate this feature;
// they surface as null so the UI can show "Unknown"/"Never".
function publicUser(u) {
  return {
    email: u.email,
    name: u.name,
    role: u.role,
    disabled: !!u.disabled,
    createdAt: u.createdAt || null,
    lastLogin: u.lastLogin || null,
    // Programmes an Editor may edit scenarios within; empty for other roles.
    programmeIds: Array.isArray(u.programmeIds) ? u.programmeIds : [],
    mfaEnabled: !!(u.mfa && u.mfa.enabledAt && u.mfa.secret),
    // Still on a password published in an earlier release; can't sign in.
    lockedDefault: !!u.publishedDefault
  };
}

// Directories for persistence
// SIMHUB_DATA_DIR moves all mutable state elsewhere (tests, restore drills,
// one instance per organisation on a shared host). Defaults to ./data.
const DATA_DIR = path.resolve(process.env.SIMHUB_DATA_DIR || path.join(__dirname, 'data'));
const SCENARIOS_DIR = path.join(DATA_DIR, 'scenarios');
const PROGRAMMES_DIR = path.join(DATA_DIR, 'programmes');
const RECYCLE_BIN_DIR = path.join(DATA_DIR, 'recycle_bin');
const FILES_DIR = path.join(DATA_DIR, 'files'); // one folder per scenario
const VERSIONS_DIR = path.join(DATA_DIR, 'versions'); // one folder per scenario

// Ensure directories exist
[DATA_DIR, SCENARIOS_DIR, PROGRAMMES_DIR, RECYCLE_BIN_DIR, FILES_DIR, VERSIONS_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});

// Read + parse a JSON file, returning null instead of throwing when the file
// is missing or corrupt. One damaged file must never take down a whole
// listing endpoint; callers skip null entries.
function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    console.error(`Skipping unreadable JSON file ${filePath}: ${e.message}`);
    return null;
  }
}

// Crash-safe JSON write: write to a temp file in the same directory, then
// rename over the target. A crash mid-write can then never leave a
// half-written (corrupt) file behind.
function writeJsonAtomic(filePath, data) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

// Owner-only permissions on the files that hold credentials, so other
// accounts on the host can't read password hashes, MFA secrets or sessions.
function restrictFile(filePath) {
  try { fs.chmodSync(filePath, 0o600); } catch { /* not supported on this filesystem */ }
}

// --- Audit trail (see lib/audit.js) ---
const audit = createAuditLog({
  dir: path.join(DATA_DIR, 'audit'),
  stdout: process.env.SIMHUB_AUDIT_STDOUT !== '0'
});

// Middleware

// HTTPS. Behind a TLS-terminating proxy, set TRUST_PROXY so req.secure
// reflects X-Forwarded-Proto. SIMHUB_REQUIRE_HTTPS=1 refuses plain HTTP
// (GETs are redirected) except the health probe, which orchestrators call
// over the internal network.
const REQUIRE_HTTPS = process.env.SIMHUB_REQUIRE_HTTPS === '1';
app.use((req, res, next) => {
  if (!REQUIRE_HTTPS || req.secure || req.path === '/api/health') return next();
  if (req.method === 'GET' || req.method === 'HEAD') {
    return res.redirect(308, `https://${req.get('host')}${req.originalUrl}`);
  }
  res.status(403).json({ error: 'SimHub only accepts HTTPS connections.' });
});

// Umami analytics (optional; lib/umami.js). A half-made or malformed
// configuration stops the server rather than quietly tracking nothing.
let UMAMI;
try {
  UMAMI = umami.loadConfig(process.env, secretFromEnv);
} catch (err) {
  console.error(`FATAL: ${err.message}`);
  process.exit(1);
}
const UMAMI_CLIENT = UMAMI.api ? umami.createClient(UMAMI) : null;
const UMAMI_CSP = umami.cspSources(UMAMI);

// Content Security Policy. Scripts, styles, fonts and connections are
// same-origin only: every library is served from public/vendor, and no
// page uses inline script or inline event handlers. Inline style attributes
// are still allowed (the UI sets them for layout). Violations are reported
// to /api/csp-report and recorded in the audit trail. The one exception is
// Umami, when configured: its tracker's origin may load the tracker script
// and the page may send page views to it.
const CSP = [
  "default-src 'self'",
  ["script-src 'self'", ...UMAMI_CSP.script].join(' '),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  ["connect-src 'self'", ...UMAMI_CSP.connect].join(' '),
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'report-uri /api/csp-report'
].join('; ');

// Security headers on every response.
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  // HSTS only means anything over HTTPS; browsers ignore it on HTTP.
  if (req.secure && process.env.SIMHUB_HSTS !== '0') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  // API responses can carry patient-scenario content and account data;
  // keep them out of shared caches and the browser's disk cache.
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

// Cross-site request guard. A state-changing API request that carries an
// Origin header must come from this site. Browsers always send Origin on
// cross-site POST/PUT/PATCH/DELETE, so this stops another site driving the
// API (including the sign-in form) with the user's browser. Scripts and the
// MCP server send no Origin and are unaffected.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use('/api', (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  let host = null;
  try { host = new URL(origin).host; } catch { /* "null" or malformed */ }
  if (host && host === req.get('host')) return next();
  audit.record('security.cross_origin_blocked', req, { outcome: 'denied', details: { origin: String(origin).slice(0, 200), path: req.path } });
  res.status(403).json({ error: 'Cross-site request refused.' });
});

// Bulk backup imports legitimately carry large payloads; everything else
// gets a much smaller body limit.
const jsonDefault = express.json({ limit: '2mb' });
const jsonLarge = express.json({ limit: '50mb' });
app.use((req, res, next) => {
  (req.path === '/api/backup/import' || req.path.startsWith('/api/import/iris') ? jsonLarge : jsonDefault)(req, res, (err) => {
    // Express 5 leaves req.body undefined when nothing was parsed (no body, or
    // not JSON). Handlers read fields off it, so an empty object turns such a
    // request into a plain 400 instead of a 500. The raw upload parsers still
    // run afterwards and replace it with the bytes.
    if (!err && req.body === undefined) req.body = {};
    next(err);
  });
});
// Asset versioning. The page asks for its stylesheets and scripts with
// "?v=<build>", a hash of their contents taken at startup, so after an
// upgrade a browser or proxy can never pair the new page with old cached
// CSS or JS. The page itself is always revalidated; versioned assets can be
// cached for good, since a new build means a new URL.
const PUBLIC_DIR = path.join(__dirname, 'public');
const ASSET_VERSION = (() => {
  const hash = crypto.createHash('sha256');
  for (const dir of ['css', 'js']) {
    const full = path.join(PUBLIC_DIR, dir);
    for (const name of fs.readdirSync(full).sort()) hash.update(name).update(fs.readFileSync(path.join(full, name)));
  }
  hash.update(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')));
  return hash.digest('hex').slice(0, 12);
})();
const versionAssets = (text) => text
  .replace(/(["'(])((?:css|js)\/[\w.-]+\.(?:css|js))(["')])/g, `$1$2?v=${ASSET_VERSION}$3`)
  .replace(/url\("([\w.-]+\.css)"\)/g, `url("$1?v=${ASSET_VERSION}")`);
const INDEX_HTML = versionAssets(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8'))
  .replace('</head>', `${umami.trackerTag(UMAMI)}</head>`);
const STYLE_CSS = versionAssets(fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'style.css'), 'utf8'));

function sendIndex(res) {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(INDEX_HTML);
}
app.get(['/', '/index.html'], (req, res) => sendIndex(res));
// style.css @imports tokens.css, so it's served with that import versioned too.
app.get('/css/style.css', (req, res) => {
  res.setHeader('Cache-Control', req.query.v === ASSET_VERSION ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.type('css').send(STYLE_CSS);
});
app.use((req, res, next) => {
  if (/\.(css|js)$/.test(req.path)) {
    res.setHeader('Cache-Control', req.query.v === ASSET_VERSION ? 'public, max-age=31536000, immutable' : 'no-cache');
  }
  next();
});
app.use(express.static(PUBLIC_DIR, { index: false }));

// --- Sessions ---
// The browser holds its session in an HttpOnly cookie that page scripts can't
// read, paired with a per-session CSRF token that must accompany every
// state-changing request. Scripts and tests may instead sign in for a bearer
// token (see /api/login). Either way the server keeps only the SHA-256 of
// each token, so a copy of sessions.json can't be replayed.
//
// A session ends after SESSION_IDLE_MS without a request, and in any case
// SESSION_MAX_MS after sign-in, however active it is.
const hoursEnv = (name, fallback) => {
  const n = Number(process.env[name]);
  return (Number.isFinite(n) && n > 0 ? n : fallback) * 60 * 60 * 1000;
};
const SESSION_IDLE_MS = hoursEnv('SIMHUB_SESSION_IDLE_HOURS', 8);
const SESSION_MAX_MS = Math.max(hoursEnv('SIMHUB_SESSION_MAX_HOURS', 12), SESSION_IDLE_MS);
const SESSIONS = new Map(); // sha256(token) -> session
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SESSION_COOKIE = 'simhub_session';
const SECURE_SESSION_COOKIE = '__Host-simhub_session';

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// Sessions are persisted (hashed) so a restart/deploy does not sign everyone
// out. Records from before hashing and absolute expiry are dropped: those
// users simply sign in again.
function loadSessions() {
  const stored = fs.existsSync(SESSIONS_FILE) ? readJsonSafe(SESSIONS_FILE) : null;
  if (!stored || stored.format !== 2 || typeof stored.sessions !== 'object') return;
  const now = Date.now();
  for (const [hash, session] of Object.entries(stored.sessions)) {
    if (session && session.user && session.expiresAt > now && session.absoluteExpiresAt > now) {
      SESSIONS.set(hash, session);
    }
  }
}

function saveSessions() {
  try {
    writeJsonAtomic(SESSIONS_FILE, { format: 2, sessions: Object.fromEntries(SESSIONS) });
    restrictFile(SESSIONS_FILE);
  } catch (e) {
    console.error('Failed to persist sessions:', e);
  }
}

loadSessions();

function sessionUser(user) {
  return {
    email: user.email,
    role: user.role,
    name: user.name,
    programmeIds: Array.isArray(user.programmeIds) ? user.programmeIds : [],
    mustChangePassword: !!user.mustChangePassword,
    mfaEnrolRequired: mfaRequiredFor(user) && !mfaEnabled(user)
  };
}

// via: 'cookie' (browser) or 'bearer' (scripts/tests).
function createSession(user, via) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const session = {
    user: sessionUser(user),
    via,
    csrf: crypto.randomBytes(24).toString('base64url'),
    createdAt: now,
    absoluteExpiresAt: now + SESSION_MAX_MS,
    expiresAt: Math.min(now + SESSION_IDLE_MS, now + SESSION_MAX_MS)
  };
  SESSIONS.set(hashToken(token), session);
  saveSessions();
  return { token, session };
}

function cookieIsSecure(req) {
  return req.secure || process.env.SIMHUB_COOKIE_SECURE === '1';
}

// __Host- cookies must be Secure, Path=/ and have no Domain, so another
// subdomain can never set or overwrite them. Plain-HTTP installs (a LAN
// server with no TLS yet) fall back to an ordinary name.
function setSessionCookie(req, res, token) {
  const secure = cookieIsSecure(req);
  const name = secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE;
  const maxAge = Math.floor(SESSION_MAX_MS / 1000);
  res.append('Set-Cookie', `${name}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(req, res) {
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  if (cookieIsSecure(req)) res.append('Set-Cookie', `${SECURE_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure`);
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
}

// The session token a request presents, and how it presented it.
function presentedToken(req) {
  const authHeader = req.headers['authorization'];
  const bearer = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearer) return { token: bearer, via: 'bearer' };
  const cookie = readCookie(req, SECURE_SESSION_COOKIE) || readCookie(req, SESSION_COOKIE);
  return cookie ? { token: cookie, via: 'cookie' } : { token: '', via: null };
}

function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// What the client may know about its session's time limits.
function sessionInfo(session) {
  return {
    idleTimeoutMs: SESSION_IDLE_MS,
    expiresAt: new Date(session.absoluteExpiresAt).toISOString()
  };
}

// Drop every live session belonging to an email (account deleted, disabled,
// password reset). Pass exceptHash to keep one session alive — used by
// self-service password change so the caller stays signed in while every
// other (possibly stale) session is revoked.
function revokeSessionsFor(email, exceptHash = null) {
  for (const [hash, session] of SESSIONS) {
    if (session.user.email.toLowerCase() === email && hash !== exceptHash) SESSIONS.delete(hash);
  }
  saveSessions();
}

// Propagate name/role changes into live sessions so a demoted account
// loses admin rights immediately rather than at next login.
function updateSessionsFor(email, fields) {
  for (const session of SESSIONS.values()) {
    if (session.user.email.toLowerCase() === email) Object.assign(session.user, fields);
  }
  saveSessions();
}

// In-memory login throttle: after too many failures for an IP+email pair
// within the window, reject further attempts until the window expires.
const LOGIN_ATTEMPTS = new Map(); // key -> { count, windowStart }
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;

function loginThrottleKey(req, email) {
  return `${req.ip}|${String(email).toLowerCase()}`;
}

function isLoginThrottled(key) {
  const entry = LOGIN_ATTEMPTS.get(key);
  if (!entry) return false;
  if (Date.now() - entry.windowStart > LOGIN_WINDOW_MS) {
    LOGIN_ATTEMPTS.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(key) {
  const now = Date.now();
  const entry = LOGIN_ATTEMPTS.get(key);
  if (!entry || now - entry.windowStart > LOGIN_WINDOW_MS) {
    LOGIN_ATTEMPTS.set(key, { count: 1, windowStart: now });
  } else {
    entry.count++;
  }
  // Lazy cleanup so the map cannot grow unbounded.
  if (LOGIN_ATTEMPTS.size > 10000) {
    for (const [k, e] of LOGIN_ATTEMPTS) {
      if (now - e.windowStart > LOGIN_WINDOW_MS) LOGIN_ATTEMPTS.delete(k);
    }
  }
}

// Periodic sweep of expired sessions and stale throttle entries. Both maps
// are otherwise only pruned when a given entry is next touched, so tokens of
// users who simply never return would accumulate for the life of the process.
setInterval(() => {
  const now = Date.now();
  for (const [hash, session] of SESSIONS) {
    if (now > session.expiresAt || now > session.absoluteExpiresAt) SESSIONS.delete(hash);
  }
  for (const [hash, pending] of MFA_PENDING) {
    if (now > pending.expiresAt) MFA_PENDING.delete(hash);
  }
  for (const [key, entry] of LOGIN_ATTEMPTS) {
    if (now - entry.windowStart > LOGIN_WINDOW_MS) LOGIN_ATTEMPTS.delete(key);
  }
  // Also captures the sliding-expiry updates made on each request, so a
  // restart loses at most this interval's worth of session extension.
  saveSessions();
}, 15 * 60 * 1000).unref();

// Null-prototype store so emails can never collide with Object.prototype
// properties ("constructor", "__proto__", ...).
let USERS = Object.create(null);
const USERS_FILE = path.join(DATA_DIR, 'users.json');

// Earlier releases seeded these accounts with passwords published in the
// README. One still awaiting its first password change is open to whoever
// signs in first, so it is refused until an administrator (or first-time
// setup) sets a new password.
const PUBLISHED_DEFAULTS = { 'admin@simhub.local': 'admin123', 'faculty@simhub.local': 'faculty123' };

// The administrator a brand-new install starts with (see bootstrapFirstAdmin).
// It must set a new password at its first sign-in before it can do anything else.
const DEFAULT_ADMIN = { email: 'admin@simhub.local', password: 'admin123@' };

function isKnownDefaultPassword(password) {
  return password === DEFAULT_ADMIN.password || Object.values(PUBLISHED_DEFAULTS).includes(password);
}

// --- Multi-factor authentication policy ---
// SIMHUB_REQUIRE_MFA: "off" (default; anyone may opt in), "admins" or "all".
// Accounts it applies to must enrol at their next sign-in before they can
// do anything else.
const MFA_POLICY = ['off', 'admins', 'all'].includes(process.env.SIMHUB_REQUIRE_MFA) ? process.env.SIMHUB_REQUIRE_MFA : 'off';

function mfaEnabled(user) {
  return !!(user && user.mfa && user.mfa.enabledAt && user.mfa.secret);
}

function mfaRequiredFor(user) {
  return MFA_POLICY === 'all' || (MFA_POLICY === 'admins' && user.role === 'Admin');
}

// A value from the environment, or from the file named by NAME_FILE
// (Docker/Kubernetes secrets).
function secretFromEnv(name) {
  const file = process.env[`${name}_FILE`];
  if (file) {
    try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) {
      console.error(`Could not read ${name}_FILE (${file}): ${e.message}`);
      process.exit(1);
    }
  }
  return process.env[name] || '';
}

// Refuse to start rather than guess. Resetting a damaged accounts file to
// defaults (the old behaviour) would hand the server to whoever signs in
// first; an operator must restore it or deliberately move it aside.
function failClosed(reason) {
  audit.record('system.users_file_rejected', null, { outcome: 'failure', details: { reason } });
  console.error([
    '',
    `FATAL: ${USERS_FILE} ${reason}.`,
    'SimHub will not start with an accounts file it cannot trust.',
    '  - Restore users.json from your latest backup (see docs/backup-and-recovery.md), or',
    '  - move it aside to run first-time setup again (every account will need re-creating).',
    ''
  ].join('\n'));
  process.exit(1);
}

function loadUsers() {
  if (fs.existsSync(USERS_FILE)) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    } catch (e) {
      failClosed(`could not be read (${e.message})`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      failClosed('is not an accounts object');
    }
    const bad = Object.entries(parsed).find(([key, u]) =>
      !u || typeof u !== 'object' || typeof u.email !== 'string' || u.email.toLowerCase() !== key ||
      typeof u.password !== 'string' || !VALID_ROLES.includes(u.role));
    if (bad) failClosed(`has a malformed account record ("${String(bad[0]).slice(0, 80)}")`);
    USERS = Object.assign(Object.create(null), parsed);

    let changed = false;
    // Migrate any legacy plaintext passwords to hashed form on startup.
    Object.values(USERS).forEach(u => {
      if (!isHashed(u.password)) {
        u.password = hashPasswordSync(u.password);
        changed = true;
      }
    });
    // Flag accounts still on a published default password (see above).
    for (const [email, plain] of Object.entries(PUBLISHED_DEFAULTS)) {
      const u = USERS[email];
      if (u && u.mustChangePassword && !u.publishedDefault && verifyPasswordSync(plain, u.password)) {
        u.publishedDefault = true;
        changed = true;
        audit.record('system.default_password_locked', null, { target: { email }, details: { reason: 'Account still used a password published in earlier releases.' } });
        console.warn(`Locked ${email}: it still uses the default password from earlier releases. Set a new one (Users page, or first-time setup).`);
      }
    }
    if (changed) saveUsers();
  }
  restrictFile(USERS_FILE);
  if (!hasUsableAdmin()) bootstrapFirstAdmin();
}

function saveUsers() {
  writeJsonAtomic(USERS_FILE, USERS);
  restrictFile(USERS_FILE);
}

function verifyPasswordSync(plain, stored) {
  if (!isHashed(stored)) return stored === plain;
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(String(plain), salt, 64);
  const hashBuf = Buffer.from(hash, 'hex');
  return hashBuf.length === derived.length && crypto.timingSafeEqual(hashBuf, derived);
}

// An enabled Admin who can actually sign in.
function hasUsableAdmin() {
  return Object.values(USERS).some(u => u.role === 'Admin' && !u.disabled && !u.publishedDefault);
}

// --- First-admin provisioning ---
// With no usable Admin (a new install, or one whose only admins are locked
// on published defaults) SimHub needs a first administrator. Either:
//   1. the operator supplies one: SIMHUB_ADMIN_EMAIL plus SIMHUB_ADMIN_PASSWORD
//      (or SIMHUB_ADMIN_PASSWORD_FILE for a Docker secret), applied once;
//   2. an install with no accounts at all is seeded with DEFAULT_ADMIN, which
//      must change its password at first sign-in. SIMHUB_SEED_DEFAULT_ADMIN=0
//      turns this off; or
//   3. the server prints a one-time setup code to its log, and whoever can
//      read the log enters it on the setup page. Someone who can merely reach
//      the website cannot claim the server.
const SETUP = { code: null };

function generateSetupCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(15);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return `${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10)}`;
}

function bootstrapFirstAdmin() {
  const email = String(process.env.SIMHUB_ADMIN_EMAIL || '').toLowerCase().trim();
  const password = secretFromEnv('SIMHUB_ADMIN_PASSWORD');
  if (email || password) {
    if (!isValidEmail(email)) { console.error('SIMHUB_ADMIN_EMAIL is not a valid email address.'); process.exit(1); }
    if (password.length < MIN_PASSWORD_LENGTH) { console.error(`SIMHUB_ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`); process.exit(1); }
    const existing = USERS[email];
    USERS[email] = {
      ...(existing || {}),
      email,
      password: hashPasswordSync(password),
      role: 'Admin',
      name: String(process.env.SIMHUB_ADMIN_NAME || existing?.name || 'Administrator'),
      createdAt: existing?.createdAt || new Date().toISOString(),
      lastLogin: existing?.lastLogin || null,
      programmeIds: []
    };
    delete USERS[email].disabled;
    delete USERS[email].publishedDefault;
    delete USERS[email].mustChangePassword;
    saveUsers();
    audit.record('setup.admin_provisioned', null, { target: { email }, details: { via: 'environment' } });
    console.log(`Provisioned administrator ${email} from SIMHUB_ADMIN_EMAIL. You can now remove the password from the environment.`);
    return;
  }
  // Only a brand-new install: never reset an existing account to a known password.
  if (Object.keys(USERS).length === 0 && process.env.SIMHUB_SEED_DEFAULT_ADMIN !== '0') {
    USERS[DEFAULT_ADMIN.email] = {
      email: DEFAULT_ADMIN.email,
      password: hashPasswordSync(DEFAULT_ADMIN.password),
      role: 'Admin',
      name: 'Administrator',
      createdAt: new Date().toISOString(),
      lastLogin: null,
      programmeIds: [],
      mustChangePassword: true
    };
    saveUsers();
    audit.record('setup.admin_provisioned', null, { target: { email: DEFAULT_ADMIN.email }, details: { via: 'default' } });
    console.log(`New install: sign in as ${DEFAULT_ADMIN.email} with the default password, then choose a new one.`);
    return;
  }
  SETUP.code = process.env.SIMHUB_SETUP_CODE || generateSetupCode();
  const line = '='.repeat(68);
  console.log([
    '', line,
    '  SimHub needs its first administrator.',
    '  Open SimHub in a browser and enter this one-time setup code:',
    '',
    `      ${SETUP.code}`,
    '',
    '  The code changes each time the server starts and stops working',
    '  once an administrator exists.',
    line, ''
  ].join('\n'));
}

function setupRequired() {
  return !hasUsableAdmin();
}

// Minimum length for any password set through SimHub.
const MIN_PASSWORD_LENGTH = 8;

loadUsers();


// --- API KEYS ---
// Personal keys for scripts and AI agents. A key acts as the user it belongs
// to, with their live role and programme allocations. Keys are shown once at
// creation and stored only as a SHA-256 hash (they are 192-bit random, so a
// plain hash is enough). They reach a fixed list of scenario and programme
// endpoints and can never delete anything.
const API_KEYS_FILE = path.join(DATA_DIR, 'api_keys.json');
const API_KEY_PREFIX = 'shk_';
const MAX_KEYS_PER_USER = 10;

function loadApiKeys() {
  if (!fs.existsSync(API_KEYS_FILE)) return [];
  const data = readJsonSafe(API_KEYS_FILE);
  return Array.isArray(data) ? data : [];
}
let API_KEYS = loadApiKeys();

function saveApiKeys() {
  writeJsonAtomic(API_KEYS_FILE, API_KEYS);
}

function hashApiKey(key) {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function publicApiKey(record) {
  const owner = USERS[record.userEmail];
  return {
    id: record.id,
    name: record.name,
    userEmail: record.userEmail,
    userName: owner ? owner.name : record.userEmail,
    userRole: owner ? owner.role : null,
    prefix: record.prefix,
    createdAt: record.createdAt,
    createdBy: record.createdBy,
    lastUsedAt: record.lastUsedAt || null
  };
}

function revokeApiKeysFor(email) {
  const before = API_KEYS.length;
  API_KEYS = API_KEYS.filter(k => k.userEmail !== email);
  if (API_KEYS.length !== before) saveApiKeys();
}

// Everything a key may call, as [method, path]. Anything else is refused,
// including user administration, backups, the recycle bin and all deletes.
const API_KEY_ROUTES = [
  ['GET', /^\/api\/me$/],
  ['GET', /^\/api\/schema\/scenario$/],
  ['GET', /^\/api\/scenarios$/],
  ['POST', /^\/api\/scenarios$/],
  ['POST', /^\/api\/scenarios\/validate$/],
  ['GET', /^\/api\/scenarios\/[^/]+$/],
  ['PUT', /^\/api\/scenarios\/[^/]+$/],
  ['GET', /^\/api\/scenarios\/[^/]+\/files$/],
  ['GET', /^\/api\/scenarios\/[^/]+\/files\/[^/]+$/],
  ['POST', /^\/api\/scenarios\/[^/]+\/files$/],
  ['GET', /^\/api\/programmes$/],
  ['GET', /^\/api\/categories$/],
  ['POST', /^\/api\/programmes\/membership$/]
];

// "Last used" is tracked in memory and written at most once a minute.
let apiKeysDirty = false;
setInterval(() => {
  if (!apiKeysDirty) return;
  apiKeysDirty = false;
  try { saveApiKeys(); } catch (e) { console.error('Failed to save API key usage:', e.message); }
}, 60 * 1000).unref();

function authenticateApiKey(req, res, next, key) {
  const hash = hashApiKey(key);
  const record = API_KEYS.find(k => k.hash === hash);
  if (!record) {
    audit.record('apikey.rejected', req, { outcome: 'failure', details: { prefix: String(key).slice(0, 10), path: req.path } });
    return res.status(401).json({ error: 'Unauthorized. Invalid or revoked API key.' });
  }
  const owner = USERS[record.userEmail];
  if (!owner || owner.disabled) {
    return res.status(401).json({ error: 'Unauthorized. This API key belongs to a disabled or deleted account.' });
  }
  if (owner.mustChangePassword || owner.publishedDefault) {
    return res.status(403).json({ error: 'The owner of this API key must sign in to SimHub and change their password first.' });
  }
  if (!API_KEY_ROUTES.some(([method, pattern]) => method === req.method && pattern.test(req.path))) {
    req.user = { email: owner.email, name: owner.name, role: owner.role };
    req.apiKey = { id: record.id, name: record.name };
    audit.record('apikey.endpoint_denied', req, { outcome: 'denied', details: { method: req.method, path: req.path } });
    return res.status(403).json({ error: 'API keys cannot use this endpoint. Sign in to SimHub to do this.' });
  }
  record.lastUsedAt = new Date().toISOString();
  apiKeysDirty = true;
  req.user = { email: owner.email, name: owner.name, role: owner.role };
  req.apiKey = { id: record.id, name: record.name };
  next();
}

// Auth middleware: an API key (X-API-Key, or a Bearer token starting "shk_"),
// or a session presented as a bearer token or the browser's session cookie.
function authenticate(req, res, next) {
  const authHeader = req.headers['authorization'];
  const bearer = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const apiKey = req.headers['x-api-key'] || (bearer.startsWith(API_KEY_PREFIX) ? bearer : '');
  if (apiKey) return authenticateApiKey(req, res, next, String(apiKey).trim());

  const { token, via } = presentedToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized. No token provided.' });
  }
  const hash = hashToken(token);
  const session = SESSIONS.get(hash);
  const now = Date.now();
  if (!session || now > session.expiresAt || now > session.absoluteExpiresAt) {
    if (session) SESSIONS.delete(hash);
    if (via === 'cookie') clearSessionCookie(req, res);
    return res.status(401).json({ error: 'Unauthorized. Invalid or expired token.' });
  }
  // A token is only good in the form it was issued: a browser session can't
  // be lifted into a script, nor a script's token planted as a cookie.
  if (session.via && session.via !== via) {
    return res.status(401).json({ error: 'Unauthorized. Invalid or expired token.' });
  }
  // Cookies are sent automatically, so a cookie session must also prove the
  // request came from SimHub's own page, which alone knows the CSRF token.
  if (via === 'cookie' && !SAFE_METHODS.has(req.method) &&
      !timingSafeEqualStr(req.headers['x-csrf-token'] || '', session.csrf)) {
    audit.record('security.csrf_rejected', req, { outcome: 'denied', details: { path: req.path, method: req.method } });
    return res.status(403).json({ error: 'This request could not be verified. Reload SimHub and try again.' });
  }
  session.expiresAt = Math.min(now + SESSION_IDLE_MS, session.absoluteExpiresAt); // sliding idle expiry
  req.user = session.user;
  req.session = session;
  req.sessionHash = hash;
  // Accounts on a provisional password (admin resets, generated temp
  // passwords), or that policy requires to enrol in MFA, may only complete
  // that step: everything else is blocked server-side.
  if (session.user.mustChangePassword &&
      !['/api/me', '/api/me/password', '/api/version', '/api/logout'].includes(req.path)) {
    return res.status(403).json({
      error: 'You must change your password before continuing.',
      mustChangePassword: true
    });
  }
  if (session.user.mfaEnrolRequired && !session.user.mustChangePassword &&
      !['/api/me', '/api/me/mfa', '/api/me/mfa/setup', '/api/me/mfa/enable', '/api/version', '/api/logout'].includes(req.path)) {
    return res.status(403).json({
      error: 'Set up two-step sign-in before continuing.',
      mfaEnrolRequired: true
    });
  }
  next();
}

// Admin-only check middleware
function requireAdmin(req, res, next) {
  if (req.user.role !== 'Admin') {
    audit.record('authz.admin_denied', req, { outcome: 'denied', details: { method: req.method, path: req.path } });
    return res.status(403).json({ error: 'Forbidden. Admin privileges required.' });
  }
  next();
}

// --- PROGRAMME-SCOPED AUTHORISATION HELPERS ---

// The session carries a snapshot of role/name; for authorisation decisions we
// read the live record so allocation/role changes take effect immediately.
function getLiveUser(req) {
  return USERS[req.user.email.toLowerCase()];
}

function editorProgrammeIds(user) {
  return Array.isArray(user && user.programmeIds) ? user.programmeIds : [];
}

// Iterate every readable programme file; unreadable files are skipped
// (readJsonSafe logs them). The file path is passed for callers that need
// to write the programme back.
function eachProgramme(cb) {
  fs.readdirSync(PROGRAMMES_DIR)
    .filter(f => f.endsWith('.json'))
    .forEach(f => {
      const filePath = path.join(PROGRAMMES_DIR, f);
      const prog = readJsonSafe(filePath);
      if (prog) cb(prog, filePath);
    });
}

// Ids of every programme on disk (used to validate allocations).
function existingProgrammeIds() {
  const set = new Set();
  eachProgramme(p => { if (p.id) set.add(p.id); });
  return set;
}

// Keep only well-formed ids that reference an existing programme; dedupe.
function sanitizeProgrammeIds(input) {
  if (!Array.isArray(input)) return [];
  const valid = existingProgrammeIds();
  const out = [];
  for (const raw of input) {
    const id = String(raw);
    if (isValidId(id) && valid.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

// Programme ids whose scenarioIds include the given scenario.
function programmeIdsContainingScenario(scenarioId) {
  const ids = new Set();
  eachProgramme(p => {
    if (Array.isArray(p.scenarioIds) && p.scenarioIds.includes(scenarioId)) ids.add(p.id);
  });
  return ids;
}

// An Editor may act on a scenario only if it lives in one of their
// programmes, or is a draft intended for one of them (drafts can't join a
// programme until they're approved).
function editorCanEditScenario(user, scenarioId) {
  const mine = editorProgrammeIds(user);
  if (mine.length === 0) return false;
  const containing = programmeIdsContainingScenario(scenarioId);
  if (mine.some(id => containing.has(id))) return true;
  const scenario = readScenario(scenarioId);
  return isDraft(scenario) && mine.includes(scenario.review.intendedProgrammeId);
}

// --- DRAFTS ---
// Scenarios created through an API key arrive as drafts: `review.status` is
// "draft" until a signed-in Admin or Editor approves them. A scenario with
// no `review` predates drafts and counts as approved. Drafts are hidden from
// anyone who can't edit them and can't be added to programmes.

function readScenario(scenarioId) {
  if (!isValidId(scenarioId)) return null;
  const filePath = path.join(SCENARIOS_DIR, `${scenarioId}.json`);
  return fs.existsSync(filePath) ? readJsonSafe(filePath) : null;
}

// Every live scenario, parsed. List pages call this on every load, so parsed
// files are kept and reused while unchanged: a stat per file instead of a
// read and parse. The key includes the inode, which writeJsonAtomic's rename
// always changes, so saves, restores and seeding are picked up at once.
// The objects are shared between requests: read them, never modify them
// (readScenario gives a private copy to change).
const scenarioCache = new Map(); // file name -> { key, data }
function allScenarios() {
  const out = [];
  const seen = new Set();
  for (const file of fs.readdirSync(SCENARIOS_DIR)) {
    if (!file.endsWith('.json')) continue;
    const full = path.join(SCENARIOS_DIR, file);
    let st;
    try { st = fs.statSync(full); } catch { continue; } // deleted meanwhile
    seen.add(file);
    const key = `${st.ino}:${st.size}:${st.mtimeMs}`;
    let entry = scenarioCache.get(file);
    if (!entry || entry.key !== key) {
      entry = { key, data: readJsonSafe(full) };
      scenarioCache.set(file, entry);
    }
    if (entry.data) out.push(entry.data);
  }
  for (const file of scenarioCache.keys()) if (!seen.has(file)) scenarioCache.delete(file);
  return out;
}

function isDraft(scenario) {
  return !!(scenario && scenario.review && scenario.review.status === 'draft');
}

function draftIdsAmong(scenarioIds) {
  return scenarioIds.filter(id => isDraft(readScenario(id)));
}

// Today as an ISO date (YYYY-MM-DD), the stored date format.
function todayIso() {
  return rules.todayIso();
}

// Remove server-owned and transient fields from a request body, returning
// the transient programmeId (used only to pick a programme on create) and
// saveAs ("draft" or "ready", sent by the editor).
function takeClientScenario(body) {
  const scenario = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const programmeId = scenario.programmeId;
  const saveAs = scenario.saveAs;
  // The updatedAt of the copy the client edited (null for a scenario never
  // stamped), or undefined when the client doesn't say (scripts, older pages).
  const hasBase = Object.prototype.hasOwnProperty.call(scenario, 'baseUpdatedAt');
  const baseUpdatedAt = hasBase ? (scenario.baseUpdatedAt || null) : undefined;
  delete scenario.programmeId;
  delete scenario.saveAs;
  delete scenario.baseUpdatedAt;
  SERVER_OWNED_FIELDS.forEach(field => delete scenario[field]);
  rules.normaliseDebrief(scenario); // a PEARLS-shaped debrief from an older client
  return { scenario, programmeId, saveAs, baseUpdatedAt };
}

// Every write of a live scenario goes through here, so updatedAt always
// marks its latest save. Stamps strictly increase, even for two saves in the
// same millisecond, so no two saves can ever share a version.
let lastScenarioStamp = 0;
function writeScenarioFile(filePath, scenario) {
  lastScenarioStamp = Math.max(Date.now(), lastScenarioStamp + 1);
  scenario.updatedAt = new Date(lastScenarioStamp).toISOString();
  writeJsonAtomic(filePath, scenario);
}

// Schema errors plus the cross-field rules (review dates, timings), each as
// one plain-language message per field.
function checkScenario(scenario) {
  return rules.friendlyErrors(validateScenario(scenario), rules.scenarioProblems(scenario));
}

function validationFailure(res, errors) {
  const first = errors[0]?.message || 'Check the highlighted fields.';
  return res.status(400).json({
    error: errors.length === 1 ? first : `${errors.length} things need fixing. ${first}`,
    errors,
    schema: 'GET /api/schema/scenario'
  });
}

// "Not ready" response for a request to mark a scenario ready.
function notReady(res, scenario) {
  const { missing } = rules.readiness(scenario);
  return res.status(409).json({
    error: `This scenario isn't ready for use yet: ${missing.map(m => m.label.toLowerCase()).join(', ')}.`,
    missing
  });
}

// The review record for a scenario saved as a draft by a signed-in person.
function editorDraftReview(user, intendedProgrammeId) {
  return {
    status: 'draft',
    createdVia: 'editor',
    createdBy: user.name || user.email,
    createdByEmail: user.email,
    createdAt: new Date().toISOString(),
    intendedProgrammeId: intendedProgrammeId || null
  };
}

function approvedReview(previous, user) {
  return { ...(previous || {}), status: 'approved', approvedBy: user.name || user.email, approvedByEmail: user.email, approvedAt: new Date().toISOString() };
}

// Add a scenario to a programme's scenarioIds (idempotent).
function addScenarioToProgramme(programmeId, scenarioId) {
  if (!isValidId(programmeId)) return;
  const pPath = path.join(PROGRAMMES_DIR, `${programmeId}.json`);
  if (!fs.existsSync(pPath)) return;
  const prog = readJsonSafe(pPath);
  if (!prog) return; // unreadable programme file; don't fail the create
  if (!Array.isArray(prog.scenarioIds)) prog.scenarioIds = [];
  if (!prog.scenarioIds.includes(scenarioId)) {
    prog.scenarioIds.push(scenarioId);
    writeJsonAtomic(pPath, prog);
  }
}

// Middleware for PUT/DELETE on an existing scenario (uses :id). Admins always
// pass; Editors pass only for scenarios in their allocated programmes.
function requireScenarioAccess(req, res, next) {
  const liveUser = getLiveUser(req);
  if (!liveUser) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  if (liveUser.role === 'Admin') return next();
  if (liveUser.role === 'Editor') {
    if (editorCanEditScenario(liveUser, req.params.id)) return next();
    return res.status(403).json({ error: 'Forbidden. You can only modify scenarios in your allocated programmes.' });
  }
  return res.status(403).json({ error: 'Forbidden. You do not have permission to modify scenarios.' });
}

// Unauthenticated liveness probe for containers, orchestrators and uptime
// monitors. Deliberately reveals nothing beyond process health.
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Which version of SimHub is running, for the menu under the user's name and
// the guide's "About this version". Signed-in users only: the exact version
// would help someone outside match the server to published vulnerabilities,
// so /api/health above deliberately leaves it out. Allowed even before a
// provisional password is changed or two-step sign-in is set up.
app.get('/api/version', authenticate, (req, res) => {
  res.json(BUILD);
});

// --- AUTH ENDPOINTS ---

// Sign-in finishes here once the password (and MFA code, if any) checks out.
// The web client sends "X-SimHub-Client: web" and gets an HttpOnly cookie;
// its page scripts never see the session token. Other clients get a bearer
// token in the body.
function completeSignIn(req, res, user, { method }) {
  user.lastLogin = new Date().toISOString();
  // Persist best-effort so a disk hiccup recording a timestamp can never
  // block a valid login.
  try { saveUsers(); } catch (e) { console.error('Failed to persist lastLogin:', e); }

  const web = req.headers['x-simhub-client'] === 'web';
  const { token, session } = createSession(user, web ? 'cookie' : 'bearer');
  if (web) setSessionCookie(req, res, token);
  req.user = session.user;
  audit.record('auth.login', req, { details: { method, client: web ? 'browser' : 'token' } });

  res.json({
    ...(web ? { csrfToken: session.csrf } : { token }),
    session: sessionInfo(session),
    user: {
      ...session.user,
      mfaEnabled: mfaEnabled(user),
      tourCompletedAt: user.tourCompletedAt || null
    }
  });
}

// Passwords verified, awaiting the second factor: sha256(token) -> pending.
const MFA_PENDING = new Map();
const MFA_PENDING_MS = 5 * 60 * 1000;
const MFA_MAX_ATTEMPTS = 5;

// Wrong second-factor codes are also counted per account, whichever address
// they come from, so a six-digit code can't be guessed by spreading attempts
// over many sign-ins or many IPs. Shares the password throttle's window/limit.
function mfaThrottleKey(email) {
  return `mfa|${String(email).toLowerCase()}`;
}

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const throttleKey = loginThrottleKey(req, email);
  if (isLoginThrottled(throttleKey)) {
    audit.record('auth.login_throttled', req, { outcome: 'denied', target: { email: String(email).toLowerCase().slice(0, 254) } });
    return res.status(429).json({ error: 'Too many failed login attempts. Please try again later.' });
  }

  try {
    const user = USERS[String(email).toLowerCase()];
    // Always perform one hash verification so response timing does not
    // reveal whether the account exists.
    const ok = await verifyPassword(password, user ? user.password : DUMMY_HASH);
    if (!user || !ok) {
      recordLoginFailure(throttleKey);
      audit.record('auth.login_failed', req, { outcome: 'failure', target: { email: String(email).toLowerCase().slice(0, 254) }, details: { reason: user ? 'bad-password' : 'unknown-account' } });
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Checked only after the password verifies so the account state is
    // never revealed to someone who does not hold valid credentials.
    if (user.disabled) {
      audit.record('auth.login_failed', req, { outcome: 'denied', target: { email: user.email }, details: { reason: 'disabled' } });
      return res.status(403).json({ error: 'This account has been disabled. Contact an administrator.' });
    }
    if (user.publishedDefault) {
      audit.record('auth.login_failed', req, { outcome: 'denied', target: { email: user.email }, details: { reason: 'published-default-password' } });
      return res.status(403).json({ error: 'This account still has the default password from an earlier SimHub release, which is no longer accepted. An administrator must set a new password for it.' });
    }

    if (mfaEnabled(user)) {
      // The throttle is left in place until the second factor succeeds, so
      // wrong codes count against it (see /api/login/mfa). Otherwise each
      // correct password would reset it and buy a fresh set of guesses.
      if (isLoginThrottled(mfaThrottleKey(user.email))) {
        audit.record('auth.login_throttled', req, { outcome: 'denied', target: { email: user.email }, details: { reason: 'mfa-failures' } });
        return res.status(429).json({ error: 'Too many incorrect codes. Please try again later.' });
      }
      const mfaToken = crypto.randomBytes(32).toString('base64url');
      MFA_PENDING.set(hashToken(mfaToken), { email: user.email.toLowerCase(), throttleKey, expiresAt: Date.now() + MFA_PENDING_MS, attempts: 0 });
      return res.json({ mfaRequired: true, mfaToken });
    }
    LOGIN_ATTEMPTS.delete(throttleKey);
    completeSignIn(req, res, user, { method: 'password' });
  } catch (err) {
    res.status(500).json({ error: 'Login failed unexpectedly.' });
  }
});

// Second step: a code from the authenticator app, or a one-time recovery code.
app.post('/api/login/mfa', (req, res) => {
  const { mfaToken, code, recoveryCode } = req.body || {};
  const hash = hashToken(mfaToken || '');
  const pending = MFA_PENDING.get(hash);
  if (!pending || Date.now() > pending.expiresAt) {
    MFA_PENDING.delete(hash);
    return res.status(401).json({ error: 'That sign-in has expired. Enter your email and password again.', restart: true });
  }
  const user = USERS[pending.email];
  if (!user || user.disabled || !mfaEnabled(user)) {
    MFA_PENDING.delete(hash);
    return res.status(401).json({ error: 'That sign-in has expired. Enter your email and password again.', restart: true });
  }
  // Checked here as well as at sign-in: several sign-ins opened before the
  // limit was reached must not each get their own guesses.
  if (isLoginThrottled(mfaThrottleKey(pending.email))) {
    MFA_PENDING.delete(hash);
    return res.status(429).json({ error: 'Too many incorrect codes. Please try again later.', restart: true });
  }

  let method = null;
  if (recoveryCode) {
    const codeHash = totp.hashRecoveryCode(recoveryCode);
    const idx = (user.mfa.recoveryCodes || []).indexOf(codeHash);
    if (idx !== -1) {
      user.mfa.recoveryCodes.splice(idx, 1);
      method = 'password+recovery-code';
    }
  } else {
    const counter = totp.verify(user.mfa.secret, code, { lastCounter: user.mfa.lastCounter ?? -1 });
    if (counter !== null) {
      user.mfa.lastCounter = counter;
      method = 'password+totp';
    }
  }

  if (!method) {
    pending.attempts++;
    recordLoginFailure(mfaThrottleKey(pending.email));
    if (pending.throttleKey) recordLoginFailure(pending.throttleKey);
    req.user = { email: user.email, role: user.role };
    audit.record('auth.mfa_failed', req, { outcome: 'failure', details: { attempt: pending.attempts, kind: recoveryCode ? 'recovery-code' : 'totp' } });
    req.user = undefined;
    if (pending.attempts >= MFA_MAX_ATTEMPTS) {
      MFA_PENDING.delete(hash);
      return res.status(401).json({ error: 'Too many incorrect codes. Enter your email and password again.', restart: true });
    }
    return res.status(401).json({ error: recoveryCode ? 'That recovery code isn’t valid or has been used.' : 'That code isn’t right. Check your authenticator app and try again.' });
  }

  MFA_PENDING.delete(hash);
  LOGIN_ATTEMPTS.delete(mfaThrottleKey(pending.email));
  if (pending.throttleKey) LOGIN_ATTEMPTS.delete(pending.throttleKey);
  if (method === 'password+recovery-code') {
    req.user = { email: user.email, role: user.role };
    audit.record('auth.mfa_recovery_code_used', req, { details: { remaining: user.mfa.recoveryCodes.length } });
  }
  completeSignIn(req, res, user, { method });
});

app.post('/api/logout', authenticate, (req, res) => {
  SESSIONS.delete(req.sessionHash);
  saveSessions();
  clearSessionCookie(req, res);
  audit.record('auth.logout', req);
  res.json({ success: true });
});

app.get('/api/me', authenticate, (req, res) => {
  // The session holds a snapshot; whether the welcome tour has been seen is
  // read live so finishing it on one device stops it showing on another.
  const live = getLiveUser(req);
  res.json({
    user: { ...req.user, mfaEnabled: mfaEnabled(live), tourCompletedAt: live?.tourCompletedAt || null },
    ...(req.session ? { session: sessionInfo(req.session) } : {}),
    ...(req.session?.via === 'cookie' ? { csrfToken: req.session.csrf } : {})
  });
});

// Record that the signed-in user has finished or dismissed the welcome tour
// (seen: true), or clear it so the tour is offered again (seen: false).
app.put('/api/me/tour', authenticate, (req, res) => {
  if (typeof req.body?.seen !== 'boolean') {
    return res.status(400).json({ error: 'Send { "seen": true } or { "seen": false }.' });
  }
  const user = getLiveUser(req);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  if (req.body.seen) user.tourCompletedAt = user.tourCompletedAt || new Date().toISOString();
  else delete user.tourCompletedAt;
  saveUsers();
  res.json({ tourCompletedAt: user.tourCompletedAt || null });
});

// Self-service password change for the currently authenticated user.
// Requires the current password (re-authentication) so a hijacked session
// cannot silently lock out the real owner, and rejects unchanged or
// too-short new passwords. Every other live session for the account is
// revoked on success so an older/leaked session cannot outlive the
// rotation; the caller's own session is preserved.
app.post('/api/me/password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current and new passwords are required.' });
  }
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.` });
  }

  const email = req.user.email.toLowerCase();
  const user = USERS[email];
  if (!user) {
    return res.status(404).json({ error: 'Account not found.' });
  }

  try {
    const ok = await verifyPassword(currentPassword, user.password);
    if (!ok) {
      audit.record('auth.password_change', req, { outcome: 'failure', details: { reason: 'current-password-incorrect' } });
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    if (await verifyPassword(newPassword, user.password)) {
      return res.status(400).json({ error: 'New password must be different from the current password.' });
    }

    user.password = await hashPassword(newPassword);
    // The account now runs on a password only its owner knows.
    delete user.mustChangePassword;
    saveUsers();

    // Preserve this session, drop all others for the account.
    revokeSessionsFor(email, req.sessionHash);
    updateSessionsFor(email, { mustChangePassword: false });
    audit.record('auth.password_change', req);

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to change password: ' + err.message });
  }
});

// --- FIRST-TIME SETUP ---

app.get('/api/setup', (req, res) => {
  res.json({ setupRequired: setupRequired() });
});

// Create the first administrator. Needs the one-time code from the server
// log, so only whoever operates the server can claim it.
app.post('/api/setup', async (req, res) => {
  if (!setupRequired() || !SETUP.code) {
    return res.status(409).json({ error: 'SimHub already has an administrator. Sign in instead.' });
  }
  const throttleKey = `setup|${req.ip}`;
  if (isLoginThrottled(throttleKey)) {
    return res.status(429).json({ error: 'Too many incorrect setup codes. Wait 15 minutes and try again.' });
  }
  const { code, email, name, password } = req.body || {};
  const normalizedCode = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!timingSafeEqualStr(normalizedCode, SETUP.code.replace(/-/g, ''))) {
    recordLoginFailure(throttleKey);
    audit.record('setup.code_rejected', req, { outcome: 'failure' });
    return res.status(401).json({ error: 'That setup code isn’t right. Copy it from the server log; it changes each time the server starts.', field: 'code' });
  }
  const normalizedEmail = String(email || '').toLowerCase().trim();
  if (!isValidEmail(normalizedEmail)) {
    return res.status(400).json({ error: 'Enter a valid email address.', field: 'email' });
  }
  if (!String(name || '').trim()) {
    return res.status(400).json({ error: 'Enter your name.', field: 'name' });
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`, field: 'password' });
  }
  if (isKnownDefaultPassword(password)) {
    return res.status(400).json({ error: 'Choose a password other than SimHub’s default.', field: 'password' });
  }

  const existing = USERS[normalizedEmail];
  USERS[normalizedEmail] = {
    ...(existing || {}),
    email: normalizedEmail,
    password: await hashPassword(password),
    role: 'Admin',
    name: String(name).trim().slice(0, 120),
    createdAt: existing?.createdAt || new Date().toISOString(),
    lastLogin: null,
    programmeIds: []
  };
  ['disabled', 'publishedDefault', 'mustChangePassword'].forEach(f => delete USERS[normalizedEmail][f]);
  saveUsers();
  revokeSessionsFor(normalizedEmail);
  SETUP.code = null;
  LOGIN_ATTEMPTS.delete(throttleKey);
  req.user = { email: normalizedEmail, role: 'Admin' };
  audit.record('setup.admin_provisioned', req, { target: { email: normalizedEmail }, details: { via: 'setup-code', replacedExisting: !!existing } });
  completeSignIn(req, res, USERS[normalizedEmail], { method: 'setup' });
});

// --- MULTI-FACTOR AUTHENTICATION (TOTP) ---

app.get('/api/me/mfa', authenticate, (req, res) => {
  const user = getLiveUser(req);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  res.json({
    enabled: mfaEnabled(user),
    enabledAt: user.mfa?.enabledAt || null,
    recoveryCodesLeft: mfaEnabled(user) ? (user.mfa.recoveryCodes || []).length : 0,
    required: mfaRequiredFor(user),
    policy: MFA_POLICY
  });
});

// Start enrolment: a new secret, held as pending until a code confirms the
// user's app has it.
app.post('/api/me/mfa/setup', authenticate, (req, res) => {
  const user = getLiveUser(req);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  if (mfaEnabled(user)) return res.status(409).json({ error: 'Two-step sign-in is already on. Turn it off first to move it to a new device.' });
  const secret = totp.generateSecret();
  user.mfa = { ...(user.mfa || {}), pendingSecret: secret, pendingAt: new Date().toISOString() };
  saveUsers();
  res.json({ secret, otpauthUri: totp.otpauthUri({ secret, account: user.email }) });
});

app.post('/api/me/mfa/enable', authenticate, (req, res) => {
  const user = getLiveUser(req);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  const pendingSecret = user.mfa?.pendingSecret;
  if (!pendingSecret) return res.status(400).json({ error: 'Start setup again: no authenticator is waiting to be confirmed.' });
  const counter = totp.verify(pendingSecret, req.body?.code);
  if (counter === null) {
    audit.record('mfa.enable', req, { outcome: 'failure', details: { reason: 'wrong-code' } });
    return res.status(400).json({ error: 'That code isn’t right. Check the time on your phone is set automatically, then try the newest code.' });
  }
  const recoveryCodes = totp.generateRecoveryCodes();
  user.mfa = {
    secret: pendingSecret,
    enabledAt: new Date().toISOString(),
    lastCounter: counter,
    recoveryCodes: recoveryCodes.map(totp.hashRecoveryCode)
  };
  saveUsers();
  // Other sessions were opened without the second factor.
  revokeSessionsFor(user.email.toLowerCase(), req.sessionHash);
  updateSessionsFor(user.email.toLowerCase(), { mfaEnrolRequired: false });
  audit.record('mfa.enable', req);
  res.json({ success: true, recoveryCodes });
});

app.post('/api/me/mfa/disable', authenticate, async (req, res) => {
  const user = getLiveUser(req);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  if (!mfaEnabled(user)) return res.status(400).json({ error: 'Two-step sign-in is not on.' });
  if (mfaRequiredFor(user)) return res.status(403).json({ error: 'Your organisation requires two-step sign-in for this account, so it can’t be turned off.' });
  if (!(await verifyPassword(req.body?.password || '', user.password))) {
    audit.record('mfa.disable', req, { outcome: 'failure', details: { reason: 'password-incorrect' } });
    return res.status(401).json({ error: 'Password is incorrect.' });
  }
  delete user.mfa;
  saveUsers();
  audit.record('mfa.disable', req);
  res.json({ success: true });
});

// Replace the recovery codes (e.g. after using some).
app.post('/api/me/mfa/recovery-codes', authenticate, async (req, res) => {
  const user = getLiveUser(req);
  if (!user || !mfaEnabled(user)) return res.status(400).json({ error: 'Two-step sign-in is not on.' });
  if (!(await verifyPassword(req.body?.password || '', user.password))) {
    return res.status(401).json({ error: 'Password is incorrect.' });
  }
  const recoveryCodes = totp.generateRecoveryCodes();
  user.mfa.recoveryCodes = recoveryCodes.map(totp.hashRecoveryCode);
  saveUsers();
  audit.record('mfa.recovery_codes_regenerated', req);
  res.json({ recoveryCodes });
});

// --- CSP VIOLATION REPORTS ---
// Browsers post these unauthenticated. Rate-limited per IP so a hostile
// client can't flood the audit trail.
const CSP_REPORTS = new Map(); // ip -> { count, windowStart }
app.post('/api/csp-report', express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }), (req, res) => {
  const now = Date.now();
  const entry = CSP_REPORTS.get(req.ip);
  if (!entry || now - entry.windowStart > 60 * 60 * 1000) CSP_REPORTS.set(req.ip, { count: 1, windowStart: now });
  else if (++entry.count > 20) return res.status(204).end();
  if (CSP_REPORTS.size > 5000) CSP_REPORTS.clear();
  const r = req.body?.['csp-report'] || req.body?.[0]?.body || req.body || {};
  const pick = (v) => String(v || '').slice(0, 300);
  audit.record('security.csp_violation', null, {
    outcome: 'denied',
    details: {
      ip: req.ip,
      documentUri: pick(r['document-uri'] || r.documentURL),
      directive: pick(r['violated-directive'] || r['effective-directive'] || r.effectiveDirective),
      blockedUri: pick(r['blocked-uri'] || r.blockedURL),
      source: pick(r['source-file'] || r.sourceFile),
      line: Number(r['line-number'] || r.lineNumber) || null
    }
  });
  res.status(204).end();
});

// --- ANALYTICS (Admins) ---
// Figures from Umami, read server-side so its credentials never reach a
// browser. ?range=24h|7d|30d|90d, ?tz= the browser's timezone for the series.

app.get('/api/analytics', authenticate, requireAdmin, async (req, res) => {
  const status = { configured: false, tracking: UMAMI.enabled, api: Boolean(UMAMI_CLIENT) };
  if (!UMAMI_CLIENT) return res.json(status);
  const range = umami.RANGES[req.query.range] ? String(req.query.range) : '7d';
  const timeZone = umami.validTimeZone(req.query.tz) || 'UTC';
  try {
    res.json({ ...status, ...(await UMAMI_CLIENT.summary({ range, timeZone })) });
  } catch (err) {
    console.error('Analytics:', err.message);
    res.status(502).json({ error: err instanceof umami.UmamiError ? err.message : 'Couldn\'t load analytics from Umami.' });
  }
});

// --- AUDIT LOG (Admins) ---

app.get('/api/audit', authenticate, requireAdmin, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 1000);
  const before = Number(req.query.before) || null;
  const entries = audit.query({
    limit,
    before,
    event: String(req.query.event || '').slice(0, 80),
    actor: String(req.query.actor || '').slice(0, 254),
    outcome: String(req.query.outcome || '').slice(0, 20)
  });
  res.json({ entries, next: entries.length === limit ? entries[entries.length - 1].seq : null });
});

app.get('/api/audit/verify', authenticate, requireAdmin, (req, res) => {
  const result = verifyAuditDir(audit.dir);
  audit.record('audit.verified', req, { outcome: result.ok ? 'success' : 'failure', details: { entries: result.entries, problems: result.problems.length } });
  res.json({ ...result, problems: result.problems.slice(0, 50) });
});


// --- SCENARIO ENDPOINTS ---

// List scenarios (brief details for catalog)
app.get('/api/scenarios', authenticate, (req, res) => {
  try {
    const liveUser = getLiveUser(req);
    const scenarios = allScenarios()
      // Drafts are only listed for people who can edit (and so review) them.
      .filter(data => !isDraft(data) || userCanEditScenario(liveUser, data.id))
      .map(data => {
        // Return summary info
        return {
          id: data.id,
          code: data.code,
          title: data.title,
          version: data.version,
          lastReviewed: data.lastReviewed,
          nextReviewDue: data.nextReviewDue || '',
          lastReviewedBy: rules.lastReviewer(data),
          createdAt: data.createdAt || null,
          written: rules.writtenDate(data),
          reviewCount: reviewEntries(data).filter(e => e.type === 'review').length,
          lastReview: lastLoggedReview(data),
          targetLearners: data.overview?.targetLearners || '',
          modality: data.overview?.modality || '',
          duration: data.overview?.duration || 0,
          sessionTime: data.overview?.totalSessionTime || 0,
          summary: data.overview?.summary || '',
          authors: data.authors || '',
          status: isDraft(data) ? 'draft' : 'approved',
          // draft / incomplete / ready, and what's missing for "ready".
          state: rules.scenarioState(data),
          missing: rules.readiness(data).missing.map(m => m.label),
          // Each editor step's state (complete / partial / empty), in order.
          sections: rules.sectionStatus(data).map(x => x.state),
          review: data.review || null
        };
      });
    res.json(scenarios);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve scenarios: ' + err.message });
  }
});

// Insights: one compact record per scenario for the Insights page (counts,
// readiness, ASPiH answers, section completeness, timings and dated
// activity), never the scenarios' content. Drafts follow the list's rule.
app.get('/api/insights', authenticate, (req, res) => {
  try {
    const liveUser = getLiveUser(req);
    const scenarios = allScenarios()
      .filter(data => !isDraft(data) || userCanEditScenario(liveUser, data.id))
      .map(data => insightsModel.facts(data, rules));
    res.json({ today: todayIso(), scenarios });
  } catch (err) {
    res.status(500).json({ error: 'Failed to work out insights: ' + err.message });
  }
});

// Get detailed scenario
app.get('/api/scenarios/:id', authenticate, (req, res) => {
  const scenarioId = req.params.id;
  if (!isValidId(scenarioId)) {
    return res.status(400).json({ error: 'Invalid scenario id.' });
  }
  const filePath = path.join(SCENARIOS_DIR, `${scenarioId}.json`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }

  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (isDraft(data) && !userCanEditScenario(getLiveUser(req), scenarioId)) {
      return res.status(404).json({ error: 'Scenario not found' });
    }
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'Failed to read scenario file' });
  }
});

// The scenario template as JSON Schema, with a description on every field.
app.get('/api/schema/scenario', authenticate, (req, res) => {
  res.json(SCENARIO_SCHEMA);
});

// Check a scenario against the schema without saving it.
app.post('/api/scenarios/validate', authenticate, (req, res) => {
  const { scenario } = takeClientScenario(req.body);
  const errors = checkScenario(scenario);
  res.json({ valid: errors.length === 0, errors, readiness: rules.readiness(scenario) });
});

// Create scenario. Admins create freely; Editors must attach the new scenario
// to one of their allocated programmes (so they retain edit rights over it).
app.post('/api/scenarios', authenticate, (req, res) => {
  const liveUser = getLiveUser(req);
  if (!liveUser || (liveUser.role !== 'Admin' && liveUser.role !== 'Editor')) {
    return res.status(403).json({ error: 'Forbidden. You do not have permission to create scenarios.' });
  }

  // programmeId is a transient field used only to attach the scenario; it is
  // never persisted on the scenario itself (programmes own the membership).
  const { scenario, programmeId: requestedProgrammeId, saveAs } = takeClientScenario(req.body);
  if (req.apiKey) delete scenario.id; // API-created scenarios always get a fresh id
  const errors = checkScenario(scenario);
  if (errors.length) return validationFailure(res, errors);
  if (!req.apiKey && saveAs === 'ready' && !rules.readiness(scenario).ready) return notReady(res, scenario);
  rules.normaliseScenarioDates(scenario);
  rules.normaliseAspih(scenario);

  let targetProgrammeId = null;
  if (liveUser.role === 'Editor') {
    const mine = editorProgrammeIds(liveUser);
    if (!requestedProgrammeId || !mine.includes(requestedProgrammeId)) {
      return res.status(403).json({ error: 'Select one of your allocated programmes for the new scenario.' });
    }
    targetProgrammeId = requestedProgrammeId;
  } else if (requestedProgrammeId && existingProgrammeIds().has(requestedProgrammeId)) {
    // Admins may optionally attach on create too.
    targetProgrammeId = requestedProgrammeId;
  } else if (requestedProgrammeId && req.apiKey) {
    return res.status(404).json({ error: 'Programme not found.' });
  }

  // Through an API key, the scenario is a draft: it remembers its intended
  // programme but only joins it once a person approves it.
  if (req.apiKey) {
    scenario.review = {
      status: 'draft',
      createdVia: 'api',
      apiKeyName: req.apiKey.name,
      createdBy: req.user.name || req.user.email,
      createdByEmail: req.user.email,
      createdAt: new Date().toISOString(),
      intendedProgrammeId: targetProgrammeId
    };
    scenario.versionHistory = [
      ...(Array.isArray(scenario.versionHistory) ? scenario.versionHistory : []),
      {
        version: scenario.version || '0.1',
        date: todayIso(),
        author: `${req.user.name || req.user.email} (API key “${req.apiKey.name}”)`,
        change: 'Draft created through the SimHub API. Needs clinical and educational review before use.'
      }
    ];
    targetProgrammeId = null;
  } else if (saveAs === 'draft') {
    // Saved from the editor as a draft: like an API draft, it waits outside
    // its programme until someone marks it ready.
    scenario.review = editorDraftReview(req.user, targetProgrammeId);
    targetProgrammeId = null;
  } else if (saveAs === 'ready') {
    scenario.review = approvedReview(null, req.user);
  }

  scenario.createdAt = new Date().toISOString();

  // Generate ID if not provided; validate any client-supplied id.
  if (!scenario.id) {
    // Two creates in the same millisecond must not collide.
    let id = `scenario_${Date.now()}`;
    while (fs.existsSync(path.join(SCENARIOS_DIR, `${id}.json`))) id = `scenario_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    scenario.id = id;
  } else if (!isValidId(scenario.id)) {
    return res.status(400).json({ error: 'Invalid scenario id.' });
  }

  const filePath = path.join(SCENARIOS_DIR, `${scenario.id}.json`);

  // Creation must never clobber an existing scenario; updates go via PUT.
  if (fs.existsSync(filePath)) {
    return res.status(409).json({ error: 'A scenario with this id already exists.' });
  }

  try {
    writeScenarioFile(filePath, scenario);
    if (targetProgrammeId) addScenarioToProgramme(targetProgrammeId, scenario.id);
    res.status(201).json(scenario);
  } catch (err) {
    res.status(500).json({ error: 'Failed to write scenario file: ' + err.message });
  }
});

// Update scenario
app.put('/api/scenarios/:id', authenticate, requireScenarioAccess, (req, res) => {
  const scenarioId = req.params.id;
  if (!isValidId(scenarioId)) {
    return res.status(400).json({ error: 'Invalid scenario id.' });
  }
  const { scenario, saveAs, baseUpdatedAt } = takeClientScenario(req.body); // programmeId is a create-only hint
  const filePath = path.join(SCENARIOS_DIR, `${scenarioId}.json`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  const existing = readJsonSafe(filePath);
  if (!existing) {
    return res.status(500).json({ error: 'Failed to read scenario file' });
  }
  // Refuse a save made to an out-of-date copy: it would silently undo what
  // was saved in between (including reviews recorded on the Reviews page).
  if (baseUpdatedAt !== undefined && baseUpdatedAt !== (existing.updatedAt || null)) {
    return res.status(409).json({
      error: 'This scenario was changed by someone else after you opened it. Your changes haven’t been saved: copy anything you need, then reload the scenario to see the latest version.',
      conflict: true,
      updatedAt: existing.updatedAt || null
    });
  }
  if (req.apiKey && !isDraft(existing)) {
    return res.status(403).json({ error: 'API keys can only change draft scenarios. Approved scenarios are edited in SimHub.' });
  }

  scenario.id = scenarioId; // Ensure ID matches
  const errors = checkScenario(scenario);
  if (errors.length) return validationFailure(res, errors);
  // Server-owned; they survive every edit.
  if (existing.review) scenario.review = existing.review;
  if (existing.createdAt) scenario.createdAt = existing.createdAt;
  if (Array.isArray(existing.reviewLog)) scenario.reviewLog = existing.reviewLog;

  // The editor can mark a draft ready as it saves (the same transition as
  // Approve). Approved and older scenarios stay in use whatever saveAs says:
  // turning one back into a draft would take it out of its programmes.
  let joinProgramme = null;
  if (!req.apiKey && saveAs === 'ready' && isDraft(existing)) {
    if (!rules.readiness(scenario).ready) return notReady(res, scenario);
    scenario.review = approvedReview(existing.review, req.user);
    scenario.versionHistory = [
      ...(Array.isArray(scenario.versionHistory) ? scenario.versionHistory : []),
      { version: scenario.version || '1.0', date: todayIso(), author: req.user.name || req.user.email, change: 'Marked ready for use.' }
    ];
    joinProgramme = existing.review?.intendedProgrammeId;
  }
  rules.normaliseScenarioDates(scenario);
  rules.normaliseAspih(scenario);
  // A new last-reviewed date typed in the editor goes into the review history.
  const reviewedIso = rules.readDate(scenario.lastReviewed);
  if (reviewedIso.state === 'ok' && reviewedIso.iso !== rules.normaliseDate(existing.lastReviewed)) {
    appendReviewLog(scenario, req.user, {
      type: 'review',
      via: 'editor',
      date: reviewedIso.iso,
      reviewer: String(scenario.lastReviewedBy || '').trim(),
      previousDue: rules.normaliseDate(existing.nextReviewDue),
      nextReviewDue: rules.normaliseDate(scenario.nextReviewDue)
    });
  }

  try {
    snapshotIfVersionChanged(existing, scenario, req.user);
    writeScenarioFile(filePath, scenario);
    if (joinProgramme && existingProgrammeIds().has(joinProgramme)) addScenarioToProgramme(joinProgramme, scenarioId);
    res.json(scenario);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update scenario file: ' + err.message });
  }
});

// Delete scenario (moves to recycle bin)
app.delete('/api/scenarios/:id', authenticate, requireScenarioAccess, (req, res) => {
  const scenarioId = req.params.id;
  if (!isValidId(scenarioId)) {
    return res.status(400).json({ error: 'Invalid scenario id.' });
  }
  const filePath = path.join(SCENARIOS_DIR, `${scenarioId}.json`);
  const binPath = path.join(RECYCLE_BIN_DIR, `${scenarioId}.json`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }

  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    data.deletedAt = new Date().toISOString();

    writeJsonAtomic(binPath, data);
    fs.unlinkSync(filePath);

    // Also remove scenario from any programmes. Unreadable programme files
    // are logged and skipped: the scenario has already moved to the recycle
    // bin, so one bad file must not turn a completed delete into a 500.
    eachProgramme((prog, pPath) => {
      if (prog.scenarioIds && prog.scenarioIds.includes(scenarioId)) {
        prog.scenarioIds = prog.scenarioIds.filter(id => id !== scenarioId);
        writeJsonAtomic(pPath, prog);
      }
    });

    audit.record('scenario.delete', req, { target: { scenarioId, code: data.code, title: data.title }, details: { movedToRecycleBin: true } });
    res.json({ success: true, movedToRecycleBin: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete scenario: ' + err.message });
  }
});


// Approve a draft for use. Only signed-in people can approve (API keys
// cannot reach this route). The scenario then joins its intended programme.
app.post('/api/scenarios/:id/approve', authenticate, requireScenarioAccess, (req, res) => {
  const scenarioId = req.params.id;
  const scenario = readScenario(scenarioId);
  if (!scenario) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  if (!isDraft(scenario)) {
    return res.status(409).json({ error: 'This scenario is already approved.' });
  }
  if (!rules.readiness(scenario).ready) return notReady(res, scenario);
  const approver = req.user.name || req.user.email;
  scenario.review = approvedReview(scenario.review, req.user);
  scenario.versionHistory = [
    ...(Array.isArray(scenario.versionHistory) ? scenario.versionHistory : []),
    { version: scenario.version || '1.0', date: todayIso(), author: approver, change: 'Reviewed and approved for use.' }
  ];
  try {
    writeScenarioFile(path.join(SCENARIOS_DIR, `${scenarioId}.json`), scenario);
    const intended = scenario.review.intendedProgrammeId;
    if (intended && existingProgrammeIds().has(intended)) addScenarioToProgramme(intended, scenarioId);
    res.json(scenario);
  } catch (err) {
    res.status(500).json({ error: 'Failed to approve scenario: ' + err.message });
  }
});

// Duplicate a scenario as a new, independent one. Options (all optional):
//   title, code      the copy's names (default "<title> (copy)", "<code>-COPY")
//   programmeId      a programme to put it in
//   includeFiles     copy attached files too (default true)
//   resetReview      clear review dates, reviewer and sign-off, so the copy
//                    is reviewed in its own right (default false)
// Admins can copy anything. Editors can copy what they can see into one of
// their own programmes.
app.post('/api/scenarios/:id/duplicate', authenticate, (req, res) => {
  const liveUser = getLiveUser(req);
  if (!liveUser || (liveUser.role !== 'Admin' && liveUser.role !== 'Editor')) {
    return res.status(403).json({ error: 'Forbidden. You do not have permission to copy scenarios.' });
  }
  const sourceId = req.params.id;
  if (!isValidId(sourceId)) {
    return res.status(400).json({ error: 'Invalid scenario id.' });
  }
  const sourcePath = path.join(SCENARIOS_DIR, `${sourceId}.json`);
  if (!fs.existsSync(sourcePath)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  const original = readJsonSafe(sourcePath);
  if (!original) {
    return res.status(500).json({ error: 'Failed to read scenario file' });
  }
  if (isDraft(original) && !userCanEditScenario(liveUser, sourceId)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const programmeId = body.programmeId || null;
  if (programmeId && (!isValidId(programmeId) || !existingProgrammeIds().has(programmeId))) {
    return res.status(404).json({ error: 'Programme not found' });
  }
  if (liveUser.role === 'Editor' && (!programmeId || !editorProgrammeIds(liveUser).includes(programmeId))) {
    return res.status(403).json({ error: 'Choose one of your programmes for the copy.' });
  }
  const name = (value, fallback, label) => {
    if (value === undefined || value === null) return { value: fallback };
    const text = String(value).replace(/\s+/g, ' ').trim();
    if (!text) return { error: `${label} can't be blank.` };
    if (text.length > 500) return { error: `${label} can be up to 500 characters.` };
    return { value: text };
  };
  const title = name(body.title, `${original.title} (copy)`, 'Title');
  const code = name(body.code, `${original.code}-COPY`, 'Code');
  if (title.error || code.error) return res.status(400).json({ error: title.error || code.error });

  const copy = JSON.parse(JSON.stringify(original));
  copy.id = `scenario_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  copy.title = title.value;
  copy.code = code.value;
  copy.createdAt = new Date().toISOString();
  delete copy.reviewLog;
  delete copy.deletedAt;
  if (body.resetReview === true) {
    for (const key of ['lastReviewed', 'lastReviewedBy', 'nextReviewDue', 'clinicalReviewer', 'educationalReviewer']) copy[key] = '';
  }
  copy.versionHistory = [
    ...(Array.isArray(original.versionHistory) ? original.versionHistory : []),
    { version: original.version || '1.0', date: todayIso(), author: req.user.name || req.user.email, change: `Duplicated from ${original.code}.` }
  ];

  const includeFiles = body.includeFiles !== false;
  const sourceFiles = scenarioFilesDir(sourceId);
  const copyFiles = scenarioFilesDir(copy.id);
  // A copy of a draft is still a draft, intended for the chosen programme.
  if (isDraft(original)) {
    copy.review = { ...original.review, createdAt: new Date().toISOString(), intendedProgrammeId: programmeId || original.review.intendedProgrammeId || null };
  } else {
    delete copy.review;
  }
  try {
    writeScenarioFile(path.join(SCENARIOS_DIR, `${copy.id}.json`), copy);
    if (includeFiles && fs.existsSync(sourceFiles)) fs.cpSync(sourceFiles, copyFiles, { recursive: true });
    if (programmeId && !isDraft(copy)) addScenarioToProgramme(programmeId, copy.id);
    res.status(201).json(copy);
  } catch (err) {
    fs.rmSync(path.join(SCENARIOS_DIR, `${copy.id}.json`), { force: true });
    fs.rmSync(copyFiles, { recursive: true, force: true });
    res.status(500).json({ error: 'Failed to duplicate scenario: ' + err.message });
  }
});


// --- SCENARIO VERSIONS ---
// When a scenario's version label changes, the content it had under the old
// label is frozen as a snapshot: data/versions/<scenarioId>/<seq>.json. The
// live scenario file is always the current version; snapshots are read-only
// and can be viewed, compared and exported (e.g. to rerun an older theme).
// Attached files are not versioned: every export uses the current files.

function versionsDir(scenarioId) {
  return path.join(VERSIONS_DIR, scenarioId);
}

function listSnapshots(scenarioId) {
  const dir = versionsDir(scenarioId);
  if (!isValidId(scenarioId) || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => /^\d+\.json$/.test(f))
    .map(f => readJsonSafe(path.join(dir, f)))
    .filter(s => s && Number.isInteger(s.seq) && s.scenario)
    .sort((a, b) => a.seq - b.seq);
}

function readSnapshot(scenarioId, seq) {
  if (!isValidId(scenarioId) || !/^\d{1,6}$/.test(String(seq))) return null;
  const file = path.join(versionsDir(scenarioId), `${Number(seq)}.json`);
  return fs.existsSync(file) ? readJsonSafe(file) : null;
}

function versionLabel(scenario) {
  return String(scenario?.version ?? '').trim();
}

// Freeze `previous` if `next` carries a different version label.
function snapshotIfVersionChanged(previous, next, user) {
  const before = versionLabel(previous);
  if (!before || before === versionLabel(next)) return null;
  const dir = versionsDir(previous.id);
  fs.mkdirSync(dir, { recursive: true });
  const seq = listSnapshots(previous.id).reduce((max, s) => Math.max(max, s.seq), 0) + 1;
  const snapshot = {
    seq,
    version: before,
    frozenAt: new Date().toISOString(),
    frozenBy: user.name || user.email,
    supersededBy: versionLabel(next),
    scenario: previous
  };
  writeJsonAtomic(path.join(dir, `${seq}.json`), snapshot);
  return snapshot;
}

function publicSnapshot(s) {
  return { seq: s.seq, version: s.version, frozenAt: s.frozenAt, frozenBy: s.frozenBy, supersededBy: s.supersededBy || '' };
}

// The scenario a read or export refers to: the live one, or a snapshot when
// `seq` is given. Answers 404 itself and returns null.
function resolveScenarioVersion(req, res, seq) {
  const scenario = readScenario(req.params.id);
  if (!scenario || (isDraft(scenario) && !userCanEditScenario(getLiveUser(req), scenario.id))) {
    res.status(404).json({ error: 'Scenario not found' });
    return null;
  }
  if (seq === undefined || seq === null || seq === '' || seq === 'current') return scenario;
  const snap = readSnapshot(scenario.id, seq);
  if (!snap) {
    res.status(404).json({ error: 'That version was not found.' });
    return null;
  }
  return { ...snap.scenario, id: scenario.id };
}

app.get('/api/scenarios/:id/versions', authenticate, (req, res) => {
  const scenario = resolveScenarioVersion(req, res);
  if (!scenario) return;
  res.json({
    current: { version: versionLabel(scenario) },
    snapshots: listSnapshots(scenario.id).map(publicSnapshot).reverse()
  });
});

app.get('/api/scenarios/:id/versions/:seq', authenticate, (req, res) => {
  const scenario = resolveScenarioVersion(req, res);
  if (!scenario) return;
  const snap = readSnapshot(scenario.id, req.params.seq);
  if (!snap) return res.status(404).json({ error: 'That version was not found.' });
  res.json({ ...publicSnapshot(snap), scenario: { ...snap.scenario, id: scenario.id } });
});

// --- SCENARIO REVIEWS AND BULK CHANGES ---
// The Reviews page records reviews, moves due dates and renames scenarios,
// one or many at a time. Each request is all-or-nothing: every scenario is
// checked (exists, and this person may edit it) before any is written.

const BULK_SCENARIO_LIMIT = 500;
const REVIEW_LOG_LIMIT = 500;

function reviewEntries(scenario) {
  return Array.isArray(scenario && scenario.reviewLog) ? scenario.reviewLog.filter(e => e && typeof e === 'object') : [];
}

// The newest recorded review, for the list: { date, outcome, reviewer }.
function lastLoggedReview(scenario) {
  const reviews = reviewEntries(scenario).filter(e => e.type === 'review');
  const last = reviews[reviews.length - 1];
  return last ? { date: last.date || '', outcome: last.outcome || '', reviewer: last.reviewer || '' } : null;
}

function appendReviewLog(scenario, user, entry) {
  const log = reviewEntries(scenario);
  log.push({
    id: `rev_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    ...entry,
    recordedBy: user.name || user.email,
    recordedByEmail: user.email,
    recordedAt: new Date().toISOString()
  });
  scenario.reviewLog = log.slice(-REVIEW_LOG_LIMIT);
}

// Load every scenario named in `ids` that this person may edit, answering
// the request itself (and returning null) when any can't be used.
function loadEditableScenarios(req, res, ids) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > BULK_SCENARIO_LIMIT) {
    res.status(400).json({ error: `Choose between 1 and ${BULK_SCENARIO_LIMIT} scenarios.` });
    return null;
  }
  const liveUser = getLiveUser(req);
  const unique = [...new Set(ids.map(String))];
  const found = [];
  for (const id of unique) {
    const scenario = readScenario(id);
    if (!scenario) {
      res.status(404).json({ error: 'One or more scenarios no longer exist. Refresh the page and try again.', id });
      return null;
    }
    if (!userCanEditScenario(liveUser, id)) {
      res.status(403).json({ error: `You can't change “${scenario.title}”. Editors can change scenarios in their own programmes only.`, id });
      return null;
    }
    found.push({ id, scenario, filePath: path.join(SCENARIOS_DIR, `${id}.json`) });
  }
  return found;
}

function writeScenarios(items) {
  items.forEach(({ filePath, scenario }) => writeScenarioFile(filePath, scenario));
}

// Record a review: sets the last reviewed date, who reviewed it and the next
// due date, and adds it to each scenario's review history.
// Body: { ids, date, reviewer, outcome?, notes?, nextReviewDue }
app.post('/api/scenarios/reviews', authenticate, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rules.reviewRecordProblems(body).length) return validationFailure(res, rules.reviewRecordProblems(body));
  const items = loadEditableScenarios(req, res, body.ids);
  if (!items) return;
  const problems = rules.reviewRecordProblems(body, todayIso(), items.map(i => i.scenario));
  if (problems.length) return validationFailure(res, problems);

  const date = rules.normaliseDate(body.date);
  const nextReviewDue = rules.normaliseDate(body.nextReviewDue);
  const reviewer = String(body.reviewer).trim();
  const outcome = body.outcome || '';
  const notes = String(body.notes || '').trim();
  try {
    items.forEach(({ scenario }) => {
      const previousDue = rules.normaliseDate(scenario.nextReviewDue);
      scenario.lastReviewed = date;
      scenario.lastReviewedBy = reviewer;
      scenario.nextReviewDue = nextReviewDue;
      appendReviewLog(scenario, req.user, { type: 'review', via: 'reviews', date, reviewer, outcome, notes, previousDue, nextReviewDue });
    });
    writeScenarios(items);
    res.json({ success: true, updated: items.length, scenarios: items.map(i => i.scenario) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to record the review: ' + err.message });
  }
});

// Move review due dates without recording a review (for example, a review
// postponed while guidelines change). Body: { ids, nextReviewDue, reason? }
app.post('/api/scenarios/reschedule', authenticate, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rules.rescheduleProblems(body).length) return validationFailure(res, rules.rescheduleProblems(body));
  const items = loadEditableScenarios(req, res, body.ids);
  if (!items) return;
  // The new date must also be on or after each scenario's last review.
  const problems = rules.rescheduleProblems(body, todayIso(), items.map(i => i.scenario));
  if (problems.length) return validationFailure(res, problems);

  const nextReviewDue = rules.normaliseDate(body.nextReviewDue);
  const reason = String(body.reason || '').trim();
  try {
    items.forEach(({ scenario }) => {
      const previousDue = rules.normaliseDate(scenario.nextReviewDue);
      scenario.nextReviewDue = nextReviewDue;
      appendReviewLog(scenario, req.user, { type: 'rescheduled', via: 'reviews', date: todayIso(), reason, previousDue, nextReviewDue });
    });
    writeScenarios(items);
    res.json({ success: true, updated: items.length, scenarios: items.map(i => i.scenario) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to change the due dates: ' + err.message });
  }
});

// Rename scenarios. Body: { changes: [{ id, title?, code? }] }. Values are
// trimmed, with runs of spaces collapsed; blanks are refused.
app.post('/api/scenarios/rename', authenticate, (req, res) => {
  const changes = req.body && Array.isArray(req.body.changes) ? req.body.changes : null;
  if (!changes) return res.status(400).json({ error: 'Send the renames as { changes: [{ id, title, code }] }.' });
  const byId = new Map();
  for (const change of changes) {
    if (!change || typeof change !== 'object' || !isValidId(String(change.id))) {
      return res.status(400).json({ error: 'Each change needs a valid scenario id.' });
    }
    const fields = {};
    for (const key of ['title', 'code']) {
      if (change[key] === undefined) continue;
      if (typeof change[key] !== 'string') return res.status(400).json({ error: `The new ${key} must be text.`, id: change.id });
      const value = change[key].replace(/\s+/g, ' ').trim();
      if (!value) return res.status(400).json({ error: `${key === 'code' ? 'Code' : 'Title'} can't be blank.`, id: change.id });
      if (value.length > 500) return res.status(400).json({ error: `${key === 'code' ? 'Code' : 'Title'} can be up to 500 characters.`, id: change.id });
      fields[key] = value;
    }
    if (!Object.keys(fields).length) return res.status(400).json({ error: 'Each change needs a new title or code.', id: change.id });
    byId.set(String(change.id), { ...(byId.get(String(change.id)) || {}), ...fields });
  }
  const items = loadEditableScenarios(req, res, [...byId.keys()]);
  if (!items) return;
  try {
    items.forEach(({ id, scenario }) => Object.assign(scenario, byId.get(id)));
    writeScenarios(items);
    res.json({ success: true, updated: items.length, scenarios: items.map(({ scenario }) => ({ id: scenario.id, code: scenario.code, title: scenario.title })) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to rename: ' + err.message });
  }
});


// --- SCENARIO FILES ---
// Each scenario owns data/files/<scenarioId>/: a manifest.json listing the
// files plus one blob per file named <fileId>.<ext>. Display names live only
// in the manifest, so they never touch the filesystem. Soft-deleting a
// scenario keeps its files (a restore brings them back); erasing it from the
// recycle bin removes the folder.

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES_PER_SCENARIO = 200;

// Accepted types, identified by their leading bytes rather than the name or
// the client's Content-Type. SVG is deliberately excluded: it can carry script.
const FILE_TYPES = [
  { mime: 'application/pdf', ext: 'pdf', test: b => b.subarray(0, 1024).includes('%PDF-') },
  { mime: 'image/png', ext: 'png', test: b => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { mime: 'image/jpeg', ext: 'jpg', test: b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', ext: 'gif', test: b => /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1')) },
  { mime: 'image/webp', ext: 'webp', test: b => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' }
];

function scenarioExists(scenarioId) {
  return fs.existsSync(path.join(SCENARIOS_DIR, `${scenarioId}.json`));
}

function scenarioFilesDir(scenarioId) {
  return path.join(FILES_DIR, scenarioId);
}

function readManifest(scenarioId) {
  const manifestPath = path.join(scenarioFilesDir(scenarioId), 'manifest.json');
  if (!fs.existsSync(manifestPath)) return [];
  const data = readJsonSafe(manifestPath);
  return Array.isArray(data && data.files) ? data.files : [];
}

function writeManifest(scenarioId, files) {
  const dir = scenarioFilesDir(scenarioId);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, 'manifest.json'), { files });
}

function fileBlobPath(scenarioId, file) {
  return path.join(scenarioFilesDir(scenarioId), `${file.id}.${file.ext}`);
}

function newFileId() {
  return `file_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

// Display name: no path separators or control characters, at most 120
// characters, and always ending in the extension its content type implies.
function cleanFileName(raw, ext) {
  let name = String(raw || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f/\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const extPattern = ext === 'jpg' ? /\.jpe?g$/i : new RegExp(`\\.${ext}$`, 'i');
  if (!extPattern.test(name)) name = `${name.replace(/\.+$/, '')}.${ext}`;
  if (name === `.${ext}`) name = `file.${ext}`;
  if (name.length > 120) name = `${name.slice(0, 115 - ext.length).trim()}….${ext}`;
  return name;
}

function publicFile(file) {
  return {
    id: file.id,
    name: file.name,
    type: file.type,
    size: file.size,
    uploadedAt: file.uploadedAt,
    uploadedBy: file.uploadedBy || ''
  };
}

// Same rule as requireScenarioAccess, for a scenario that isn't the route's :id
// (the destination of a copy or move).
function userCanEditScenario(user, scenarioId) {
  if (!user) return false;
  if (user.role === 'Admin') return true;
  return user.role === 'Editor' && editorCanEditScenario(user, scenarioId);
}

// Resolve :id and :fileId for the file routes, answering 400/404 itself.
function resolveScenarioFile(req, res) {
  const { id: scenarioId, fileId } = req.params;
  if (!isValidId(scenarioId) || (fileId !== undefined && !isValidId(fileId))) {
    res.status(400).json({ error: 'Invalid scenario or file id.' });
    return null;
  }
  if (!scenarioExists(scenarioId)) {
    res.status(404).json({ error: 'Scenario not found' });
    return null;
  }
  const files = readManifest(scenarioId);
  if (fileId === undefined) return { scenarioId, files };
  const file = files.find(f => f.id === fileId);
  if (!file) {
    res.status(404).json({ error: 'File not found' });
    return null;
  }
  return { scenarioId, files, file };
}

// Raw upload body, capped. Runs after authentication and the scenario access
// check, so nothing is buffered for requests that would be refused.
const rawUpload = express.raw({ type: () => true, limit: MAX_FILE_BYTES });
function readUploadBody(req, res, next) {
  rawUpload(req, res, (err) => {
    if (!err) return next();
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Files can be up to 25 MB.' });
    }
    return res.status(400).json({ error: 'Could not read the uploaded file.' });
  });
}

// List a scenario's files (any signed-in user can view scenarios).
app.get('/api/scenarios/:id/files', authenticate, (req, res) => {
  const found = resolveScenarioFile(req, res);
  if (!found) return;
  if (isDraft(readScenario(found.scenarioId)) && !userCanEditScenario(getLiveUser(req), found.scenarioId)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  res.json(found.files.map(publicFile));
});

// Stream one file. The client fetches it with its bearer token and shows it
// through a blob URL, so the file is never reachable by a bare link.
app.get('/api/scenarios/:id/files/:fileId', authenticate, (req, res) => {
  const found = resolveScenarioFile(req, res);
  if (!found) return;
  if (isDraft(readScenario(found.scenarioId)) && !userCanEditScenario(getLiveUser(req), found.scenarioId)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  const blob = fileBlobPath(found.scenarioId, found.file);
  if (!fs.existsSync(blob)) {
    return res.status(404).json({ error: 'File content is missing.' });
  }
  res.setHeader('Content-Type', found.file.type);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(found.file.name)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.sendFile(blob);
});

// Upload one file. Body: the raw bytes. Header X-File-Name: URI-encoded name.
app.post('/api/scenarios/:id/files', authenticate, requireScenarioAccess, readUploadBody, (req, res) => {
  const found = resolveScenarioFile(req, res);
  if (!found) return;
  if (req.apiKey && !isDraft(readScenario(found.scenarioId))) {
    return res.status(403).json({ error: 'API keys can only attach files to draft scenarios.' });
  }
  const body = req.body;
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return res.status(400).json({ error: 'The uploaded file is empty.' });
  }
  const kind = FILE_TYPES.find(t => t.test(body));
  if (!kind) {
    return res.status(415).json({ error: 'Only PDF, PNG, JPEG, GIF and WebP files can be uploaded.' });
  }
  if (found.files.length >= MAX_FILES_PER_SCENARIO) {
    return res.status(409).json({ error: `A scenario can hold up to ${MAX_FILES_PER_SCENARIO} files.` });
  }

  let rawName = '';
  try { rawName = decodeURIComponent(req.get('X-File-Name') || ''); } catch { rawName = ''; }

  const file = {
    id: newFileId(),
    name: cleanFileName(rawName, kind.ext),
    type: kind.mime,
    ext: kind.ext,
    size: body.length,
    uploadedAt: new Date().toISOString(),
    uploadedBy: req.user.name || req.user.email
  };

  try {
    fs.mkdirSync(scenarioFilesDir(found.scenarioId), { recursive: true });
    fs.writeFileSync(fileBlobPath(found.scenarioId, file), body);
    writeManifest(found.scenarioId, [...found.files, file]);
    res.status(201).json(publicFile(file));
  } catch (err) {
    fs.rmSync(fileBlobPath(found.scenarioId, file), { force: true });
    res.status(500).json({ error: 'Failed to save file: ' + err.message });
  }
});

// Rename. The extension is kept to match the file's real type.
app.patch('/api/scenarios/:id/files/:fileId', authenticate, requireScenarioAccess, (req, res) => {
  const found = resolveScenarioFile(req, res);
  if (!found) return;
  const requested = typeof req.body.name === 'string' ? req.body.name : '';
  if (!requested.trim()) {
    return res.status(400).json({ error: 'Enter a file name.' });
  }
  found.file.name = cleanFileName(requested, found.file.ext);
  try {
    writeManifest(found.scenarioId, found.files);
    res.json(publicFile(found.file));
  } catch (err) {
    res.status(500).json({ error: 'Failed to rename file: ' + err.message });
  }
});

// Delete permanently.
app.delete('/api/scenarios/:id/files/:fileId', authenticate, requireScenarioAccess, (req, res) => {
  const found = resolveScenarioFile(req, res);
  if (!found) return;
  try {
    writeManifest(found.scenarioId, found.files.filter(f => f.id !== found.file.id));
    fs.rmSync(fileBlobPath(found.scenarioId, found.file), { force: true });
    audit.record('file.delete', req, { target: { scenarioId: found.scenarioId, fileId: found.file.id }, details: { name: found.file.name } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete file: ' + err.message });
  }
});

// Copy or move a file to another scenario (copy may also target the same
// scenario, which duplicates it). Copying needs edit rights on the
// destination; moving needs them on both ends.
app.post('/api/scenarios/:id/files/:fileId/transfer', authenticate, (req, res) => {
  const found = resolveScenarioFile(req, res);
  if (!found) return;
  const mode = req.body.mode;
  const targetId = req.body.targetScenarioId;
  if (mode !== 'copy' && mode !== 'move') {
    return res.status(400).json({ error: 'Mode must be "copy" or "move".' });
  }
  if (!isValidId(targetId) || !scenarioExists(targetId)) {
    return res.status(404).json({ error: 'Destination scenario not found.' });
  }
  if (mode === 'move' && targetId === found.scenarioId) {
    return res.status(400).json({ error: 'The file is already in this scenario.' });
  }

  const liveUser = getLiveUser(req);
  if (!userCanEditScenario(liveUser, targetId) ||
      (mode === 'move' && !userCanEditScenario(liveUser, found.scenarioId))) {
    return res.status(403).json({ error: 'Forbidden. You can only change files in scenarios you can edit.' });
  }

  const targetFiles = targetId === found.scenarioId ? found.files : readManifest(targetId);
  if (targetFiles.length >= MAX_FILES_PER_SCENARIO) {
    return res.status(409).json({ error: `A scenario can hold up to ${MAX_FILES_PER_SCENARIO} files.` });
  }

  const source = found.file;
  const sourceBlob = fileBlobPath(found.scenarioId, source);
  if (!fs.existsSync(sourceBlob)) {
    return res.status(404).json({ error: 'File content is missing.' });
  }

  // A duplicate in the same scenario gets "(copy)" so the two are told apart.
  const copyName = targetId === found.scenarioId
    ? cleanFileName(source.name.replace(/(\.[^.]+)$/, ' (copy)$1'), source.ext)
    : source.name;
  const copied = { ...source, id: newFileId(), name: copyName };

  try {
    fs.mkdirSync(scenarioFilesDir(targetId), { recursive: true });
    fs.copyFileSync(sourceBlob, fileBlobPath(targetId, copied));
    writeManifest(targetId, [...targetFiles, copied]);
    if (mode === 'move') {
      writeManifest(found.scenarioId, found.files.filter(f => f.id !== source.id));
      fs.rmSync(sourceBlob, { force: true });
    }
    res.status(201).json({ file: publicFile(copied), targetScenarioId: targetId, mode });
  } catch (err) {
    fs.rmSync(fileBlobPath(targetId, copied), { force: true });
    res.status(500).json({ error: `Failed to ${mode} file: ` + err.message });
  }
});


// --- MANIKIN EXPORT AND IMPORT ---
// Scenarios export as files the manikin software runs: for Laerdal, LLEAP
// theme files (.thx) for Manual mode. One scenario downloads as its .thx;
// several download as one ZIP of .thx files with a manifest.csv. Anyone who
// can view a scenario can export it. Importing a .thx creates a draft.

const lleap = require('./exporters/laerdal-lleap');
const { ZipWriter } = require('./exporters/zip');
const MAX_BULK_EXPORT = 200;
// The bulk export streams one theme at a time, so memory stays at about one
// theme whatever this is; the cap bounds download size and build time.
// Override with SIMHUB_MAX_BULK_EXPORT_MB.
const MAX_BULK_BYTES = (Number(process.env.SIMHUB_MAX_BULK_EXPORT_MB) > 0 ? Number(process.env.SIMHUB_MAX_BULK_EXPORT_MB) : 500) * 1024 * 1024;
const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

// The scenario's attached files with their content, for the Labs folder.
function scenarioAttachments(scenarioId) {
  return readManifest(scenarioId)
    .map(file => {
      const blob = fileBlobPath(scenarioId, file);
      return fs.existsSync(blob) ? { name: file.name, type: file.type, data: fs.readFileSync(blob) } : null;
    })
    .filter(Boolean);
}

function exportMeta(req, scenario, seq) {
  return {
    exportedAt: new Date(),
    exportedBy: req.user.name || req.user.email,
    versionLabel: versionLabel(scenario),
    frozen: seq !== undefined && seq !== '' && seq !== 'current'
  };
}

function attachmentHeader(name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

app.get('/api/scenarios/:id/export/lleap', authenticate, (req, res) => {
  const seq = req.query.version;
  const scenario = resolveScenarioVersion(req, res, seq);
  if (!scenario) return;
  try {
    const theme = lleap.buildTheme(scenario, scenarioAttachments(scenario.id), exportMeta(req, scenario, seq));
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', attachmentHeader(theme.fileName));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Export-Warnings', String(theme.problems.length + (theme.skippedFiles.length ? 1 : 0)));
    audit.record('export.lleap', req, { target: { scenarioIds: [scenario.id] }, details: { version: seq || 'current', bytes: theme.buffer.length } });
    res.send(theme.buffer);
  } catch (err) {
    if (err.problems) return res.status(409).json({ error: err.message, problems: err.problems });
    res.status(500).json({ error: 'Failed to build the theme: ' + err.message });
  }
});

const csvCell = (v) => {
  const s = String(v ?? '');
  // Neutralise spreadsheet formulas; quote everything.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

// Total size of the files a theme would carry in its Labs folder.
function labFileBytes(scenarioId) {
  let total = 0;
  for (const file of readManifest(scenarioId)) {
    if (!lleap.LAB_TYPES.includes(file.type)) continue;
    try { total += fs.statSync(fileBlobPath(scenarioId, file)).size; } catch { /* missing blob: not exported */ }
  }
  return total;
}

// Write a chunk, waiting for the client to catch up when the socket's buffer
// is full. Resolves false if the client has gone away.
function writeChunk(res, chunk) {
  if (res.destroyed) return Promise.resolve(false);
  if (res.write(chunk)) return Promise.resolve(true);
  return new Promise(resolve => {
    const done = (ok) => { res.off('drain', onDrain); res.off('close', onClose); resolve(ok); };
    const onDrain = () => done(true);
    const onClose = () => done(false);
    res.on('drain', onDrain);
    res.on('close', onClose);
  });
}

// Body: { scenarioIds: [id], versions?: { [id]: seq } }. Scenarios that can't
// be exported are listed in the manifest, not silently dropped.
//
// Two passes so memory stays at about one theme: the first resolves each
// scenario, checks it can export and estimates its size from the files on
// disk (refusing an oversized export before anything is sent); the second
// builds each theme, streams it into the ZIP and lets it go.
app.post('/api/export/lleap', authenticate, async (req, res) => {
  const ids = Array.isArray(req.body?.scenarioIds) ? [...new Set(req.body.scenarioIds.map(String))] : [];
  const versions = req.body?.versions && typeof req.body.versions === 'object' ? req.body.versions : {};
  if (!ids.length) return res.status(400).json({ error: 'Choose at least one scenario to export.' });
  if (ids.length > MAX_BULK_EXPORT) return res.status(400).json({ error: `Export up to ${MAX_BULK_EXPORT} scenarios at a time.` });

  const liveUser = getLiveUser(req);
  const rows = [['File', 'Code', 'Title', 'Version', 'Phases', 'Exported', 'Notes']];
  const ready = [];
  let estimate = 0;
  for (const id of ids) {
    const live = readScenario(id);
    if (!live || (isDraft(live) && !userCanEditScenario(liveUser, id))) {
      rows.push(['', '', '', '', '', 'No', `Scenario ${id} was not found.`]);
      continue;
    }
    const seq = versions[id];
    const snap = seq !== undefined && seq !== 'current' ? readSnapshot(id, seq) : null;
    if (seq !== undefined && seq !== 'current' && !snap) {
      rows.push(['', live.code, live.title, '', '', 'No', 'That version was not found.']);
      continue;
    }
    const scenario = snap ? { ...snap.scenario, id } : live;
    const errors = lleap.exportProblems(scenario).filter(p => p.level === 'error');
    if (errors.length) {
      rows.push(['', scenario.code, scenario.title, versionLabel(scenario), (scenario.progression || []).length, 'No', errors.map(p => p.message).join(' ')]);
      continue;
    }
    estimate += lleap.estimateThemeBytes(scenario, labFileBytes(id));
    ready.push({ id, seq, scenario, row: rows.push(null) - 1 });
  }
  if (!ready.length) {
    return res.status(409).json({ error: 'None of the chosen scenarios could be exported.', rows: rows.slice(1) });
  }
  if (estimate > MAX_BULK_BYTES) {
    const mb = (n) => Math.ceil(n / (1024 * 1024));
    return res.status(413).json({ error: `The export would be about ${mb(estimate)} MB, over the ${mb(MAX_BULK_BYTES)} MB limit. Export fewer scenarios at a time.` });
  }

  const now = new Date();
  const stamp = todayIso();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', attachmentHeader(`SimHub LLEAP themes ${stamp}.zip`));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Export-Count', String(ready.length));
  res.setHeader('X-Export-Skipped', String(ids.length - ready.length));

  const zip = new ZipWriter();
  const used = new Set();
  let exported = 0;
  let total = 0;
  try {
    for (const item of ready) {
      const { id, seq, scenario } = item;
      let parts;
      try {
        const theme = lleap.buildTheme(scenario, scenarioAttachments(id), { ...exportMeta(req, scenario, seq), exportedAt: now });
        let name = theme.fileName;
        for (let n = 2; used.has(name.toLowerCase()); n++) name = theme.fileName.replace(/\.thx$/, ` (${n}).thx`);
        used.add(name.toLowerCase());
        parts = zip.add({ name, data: theme.buffer, date: now, store: true });
        total += theme.buffer.length;
        exported++;
        const notes = theme.problems.map(p => p.message);
        if (theme.skippedFiles.length) notes.push(`Not included (LLEAP shows only PDF, PNG and JPEG): ${theme.skippedFiles.join(', ')}`);
        rows[item.row] = [name, scenario.code, scenario.title, versionLabel(scenario), (scenario.progression || []).length, 'Yes', notes.join(' ')];
      } catch (err) {
        // Checked in the first pass, so only something unexpected lands here;
        // the manifest (written last) records it.
        rows[item.row] = ['', scenario.code, scenario.title, versionLabel(scenario), (scenario.progression || []).length, 'No', (err.problems || [{ message: err.message }]).filter(p => p.level !== 'warning').map(p => p.message).join(' ')];
        continue;
      }
      for (const part of parts) if (!await writeChunk(res, part)) return;
    }
    // UTF-8 BOM so Excel reads names with accents correctly.
    const manifest = '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
    for (const part of [...zip.add({ name: 'manifest.csv', data: manifest, date: now }), ...zip.finish()]) {
      if (!await writeChunk(res, part)) return;
    }
    res.end();
    audit.record('export.lleap_bulk', req, { target: { scenarioIds: ids }, details: { exported, bytes: total } });
  } catch (err) {
    // Headers (and maybe part of the ZIP) are already sent; cut the download
    // short so the client sees a failure rather than a truncated ZIP.
    console.error('LLEAP bulk export failed:', err);
    res.destroy(err);
  }
});

const rawImport = express.raw({ type: () => true, limit: MAX_IMPORT_BYTES });

// Body: the .thx bytes. Headers: X-File-Name (URI-encoded), and
// X-Programme-Id for the programme the draft is meant for (required for
// Editors). The new scenario is always a draft.
app.post('/api/import/lleap', authenticate, (req, res, next) => {
  const liveUser = getLiveUser(req);
  if (!liveUser || (liveUser.role !== 'Admin' && liveUser.role !== 'Editor')) {
    return res.status(403).json({ error: 'Forbidden. You do not have permission to create scenarios.' });
  }
  const programmeId = String(req.get('X-Programme-Id') || '');
  if (liveUser.role === 'Editor' && !editorProgrammeIds(liveUser).includes(programmeId)) {
    return res.status(403).json({ error: 'Select one of your allocated programmes for the imported scenario.' });
  }
  if (programmeId && !existingProgrammeIds().has(programmeId)) {
    return res.status(404).json({ error: 'Programme not found.' });
  }
  rawImport(req, res, (err) => {
    if (err) {
      return res.status(err.type === 'entity.too.large' ? 413 : 400).json({ error: err.type === 'entity.too.large' ? 'Theme files can be up to 200 MB.' : 'Could not read the uploaded file.' });
    }
    next();
  });
}, (req, res) => {
  let fileName = '';
  try { fileName = decodeURIComponent(req.get('X-File-Name') || ''); } catch { fileName = ''; }
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'The uploaded file is empty.' });

  let imported;
  try {
    imported = lleap.importTheme(req.body, fileName || 'Imported theme.thx');
  } catch (err) {
    return res.status(422).json({ error: err.message });
  }
  const { scenario, attachments, notes } = imported;
  const errors = checkScenario(scenario);
  if (errors.length) return validationFailure(res, errors);
  scenario.versionHistory = [{ version: scenario.version, date: todayIso(), author: req.user.name || req.user.email, change: `Imported from LLEAP theme “${fileName || 'theme'}”.` }];
  commitImportedScenario(req, res, {
    scenario, attachments, notes,
    programmeId: String(req.get('X-Programme-Id') || '') || null,
    fileName, auditEvent: 'import.lleap'
  });
});

// Save an imported scenario as a draft with its attached files, answering the
// request. Shared by the LLEAP and iRIS imports. `attachments` are
// { name, data: Buffer }; files SimHub doesn't store are noted, not saved.
function commitImportedScenario(req, res, { scenario, attachments, notes, programmeId, fileName, auditEvent, extraDetails = {} }) {
  scenario.id = `scenario_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  scenario.review = { ...editorDraftReview(req.user, programmeId), createdVia: 'import', importedFrom: String(fileName || '').slice(0, 200) };
  scenario.createdAt = new Date().toISOString();

  const files = [];
  for (const a of attachments || []) {
    const kind = FILE_TYPES.find(t => t.test(a.data));
    if (!kind) { notes.push(`“${a.name}” wasn't imported: SimHub stores PDF, PNG, JPEG, GIF and WebP files only.`); continue; }
    if (a.data.length > MAX_FILE_BYTES) { notes.push(`“${a.name}” wasn't imported: files can be up to 25 MB.`); continue; }
    if (files.length >= MAX_FILES_PER_SCENARIO) { notes.push(`Only the first ${MAX_FILES_PER_SCENARIO} files were imported.`); break; }
    files.push({
      file: { id: newFileId(), name: cleanFileName(a.name, kind.ext), type: kind.mime, ext: kind.ext, size: a.data.length, uploadedAt: new Date().toISOString(), uploadedBy: req.user.name || req.user.email },
      data: a.data
    });
  }

  try {
    if (files.length) {
      fs.mkdirSync(scenarioFilesDir(scenario.id), { recursive: true });
      files.forEach(f => fs.writeFileSync(fileBlobPath(scenario.id, f.file), f.data));
      writeManifest(scenario.id, files.map(f => f.file));
    }
    writeScenarioFile(path.join(SCENARIOS_DIR, `${scenario.id}.json`), scenario);
    audit.record(auditEvent, req, { target: { scenarioId: scenario.id, code: scenario.code }, details: { files: files.length, ...extraDetails } });
    res.status(201).json({ scenario: { id: scenario.id, code: scenario.code, title: scenario.title }, files: files.length, notes });
  } catch (err) {
    fs.rmSync(scenarioFilesDir(scenario.id), { recursive: true, force: true });
    res.status(500).json({ error: 'Failed to save the imported scenario: ' + err.message });
  }
}

// --- IMPORT FROM iRIS ---
// Admin only. The browser reads each iRIS briefing PDF with pdf.js and sends
// its text as pages of lines (see importers/iris.js); the parser maps it to a
// scenario. /parse is the dry run behind the review table; the import itself
// saves a draft, intended for the chosen programme, with the PDF attached.

const iris = require('./importers/iris');
const MAX_IRIS_PAGES = 400;

// Bound what the parser is given: so many pages, lines, parts and characters.
function cleanIrisPages(pages) {
  if (!Array.isArray(pages) || !pages.length || pages.length > MAX_IRIS_PAGES) return null;
  return pages.map(page => (Array.isArray(page) ? page : []).slice(0, 3000).map(l => {
    if (typeof l === 'string') return l.slice(0, 4000);
    if (!l || typeof l !== 'object') return '';
    return {
      text: String(l.text || '').slice(0, 4000),
      parts: Array.isArray(l.parts) ? l.parts.slice(0, 300).map(q => ({ x: Number(q && q.x) || 0, text: String(q && q.text || '').slice(0, 1000) })) : null
    };
  }));
}

// Every live scenario's code (upper-cased) with its id and title.
function existingScenarioCodes() {
  const map = new Map();
  for (const data of allScenarios()) {
    if (data.code) map.set(String(data.code).toUpperCase(), { id: data.id, code: data.code, title: data.title || '' });
  }
  return map;
}

function uniqueScenarioCode(base, taken) {
  const root = String(base || 'IRIS-SCEN').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40) || 'IRIS-SCEN';
  let code = root, n = 2;
  while (taken.has(code)) code = `${root}-${n++}`;
  return code;
}

function irisPreview(scenario, parsed) {
  const count = (a) => (Array.isArray(a) ? a.length : 0);
  return {
    title: scenario.title,
    authors: scenario.authors,
    created: parsed.meta.created,
    patient: scenario.patientInfo.demographics.name,
    targetLearners: scenario.overview.targetLearners,
    duration: scenario.overview.duration,
    debriefDuration: scenario.overview.debriefDuration,
    phases: scenario.progression.map(p => ({ name: p.phaseName, vitals: p.vitals })),
    counts: {
      technical: count(scenario.learningOutcomes.technical),
      nonTechnical: count(scenario.learningOutcomes.nonTechnical),
      handover: count(scenario.handover),
      facilitators: count(scenario.faculty.facilitators),
      roles: count(scenario.faculty.inScenarioRoles),
      equipment: count(scenario.environment.equipment),
      medications: count(scenario.environment.medications),
      debriefPoints: count(scenario.debrief.analysis)
    },
    missing: (rules.readiness(scenario).missing || []).map(m => ({ path: m.path, label: m.label }))
  };
}

function parseIrisRequest(req, res) {
  const pages = cleanIrisPages(req.body && req.body.pages);
  if (!pages) { res.status(400).json({ error: 'Send the briefing as pages of text lines.' }); return null; }
  const fileName = String(req.body && req.body.fileName || '').replace(/[\u0000-\u001f\u007f/\\]/g, '').slice(0, 200) || 'iRIS briefing.pdf';
  const parsed = iris.parseBriefing({ fileName, pages });
  if (!parsed.scenario) { res.status(422).json({ error: parsed.notes[0] || 'This PDF could not be read as an iRIS briefing.', notes: parsed.notes }); return null; }
  return { parsed, fileName };
}

app.post('/api/import/iris/parse', authenticate, requireAdmin, (req, res) => {
  const got = parseIrisRequest(req, res);
  if (!got) return;
  const { parsed, fileName } = got;
  const codes = existingScenarioCodes();
  const code = uniqueScenarioCode(parsed.scenario.code, codes);
  const title = String(parsed.scenario.title || '').trim().toLowerCase();
  const duplicateOf = title ? [...codes.values()].find(x => String(x.title).trim().toLowerCase() === title) || null : null;
  const errors = checkScenario({ ...parsed.scenario, code });
  res.json({ fileName, code, suggestedCode: code, preview: irisPreview(parsed.scenario, parsed), notes: parsed.notes, duplicateOf, errors });
});

app.post('/api/import/iris', authenticate, requireAdmin, (req, res) => {
  const got = parseIrisRequest(req, res);
  if (!got) return;
  const { parsed, fileName } = got;
  const { scenario, notes } = parsed;

  const programmeId = String(req.body.programmeId || '') || null;
  if (programmeId && !existingProgrammeIds().has(programmeId)) return res.status(404).json({ error: 'Programme not found.' });

  const codes = existingScenarioCodes();
  const wanted = String(req.body.code || '').trim();
  if (wanted) {
    if (codes.has(wanted.toUpperCase())) return res.status(409).json({ error: `The code ${wanted} is already used by “${codes.get(wanted.toUpperCase()).title}”. Choose another.`, field: 'code' });
    scenario.code = wanted.slice(0, 500);
  } else {
    scenario.code = uniqueScenarioCode(scenario.code, codes);
  }
  const author = req.user.name || req.user.email;
  scenario.versionHistory = (scenario.versionHistory || []).map(v => (v.author ? v : { ...v, author }));

  const errors = checkScenario(scenario);
  if (errors.length) return validationFailure(res, errors);

  const attachments = [];
  if (typeof req.body.pdf === 'string' && req.body.pdf) {
    let data;
    try { data = Buffer.from(req.body.pdf, 'base64'); } catch { data = null; }
    if (!data || !data.length) return res.status(400).json({ error: 'The PDF could not be read.' });
    attachments.push({ name: fileName, data });
  }
  commitImportedScenario(req, res, { scenario, attachments, notes, programmeId, fileName, auditEvent: 'import.iris', extraDetails: { pages: req.body.pages.length } });
});

// --- PROGRAMME CATEGORIES ---
// Admin-managed groups for programmes, shown as coloured tabs on the
// programmes page. Stored in order; each has a name and a colour key from a
// fixed palette (the colours themselves are design tokens). A programme
// belongs to at most one category through `categoryId`.

const CATEGORIES_FILE = path.join(DATA_DIR, 'categories.json');
const CATEGORY_COLOURS = ['blue', 'green', 'orange', 'purple', 'pink', 'cyan', 'amber', 'red'];
const MAX_CATEGORIES = 30;

function loadCategories() {
  if (!fs.existsSync(CATEGORIES_FILE)) return [];
  const data = readJsonSafe(CATEGORIES_FILE);
  return Array.isArray(data) ? data.filter(c => c && isValidId(c.id) && c.name) : [];
}
let CATEGORIES = loadCategories();

function saveCategories() {
  writeJsonAtomic(CATEGORIES_FILE, CATEGORIES);
}

function cleanCategoryName(raw) {
  return String(raw || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

// The first palette colour not yet used (cycling once all are taken).
function nextCategoryColour() {
  const used = CATEGORIES.map(c => c.color);
  return CATEGORY_COLOURS.find(c => !used.includes(c)) || CATEGORY_COLOURS[CATEGORIES.length % CATEGORY_COLOURS.length];
}

// Check a programme's categoryId: '' or null clears it; anything else must
// name an existing category. Returns an error message, or null.
function normaliseProgrammeCategory(prog) {
  if (prog.categoryId === undefined) return null;
  if (prog.categoryId === null || prog.categoryId === '') {
    delete prog.categoryId;
    return null;
  }
  return CATEGORIES.some(c => c.id === prog.categoryId) ? null : 'Category not found.';
}

app.get('/api/categories', authenticate, (req, res) => {
  res.json(CATEGORIES);
});

app.post('/api/categories', authenticate, requireAdmin, (req, res) => {
  const name = cleanCategoryName(req.body.name);
  if (!name) {
    return res.status(400).json({ error: 'Give the category a name.' });
  }
  if (CATEGORIES.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    return res.status(409).json({ error: `There is already a category called "${name}".` });
  }
  if (CATEGORIES.length >= MAX_CATEGORIES) {
    return res.status(409).json({ error: `There can be at most ${MAX_CATEGORIES} categories.` });
  }
  const color = req.body.color === undefined ? nextCategoryColour() : req.body.color;
  if (!CATEGORY_COLOURS.includes(color)) {
    return res.status(400).json({ error: `Colour must be one of: ${CATEGORY_COLOURS.join(', ')}.` });
  }
  const category = { id: `cat_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`, name, color };
  try {
    CATEGORIES.push(category);
    saveCategories();
    res.status(201).json(category);
  } catch (err) {
    CATEGORIES = CATEGORIES.filter(c => c.id !== category.id);
    res.status(500).json({ error: 'Failed to create category: ' + err.message });
  }
});

// Set the order of all categories at once: `ids` must list every category.
app.post('/api/categories/reorder', authenticate, requireAdmin, (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(String) : [];
  const current = CATEGORIES.map(c => c.id);
  if (ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every(id => current.includes(id))) {
    return res.status(400).json({ error: 'Provide every category id exactly once.' });
  }
  CATEGORIES = ids.map(id => CATEGORIES.find(c => c.id === id));
  try {
    saveCategories();
    res.json(CATEGORIES);
  } catch (err) {
    res.status(500).json({ error: 'Failed to reorder categories: ' + err.message });
  }
});

// Rename or recolour.
app.put('/api/categories/:id', authenticate, requireAdmin, (req, res) => {
  const category = CATEGORIES.find(c => c.id === req.params.id);
  if (!category) {
    return res.status(404).json({ error: 'Category not found.' });
  }
  const updated = { ...category };
  if (req.body.name !== undefined) {
    updated.name = cleanCategoryName(req.body.name);
    if (!updated.name) return res.status(400).json({ error: 'Give the category a name.' });
    if (CATEGORIES.some(c => c.id !== category.id && c.name.toLowerCase() === updated.name.toLowerCase())) {
      return res.status(409).json({ error: `There is already a category called "${updated.name}".` });
    }
  }
  if (req.body.color !== undefined) {
    if (!CATEGORY_COLOURS.includes(req.body.color)) {
      return res.status(400).json({ error: `Colour must be one of: ${CATEGORY_COLOURS.join(', ')}.` });
    }
    updated.color = req.body.color;
  }
  try {
    Object.assign(category, updated);
    saveCategories();
    res.json(category);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update category: ' + err.message });
  }
});

// Delete a category. Its programmes are kept and become uncategorised.
app.delete('/api/categories/:id', authenticate, requireAdmin, (req, res) => {
  const id = req.params.id;
  if (!CATEGORIES.some(c => c.id === id)) {
    return res.status(404).json({ error: 'Category not found.' });
  }
  try {
    CATEGORIES = CATEGORIES.filter(c => c.id !== id);
    saveCategories();
    let cleared = 0;
    eachProgramme((prog, pPath) => {
      if (prog.categoryId === id) {
        delete prog.categoryId;
        writeJsonAtomic(pPath, prog);
        cleared++;
      }
    });
    audit.record('category.delete', req, { target: { categoryId: id }, details: { programmesUncategorised: cleared } });
    res.json({ success: true, programmesUncategorised: cleared });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete category: ' + err.message });
  }
});


// --- SESSION CHECKLISTS ---
// Prompting questions for faculty on the day (lib/checklists.js). Everyone
// signed in can read them; Admins edit them. Until an Admin saves a change
// the built-in defaults are served and nothing is written.

const checklistLib = require('./lib/checklists');
const CHECKLISTS_FILE = path.join(DATA_DIR, 'checklists.json');

function loadChecklists() {
  if (fs.existsSync(CHECKLISTS_FILE)) {
    const saved = readJsonSafe(CHECKLISTS_FILE);
    const { value } = checklistLib.normaliseChecklists(saved);
    if (value) return { ...value, updatedAt: saved.updatedAt || null, updatedBy: saved.updatedBy || null, custom: true };
  }
  return { ...checklistLib.defaultChecklists(), updatedAt: null, updatedBy: null, custom: false };
}

app.get('/api/checklists', authenticate, (req, res) => {
  res.json(loadChecklists());
});

// Replace the checklists. `baseUpdatedAt` is the version the editor started
// from: if someone else saved since, the save is refused rather than lost.
app.put('/api/checklists', authenticate, requireAdmin, (req, res) => {
  const current = loadChecklists();
  if ((req.body.baseUpdatedAt || null) !== current.updatedAt) {
    return res.status(409).json({ error: 'Someone else changed the checklists while you were editing. Reload to see their version.', conflict: true });
  }
  const { value, error } = checklistLib.normaliseChecklists(req.body);
  if (error) return res.status(400).json({ error });
  const saved = { ...value, updatedAt: new Date().toISOString(), updatedBy: req.user.name || req.user.email };
  try {
    writeJsonAtomic(CHECKLISTS_FILE, saved);
    const questions = value.lists.reduce((n, l) => n + l.groups.reduce((m, g) => m + g.items.length, 0), 0);
    audit.record('checklists.update', req, { details: { lists: value.lists.length, questions } });
    res.json({ ...saved, custom: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save the checklists: ' + err.message });
  }
});

// Go back to the original wording.
app.delete('/api/checklists', authenticate, requireAdmin, (req, res) => {
  try {
    if (fs.existsSync(CHECKLISTS_FILE)) fs.unlinkSync(CHECKLISTS_FILE);
    audit.record('checklists.reset', req, {});
    res.json(loadChecklists());
  } catch (err) {
    res.status(500).json({ error: 'Failed to restore the checklists: ' + err.message });
  }
});

// --- PROGRAMMES ENDPOINTS ---

// List programmes
app.get('/api/programmes', authenticate, (req, res) => {
  try {
    const programmes = [];
    eachProgramme(p => programmes.push(p));
    res.json(programmes);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve programmes: ' + err.message });
  }
});

// Create programme
app.post('/api/programmes', authenticate, requireAdmin, (req, res) => {
  const prog = req.body;
  if (!prog.name) {
    return res.status(400).json({ error: 'Programme name is required.' });
  }

  if (!prog.id) {
    prog.id = `prog_${Date.now()}`;
  } else if (!isValidId(prog.id)) {
    return res.status(400).json({ error: 'Invalid programme id.' });
  }
  if (!prog.scenarioIds) {
    prog.scenarioIds = [];
  }
  if (Array.isArray(prog.scenarioIds) && draftIdsAmong(prog.scenarioIds.filter(isValidId)).length) {
    return res.status(409).json({ error: 'Drafts must be approved before they can join a programme.' });
  }
  const categoryError = normaliseProgrammeCategory(prog);
  if (categoryError) return res.status(400).json({ error: categoryError });

  const filePath = path.join(PROGRAMMES_DIR, `${prog.id}.json`);
  // Creating never silently replaces a programme (and its scenario list).
  // Scripts that rebuild fixed programmes, like the test suites, opt in with
  // ?replace=true; everyone else edits with PUT.
  const replace = req.query.replace === 'true' || req.query.replace === '1';
  if (fs.existsSync(filePath) && !replace) {
    return res.status(409).json({ error: 'A programme with that id already exists.' });
  }

  try {
    writeJsonAtomic(filePath, prog);
    res.status(201).json(prog);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create programme: ' + err.message });
  }
});

// Update programme
app.put('/api/programmes/:id', authenticate, requireAdmin, (req, res) => {
  const progId = req.params.id;
  if (!isValidId(progId)) {
    return res.status(400).json({ error: 'Invalid programme id.' });
  }
  const prog = req.body;
  const filePath = path.join(PROGRAMMES_DIR, `${progId}.json`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Programme not found' });
  }

  prog.id = progId; // Ensure ID matches
  if (Array.isArray(prog.scenarioIds) && draftIdsAmong(prog.scenarioIds.filter(isValidId)).length) {
    return res.status(409).json({ error: 'Drafts must be approved before they can join a programme.' });
  }
  const categoryError = normaliseProgrammeCategory(prog);
  if (categoryError) return res.status(400).json({ error: categoryError });

  try {
    writeJsonAtomic(filePath, prog);
    res.json(prog);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update programme: ' + err.message });
  }
});

// Change which programmes scenarios belong to, in one request (the planner's
// drag, menu and matrix actions all come through here).
//   add / copy: put scenarioIds into `to` (at `index`, else the end)
//   remove:     take scenarioIds out of `from`
//   move:       out of `from`, into `to` at `index`; from === to reorders
// Scenarios already in `to` are left where they are, unless reordering.
const MEMBERSHIP_ACTIONS = ['add', 'copy', 'remove', 'move'];
app.post('/api/programmes/membership', authenticate, requireAdmin, (req, res) => {
  const { action, from, to } = req.body;
  const scenarioIds = Array.isArray(req.body.scenarioIds) ? [...new Set(req.body.scenarioIds.map(String))] : [];
  if (!MEMBERSHIP_ACTIONS.includes(action)) {
    return res.status(400).json({ error: `Action must be one of: ${MEMBERSHIP_ACTIONS.join(', ')}.` });
  }
  if (scenarioIds.length === 0 || scenarioIds.length > 500 || !scenarioIds.every(isValidId)) {
    return res.status(400).json({ error: 'Provide between 1 and 500 valid scenario ids.' });
  }
  const missing = scenarioIds.filter(id => !fs.existsSync(path.join(SCENARIOS_DIR, `${id}.json`)));
  if (missing.length) {
    return res.status(404).json({ error: `Scenario not found: ${missing.join(', ')}` });
  }

  const drafts = action === 'remove' ? [] : draftIdsAmong(scenarioIds);
  if (drafts.length) {
    return res.status(409).json({ error: 'Drafts must be approved before they can join a programme.', drafts });
  }

  const needsFrom = action === 'remove' || action === 'move';
  const needsTo = action !== 'remove';
  const load = (id) => {
    if (!isValidId(id)) return null;
    const p = path.join(PROGRAMMES_DIR, `${id}.json`);
    const prog = fs.existsSync(p) ? readJsonSafe(p) : null;
    if (prog && !Array.isArray(prog.scenarioIds)) prog.scenarioIds = [];
    return prog ? { prog, path: p } : null;
  };
  const source = needsFrom ? load(from) : null;
  const target = needsTo ? (to === from && source ? source : load(to)) : null;
  if ((needsFrom && !source) || (needsTo && !target)) {
    return res.status(404).json({ error: 'Programme not found' });
  }

  if (source) {
    source.prog.scenarioIds = source.prog.scenarioIds.filter(id => !scenarioIds.includes(id));
  }
  if (target) {
    const reorder = action === 'move' && target === source;
    const incoming = scenarioIds.filter(id => reorder || !target.prog.scenarioIds.includes(id));
    const list = target.prog.scenarioIds.filter(id => !incoming.includes(id));
    const at = Number.isInteger(req.body.index) ? Math.max(0, Math.min(req.body.index, list.length)) : list.length;
    list.splice(at, 0, ...incoming);
    target.prog.scenarioIds = list;
  }

  try {
    const changed = [source, target].filter((t, i, all) => t && all.indexOf(t) === i);
    changed.forEach(t => writeJsonAtomic(t.path, t.prog));
    res.json({ programmes: changed.map(t => t.prog) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update programmes: ' + err.message });
  }
});

// Delete programme
app.delete('/api/programmes/:id', authenticate, requireAdmin, (req, res) => {
  const progId = req.params.id;
  if (!isValidId(progId)) {
    return res.status(400).json({ error: 'Invalid programme id.' });
  }
  const filePath = path.join(PROGRAMMES_DIR, `${progId}.json`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Programme not found' });
  }

  try {
    const prog = readJsonSafe(filePath);
    fs.unlinkSync(filePath);
    // Drop the programme from Editors' allocations, so a programme created
    // later under the same id doesn't quietly hand them edit rights again.
    const unallocated = [];
    for (const u of Object.values(USERS)) {
      if (Array.isArray(u.programmeIds) && u.programmeIds.includes(progId)) {
        u.programmeIds = u.programmeIds.filter(id => id !== progId);
        unallocated.push(u.email);
      }
    }
    if (unallocated.length) {
      saveUsers();
      unallocated.forEach(email => updateSessionsFor(email.toLowerCase(), { programmeIds: USERS[email.toLowerCase()].programmeIds }));
    }
    audit.record('programme.delete', req, { target: { programmeId: progId, name: prog?.name || null }, details: unallocated.length ? { editorsUnallocated: unallocated } : null });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete programme: ' + err.message });
  }
});


// --- API KEY MANAGEMENT (Admins, signed in) ---

app.get('/api/api-keys', authenticate, requireAdmin, (req, res) => {
  res.json(API_KEYS.map(publicApiKey));
});

// Create a key for a user. The key itself is returned once and never again.
app.post('/api/api-keys', authenticate, requireAdmin, (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  const name = String(req.body.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
  if (!name) {
    return res.status(400).json({ error: 'Give the key a name that says where it is used, e.g. "Claude Desktop – Tom".' });
  }
  const owner = USERS[email];
  if (!owner) {
    return res.status(404).json({ error: 'User not found.' });
  }
  if (owner.disabled) {
    return res.status(400).json({ error: 'That account is disabled.' });
  }
  if (API_KEYS.filter(k => k.userEmail === email).length >= MAX_KEYS_PER_USER) {
    return res.status(409).json({ error: `A user can have at most ${MAX_KEYS_PER_USER} API keys. Revoke one first.` });
  }
  const key = API_KEY_PREFIX + crypto.randomBytes(24).toString('base64url');
  const record = {
    id: `key_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    name,
    userEmail: email,
    prefix: key.slice(0, 10),
    hash: hashApiKey(key),
    createdAt: new Date().toISOString(),
    createdBy: req.user.name || req.user.email,
    lastUsedAt: null
  };
  try {
    API_KEYS.push(record);
    saveApiKeys();
    audit.record('apikey.create', req, { target: { email, apiKeyId: record.id }, details: { name, prefix: record.prefix } });
    res.status(201).json({ ...publicApiKey(record), key });
  } catch (err) {
    API_KEYS = API_KEYS.filter(k => k.id !== record.id);
    res.status(500).json({ error: 'Failed to create API key: ' + err.message });
  }
});

app.delete('/api/api-keys/:id', authenticate, requireAdmin, (req, res) => {
  const revoked = API_KEYS.find(k => k.id === req.params.id);
  if (!revoked) {
    return res.status(404).json({ error: 'API key not found.' });
  }
  API_KEYS = API_KEYS.filter(k => k.id !== req.params.id);
  try {
    saveApiKeys();
    audit.record('apikey.revoke', req, { target: { email: revoked.userEmail, apiKeyId: revoked.id }, details: { name: revoked.name, prefix: revoked.prefix } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to revoke API key: ' + err.message });
  }
});


// --- USER ADMINISTRATION ENDPOINTS ---

// List all users
app.get('/api/users', authenticate, requireAdmin, (req, res) => {
  try {
    const usersList = Object.values(USERS).map(publicUser);
    res.json(usersList);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve users: ' + err.message });
  }
});

// Count of Admin accounts that can actually sign in. Disabled admins do
// not count towards the "at least one Admin must remain" guards.
function activeAdminCount() {
  return Object.values(USERS).filter(u => u.role === 'Admin' && !u.disabled).length;
}

// Create new user
app.post('/api/users', authenticate, requireAdmin, async (req, res) => {
  const { email, password, role, name } = req.body;
  if (!email || !password || !role || !name) {
    return res.status(400).json({ error: 'All fields (email, password, role, name) are required.' });
  }

  const normalizedEmail = String(email).toLowerCase().trim();
  if (!isValidEmail(normalizedEmail)) {
    return res.status(400).json({ error: 'Invalid email address format.' });
  }
  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Must be one of: ${VALID_ROLES.join(', ')}.` });
  }
  if (USERS[normalizedEmail]) {
    return res.status(400).json({ error: 'A user with this email already exists.' });
  }

  USERS[normalizedEmail] = {
    email: normalizedEmail,
    password: await hashPassword(password),
    role,
    name: String(name),
    createdAt: new Date().toISOString(),
    lastLogin: null,
    // Admin-provisioned passwords are provisional: the owner must set their
    // own at first sign-in before the account can do anything else.
    mustChangePassword: true,
    // Allocations only apply to Editors; ignored (empty) for other roles.
    programmeIds: role === 'Editor' ? sanitizeProgrammeIds(req.body.programmeIds) : []
  };

  try {
    saveUsers();
    audit.record('user.create', req, { target: { email: normalizedEmail }, details: { role, programmeIds: USERS[normalizedEmail].programmeIds } });
    res.status(201).json(publicUser(USERS[normalizedEmail]));
  } catch (err) {
    res.status(500).json({ error: 'Failed to save new user: ' + err.message });
  }
});

// Update user details
app.put('/api/users/:email', authenticate, requireAdmin, async (req, res) => {
  const targetEmail = req.params.email.toLowerCase().trim();
  const { password, role, name } = req.body;

  if (!USERS[targetEmail]) {
    return res.status(404).json({ error: 'User not found.' });
  }

  // Password is optional on update: a blank value keeps the existing one.
  if (!role || !name) {
    return res.status(400).json({ error: 'Role and name are required.' });
  }
  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Must be one of: ${VALID_ROLES.join(', ')}.` });
  }

  if (targetEmail === req.user.email.toLowerCase() && role !== 'Admin') {
    return res.status(400).json({ error: 'Demotion prevented. You cannot change your own role from Admin.' });
  }

  // Never allow the last active Admin account to be demoted.
  if (USERS[targetEmail].role === 'Admin' && !USERS[targetEmail].disabled &&
      role !== 'Admin' && activeAdminCount() <= 1) {
    return res.status(400).json({ error: 'Demotion prevented. At least one Admin account must remain.' });
  }

  const before = { role: USERS[targetEmail].role, name: USERS[targetEmail].name, programmeIds: editorProgrammeIds(USERS[targetEmail]) };
  USERS[targetEmail].name = String(name);
  USERS[targetEmail].role = role;
  // Re-derive allocations from the request; clear them entirely if the user is
  // no longer an Editor so stale grants can't linger.
  USERS[targetEmail].programmeIds = role === 'Editor' ? sanitizeProgrammeIds(req.body.programmeIds) : [];
  const isSelfUpdate = targetEmail === req.user.email.toLowerCase();
  if (password) {
    USERS[targetEmail].password = await hashPassword(password);
    delete USERS[targetEmail].publishedDefault;
    // An admin-reset password is provisional (the admin knows it), so the
    // owner must rotate it at next sign-in and any live sessions the old
    // password opened are revoked. Self-resets are a normal password change.
    if (!isSelfUpdate) {
      USERS[targetEmail].mustChangePassword = true;
      revokeSessionsFor(targetEmail);
    }
  }

  try {
    saveUsers();
    // Live sessions must reflect the change immediately (e.g. demotion or a
    // changed programme allocation gating scenario edits).
    updateSessionsFor(targetEmail, {
      name: USERS[targetEmail].name,
      role,
      programmeIds: USERS[targetEmail].programmeIds,
      mfaEnrolRequired: mfaRequiredFor(USERS[targetEmail]) && !mfaEnabled(USERS[targetEmail])
    });
    const after = { role, name: USERS[targetEmail].name, programmeIds: USERS[targetEmail].programmeIds };
    const changed = Object.keys(after).filter(k => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
    if (password) changed.push('password');
    if (changed.length) {
      audit.record(before.role !== role ? 'user.role_change' : 'user.update', req, {
        target: { email: targetEmail },
        details: { changed, before: Object.fromEntries(changed.filter(k => k in before).map(k => [k, before[k]])), after: Object.fromEntries(changed.filter(k => k in after).map(k => [k, after[k]])) }
      });
    }
    res.json(publicUser(USERS[targetEmail]));
  } catch (err) {
    res.status(500).json({ error: 'Failed to update user: ' + err.message });
  }
});

// Delete user
app.delete('/api/users/:email', authenticate, requireAdmin, (req, res) => {
  const targetEmail = req.params.email.toLowerCase().trim();

  if (!USERS[targetEmail]) {
    return res.status(404).json({ error: 'User not found.' });
  }

  if (targetEmail === req.user.email.toLowerCase()) {
    return res.status(400).json({ error: 'Self-deletion prevented. You cannot delete your own active account.' });
  }

  // Never allow the last active Admin account to be deleted.
  if (USERS[targetEmail].role === 'Admin' && !USERS[targetEmail].disabled && activeAdminCount() <= 1) {
    return res.status(400).json({ error: 'Deletion prevented. At least one Admin account must remain.' });
  }

  const deletedRole = USERS[targetEmail].role;
  delete USERS[targetEmail];

  try {
    saveUsers();
    revokeSessionsFor(targetEmail);
    revokeApiKeysFor(targetEmail);
    audit.record('user.delete', req, { target: { email: targetEmail }, details: { role: deletedRole } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete user: ' + err.message });
  }
});

// Turn off another user's two-step sign-in (lost phone and recovery codes).
// They sign in with their password alone, then re-enrol if policy requires.
app.post('/api/users/:email/mfa/reset', authenticate, requireAdmin, (req, res) => {
  const targetEmail = req.params.email.toLowerCase().trim();
  const user = USERS[targetEmail];
  if (!user) return res.status(404).json({ error: 'User not found.' });
  if (!mfaEnabled(user)) return res.status(400).json({ error: 'This account does not use two-step sign-in.' });
  delete user.mfa;
  saveUsers();
  revokeSessionsFor(targetEmail);
  audit.record('mfa.reset_by_admin', req, { target: { email: targetEmail } });
  res.json(publicUser(user));
});

// Generate a readable temporary password from an unambiguous alphabet.
function generateTempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(14);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

const BULK_LIMIT = 200;

// Bulk operations on existing users: set-role, delete, disable or enable.
// The whole batch is validated against the same guards as single-user
// operations (no self role-change/deletion/disable, at least one active
// Admin remains) before anything is written.
const BULK_ACTIONS = ['set-role', 'delete', 'disable', 'enable'];
app.post('/api/users/bulk', authenticate, requireAdmin, (req, res) => {
  const { action, emails, role } = req.body;

  if (!BULK_ACTIONS.includes(action)) {
    return res.status(400).json({ error: `Invalid action. Must be one of: ${BULK_ACTIONS.join(', ')}.` });
  }
  if (!Array.isArray(emails) || emails.length === 0 || emails.length > BULK_LIMIT) {
    return res.status(400).json({ error: `Provide between 1 and ${BULK_LIMIT} emails.` });
  }
  if (action === 'set-role' && !VALID_ROLES.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Must be one of: ${VALID_ROLES.join(', ')}.` });
  }

  const selfEmail = req.user.email.toLowerCase();
  const targets = [];
  const skipped = [];

  const SELF_SKIP_REASONS = {
    'delete': 'You cannot delete your own account.',
    'set-role': 'You cannot change your own role.',
    'disable': 'You cannot disable your own account.'
  };

  for (const raw of emails) {
    const email = String(raw).toLowerCase().trim();
    if (!USERS[email]) {
      skipped.push({ email, reason: 'User not found.' });
    } else if (email === selfEmail && SELF_SKIP_REASONS[action]) {
      skipped.push({ email, reason: SELF_SKIP_REASONS[action] });
    } else if (targets.includes(email)) {
      skipped.push({ email, reason: 'Duplicate entry.' });
    } else {
      targets.push(email);
    }
  }

  // Guard: simulate the batch and require at least one active Admin after.
  const adminsAfter = Object.values(USERS).filter(u => {
    const email = u.email.toLowerCase();
    if (targets.includes(email)) {
      if (action === 'delete' || action === 'disable') return false;
      if (action === 'enable') return u.role === 'Admin';
      return role === 'Admin' && !u.disabled;
    }
    return u.role === 'Admin' && !u.disabled;
  }).length;
  if (targets.length > 0 && adminsAfter < 1) {
    return res.status(400).json({ error: 'Operation prevented. At least one Admin account must remain.' });
  }

  try {
    targets.forEach(email => {
      if (action === 'delete') {
        delete USERS[email];
        revokeSessionsFor(email);
        revokeApiKeysFor(email);
      } else if (action === 'disable') {
        USERS[email].disabled = true;
        revokeSessionsFor(email);
      } else if (action === 'enable') {
        delete USERS[email].disabled;
      } else {
        USERS[email].role = role;
        // Bulk role changes can't carry per-user allocations; clear them when
        // the target is no longer an Editor so stale grants don't linger.
        if (role !== 'Editor') USERS[email].programmeIds = [];
        // As for a single-user edit: a new Admin under an "admins" MFA policy
        // must enrol before doing anything else.
        updateSessionsFor(email, {
          role,
          programmeIds: USERS[email].programmeIds || [],
          mfaEnrolRequired: mfaRequiredFor(USERS[email]) && !mfaEnabled(USERS[email])
        });
      }
    });
    if (targets.length > 0) {
      saveUsers();
      audit.record(`user.bulk_${action.replace('-', '_')}`, req, { target: { emails: targets }, details: action === 'set-role' ? { role } : null });
    }
    res.json({ success: true, processed: targets.length, skipped });
  } catch (err) {
    res.status(500).json({ error: 'Bulk operation failed: ' + err.message });
  }
});

// Bulk-create users. Rows without a password get a generated temporary
// password, echoed back exactly once in the response so the admin can
// distribute credentials; supplied passwords are never echoed.
app.post('/api/users/bulk-create', authenticate, requireAdmin, async (req, res) => {
  const { users } = req.body;

  if (!Array.isArray(users) || users.length === 0 || users.length > BULK_LIMIT) {
    return res.status(400).json({ error: `Provide between 1 and ${BULK_LIMIT} users.` });
  }

  const created = [];
  const skipped = [];
  const pendingEmails = new Set();

  try {
    for (const row of users) {
      const email = String(row.email || '').toLowerCase().trim();
      const name = String(row.name || '').trim();
      const role = row.role || 'Read-Only';

      if (!isValidEmail(email)) {
        skipped.push({ email: email || '(blank)', reason: 'Invalid email address format.' });
        continue;
      }
      if (USERS[email] || pendingEmails.has(email)) {
        skipped.push({ email, reason: 'A user with this email already exists.' });
        continue;
      }
      if (!name) {
        skipped.push({ email, reason: 'Name is required.' });
        continue;
      }
      if (!VALID_ROLES.includes(role)) {
        skipped.push({ email, reason: `Invalid role "${role}". Must be one of: ${VALID_ROLES.join(', ')}.` });
        continue;
      }

      const suppliedPassword = typeof row.password === 'string' && row.password.length > 0;
      const password = suppliedPassword ? row.password : generateTempPassword();

      USERS[email] = {
        email,
        password: await hashPassword(password),
        role,
        name,
        createdAt: new Date().toISOString(),
        lastLogin: null,
        // Whether generated or supplied, the password came from an admin,
        // so the owner must set their own at first sign-in.
        mustChangePassword: true,
        // Programme allocations can't be expressed in the paste format; an
        // admin assigns them afterwards via the edit modal.
        programmeIds: []
      };
      pendingEmails.add(email);
      created.push({ email, name, role, tempPassword: suppliedPassword ? null : password });
    }

    if (created.length > 0) {
      saveUsers();
      audit.record('user.bulk_create', req, { target: { emails: created.map(c => c.email) }, details: { roles: [...new Set(created.map(c => c.role))] } });
    }
    res.status(created.length > 0 ? 201 : 200).json({ success: true, created, skipped });
  } catch (err) {
    res.status(500).json({ error: 'Bulk create failed: ' + err.message });
  }
});


// --- RECYCLE BIN ENDPOINTS ---

// List deleted scenarios
app.get('/api/recycle-bin', authenticate, requireAdmin, (req, res) => {
  try {
    const files = fs.readdirSync(RECYCLE_BIN_DIR);
    const scenarios = files
      .filter(file => file.endsWith('.json'))
      .map(file => readJsonSafe(path.join(RECYCLE_BIN_DIR, file)))
      .filter(Boolean)
      .map(data => {
        return {
          id: data.id,
          code: data.code,
          title: data.title,
          deletedAt: data.deletedAt || new Date().toISOString(),
          summary: data.overview?.summary || '',
          authors: data.authors || ''
        };
      });
    res.json(scenarios);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve recycle bin: ' + err.message });
  }
});

// Restore scenario from recycle bin
app.post('/api/recycle-bin/:id/restore', authenticate, requireAdmin, (req, res) => {
  const scenarioId = req.params.id;
  if (!isValidId(scenarioId)) {
    return res.status(400).json({ error: 'Invalid scenario id.' });
  }
  const binPath = path.join(RECYCLE_BIN_DIR, `${scenarioId}.json`);
  const filePath = path.join(SCENARIOS_DIR, `${scenarioId}.json`);

  if (!fs.existsSync(binPath)) {
    return res.status(404).json({ error: 'Scenario not found in recycle bin' });
  }

  try {
    const data = JSON.parse(fs.readFileSync(binPath, 'utf8'));
    delete data.deletedAt;
    rules.normaliseDebrief(data);

    writeScenarioFile(filePath, data);
    fs.unlinkSync(binPath);
    audit.record('scenario.restore', req, { target: { scenarioId, code: data.code, title: data.title } });

    res.json({ success: true, restored: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to restore scenario: ' + err.message });
  }
});

// Permanently delete scenario from disk
app.delete('/api/recycle-bin/:id', authenticate, requireAdmin, (req, res) => {
  const scenarioId = req.params.id;
  if (!isValidId(scenarioId)) {
    return res.status(400).json({ error: 'Invalid scenario id.' });
  }
  const binPath = path.join(RECYCLE_BIN_DIR, `${scenarioId}.json`);

  if (!fs.existsSync(binPath)) {
    return res.status(404).json({ error: 'Scenario not found in recycle bin' });
  }

  try {
    const binned = readJsonSafe(binPath);
    fs.unlinkSync(binPath);
    // Erasing a scenario erases its files and earlier versions too.
    fs.rmSync(scenarioFilesDir(scenarioId), { recursive: true, force: true });
    fs.rmSync(versionsDir(scenarioId), { recursive: true, force: true });
    audit.record('scenario.purge', req, { target: { scenarioId, code: binned?.code || null, title: binned?.title || null } });
    res.json({ success: true, permanentlyDeleted: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to permanently delete scenario: ' + err.message });
  }
});


// --- BACKUP ENDPOINTS ---

// Export backups
app.get('/api/backup/export', authenticate, requireAdmin, (req, res) => {
  try {
    const scenarios = allScenarios();

    const backup = {
      source: 'SimHub',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      scenarios
    };

    const formattedDate = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename=simhub_backup_${formattedDate}.json`);
    res.setHeader('Content-Type', 'application/json');
    audit.record('backup.export', req, { details: { scenarios: scenarios.length } });
    res.send(JSON.stringify(backup, null, 2));
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate backup: ' + err.message });
  }
});

// Import backups
app.post('/api/backup/import', authenticate, requireAdmin, (req, res) => {
  const { source, scenarios } = req.body;

  if (source !== 'SimHub' || !Array.isArray(scenarios)) {
    return res.status(400).json({ error: 'Invalid backup file format. Must be a valid SimHub backup.' });
  }

  try {
    let importCount = 0;
    let skipped = 0;
    scenarios.forEach(scenario => {
      if (scenario.id && scenario.title && scenario.code) {
        // Reject any entry whose id could escape the scenarios directory.
        if (!isValidId(scenario.id)) {
          skipped++;
          return;
        }
        const filePath = path.join(SCENARIOS_DIR, `${scenario.id}.json`);
        rules.normaliseDebrief(scenario);
        writeScenarioFile(filePath, scenario);
        importCount++;
      }
    });

    audit.record('backup.import', req, { details: { imported: importCount, skipped } });
    res.json({ success: true, count: importCount, skipped });
  } catch (err) {
    audit.record('backup.import', req, { outcome: 'failure', details: { error: err.message } });
    res.status(500).json({ error: 'Failed to import backup: ' + err.message });
  }
});


// Serve Single Page Application for any unmatched route.
// Unknown API paths must return a JSON 404, not the SPA shell.
// Unknown API paths answer JSON for every method, not Express's HTML page.
app.all('/api/{*splat}', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});
app.get('/{*splat}', (req, res) => {
  sendIndex(res);
});

// Error handler of last resort. Without this, body-parser failures (invalid
// JSON, oversized payloads) fall through to Express's default handler, which
// responds with an HTML page — and includes a stack trace outside production.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('Unhandled request error:', err);
  const message = status >= 500 ? 'Internal server error.'
    : err.type === 'entity.too.large' ? 'Request body too large.'
    : 'Invalid request body.';
  res.status(status).json({ error: message });
});

// Scenarios saved before the Diamond debrief carry a PEARLS debrief
// (reactions / summary / analysis strategies). Rewrite them once at startup,
// including the recycle bin and frozen versions, so every reader sees one shape.
function migrateLegacyDebriefs() {
  const jsonFiles = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => path.join(dir, f)) : [];
  let migrated = 0;
  for (const file of [...jsonFiles(SCENARIOS_DIR), ...jsonFiles(RECYCLE_BIN_DIR)]) {
    const data = readJsonSafe(file);
    if (data && rules.normaliseDebrief(data)) { writeJsonAtomic(file, data); migrated++; }
  }
  const versionDirs = fs.existsSync(VERSIONS_DIR) ? fs.readdirSync(VERSIONS_DIR).filter(d => isValidId(d)) : [];
  for (const id of versionDirs) {
    for (const file of jsonFiles(versionsDir(id))) {
      const snap = readJsonSafe(file);
      if (snap && snap.scenario && rules.normaliseDebrief(snap.scenario)) { writeJsonAtomic(file, snap); migrated++; }
    }
  }
  if (migrated) console.log(`Moved ${migrated} scenario file(s) from the PEARLS debrief to the Diamond debrief.`);
}
try { migrateLegacyDebriefs(); } catch (err) { console.error('Debrief migration failed:', err.message); }

const server = app.listen(PORT, () => {
  audit.record('system.start', null, { details: { version: BUILD.display, node: process.version, mfaPolicy: MFA_POLICY, requireHttps: REQUIRE_HTTPS, analytics: UMAMI.enabled ? (UMAMI_CLIENT ? 'tracking+dashboard' : 'tracking') : 'off', sessionIdleHours: SESSION_IDLE_MS / 3600000, sessionMaxHours: SESSION_MAX_MS / 3600000, setupRequired: setupRequired() } });
  console.log(`SimHub v${BUILD.display} running on http://localhost:${PORT}`);
});

// Containers and process managers stop the app with SIGTERM/SIGINT: flush
// session state (captures sliding-expiry updates since the last sweep) and
// stop accepting connections, then exit once in-flight requests drain.
['SIGTERM', 'SIGINT'].forEach(sig => {
  process.on(sig, () => {
    console.log(`Received ${sig}, shutting down gracefully...`);
    audit.record('system.stop', null, { details: { signal: sig } });
    try { saveSessions(); } catch { /* best effort on the way out */ }
    server.close(() => process.exit(0));
    // Hard stop if a connection refuses to drain before the runtime kills us.
    setTimeout(() => process.exit(0), 5000).unref();
  });
});
