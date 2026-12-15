// Browser regression tests for the UI and UX fixes: library-wide search,
// field validation, unsaved-change tracking, missing-data wording, review
// status, editor step labels, layout at several widths, routes and dialogs.
//
// It creates its own fixtures (two "UXQA" programmes, one scenario shared by
// both and one in no programme) and deletes them at the end, so it never
// touches real teaching programmes. Run it against a disposable copy of the
// data: PORT=3000 npm run test:ux. Set SCREENSHOT_DIR to save screenshots.

const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { getChromePath, ensureRotatedLogin, skipTour, postJson, signInPage } = require('./dev-helpers');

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

const READY = {
  version: '1.0', authors: 'UXQA Author', clinicalReviewer: 'UXQA Clinician', educationalReviewer: 'UXQA Educator',
  overview: { summary: 'UXQA fixture. Not for teaching.', targetLearners: 'QA', modality: 'High-fidelity manikin', duration: 15, debriefDuration: 30, totalSessionTime: 60 },
  prebrief: { duration: 10 }
};
const SHARED = { id: 'scenario_uxqa_shared', code: 'UXQA-SHARED-01', title: 'UXQA Shared Cardiac Arrest', lastReviewed: '2019-01-01', nextReviewDue: '2020-01-01', ...READY };
const LOOSE = { id: 'scenario_uxqa_loose', code: 'UXQA-LOOSE-77', title: 'UXQA Unassigned Sepsis', overview: { ...READY.overview }, prebrief: { duration: 10 } };

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) { console.error('Chrome not found. Set CHROME_PATH.'); process.exit(1); }
  const login = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  const token = login.body.token;
  await skipTour(URL, token);

  // Fixtures
  for (const s of [SHARED, LOOSE]) await api('DELETE', `/api/scenarios/${s.id}`, null, token);
  await api('POST', '/api/scenarios', SHARED, token);
  await api('POST', '/api/scenarios', LOOSE, token);
  await api('POST', '/api/programmes?replace=true', { id: 'prog_uxqa_a', name: 'UXQA Programme A', scenarioIds: [SHARED.id] }, token);
  await api('POST', '/api/programmes?replace=true', { id: 'prog_uxqa_b', name: 'UXQA Programme B', scenarioIds: [SHARED.id] }, token);

  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1022, height: 800 } });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const shot = async (name, opts = {}) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name), ...opts }); };
  const text = () => page.evaluate(() => document.body.innerText);
  const view = () => page.evaluate(() => app.currentView);

  try {
    await page.goto(URL, { waitUntil: 'networkidle2' });
    await signInPage(page, URL, 'admin@simhub.local', 'admin123');
    await page.evaluate(() => localStorage.removeItem('simhub.detailView'));
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-dashboard.active');
    await wait(800);

    // --- 1. Search covers the whole library, once per scenario
    console.log('\nSearch');
    await page.type('#programme-search', 'uxqa-loose-77');
    await wait(300);
    let hits = await page.$$eval('[data-open-scenario]', els => els.map(e => ({ id: e.dataset.openScenario, text: e.innerText })));
    check(hits.length === 1 && hits[0].id === LOOSE.id && /Not in a programme/.test(hits[0].text), 'A scenario in no programme is found by its code (case-insensitive)');
    check(page.url().includes('q=uxqa-loose-77'), 'The search is kept in the address');
    await page.$eval('#programme-search', el => { el.value = ''; });
    await page.type('#programme-search', 'UXQA shared CARDIAC');
    await wait(300);
    hits = await page.$$eval('[data-open-scenario]', els => els.map(e => ({ id: e.dataset.openScenario, text: e.innerText })));
    check(hits.length === 1 && hits[0].id === SHARED.id, 'A scenario in two programmes appears once');
    check(/UXQA Programme A/.test(hits[0]?.text) && /UXQA Programme B/.test(hits[0]?.text), 'Its result lists both programmes');
    check(await page.$eval('[data-open-scenario] mark', el => !!el).catch(() => false), 'Matches are highlighted');
    await shot('search-global.png');
    await page.click('#btn-search-in-all');
    await wait(500);
    check(await view() === 'programme' && await page.$eval('#scenario-search', el => el.value) === 'UXQA shared CARDIAC', 'All scenarios opens with the same search applied');
    check((await page.$$('#scenarios-list .scenario-card')).length === 1, 'All scenarios shows the matching card');
    await page.click('#view-programme .search-clear');
    check(await page.$eval('#scenario-search', el => el.value) === '', 'The clear button empties the search');
    await page.evaluate(() => app.navigate('dashboard'));
    await page.$eval('#programme-search', el => { el.value = 'zzqx-nothing'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await wait(300);
    check(/across the whole library/.test(await text()), 'An empty result says what was searched');
    await page.evaluate(() => components.clearSearch('programme-search'));
    await wait(300);

    // --- 2. Review status: missing dates are not "all current"
    console.log('\nReview status');
    const attention = await page.$eval('#dashboard-attention', el => el.innerText);
    check(!/All clear/.test(attention) && /No valid review date/.test(attention), 'The home page does not claim all is clear when a review date is missing');
    await page.evaluate(() => components.openProgramme('prog_uxqa_a'));
    await wait(400);
    check(/Review overdue/.test(await page.$eval('#scenarios-list', el => el.innerText)), 'An overdue ISO review date shows as overdue');

    // --- 3. Missing allergy data
    console.log('\nMissing data');
    await page.evaluate(id => components.viewScenarioDetail(id), LOOSE.id);
    await page.waitForSelector('#view-scenario-detail.active');
    await wait(400);
    check(await page.evaluate(() => components.detailView) === 'brief', 'Brief is the first-use view');
    const brief = await page.$eval('#detail-panel-brief', el => el.innerText);
    check(/Allergies: not entered/i.test(brief) && !/No known allergies/i.test(brief), 'Blank allergies read "not entered", never "No known allergies"');
    check(/Incomplete/.test(await page.$eval('#scenario-detail-content', el => el.innerText)), 'A record missing governance details is marked incomplete');

    // --- 4. Routes
    console.log('\nRoutes');
    check(page.url().endsWith(`#/scenarios/${LOOSE.id}`), 'A scenario has its own address');
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-scenario-detail.active', { timeout: 8000 });
    check(await page.evaluate(() => components.currentScenarioId) === LOOSE.id, 'Reloading keeps the scenario open');
    await page.goBack();
    await wait(800);
    check(await view() === 'programme', 'Back returns to the list it came from');
    await page.goForward();
    await page.waitForSelector('#view-scenario-detail.active');
    check(true, 'Forward reopens the scenario');

    // --- 5. Editor: step labels, unsaved changes, dialogs, validation
    console.log('\nEditor');
    await page.click('#btn-edit-scenario');
    await page.waitForSelector('#view-scenario-form.active');
    await wait(300);
    const labels = await page.$$eval('#editor-steps .editor-tab', els => els.map(e => ({ text: e.textContent.replace(/\s+/g, ' ').trim(), shown: e.querySelector('.step-label').getBoundingClientRect().width > 0 })));
    check(labels.length === 8 && labels.every(l => l.shown), 'Every step shows its name at 1022px');
    const names = await page.$$eval('#editor-steps .editor-tab', els => els.map(e => e.getAttribute('aria-label')));
    check(names.every(n => /^Step \d of 8: \S.*, \S/.test(n)), 'Each step’s accessible name includes its number, name and status');
    await shot('editor-steps-1022.png', { clip: { x: 0, y: 0, width: 1022, height: 460 } });

    for (const step of ['tab-outcomes', 'tab-patient', 'tab-governance', 'tab-general']) await page.evaluate(s => components.switchEditorTab(s), step);
    await page.click('#view-scenario-form .page-actions .btn-secondary'); // Cancel
    await wait(400);
    check(await page.$eval('#modal-container', el => el.style.display) !== 'flex' && await view() === 'scenario-detail', 'Edit then Cancel with no changes (after switching steps) leaves without a warning');

    await page.click('#btn-edit-scenario');
    await page.waitForSelector('#view-scenario-form.active');
    await page.type('#form-title', ' (edited)');
    await page.focus('#view-scenario-form .page-actions .btn-secondary');
    await page.keyboard.press('Enter');
    await wait(300);
    check(await page.$eval('#modal-container', el => el.style.display) === 'flex', 'A real change asks before discarding');
    check(await page.evaluate(() => document.activeElement.id) === 'confirm-cancel-btn', 'The discard question starts on the safe choice');
    await page.keyboard.press('Escape');
    await wait(200);
    check(await page.$eval('#modal-container', el => el.style.display) === 'none', 'Escape dismisses the question');
    check(await page.evaluate(() => document.activeElement.id) === 'btn-editor-cancel', 'Focus returns to the control that opened it');
    check(await view() === 'scenario-form' && /\(edited\)/.test(await page.$eval("#form-title", el => el.value)), 'Keeping editing retains the change');

    // Validation: an impossible saved total (held as saved), negative run time
    await page.evaluate(() => { components.timingHold = true; const t = document.getElementById('form-totalSessionTime'); t.value = '5'; components.updateTimingUI(); });
    check(/shorter than prebrief \+ scenario \+ debrief/.test(await page.$eval('#session-hint', el => el.textContent)), 'A saved total shorter than its parts is kept and explained');
    await page.$eval('#form-duration', el => { el.value = '-5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => { components.timingHold = true; document.getElementById('form-totalSessionTime').value = '5'; });
    await page.click('#btn-save-scenario');
    await wait(500);
    const errState = await page.evaluate(() => {
      const d = document.getElementById('form-duration');
      return {
        invalid: d.getAttribute('aria-invalid'),
        described: (d.getAttribute('aria-describedby') || '').includes('form-duration-error'),
        message: document.getElementById('form-duration-error')?.textContent || '',
        focused: document.activeElement?.id,
        summary: document.getElementById('editor-errors').innerText
      };
    });
    check(errState.invalid === 'true' && errState.described && /Scenario run time/.test(errState.message), 'A negative run time is flagged on its field, linked for screen readers');
    check(errState.focused === 'form-duration', 'The first invalid field is focused');
    check(!/schema|GET \//i.test(await text()), 'No API or schema instructions appear');
    check(await page.$eval('#form-title', el => el.value).then(v => /\(edited\)/.test(v)), 'Entered values are kept after a failed save');
    await page.$eval('#form-duration', el => { el.value = '15'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => { components.timingHold = true; document.getElementById('form-totalSessionTime').value = '5'; components.updateTimingUI(); });
    await page.click('#btn-save-scenario');
    await wait(500);
    check(/at least 55 minutes/.test(await page.$eval('#form-totalSessionTime-error', el => el.textContent).catch(() => '')), 'An impossible total session is flagged with the minimum');
    await shot('field-validation.png');
    await page.click('#btn-use-session-total');
    await page.click('#btn-save-scenario');
    await page.waitForSelector('#view-scenario-detail.active', { timeout: 8000 });
    check(/\(edited\)/.test(await page.$eval('#scenario-detail-content .doc-title', el => el.textContent)), 'A valid total saves');
    await page.click('#btn-edit-scenario');
    await page.waitForSelector('#view-scenario-form.active');
    check(await page.evaluate(() => components.isEditorDirty()) === false, 'A saved scenario opens clean in the editor');
    await page.click('#view-scenario-form .page-actions .btn-secondary');
    await wait(300);
    check(await view() === 'scenario-detail', 'Saving cleared the unsaved state');

    // Review dates: picked dates, reversed order refused
    await page.click('#btn-edit-scenario');
    await page.waitForSelector('#view-scenario-form.active');
    await page.$eval('#form-lastReviewed', el => { el.value = '2026-10-10'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('#form-nextReviewDue', el => { el.value = '2026-10-09'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('#btn-save-scenario');
    await wait(400);
    check(/on or after/.test(await page.$eval('#form-nextReviewDue-error', el => el.textContent).catch(() => '')), 'A review due date before the last review is refused on the field');
    await page.evaluate(() => { components.markEditorClean(); app.navigate('dashboard'); });

    // Confirmed "no known allergies" stays supported
    await page.evaluate(id => components.editScenarioForm(id), LOOSE.id);
    await page.waitForSelector('#view-scenario-form.active');
    await page.evaluate(() => components.switchEditorTab('tab-patient'));
    await page.click('#form-patNKA');
    await page.evaluate(() => components.switchEditorTab('tab-general'));
    await page.click('#btn-save-scenario');
    await page.waitForSelector('#view-scenario-detail.active', { timeout: 8000 });
    check(/No known allergies/.test(await page.$eval('#detail-panel-brief', el => el.innerText)), 'An explicit "No known allergies" is still shown as such');

    // --- 6. Layout at several widths
    console.log('\nLayout');
    for (const width of [1440, 1022, 768, 390]) {
      await page.setViewport({ width, height: 800 });
      await page.evaluate(() => app.navigate('dashboard'));
      await wait(300);
      const layout = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        clipped: [...document.querySelectorAll('.cat-tab')].some(b => { const r = b.getBoundingClientRect(); return r.right > window.innerWidth || r.left < 0; })
      }));
      check(!layout.overflow && !layout.clipped, `At ${width}px the category filters are all visible and the page doesn't scroll sideways`);
    }
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluate(id => components.editScenarioForm(id), SHARED.id);
    await page.waitForSelector('#view-scenario-form.active');
    await page.click('#editor-steps-toggle');
    await wait(200);
    const mobileSteps = await page.$$eval('#editor-steps .editor-tab', els => els.filter(e => e.getBoundingClientRect().height > 0).length);
    check(mobileSteps === 8 && await page.$eval('#editor-steps-toggle', el => el.getAttribute('aria-expanded')) === 'true', 'On a phone the steps open from a labelled menu');
    await shot('editor-steps-390.png');
    await page.click('#editor-steps .editor-tab[data-step="tab-patient"]');
    check(await page.$eval('#editor-steps-current', el => el.textContent) === 'Step 3 of 8 · Patient & SBAR', 'The menu shows the current step by name');
    await page.evaluate(() => { components.markEditorClean(); });
    await page.setViewport({ width: 1022, height: 800 });

    // --- 7. Organiser instructions match the layout
    console.log('\nOrganiser');
    await page.evaluate(() => app.navigate('planner'));
    await page.click('#planner-tab-board');
    await wait(200);
    check(/Drag a card/.test(await page.$eval('#planner-desc', el => el.textContent)), 'Board explains dragging and the ⋯ menu');
    await page.click('#planner-tab-matrix');
    await wait(200);
    const matrixDesc = await page.$eval('#planner-desc', el => el.textContent);
    check(/Tick a box/.test(matrixDesc) && !/Drag/.test(matrixDesc), 'Matrix explains the checkboxes, not dragging');

    // --- 8. Not found
    await page.goto(`${URL}/#/scenarios/scenario_uxqa_missing`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-not-found.active', { timeout: 8000 });
    check(/doesn’t exist any more/.test(await page.$eval('#not-found-message', el => el.textContent)), 'A missing scenario shows a way back instead of an error');

    check(pageErrors.length === 0, `No page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`);
  } catch (err) {
    failed++;
    console.error('❌ UX TEST CRASHED:', err);
  } finally {
    await browser.close();
    for (const s of [SHARED, LOOSE]) {
      await api('DELETE', `/api/scenarios/${s.id}`, null, token);
      await api('DELETE', `/api/recycle-bin/${s.id}`, null, token);
    }
    await api('DELETE', '/api/programmes/prog_uxqa_a', null, token);
    await api('DELETE', '/api/programmes/prog_uxqa_b', null, token);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
run();
