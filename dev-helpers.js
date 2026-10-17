// Shared helpers for the dev/test scripts (test-qa.js, test-ui-save.js,
// capture-screenshots.js). Not part of the runtime server and never copied
// into the Docker image.

const fs = require('fs');
const path = require('path');

// Find a local Chrome/Chromium executable for puppeteer-core across
// platforms. Set CHROME_PATH to override discovery entirely.
function getChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const commonPaths = process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ] : process.platform === 'win32' ? [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe')
  ] : [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];
  return commonPaths.find(p => p && fs.existsSync(p)) || null;
}

async function postJson(url, body, token = null) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  });
  let parsed = null;
  try { parsed = await res.json(); } catch { /* non-JSON body */ }
  return { status: res.status, body: parsed };
}

// SimHub ships no default accounts. Test runs start the server with
// SIMHUB_ADMIN_EMAIL / SIMHUB_ADMIN_PASSWORD set to the admin below (see
// `npm run dev`), and these helpers create the other test accounts through
// the admin API the first time they're needed.
const TEST_ADMIN = { email: 'admin@simhub.local', password: 'admin123' };
const TEST_ACCOUNTS = {
  'faculty@simhub.local': { name: 'Clinical Faculty', role: 'Read-Only' }
};

async function createTestAccount(baseUrl, email, password) {
  const spec = TEST_ACCOUNTS[email];
  if (!spec) return false;
  const admin = await ensureRotatedLogin(baseUrl, TEST_ADMIN.email, TEST_ADMIN.password);
  if (admin.status !== 200) return false;
  const res = await postJson(`${baseUrl}/api/users`, { email, password, ...spec }, admin.body.token);
  return res.status === 201;
}

// Admin-provisioned accounts start on a provisional password, and the
// server blocks every endpoint except the rotation flow until it is changed.
// For dev/test runs, rotate to a throwaway password and straight back: the
// account keeps its documented password but becomes fully usable.
async function ensureRotatedLogin(baseUrl, email, password) {
  const login = () => postJson(`${baseUrl}/api/login`, { email, password });
  let first = await login();
  if (first.status === 401 && await createTestAccount(baseUrl, email, password)) first = await login();
  if (first.status !== 200 || !first.body?.user?.mustChangePassword) return first;

  const temp = `Rotate!${Date.now()}`;
  const token = first.body.token;
  await postJson(`${baseUrl}/api/me/password`, { currentPassword: password, newPassword: temp }, token);
  await postJson(`${baseUrl}/api/me/password`, { currentPassword: temp, newPassword: password }, token);
  return login();
}

// New accounts are offered the welcome tour on first sign-in. Browser-driven
// scripts mark it seen so the tour doesn't cover the pages they drive.
async function skipTour(baseUrl, token) {
  await fetch(`${baseUrl}/api/me/tour`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ seen: true })
  });
}

// Sign a Puppeteer page in the way the web app does: with the HttpOnly
// session cookie a web sign-in returns. (A bearer token from postJson can't
// be used as a cookie: the server only accepts a token in the form it was
// issued.)
async function signInPage(page, baseUrl, email, password) {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SimHub-Client': 'web' },
    body: JSON.stringify({ email, password })
  });
  const cookie = res.headers.getSetCookie().map(c => c.split(';')[0]).find(c => /simhub_session=/.test(c));
  if (!cookie) throw new Error(`Browser sign-in failed for ${email}: HTTP ${res.status}`);
  const eq = cookie.indexOf('=');
  await page.setCookie({ name: cookie.slice(0, eq), value: cookie.slice(eq + 1), url: baseUrl, httpOnly: true, sameSite: 'Strict' });
}

module.exports = { getChromePath, postJson, ensureRotatedLogin, skipTour, signInPage };
