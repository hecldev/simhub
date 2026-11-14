// Browser tests for the guide (#/guide): the home page, search (typing,
// highlighting, arrow keys, Enter), articles (contents, section links, focus,
// previous / next), the "?" help button opening the article for the page
// you're on with a way back, the user menu entry, addresses and reloads, an
// unknown article, the Read-Only view, and layouts down to 320px.
//
// It only reads, so it creates no fixtures. Run it against a disposable copy
// of the data: PORT=3456 npm run test:guide. Set SCREENSHOT_DIR to save
// screenshots.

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

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) { console.error('Chrome not found. Set CHROME_PATH.'); process.exit(1); }
  const admin = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  await skipTour(URL, admin.body.token);
  const faculty = await ensureRotatedLogin(URL, 'faculty@simhub.local', 'faculty123');
  await skipTour(URL, faculty.body.token);

  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new', defaultViewport: { width: 1360, height: 900 } });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name), fullPage: false }); } };
  const signIn = async (email, password) => {
    await page.deleteCookie(...(await page.cookies(URL)));
    await signInPage(page, URL, email, password);
    await page.goto(URL, { waitUntil: 'networkidle2' });
  };
  const go = async (hash) => {
    await page.evaluate(h => { location.hash = h; }, hash);
    await wait(350);
  };
  const hash = () => page.evaluate(() => location.hash);
  const focused = () => page.evaluate(() => {
    const el = document.activeElement;
    return { tag: el?.tagName, id: el?.id, text: el?.textContent.trim().slice(0, 60), cls: el?.className };
  });

  try {
    await signIn('admin@simhub.local', 'admin123');
    await page.waitForSelector('#view-dashboard.active');

    // --- 1. Home
    console.log('\nHome');
    await go('#/guide');
    await page.waitForSelector('#view-guide.active .guide-home');
    const home = await page.evaluate(() => ({
      title: document.title,
      h1: document.querySelector('#view-guide h1')?.textContent,
      topics: document.querySelectorAll('.guide-topic').length,
      path: document.querySelectorAll('.guide-path-step').length,
      questions: document.querySelectorAll('.guide-question').length,
      helpActive: document.getElementById('nav-btn-guide')?.getAttribute('aria-current'),
      roleBadge: document.querySelector('.guide-path-desc .badge')?.textContent
    }));
    check(home.h1 === 'Guide' && home.title === 'Guide · SimHub', 'The guide has its heading and tab title');
    check(home.topics === 8, `Every topic has a card (${home.topics})`);
    check(home.path === 5 && home.roleBadge === 'Admin', 'An Admin gets their own five-step reading path');
    check(home.questions === 8, 'Common questions are listed');
    check(home.helpActive === 'page', 'The ? button shows the guide is the current page');
    await shot('guide-home.png');

    // --- 2. Search
    console.log('\nSearch');
    await page.click('#guide-search');
    await page.keyboard.type('export lleap');
    await wait(200);
    const res = await page.evaluate(() => ({
      shown: !document.getElementById('guide-results').hidden,
      browseHidden: document.getElementById('guide-browse').hidden,
      first: document.querySelector('.guide-result-title')?.textContent,
      marks: document.querySelectorAll('.guide-results mark').length,
      status: document.getElementById('guide-search-status').textContent,
      clear: !document.querySelector('.search-clear[data-guide-clear]').hidden
    }));
    check(res.shown && res.browseHidden, 'Typing shows results in place of the topics');
    check(res.first === 'Export to Laerdal LLEAP', `The best match comes first ("${res.first}")`);
    check(res.marks > 0, 'Matching words are highlighted');
    check(/articles? found/.test(res.status), `The count is announced ("${res.status}")`);
    check(res.clear, 'The search shows a clear button');
    check((await hash()) === '#/guide?q=export%20lleap', 'The search is kept in the address');
    await shot('guide-search.png');

    await page.keyboard.press('ArrowDown');
    check((await focused()).cls.includes('guide-result'), '↓ moves into the results');
    await page.keyboard.press('ArrowUp');
    check((await focused()).id === 'guide-search', '↑ from the first result returns to the search');

    await page.evaluate(() => { const i = document.getElementById('guide-search'); i.value = ''; });
    await page.keyboard.type('zzqxv');
    await wait(150);
    check(await page.$eval('.guide-empty h2', el => el.textContent.includes('zzqxv')), 'No match says what was searched');
    await page.click('.guide-empty [data-guide-clear]');
    await wait(150);
    check(await page.$eval('#guide-browse', el => !el.hidden), '“Show every topic” clears the search');

    await page.type('#guide-search', 'allergies');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.guide-article');
    await wait(400);
    check((await hash()).startsWith('#/guide/outcomes-patient'), 'Enter opens the first result');
    const sectionFocus = await focused();
    check(sectionFocus.id === 'g-allergies', `…at the matching section, with focus on its heading (${sectionFocus.id})`);

    // --- 3. Article
    console.log('\nArticle');
    await go('#/guide/phases');
    await page.waitForSelector('.guide-article');
    const art = await page.evaluate(() => ({
      title: document.title,
      h1: document.getElementById('guide-article-title')?.textContent,
      crumbs: [...document.querySelectorAll('.guide-crumbs li')].map(li => li.textContent.trim()).join(' '),
      toc: document.querySelectorAll('.guide-toc [data-guide-section]').length,
      sections: document.querySelectorAll('.guide-body h2.guide-h2').length,
      current: document.querySelector('.guide-nav-link[aria-current="page"]')?.textContent,
      steps: document.querySelectorAll('.guide-body .g-steps > li').length,
      callout: !!document.querySelector('.guide-body .g-callout .sr-only'),
      pagers: document.querySelectorAll('.guide-pager').length,
      related: document.querySelectorAll('.guide-related-link').length,
      read: document.querySelector('.guide-meta')?.textContent.includes('min read')
    }));
    check(art.h1 === 'Build the phases' && art.title === 'Build the phases · Guide · SimHub', 'The article has its heading and tab title');
    check(art.crumbs === 'Guide Writing scenarios', `The breadcrumb names the topic ("${art.crumbs}")`);
    check(art.toc === art.sections && art.sections >= 4, 'On this page lists every section');
    check(art.current === 'Build the phases', 'The topic list marks the current article');
    check(art.steps >= 4 && art.callout && art.read, 'Steps, callouts and reading time render');
    check(art.pagers === 2 && art.related >= 2, 'Previous / next and related articles are offered');
    await shot('guide-article.png');

    await page.click('.guide-toc [data-guide-section="arrange"]');
    await wait(700);
    check((await hash()) === '#/guide/phases?section=arrange', 'A contents link records the section in the address');
    check((await focused()).id === 'g-arrange', 'A contents link moves focus to its section');
    const active = await page.$eval('.guide-toc a.active', el => el.dataset.guideSection).catch(() => null);
    check(active === 'arrange', `The section being read is marked (${active})`);

    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('.guide-article');
    await wait(500);
    const top = await page.$eval('#g-arrange', el => Math.round(el.getBoundingClientRect().top));
    check(top >= 0 && top < 200, `Reloading returns to the section (top ${top}px)`);

    await page.click('.guide-pager-next');
    await wait(500);
    check((await hash()) === '#/guide/debrief' && (await focused()).id === 'guide-article-title', 'Next opens the next article and focuses its heading');
    await page.goBack();
    await wait(500);
    check((await hash()).startsWith('#/guide/phases'), 'Back returns to the previous article');

    const goto = await page.$$eval('.guide-body a.g-goto', els => els.map(e => e.getAttribute('href')));
    await go('#/guide/organiser');
    const orgGoto = await page.$eval('.guide-body a.g-goto', el => ({ href: el.getAttribute('href'), cls: el.className }));
    check(orgGoto.href === '#/organiser' && orgGoto.cls.includes('btn'), '“Take me there” links are buttons to the page');
    await page.click('.guide-body a.g-goto');
    await page.waitForSelector('#view-planner.active');
    check(true, 'A “take me there” link opens the page');
    void goto;

    // --- 4. Help button
    console.log('\nHelp for this page');
    await go('#/reviews');
    await page.waitForSelector('#view-reviews.active');
    await page.click('#nav-btn-guide');
    await page.waitForSelector('.guide-article');
    await wait(300);
    check((await hash()) === '#/guide/reviews-schedule', '? on Reviews opens the review schedule article');
    const back = await page.$eval('.guide-return', el => ({ text: el.textContent.trim(), href: el.getAttribute('href') }));
    check(back.text === 'Back to Reviews' && back.href === '#/reviews', 'The article offers a way back to Reviews');
    await page.click('a.guide-nav-link[href="#/guide/insights"]');
    await wait(400);
    check(!!(await page.$('.guide-return')), 'The way back stays while reading other articles');
    await page.click('.guide-return');
    await page.waitForSelector('#view-reviews.active');
    check(true, 'The way back returns to Reviews');

    const scenarioId = await page.evaluate(() => components.allScenarios[0]?.id);
    if (scenarioId) {
      await go(`#/scenarios/${scenarioId}?view=manikin`);
      await page.waitForSelector('#view-scenario-detail.active');
      await wait(500);
      await page.click('#nav-btn-guide');
      await wait(500);
      check((await hash()) === '#/guide/lleap-export', '? on a scenario’s Manikin tab opens the LLEAP article');
    }

    await go('#/');
    await page.click('#user-chip');
    await page.click('[data-click="guide.openHome"]');
    await page.waitForSelector('.guide-home');
    check((await hash()) === '#/guide', 'The user menu’s Guide opens the guide home');

    // --- 5. Addresses
    console.log('\nAddresses');
    await go('#/guide/no-such-article');
    check(await page.$eval('#view-not-found', el => el.classList.contains('active')), 'An unknown article shows Not found');

    // --- 6. Read-Only
    console.log('\nRead-Only');
    await signIn('faculty@simhub.local', 'faculty123');
    await go('#/guide');
    await page.waitForSelector('.guide-home');
    const ro = await page.evaluate(() => ({
      badge: document.querySelector('.guide-path-desc .badge')?.textContent,
      first: document.querySelector('.guide-path-title')?.textContent
    }));
    check(ro.badge === 'Read-Only' && ro.first === 'Finding your way around', 'Read-Only faculty get a reading path for reading');
    await go('#/guide/users');
    await page.waitForSelector('.guide-article');
    const roArt = await page.evaluate(() => ({
      note: document.querySelector('.guide-role-note')?.textContent.trim(),
      goto: document.querySelectorAll('.guide-body a.g-goto').length
    }));
    check(/Admins do/.test(roArt.note || ''), 'Admin articles tell Read-Only users who can do it');
    check(roArt.goto === 0, 'Links to pages they can’t use are left out');

    // --- 7. Layout
    console.log('\nLayout');
    for (const width of [1100, 768, 375, 320]) {
      await page.setViewport({ width, height: 800 });
      await go('#/guide/roles');
      await wait(300);
      const m = await page.evaluate(() => ({
        fits: document.documentElement.scrollWidth <= window.innerWidth,
        toc: getComputedStyle(document.querySelector('.guide-toc') || document.body).display,
        inline: !!document.querySelector('.guide-toc-inline') && getComputedStyle(document.querySelector('.guide-toc-inline')).display !== 'none',
        toggle: getComputedStyle(document.querySelector('.guide-nav-toggle')).display !== 'none'
      }));
      check(m.fits, `At ${width}px the article fits without scrolling sideways`);
      if (width <= 1100) check(m.inline, `At ${width}px “On this page” sits inside the article`);
      if (width <= 768) check(m.toggle, `At ${width}px the topic list folds behind “All topics”`);
      if (width === 375) {
        await page.click('.guide-nav-toggle');
        check(await page.$eval('#guide-nav', el => getComputedStyle(el).display !== 'none'), '“All topics” opens the topic list');
        await shot('guide-article-375.png');
        await go('#/guide');
        await wait(300);
        check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'At 375px the guide home fits');
        await shot('guide-home-375.png');
      }
    }

    check(errors.length === 0, `No errors in the console${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  } catch (err) {
    failed++;
    console.error('❌ Test crashed:', err);
  } finally {
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run();
