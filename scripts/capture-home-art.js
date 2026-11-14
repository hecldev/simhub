// Regenerates the home page's imagery (public/img/home/*.webp): real captures
// of SimHub's own pages, cropped to the part that shows what each page is for.
//
//   PORT=3456 node scripts/capture-home-art.js
//
// Run it against a dev server (`npm run dev`) holding a demo library, never a
// real one: whatever that library contains ends up in the images, and the
// images ship to every user. SCENARIO_ID picks the scenario shown in the hero
// and the editor (default: the seeded sample, else the first one listed).

const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const { getChromePath, ensureRotatedLogin, skipTour } = require('../dev-helpers');

const PORT = process.env.PORT || 3000;
const URL = `http://localhost:${PORT}`;
const OUT = path.join(__dirname, '..', 'public', 'img', 'home');
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// Feature thumbnails: an 800 × 500 crop (shown at up to 400 × 250, so 2x).
const THUMB = { width: 800, height: 500 };
const shots = (id) => [
  { name: 'organiser', hash: '#/organiser', x: 16, y: 306 },
  { name: 'reviews', hash: '#/reviews', x: 32, y: 240 },
  { name: 'insights', hash: '#/insights', x: 32, y: 354 },
  { name: 'guide', hash: '#/guide', x: 32, y: 320 },
  { name: 'editor', hash: `#/scenarios/${id}/edit`, x: 32, y: 270 },
  { name: 'users', hash: '#/users', x: 32, y: 214 }
];

async function run() {
  const chromePath = getChromePath();
  if (!chromePath) throw new Error('Could not find Chrome. Set CHROME_PATH.');
  const login = await ensureRotatedLogin(URL, 'admin@simhub.local', 'admin123');
  if (login.status !== 200) throw new Error(`Sign-in failed (HTTP ${login.status}). Is the dev server running on ${PORT}?`);
  await skipTour(URL, login.body.token);
  const list = await (await fetch(`${URL}/api/scenarios`, { headers: { Authorization: `Bearer ${login.body.token}` } })).json();
  const id = process.env.SCENARIO_ID
    || (list.find(s => s.id === 'scenario_sam_phillips') || list.find(s => s.status !== 'draft') || {}).id;
  if (!id) throw new Error('The library has no scenario to show.');

  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: 'new' });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1180, height: 900, deviceScaleFactor: 1 });
    await page.goto(URL, { waitUntil: 'networkidle2' });
    await page.type('#login-email', 'admin@simhub.local');
    await page.type('#login-password', 'admin123');
    await page.click('#login-form button[type="submit"]');
    await page.waitForSelector('#app-shell', { visible: true });
    await wait(4500); // let the welcome toast clear

    const save = async (name, clip) => {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: path.join(OUT, `${name}.webp`), type: 'webp', quality: 84, clip });
      console.log(`Saved ${name}.webp`);
    };

    for (const s of shots(id)) {
      await page.evaluate((hash) => { location.hash = hash; }, s.hash);
      await wait(3200); // arrival motion (the Insights pulse draws for 2.4s)
      await save(s.name, { x: s.x, y: s.y, ...THUMB });
    }

    // Hero: the top of a scenario's faculty brief, at 1.5x.
    await page.setViewport({ width: 1180, height: 900, deviceScaleFactor: 1.5 });
    await page.evaluate((hash) => { location.hash = hash; }, `#/scenarios/${id}`);
    await wait(2000);
    await save('brief', { x: 114, y: 212, width: 960, height: 600 });
  } finally {
    await browser.close();
  }
}

run().catch(err => { console.error(err.message || err); process.exit(1); });
