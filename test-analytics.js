// Umami analytics: configuration checks, off by default, the tracker tag and
// CSP when on, the Admin-only stats endpoint (credentials stay server-side,
// token reuse, Umami failures) and, with Chrome, that page views reach
// Umami as route templates with no scenario ids or titles.
//
// Self-contained: starts a fake Umami and its own SimHub servers on spare
// ports with throwaway data directories. `npm run test:analytics`.

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const umami = require('./lib/umami');
const { getChromePath } = require('./dev-helpers');

let passed = 0, failed = 0;
function check(cond, label) {
  if (cond) { passed++; console.log(`  ✅ ${label}`); }
  else { failed++; console.log(`  ❌ ${label}`); }
}
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

const SITE = '3f1c2b9a-1d2e-4f50-8a6b-7c8d9e0f1a2b';
const ADMIN = { email: 'admin@example.org', password: 'admin-passphrase-1' };
const READER = { email: 'reader@example.org', password: 'reader-passphrase-1' };

// --- A fake Umami ----------------------------------------------------------
// Speaks enough of the v2 API, serves a stand-in tracker with the same
// umami.track(fn) contract, and records what it was sent.
function fakeUmami() {
  const state = { logins: 0, sends: [], requests: [], expireNext: false, down: false, metricsType400: 'url' };
  const tracker = `(() => {
    const s = document.currentScript;
    window.umami = { track(fn) {
      let p = { website: s.dataset.websiteId, hostname: location.hostname, url: location.pathname + location.hash, title: document.title, referrer: document.referrer };
      if (typeof fn === 'function') p = fn(p);
      fetch(s.dataset.hostUrl + '/api/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'event', payload: p }) });
    } };
  })();`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(body)); };
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' });
        return res.end();
      }
      if (url.pathname === '/script.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(tracker); }
      if (url.pathname === '/api/send') { state.sends.push(JSON.parse(body || '{}')); return json(200, { ok: true }); }
      if (state.down) { res.destroy(); return; }
      state.requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization || null });
      if (url.pathname === '/api/auth/login') {
        const b = JSON.parse(body || '{}');
        if (b.username !== 'viewer' || b.password !== 'umami-secret') return json(401, { error: 'bad' });
        state.logins++;
        return json(200, { token: `tok-${state.logins}` });
      }
      if (req.headers.authorization !== `Bearer tok-${state.logins}` || state.expireNext) { state.expireNext = false; return json(401, { error: 'expired' }); }
      const base = `/api/websites/${SITE}`;
      if (url.pathname === `${base}/stats`) {
        return json(200, { pageviews: { value: 120, prev: 100 }, visitors: { value: 12, prev: 15 }, visits: { value: 20, prev: 20 }, bounces: { value: 5, prev: 4 }, totaltime: { value: 2400, prev: 1000 } });
      }
      if (url.pathname === `${base}/pageviews`) {
        // A day (or hour) each, Umami 2 style local times, a weekday rhythm.
        const unit = url.searchParams.get('unit');
        const step = unit === 'hour' ? 3600e3 : 86400e3;
        const n = Math.round((Number(url.searchParams.get('endAt')) - Number(url.searchParams.get('startAt'))) / step);
        const pts = Array.from({ length: n }, (_, i) => {
          const t = new Date(Date.now() - i * step);
          const x = t.toISOString().slice(0, unit === 'hour' ? 13 : 10).replace('T', ' ') + (unit === 'hour' ? ':00:00' : ' 00:00:00');
          return { x, y: [3, 14, 18, 16, 21, 12, 2][t.getUTCDay()] + (i % 5) };
        });
        return json(200, { pageviews: pts, sessions: pts.map(p => ({ x: p.x, y: Math.ceil(p.y / 4) })) });
      }
      if (url.pathname === `${base}/active`) return json(200, { visitors: 2 });
      if (url.pathname === `${base}/metrics`) {
        const type = url.searchParams.get('type');
        if (type === state.metricsType400) return json(400, { error: 'bad type' });
        if (type === 'url' || type === 'path') return json(200, [{ x: '/scenarios/:id', y: 40 }, { x: '/', y: 30 }]);
        if (type === 'device') return json(200, [{ x: 'laptop', y: 9 }]);
        if (type === 'browser') return json(200, [{ x: 'chrome', y: 10 }]);
      }
      json(404, { error: 'not found' });
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` })));
}

// --- SimHub servers --------------------------------------------------------
let nextPort = 4600 + Math.floor(Math.random() * 300);
function startServer(env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-analytics-'));
  const port = nextPort++;
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(port), SIMHUB_DATA_DIR: dataDir, SIMHUB_AUDIT_STDOUT: '0', SIMHUB_SEED_DEFAULT_ADMIN: '0', SIMHUB_ADMIN_EMAIL: ADMIN.email, SIMHUB_ADMIN_PASSWORD: ADMIN.password, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (/running on/.test(output)) { clearInterval(timer); resolve({ child, base: `http://localhost:${port}`, output: () => output }); }
    }, 50);
    child.on('exit', (code) => { clearInterval(timer); resolve({ exitCode: code, output: () => output }); });
  });
}

async function call(base, method, url, { body, token } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json, headers: res.headers };
}

async function signIn(base, who) {
  const r = await call(base, 'POST', '/api/login', { body: who });
  return r.body?.token;
}

async function run() {
  const servers = [];
  const fake = await fakeUmami();
  try {
    // ------------------------------------------------------------------
    console.log('\nConfiguration');
    check(umami.loadConfig({}).enabled === false, 'Nothing set: analytics is off');
    check(throws(() => umami.loadConfig({ SIMHUB_UMAMI_URL: 'https://u.example' })), 'A URL without a website id is refused');
    check(throws(() => umami.loadConfig({ SIMHUB_UMAMI_URL: 'https://u.example', SIMHUB_UMAMI_WEBSITE_ID: 'not-a-uuid' })), 'A website id that isn\'t a UUID is refused');
    check(throws(() => umami.loadConfig({ SIMHUB_UMAMI_URL: 'javascript:alert(1)', SIMHUB_UMAMI_WEBSITE_ID: SITE })), 'A non-http URL is refused');
    check(throws(() => umami.loadConfig({ SIMHUB_UMAMI_URL: 'https://u.example', SIMHUB_UMAMI_WEBSITE_ID: SITE, SIMHUB_UMAMI_USERNAME: 'x' })), 'A username without a password is refused');
    const cloud = umami.loadConfig({ SIMHUB_UMAMI_URL: 'https://cloud.umami.is/', SIMHUB_UMAMI_WEBSITE_ID: SITE, SIMHUB_UMAMI_API_KEY: 'k' });
    check(cloud.apiUrl === 'https://api.umami.is/v1' && cloud.scriptUrl === 'https://cloud.umami.is/script.js', 'An API key points the client at Umami Cloud\'s API');
    const tag = umami.trackerTag({ ...cloud, websiteId: `${SITE}"><script>` });
    check(!/"><script>/.test(tag.replace('</script>', '')) && /data-auto-track="false"/.test(tag) && /data-do-not-track="true"/.test(tag), 'The tag escapes its values, turns off auto-tracking and honours Do Not Track');
    const v3 = umami.readStats({ pageviews: 10, visitors: 4, visits: 5, bounces: 1, totaltime: 100, comparison: { pageviews: 5, visitors: 2, visits: 4, bounces: 2, totaltime: 40 } });
    check(v3.pageviews === 10 && v3.prev.pageviews === 5 && v3.bounceRate === 20 && v3.avgVisitSeconds === 20, 'Stats are read in Umami 3\'s shape too');
    const series = umami.fillSeries({ pageviews: [{ x: '2026-12-05 00:00:00', y: 3 }] }, '7d', 'UTC', Date.UTC(2026, 11, 6, 12));
    check(series.length === 7 && series[6].key === '2026-12-06' && series.find(p => p.key === '2026-12-05').views === 3 && series[0].views === 0, 'The series has one entry per day, gaps filled with 0');

    const half = await startServer({ SIMHUB_UMAMI_URL: fake.base });
    check(half.exitCode !== undefined && half.exitCode !== 0 && /SIMHUB_UMAMI_WEBSITE_ID/.test(half.output()), 'A half-made configuration stops the server with a reason');

    // ------------------------------------------------------------------
    console.log('\nOff by default');
    const off = await startServer();
    servers.push(off);
    let res = await fetch(off.base + '/');
    let html = await res.text();
    let csp = res.headers.get('content-security-policy');
    check(!/data-website-id/.test(html), 'The page has no tracker tag');
    check(/script-src 'self';/.test(csp) && /connect-src 'self';/.test(csp), 'The CSP stays same-origin only');
    let adminToken = await signIn(off.base, ADMIN);
    let r = await call(off.base, 'GET', '/api/analytics', { token: adminToken });
    check(r.status === 200 && r.body.configured === false && r.body.tracking === false, 'The Analytics page is told analytics is off');

    // ------------------------------------------------------------------
    console.log('\nOn, with a self-hosted Umami');
    const on = await startServer({ SIMHUB_UMAMI_URL: fake.base, SIMHUB_UMAMI_WEBSITE_ID: SITE, SIMHUB_UMAMI_USERNAME: 'viewer', SIMHUB_UMAMI_PASSWORD: 'umami-secret' });
    servers.push(on);
    if (on.exitCode !== undefined) throw new Error(`SimHub didn't start:\n${on.output()}`);
    res = await fetch(on.base + '/');
    html = await res.text();
    csp = res.headers.get('content-security-policy');
    check(html.includes(`<script defer src="${fake.base}/script.js" data-website-id="${SITE}"`), 'The page carries the tracker tag');
    check(new RegExp(`script-src 'self' ${fake.base.replace(/[.:/]/g, '\\$&')};`).test(csp) && new RegExp(`connect-src 'self' ${fake.base.replace(/[.:/]/g, '\\$&')};`).test(csp), 'The CSP allows exactly the Umami origin for scripts and connections');

    adminToken = await signIn(on.base, ADMIN);
    await call(on.base, 'POST', '/api/users', { token: adminToken, body: { email: READER.email, name: 'Reader', role: 'Editor', password: 'temporary-pass-1' } });
    const tmp = await signIn(on.base, { email: READER.email, password: 'temporary-pass-1' });
    await call(on.base, 'POST', '/api/me/password', { token: tmp, body: { currentPassword: 'temporary-pass-1', newPassword: READER.password } });
    const readerToken = await signIn(on.base, READER);

    r = await call(on.base, 'GET', '/api/analytics');
    check(r.status === 401, 'Signed out: refused');
    r = await call(on.base, 'GET', '/api/analytics', { token: readerToken });
    check(r.status === 403, 'An Editor is refused');
    check(fake.state.requests.length === 0, '…and Umami is never asked on their behalf');

    r = await call(on.base, 'GET', '/api/analytics?range=30d&tz=Europe%2FLondon', { token: adminToken });
    const d = r.body || {};
    check(r.status === 200 && d.configured && d.range === '30d' && d.series.length === 30 && d.timeZone === 'Europe/London', 'An Admin gets 30 days of figures in their timezone');
    check(d.totals?.pageviews === 120 && d.totals.prev.pageviews === 100 && d.totals.bounceRate === 25 && d.totals.avgVisitSeconds === 120 && d.active === 2, 'Totals, comparison, bounce rate, visit length and visitors now are read');
    check(d.pages?.[0]?.name === '/scenarios/:id' && d.devices?.[0]?.name === 'laptop' && d.browsers?.[0]?.name === 'chrome', 'Top pages, devices and browsers are read');
    check(!JSON.stringify(d).includes('umami-secret') && !JSON.stringify(d).includes('tok-'), 'Neither the Umami password nor its token reaches the browser');
    check(fake.state.logins === 1, 'SimHub signed in to Umami once');
    check(fake.state.requests.some(q => q.path.endsWith('/metrics') && q.query.type === 'path'), 'Top pages fall back from Umami 2\'s "url" to Umami 3\'s "path"');

    const before = fake.state.requests.length;
    await call(on.base, 'GET', '/api/analytics?range=30d&tz=Europe%2FLondon', { token: adminToken });
    check(fake.state.requests.length === before, 'A repeat within a minute is served from the cache');

    r = await call(on.base, 'GET', '/api/analytics?range=1y&tz=Not%2FAZone', { token: adminToken });
    check(r.status === 200 && r.body.range === '7d' && r.body.timeZone === 'UTC', 'An unknown range or timezone falls back to 7 days, UTC');

    fake.state.expireNext = true;
    r = await call(on.base, 'GET', '/api/analytics?range=24h', { token: adminToken });
    check(r.status === 200 && fake.state.logins === 2 && r.body.series.length >= 24, 'An expired Umami token is renewed once, transparently');

    fake.state.down = true;
    r = await call(on.base, 'GET', '/api/analytics?range=90d', { token: adminToken });
    check(r.status === 502 && /Umami/.test(r.body?.error || ''), 'Umami unreachable: a 502 that says so');
    fake.state.down = false;

    // ------------------------------------------------------------------
    console.log('\nBrowser: page views as route templates');
    const chromePath = getChromePath();
    if (!chromePath) {
      console.log('  (skipped: no Chrome found; set CHROME_PATH)');
    } else {
      await call(on.base, 'PUT', '/api/me/tour', { token: adminToken, body: { seen: true } });
      await call(on.base, 'PUT', '/api/me/tour', { token: readerToken, body: { seen: true } });
      const s = await call(on.base, 'POST', '/api/scenarios', { token: adminToken, body: { code: 'AN-01', title: 'Secret sepsis case' } });
      const scenarioId = s.body?.id;

      const puppeteer = require('puppeteer-core');
      const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1280, height: 860 } });
      try {
        const page = await browser.newPage();
        const cspErrors = [];
        page.on('console', m => { if (/Content Security Policy|Refused to/.test(m.text())) cspErrors.push(m.text()); });
        const signInForm = async (who) => {
          await page.goto(on.base, { waitUntil: 'networkidle2' });
          await page.waitForSelector('#login-form:not([hidden])');
          await page.type('#login-email', who.email);
          await page.type('#login-password', who.password);
          await page.click('#login-form button[type=submit]');
          await page.waitForSelector('#user-chip', { visible: true });
        };
        fake.state.sends = [];
        await signInForm(ADMIN);
        await page.evaluate((id) => { location.hash = `#/scenarios/${id}`; }, scenarioId);
        await page.waitForFunction(() => document.querySelector('#view-scenario-detail.active'), { timeout: 8000 });
        await page.evaluate(() => { location.hash = '#/reviews?q=sepsis'; });
        await page.waitForFunction(() => document.querySelector('#view-reviews.active'));
        await new Promise(r2 => setTimeout(r2, 400));
        const urls = fake.state.sends.map(e => e.payload?.url);
        const sent = JSON.stringify(fake.state.sends);
        check(urls.includes('/sign-in') && urls.includes('/') && urls.includes('/scenarios/:id') && urls.includes('/reviews'), `Page views arrive as templates (${urls.join(', ')})`);
        check(!sent.includes(scenarioId) && !/sepsis/i.test(sent), 'No scenario id, title or search text is sent');
        check(fake.state.sends.every(e => e.payload?.website === SITE && e.payload?.referrer === ''), 'Each event names the website and carries no referrer');

        await page.click('#user-chip');
        await page.waitForSelector('#nav-btn-analytics', { visible: true });
        await page.click('#nav-btn-analytics');
        await page.waitForSelector('#analytics-root .an-figures', { timeout: 8000 });
        check(await page.$$eval('#analytics-root .an-bar', els => els.length) === 7, 'The Analytics page draws the figures and a 7-day chart');
        check(await page.$eval('#analytics-root', el => /Open in Umami/.test(el.textContent)), 'It links to the full dashboard in Umami');
        check(cspErrors.length === 0, `No CSP violations (${cspErrors.length})`);
        if (process.env.SCREENSHOT_DIR) {
          fs.mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
          await page.select('#analytics-range', '30d');
          await page.waitForFunction(() => document.querySelectorAll('#analytics-root .an-bar').length === 30, { timeout: 8000 });
          await new Promise(r2 => setTimeout(r2, 800)); // let the page's entrance settle
          await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'analytics-desktop.png'), fullPage: true });
          await page.setViewport({ width: 390, height: 844 });
          await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'analytics-phone.png'), fullPage: true });
          await page.setViewport({ width: 1280, height: 860 });
        }

        await page.click('#user-chip');
        await page.waitForSelector('#user-dropdown', { visible: true });
        await page.click('[data-click="app.logout"]');
        await page.waitForSelector('#login-screen', { visible: true });
        await signInForm(READER);
        await page.click('#user-chip');
        await page.waitForSelector('#user-dropdown', { visible: true });
        check(!(await page.$eval('#nav-btn-analytics', el => el.offsetParent !== null)), 'An Editor has no Analytics entry');
        await page.evaluate(() => { location.hash = '#/analytics'; });
        await page.waitForFunction(() => !location.hash.startsWith('#/analytics'), { timeout: 5000 }).catch(() => {});
        check(await page.evaluate(() => !location.hash.startsWith('#/analytics') && !document.querySelector('#view-analytics.active')), 'Typing #/analytics as an Editor goes Home');
      } finally {
        await browser.close();
      }
    }
  } finally {
    for (const s of servers) s.child?.kill();
    fake.server.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch(err => { console.error(err); process.exit(1); });
