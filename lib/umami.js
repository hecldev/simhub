// Umami analytics (optional, off by default).
//
// Two independent halves, both driven by the environment:
//
//   Tracking   SIMHUB_UMAMI_URL + SIMHUB_UMAMI_WEBSITE_ID. The page gains
//              Umami's tracker tag and the CSP allows that one origin. The
//              tracker's automatic page views are switched off: the app sends
//              each view itself as a route template ("/scenarios/:id"), so no
//              scenario id, search text or scenario title reaches Umami.
//              Do Not Track is honoured and no user is ever identified.
//
//   Dashboard  Admins see the figures on SimHub's Analytics page, read by
//              the server from Umami's API. Credentials stay on the server:
//                Umami Cloud  SIMHUB_UMAMI_API_KEY (or _FILE)
//                self-hosted  SIMHUB_UMAMI_USERNAME + SIMHUB_UMAMI_PASSWORD
//                             (or _FILE), a view-only Umami user is enough
//              SIMHUB_UMAMI_API_URL overrides where the API lives (default:
//              https://api.umami.is/v1 with an API key, else <URL>/api).
//
// The server talks only to the configured Umami; nothing a request carries
// changes where it connects (range and timezone are checked against fixed
// lists), so the stats endpoint can't be turned against other hosts.

const RANGES = {
  '24h': { ms: 24 * 3600e3, unit: 'hour', buckets: 24 },
  '7d': { ms: 7 * 86400e3, unit: 'day', buckets: 7 },
  '30d': { ms: 30 * 86400e3, unit: 'day', buckets: 30 },
  '90d': { ms: 90 * 86400e3, unit: 'day', buckets: 90 }
};
const CACHE_MS = 60 * 1000;
const TIMEOUT_MS = 8000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function parseUrl(value, name) {
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} is not a valid URL.`); }
  if (!/^https?:$/.test(url.protocol)) throw new Error(`${name} must be an http(s) URL.`);
  return url;
}

// Read and check the configuration. Throws on a half-made or malformed one,
// so a typo fails loudly at start-up rather than silently tracking nothing.
function loadConfig(env = process.env, secret = (name) => env[name] || '') {
  const baseRaw = String(env.SIMHUB_UMAMI_URL || '').trim().replace(/\/+$/, '');
  const websiteId = String(env.SIMHUB_UMAMI_WEBSITE_ID || '').trim();
  if (!baseRaw && !websiteId) return { enabled: false, api: false };
  if (!baseRaw || !websiteId) throw new Error('Set both SIMHUB_UMAMI_URL and SIMHUB_UMAMI_WEBSITE_ID, or neither.');
  if (!UUID.test(websiteId)) throw new Error('SIMHUB_UMAMI_WEBSITE_ID must be the website\'s UUID from Umami.');
  const base = parseUrl(baseRaw, 'SIMHUB_UMAMI_URL');
  const script = parseUrl(String(env.SIMHUB_UMAMI_SCRIPT_URL || '').trim() || `${baseRaw}/script.js`, 'SIMHUB_UMAMI_SCRIPT_URL');

  const apiKey = secret('SIMHUB_UMAMI_API_KEY');
  const username = String(env.SIMHUB_UMAMI_USERNAME || '').trim();
  const password = secret('SIMHUB_UMAMI_PASSWORD');
  if (Boolean(username) !== Boolean(password)) throw new Error('Set both SIMHUB_UMAMI_USERNAME and SIMHUB_UMAMI_PASSWORD, or neither.');
  const apiRaw = String(env.SIMHUB_UMAMI_API_URL || '').trim().replace(/\/+$/, '')
    || (apiKey ? 'https://api.umami.is/v1' : `${baseRaw}/api`);
  parseUrl(apiRaw, 'SIMHUB_UMAMI_API_URL');

  return {
    enabled: true,
    base: baseRaw,
    websiteId,
    scriptUrl: script.href,
    scriptOrigin: script.origin,
    hostOrigin: base.origin,
    dashboardUrl: `${baseRaw}/websites/${websiteId}`,
    api: Boolean(apiKey || username),
    apiUrl: apiRaw,
    apiKey,
    username,
    password
  };
}

// The tracker tag for the page. Not inline script, so the CSP still needs
// no 'unsafe-inline'; automatic tracking off (see the top of this file).
function trackerTag(cfg) {
  if (!cfg.enabled) return '';
  return `<script defer src="${escAttr(cfg.scriptUrl)}" data-website-id="${escAttr(cfg.websiteId)}" data-host-url="${escAttr(cfg.base)}" data-auto-track="false" data-do-not-track="true"></script>`;
}

// Extra CSP sources: the tracker's origin may load scripts, and the page
// may send events to the host.
function cspSources(cfg) {
  if (!cfg.enabled) return { script: [], connect: [] };
  return { script: [cfg.scriptOrigin], connect: [cfg.hostOrigin] };
}

// Umami's API changed shape between versions; read either.
//   stats:   v2 { pageviews: { value, prev } }  v3 { pageviews, comparison }
//   active:  { visitors } or { x }
const num = (v) => (v && typeof v === 'object' ? Number(v.value) : Number(v)) || 0;

function readStats(s = {}) {
  const prevOf = (k) => (s[k] && typeof s[k] === 'object' && 'prev' in s[k] ? Number(s[k].prev) || 0 : Number(s.comparison?.[k]) || 0);
  const pick = (get) => {
    const visits = get('visits');
    return {
      pageviews: get('pageviews'),
      visitors: get('visitors'),
      visits,
      bounceRate: visits ? Math.round((Math.min(get('bounces'), visits) / visits) * 100) : 0,
      avgVisitSeconds: visits ? Math.round(get('totaltime') / visits) : 0
    };
  };
  return { ...pick((k) => num(s[k])), prev: pick(prevOf) };
}

// "YYYY-MM-DD" or "YYYY-MM-DD HH" for an instant, in a timezone.
function bucketOf(date, unit, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).map(p => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  return unit === 'hour' ? `${day} ${parts.hour}` : day;
}

// Umami's series x: local time "2026-12-01 00:00:00", or an ISO instant.
function bucketOfX(x, unit, timeZone) {
  const s = String(x || '');
  if (/(Z|[+-]\d\d:?\d\d)$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : bucketOf(d, unit, timeZone);
  }
  const t = s.replace('T', ' ');
  return unit === 'hour' ? t.slice(0, 13) : t.slice(0, 10);
}

// One entry per hour/day of the range, oldest first, gaps filled with 0.
function fillSeries(raw = {}, range, timeZone, now) {
  const { unit, buckets } = RANGES[range];
  const step = unit === 'hour' ? 3600e3 : 86400e3;
  const keys = [];
  for (let i = buckets - 1; i >= 0; i--) {
    const k = bucketOf(new Date(now - i * step), unit, timeZone);
    if (keys[keys.length - 1] !== k) keys.push(k);
  }
  const sum = (list) => {
    const m = new Map();
    for (const p of Array.isArray(list) ? list : []) {
      const k = bucketOfX(p.x, unit, timeZone);
      if (k) m.set(k, (m.get(k) || 0) + (Number(p.y) || 0));
    }
    return m;
  };
  const views = sum(raw.pageviews);
  const visitors = sum(raw.sessions);
  return keys.map(key => ({ key, views: views.get(key) || 0, visitors: visitors.get(key) || 0 }));
}

const readMetrics = (list, limit = 10) => (Array.isArray(list) ? list : [])
  .map(m => ({ name: String(m.x ?? '').slice(0, 200) || '(unknown)', count: Number(m.y) || 0 }))
  .slice(0, limit);

class UmamiError extends Error {}

function createClient(cfg, { fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let token = null;
  let pathType = null; // 'url' (Umami 2) or 'path' (Umami 3), learnt on first use
  const cache = new Map();

  async function request(method, path, { body, auth = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (auth && cfg.apiKey) headers['x-umami-api-key'] = cfg.apiKey;
    else if (auth) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetchImpl(cfg.apiUrl + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    } catch (err) {
      throw new UmamiError(`Couldn't reach Umami (${err.name === 'TimeoutError' ? 'timed out' : err.message}).`);
    }
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, data };
  }

  // One sign-in at a time: requests made together share it. `stale` is the
  // token a request was refused with; if another request has already
  // replaced it, that new token is used rather than signing in again.
  let signingIn = null;
  function login(stale = null) {
    if (token && token !== stale) return Promise.resolve();
    if (!signingIn) {
      signingIn = (async () => {
        const r = await request('POST', '/auth/login', { body: { username: cfg.username, password: cfg.password }, auth: false });
        if (r.status !== 200 || !r.data?.token) throw new UmamiError(`Umami refused the sign-in (HTTP ${r.status}). Check SIMHUB_UMAMI_USERNAME and SIMHUB_UMAMI_PASSWORD.`);
        token = r.data.token;
      })().finally(() => { signingIn = null; });
    }
    return signingIn;
  }

  // GET with the session token, signing in first and once more if it lapsed.
  async function get(path, params) {
    const url = `/websites/${encodeURIComponent(cfg.websiteId)}${path}?${new URLSearchParams(params)}`;
    if (!cfg.apiKey) await login();
    const used = token;
    let r = await request('GET', url);
    if (r.status === 401 && !cfg.apiKey) { await login(used); r = await request('GET', url); }
    if (r.status === 401 || r.status === 403) throw new UmamiError(`Umami refused access to the website (HTTP ${r.status}). Check the credentials and website id.`);
    if (r.status !== 200) {
      const e = new UmamiError(`Umami answered HTTP ${r.status}.`);
      e.status = r.status;
      throw e;
    }
    return r.data;
  }

  async function topPages(params) {
    for (const type of pathType ? [pathType] : ['url', 'path']) {
      try {
        const data = await get('/metrics', { ...params, type, limit: 10 });
        pathType = type;
        return data;
      } catch (err) {
        if (err.status !== 400) throw err;
      }
    }
    return [];
  }

  async function summary({ range = '7d', timeZone = 'UTC' } = {}) {
    if (!RANGES[range]) range = '7d';
    const key = `${range}|${timeZone}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.data;

    const end = now();
    const params = { startAt: end - RANGES[range].ms, endAt: end };
    const unit = RANGES[range].unit;
    // Totals and the series are the page; the rest is best effort.
    const [stats, series] = await Promise.all([
      get('/stats', params),
      get('/pageviews', { ...params, unit, timezone: timeZone })
    ]);
    const [active, pages, devices, browsers] = await Promise.allSettled([
      get('/active', {}),
      topPages(params),
      get('/metrics', { ...params, type: 'device', limit: 6 }),
      get('/metrics', { ...params, type: 'browser', limit: 6 })
    ]);
    const ok = (r) => (r.status === 'fulfilled' ? r.value : null);
    const data = {
      configured: true,
      range,
      unit,
      timeZone,
      generatedAt: new Date(end).toISOString(),
      totals: readStats(stats),
      active: ok(active) ? num(ok(active).visitors ?? ok(active).x) : null,
      series: fillSeries(series, range, timeZone, end),
      pages: readMetrics(ok(pages)),
      devices: readMetrics(ok(devices), 6),
      browsers: readMetrics(ok(browsers), 6),
      dashboardUrl: cfg.dashboardUrl
    };
    cache.set(key, { at: end, data });
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    return data;
  }

  return { summary };
}

// A timezone the browser reported, if this runtime knows it.
function validTimeZone(tz) {
  const s = String(tz || '');
  if (!s || s.length > 64) return null;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: s }); return s; } catch { return null; }
}

module.exports = { RANGES, loadConfig, trackerTag, cspSources, createClient, readStats, fillSeries, validTimeZone, UmamiError };
