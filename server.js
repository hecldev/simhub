const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SCENARIO_SCHEMA, SERVER_OWNED_FIELDS, validateScenario } = require('./scenario-schema');
// Cross-field rules shared with the editor and the tests (dates, timings,
// readiness). The same file is served to the browser.
const rules = require('./public/js/rules.js');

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
    programmeIds: Array.isArray(u.programmeIds) ? u.programmeIds : []
  };
}

// Directories for persistence
const DATA_DIR = path.join(__dirname, 'data');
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

// Middleware

// Baseline security headers on every response.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// Bulk backup imports legitimately carry large payloads; everything else
// gets a much smaller body limit.
const jsonDefault = express.json({ limit: '2mb' });
const jsonLarge = express.json({ limit: '50mb' });
app.use((req, res, next) => {
  (req.path === '/api/backup/import' ? jsonLarge : jsonDefault)(req, res, next);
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
const INDEX_HTML = versionAssets(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8'));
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

// Simple Token-based Auth System
const SESSIONS = new Map(); // token -> { user, expiresAt }
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours, refreshed on activity
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

// Sessions are persisted so a restart/deploy does not sign everyone out.
// Tokens on disk carry the same sensitivity as users.json: the data
// directory must not be web-served or world-readable.
function loadSessions() {
  const stored = fs.existsSync(SESSIONS_FILE) ? readJsonSafe(SESSIONS_FILE) : null;
  if (!stored) return;
  const now = Date.now();
  for (const [token, session] of Object.entries(stored)) {
    if (session && session.user && session.expiresAt > now) {
      SESSIONS.set(token, session);
    }
  }
}

function saveSessions() {
  try {
    writeJsonAtomic(SESSIONS_FILE, Object.fromEntries(SESSIONS));
  } catch (e) {
    console.error('Failed to persist sessions:', e);
  }
}

loadSessions();

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  SESSIONS.set(token, {
    user: {
      email: user.email,
      role: user.role,
      name: user.name,
      programmeIds: Array.isArray(user.programmeIds) ? user.programmeIds : [],
      mustChangePassword: !!user.mustChangePassword
    },
    expiresAt: Date.now() + SESSION_TTL_MS
  });
  saveSessions();
  return token;
}

// Drop every live session belonging to an email (account deleted).
// Pass exceptToken to keep one session alive — used by self-service
// password change so the caller is not logged out of their own session
// while every other (possibly stale) session is revoked.
function revokeSessionsFor(email, exceptToken = null) {
  for (const [token, session] of SESSIONS) {
    if (session.user.email.toLowerCase() === email && token !== exceptToken) SESSIONS.delete(token);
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
  for (const [token, session] of SESSIONS) {
    if (now > session.expiresAt) SESSIONS.delete(token);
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

// Default credentials are defined in plaintext for readability but are
// hashed before they ever touch disk or memory.
function buildDefaultUsers() {
  const defaults = Object.assign(Object.create(null), {
    'admin@simhub.local': {
      email: 'admin@simhub.local',
      password: 'admin123',
      role: 'Admin',
      name: 'Administrator'
    },
    'faculty@simhub.local': {
      email: 'faculty@simhub.local',
      password: 'faculty123',
      role: 'Read-Only',
      name: 'Clinical Faculty'
    }
  });
  const now = new Date().toISOString();
  Object.values(defaults).forEach(u => {
    u.password = hashPasswordSync(u.password);
    u.createdAt = now;
    u.lastLogin = null;
    // Seeded credentials are public knowledge (they ship in this repo), so
    // each account must set its own password before it can use the app.
    u.mustChangePassword = true;
  });
  return defaults;
}

function loadUsers() {
  if (fs.existsSync(USERS_FILE)) {
    try {
      USERS = Object.assign(Object.create(null), JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')));
    } catch (e) {
      console.error('Error reading users file, resetting to default:', e);
      USERS = buildDefaultUsers();
      saveUsers();
      return;
    }

    // Migrate any legacy plaintext passwords to hashed form on startup.
    let migrated = false;
    Object.values(USERS).forEach(u => {
      if (!isHashed(u.password)) {
        u.password = hashPasswordSync(u.password);
        migrated = true;
      }
    });
    if (migrated) {
      console.log('Migrated legacy plaintext passwords to hashed storage.');
      saveUsers();
    }
  } else {
    USERS = buildDefaultUsers();
    saveUsers();
  }
}

function saveUsers() {
  writeJsonAtomic(USERS_FILE, USERS);
}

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
    return res.status(401).json({ error: 'Unauthorized. Invalid or revoked API key.' });
  }
  const owner = USERS[record.userEmail];
  if (!owner || owner.disabled) {
    return res.status(401).json({ error: 'Unauthorized. This API key belongs to a disabled or deleted account.' });
  }
  if (owner.mustChangePassword) {
    return res.status(403).json({ error: 'The owner of this API key must sign in to SimHub and change their password first.' });
  }
  if (!API_KEY_ROUTES.some(([method, pattern]) => method === req.method && pattern.test(req.path))) {
    return res.status(403).json({ error: 'API keys cannot use this endpoint. Sign in to SimHub to do this.' });
  }
  record.lastUsedAt = new Date().toISOString();
  apiKeysDirty = true;
  req.user = { email: owner.email, name: owner.name, role: owner.role };
  req.apiKey = { id: record.id, name: record.name };
  next();
}

// Auth middleware: an API key (X-API-Key, or a Bearer token starting "shk_")
// or a signed-in session token.
function authenticate(req, res, next) {
  const authHeader = req.headers['authorization'];
  const bearer = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const apiKey = req.headers['x-api-key'] || (bearer.startsWith(API_KEY_PREFIX) ? bearer : '');
  if (apiKey) return authenticateApiKey(req, res, next, String(apiKey).trim());

  if (!bearer) {
    return res.status(401).json({ error: 'Unauthorized. No token provided.' });
  }
  const token = bearer;
  const session = SESSIONS.get(token);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized. Invalid or expired token.' });
  }
  if (Date.now() > session.expiresAt) {
    SESSIONS.delete(token);
    return res.status(401).json({ error: 'Unauthorized. Invalid or expired token.' });
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS; // sliding expiry
  req.user = session.user;
  // Accounts on a provisional password (seeded defaults, admin resets,
  // generated temp passwords) may only complete the rotation: everything
  // except the rotation flow itself is blocked server-side, so a known
  // default credential is useless for reading or changing data.
  if (session.user.mustChangePassword &&
      !['/api/me', '/api/me/password', '/api/logout'].includes(req.path)) {
    return res.status(403).json({
      error: 'You must change your password before continuing.',
      mustChangePassword: true
    });
  }
  next();
}

// Admin-only check middleware
function requireAdmin(req, res, next) {
  if (req.user.role !== 'Admin') {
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
  delete scenario.programmeId;
  delete scenario.saveAs;
  SERVER_OWNED_FIELDS.forEach(field => delete scenario[field]);
  return { scenario, programmeId, saveAs };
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

// --- AUTH ENDPOINTS ---

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const throttleKey = loginThrottleKey(req, email);
  if (isLoginThrottled(throttleKey)) {
    return res.status(429).json({ error: 'Too many failed login attempts. Please try again later.' });
  }

  try {
    const user = USERS[String(email).toLowerCase()];
    // Always perform one hash verification so response timing does not
    // reveal whether the account exists.
    const ok = await verifyPassword(password, user ? user.password : DUMMY_HASH);
    if (!user || !ok) {
      recordLoginFailure(throttleKey);
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Checked only after the password verifies so the disabled state is
    // never revealed to someone who does not hold valid credentials.
    if (user.disabled) {
      return res.status(403).json({ error: 'This account has been disabled. Contact an administrator.' });
    }

    LOGIN_ATTEMPTS.delete(throttleKey);

    // Stamp the successful sign-in. Persist best-effort so a disk hiccup
    // recording a timestamp can never block a valid login.
    user.lastLogin = new Date().toISOString();
    try { saveUsers(); } catch (e) { console.error('Failed to persist lastLogin:', e); }

    const token = createSession(user);

    res.json({
      token,
      user: {
        email: user.email,
        role: user.role,
        name: user.name,
        programmeIds: editorProgrammeIds(user),
        mustChangePassword: !!user.mustChangePassword,
        tourCompletedAt: user.tourCompletedAt || null
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Login failed unexpectedly.' });
  }
});

app.post('/api/logout', authenticate, (req, res) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader.split(' ')[1];
  SESSIONS.delete(token);
  res.json({ success: true });
});

app.get('/api/me', authenticate, (req, res) => {
  // The session holds a snapshot; whether the welcome tour has been seen is
  // read live so finishing it on one device stops it showing on another.
  const live = getLiveUser(req);
  res.json({ user: { ...req.user, tourCompletedAt: live?.tourCompletedAt || null } });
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

// Minimum length for a self-chosen password. Admin-set passwords are not
// constrained, but self-service is a sensible place to enforce a floor.
const MIN_PASSWORD_LENGTH = 8;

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
    const currentToken = req.headers['authorization'].split(' ')[1];
    revokeSessionsFor(email, currentToken);
    updateSessionsFor(email, { mustChangePassword: false });

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to change password: ' + err.message });
  }
});


// --- SCENARIO ENDPOINTS ---

// List scenarios (brief details for catalog)
app.get('/api/scenarios', authenticate, (req, res) => {
  try {
    const liveUser = getLiveUser(req);
    const files = fs.readdirSync(SCENARIOS_DIR);
    const scenarios = files
      .filter(file => file.endsWith('.json'))
      .map(file => readJsonSafe(path.join(SCENARIOS_DIR, file)))
      .filter(Boolean)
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
          review: data.review || null
        };
      });
    res.json(scenarios);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve scenarios: ' + err.message });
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
    writeJsonAtomic(filePath, scenario);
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
  const { scenario, saveAs } = takeClientScenario(req.body); // programmeId is a create-only hint
  const filePath = path.join(SCENARIOS_DIR, `${scenarioId}.json`);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Scenario not found' });
  }
  const existing = readJsonSafe(filePath);
  if (!existing) {
    return res.status(500).json({ error: 'Failed to read scenario file' });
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
    writeJsonAtomic(filePath, scenario);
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
    writeJsonAtomic(path.join(SCENARIOS_DIR, `${scenarioId}.json`), scenario);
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
    writeJsonAtomic(path.join(SCENARIOS_DIR, `${copy.id}.json`), copy);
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
  items.forEach(({ filePath, scenario }) => writeJsonAtomic(filePath, scenario));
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
const { createZip } = require('./exporters/zip');
const MAX_BULK_EXPORT = 200;
const MAX_BULK_BYTES = 1024 * 1024 * 1024;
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

// Body: { scenarioIds: [id], versions?: { [id]: seq } }. Scenarios that can't
// be exported are listed in the manifest, not silently dropped.
app.post('/api/export/lleap', authenticate, (req, res) => {
  const ids = Array.isArray(req.body?.scenarioIds) ? [...new Set(req.body.scenarioIds.map(String))] : [];
  const versions = req.body?.versions && typeof req.body.versions === 'object' ? req.body.versions : {};
  if (!ids.length) return res.status(400).json({ error: 'Choose at least one scenario to export.' });
  if (ids.length > MAX_BULK_EXPORT) return res.status(400).json({ error: `Export up to ${MAX_BULK_EXPORT} scenarios at a time.` });

  const liveUser = getLiveUser(req);
  const entries = [];
  const rows = [['File', 'Code', 'Title', 'Version', 'Phases', 'Exported', 'Notes']];
  const used = new Set();
  let total = 0;
  const now = new Date();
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
    try {
      const theme = lleap.buildTheme(scenario, scenarioAttachments(id), { ...exportMeta(req, scenario, seq), exportedAt: now });
      let name = theme.fileName;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = theme.fileName.replace(/\.thx$/, ` (${n}).thx`);
      used.add(name.toLowerCase());
      total += theme.buffer.length;
      if (total > MAX_BULK_BYTES) return res.status(413).json({ error: 'The export is over 1 GB. Export fewer scenarios at a time.' });
      entries.push({ name, data: theme.buffer, date: now, store: true });
      const notes = theme.problems.map(p => p.message);
      if (theme.skippedFiles.length) notes.push(`Not included (LLEAP shows only PDF, PNG and JPEG): ${theme.skippedFiles.join(', ')}`);
      rows.push([name, scenario.code, scenario.title, versionLabel(scenario), (scenario.progression || []).length, 'Yes', notes.join(' ')]);
    } catch (err) {
      rows.push(['', scenario.code, scenario.title, versionLabel(scenario), (scenario.progression || []).length, 'No', (err.problems || [{ message: err.message }]).filter(p => p.level !== 'warning').map(p => p.message).join(' ')]);
    }
  }
  if (!entries.length) {
    return res.status(409).json({ error: 'None of the chosen scenarios could be exported.', rows: rows.slice(1) });
  }
  // UTF-8 BOM so Excel reads names with accents correctly.
  entries.push({ name: 'manifest.csv', data: '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n', date: now });
  const stamp = todayIso();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', attachmentHeader(`SimHub LLEAP themes ${stamp}.zip`));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Export-Count', String(entries.length - 1));
  res.setHeader('X-Export-Skipped', String(rows.length - 1 - (entries.length - 1)));
  res.send(createZip(entries));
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

  const programmeId = String(req.get('X-Programme-Id') || '') || null;
  scenario.id = `scenario_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  scenario.review = { ...editorDraftReview(req.user, programmeId), createdVia: 'import', importedFrom: fileName.slice(0, 200) };
  scenario.createdAt = new Date().toISOString();
  scenario.versionHistory = [{ version: scenario.version, date: todayIso(), author: req.user.name || req.user.email, change: `Imported from LLEAP theme “${fileName || 'theme'}”.` }];

  const files = [];
  for (const a of attachments) {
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
    writeJsonAtomic(path.join(SCENARIOS_DIR, `${scenario.id}.json`), scenario);
    res.status(201).json({ scenario: { id: scenario.id, code: scenario.code, title: scenario.title }, files: files.length, notes });
  } catch (err) {
    fs.rmSync(scenarioFilesDir(scenario.id), { recursive: true, force: true });
    res.status(500).json({ error: 'Failed to save the imported scenario: ' + err.message });
  }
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
    res.json({ success: true, programmesUncategorised: cleared });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete category: ' + err.message });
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
    fs.unlinkSync(filePath);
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
    res.status(201).json({ ...publicApiKey(record), key });
  } catch (err) {
    API_KEYS = API_KEYS.filter(k => k.id !== record.id);
    res.status(500).json({ error: 'Failed to create API key: ' + err.message });
  }
});

app.delete('/api/api-keys/:id', authenticate, requireAdmin, (req, res) => {
  const before = API_KEYS.length;
  API_KEYS = API_KEYS.filter(k => k.id !== req.params.id);
  if (API_KEYS.length === before) {
    return res.status(404).json({ error: 'API key not found.' });
  }
  try {
    saveApiKeys();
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

  USERS[targetEmail].name = String(name);
  USERS[targetEmail].role = role;
  // Re-derive allocations from the request; clear them entirely if the user is
  // no longer an Editor so stale grants can't linger.
  USERS[targetEmail].programmeIds = role === 'Editor' ? sanitizeProgrammeIds(req.body.programmeIds) : [];
  const isSelfUpdate = targetEmail === req.user.email.toLowerCase();
  if (password) {
    USERS[targetEmail].password = await hashPassword(password);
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
      programmeIds: USERS[targetEmail].programmeIds
    });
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

  delete USERS[targetEmail];

  try {
    saveUsers();
    revokeSessionsFor(targetEmail);
    revokeApiKeysFor(targetEmail);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete user: ' + err.message });
  }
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
        updateSessionsFor(email, { role, programmeIds: USERS[email].programmeIds || [] });
      }
    });
    if (targets.length > 0) saveUsers();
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

    if (created.length > 0) saveUsers();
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

    writeJsonAtomic(filePath, data);
    fs.unlinkSync(binPath);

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
    fs.unlinkSync(binPath);
    // Erasing a scenario erases its files and earlier versions too.
    fs.rmSync(scenarioFilesDir(scenarioId), { recursive: true, force: true });
    fs.rmSync(versionsDir(scenarioId), { recursive: true, force: true });
    res.json({ success: true, permanentlyDeleted: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to permanently delete scenario: ' + err.message });
  }
});


// --- BACKUP ENDPOINTS ---

// Export backups
app.get('/api/backup/export', authenticate, requireAdmin, (req, res) => {
  try {
    const files = fs.readdirSync(SCENARIOS_DIR);
    const scenarios = files
      .filter(file => file.endsWith('.json'))
      .map(file => readJsonSafe(path.join(SCENARIOS_DIR, file)))
      .filter(Boolean);

    const backup = {
      source: 'SimHub',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      scenarios
    };

    const formattedDate = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename=simhub_backup_${formattedDate}.json`);
    res.setHeader('Content-Type', 'application/json');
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
        writeJsonAtomic(filePath, scenario);
        importCount++;
      }
    });

    res.json({ success: true, count: importCount, skipped });
  } catch (err) {
    res.status(500).json({ error: 'Failed to import backup: ' + err.message });
  }
});


// Serve Single Page Application for any unmatched route.
// Unknown API paths must return a JSON 404, not the SPA shell.
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found.' });
  }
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

const server = app.listen(PORT, () => {
  console.log(`SimHub Server running on http://localhost:${PORT}`);
});

// Containers and process managers stop the app with SIGTERM/SIGINT: flush
// session state (captures sliding-expiry updates since the last sweep) and
// stop accepting connections, then exit once in-flight requests drain.
['SIGTERM', 'SIGINT'].forEach(sig => {
  process.on(sig, () => {
    console.log(`Received ${sig}, shutting down gracefully...`);
    try { saveSessions(); } catch { /* best effort on the way out */ }
    server.close(() => process.exit(0));
    // Hard stop if a connection refuses to drain before the runtime kills us.
    setTimeout(() => process.exit(0), 5000).unref();
  });
});
