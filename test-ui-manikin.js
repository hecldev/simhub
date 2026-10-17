// Browser tests for manikin programming: the Manikin panel in each phase of
// the editor (live readout of the observations, problems, settings saved and
// reloaded unchanged), the scenario page's Manikin tab (state table, carried
// values, export check, Export for LLEAP downloading a theme), versions
// (kept on a version change, compared, exported), the bulk export dialog and
// the import dialog, and the phone layout.
//
// Every fixture is fictional and created here ("MKQA" codes), then deleted
// and erased at the end. Run it against a disposable copy of the data:
// PORT=3000 npm run test:manikin. Set SCREENSHOT_DIR to save screenshots.

const puppeteer = require('puppeteer-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readZip } = require('./exporters/zip');
const { getChromePath, ensureRotatedLogin, skipTour } = require('./dev-helpers');

const PORT = process.env.PORT || 3000;
const URL = `http://localhost:${PORT}`;
const SHOTS = process.env.SCREENSHOT_DIR;

let passed = 0, failed = 0;
function check(ok, label) {
  if (ok) { passed++; console.log(`✅ ${label}`); }
  else { failed++; console.error(`❌ FAIL: ${label}`); }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function api(method, url, body, token) {
  const res = await fetch(`${URL}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}

const FIXTURE = {
  id: 'scenario_mkqa_01', code: 'MKQA-01', title: 'MKQA Fictional Chest Pain', version: '1.0',
  overview: { summary: 'Fictional fixture for manikin tests. Not for teaching.', targetLearners: 'QA', duration: 15, debriefDuration: 20 },
  patientInfo: { demographics: { name: 'Alex Fictional', age: '60 yrs', sex: 'Male', weight: '80 kg' }, background: { allergies: 'None known' } },
  progression: [
    { phaseName: 'Phase 1 - Baseline', trigger: 'Start', duration: '3 min', vitals: { hr: '110', rr: '24', spo2: '94', bp: '130/80', temp: '37.0', gcs: '15' } },
    { phaseName: 'Phase 2 - Arrest', trigger: 'At 3 minutes', duration: '5 min', vitals: { hr: '', rr: '0', spo2: '', bp: '', temp: '', gcs: '3' } }
  ]
};

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) { console.error('Chrome not found. Set CHROME_PATH.'); process.exit(1); }
  const login = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  const token = login.body.token;
  await skipTour(URL, token);
  await api('DELETE', `/api/scenarios/${FIXTURE.id}`, null, token);
  await api('DELETE', `/api/recycle-bin/${FIXTURE.id}`, null, token);
  check((await api('POST', '/api/scenarios', FIXTURE, token)).status === 201, 'Fixture: a scenario with two phases is created');

  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-mk-'));
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1440, height: 900 } });
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const shot = async (name, opts = {}) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name), ...opts }); };
  const setValue = (sel, value) => page.$eval(sel, (el, v) => { el.value = v; ['input', 'change'].forEach(e => el.dispatchEvent(new Event(e, { bubbles: true }))); }, value);
  const waitForDownload = async (pattern, ms = 10000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const hit = fs.readdirSync(downloads).find(f => pattern.test(f) && !f.endsWith('.crdownload'));
      if (hit) return path.join(downloads, hit);
      await wait(150);
    }
    return null;
  };
  // Click as a person would: with the target in the middle of the screen.
  const tap = async (sel) => { await page.waitForSelector(sel, { visible: true }); await page.$eval(sel, el => el.scrollIntoView({ block: 'center' })); await page.click(sel); };
  const openScenario = async (view) => {
    await page.evaluate((id, v) => { location.hash = `#/scenarios/${id}?view=${v}`; }, FIXTURE.id, view);
    await page.waitForSelector(`#detail-panel-${view}:not([hidden])`);
    await wait(500);
  };

  try {
    await page.goto(URL, { waitUntil: 'networkidle2' });
    await page.evaluate((t, u) => { localStorage.setItem('simhub_token', t); localStorage.setItem('simhub_user', JSON.stringify(u)); }, token, login.body.user);
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-dashboard.active');

    // --- 1. The editor's Manikin panel
    console.log('\nEditor');
    await page.evaluate((id) => components.editScenarioForm(id), FIXTURE.id);
    await page.waitForSelector('#view-scenario-form.active');
    await page.evaluate(() => components.goToStep('tab-progression'));
    check(await page.$eval('#form-manikin-model', el => el.value) === 'SimMan3G', 'The Progression step has a Simulator choice, SimMan 3G by default');
    check(await page.evaluate(() => components.isEditorDirty()) === false, 'Opening a scenario without manikin settings leaves nothing unsaved');
    await page.evaluate(() => { components.phaseCards()[0].querySelector('.phase-manikin').open = true; });
    await wait(100);
    check(await page.evaluate(() => components.phaseCards().every(c => c.querySelector('.phase-manikin').open)), 'Opening Manikin in one phase opens it in every phase');
    const [p1, p2] = await page.$$('#phases-repeater > .phase-editor');
    check(/HR 110 · BP 130\/80 · RR 24 · SpO₂ 94% · Temp 37/.test(await p1.$eval('.mk-readout', el => el.textContent)), 'The panel says what the observations will set');
    await p1.$eval('.phase-vital-bp', el => { el.value = '130'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    check(/has no diastolic/.test(await p1.$eval('.mk-readout', el => el.textContent)), 'A BP without a diastolic is flagged as it is typed');
    await p1.$eval('.phase-vital-bp', el => { el.value = '130/80'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await p1.$eval('[data-mk-key="rhythm"]', el => { el.value = 'sinus-ischaemia'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await p1.$eval('[data-mk-key="etco2"]', el => { el.value = '35'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await p2.$eval('[data-mk-key="rhythm"]', el => { el.value = 'vf'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await p2.$eval('.phase-mk-trend', el => { el.value = '60'; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await p2.$eval('.phase-mk-notes', el => { el.value = 'Start CPR prompt'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    check(await page.evaluate(() => components.isEditorDirty()) === true, 'Changing a manikin setting counts as an unsaved change');
    check(/1 more setting/.test(await p1.$eval('.phase-mk-summary', el => el.textContent)) && /VF|fibrillation/i.test(await p2.$eval('.phase-mk-summary', el => el.textContent)), 'The folded Manikin line says what each phase sets');
    await shot('manikin-editor.png', { fullPage: true });
    await tap('#btn-save-draft');
    await page.waitForFunction(() => /Saved at/.test(document.getElementById('editor-save-state').textContent), { timeout: 8000 });
    const saved = (await api('GET', `/api/scenarios/${FIXTURE.id}`, null, token)).body;
    check(saved.progression[0].manikin?.settings?.rhythm === 'sinus-ischaemia' && saved.progression[0].manikin.settings.etco2 === 35, 'Phase 1 saves its rhythm and EtCO₂ (as a number)');
    check(saved.progression[1].manikin?.settings?.rhythm === 'vf' && saved.progression[1].manikin.trendSeconds === 60 && saved.progression[1].manikin.notes === 'Start CPR prompt', 'Phase 2 saves its rhythm, trend and notes');
    check(saved.manikin?.model === 'SimMan3G', 'The simulator is saved');
    await page.evaluate((id) => components.editScenarioForm(id), FIXTURE.id);
    await page.waitForSelector('#view-scenario-form.active');
    await wait(300);
    check(await page.evaluate(() => components.isEditorDirty()) === false, 'Reopened, the saved manikin settings show no unsaved changes');
    check(await page.$eval('#phases-repeater > .phase-editor:nth-child(2) .phase-mk-trend', el => el.value) === '60', 'Reopened, the trend is shown as saved');

    // --- 2. The Manikin tab
    console.log('\nManikin tab');
    await page.evaluate(() => app.navigate('dashboard'));
    await wait(300);
    await openScenario('manikin');
    check(await page.$eval('#detail-tab-manikin', el => el.getAttribute('aria-selected')) === 'true', 'The Manikin tab opens from the address');
    check(await page.$eval('#btn-export-pdf', el => el.disabled), 'Download PDF is disabled on the Manikin tab');
    check(/Ready to export/.test(await page.$eval('#manikin-root', el => el.textContent)), 'A complete scenario says it is ready to export');
    const table = await page.$$eval('.mk-table tbody tr', rows => rows.map(r => [...r.children].map(c => ({ t: c.textContent.trim(), carried: c.classList.contains('is-carried') }))));
    const row = (label) => table.find(r => r[0].t === label);
    check(row('Heart rhythm')?.[1].t === 'Sinus Rhythm, Ischemia' && row('Heart rhythm')?.[2].t === 'Ventricular Fibrillation Rhythm (VF)', 'Rhythms are listed per phase in LLEAP\'s words');
    check(row('Systolic BP')?.[2].carried === true && /130/.test(row('Systolic BP')?.[2].t), 'A value carried from phase 1 is shown, marked as carried');
    check(/^0 bpm\s*set by rhythm$/.test(row('Heart rate')?.[2].t || ''), 'In VF the heart rate is 0, marked as set by the rhythm');
    check(row('Values change')?.[2].t === 'Over 1 min', 'The trend is shown in words');
    await shot('manikin-tab.png', { fullPage: true });
    await tap('[data-mk="export"]');
    const thx = await waitForDownload(/^MKQA-01 - MKQA Fictional Chest Pain\.thx$/);
    check(!!thx, 'Export for LLEAP downloads a theme named after the code and title');
    if (thx) {
      const xml = readZip(fs.readFileSync(thx)).find(e => e.name === 'Scenario.xml')?.data.toString() || '';
      check(/NewValue="SINUS_ISCHAEMIA"/.test(xml) && /NewValue="VF"/.test(xml) && /<Trend CurveType="LINEAR" Duration_Seconds="60"\/>/.test(xml), 'The theme has both frames with their rhythms and trend');
    }

    // A problem blocks the export and says so.
    const broken = JSON.parse(JSON.stringify(saved));
    broken.progression[1].vitals.spo2 = 'unrecordable';
    await api('PUT', `/api/scenarios/${FIXTURE.id}`, broken, token);
    await page.evaluate(() => app.navigate('dashboard'));
    await wait(300);
    await openScenario('manikin');
    check(/SpO₂ “unrecordable” isn't a number the manikin can use/.test(await page.$eval('.mk-check.is-error', el => el.textContent)), 'A value the manikin can\'t use is explained');
    check(await page.$eval('[data-mk="export"]', el => el.getAttribute('aria-disabled')) === 'true', 'Export is held back while there are problems');

    // --- 3. Versions
    console.log('\nVersions');
    const v2 = JSON.parse(JSON.stringify(saved));
    v2.version = '2.0';
    v2.progression[0].vitals.hr = '125';
    await api('PUT', `/api/scenarios/${FIXTURE.id}`, v2, token);
    await page.evaluate(() => app.navigate('dashboard'));
    await wait(300);
    await openScenario('manikin');
    await page.waitForSelector('[data-mk="compare"]');
    const versions = await page.$$eval('.mk-version', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
    check(/Version 2\.0 Current/.test(versions[0]) && /Version 1\.0 Replaced by 2\.0/.test(versions[1]), 'The current version and the one it replaced are listed');
    await tap('[data-mk="compare"]');
    await page.waitForSelector('.mk-diff-table');
    const diff = await page.$$eval(".mk-diff-table tbody tr", rows => rows.map(r => [...r.children].map(c => c.textContent.trim()).join(" ")));
    check(diff.some(d => /Heart rate 110 bpm 125 bpm/.test(d)), 'Compare shows the heart rate change between versions');
    await shot('manikin-compare.png');
    await tap('#mk-compare-export');
    check(!!(await waitForDownload(/^MKQA-01 - MKQA Fictional Chest Pain \(\d+\)\.thx$|^MKQA-01 - MKQA Fictional Chest Pain\.thx$/)), 'An earlier version can be exported from the comparison');
    await page.evaluate(() => components.closeModal());

    // --- 4. Bulk export and import dialogs
    console.log('\nBulk export and import');
    await page.evaluate(() => components.openProgramme(null));
    await page.waitForSelector('#view-programme.active');
    check(await page.$eval('#btn-import-lleap', el => el.style.display !== 'none'), 'Admins see Import LLEAP themes');
    await page.evaluate((id) => components.openBulkLleapExport([id]), FIXTURE.id);
    await page.waitForSelector('#mk-bulk-go');
    check(/1 theme file/.test(await page.$eval('.modal-lede', el => el.textContent)), 'The bulk dialog says what the ZIP will hold');
    for (const f of fs.readdirSync(downloads)) fs.rmSync(path.join(downloads, f));
    await tap('#mk-bulk-go');
    const zip = await waitForDownload(/^SimHub LLEAP themes .*\.zip$/);
    check(!!zip && readZip(fs.readFileSync(zip)).some(e => e.name === 'manifest.csv'), 'Bulk export downloads a ZIP with a manifest');
    await page.evaluate(() => components.openLleapImport(null));
    await page.waitForSelector('#mk-import-files');
    check(await page.$eval('#mk-import-files', el => el.accept.includes('.thx') && el.multiple), 'The import dialog takes several .thx files');
    await page.evaluate(() => components.closeModal());

    // --- 5. Phone
    console.log('\nPhone');
    await page.setViewport({ width: 375, height: 812 });
    await openScenario('manikin');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth ? [] : [...document.querySelectorAll('#view-scenario-detail *')]
      .filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && e.getClientRects().length && !e.closest('.mk-table-wrap'))
      .slice(0, 5).map(e => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}`));
    check(wide.length === 0, `The Manikin tab doesn't scroll sideways on a phone${wide.length ? ` (too wide: ${wide.join(', ')})` : ''}`);
    check(await page.evaluate(() => { const r = document.getElementById('detail-tab-manikin').getBoundingClientRect(); return r.right <= window.innerWidth; }), 'All four tabs fit on a phone');
    await shot('manikin-phone.png', { fullPage: true });

    check(pageErrors.length === 0, `No page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`);
  } finally {
    await browser.close();
    fs.rmSync(downloads, { recursive: true, force: true });
    await api('DELETE', `/api/scenarios/${FIXTURE.id}`, null, token);
    await api('DELETE', `/api/recycle-bin/${FIXTURE.id}`, null, token);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch(err => { console.error(err); process.exit(1); });
