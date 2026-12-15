// Security regression tests: first-admin setup, fail-closed account storage,
// published-default lockout, browser sessions (HttpOnly cookie + CSRF),
// cross-site request blocking, absolute session expiry, two-step sign-in,
// the audit trail, and the Content Security Policy (including PDF export).
//
// Self-contained: starts its own servers on spare ports with throwaway data
// directories, so it needs no running SimHub. `npm run test:security`.
// The browser checks need Chrome (CHROME_PATH to override discovery).

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const totp = require('./lib/totp');
const { verifyAuditDir } = require('./lib/audit');
const { getChromePath } = require('./dev-helpers');

let passed = 0, failed = 0;
function check(cond, label) {
  if (cond) { passed++; console.log(`  ✅ ${label}`); }
  else { failed++; console.log(`  ❌ ${label}`); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const SETUP_CODE = 'TESTA-BCDEF-GHJKL';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-sec-'));
}

let nextPort = 4100 + Math.floor(Math.random() * 400);
// Start server.js on its own data dir. Resolves once it listens, or with
// { exitCode } if it exits first (fail-closed checks). A port that turns out
// to be taken is skipped.
async function startServer(dataDir, env = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const started = await startServerOn(nextPort++, dataDir, env);
    if (!(started.exitCode !== undefined && /EADDRINUSE/.test(started.output()))) return started;
  }
  throw new Error('No free port for a test server');
}

function startServerOn(port, dataDir, env) {
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(port), SIMHUB_DATA_DIR: dataDir, SIMHUB_AUDIT_STDOUT: '0', SIMHUB_SETUP_CODE: SETUP_CODE, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (/running on/.test(output)) { clearInterval(timer); resolve({ child, port, base: `http://localhost:${port}`, output: () => output }); }
    }, 50);
    child.on('exit', (code) => { clearInterval(timer); resolve({ exitCode: code, output: () => output }); });
  });
}

async function call(base, method, url, { body, headers = {}, token } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json, headers: res.headers };
}

function sessionCookie(res) {
  return res.headers.getSetCookie().map(c => c.split(';')[0]).find(c => /simhub_session=/.test(c)) || null;
}

async function run() {
  const servers = [];
  try {
    // ------------------------------------------------------------------
    console.log('\nFirst-admin provisioning');
    const dirA = tempDir();
    const A = await startServer(dirA, { SIMHUB_SEED_DEFAULT_ADMIN: '0' });
    servers.push(A);
    check(A.output().includes(SETUP_CODE), 'A new install prints a one-time setup code to the log');
    check(!fs.existsSync(path.join(dirA, 'users.json')) || Object.keys(JSON.parse(fs.readFileSync(path.join(dirA, 'users.json')))).length === 0, 'No default accounts are created');
    let r = await call(A.base, 'POST', '/api/login', { body: { email: 'admin@simhub.local', password: 'admin123' } });
    check(r.status === 401, 'The old default admin credentials do not work');
    r = await call(A.base, 'GET', '/api/version');
    check(r.status === 401, 'The version is not shown to anyone signed out');
    r = await call(A.base, 'GET', '/api/health');
    check(JSON.stringify(r.body) === '{"status":"ok"}', 'The health check reveals nothing but health (no version)');
    r = await call(A.base, 'GET', '/api/setup');
    check(r.body?.setupRequired === true, 'Setup is reported as required');
    r = await call(A.base, 'POST', '/api/setup', { body: { code: 'WRONG-WRONG-WRONG', email: 'boss@example.org', name: 'Boss', password: 'a-long-passphrase' } });
    check(r.status === 401, 'Setup refuses a wrong code');
    r = await call(A.base, 'POST', '/api/setup', { body: { code: SETUP_CODE, email: 'boss@example.org', name: 'Boss', password: 'admin123' } });
    check(r.status === 400, 'Setup refuses the old published default password');

    // ------------------------------------------------------------------
    console.log('\nBrowser: setup, cookie session, CSP and PDF export');
    const chromePath = getChromePath();
    let adminCookie = null;
    if (!chromePath) {
      console.log('  (Chrome not found: browser checks skipped. Set CHROME_PATH.)');
      failed++;
    } else {
      const puppeteer = require('puppeteer-core');
      const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1280, height: 860 } });
      const page = await browser.newPage();
      const cspErrors = [];
      const pageErrors = [];
      page.on('console', m => { if (/Content Security Policy|Refused to/.test(m.text())) cspErrors.push(m.text()); });
      page.on('pageerror', e => pageErrors.push(e.message));
      await page.goto(A.base, { waitUntil: 'networkidle2' });
      await page.waitForSelector('#setup-form:not([hidden])', { timeout: 5000 }).catch(() => {});
      check(await page.$eval('#setup-form', f => !f.hidden), 'The sign-in page shows first-time setup');
      await page.type('#setup-code', SETUP_CODE.toLowerCase());
      await page.type('#setup-name', 'Boss');
      await page.type('#setup-email', 'boss@example.org');
      await page.type('#setup-password', 'a-long-passphrase');
      await page.type('#setup-confirm', 'a-long-passphrase');
      await page.click('#setup-form button[type=submit]');
      await page.waitForFunction(() => document.getElementById('app-shell').style.display === 'grid', { timeout: 8000 }).catch(() => {});
      check(await page.evaluate(() => document.getElementById('app-shell').style.display === 'grid'), 'Setup signs the new administrator in');
      check(await page.evaluate(() => !document.cookie.includes('simhub_session')), 'The session cookie is invisible to page scripts (HttpOnly)');
      check(await page.evaluate(() => !Object.keys(localStorage).some(k => /token/i.test(k) || /^simhub_user$/.test(k))), 'No session token or profile is kept in localStorage');
      const cookies = await page.cookies(A.base);
      const sc = cookies.find(c => /simhub_session/.test(c.name));
      check(sc && sc.httpOnly && sc.sameSite === 'Strict', 'The session cookie is HttpOnly and SameSite=Strict');
      adminCookie = sc ? `${sc.name}=${sc.value}` : null;
      r = await call(A.base, 'GET', '/api/setup');
      check(r.body?.setupRequired === false, 'Setup closes once an administrator exists');

      // The welcome tour would cover the page; mark it seen.
      await page.evaluate(() => api.markTourSeen());
      await page.evaluate(() => tour.close?.());

      const appVersion = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version;
      await page.waitForFunction(() => /^SimHub v/.test(document.getElementById('user-dropdown-version')?.textContent), { timeout: 5000 }).catch(() => {});
      const shown = await page.$eval('#user-dropdown-version', el => el.textContent);
      check(shown.startsWith(`SimHub v${appVersion}-dev`), `Signed in, the menu shows the version, marked as a development build (${shown})`);

      // A scenario to export as PDF, created through the page's own API client.
      const created = await page.evaluate(() => api.createScenario({ code: 'SEC-PDF', title: 'Security PDF check', overview: { summary: 'CSP check' } }).then(s => s.id).catch(e => 'ERR ' + e.message));
      check(!String(created).startsWith('ERR'), `The web client can save changes with its CSRF token (${created})`);
      await page.goto(`${A.base}/#/scenarios/${created}`, { waitUntil: 'networkidle2' });
      await page.waitForSelector('#btn-export-pdf', { timeout: 8000 }).catch(() => {});
      // The export says "Downloaded “name.pdf”" once html2pdf has built and
      // saved the file, or explains the failure.
      await page.waitForSelector('#scenario-detail-content .doc-title', { timeout: 8000 }).catch(() => {});
      await page.$eval('#btn-export-pdf', b => b.click());
      const pdfToast = await page.waitForFunction(() => /Downloaded|Couldn’t create the PDF/.test(document.getElementById('toast-container').innerText), { timeout: 30000 })
        .then(() => page.$eval('#toast-container', t => t.innerText)).catch(() => '');
      const pdfState = /Downloaded/.test(pdfToast) ? '' : ` [${pdfToast} | ${await page.evaluate(() => [document.querySelector('.view-section.active')?.id, document.getElementById('btn-export-pdf')?.disabled, document.querySelector('[class*=tour]')?.className, location.hash].join(', '))}]`;
      check(/Downloaded .*\.pdf/.test(pdfToast), `PDF export works under the Content Security Policy${pdfState}`);

      // Visit the admin pages so their markup and handlers run under the CSP.
      await page.goto(`${A.base}/#/users`, { waitUntil: 'networkidle2' });
      await page.waitForSelector('#audit-tbody tr', { timeout: 8000 }).catch(() => {});
      check(await page.$$eval('#audit-tbody tr', rows => rows.length) > 0, 'The audit log appears on the Users page');
      await page.click('#nav-btn-reviews');
      await wait(400);
      check(await page.$eval('#view-reviews', el => el.classList.contains('active')), 'Navigation buttons work without inline handlers');
      check(cspErrors.length === 0, `No Content Security Policy violations in the browser${cspErrors.length ? ': ' + cspErrors[0] : ''}`);
      check(pageErrors.length === 0, `No script errors${pageErrors.length ? ': ' + pageErrors[0] : ''}`);
      await browser.close();
    }

    // ------------------------------------------------------------------
    console.log('\nCSRF and cross-site requests');
    if (adminCookie) {
      r = await call(A.base, 'POST', '/api/scenarios', { headers: { Cookie: adminCookie }, body: { code: 'SEC-CSRF', title: 'No token' } });
      check(r.status === 403, 'A cookie request without the CSRF token is refused');
      r = await call(A.base, 'GET', '/api/me', { headers: { Cookie: adminCookie } });
      check(r.status === 200 && !!r.body?.csrfToken, 'Reads work with the cookie, and /api/me gives the page its CSRF token');
      r = await call(A.base, 'POST', '/api/scenarios', { headers: { Cookie: adminCookie, 'X-CSRF-Token': 'wrong' }, body: { code: 'SEC-CSRF', title: 'Bad token' } });
      check(r.status === 403, 'A wrong CSRF token is refused');
      const raw = adminCookie.split('=').slice(1).join('=');
      r = await call(A.base, 'GET', '/api/me', { token: raw });
      check(r.status === 401, 'A browser session token cannot be replayed as a bearer token');
    }
    r = await call(A.base, 'POST', '/api/login', { headers: { Origin: 'https://evil.example' }, body: { email: 'boss@example.org', password: 'a-long-passphrase' } });
    check(r.status === 403, 'A sign-in posted from another site is refused');
    r = await call(A.base, 'POST', '/api/login', { headers: { Origin: A.base }, body: { email: 'boss@example.org', password: 'a-long-passphrase' } });
    check(r.status === 200 && !!r.body?.token, 'A same-origin or script sign-in gets a bearer token');
    const bossToken = r.body?.token;
    const res = await fetch(A.base + '/');
    const csp = res.headers.get('content-security-policy') || '';
    check(/script-src 'self'(;|$)/.test(csp) && !/unsafe-inline[^;]*;/.test(csp.split('script-src')[1].split(';')[0] + ';'), 'The CSP allows only same-origin scripts');
    check(/frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp), 'The CSP forbids framing and plugins');
    check(res.headers.get('cross-origin-opener-policy') === 'same-origin', 'Cross-Origin-Opener-Policy is set');

    // ------------------------------------------------------------------
    console.log('\nTwo-step sign-in');
    r = await call(A.base, 'POST', '/api/me/mfa/setup', { token: bossToken });
    const secret = r.body?.secret;
    check(!!secret && /^otpauth:\/\/totp\//.test(r.body?.otpauthUri || ''), 'Setup returns a secret and an otpauth address');
    r = await call(A.base, 'POST', '/api/me/mfa/enable', { token: bossToken, body: { code: '000000' } });
    check(r.status === 400, 'A wrong code does not turn it on');
    const now = Date.now();
    r = await call(A.base, 'POST', '/api/me/mfa/enable', { token: bossToken, body: { code: totp.codeAt(secret, totp.counterAt(now)) } });
    const recovery = r.body?.recoveryCodes || [];
    check(r.status === 200 && recovery.length === 10, 'The current code turns it on and returns 10 recovery codes');
    r = await call(A.base, 'POST', '/api/login', { body: { email: 'boss@example.org', password: 'a-long-passphrase' } });
    check(r.body?.mfaRequired === true && !r.body?.token, 'Signing in now stops at the second step, without a session');
    const mfaToken = r.body?.mfaToken;
    r = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken, code: totp.codeAt(secret, totp.counterAt(now)) } });
    check(r.status === 401, 'The code used to turn it on cannot be replayed');
    r = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken, code: totp.codeAt(secret, totp.counterAt(now) + 1) } });
    check(r.status === 200 && !!r.body?.token, 'The next code completes sign-in');
    r = await call(A.base, 'POST', '/api/login', { body: { email: 'boss@example.org', password: 'a-long-passphrase' } });
    r = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken: r.body?.mfaToken, recoveryCode: recovery[0].toUpperCase() } });
    check(r.status === 200, 'A recovery code signs in');
    r = await call(A.base, 'POST', '/api/login', { body: { email: 'boss@example.org', password: 'a-long-passphrase' } });
    const t2 = r.body?.mfaToken;
    r = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken: t2, recoveryCode: recovery[0] } });
    check(r.status === 401, 'A recovery code works only once');
    for (let i = 0; i < 4; i++) r = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken: t2, code: '123456' } });
    r = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken: t2, code: '123456' } });
    check(r.status === 401 && r.body?.restart === true, 'Too many wrong codes end the attempt');

    // Each correct password used to reset the limit and buy five more
    // guesses, so the code could be guessed over enough sign-ins. A fresh
    // account, so the limits it reaches don't affect the tests below.
    const guesser = { email: 'guesser@example.org', password: 'guesser-passphrase' };
    await call(A.base, 'POST', '/api/users', { token: bossToken, body: { email: guesser.email, name: 'Guesser', role: 'Read-Only', password: 'guesser-temp-pass' } });
    let g = await call(A.base, 'POST', '/api/login', { body: { email: guesser.email, password: 'guesser-temp-pass' } });
    const gToken = g.body?.token;
    await call(A.base, 'POST', '/api/me/password', { token: gToken, body: { currentPassword: 'guesser-temp-pass', newPassword: guesser.password } });
    const gSecret = (await call(A.base, 'POST', '/api/me/mfa/setup', { token: gToken })).body?.secret;
    await call(A.base, 'POST', '/api/me/mfa/enable', { token: gToken, body: { code: totp.codeAt(gSecret, totp.counterAt(Date.now())) } });
    let wrongCodesTried = 0;
    for (let i = 0; i < 4; i++) {
      g = await call(A.base, 'POST', '/api/login', { body: guesser });
      if (!g.body?.mfaToken) break;
      for (let k = 0; k < 3; k++) {
        const step = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken: g.body.mfaToken, code: '000000' } });
        // A wrong code that was actually checked (not an ended attempt).
        if (step.status === 401 && !step.body?.restart) wrongCodesTried++;
      }
    }
    check(wrongCodesTried === 10, 'Wrong codes are limited per account, however many times the password is entered');
    g = await call(A.base, 'POST', '/api/login', { body: guesser });
    check(g.status === 429 && !g.body?.mfaToken, 'At the limit, even the right password cannot start another attempt');

    // ------------------------------------------------------------------
    console.log('\nBrowser: two-step sign-in screens');
    if (chromePath) {
      // A new Editor, created by the admin, rotates their provisional password.
      const signInBoss = async () => {
        const first = await call(A.base, 'POST', '/api/login', { body: { email: 'boss@example.org', password: 'a-long-passphrase' } });
        const step = await call(A.base, 'POST', '/api/login/mfa', { body: { mfaToken: first.body?.mfaToken, recoveryCode: recovery[2] } });
        return step.body?.token;
      };
      const adminT = await signInBoss();
      await call(A.base, 'POST', '/api/users', { token: adminT, body: { email: 'carer@example.org', name: 'Carer', role: 'Read-Only', password: 'temporary-pass' } });
      const cl = await call(A.base, 'POST', '/api/login', { body: { email: 'carer@example.org', password: 'temporary-pass' } });
      await call(A.base, 'POST', '/api/me/password', { token: cl.body?.token, body: { currentPassword: 'temporary-pass', newPassword: 'carer-passphrase' } });
      await call(A.base, 'PUT', '/api/me/tour', { token: cl.body?.token, body: { seen: true } });

      const puppeteer = require('puppeteer-core');
      const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1280, height: 860 } });
      const page = await browser.newPage();
      const cspErrors = [];
      page.on('console', m => { if (/Content Security Policy|Refused to/.test(m.text())) cspErrors.push(m.text()); });
      const signInForm = async (password) => {
        await page.goto(A.base, { waitUntil: 'networkidle2' });
        await page.waitForSelector('#login-form:not([hidden])');
        await page.type('#login-email', 'carer@example.org');
        await page.type('#login-password', password);
        await page.click('#login-form button[type=submit]');
      };
      await signInForm('carer-passphrase');
      await page.waitForFunction(() => document.getElementById('app-shell').style.display === 'grid', { timeout: 8000 }).catch(() => {});
      await page.waitForSelector('#user-chip', { visible: true });
      await page.click('#user-chip');
      await page.waitForSelector('#user-dropdown', { visible: true });
      await page.click('[data-click="components.openMfaModal"]');
      await page.waitForSelector('#mfa-start', { timeout: 5000 });
      await page.click('#mfa-start');
      await page.waitForSelector('#mfa-secret', { timeout: 5000 });
      check(await page.$('.mfa-qr svg') !== null, 'Set-up shows a QR code drawn in the browser');
      const shownSecret = (await page.$eval('#mfa-secret', el => el.textContent)).replace(/\s/g, '');
      await page.type('#mfa-enable-code', totp.codeAt(shownSecret, totp.counterAt(Date.now())));
      await page.click('#mfa-enable-form button[type=submit]');
      await page.waitForSelector('.mfa-codes', { timeout: 5000 }).catch(() => {});
      const codes = await page.$eval('.mfa-codes', el => el.textContent.trim().split('\n')).catch(() => []);
      check(codes.length === 10, 'Turning it on shows 10 recovery codes once');
      await page.click('#mfa-codes-done');
      await page.waitForSelector('#modal-container', { hidden: true });
      await page.click('#user-chip');
      await page.waitForSelector('#user-dropdown', { visible: true });
      await page.click('[data-click="app.logout"]');
      await page.waitForSelector('#login-screen', { visible: true });

      await signInForm('carer-passphrase');
      await page.waitForSelector('#mfa-form:not([hidden])', { timeout: 5000 }).catch(() => {});
      check(await page.$eval('#mfa-form', f => !f.hidden) && await page.$eval('#app-shell', el => el.style.display === 'none'), 'Signing in asks for the code before opening SimHub');
      await page.type('#mfa-code', '000000');
      await page.click('#mfa-form button[type=submit]');
      await page.waitForSelector('#mfa-error:not([hidden])', { timeout: 5000 }).catch(() => {});
      check(await page.$eval('#mfa-error', el => !el.hidden && /isn’t right/.test(el.textContent)), 'A wrong code is explained in the form');
      await page.$eval('#mfa-code', el => { el.value = ''; });
      await page.type('#mfa-code', totp.codeAt(shownSecret, totp.counterAt(Date.now()) + 1));
      await page.click('#mfa-form button[type=submit]');
      await page.waitForFunction(() => document.getElementById('app-shell').style.display === 'grid', { timeout: 8000 }).catch(() => {});
      check(await page.$eval('#app-shell', el => el.style.display === 'grid'), 'The right code opens SimHub');
      check(cspErrors.length === 0, 'No Content Security Policy violations on the two-step screens');
      await browser.close();
    }

    // ------------------------------------------------------------------
    console.log('\nAudit trail');
    const verify = verifyAuditDir(path.join(dirA, 'audit'));
    check(verify.ok && verify.entries > 10, `The audit chain verifies (${verify.entries} entries)`);
    const lines = fs.readFileSync(path.join(dirA, 'audit', fs.readdirSync(path.join(dirA, 'audit'))[0]), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const events = new Set(lines.map(e => e.event));
    ['setup.code_rejected', 'setup.admin_provisioned', 'auth.login', 'auth.login_failed', 'security.cross_origin_blocked', 'security.csrf_rejected', 'mfa.enable', 'auth.mfa_failed', 'auth.mfa_recovery_code_used']
      .forEach(ev => check(events.has(ev), `Records ${ev}`));
    check(!lines.some(e => JSON.stringify(e).includes('a-long-passphrase')), 'Passwords never appear in the audit log');
    check((fs.statSync(path.join(dirA, 'users.json')).mode & 0o077) === 0, 'users.json is readable by its owner only');
    const sessions = fs.readFileSync(path.join(dirA, 'sessions.json'), 'utf8');
    check(!!bossToken && !sessions.includes(bossToken), 'sessions.json stores token hashes, not tokens');
    const file = path.join(dirA, 'audit', fs.readdirSync(path.join(dirA, 'audit'))[0]);
    const tampered = fs.readFileSync(file, 'utf8').split('\n');
    tampered.splice(2, 1);
    fs.writeFileSync(file, tampered.join('\n'));
    check(!verifyAuditDir(path.join(dirA, 'audit')).ok, 'Removing an entry breaks the chain');

    // ------------------------------------------------------------------
    console.log('\nDefault administrator on a new install');
    const dirE = tempDir();
    let E = await startServer(dirE);
    servers.push(E);
    check(!E.output().includes(SETUP_CODE), 'A new install is seeded instead of offering a setup code');
    r = await call(E.base, 'GET', '/api/setup');
    check(r.body?.setupRequired === false, 'No first-time setup is needed');
    r = await call(E.base, 'POST', '/api/login', { body: { email: 'admin@simhub.local', password: 'admin123@' } });
    check(r.status === 200 && r.body?.user?.role === 'Admin', 'The default administrator can sign in');
    check(r.body?.user?.mustChangePassword === true, 'It is told to change its password');
    const defaultToken = r.body?.token;
    r = await call(E.base, 'GET', '/api/scenarios', { token: defaultToken });
    check(r.status === 403 && r.body?.mustChangePassword === true, 'Nothing else works until the password is changed');
    r = await call(E.base, 'GET', '/api/version', { token: defaultToken });
    check(r.status === 200 && r.body?.version === JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version,
      'The version can be checked before the password is changed (to quote it when asking for help)');
    r = await call(E.base, 'POST', '/api/me/password', { token: defaultToken, body: { currentPassword: 'admin123@', newPassword: 'admin123@' } });
    check(r.status === 400, 'The default cannot be kept as the new password');
    r = await call(E.base, 'POST', '/api/me/password', { token: defaultToken, body: { currentPassword: 'admin123@', newPassword: 'my-own-passphrase' } });
    check(r.status === 200, 'The password can be changed');
    r = await call(E.base, 'GET', '/api/scenarios', { token: defaultToken });
    check(r.status === 200, 'The account works normally afterwards');
    E.child.kill();
    E = await startServer(dirE);
    servers.push(E);
    r = await call(E.base, 'POST', '/api/login', { body: { email: 'admin@simhub.local', password: 'admin123@' } });
    check(r.status === 401, 'A restart does not put the default password back');
    r = await call(E.base, 'POST', '/api/login', { body: { email: 'admin@simhub.local', password: 'my-own-passphrase' } });
    check(r.status === 200 && r.body?.user?.mustChangePassword === false, 'The new password survives a restart');

    // ------------------------------------------------------------------
    console.log('\nFail-closed account storage');
    const dirB = tempDir();
    fs.writeFileSync(path.join(dirB, 'users.json'), '{ "half-written": ');
    const B = await startServer(dirB);
    check(B.exitCode === 1, 'A corrupt users.json stops the server instead of resetting accounts');
    check(fs.readFileSync(path.join(dirB, 'users.json'), 'utf8').startsWith('{ "half-written"'), 'The damaged file is left untouched for recovery');
    fs.writeFileSync(path.join(dirB, 'users.json'), '[]');
    const B2 = await startServer(dirB);
    check(B2.exitCode === 1, 'An accounts file of the wrong shape also stops the server');

    // ------------------------------------------------------------------
    console.log('\nAccounts left on published defaults');
    const dirC = tempDir();
    const legacyHash = (p) => { const salt = crypto.randomBytes(16).toString('hex'); return `scrypt$${salt}$${crypto.scryptSync(p, salt, 64).toString('hex')}`; };
    fs.writeFileSync(path.join(dirC, 'users.json'), JSON.stringify({
      'admin@simhub.local': { email: 'admin@simhub.local', password: legacyHash('admin123'), role: 'Admin', name: 'Administrator', mustChangePassword: true }
    }));
    const C = await startServer(dirC);
    servers.push(C);
    r = await call(C.base, 'POST', '/api/login', { body: { email: 'admin@simhub.local', password: 'admin123' } });
    check(r.status === 403, 'An unrotated default admin can no longer be claimed by signing in first');
    r = await call(C.base, 'GET', '/api/setup');
    check(r.body?.setupRequired === true && C.output().includes(SETUP_CODE), 'The server falls back to setup-code provisioning');

    // ------------------------------------------------------------------
    console.log('\nEnvironment provisioning and absolute session expiry');
    const dirD = tempDir();
    const D = await startServer(dirD, { SIMHUB_ADMIN_EMAIL: 'ops@example.org', SIMHUB_ADMIN_PASSWORD: 'ops-passphrase', SIMHUB_SESSION_IDLE_HOURS: '0.0015', SIMHUB_SESSION_MAX_HOURS: '0.003' });
    servers.push(D);
    check(!D.output().includes(SETUP_CODE), 'With SIMHUB_ADMIN_EMAIL set, no setup code is offered');
    r = await call(D.base, 'POST', '/api/login', { body: { email: 'ops@example.org', password: 'ops-passphrase' } });
    check(r.status === 200, 'The administrator from the environment can sign in');
    const t = r.body?.token;
    const expiresAt = Date.parse(r.body?.session?.expiresAt);
    check(expiresAt - Date.now() < 11000 && expiresAt - Date.now() > 9000, 'The session reports its fixed end time');
    let alive = true;
    for (let i = 0; i < 6; i++) {
      await wait(2000);
      alive = (await call(D.base, 'GET', '/api/me', { token: t })).status === 200;
    }
    check(!alive, 'A session ends at its fixed limit even while in constant use');
  } finally {
    servers.forEach(s => s.child?.kill());
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch(err => { console.error(err); process.exit(1); });
