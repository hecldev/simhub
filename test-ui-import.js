// Browser test for Import from iRIS: a briefing PDF is built from the test
// fixture (so the run needs no real iRIS export), read in the browser with
// pdf.js, reviewed, assigned to a programme and imported as a draft with the
// PDF attached. Also: the page and the API are Admin-only.
//
// Fixtures are created and erased here. Run against a disposable copy of the
// data: PORT=3000 npm run test:import. Set SCREENSHOT_DIR to save screenshots.

const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { getChromePath, ensureRotatedLogin, skipTour, signInPage, postJson } = require('./dev-helpers');
const fixture = require('./test-fixtures/iris-briefing.json');

const PORT = process.env.PORT || 3000;
const URL = `http://localhost:${PORT}`;
const SHOTS = process.env.SCREENSHOT_DIR;
const FACULTY_PASSWORD = process.env.FACULTY_PASSWORD || 'faculty123';

let passed = 0, failed = 0;
const check = (ok, label) => { if (ok) { passed++; console.log(`  ✅ ${label}`); } else { failed++; console.log(`  ❌ ${label}`); } };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// A PDF laid out like an iRIS briefing: one line per paragraph, no wrapping
// (landscape, small type), a page break per fixture page.
async function buildPdf(browser, file) {
  const page = await browser.newPage();
  const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font: 8.5px/1.35 Helvetica, Arial, sans-serif; margin: 0; }
    section { page-break-after: always; }
    p { margin: 0 0 1px; white-space: nowrap; }
  </style></head><body>
    ${fixture.pages.map(lines => `<section>${lines.map(l => `<p>${escapeHtml(l)}</p>`).join('')}</section>`).join('')}
  </body></html>`;
  await page.setContent(html, { waitUntil: 'load' });
  await page.pdf({ path: file, format: 'A4', landscape: true, printBackground: false, preferCSSPageSize: true });
  await page.close();
}

(async () => {
  const chromePath = getChromePath();
  if (!chromePath) { console.error('Set CHROME_PATH to a Chrome/Chromium binary.'); process.exit(1); }
  const admin = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  if (admin.status !== 200) { console.error('Admin sign-in failed:', admin.status, admin.body); process.exit(1); }
  await skipTour(URL, admin.body.token);
  const adminToken = admin.body.token;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-iris-'));
  const pdfPath = path.join(tmp, fixture.fileName);
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1440, height: 900 } });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name), fullPage: true }); };
  let importedId = null;
  const programmes = await (await fetch(`${URL}/api/programmes`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
  const programme = programmes[0];

  try {
    await buildPdf(browser, pdfPath);
    check(fs.statSync(pdfPath).size > 10000, 'A briefing PDF was built from the fixture');

    // --- 1. The page and its route
    console.log('\nImport page');
    await page.goto(URL, { waitUntil: 'networkidle2' });
    await signInPage(page, URL, 'admin@simhub.local', 'admin123');
    await page.goto(`${URL}/#/import`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-iris-import.active', { timeout: 8000 });
    check(await page.$eval('#view-iris-import .page-title', el => el.textContent.trim()) === 'Import from iRIS', '#/import opens the Import from iRIS page for an Admin');
    check(await page.title() === 'Import from iRIS · SimHub', 'The tab title names the page');
    check(await page.$eval('#iris-review', el => el.hidden), 'The review table is hidden until a file is added');

    // --- 2. Read and review
    console.log('\nReading a briefing');
    const input = await page.$('#iris-files');
    await input.uploadFile(pdfPath);
    await page.waitForFunction(() => {
      const t = document.querySelector('#iris-rows tr .import-status')?.textContent || '';
      return /Ready|Not read|Not imported/.test(t);
    }, { timeout: 30000 });
    await wait(200);
    const statusText = await page.$eval('#iris-rows tr .import-status', el => el.textContent.trim());
    check(/Ready/.test(statusText), `The PDF is read in the browser and checked by the server (status: ${statusText})`);
    check(/Compromised SVT with Loss of Consciousness/.test(await page.$eval('#iris-rows .import-title', el => el.textContent)), 'The title comes from the briefing heading');
    const code = await page.$eval('#iris-rows .import-code', el => el.value);
    check(/^UHB-PG-/.test(code), `A code is proposed from the heading (${code})`);
    check(/6 phases/.test(await page.$eval('#iris-rows .import-meta', el => el.textContent)), 'Six states become six phases');
    check(/20 min run · 30 min debrief/.test(await page.$eval('#iris-rows .import-meta', el => el.textContent)), 'Run and debrief times come from the faculty script');
    await page.click('#iris-rows .import-details summary');
    await wait(100);
    const details = await page.$eval('#iris-rows .import-details', el => el.innerText);
    check(/Thomas Moore/.test(await page.$eval('#iris-rows .import-meta', el => el.textContent)) || /Cheryl Muir/.test(details), 'Patient and authors are shown');
    check(/HR 160/.test(details) && /BP 110\/70/.test(details), 'The baseline readings are shown');
    check(/5 mins \(no interventions\)/.test(details), 'Phase names are kept');
    check(/Still needed before it can be marked ready/.test(details), 'The row says which governance details are still needed');
    await shot('import-review.png');

    // A code someone else already uses is refused without importing
    console.log('\nCodes');
    const existing = await (await fetch(`${URL}/api/scenarios`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    if (existing.length) {
      await page.$eval('#iris-rows .import-code', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, existing[0].code);
      await page.click('#iris-import-btn');
      await page.waitForFunction(() => /Not imported/.test(document.querySelector('#iris-rows .import-status')?.textContent || ''), { timeout: 15000 });
      check(/already used/.test(await page.$eval('#iris-rows .import-error-line', el => el.textContent)), 'A code already in use is refused and the row says so');
      await page.$eval('#iris-rows .import-code', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, code);
    }

    // --- 3. Assign to a programme and import
    console.log('\nImporting');
    await page.select('#iris-all-programme', programme.id);
    await page.click('#iris-apply-all');
    check(await page.$eval('#iris-rows .import-programme', el => el.value) === programme.id, '"Apply to all" sets every row\'s programme');
    check(/Import 1 scenario as draft/.test(await page.$eval('#iris-import-label', el => el.textContent)), 'The button says what it will do');
    await page.click('#iris-import-btn');
    await page.waitForFunction(() => /Imported/.test(document.querySelector('#iris-rows .import-status')?.textContent || ''), { timeout: 20000 });
    await shot('import-done.png');
    importedId = await page.$eval('#iris-rows [data-open-scenario]', el => el.dataset.openScenario);
    check(!!importedId, 'The row links to the new scenario');
    check(await page.$eval('#iris-rows .import-code', el => el.disabled), 'An imported row can no longer be edited');

    const saved = await (await fetch(`${URL}/api/scenarios/${importedId}`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    check(saved.review?.status === 'draft' && saved.review?.createdVia === 'import', 'The scenario is a draft created by import');
    check(saved.review?.intendedProgrammeId === programme.id, 'It is intended for the chosen programme');
    check(saved.review?.importedFrom === fixture.fileName, 'The source file name is recorded');
    check(saved.code === code && saved.title === 'Compromised SVT with Loss of Consciousness', 'Code and title are saved');
    check(saved.progression.length === 6 && saved.progression[0].vitals.hr === '160', 'Phases and readings are saved');
    check(saved.handover.length === 1 && /Thomas Moore/.test(saved.handover[0].situation), 'The SBAR handover is saved');
    check(saved.debrief.analysis.some(a => a.focus === 'Technical skills') && saved.debrief.analysis.some(a => a.focus === 'Non-technical skills'), 'Debrief points are in the Diamond analysis');
    check(saved.versionHistory.some(v => /Imported from iRIS/.test(v.change)) && saved.versionHistory[0].date === '2022-07-07', 'The version history records authoring in iRIS and the import');
    const files = await (await fetch(`${URL}/api/scenarios/${importedId}/files`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    const fileList = Array.isArray(files) ? files : (files.files || []);
    check(fileList.length === 1 && /\.pdf$/i.test(fileList[0].name), 'The original PDF is attached to the scenario');
    const prog = (await (await fetch(`${URL}/api/programmes`, { headers: { Authorization: `Bearer ${adminToken}` } })).json()).find(p => p.id === programme.id);
    check(!prog.scenarioIds.includes(importedId), 'A draft does not join the programme until it is marked ready');

    // --- 4. The dashboard lists it among the drafts
    await page.evaluate(() => app.navigate('dashboard'));
    await wait(600);
    check(/Compromised SVT/.test(await page.$eval('#dashboard-drafts', el => el.innerText)), 'The dashboard drafts panel lists the import');

    // --- 5. Admin-only
    console.log('\nAccess');
    const faculty = await ensureRotatedLogin(URL, 'faculty@simhub.local', FACULTY_PASSWORD);
    if (faculty.status === 200) {
      const r = await postJson(`${URL}/api/import/iris/parse`, { fileName: 'x.pdf', pages: fixture.pages }, faculty.body.token);
      check(r.status === 403, 'A Read-Only user cannot use the import API');
    } else {
      console.log('  (faculty account unavailable; API access check skipped)');
    }
    const r2 = await postJson(`${URL}/api/import/iris/parse`, { fileName: 'x.pdf', pages: [] }, adminToken);
    check(r2.status === 400, 'Empty input is refused');

    check(pageErrors.length === 0, `No page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`);
  } catch (err) {
    failed++;
    console.error('  ❌ Unexpected error:', err);
  } finally {
    if (importedId) {
      await fetch(`${URL}/api/scenarios/${importedId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }).catch(() => {});
      await fetch(`${URL}/api/recycle-bin/${importedId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } }).catch(() => {});
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
