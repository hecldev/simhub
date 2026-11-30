// Browser tests for the scenario editor: step navigation (each step starts
// at its heading, with focus), completion and links to missing fields,
// session timing, drafts that save in place, the Review step and its brief
// preview, phase tabs (one phase at a time; duplicate, reorder, delete and undo without losing
// anything), ASPiH review states, older records loading and saving unchanged,
// unsaved-change protection, and the phone layout.
//
// Every fixture is fictional and created here ("EDQA" codes), then deleted
// and erased at the end. Run it against a disposable copy of the data:
// PORT=3000 npm run test:editor. Set SCREENSHOT_DIR to save screenshots.

const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { getChromePath, ensureRotatedLogin, skipTour, signInPage } = require('./dev-helpers');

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

const CORE = 'Core values (safety, EDI, sustainability, excellence)';
const FACULTY = 'Faculty — trained, competent, continuously developing';

// An older record, in the shape the previous editor saved: ASPiH as the Met
// tick box only (with its generic default text), a 60 min total over 55 min
// of parts, and values outside the editor's lists.
const LEGACY = {
  id: 'scenario_edqa_legacy', code: 'EDQA-LEGACY-01', title: 'EDQA Fictional Older Record', version: '1.2',
  lastReviewed: '2026-01-15', nextReviewDue: '2028-01-15', authors: 'Fictional Author', clinicalReviewer: 'Fictional Clinician', educationalReviewer: 'Fictional Educator',
  basedOnRealCase: false, realCaseNotes: '',
  overview: { summary: 'Fictional fixture for editor tests. Not for teaching.', targetLearners: 'QA', prerequisites: '', modality: 'Virtual reality', location: 'Room 1', duration: 15, debriefDuration: 30, totalSessionTime: 60 },
  learningOutcomes: { technical: [{ id: 1, outcome: 'Fictional outcome', mapping: 'M1' }], nonTechnical: [] },
  patientInfo: { demographics: { name: 'Alex Fictional', age: '40', sex: 'Female', weight: '70 kg', identifier: 'FIC-000' }, background: { presentingComplaint: 'Fictional complaint', history: '', pastMedicalHistory: '', currentMedications: '', allergies: '', socialHistory: '', ice: '' } },
  handover: [],
  faculty: { facilitators: [{ role: 'Lead', responsibilities: 'Runs it', required: 'Desirable' }], inScenarioRoles: [] },
  environment: { setup: { location: 'Room 1', simulator: '', position: '', monitorSetup: '', vascularAccess: '', oxygenAtStart: '', fluidsRunning: '', moulage: '' }, equipment: [{ category: 'Imaging', item: 'Fictional scanner', qty: '1' }], medications: [] },
  progression: [{ phaseName: 'Only phase', trigger: 'Start', duration: '5 min', vitals: { hr: '80', rr: '', spo2: '', bp: '', temp: '', gcs: '' }, patientPresentation: { appearance: '', mood: '', communication: '', keyLines: '' }, investigations: [], expectedActions: [], cues: [] }],
  prebrief: { lead: 'Lead', duration: 10, notes: '', checklist: ['Fiction contract'] },
  debrief: { description: { question: 'Q1', duration: 3 }, transition: { question: 'Q2', duration: 3 }, analysis: [{ point: 'P', focus: 'Technical skills', question: 'Q' }], application: { question: 'Q4', points: ['Point'], duration: 4 } },
  aspihMapping: [
    { domain: CORE, coveredBy: 'Addresses requirements in relevant scenario protocols.', status: true },
    { domain: FACULTY, coveredBy: 'Fictional faculty evidence', status: false },
    { domain: 'A locally added standard', coveredBy: 'Local note', status: true }
  ],
  references: { guidelines: '', evidenceBase: '', preLearning: '', relatedScenarios: '' },
  versionHistory: [{ version: '1.0', date: '27/05/2026', author: 'Fictional Author', change: 'Initial' }]
};

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) { console.error('Chrome not found. Set CHROME_PATH.'); process.exit(1); }
  const login = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  const token = login.body.token;
  await skipTour(URL, token);
  const created = [LEGACY.id];
  await api('DELETE', `/api/scenarios/${LEGACY.id}`, null, token);
  await api('DELETE', `/api/recycle-bin/${LEGACY.id}`, null, token);
  check((await api('POST', '/api/scenarios', LEGACY, token)).status === 201, 'Fixture: an older record is created');

  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1440, height: 900 } });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const shot = async (name, opts = {}) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name), ...opts }); };
  const setValue = (sel, value, events = ['input', 'change']) => page.$eval(sel, (el, v, evs) => { el.value = v; evs.forEach(e => el.dispatchEvent(new Event(e, { bubbles: true }))); }, value, events);
  const settle = () => wait(120);
  // Click as a person would: with the target in the middle of the screen,
  // not under the sticky top bar or footer.
  const tap = async (sel) => { await page.$eval(sel, el => el.scrollIntoView({ block: 'center' })); await page.click(sel); };
  const headingState = (tab) => page.evaluate((t) => {
    const head = document.getElementById(`${t}-title`).closest('.step-head');
    const bar = document.querySelector('.app-header').getBoundingClientRect().bottom;
    const top = head.getBoundingClientRect().top;
    // The heading is at the top, just under the bar, or (when the page was
    // already near the top) visible in the top third of the screen: never
    // left above the screen or further down the page.
    const visible = top >= bar - 1 && top < Math.max(bar + 40, window.innerHeight * 0.35);
    return { top, bar, focused: document.activeElement?.id === `${t}-title`, visible };
  }, tab);

  try {
    await page.goto(URL, { waitUntil: 'networkidle2' });
    await signInPage(page, URL, 'admin@simhub.local', 'admin123');
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-dashboard.active');
    await wait(600);

    // --- 1. A new scenario: order, labels, defaults
    console.log('\nNew scenario');
    await page.evaluate(() => app.navigate('scenario-form-new'));
    await page.waitForSelector('#view-scenario-form.active');
    await settle();
    const steps = await page.$$eval('#editor-steps .editor-tab', els => els.map(e => ({
      label: e.querySelector('.step-label').textContent.trim(), status: e.querySelector('.step-status').textContent.trim(), shown: e.getBoundingClientRect().width > 0
    })));
    check(steps.length === 8 && steps.every(s => s.shown && s.status), 'Every section is listed by name with a status in words');
    check(/^Overview & timing/.test(steps[0].label) && /^Governance & standards/.test(steps[6].label) && steps[7].label === 'Review scenario', 'The overview comes first, governance last, then Review');
    check(/Required/.test(steps[0].label) && /Required/.test(steps[6].label) && !/Required/.test(steps[2].label), 'Required sections are marked; the others say Optional');
    const firstFields = await page.$$eval('#tab-general input, #tab-general textarea, #tab-general select', els => els.filter(e => e.id).map(e => e.id));
    check(firstFields.indexOf('form-title') < firstFields.indexOf('form-summary') && firstFields.includes('form-modality') && firstFields.includes('form-duration') && !firstFields.includes('form-clinicalReviewer'), 'Creation starts with title, summary, learners, modality and timing; sign-off comes later');
    const defaults = await page.evaluate(() => ({
      aspih: [...document.querySelectorAll('#aspih-list .aspih-item')].map(i => ({ state: i.querySelector('input:checked')?.value, notes: i.querySelector('textarea').value })),
      rows: ['tech-outcomes-repeater', 'sbar-repeater', 'facilitators-repeater', 'equipment-repeater', 'phases-repeater'].map(id => document.getElementById(id).children.length),
      total: document.getElementById('form-totalSessionTime').value,
      totalReadOnly: document.getElementById('form-totalSessionTime').readOnly,
      complete: components.EDITOR_TABS.slice(0, 7).filter(t => document.querySelector(`.editor-tab[data-step="${t}"]`).classList.contains('is-complete')).length
    }));
    check(defaults.aspih.length === 8 && defaults.aspih.every(a => a.state === 'not-reviewed' && a.notes === ''), 'New scenarios start with every ASPiH standard "Not reviewed" and no evidence');
    check(defaults.rows.every(n => n === 0), 'No pre-filled rows: lists start with an "Add …" prompt');
    check(defaults.total === '55' && defaults.totalReadOnly, 'Total session is worked out: 10 + 15 + 30 = 55 min');
    check(defaults.complete === 0, 'No section is complete from defaults alone');
    await shot('editor-new-1440.png');

    // --- 2. Navigation starts each step at its heading, with focus
    console.log('\nNavigation');
    const nextLabel = await page.$eval('#btn-next-tab', el => el.innerText.replace(/\s+/g, ' ').trim());
    check(nextLabel === 'Next: Learning outcomes', `Next names its destination ("${nextLabel}")`);
    await page.evaluate(() => window.scrollTo(0, 2000));
    await page.click('#btn-next-tab');
    await settle();
    let h = await headingState('tab-outcomes');
    check(h.visible && h.focused, 'Next opens the next step at its heading, below the top bar, with focus on it');
    check(await page.$eval('#btn-prev-tab', el => el.innerText.replace(/\s+/g, ' ').trim()) === 'Previous: Overview & timing', 'Previous names its destination');
    await page.evaluate(() => window.scrollTo(0, 3000));
    await page.click('#editor-steps .editor-tab[data-step="tab-setup"]');
    await settle();
    h = await headingState('tab-setup');
    check(h.visible && h.focused, 'Choosing a step in the list opens it at its heading');
    check(await page.$eval('.editor-tab[data-step="tab-setup"]', el => el.getAttribute('aria-current')) === 'step', 'The current step is marked for assistive technology');
    await page.keyboard.press('Tab');
    check(await page.evaluate(() => document.activeElement.classList.contains('criteria-chip')), 'Tab moves from the heading to the step’s "complete when" links');

    // --- 3. Completion and links to missing fields
    console.log('\nCompletion');
    await page.click('#tab-setup .criteria-chip[data-crit="1"]'); // Location / setting
    check(await page.evaluate(() => document.activeElement.id) === 'form-setup-location', 'A missing item links to its field');
    await page.evaluate(() => components.goToStep('tab-general'));
    await page.type('#form-title', 'EDQA Fictional Breathlessness');
    await page.type('#form-code', 'EDQA-NEW-01');
    await page.type('#form-summary', 'A fictional scenario used by the editor tests. '.repeat(8));
    await page.type('#form-targetLearners', 'Fictional learners');
    await page.select('#form-modality', 'Hybrid (Manikin + Actor)');
    await settle();
    check(await page.$eval('.editor-tab[data-step="tab-general"]', el => el.classList.contains('is-complete') && /Complete/.test(el.innerText)), 'Overview is complete once its key content is in, shown in words');
    const summaryFits = await page.$eval('#form-summary', el => el.scrollHeight <= el.clientHeight + 4);
    check(summaryFits, 'Long text grows its field instead of hiding behind a scrollbar');

    // --- 4. Timing
    console.log('\nTiming');
    await setValue('#form-prebrief-duration', '20');
    await settle();
    check(await page.$eval('#form-totalSessionTime', el => el.value) === '65' && /65 min/.test(await page.$eval('#timing-sum', el => el.textContent)), 'Changing a part updates the worked-out total');
    check(await page.$$eval('#timing-bar .timing-seg', els => els.length) === 3, 'The bar shows one segment per part that has time');
    await setValue('#form-session-buffer', '15');
    await settle();
    check(await page.$eval('#form-totalSessionTime', el => el.value) === '80' && /Includes 15 min for setup/.test(await page.$eval('#session-hint', el => el.textContent)), 'Setup and breaks add to the total and are explained');
    check(await page.$$eval('#timing-bar .timing-seg', els => els.length) === 4, 'The bar adds a segment for setup and breaks');
    await setValue('#form-session-buffer', '-5');
    await settle();
    check(/0 or more/.test(await page.$eval('#session-hint', el => el.textContent)) && await page.$eval('#form-totalSessionTime', el => el.value) === '65', 'A negative buffer is explained and left out of the total');
    await setValue('#form-duration', '-5');
    await settle();
    check(/can’t be negative|can't be negative|at least 1/.test(await page.$eval('#form-duration-error', el => el.textContent).catch(() => '')), 'A negative run time is flagged inline');
    await setValue('#form-duration', '15');
    await setValue('#form-session-buffer', '0');
    await settle();
    check(await page.$eval('#form-totalSessionTime', el => el.value) === '65' && !(await page.$('#form-totalSessionTime-error')), 'Clearing the buffer goes back to the parts total');
    await setValue('#form-prebrief-duration', '10');

    // --- 5. Phases
    console.log('\nPhases');
    await page.evaluate(() => components.goToStep('tab-progression'));
    await tap('[data-phase-outline]');
    await settle();
    const tabSel = (n) => `#phase-rail [role="tab"]:nth-child(${n})`;
    const shownPhase = () => page.evaluate(() => {
      const shown = components.phaseCards().filter(c => !c.hidden);
      const selected = [...document.querySelectorAll('#phase-rail [role="tab"][aria-selected="true"]')];
      return shown.length === 1 && selected.length === 1 && selected[0].getAttribute('aria-controls') === shown[0].id
        ? components.phaseCards().indexOf(shown[0]) + 1 : 0;
    });
    check(await page.$$eval('#phases-repeater > .phase-editor', els => els.map(e => e.querySelector('.phase-panel-title').textContent).join('|')) === 'Baseline|Deterioration|Resolution', 'An outline adds three named, empty phases');
    check(await page.$$eval('#phase-rail [role="tab"]', ts => ts.map(t => t.querySelector('.phase-index').textContent).join('|')) === 'P1|P2|P3', 'Each phase has a tab, numbered in order');
    check(await shownPhase() === 1, 'One phase is shown at a time, starting with the first, and its tab is selected');
    const p1 = '#phases-repeater > .phase-editor:nth-child(1)';
    await setValue(`${p1} .phase-trigger-input`, 'Fictional trigger: scenario starts');
    await setValue(`${p1} .phase-duration-input`, '4 min');
    await setValue(`${p1} .phase-vital-hr`, '112');
    await setValue(`${p1} .phase-vital-spo2`, '90');
    for (const kind of ['inv', 'act', 'cue']) await tap(`${p1} [data-phase-add="${kind}"]`);
    const labels = await page.$$eval(`${p1} .sub-row label`, els => els.map(l => l.textContent.trim()));
    check(['Investigation', 'Result given to learners', 'Who', 'Expected action', 'When', 'Prompt or cue'].every(l => labels.includes(l)), 'Investigations, expected actions and rescue prompts have visible labels');
    check(await page.$$eval(`${p1} .sub-row`, rows => rows.every(r => [...r.querySelectorAll('input, textarea')].every(f => f.labels.length === 1))), 'Every phase row field is tied to its label');
    await setValue(`${p1} .inv-name`, 'Fictional ECG');
    await setValue(`${p1} .inv-result`, 'Fictional result, line one\nline two');
    await setValue(`${p1} .act-desc`, 'Fictional action');
    await setValue(`${p1} .cue-prompt`, 'Fictional prompt');
    await settle();
    const summary = await page.$eval(tabSel(1), el => el.innerText);
    check(/4 min/.test(summary) && /HR 112/.test(summary) && /SpO₂ 90%/.test(summary), 'The phase tab shows duration and key observations');
    check(await page.$eval(`${p1} .phase-manikin`, el => !el.open), 'Manikin settings start folded away');
    await page.focus(tabSel(1));
    await page.keyboard.press('ArrowRight');
    await settle();
    check(await shownPhase() === 2 && await page.evaluate(() => document.activeElement.matches('#phase-rail [role="tab"]:nth-child(2)')), 'Arrow keys move along the tabs and show each phase');
    await tap('#phases-repeater > .phase-editor:nth-child(2) [data-phase-go="next"]');
    await settle();
    check(await shownPhase() === 3 && await page.evaluate(() => document.activeElement.matches('#phases-repeater > .phase-editor:nth-child(3) .phase-panel-title')), 'Next phase shows the next one and moves focus to its heading');
    check(await page.$eval('#phases-repeater > .phase-editor:nth-child(3)', el => el.querySelector('[data-phase-go="next"]').hidden && !el.querySelector('.phase-go-add').hidden), 'The last phase offers Add another phase instead of Next');
    await tap(tabSel(1));
    await settle();
    const original = await page.evaluate(() => components.collectPhase(components.phaseCards()[0]));
    await tap(`${p1} [data-phase-act="copy"]`);
    await settle();
    let phases = await page.evaluate(() => components.collectScenarioFromForm().progression);
    check(phases.length === 4 && phases[1].phaseName === 'Baseline (copy)' && JSON.stringify({ ...phases[1], phaseName: 'Baseline' }) === JSON.stringify(original), 'Duplicate inserts an identical copy right after the phase');
    check(await shownPhase() === 2, 'The copy is shown');
    await page.focus('#phases-repeater > .phase-editor:nth-child(2) [data-phase-act="down"]');
    await page.keyboard.press('Enter');
    await settle();
    phases = await page.evaluate(() => components.collectScenarioFromForm().progression.map(p => p.phaseName));
    check(phases.join('|') === 'Baseline|Deterioration|Baseline (copy)|Resolution', 'Move later reorders by keyboard');
    check(await page.evaluate(() => document.activeElement.dataset.phaseAct === 'down' && document.getElementById(`${document.activeElement.closest('.phase-editor').id}-tab`).querySelector('.phase-index').textContent === 'P3'), 'Focus stays on the moved phase’s control, now P3');
    await tap(tabSel(1));
    await tap(`${p1} [data-phase-act="delete"]`);
    await settle();
    check((await page.evaluate(() => components.phaseCards().length)) === 3, 'Delete removes the phase');
    check(await shownPhase() === 1 && await page.evaluate(() => document.activeElement.matches(`#phase-rail [role="tab"]:nth-child(1)`)), 'The next phase takes its place, with its tab focused');
    await page.click('.toast-action');
    await settle();
    const restored = await page.evaluate(() => components.collectScenarioFromForm().progression);
    check(restored.length === 4 && restored[0].phaseName === 'Baseline' && JSON.stringify(restored[0]) === JSON.stringify(original), 'Undo puts the deleted phase back where it was, with everything typed');
    await shot('editor-phases.png');

    // --- 6. Draft saving stays in the editor
    console.log('\nDrafts');
    check(/Unsaved changes/.test(await page.$eval('#editor-save-state', el => el.textContent)), 'The footer shows there are unsaved changes');
    await page.click('#btn-save-draft');
    await page.waitForFunction(() => /Draft saved/.test(document.getElementById('editor-save-state').textContent), { timeout: 8000 });
    const draftId = await page.$eval('#form-scenario-id', el => el.value);
    if (draftId) created.push(draftId);
    check(await page.evaluate(() => app.currentView) === 'scenario-form' && page.url().endsWith(`#/scenarios/${draftId}/edit`), 'Save draft keeps you in the editor and gives the draft its own address');
    check(await page.$eval('#btn-editor-cancel', el => el.textContent.trim()) === 'Close', 'Once saved, Cancel becomes Close');
    const savedDraft = (await api('GET', `/api/scenarios/${draftId}`, null, token)).body;
    check(savedDraft?.review?.status === 'draft', 'It is saved as a draft, not ready for use');
    check(savedDraft?.aspihMapping?.length === 8 && savedDraft.aspihMapping.every(m => m.assessment === 'not-reviewed' && m.status === false), 'Saved ASPiH standards stay "Not reviewed"');
    check(savedDraft?.progression?.length === 4 && savedDraft.progression[0].investigations[0].result === 'Fictional result, line one\nline two', 'Phase content is saved exactly, line breaks included');
    check(savedDraft?.overview?.totalSessionTime === 55, 'The worked-out total is saved');

    // --- 7. Review: missing details link to their fields; mark ready
    console.log('\nReview');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('#btn-save-scenario'); // Review and mark ready
    await settle();
    h = await headingState('tab-review');
    check(h.focused && await page.evaluate(() => components.currentFormTab) === 'tab-review', '"Review and mark ready" opens the Review step at its heading');
    const review = await page.$eval('#review-body', el => el.innerText);
    check(/needed before it can be marked ready/.test(review) && /Clinical sign-off is needed/.test(review), 'Review lists what is needed before it can be marked ready');
    check(await page.$eval('#btn-next-tab', el => el.getAttribute('aria-disabled') === 'true' && /Mark ready for use/.test(el.textContent)), '"Mark ready for use" is held back while details are missing');
    check(/EDQA Fictional Breathlessness/.test(await page.$eval('.review-brief', el => el.innerText)) && /Draft/.test(await page.$eval('.review-brief .doc-governance', el => el.innerText)), 'The brief preview shows what was entered, as a draft');
    check(await page.$eval('.review-brief', el => !el.querySelector('h1, h2')), 'The preview’s headings sit under the editor’s');
    await shot('editor-review-missing.png', { fullPage: true });
    await page.evaluate(() => [...document.querySelectorAll('#review-readiness [data-goto]')].find(b => /Clinical sign-off/.test(b.textContent)).click());
    await settle();
    check(await page.evaluate(() => components.currentFormTab === 'tab-governance' && document.activeElement.id === 'form-clinicalReviewer'), 'A missing detail’s link opens its step and focuses the field');
    await page.type('#form-clinicalReviewer', 'Fictional Clinician, 2026-10-10');
    await page.type('#form-educationalReviewer', 'Fictional Educator, 2026-10-10');
    await page.type('#form-authors', 'Fictional Author');
    await setValue('#form-lastReviewed', '2026-10-01');
    await setValue('#form-nextReviewDue', '2027-10-01');
    await tap('#aspih-list .aspih-item:nth-child(1) .aspih-state.is-met');
    await page.type('#aspih-0-notes', 'Fictional evidence for core values');
    await settle();
    check(/1 of 8 reviewed · 1 met/.test(await page.$eval('#aspih-summary', el => el.textContent)), 'Choosing a state and evidence updates the standards summary');
    await page.evaluate(() => components.goToStep('tab-review'));
    await settle();
    check(await page.$('#review-readiness.is-success') !== null && await page.$eval('#btn-next-tab', el => !el.hasAttribute('aria-disabled')), 'With the details in, Review says it can be marked ready');
    await page.click('#btn-next-tab');
    await page.waitForSelector('#view-scenario-detail.active', { timeout: 8000 });
    const ready = (await api('GET', `/api/scenarios/${draftId}`, null, token)).body;
    check(ready?.review?.status === 'approved' && ready.aspihMapping[0].assessment === 'met' && ready.aspihMapping[0].status === true && ready.aspihMapping[1].assessment === 'not-reviewed', 'Marking ready saves it for use with the chosen ASPiH states');
    await page.evaluate(() => components.setDetailView('full'));
    const detail = await page.$eval('#detail-panel-full', el => el.innerText);
    check(/Not reviewed/.test(detail) && /Ready for use/.test(detail), 'The scenario page shows each standard’s state in words');

    // --- 8. An older record loads and saves without changes
    console.log('\nOlder records');
    await page.evaluate(id => components.editScenarioForm(id), LEGACY.id);
    await page.waitForSelector('#view-scenario-form.active');
    await settle();
    check(await page.evaluate(() => components.isEditorDirty()) === false, 'An older record opens with no unsaved changes');
    check(await page.$eval('#form-session-buffer', el => el.value) === '5' && await page.$eval('#form-totalSessionTime', el => el.value) === '60' && /Includes 5 min/.test(await page.$eval('#session-hint', el => el.textContent)), 'Its 60 min total is kept, shown as 5 min of setup and breaks, not rewritten');
    check(await page.$eval('#form-modality', el => el.value) === 'Virtual reality', 'A modality outside the list is kept');
    const legacyAspih = await page.evaluate(() => [...document.querySelectorAll('#aspih-list .aspih-item')].map(i => ({ d: i.dataset.domain, s: i.querySelector('input:checked').value, hint: i.querySelector('.form-help')?.textContent || '' })));
    check(legacyAspih.find(a => a.d === 'Core values (safety, EDI, sustainability, excellence)')?.s === 'met', 'An older "Met" tick is shown as Met');
    check(/general text earlier versions filled in/.test(legacyAspih[0].hint), 'The old generic evidence text is pointed out, not removed');
    check(legacyAspih.find(a => a.d === 'Faculty — trained, competent, continuously developing')?.s === 'needs-work', 'An older unticked box is shown as Needs work (formerly "Not met")');
    check(legacyAspih.some(a => a.d === 'A locally added standard'), 'A standard added outside the editor is kept');
    await page.evaluate(() => components.goToStep('tab-governance'));
    await shot('editor-legacy-aspih.png');
    await page.click('#btn-save-draft'); // "Save changes" for an in-use scenario
    await page.waitForFunction(() => /Saved at/.test(document.getElementById('editor-save-state').textContent), { timeout: 8000 });
    const after = (await api('GET', `/api/scenarios/${LEGACY.id}`, null, token)).body;
    const strip = (s) => { const c = JSON.parse(JSON.stringify(s)); c.aspihMapping = c.aspihMapping.map(({ assessment, ...rest }) => rest); delete c.review; return c; };
    const sortedAspih = (list) => [...list].sort((a, b) => a.domain.localeCompare(b.domain));
    const afterCmp = strip(after);
    const savedLegacy = afterCmp.aspihMapping.filter(m => LEGACY.aspihMapping.some(l => l.domain === m.domain));
    check(JSON.stringify(sortedAspih(savedLegacy)) === JSON.stringify(sortedAspih(LEGACY.aspihMapping)), 'Saving keeps every older ASPiH status and its evidence word for word');
    check(afterCmp.aspihMapping.filter(m => !LEGACY.aspihMapping.some(l => l.domain === m.domain)).every(m => m.status === false && m.coveredBy === ''), 'Standards it never had are added as not reviewed, not met');
    const same = (k) => JSON.stringify(afterCmp[k]) === JSON.stringify(LEGACY[k]);
    check(['overview', 'progression', 'faculty', 'environment', 'prebrief', 'debrief', 'learningOutcomes', 'patientInfo', 'versionHistory'].every(same), 'Every other section saves back exactly as it was');

    // --- 9. Unsaved changes are protected
    console.log('\nUnsaved changes');
    await page.type('#form-authors', ' (edited)');
    await page.evaluate(() => { document.querySelector('#nav-btn-reviews').click(); });
    await settle();
    check(await page.$eval('#modal-container', el => el.style.display) === 'flex' && await page.evaluate(() => document.activeElement.id) === 'confirm-cancel-btn', 'Leaving with unsaved changes asks first, starting on Keep editing');
    await page.keyboard.press('Enter');
    await settle();
    check(await page.evaluate(() => app.currentView) === 'scenario-form' && /\(edited\)/.test(await page.$eval('#form-authors', el => el.value)), 'Keep editing keeps the change');
    const guarded = await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    check(guarded, 'Closing or reloading the tab is guarded too');
    await page.evaluate(() => components.markEditorClean());

    // --- 10. Phone layout
    console.log('\nPhone');
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluate(id => components.editScenarioForm(id), draftId);
    await page.waitForSelector('#view-scenario-form.active');
    await settle();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'No sideways scrolling at 390px');
    check(/Step 1 of 8 · Overview & timing/.test(await page.$eval('#editor-steps-toggle', el => el.textContent)), 'The compact menu names the current step');
    await page.click('#editor-steps-toggle');
    await settle();
    check((await page.$$eval('#editor-steps .editor-tab', els => els.filter(e => e.getBoundingClientRect().height > 0).length)) === 8, 'The menu lists every section');
    await shot('editor-menu-390.png');
    await page.click('#editor-steps .editor-tab[data-step="tab-progression"]');
    await settle();
    h = await headingState('tab-progression');
    check(h.visible && h.focused && await page.$eval('#editor-steps-toggle', el => el.getAttribute('aria-expanded')) === 'false', 'Choosing a step closes the menu and starts at the step heading');
    const footer = await page.evaluate(() => {
      const f = document.querySelector('.wizard-footer').getBoundingClientRect();
      const btns = ['btn-prev-tab', 'btn-save-draft', 'btn-next-tab'].map(id => document.getElementById(id).getBoundingClientRect());
      return { inView: f.bottom <= window.innerHeight + 1, fits: btns.every(b => b.left >= 0 && b.right <= window.innerWidth), tall: btns.every(b => b.height >= 36) };
    });
    check(footer.inView && footer.fits && footer.tall, 'Previous, Save and Next stay in reach at the bottom of the screen');
    await tap('#phase-rail [role="tab"]:nth-child(1)');
    await page.$eval('#phases-repeater > .phase-editor:nth-child(1) .phase-manikin', el => { el.open = true; });
    await settle();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'A phase, with its manikin settings open, fits the phone screen');
    await shot('editor-phase-390.png');

    check(pageErrors.length === 0, `No page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`);
  } catch (err) {
    failed++;
    console.error('❌ EDITOR TEST CRASHED:', err);
  } finally {
    await browser.close();
    for (const id of created) {
      await api('DELETE', `/api/scenarios/${id}`, null, token);
      await api('DELETE', `/api/recycle-bin/${id}`, null, token);
    }
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
run();
