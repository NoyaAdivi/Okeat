#!/usr/bin/env node
// Very sharp iPhone screenshots of the live site (3x, like a real iPhone), for the promo video.
//   npm install --no-save playwright
//   npx playwright install chromium
//   node scripts/video-shots.mjs
// A browser window opens and works by itself. Results: linkedin-images/video/

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const SITE = process.env.SITE ?? 'https://okeat.vercel.app';
const OUT = 'linkedin-images/video';
const PLACE = '52b24095-fe41-483b-8b26-0526eba6df57';
const SPOT = { lat: 32.0838, lng: 34.7698, label: 'חוף גורדון, תל אביב' };
const IPHONE = {
  viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  locale: 'he-IL', colorScheme: 'light',
  geolocation: { latitude: SPOT.lat, longitude: SPOT.lng }, permissions: ['geolocation'],
};
const TIDY = `html { scrollbar-width: none } ::-webkit-scrollbar { display: none }
  .notice, .notice-bar, .toast, .a11y-tab { display: none !important }`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: false });
const context = await browser.newContext(IPHONE);
await context.addCookies([{ name: 'okeat-lang', value: 'he', url: SITE }]);
await context.addInitScript((spot) => {
  try {
    localStorage.setItem('okeat-notice-ok', '1');
    sessionStorage.setItem('okeat-location-asked', 'no');
    localStorage.setItem('okeat:my-location', JSON.stringify(spot));
  } catch { /* first page */ }
}, SPOT);
const page = await context.newPage();

async function visit(path, wait) {
  await page.goto(`${SITE}${path}`, { waitUntil: 'load' });
  await page.addStyleTag({ content: TIDY }).catch(() => undefined);
  await pause(wait);
}
async function shot(name, full = false) {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
  console.log('נשמר:', name);
}
async function sheet(state) {
  await page.evaluate((s) => document.querySelector('.app')?.setAttribute('data-sheet', s), state);
  await pause(1200);
}

// 1. Home page: the top, and the whole page (for a smooth scroll in the video)
await visit('/', 4000);
await shot('01-home');
await page.evaluate(() => document.querySelector('footer')?.style.setProperty('display', 'none'));
await shot('02-home-full', true);

// 2. The map by the sea, with the list at three heights
await visit('/map', 10000);
await shot('03-map');
await sheet('half');
await shot('04-map-half');
await sheet('full');
await shot('05-map-full');

// 3. A confirmed place with full details
await visit(`/map?place=${PLACE}`, 9000);
await shot('06-place');
await sheet('full');
await shot('07-place-full');

// 4. Cities
await visit('/cities', 4000);
await shot('08-cities');
await shot('09-cities-full', true);

await browser.close();
console.log('\nסיימנו. התמונות בתיקייה linkedin-images/video');
