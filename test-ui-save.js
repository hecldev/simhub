const puppeteer = require('puppeteer-core');
const { getChromePath, ensureRotatedLogin, skipTour } = require('./dev-helpers');

const PORT = process.env.PORT || 3000;
const URL = `http://localhost:${PORT}`;

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) {
    console.error('❌ Google Chrome not found. Set CHROME_PATH to your Chrome/Chromium binary.');
    process.exit(1);
  }

  // Fresh installs seed the admin account with a provisional password that
  // forces a rotation modal on first login; complete the rotation over the
  // API first so the UI flow below goes straight to the dashboard.
  const adminLogin = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  await skipTour(URL, adminLogin.body.token);

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    defaultViewport: { width: 1440, height: 900 }
  });

  try {
    const page = await browser.newPage();
    
    // Bind console log to see page errors
    page.on('console', msg => console.log('PAGE LOG:', msg.text()));
    page.on('pageerror', err => console.error('PAGE EXCEPTION:', err.toString()));

    console.log('Navigating to SimHub...');
    await page.goto(URL, { waitUntil: 'networkidle2' });

    console.log('Logging in as Admin...');
    await page.evaluate(() => {
      document.getElementById('login-email').value = '';
      document.getElementById('login-password').value = '';
    });
    await page.type('#login-email', 'admin@simhub.local');
    await page.type('#login-password', 'admin123');
    await page.click('button[type="submit"]');

    // Wait for the programme dashboard to load
    await page.waitForSelector('.programme-card', { timeout: 8000 });
    console.log('Logged in successfully!');

    // Click "New Scenario" button in header
    console.log('Navigating to Scenario Creation Wizard...');
    const newScenarioNavBtn = await page.waitForSelector('#nav-btn-new-scenario');
    await newScenarioNavBtn.click();

    // Wait for the form view to be active
    await page.waitForSelector('#view-scenario-form.active', { timeout: 5000 });
    console.log('Wizard loaded successfully!');

    // Fill out General fields
    console.log('Filling out basic metadata...');
    await page.type('#form-title', 'Automated UI Test Scenario');
    await page.type('#form-code', 'UI-CRUD-100');
    await page.type('#form-summary', 'A scenario created programmatically by headless Chrome to verify forms.');
    await page.type('#form-targetLearners', 'Final Year Students');
    await page.type('#form-location', 'Mock Ward Room A');

    // Fill out Patient Demographics
    console.log('Switching to Patient step and entering demographics...');
    await page.click('#editor-steps .editor-tab[data-step="tab-patient"]');
    await page.waitForSelector('#form-patName', { visible: true, timeout: 2000 });
    await page.type('#form-patName', 'Test Patient Sam');
    await page.type('#form-patAge', '50 yrs');
    await page.type('#form-patSex', 'Male');
    await page.type('#form-patWeight', '80 kg');
    await page.type('#form-patPC', 'Shortness of breath');
    await page.type('#form-patHistory', 'Developed dyspnea 2 hours ago.');
    await page.type('#form-patAllergies', 'None known');

    // Governance comes last: version, review dates (date pickers), sign-off
    console.log('Filling out governance...');
    await page.click('#editor-steps .editor-tab[data-step="tab-governance"]');
    await page.waitForSelector('#form-authors', { visible: true, timeout: 2000 });
    await page.$eval('#form-lastReviewed', el => { el.value = '2026-05-27'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('#form-nextReviewDue', el => { el.value = '2029-05-27'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.type('#form-authors', 'Automated QA Test Script');
    await page.type('#form-clinicalReviewer', 'QA Clinical Lead');
    await page.type('#form-educationalReviewer', 'QA Educational Lead');

    // Review, then "Mark ready for use" (every governance detail is filled in)
    console.log('Reviewing and marking the scenario ready...');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('#btn-save-scenario');
    await page.waitForSelector('#tab-review:not([hidden]) #review-readiness.is-success', { timeout: 3000 });
    await page.click('#btn-next-tab');

    // Verify it transitioned back to the detail view of the new scenario
    console.log('Waiting for detail view to load...');
    await page.waitForSelector('#view-scenario-detail.active', { timeout: 8000 });
    console.log('Transitioned back to Scenario Detail Sheet successfully!');

    // Fetch the title from the details view to check it loaded our scenario
    const detailsTitle = await page.$eval('#scenario-detail-content h1', el => el.innerText);
    console.log(`Loaded scenario title in details view: "${detailsTitle}"`);

    if (detailsTitle.includes('Automated UI Test Scenario')) {
      console.log('\n✅ UI TEST SUCCESS: New scenarios are successfully created, compiled, and saved through the web form!');
      
      // Clean up the created test scenario
      console.log('Cleaning up: Deleting UI test scenario...');
      // Move to recycle bin is the last item of the ⋯ menu.
      await page.click('#btn-detail-more');
      const binItem = await page.waitForSelector('xpath/.//*[contains(@class,"popover-item")][contains(., "Move to recycle bin")]');
      await binItem.click();

      // Accept the styled in-app confirmation dialog
      const confirmBtn = await page.waitForSelector('#confirm-accept-btn', { timeout: 5000 });
      await confirmBtn.click();

      await page.waitForSelector('#view-dashboard.active', { timeout: 5000 });
      console.log('Cleanup finished successfully.');
      
      await browser.close();
      process.exit(0);
    } else {
      console.error('\n❌ UI TEST FAILURE: Details view title does not match!');
      await browser.close();
      process.exit(1);
    }

  } catch (err) {
    console.error('\n❌ UI TEST CRASHED:', err);
    await browser.close();
    process.exit(1);
  }
}

run();
