#!/usr/bin/env node
// Very sharp English pictures of the live site, for the LinkedIn banner.
//   npm install --no-save playwright
//   npx playwright install chromium
//   node scripts/banner-shots.mjs
// A browser window opens and works by itself (about 2-3 minutes). Don't touch it until it says it's done.
// Results in linkedin-images/banner-en/:
//   phone-map.png      iPhone, the map with the list below it (1720 x 3728)
//   phone-list.png     iPhone, the list opened higher, as a spare (1720 x 3728)
//   desktop-home.png   computer, the home page with the title, the big number and the cards (4320 x 2700)
//   desktop-map.png    computer, the map with the list beside it (4320 x 2700)

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const SITE = process.env.SITE ?? 'https://okeat.vercel.app';
const OUT = 'linkedin-images/banner-en';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// iPhone 15 Pro Max size, at 4x instead of 3x, so it stays sharp even when enlarged.
const PHONE = {
  viewport: { width: 430, height: 932 }, deviceScaleFactor: 4, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};
// A normal laptop screen, at 3x.
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 };

// Spots by the sea. The one whose list shows the most kinds of seals is used.
const SPOTS = [
  { lat: 32.0838, lng: 34.7698, label: 'Gordon Beach, Tel Aviv' },
  { lat: 32.0970, lng: 34.7740, label: 'Tel Aviv Port' },
  { lat: 32.0640, lng: 34.7620, label: 'Charles Clore Beach, Tel Aviv' },
  { lat: 32.3290, lng: 34.8510, label: 'Netanya promenade' },
  { lat: 32.1630, lng: 34.7960, label: 'Herzliya Marina' },
];

// Only the finished look: no scrollbars, messages, cursor or blinking text caret.
const TIDY = `html { scrollbar-width: none } ::-webkit-scrollbar { display: none }
  .notice, .notice-bar, .toast { display: none !important }
  * { caret-color: transparent !important; cursor: none !important }
  *, *::before, *::after { animation-play-state: paused !important; transition: none !important }`;

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: false, args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });

async function open(options, spot) {
  const context = await browser.newContext({ ...options, locale: 'en-US', colorScheme: 'light' });
  await context.addCookies([{ name: 'okeat-lang', value: 'en', url: SITE }]);
  await context.addInitScript((s) => {
    try {
      localStorage.setItem('okeat-notice-ok', '1');
      sessionStorage.setItem('okeat-location-asked', 'no');
      localStorage.setItem('okeat:my-location', JSON.stringify(s));
    } catch { /* first page */ }
  }, spot);
  return context.newPage();
}

async function visit(page, path, wait) {
  await page.goto(`${SITE}${path}`, { waitUntil: 'load' });
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await pause(wait);
  await page.addStyleTag({ content: TIDY }).catch(() => undefined);
  await pause(400);
}

// Waits until the map has drawn its tiles and nothing is still loading.
async function mapReady(page) {
  await page.waitForSelector('.mapboxgl-canvas', { timeout: 30000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => undefined);
  await pause(5000);
}

const sealKinds = (page) => page.evaluate(() => {
  const kinds = new Set();
  for (const b of document.querySelectorAll('.panel .badge')) {
    if (b.getBoundingClientRect().top > innerHeight) continue;
    const kind = [...b.classList].find((c) => !['badge', 'soft', 'pend', 'bad'].includes(c));
    if (kind) kinds.add(kind);
  }
  return kinds.size;
});

// Hides any list row that the bottom of the screen cuts in half.
const hideCutRows = (page) => page.evaluate(() => {
  const panel = document.querySelector('.panel');
  const edge = Math.min(innerHeight, panel ? panel.getBoundingClientRect().bottom : innerHeight) - 6;
  for (const li of document.querySelectorAll('.panel li')) {
    if (li.getBoundingClientRect().bottom > edge) li.style.visibility = 'hidden';
  }
});

const log = [];
const save = async (page, name) => {
  await page.screenshot({ path: `${OUT}/${name}.png`, animations: 'disabled', scale: 'device' });
  const size = await page.evaluate(() => `${innerWidth * devicePixelRatio} x ${innerHeight * devicePixelRatio}`);
  console.log(`Saved ${name}.png (${size})`);
  log.push(`${name}.png  ${size}`);
};

// 1. Pick the spot with the most kinds of seals in the list.
let spot = SPOTS[0];
{
  let best = -1;
  for (const s of SPOTS) {
    const page = await open(DESK, s);
    await visit(page, '/map', 7000);
    const n = await sealKinds(page);
    console.log(`${s.label}: ${n} kinds of seals`);
    await page.context().close();
    if (n > best) { best = n; spot = s; }
    if (n >= 4) break;
  }
  console.log('Chosen:', spot.label);
  log.push(`spot: ${spot.label}`);
}

// 2. Phone, map.
{
  const page = await open(PHONE, spot);
  await visit(page, '/map', 3000);
  await mapReady(page);
  await hideCutRows(page);
  await pause(500);
  await save(page, 'phone-map');

  // A spare: the list sheet pulled up higher, if the page lets it.
  const handle = await page.$('.panel .handle, .panel [class*="grab"], .panel [class*="handle"]');
  if (handle) {
    const box = await handle.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2).catch(() => undefined);
    await pause(1500);
    await page.evaluate(() => { for (const li of document.querySelectorAll('.panel li')) li.style.visibility = ''; });
    await hideCutRows(page);
    await pause(400);
    await save(page, 'phone-list');
  }
  await page.context().close();
}

// 3. Computer, home page: title, big number and the cards, all in one screen.
{
  const page = await open(DESK, spot);
  await visit(page, '/', 2500);
  await page.addStyleTag({ content: '.a11y-tab { display: none !important }' });
  await page.evaluate(() => {
    document.querySelector('footer')?.style.setProperty('display', 'none');
    const cards = [...document.querySelectorAll('.need-cards > *')];
    if (!cards.length) return;
    const bottom = Math.max(...cards.map((c) => c.getBoundingClientRect().bottom));
    const room = innerHeight - 24;
    if (bottom > room) document.body.style.zoom = String(room / bottom);
  });
  await pause(1500);
  await save(page, 'desktop-home');
  await page.context().close();
}

// 4. Computer, map with the list beside it.
{
  const page = await open(DESK, spot);
  await visit(page, '/map', 3000);
  await mapReady(page);
  await hideCutRows(page);
  await pause(500);
  await save(page, 'desktop-map');
  await page.context().close();
}

await browser.close();
writeFileSync(`${OUT}/report.txt`, `Okeat banner pictures, ${new Date().toLocaleString('en-GB')}, ${SITE}\n${log.join('\n')}\n`);
console.log(`\nDone. The pictures are in ${OUT}`);
