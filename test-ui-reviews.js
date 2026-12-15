// Browser tests for the Reviews page: status tiles and filters, highlighted
// rows, sorting, recording a review, moving due dates, bulk rename (with
// Undo), copying, review history, the scenario page's menu, the dashboard
// link, selections hidden by filters, dialog focus, date validation, double
// submits and failed saves, CSV downloads, the Read-Only and Editor views,
// review-status boundaries on a fixed clock, and layouts at 1022px and phone
// width.
//
// It creates its own "RVUI" fixtures and deletes them at the end. Run it
// against a disposable copy of the data: PORT=3000 npm run test:reviews.
// Set SCREENSHOT_DIR to save screenshots.

const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { getChromePath, ensureRotatedLogin, skipTour, signInPage } = require('./dev-helpers');
const rules = require('./public/js/rules.js');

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

const TODAY = rules.todayIso();
const READY = {
  version: '1.0', authors: 'RVUI Author', clinicalReviewer: 'RVUI Clinician', educationalReviewer: 'RVUI Educator',
  overview: { summary: 'RVUI fixture. Not for teaching.', targetLearners: 'QA', modality: 'Simulated patient', duration: 15, debriefDuration: 30, totalSessionTime: 60 },
  prebrief: { duration: 10 }
};
const F = {
  over: { id: 'scenario_rvui_over', code: 'RVUI-OVER', title: 'RVUI Overdue asthma', lastReviewed: '2019-01-01', lastReviewedBy: 'Dr Old', nextReviewDue: '2020-01-01', ...READY },
  soon: { id: 'scenario_rvui_soon', code: 'RVUI-SOON', title: 'RVUI Soon sepsis', lastReviewed: rules.addMonths(TODAY, -24) },
  later: { id: 'scenario_rvui_later', code: 'RVUI-LATER', title: 'RVUI Later stroke', lastReviewed: rules.addMonths(TODAY, -10), nextReviewDue: rules.addMonths(TODAY, 2) },
  current: { id: 'scenario_rvui_current', code: 'RVUI-CUR', title: 'RVUI Current anaphylaxis', lastReviewed: TODAY, nextReviewDue: '2035-01-01', ...READY },
  undated: { id: 'scenario_rvui_undated', code: 'RVUI-NONE', title: 'RVUI Undated DKA' }
};
// "Soon" must be due within 30 days and not in the past: today + 10 days.
F.soon.nextReviewDue = (() => { const d = new Date(); d.setDate(d.getDate() + 10); return rules.todayIso(d); })();
const PROG = { id: 'prog_rvui_a', name: 'RVUI Programme A', scenarioIds: [F.over.id, F.soon.id, F.current.id] };

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) { console.error('Chrome not found. Set CHROME_PATH.'); process.exit(1); }
  const login = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  const token = login.body.token;
  await skipTour(URL, token);
  const faculty = await ensureRotatedLogin(URL, 'faculty@simhub.local', 'faculty123');
  await skipTour(URL, faculty.body.token);

  const cleanup = async () => {
    const all = (await api('GET', '/api/scenarios', null, token)).body || [];
    const ids = [...Object.values(F).map(s => s.id), ...all.filter(s => /^RVUI/.test(s.code) || /^RVUI/.test(s.title)).map(s => s.id)];
    for (const id of new Set(ids)) {
      await api('DELETE', `/api/scenarios/${id}`, null, token);
      await api('DELETE', `/api/recycle-bin/${id}`, null, token);
    }
    await api('DELETE', `/api/programmes/${PROG.id}`, null, token);
    await api('DELETE', '/api/users/rvui.editor@simhub.local', null, token);
  };
  await cleanup();
  for (const s of Object.values(F)) {
    const res = await api('POST', '/api/scenarios', s, token);
    if (res.status !== 201) throw new Error(`Fixture ${s.id}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  await api('POST', '/api/programmes?replace=true', PROG, token);

  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1280, height: 860 } });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  const shot = async (name, opts = {}) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name), ...opts }); };
  const rowFor = (id) => `#reviews-root tr[data-sid="${id}"]`;
  const rowText = (id) => page.$eval(rowFor(id), el => el.innerText).catch(() => '');

    // Bulk actions close their dialog, then clear the selection, re-fetch and
    // redraw: wait for the redraw's result, not a fixed time.
    const settled = () => page.waitForFunction(() => { const b = document.getElementById('reviews-bulk-bar'); return !b || b.hidden || !/selected/.test(b.innerText); }, { timeout: 15000 });
    const rowShows = (id, re) => page.waitForFunction((sel, src, flags) => new RegExp(src, flags).test(document.querySelector(sel)?.innerText || ''), { timeout: 15000 }, rowFor(id), re.source, re.flags);
    const selectedCount = (n) => page.waitForFunction((n) => new RegExp(`${n} selected`).test(document.getElementById('reviews-bulk-bar')?.innerText || ''), { timeout: 15000 }, n);
  const visibleIds = () => page.$$eval('#reviews-root tbody tr[data-sid]', els => els.map(e => e.dataset.sid));
  const setSearch = async (q) => {
    await page.$eval('#review-search', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, q);
    await wait(200);
  };
  // Menus close on scroll, so bring the row into view before opening one.
  const menuItem = async (sid, label) => {
    await page.$eval(`[data-review-menu="${sid}"]`, el => el.scrollIntoView({ block: 'center' }));
    await wait(150);
    await page.click(`[data-review-menu="${sid}"]`);
    await page.waitForSelector('.popover-menu');
    return page.$$eval('.popover-menu .popover-item', (items, text) => {
      const item = items.find(it => it.textContent.trim() === text);
      item?.click();
      return !!item;
    }, label);
  };
  const signIn = async (email, password) => {
    await page.deleteCookie(...(await page.cookies(URL)));
    await signInPage(page, URL, email, password);
    await page.goto(URL, { waitUntil: 'networkidle2' });
  };

  try {
    await signIn('admin@simhub.local', 'admin123');
    await page.goto(`${URL}/#/reviews`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-reviews.active');
    await wait(600);

    // --- 1. Page, tiles and highlighting
    console.log('\nThe review schedule');
    check(await page.$eval('#nav-btn-reviews', el => el.classList.contains('active')), 'The Reviews tab is active');
    check((await page.title()).startsWith('Reviews'), 'The browser tab is titled Reviews');
    await setSearch('RVUI');
    check((await visibleIds()).length === 5, 'Searching finds every fixture scenario');
    check(await page.$eval(rowFor(F.over.id), el => el.classList.contains('is-overdue')), 'An overdue scenario is highlighted as overdue');
    check(/Overdue by/.test(await rowText(F.over.id)), 'Its chip says how long it has been overdue');
    check(await page.$eval(rowFor(F.soon.id), el => el.classList.contains('is-due')) && /Due in 10 days/.test(await rowText(F.soon.id)), 'A scenario due in 10 days is highlighted and says so');
    check(await page.$eval(rowFor(F.current.id), el => !el.classList.contains('is-due') && !el.classList.contains('is-overdue')), 'A current scenario is not highlighted');
    check(/No review date/.test(await rowText(F.undated.id)), 'A scenario without a date says so');
    const overText = await rowText(F.over.id);
    check(/Dr Old/.test(overText) && /1 Jan 2019/.test(overText) && /RVUI Programme A/.test(overText), 'Rows show last reviewed, who reviewed it and the programme');
    check(new RegExp(rules.formatDate(TODAY)).test(overText), 'Rows show when the scenario was written');
    await shot('reviews-page.png', { fullPage: true });

    // --- 2. Filters and sorting
    console.log('\nFilters and sorting');
    await page.click('[data-review-status="overdue"]');
    await wait(200);
    check(JSON.stringify(await visibleIds()) === JSON.stringify([F.over.id]), 'The Overdue tile shows only overdue scenarios');
    check(page.url().includes('status=overdue') && page.url().includes('q=RVUI'), 'The filter and search are kept in the address');
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-reviews.active');
    await wait(500);
    check(JSON.stringify(await visibleIds()) === JSON.stringify([F.over.id]) && await page.$eval('#review-search', el => el.value) === 'RVUI', 'Reloading keeps the filter');
    await page.click('[data-review-status="overdue"]');
    await wait(200);
    await page.select('#review-programme-filter', PROG.id);
    await wait(200);
    check((await visibleIds()).sort().join() === [F.over.id, F.soon.id, F.current.id].sort().join(), 'The programme filter narrows the list');
    await page.select('#review-programme-filter', 'all');
    await page.select('#review-reviewer-filter', 'Dr Old');
    await wait(200);
    check(JSON.stringify(await visibleIds()) === JSON.stringify([F.over.id]), 'The reviewer filter narrows the list');
    await page.select('#review-reviewer-filter', 'all');
    await wait(200);
    const ids = await visibleIds();
    check(ids[0] === F.undated.id && ids[1] === F.over.id && ids[ids.length - 1] === F.current.id, 'By default, missing dates come first, then the soonest due');
    await page.click('[data-sort="due"]');
    await wait(200);
    check((await visibleIds())[0] === F.current.id && await page.$eval('[data-sort="due"]', el => el.closest('th').getAttribute('aria-sort')) === 'descending', 'Sorting by due date can be reversed');
    await page.click('[data-sort="title"]');
    await wait(200);
    check((await visibleIds())[0] === F.current.id && (await visibleIds())[4] === F.undated.id, 'Sorting by scenario title');

    // --- 3. Record a review
    console.log('\nRecording a review');
    check(await menuItem(F.over.id, 'Record review…'), 'A row menu offers Record review');
    await page.waitForSelector('#rv-review-form');
    await page.$eval('#rv-reviewer', el => { el.value = ''; });
    await page.click('#rv-review-submit');
    await wait(150);
    check(await page.$eval('#rv-reviewer', el => el.getAttribute('aria-invalid') === 'true') && /who reviewed/i.test(await page.$eval('#modal-card', el => el.innerText)), 'A review without a reviewer is stopped at the field');
    await page.type('#rv-reviewer', 'Dr Browser, ED consultant');
    await page.click('input[name="rv-cycle"][value="24"] + span');
    await page.click('input[name="rv-outcome"][value="minor-updates"] + span');
    await page.type('#rv-notes', 'Checked against the 2026 BTS guideline.');
    const expectedDue = rules.addMonths(TODAY, 24);
    check((await page.$eval('#rv-next-summary', el => el.textContent)).includes(rules.formatDate(expectedDue)), 'The dialog shows the next due date it will set');
    await shot('reviews-record.png');
    await page.click('#rv-review-submit');
    await page.waitForFunction(() => document.getElementById('modal-container').style.display === 'none');
    await settled();
    await rowShows(F.over.id, /Dr Browser/);
    const overAfter = (await api('GET', `/api/scenarios/${F.over.id}`, null, token)).body;
    check(overAfter.lastReviewed === TODAY && overAfter.lastReviewedBy === 'Dr Browser, ED consultant' && overAfter.nextReviewDue === expectedDue, 'The review is saved with its date, reviewer and next due date');
    check(overAfter.reviewLog?.length === 1 && overAfter.reviewLog[0].outcome === 'minor-updates', 'The review is in the history');
    check(/Dr Browser/.test(await rowText(F.over.id)) && /Minor updates made/.test(await rowText(F.over.id)) && /Due in 2 years/.test(await rowText(F.over.id)), 'The row updates at once');

    // --- 4. Bulk: change due date
    console.log('\nBulk actions');
    await page.click(`[data-review-select="${F.soon.id}"]`);
    await page.click(`[data-review-select="${F.later.id}"]`);
    await selectedCount(2);
    check(/2 selected/.test(await page.$eval('#reviews-bulk-bar', el => el.innerText)), 'Selecting rows shows the bulk bar');
    await shot('reviews-bulk.png');
    await page.click('[data-review-bulk="reschedule"]');
    await page.waitForSelector('#rv-reschedule-form');
    await page.click('[data-quick-months="12"]');
    await page.type('#rv-reason', 'Waiting for the national guideline');
    await page.click('#rv-reschedule-submit');
    await page.waitForFunction(() => document.getElementById('modal-container').style.display === 'none');
    const yearOn = rules.addMonths(TODAY, 12);
    await settled();
    await rowShows(F.soon.id, new RegExp(rules.formatDate(yearOn).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const soonAfter = (await api('GET', `/api/scenarios/${F.soon.id}`, null, token)).body;
    const laterAfter = (await api('GET', `/api/scenarios/${F.later.id}`, null, token)).body;
    check(soonAfter.nextReviewDue === yearOn && laterAfter.nextReviewDue === yearOn, 'Both due dates move');
    check(soonAfter.reviewLog?.[0]?.type === 'rescheduled' && soonAfter.reviewLog[0].reason === 'Waiting for the national guideline', 'The move and reason are in the history');

    // --- 5. Bulk rename with preview and Undo
    await page.click(`[data-review-select="${F.soon.id}"]`);
    await page.click(`[data-review-select="${F.later.id}"]`);
    await selectedCount(2);
    await page.click('[data-review-bulk="rename"]');
    await page.waitForSelector('#rv-rename-form');
    check(await page.$eval('#rv-rename-submit', el => el.disabled), 'Rename waits until something would change');
    await page.type('#rv-find', 'RVUI ');
    await page.type('#rv-replace', 'RVUI Renamed ');
    await page.waitForFunction(() => /RVUI Renamed/.test(document.getElementById('rv-preview-list')?.innerText || ''), { timeout: 5000 }).catch(() => {});
    const preview = await page.$eval('#rv-preview-list', el => el.innerText);
    check(/RVUI Renamed Soon sepsis/.test(preview) && /RVUI Renamed Later stroke/.test(preview), 'The preview shows each new name');
    check(/2 of 2 will change/.test(await page.$eval('#rv-preview-count', el => el.textContent)), 'The preview counts the changes');
    await shot('reviews-rename.png');
    await page.click('#rv-rename-submit');
    await page.waitForFunction(() => document.getElementById('modal-container').style.display === 'none');
    await rowShows(F.soon.id, /RVUI Renamed Soon sepsis/);
    check((await api('GET', `/api/scenarios/${F.soon.id}`, null, token)).body.title === 'RVUI Renamed Soon sepsis', 'Bulk rename saves');
    const undo = await page.$('.toast .toast-action');
    check(!!undo && (await undo.evaluate(el => el.textContent)) === 'Undo', 'The rename offers Undo');
    await undo.click();
    await rowShows(F.soon.id, new RegExp(F.soon.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    check((await api('GET', `/api/scenarios/${F.soon.id}`, null, token)).body.title === F.soon.title && (await api('GET', `/api/scenarios/${F.later.id}`, null, token)).body.title === F.later.title, 'Undo restores the old names');

    // Prefix codes
    await page.click('[data-review-bulk="rename"]');
    await page.waitForSelector('#rv-rename-form');
    await page.click('input[name="rv-rename-mode"][value="affix"] + span');
    await page.click('input[name="rv-rename-field"][value="code"] + span');
    await page.type('#rv-suffix', '-V2');
    await wait(100);
    await shot('reviews-rename-affix.png');
    await page.click('#rv-rename-submit');
    await page.waitForFunction(() => document.getElementById('modal-container').style.display === 'none');
    await wait(400);
    check((await api('GET', `/api/scenarios/${F.later.id}`, null, token)).body.code === 'RVUI-LATER-V2', 'A suffix can be added to codes in bulk');
    await page.click('[data-review-bulk="clear"]');
    await wait(150);
    check(await page.$eval('#reviews-bulk-bar', el => el.hidden), 'Clear empties the selection');

    // --- 6. Copy with its own name and a fresh review
    console.log('\nCopy');
    check(await menuItem(F.current.id, 'Copy…'), 'A row menu offers Copy');
    await page.waitForSelector('#rv-copy-form');
    await page.$eval('#rv-copy-title', el => { el.value = 'RVUI Paediatric anaphylaxis'; });
    await page.$eval('#rv-copy-code', el => { el.value = 'RVUI-PAED'; });
    check(await page.$eval('#rv-copy-programme', el => el.value) === PROG.id, 'The copy defaults to the original\'s programme');
    await page.click('#rv-copy-reset');
    await page.click('#rv-copy-submit');
    await page.waitForFunction(() => document.getElementById('modal-container').style.display === 'none');
    await wait(700);
    const copy = ((await api('GET', '/api/scenarios', null, token)).body || []).find(s => s.code === 'RVUI-PAED');
    check(copy && copy.title === 'RVUI Paediatric anaphylaxis' && copy.nextReviewDue === '' && copy.lastReviewedBy === '', 'The copy has its own name and starts its review afresh');
    const prog = ((await api('GET', '/api/programmes', null, token)).body || []).find(p => p.id === PROG.id);
    check(copy && prog.scenarioIds.includes(copy.id), 'The copy goes into the chosen programme');
    check(copy && (await visibleIds()).includes(copy.id), 'The copy appears in the list');

    // --- 7. Review history
    console.log('\nReview history');
    check(await menuItem(F.soon.id, 'Review history'), 'A row menu offers the review history');
    await page.waitForSelector('.rv-timeline, #modal-card .empty-note');
    const history = await page.$eval('#modal-card', el => el.innerText);
    check(/Due date moved to/.test(history) && /Waiting for the national guideline/.test(history) && /Recorded by/.test(history), 'The history lists the due date change, its reason and who made it');
    check(/review cycle/i.test(history) && /written/i.test(history) && /3 years/.test(history), 'The history shows when it was written and its review cycle');
    await shot('reviews-history.png');
    await page.keyboard.press('Escape');
    await wait(200);

    // --- 8. Scenario page
    console.log('\nScenario page and dashboard');
    await page.click(`[data-review-open="${F.over.id}"]`);
    await page.waitForSelector('#view-scenario-detail.active');
    await wait(500);
    check(/Reviews/.test(await page.$eval('#btn-detail-back-label', el => el.textContent)), 'The back button returns to Reviews');
    check(/by Dr Browser/.test(await page.$eval('#scenario-detail-content .doc-governance', el => el.innerText)), 'The document header says who last reviewed it');
    // Menus close on scroll, so bring the button into view before opening it.
    await page.$eval('#btn-detail-more', el => el.scrollIntoView({ block: 'center' }));
    await wait(150);
    await page.click('#btn-detail-more');
    await page.waitForSelector('.popover-menu');
    const detailMenu = await page.$eval('.popover-menu', el => el.innerText);
    check(/Record review/.test(detailMenu) && /Copy/.test(detailMenu) && /Review history/.test(detailMenu), 'The scenario page\'s ⋯ menu has the review actions');
    await page.keyboard.press('Escape');
    await page.evaluate(() => components.setDetailView('full'));
    await wait(300);
    const full = await page.$eval('#scenario-detail-content', el => el.innerText);
    check(/Review history/.test(full) && /Checked against the 2026 BTS guideline/.test(full), 'The full document includes the review history');
    await page.click('#btn-detail-back');
    await wait(400);
    check(await page.evaluate(() => app.currentView) === 'reviews', 'Back goes to the Reviews page');

    await page.evaluate(() => app.navigate('dashboard'));
    await wait(400);
    const link = await page.$('#dashboard-attention .attention-row[data-arg]');
    check(!!link, 'The home attention panel links to the Reviews page');
    await link.click();
    await wait(400);
    check(await page.evaluate(() => app.currentView) === 'reviews' && /status=/.test(page.url()), 'It opens Reviews filtered to what needs doing');


    // --- 9a. Selections hidden by filters
    console.log('\nSelections and filters');
    await page.evaluate(() => app.navigate('reviews'));
    await wait(400);
    await setSearch('RVUI');
    await page.evaluate(() => { const st = components.reviewsState(); st.status = 'all'; st.programme = 'all'; st.reviewer = 'all'; components.renderReviews(); });
    await page.click(`[data-review-select="${F.undated.id}"]`);
    await page.click(`[data-review-select="${F.current.id}"]`);
    await wait(150);
    // Tiles sit at the top of the page; click them directly so a scroll
    // can't put them under the sticky header.
    const tile = (status) => page.$eval(`[data-review-status="${status}"]`, el => el.click());
    await tile('current');
    await wait(200);
    const barText = await page.$eval('#reviews-bulk-bar', el => el.innerText);
    check(/2 selected/.test(barText) && /1 hidden by filters/.test(barText), `The bulk bar says how many selected scenarios the filters hide (${barText.replace(/\s+/g, ' ').slice(0, 60)})`);
    await page.click('[data-review-bulk="review"]');
    await page.waitForSelector('#rv-review-form');
    const targets = await page.$eval('.rv-targets', el => el.innerText);
    check(/RVUI-NONE/.test(targets) && /RVUI Undated DKA/.test(targets) && /RVUI-CUR/.test(targets) && /1 hidden by the current filters/.test(targets) && /Hidden/.test(targets), 'A bulk review lists every target by code and title, marking hidden ones');
    await page.keyboard.press('Escape');
    await wait(200);
    await page.click('[data-review-bulk="reschedule"]');
    await page.waitForSelector('#rv-reschedule-form');
    check(/RVUI Undated DKA/.test(await page.$eval('.rv-targets', el => el.innerText)), 'The due-date dialog lists its targets too');
    await page.keyboard.press('Escape');
    await wait(200);
    await page.click('[data-review-bulk="view"]');
    await page.waitForSelector('.rv-selected-list');
    const selList = await page.$eval('.rv-selected-list', el => el.innerText);
    check(/RVUI Undated DKA/.test(selList) && /Hidden by filters/.test(selList) && /RVUI Current anaphylaxis/.test(selList), 'View selected lists every selected scenario, shown or hidden');
    await page.click(`[data-unselect="${F.undated.id}"]`);
    await wait(200);
    check(!(await page.$eval('#modal-card', el => el.innerText)).includes('RVUI Undated DKA') && /1 selected/.test(await page.$eval('#reviews-bulk-bar', el => el.innerText)), 'A scenario can be removed from the selection there');
    await page.click('#rv-sel-clear');
    await wait(200);
    check(await page.$eval('#reviews-bulk-bar', el => el.hidden), 'Clear selection empties it');
    await tile('current');
    await wait(200);
    await page.select('#review-programme-filter', PROG.id);
    await wait(200);
    await page.click('#reviews-select-all');
    await wait(200);
    const visibleNow = await visibleIds();
    const selectedNow = await page.evaluate(() => [...components.reviewsState().selected]);
    check(selectedNow.length === visibleNow.length && visibleNow.every(id => selectedNow.includes(id)), 'Select all selects only the rows on screen');
    await page.select('#review-programme-filter', 'all');
    await wait(200);
    check(/hidden by filters/.test(await page.$eval('#reviews-bulk-bar', el => el.innerText)) === false, 'Clearing the filter shows the whole selection again');
    await page.click('[data-review-bulk="clear"]');
    await wait(150);

    // --- 9b. Dialog focus
    console.log('\nDialog focus');
    const active = () => page.evaluate(() => {
      const el = document.activeElement;
      return { inModal: !!el?.closest('#modal-card'), id: el?.id || '', menu: el?.dataset?.reviewMenu || '', tag: el?.tagName };
    });
    for (const [label, id] of [['Record review…', 'rv-review-submit'], ['Change due date…', 'rv-reschedule-submit'], ['Review history', null]]) {
      await menuItem(F.over.id, label);
      await page.waitForSelector('#modal-container[style*="flex"]');
      await wait(100);
      check(await page.$eval('#app-shell', el => el.inert), `${label.replace('…', '')}: the page behind the dialog is inert`);
      if (id) await page.focus(`#${id}`);
      else await page.evaluate(() => { const b = [...document.querySelectorAll('#modal-card button')]; b[b.length - 1].focus(); });
      await page.keyboard.press('Tab');
      check((await active()).inModal, `${label.replace('…', '')}: Tab from the last control stays in the dialog`);
      await page.evaluate(() => document.querySelector('#modal-card .modal-head .icon-btn').focus());
      await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
      check((await active()).inModal, `${label.replace('…', '')}: Shift+Tab from the first control stays in the dialog`);
      for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
      check((await active()).inModal, `${label.replace('…', '')}: focus never reaches the page behind`);
      await page.keyboard.press('Escape');
      await wait(200);
      const back = await active();
      check(back.menu === F.over.id && !(await page.$eval('#app-shell', el => el.inert)), `${label.replace('…', '')}: Escape closes it and focus returns to the row’s menu button`);
    }
    // Cancel also returns focus; after a save the redrawn button gets it.
    await menuItem(F.over.id, 'Record review…');
    await page.waitForSelector('#rv-review-form');
    await page.evaluate(() => [...document.querySelectorAll('#rv-review-form button')].find(b => b.textContent.trim() === 'Cancel').click());
    await wait(200);
    check((await active()).menu === F.over.id, 'Cancel returns focus to the opener');
    await page.click('[data-review-bulk="clear"]').catch(() => {});

    // --- 9c. Date validation and calendar arithmetic
    console.log('\nDate validation');
    await menuItem(F.undated.id, 'Record review…');
    await page.waitForSelector('#rv-review-form');
    const setDate = async (sel, v) => { await page.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v); await wait(80); };
    const summaryText = () => page.$eval('#rv-next-summary', el => el.textContent);
    const errorOf = (id) => page.$eval(`#${id}-error`, el => el.textContent.trim()).catch(() => '');
    await setDate('#rv-date', '');
    check(!/Next review due \d/.test(await summaryText()) && /Enter a valid review date/.test(await summaryText()), `Clearing the review date removes the calculated due date (${await summaryText()})`);
    check(/Enter the date of the review/.test(await errorOf('rv-date')) && await page.$eval('#rv-date', el => el.getAttribute('aria-invalid')) === 'true', 'A missing review date is flagged on the field as it changes');
    const tomorrow = rules.addDays(TODAY, 1);
    await setDate('#rv-date', tomorrow);
    check(/can't be in the future/.test(await errorOf('rv-date')) && !/Next review due \d/.test(await summaryText()), 'A future review date is flagged at once, with no calculated due date');
    await setDate('#rv-date', '2026-05-31');
    await page.click('input[name="rv-cycle"][value="6"] + span');
    await wait(80);
    check((await summaryText()).includes('30 Nov 2026'), '31 May 2026 + 6 months = 30 Nov 2026');
    await setDate('#rv-date', '2024-02-29');
    await page.click('input[name="rv-cycle"][value="12"] + span');
    await wait(80);
    check((await summaryText()).includes('28 Feb 2025') && /already passed/.test(await summaryText()), '29 Feb 2024 + 1 year = 28 Feb 2025, flagged as already passed');
    check(/counted from the review date/i.test(await page.$eval('#rv-review-form', el => el.innerText)), 'Cycle choices say they count from the review date');
    await page.click('input[name="rv-cycle"][value="custom"] + span');
    await setDate('#rv-date', '2026-10-01');
    await setDate('#rv-next', '2026-09-30');
    check(/after the review date/.test(await errorOf('rv-next')), 'A custom due date before the review date is flagged on its field');
    await setDate('#rv-next', '');
    await page.click('#rv-review-submit');
    await wait(150);
    check(/Choose when the next review is due/.test(await errorOf('rv-next')) && await page.$eval('#modal-container', el => el.style.display === 'flex'), 'A chosen-date review needs the date before it saves');
    await page.$eval('#rv-reviewer', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await wait(80);
    check(/who reviewed/.test(await errorOf('rv-reviewer')), 'A missing reviewer is flagged as it changes');
    // A historical review whose cycle has already run out saves, and shows overdue.
    await page.type('#rv-reviewer', 'Dr Historic');
    await setDate('#rv-date', rules.addMonths(TODAY, -18));
    await page.click('input[name="rv-cycle"][value="12"] + span');
    await wait(80);
    const historicDue = rules.addMonths(rules.addMonths(TODAY, -18), 12);
    // Double submit: two clicks, one save.
    const beforeLog = ((await api('GET', `/api/scenarios/${F.undated.id}`, null, token)).body.reviewLog || []).length;
    await page.evaluate(() => { const b = document.getElementById('rv-review-submit'); b.click(); b.click(); document.getElementById('rv-review-form').requestSubmit(); });
    await page.waitForFunction(() => document.getElementById('modal-container').style.display === 'none');
    await wait(700);
    const laterNow = (await api('GET', `/api/scenarios/${F.undated.id}`, null, token)).body;
    check((laterNow.reviewLog || []).length === beforeLog + 1, 'Clicking save twice records the review once');
    check(laterNow.nextReviewDue === historicDue && laterNow.lastReviewedBy === 'Dr Historic', 'A historical review saves with its calculated (already passed) due date');
    check(await page.$eval(rowFor(F.undated.id), el => el.classList.contains('is-overdue')), 'That scenario now shows as overdue');

    // Failed save: the dialog stays open with the entries, and says why.
    await page.setRequestInterception(true);
    const failReviews = (req) => (req.url().endsWith('/api/scenarios/reviews') && req.method() === 'POST' ? req.respond({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated server failure.' }) }) : req.continue());
    page.on('request', failReviews);
    await menuItem(F.undated.id, 'Record review…');
    await page.waitForSelector('#rv-review-form');
    await page.type('#rv-notes', 'Will fail');
    await page.click('#rv-review-submit');
    await wait(500);
    const toastText = await page.$$eval('.toast', els => els.map(e => e.innerText).join(' | '));
    check(/Couldn’t record the review: Simulated server failure/.test(toastText) && await page.$eval('#modal-container', el => el.style.display === 'flex'), 'A failed save keeps the dialog open and says why');
    check(await page.$eval('#rv-review-submit', el => !el.disabled) && await page.$eval('#rv-notes', el => el.value) === 'Will fail', 'The entries are kept and the save can be tried again');
    page.off('request', failReviews);
    await page.setRequestInterception(false);
    await page.keyboard.press('Escape');
    await wait(200);
    check(((await api('GET', `/api/scenarios/${F.undated.id}`, null, token)).body.reviewLog || []).length === beforeLog + 1, 'A failed save changes nothing');

    // Due date before the last review: refused inline (and by the server).
    await menuItem(F.undated.id, 'Change due date…');
    await page.waitForSelector('#rv-reschedule-form');
    await setDate('#rv-new-due', rules.addDays(TODAY, -1));
    check(/can't be in the past/.test(await errorOf('rv-new-due')), 'A past due date is flagged as it changes');
    await page.keyboard.press('Escape');
    await wait(200);

    // Persistence after reload
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-reviews.active');
    await wait(500);
    check(/Dr Historic/.test(await rowText(F.undated.id)) && /Dr Browser/.test(await rowText(F.over.id)), 'Recorded reviews are still there after a reload');

    // --- 9d. CSV download
    console.log('\nCSV export');
    const csvFixture = { id: 'scenario_rvui_csv', code: '=RVUI-FORMULA', title: 'RVUI "Quoted", comma', lastReviewed: '2025-01-01', lastReviewedBy: 'Dr A\nSecond line', nextReviewDue: '2030-01-01' };
    await api('POST', '/api/scenarios', csvFixture, token);
    const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-csv-'));
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl, eventsEnabled: true });
    await page.evaluate(() => components.refreshDashboard());
    await wait(500);
    await setSearch('RVUI');
    await page.select('#review-programme-filter', 'none');
    await wait(200);
    const shownIds = await visibleIds();
    check(/Export \d+ shown/.test(await page.$eval('#btn-reviews-export', el => el.innerText)), 'With filters on, the export button says it exports the rows shown');
    await page.click('#btn-reviews-export');
    let file = null;
    for (let i = 0; i < 40 && !file; i++) { await wait(150); file = fs.readdirSync(dl).find(f => f.endsWith('.csv')); }
    check(!!file && /filtered/.test(file), `The CSV downloads (${file || 'nothing'})`);
    const csv = file ? fs.readFileSync(path.join(dl, file), 'utf8') : '';
    const parseCsv = (text) => {
      const out = []; let row = [], cell = '', q = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
        else if (c === '"') q = true;
        else if (c === ',') { row.push(cell); cell = ''; }
        else if (c === '\r' && text[i + 1] === '\n') { row.push(cell); out.push(row); row = []; cell = ''; i++; }
        else cell += c;
      }
      if (cell || row.length) { row.push(cell); out.push(row); }
      return out;
    };
    const table = parseCsv(csv.replace(/^﻿/, ''));
    check(csv.startsWith('﻿') && table[0][0] === 'code' && table[0].includes('next_review_due'), 'It starts with a UTF-8 mark and a header row');
    check(table.length - 1 === shownIds.length, `It holds exactly the ${shownIds.length} rows shown`);
    const csvRow = table.find(r => r[1] === 'RVUI "Quoted", comma');
    check(!!csvRow && csvRow[0] === "'=RVUI-FORMULA", 'A value a spreadsheet would run as a formula is neutralised');
    check(!!csvRow && csvRow[6] === 'Dr A\nSecond line', 'Commas, quotes and line breaks survive the round trip');
    check(/downloaded: the \d+ scenarios? matching your filters/.test(await page.$$eval('.toast', els => els.map(e => e.innerText).join(' | '))), 'The confirmation says how many rows and which ones');
    await page.select('#review-programme-filter', 'all');
    await api('DELETE', `/api/scenarios/${csvFixture.id}`, null, token);
    await api('DELETE', `/api/recycle-bin/${csvFixture.id}`, null, token);
    fs.rmSync(dl, { recursive: true, force: true });

    // --- 9e. 1022px: due status and actions on screen
    console.log('\nLayout');
    for (const width of [1022, 1280, 1440]) {
      await page.setViewport({ width, height: 729 });
      await wait(250);
      const m = await page.evaluate(() => {
        const wrap = document.getElementById('reviews-root');
        const table = wrap.querySelector('table');
        const right = wrap.getBoundingClientRect().right + 1;
        const due = [...table.querySelectorAll('th')].find(th => /Next review due/.test(th.textContent));
        const act = table.querySelector('tbody .col-actions button');
        const nav = document.querySelector('.nav-links');
        const last = [...nav.querySelectorAll('.nav-button')].pop();
        const bar = document.querySelector('.app-header').getBoundingClientRect();
        const newBtn = document.getElementById('nav-btn-new-scenario').getBoundingClientRect();
        return { fits: table.scrollWidth <= wrap.clientWidth, due: due.getBoundingClientRect().right <= right, act: act.getBoundingClientRect().right <= right,
          nav: nav.scrollWidth <= nav.clientWidth && last.getBoundingClientRect().right <= nav.getBoundingClientRect().right + 1 && newBtn.right <= bar.right };
      });
      check(m.fits && m.due && m.act, `At ${width}px the table fits, with the due status and actions on screen`);
      check(m.nav, `At ${width}px every nav tab and New scenario are fully shown`);
      if (width === 1022) await shot('reviews-1022.png');
    }
    await page.setViewport({ width: 1280, height: 860 });

    // --- 9. Read-Only view
    console.log('\nRead-Only');
    await signIn('faculty@simhub.local', 'faculty123');
    await page.goto(`${URL}/#/reviews?q=RVUI`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-reviews.active');
    await wait(600);
    check((await visibleIds()).length >= 5, 'Read-Only faculty can see the schedule');
    check((await page.$$('[data-review-select]')).length === 0, 'Read-Only faculty get no selection checkboxes');
    // Menus close on scroll, so bring the row into view before opening one.
    await page.$eval(`[data-review-menu="${F.over.id}"]`, el => el.scrollIntoView({ block: 'center' }));
    await wait(150);
    await page.click(`[data-review-menu="${F.over.id}"]`);
    await page.waitForSelector('.popover-menu');
    const roMenu = await page.$eval('.popover-menu', el => el.innerText);
    check(/Review history/.test(roMenu) && !/Record review|Rename|Copy|Change due/.test(roMenu), 'Their row menu only opens and shows history');
    await page.keyboard.press('Escape');

    // --- 10. Phone layout
    await page.setViewport({ width: 390, height: 800 });
    await wait(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 0, `No sideways page scroll on a phone (${overflow}px)`);
    await shot('reviews-phone.png', { fullPage: true });


    // --- 11. Editor: only their programme's scenarios
    console.log('\nEditor');
    await page.setViewport({ width: 1280, height: 860 });
    await api('POST', '/api/users', { email: 'rvui.editor@simhub.local', name: 'RVUI Editor', role: 'Editor', password: 'RvuiEditor123!', programmeIds: [PROG.id] }, token);
    const ed = await ensureRotatedLogin(URL, 'rvui.editor@simhub.local', 'RvuiEditor123!');
    await skipTour(URL, ed.body.token);
    await signIn('rvui.editor@simhub.local', 'RvuiEditor123!');
    await page.goto(`${URL}/#/reviews?q=RVUI`, { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('#view-reviews.active');
    await wait(600);
    const editable = await page.$$eval('[data-review-select]', els => els.map(e => e.dataset.reviewSelect));
    check(editable.includes(F.over.id) && !editable.includes(F.later.id) && !editable.includes(F.undated.id), 'An Editor can select only scenarios in their programmes');
    await page.$eval(`[data-review-menu="${F.later.id}"]`, el => el.scrollIntoView({ block: 'center' }));
    await wait(150);
    await page.click(`[data-review-menu="${F.later.id}"]`);
    await page.waitForSelector('.popover-menu');
    const edMenu = await page.$eval('.popover-menu', el => el.innerText);
    check(!/Record review|Rename|Change due/.test(edMenu) && /Copy/.test(edMenu), 'Outside their programmes an Editor can view and copy, not change');
    await page.keyboard.press('Escape');
    await api('DELETE', '/api/users/rvui.editor@simhub.local', null, token);

    // --- 12. Review status boundaries on a fixed clock
    console.log('\nStatus boundaries (clock fixed at 15 Jun 2030)');
    const FIXED = '2030-06-15';
    const boundary = [
      ['yesterday', -1, 'overdue', 'Overdue by 1 day'], ['today', 0, 'due30', 'Due today'], ['plus30', 30, 'due30', 'Due in 30 days'],
      ['plus31', 31, 'due90', 'Due in 31 days'], ['plus90', 90, 'due90', 'Due in 3 months'], ['plus91', 91, 'current', 'Due in 3 months']
    ];
    const bIds = [];
    for (const [name, days] of boundary) {
      const id = `scenario_rvui_b_${name}`;
      bIds.push(id);
      await api('POST', '/api/scenarios', { id, code: `RVUI-B-${name.toUpperCase()}`, title: `RVUI Boundary ${name}`, nextReviewDue: rules.addDays(FIXED, days) }, token);
    }
    await api('POST', '/api/scenarios', { id: 'scenario_rvui_b_missing', code: 'RVUI-B-MISSING', title: 'RVUI Boundary missing' }, token);
    // An unreadable date can only arrive from an older record, so import one.
    await api('POST', '/api/backup/import', { source: 'SimHub', scenarios: [{ id: 'scenario_rvui_b_bad', code: 'RVUI-B-BAD', title: 'RVUI Boundary bad', nextReviewDue: '31/02/2030' }] }, token);
    bIds.push('scenario_rvui_b_missing', 'scenario_rvui_b_bad');
    const clockPage = await browser.newPage();
    clockPage.on('pageerror', e => pageErrors.push(e.message));
    await clockPage.evaluateOnNewDocument((fixed) => {
      const Real = Date;
      const at = new Real(`${fixed}T12:00:00`).getTime();
      class Fixed extends Real { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } }
      window.Date = Fixed;
    }, FIXED);
    await signInPage(clockPage, URL, 'admin@simhub.local', 'admin123');
    await clockPage.goto(URL, { waitUntil: 'networkidle2' });
    await clockPage.goto(`${URL}/#/reviews?q=RVUI%20Boundary`, { waitUntil: 'networkidle2' });
    await clockPage.reload({ waitUntil: 'networkidle2' });
    await clockPage.waitForSelector('#view-reviews.active');
    await wait(600);
    for (const [name, , bucket, words] of boundary) {
      const got = await clockPage.$eval(`#reviews-root tr[data-sid="scenario_rvui_b_${name}"]`, el => ({ text: el.innerText, cls: el.className })).catch(() => ({ text: '', cls: '' }));
      const bucketOk = await clockPage.evaluate((id, b) => components.reviewRows().find(r => r.s.id === id)?.bucket === b, `scenario_rvui_b_${name}`, bucket);
      const cls = bucket === 'overdue' ? 'is-overdue' : bucket === 'current' ? '' : 'is-due';
      check(bucketOk && got.text.includes(words) && (cls ? got.cls.includes(cls) : !/is-(overdue|due)/.test(got.cls)), `Due ${name}: ${bucket}, “${words}”`);
    }
    const missingRow = await clockPage.$eval('#reviews-root tr[data-sid="scenario_rvui_b_missing"]', el => el.innerText).catch(() => '');
    const badRow = await clockPage.$eval('#reviews-root tr[data-sid="scenario_rvui_b_bad"]', el => el.innerText).catch(() => '');
    check(/No review date/.test(missingRow) && /Not a valid date/.test(badRow), 'Missing and unreadable due dates are told apart in each row');
    await clockPage.click('[data-review-status="undated"]');
    await wait(200);
    const undatedIds = await clockPage.$$eval('#reviews-root tbody tr[data-sid]', els => els.map(e => e.dataset.sid));
    check(undatedIds.includes('scenario_rvui_b_missing') && undatedIds.includes('scenario_rvui_b_bad') && undatedIds.length === 2, 'Both are under No valid date');
    await clockPage.close();
    for (const id of bIds) { await api('DELETE', `/api/scenarios/${id}`, null, token); await api('DELETE', `/api/recycle-bin/${id}`, null, token); }

    check(pageErrors.length === 0, `No page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`);
  } catch (err) {
    failed++;
    console.error('❌ REVIEWS TEST CRASHED:', err);
  } finally {
    await browser.close();
    await cleanup();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
run();
