// Browser tests for the session checklists (#/checklists): the nav tab and
// address, the two checklists as numbered questions under their sections,
// switching tabs (click, arrow keys, ?list=), print, the Read-Only view, an
// Admin editing (add, reorder, cancel, unsaved-changes prompt, save, restore
// original), and layouts down to 320px.
//
// It edits the checklists and restores the originals at the end. Run it
// against a disposable copy of the data: PORT=3456 npm run test:checklists.
// Set SCREENSHOT_DIR to save screenshots.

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

async function resetChecklists(token) {
  await fetch(`${URL}/api/checklists`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
}

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) { console.error('Chrome not found. Set CHROME_PATH.'); process.exit(1); }
  const admin = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  await skipTour(URL, admin.body.token);
  const faculty = await ensureRotatedLogin(URL, 'faculty@simhub.local', 'faculty123');
  await skipTour(URL, faculty.body.token);
  await resetChecklists(admin.body.token);

  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1360, height: 900 } });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (name, fullPage = false) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name), fullPage }); } };
  const signIn = async (email, password) => {
    await page.deleteCookie(...(await page.cookies(URL)));
    await signInPage(page, URL, email, password);
    await page.goto(URL, { waitUntil: 'networkidle2' });
  };
  const go = async (hash) => { await page.evaluate(h => { location.hash = h; }, hash); await wait(400); };
  const hash = () => page.evaluate(() => location.hash);
  const sheet = () => page.evaluate(() => {
    const s = document.querySelector('.cl-sheet.is-shown');
    return s && {
      title: s.querySelector('.cl-title')?.textContent,
      headings: [...s.querySelectorAll('.cl-group-head')].map(h => h.textContent),
      numbers: [...s.querySelectorAll('.cl-num')].map(n => n.textContent),
      questions: [...s.querySelectorAll('.cl-question')].map(q => q.textContent),
      details: [...s.querySelectorAll('.cl-item')].map(i => [...i.querySelectorAll('.cl-details li')].map(li => li.textContent))
    };
  });
  // Answer the app's own confirm dialog.
  const answerConfirm = async (confirm) => {
    await page.waitForSelector('#confirm-accept-btn', { visible: true, timeout: 3000 });
    await page.click(confirm ? '#confirm-accept-btn' : '#confirm-cancel-btn');
    await wait(350);
  };

  try {
    // --- 1. Reading, as a Read-Only member of faculty
    console.log('\nReading (Read-Only)');
    await signIn('faculty@simhub.local', 'faculty123');
    await page.waitForSelector('#view-dashboard.active');
    const navTab = await page.$('#nav-btn-checklists');
    check(!!navTab, 'Checklists is in the top bar for Read-Only users');
    const explore = await page.evaluate(() => [...document.querySelectorAll('#dashboard-explore')].some(b => /Checklists/.test(b.textContent)));
    check(explore, 'Explore SimHub has a Checklists card');
    await page.click('#nav-btn-checklists');
    await page.waitForSelector('.cl-sheet.is-shown .cl-question');
    check(await hash() === '#/checklists', 'The page has its own address');
    check(await page.title() === 'Checklists · SimHub', 'The tab title names the page');
    check(await page.$eval('#nav-btn-checklists', b => b.getAttribute('aria-current')) === 'page', 'The top-bar tab shows it is the current page');

    let s = await sheet();
    check(s.title === 'Technician', 'The technician checklist opens first');
    check(JSON.stringify(s.headings) === JSON.stringify(['Before the first scenario', 'At the end of the day']), 'Questions sit under when they apply');
    check(s.numbers.join(',') === '1,2,3,4,5,6,7,8,9,10,11', 'Questions are numbered straight through both sections');
    check(s.questions.every(q => q.endsWith('?')), 'Every item is a question');
    check(JSON.stringify(s.details[1]) === JSON.stringify(['Cameras', 'Microphone', 'Telephone', 'Earpieces']), 'Grouped things are listed under their question');
    check(!/GHH|BHH/.test(await page.$eval('#checklists-root', r => r.textContent)), 'No site-specific items');
    check(await page.$('.cl-sheet.is-shown input, .cl-sheet.is-shown [type=checkbox]') === null, 'There is nothing to tick: prompts only');
    check(await page.$('#btn-checklists-edit') === null, 'Read-Only users get no Edit button');
    check(!!(await page.$('[data-click="checklists.print"]')), 'There is a Print button');
    await shot('checklists-technician.png');

    await page.click('#cl-tab-educator');
    await wait(150);
    s = await sheet();
    check(s.title === 'Educator' && s.numbers.length === 10, 'The Educator tab shows its ten questions');
    check(await hash() === '#/checklists?list=educator', 'The address remembers the tab');
    await shot('checklists-educator.png');

    await page.focus('#cl-tab-educator');
    await page.keyboard.press('ArrowLeft');
    await wait(150);
    check((await sheet()).title === 'Technician', 'Arrow keys move between the tabs');
    check(await page.evaluate(() => document.activeElement?.id) === 'cl-tab-technician', 'Focus follows the chosen tab');

    await page.goto(`${URL}/#/checklists?list=educator`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('.cl-sheet.is-shown .cl-question');
    check((await sheet()).title === 'Educator', 'Opening ?list=educator shows the Educator checklist');

    // Print shows every checklist, each on its own page, and nothing else.
    await page.evaluate(() => document.body.classList.add('cl-printing'));
    await page.emulateMediaType('print');
    const printed = await page.evaluate(() => ({
      sheets: [...document.querySelectorAll('.cl-sheet')].filter(e => getComputedStyle(e).display !== 'none').length,
      header: getComputedStyle(document.querySelector('.app-header')).display,
      tabs: getComputedStyle(document.querySelector('.cl-bar')).display,
      breakAfter: getComputedStyle(document.querySelector('.cl-sheet')).breakAfter
    }));
    check(printed.sheets === 2 && printed.header === 'none' && printed.tabs === 'none', 'Printing shows both checklists without the app around them');
    check(printed.breakAfter === 'page', 'Each checklist prints on its own page');
    if (SHOTS) await page.pdf({ path: path.join(SHOTS, 'checklists-print.pdf'), format: 'A4', printBackground: true });
    await page.emulateMediaType(null);
    await page.evaluate(() => document.body.classList.remove('cl-printing'));

    // --- 2. Editing, as an Admin
    console.log('\nEditing (Admin)');
    await signIn('admin@simhub.local', 'admin123');
    await go('#/checklists');
    await page.waitForSelector('#btn-checklists-edit');
    await page.click('#cl-tab-technician');
    await page.click('#btn-checklists-edit');
    await page.waitForSelector('.cl-editor');
    check(await page.evaluate(() => document.activeElement?.id) === 'cl-edit-title', 'Edit opens the editor with the name focused');
    check(await page.$('[data-click="checklists.print"]') === null, 'Print steps aside while editing');
    check(await page.$$eval('.cl-edit-question', els => els.length) === 11, 'Every question is editable');

    // Add a question to the first section, with sub-points.
    await page.click('.cl-edit-group [data-click="checklists.addItem"]');
    await wait(150);
    const newQ = await page.evaluate(() => document.activeElement?.id);
    check(/^cl-q-q-/.test(newQ || ''), 'Add question focuses the new question');
    await page.keyboard.type('Is the oxygen supply turned on?');
    const newDetails = '#' + newQ.replace('cl-q-', 'cl-d-');
    await page.type(newDetails, 'Wall oxygen\nPortable cylinder');
    // Move it up one place.
    const [gi, ii] = await page.evaluate((id) => {
      const btn = document.getElementById(id).closest('.cl-edit-item').querySelector('[data-click="checklists.moveItem"]');
      return JSON.parse(btn.dataset.args);
    }, newQ);
    await page.click(`[data-click="checklists.moveItem"][data-args='${JSON.stringify([gi, ii, -1])}']`);
    await wait(150);
    const order = await page.$$eval('.cl-edit-group:first-of-type .cl-edit-question', els => els.map(e => e.value));
    check(order[7] === 'Is the oxygen supply turned on?' && order[8] === 'Has the defib trolley been checked?', 'A question moves up past its neighbour');
    await shot('checklists-editing.png');

    // Leaving with unsaved changes asks first; keep editing.
    await page.click('#nav-btn-home');
    await answerConfirm(false);
    check(await page.$('.cl-editor') !== null && await hash() === '#/checklists', 'Leaving with unsaved changes asks, and Keep editing stays');

    await page.click('#cl-save');
    await page.waitForSelector('.cl-sheet.is-shown .cl-question');
    await wait(200);
    s = await sheet();
    check(s.questions[7] === 'Is the oxygen supply turned on?' && s.numbers.length === 12, 'Saved: the new question is numbered in place');
    check(JSON.stringify(s.details[7]) === JSON.stringify(['Wall oxygen', 'Portable cylinder']), 'Saved: its sub-points, one per line');
    check(/Last edited by/.test(await page.$eval('#checklists-root', r => r.textContent)), 'The page says who last edited it');

    // Cancel leaves the saved version alone.
    await page.click('#btn-checklists-edit');
    await page.waitForSelector('.cl-editor');
    await page.click('.cl-edit-item [data-click="checklists.removeItem"]');
    await wait(100);
    await page.click('[data-click="checklists.cancelEdit"]');
    await answerConfirm(true);
    check((await sheet()).numbers.length === 12, 'Cancel discards unsaved changes');

    // Read-Only users see the edit.
    await signIn('faculty@simhub.local', 'faculty123');
    await go('#/checklists');
    await page.waitForSelector('.cl-sheet.is-shown .cl-question');
    check((await sheet()).questions.includes('Is the oxygen supply turned on?'), 'Everyone sees the saved edit');

    // Restore the original wording.
    await signIn('admin@simhub.local', 'admin123');
    await go('#/checklists');
    await page.waitForSelector('#btn-checklists-edit');
    await page.click('#btn-checklists-edit');
    await page.waitForSelector('.cl-editor');
    await page.click('[data-click="checklists.resetToDefault"]');
    await answerConfirm(true);
    await page.waitForSelector('.cl-sheet.is-shown .cl-question');
    s = await sheet();
    check(s.numbers.length === 11 && !s.questions.includes('Is the oxygen supply turned on?'), 'Restore original wording brings the defaults back');

    // --- 3. Small screens
    console.log('\nSmall screens');
    for (const width of [768, 390, 320]) {
      await page.setViewport({ width, height: 900 });
      await wait(200);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(overflow <= 0, `No sideways scroll at ${width}px`);
      await shot(`checklists-${width}.png`);
    }
    await page.setViewport({ width: 390, height: 900 });
    await page.click('#btn-checklists-edit').catch(() => {});
    await page.waitForSelector('.cl-editor');
    const editOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(editOverflow <= 0, 'The editor fits a phone without sideways scroll');
    await shot('checklists-edit-390.png');
    await page.click('[data-click="checklists.cancelEdit"]');

    check(errors.length === 0, `No console errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  } catch (err) {
    failed++;
    console.error('❌ Test run crashed:', err);
    await shot('checklists-crash.png');
  } finally {
    await resetChecklists(admin.body.token);
    await browser.close();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run();
