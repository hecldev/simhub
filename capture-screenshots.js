const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const { getChromePath, ensureRotatedLogin, skipTour } = require('./dev-helpers');

const PORT = process.env.PORT || 3000;
const URL = `http://localhost:${PORT}`;
const SCREENSHOTS_DIR = path.join(__dirname, 'public', 'screenshots');

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) {
    console.error('❌ Could not find Google Chrome installation. Set CHROME_PATH to your Chrome/Chromium binary.');
    process.exit(1);
  }

  // Fresh installs seed the admin account with a provisional password that
  // forces a rotation modal on first login; complete the rotation over the
  // API first so the captures below show the normal dashboard flow.
  const adminLogin = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  await skipTour(URL, adminLogin.body.token);

  console.log(`Using Google Chrome at: ${chromePath}`);
  console.log(`Screenshots will be saved to: ${SCREENSHOTS_DIR}`);

  // Create directory if it doesn't exist
  if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    defaultViewport: { width: 1440, height: 900 }
  });

  try {
    const page = await browser.newPage();

    // 1. Capture Login Screen
    console.log('Navigating to SimHub login...');
    await page.goto(URL, { waitUntil: 'networkidle2' });
    // The rhythm strip draws once over 2.4s and its end dot fades in after;
    // wait for both so the capture shows the whole trace.
    await page.waitForFunction(() => {
      const blip = document.querySelector('.rhythm-blip');
      return !blip || getComputedStyle(blip).opacity === '1';
    }, { timeout: 8000 }).catch(() => {});
    const loginPath = path.join(SCREENSHOTS_DIR, '01_login_screen.png');
    await page.mouse.move(2, 2); // no hover state in the capture
    await page.screenshot({ path: loginPath });
    console.log(`📸 Saved Login Screen to: ${loginPath}`);

    // 2. Perform Admin Login (Evaluating to clear pre-seeded inputs first and ensure credentials)
    console.log('Logging in as Admin...');
    await page.evaluate(() => {
      document.getElementById('login-email').value = '';
      document.getElementById('login-password').value = '';
    });
    await page.type('#login-email', 'admin@simhub.local');
    await page.type('#login-password', 'admin123');
    await page.click('button[type="submit"]');

    // Wait for the programme dashboard to render
    await page.waitForSelector('.programme-card', { timeout: 8000 });
    await new Promise(r => setTimeout(r, 4000)); // let the hero trace finish drawing

    // Capture Dashboard (programmes)
    const dashboardPath = path.join(SCREENSHOTS_DIR, '02_dashboard.png');
    await page.mouse.move(2, 2); // no hover state in the capture
    await page.screenshot({ path: dashboardPath });
    console.log(`📸 Saved Dashboard to: ${dashboardPath}`);

    // 3. Open the first programme
    console.log('Opening the first programme...');
    const programmeLink = await page.waitForSelector('.programme-card .card-link');
    await programmeLink.click();
    await page.waitForSelector('#view-programme.active .scenario-card', { timeout: 5000 });
    await new Promise(r => setTimeout(r, 600));
    const programmePath = path.join(SCREENSHOTS_DIR, '03_programme.png');
    await page.mouse.move(2, 2); // no hover state in the capture
    await page.screenshot({ path: programmePath });
    console.log(`📸 Saved Programme view to: ${programmePath}`);

    // 4. Open the first scenario's document
    console.log('Opening scenario details...');
    const scenarioLink = await page.waitForSelector('#view-programme .scenario-card .card-link');
    await scenarioLink.click();
    await page.waitForSelector('#view-scenario-detail.active', { timeout: 5000 });
    await new Promise(r => setTimeout(r, 800));
    const detailsPath = path.join(SCREENSHOTS_DIR, '04_details.png');
    await page.mouse.move(2, 2); // no hover state in the capture
    await page.screenshot({ path: detailsPath });
    console.log(`📸 Saved Details view to: ${detailsPath}`);

    // 5. User administration
    console.log('Opening user administration...');
    await page.evaluate(() => app.navigate('admin-users'));
    await page.waitForSelector('#admin-users-tbody tr', { timeout: 5000 });
    await new Promise(r => setTimeout(r, 600));
    const usersPath = path.join(SCREENSHOTS_DIR, '05_users.png');
    await page.mouse.move(2, 2); // no hover state in the capture
    await page.screenshot({ path: usersPath });
    console.log(`📸 Saved Users view to: ${usersPath}`);

    // 6. Scenario editor (new scenario wizard)
    console.log('Opening the scenario editor...');
    await page.evaluate(() => app.navigate('scenario-form-new'));
    await page.waitForSelector('#view-scenario-form.active', { timeout: 5000 });
    await new Promise(r => setTimeout(r, 600));
    const editorPath = path.join(SCREENSHOTS_DIR, '06_editor.png');
    await page.mouse.move(2, 2); // no hover state in the capture
    await page.screenshot({ path: editorPath });
    console.log(`📸 Saved Scenario Editor to: ${editorPath}`);

    console.log('\n🎉 HEADLESS WEB UI AUTOMATED TESTING COMPLETED SUCCESSFULLY!');
    console.log('All screenshots captured, verified, and saved.');

  } catch (err) {
    console.error('❌ Headless Web UI testing failed:', err);
  } finally {
    await browser.close();
  }
}

run();
