#!/usr/bin/env node
// Screen recordings of the live site, 30 seconds, perfectly smooth: one for phone (iPhone), one for computer (4K).
// The page's clock is stepped frame by frame, so every frame is exact, whatever the computer's speed.
//   npm install --no-save playwright ffmpeg-static
//   npx playwright install chromium
//   node scripts/video-record.mjs            (both videos)
//   node scripts/video-record.mjs phone      (only the phone video; or: desktop)
// A browser window opens and works by itself (slowly, that's fine). Don't touch it.
// Results: linkedin-images/video/Okeat phone.mp4 and Okeat desktop.mp4

import { chromium } from 'playwright';
import ffmpeg from 'ffmpeg-static';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const SITE = process.env.SITE ?? 'https://okeat.vercel.app';
const OUT = 'linkedin-images/video';
const SPOT = { lat: 32.0838, lng: 34.7698, label: 'חוף גורדון, תל אביב' };
// The iPhone status bar (9:41, signal, Wi-Fi, battery), 1179 x 162, transparent.
const STATUS_BAR = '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';
const FPS = 30, LENGTH = 30, FRAMES = FPS * LENGTH;
const realWait = (ms) => new Promise((r) => setTimeout(r, ms));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

const PHONE = {
  name: 'phone', w: 393, h: 798, dpr: 3,   // + the iPhone status bar on top = 852
  ctx: { isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
};
const DESKTOP = { name: 'desktop', w: 1920, h: 1080, dpr: 2, ctx: {} };

// Page look while filming, a visible mouse arrow (computer) and touch dots (phone).
const FX = ({ phone }) => {
  const css = `html { scrollbar-width: none } ::-webkit-scrollbar { display: none }
    .notice, .notice-bar, .toast { display: none !important }
    #__fx { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647 }
    #__fx .cur { position: absolute; left: -80px; top: -80px; width: 22px; height: 29px; transform: translate(-2px, -2px); opacity: .92; filter: drop-shadow(0 1px 2px rgba(43,33,64,.22)) }
    #__fx .ring { position: absolute; width: 36px; height: 36px; margin: -18px 0 0 -18px; border-radius: 50%;
      background: rgba(255,180,162,.22); border: 1.5px solid rgba(255,180,162,.6); animation: __ring .6s ease-out forwards }
    #__fx .dot { position: absolute; width: 40px; height: 40px; margin: -20px 0 0 -20px; border-radius: 50%;
      background: rgba(255,255,255,.6); border: 1px solid rgba(43,33,64,.10); box-shadow: 0 2px 8px rgba(43,33,64,.16);
      transition: opacity .2s, transform .2s; opacity: 0; transform: scale(.6) }
    #__fx .dot.on { opacity: 1; transform: scale(1) }
    @media (max-width: 760px) { .panel { transition: height .3s cubic-bezier(.2, .7, .2, 1), transform .3s cubic-bezier(.2, .7, .2, 1), visibility .3s } }
    @media (min-width: 761px) { :root { view-transition-name: none } .panel { view-transition-name: okpanel } }
    ::view-transition-group(okpanel) { animation: none }
    ::view-transition-image-pair(okpanel) { isolation: auto }
    ::view-transition-old(okpanel) { animation: none; mix-blend-mode: normal }
    ::view-transition-new(okpanel) { animation: __vtin .4s ease-in-out both; mix-blend-mode: normal }
    ::view-transition-image-pair(root) { isolation: auto }
    ::view-transition-old(root) { animation: none; mix-blend-mode: normal }
    ::view-transition-new(root) { animation: __vtin .4s ease-in-out both; mix-blend-mode: normal }
    @keyframes __vtin { from { opacity: 0 } to { opacity: 1 } }
    #__veil { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; background: #fff7f3; opacity: 0 }
    @keyframes __ring { from { transform: scale(.5); opacity: .9 } to { transform: scale(1.3); opacity: 0 } }`;
  const setup = () => {
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    const fx = document.createElement('div'); fx.id = '__fx'; document.documentElement.appendChild(fx);
    const veil = document.createElement('div'); veil.id = '__veil'; document.documentElement.appendChild(veil);
    window.__veil = (o) => { veil.style.opacity = String(o); };
    if (!phone) {
      const c = document.createElement('div'); c.className = 'cur';
      c.innerHTML = '<svg viewBox="0 0 26 34" width="22" height="29"><path d="M2 2 L2 27 L8.5 21 L12.8 31 L17 29.2 L12.8 19.5 L21.5 19.5 Z" fill="#fff" stroke="#5a5068" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      fx.appendChild(c);
      addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
    }
    window.__ring = (x, y) => {
      const r = document.createElement('div'); r.className = 'ring'; r.style.left = x + 'px'; r.style.top = y + 'px';
      fx.appendChild(r); r.addEventListener('animationend', () => r.remove());
    };
    // Drive every CSS animation and transition from the page's (stepped) clock.
    window.__step = () => {
      const now = performance.now();
      for (const a of document.getAnimations()) {
        if (a.timeline && !(a.timeline instanceof DocumentTimeline)) continue;   // scroll-driven ones follow the scroll
        try {
          if (a.__s === undefined) { a.__s = now; a.pause(); }
          const t = now - a.__s, end = a.effect?.getComputedTiming().endTime ?? 0;
          if (end !== Infinity && t >= end) a.finish(); else a.currentTime = t;
        } catch { /* leave this one alone */ }
      }
    };
    window.__dot = (id, x, y, on) => {
      let d = fx.querySelector(`[data-id="${id}"]`);
      if (!d) { d = document.createElement('div'); d.className = 'dot'; d.dataset.id = id; fx.appendChild(d); d.getBoundingClientRect(); }
      d.style.left = x + 'px'; d.style.top = y + 'px'; d.classList.toggle('on', on);
    };
  };
  if (document.head) setup(); else document.addEventListener('DOMContentLoaded', setup);
};

class Filmer {
  constructor(dev, page, cdp, dir) {
    Object.assign(this, { dev, page, cdp, dir });
    this.phone = dev.name === 'phone';
    this.n = 0; this.x = dev.w * 0.55; this.y = dev.h * 0.7; this.tops = [];
  }

  /** One video frame: move the page's clock and animations forward 1/30 s, then take the picture. */
  async tick() {
    if (this.n >= FRAMES) return;
    const ms = Math.round(((this.n + 1) * 1000) / FPS) - Math.round((this.n * 1000) / FPS);
    await this.page.clock.runFor(ms);
    await this.page.evaluate(() => window.__step?.());
    await this.page.screenshot({ path: `${this.dir}/${String(this.n).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 93 });
    if (this.phone) {
      this.tops.push(await this.page.evaluate(() => {
        for (let e = document.elementFromPoint(innerWidth / 2, 2); e; e = e.parentElement) {
          const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g);
          if (m && (m[3] === undefined || +m[3] > 0.5)) return m.slice(0, 3).map((v) => (+v).toString(16).padStart(2, '0')).join('');
        }
        return 'ffffff';
      }));
    }
    this.n += 1;
    if (this.n % 60 === 0) console.log(`   ${this.n / FPS} / ${LENGTH} שניות`);
  }

  async hold(sec) { for (let i = Math.round(sec * FPS); i > 0; i -= 1) await this.tick(); }

  /** Run `step(p)` for each frame over `sec` seconds, p going 0 → 1 with easing. */
  async over(sec, step) {
    const n = Math.max(Math.round(sec * FPS), 1);
    for (let i = 1; i <= n; i += 1) { await step(ease(i / n)); await this.tick(); }
  }

  async moveTo(x, y, sec = 0.7) {
    if (this.phone) return;
    const x0 = this.x, y0 = this.y;
    await this.over(sec, (p) => this.page.mouse.move(x0 + (x - x0) * p, y0 + (y - y0) * p));
    this.x = x; this.y = y;
  }

  async dot(id, x, y, on) { await this.page.evaluate(([i, a, b, o]) => window.__dot?.(i, a, b, o), [id, x, y, on]); }

  /** Scroll a scroll box (or the page) by px over sec, frame by frame. */
  async scroll(px, sec, sel) {
    const handle = await this.page.evaluateHandle((sel) => {
      if (sel) return document.querySelector(sel);
      const all = [...document.querySelectorAll('*')].filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 20);
      all.sort((a, b) => b.clientHeight - a.clientHeight);
      return all[0] ?? document.scrollingElement;
    }, sel);
    const from = await handle.evaluate((e) => e?.scrollTop ?? 0);
    await this.over(sec, (p) => handle.evaluate((e, v) => { if (e) e.scrollTop = v; }, from + px * p));
  }

  /** Centre of an element, scrolling its list smoothly first if it is out of view. */
  async box(loc) {
    const el = loc.first();
    await el.waitFor({ state: 'attached', timeout: 1500 }).catch(() => undefined);
    const off = await el.evaluate((e) => {
      const r = e.getBoundingClientRect(); const box = e.closest('.panel-body');
      if (!box) return 0;
      const b = box.getBoundingClientRect();
      return r.top < b.top + 20 || r.bottom > b.bottom - 20 ? r.top + r.height / 2 - (b.top + b.height / 2) : 0;
    });
    if (Math.abs(off) > 2) await this.scroll(off, 0.7, '.panel-body');
    const b = await el.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }

  /** Click (computer) or tap (phone), clearly visible.
   *  how: 'fade' = the page changes with a soft cross-fade, 'veil' = a soft fade through the page colour (for opening the map). */
  async press(loc, after = 0.6, how = '') {
    try {
      const el = loc.first();
      const { x, y } = await this.box(el);
      if (this.phone) { await this.dot('t', x, y, true); await this.hold(0.25); }
      else { await this.moveTo(x, y); await this.hold(0.12); await this.page.evaluate(([a, b]) => window.__ring?.(a, b), [x, y]); }
      if (how === 'veil') {
        await this.over(0.3, (p) => this.page.evaluate((o) => window.__veil?.(o), p));
        await el.evaluate((e) => e.click());
        if (this.phone) await this.dot('t', x, y, false);
        await this.tick();
        await this.settle();                       // behind the veil: let the map load fully, off camera
        await this.over(0.45, (p) => this.page.evaluate((o) => window.__veil?.(o), 1 - p));
      } else if (how === 'click') {
        await el.evaluate((e) => e.click());
        await this.tick();
        if (this.phone) await this.dot('t', x, y, false);
      } else if (how === 'fade') {
        await el.evaluate((e) => (document.startViewTransition ? document.startViewTransition(() => e.click()) : e.click()));
        await this.tick();
        if (this.phone) await this.dot('t', x, y, false);
      } else {
        if (this.phone) await this.page.touchscreen.tap(x, y); else { await this.page.mouse.down(); await this.page.mouse.up(); }
        await this.tick();
        if (this.phone) await this.dot('t', x, y, false);
      }
      await this.hold(after);
    } catch (e) { console.log('   (דילגתי על לחיצה)', e.message.split('\n')[0]); }
  }

  /** Scroll the list so this element sits near its top. */
  async bringUp(loc, sec = 0.8) {
    try {
      const off = await loc.first().evaluate((e) => {
        const box = e.closest('.panel-body'); if (!box) return 0;
        return e.getBoundingClientRect().top - box.getBoundingClientRect().top - 70;
      });
      if (Math.abs(off) > 4) await this.scroll(off, sec, '.panel-body');
    } catch { /* fine */ }
  }

  /** Let the page finish loading (map tiles, data) without filming: time moves, no frames are taken. */
  async settle(maxSec = 20) {
    const t0 = Date.now(); let quietSince = Date.now();
    while (Date.now() - t0 < maxSec * 1000) {
      await this.page.clock.runFor(50);
      await this.page.evaluate(() => window.__step?.());
      await realWait(60);
      if (this.inflight() > 0) quietSince = Date.now();
      const ready = await this.page.$('.mapboxgl-canvas');
      if (ready && Date.now() - quietSince > 1500) break;
    }
  }

  /** Point at the sort box and pick "most confirmed". */
  async sortConfirmed(after = 1.0) {
    const sel = this.page.locator('.panel select').first();
    try {
      const { x, y } = await this.box(sel);
      if (this.phone) { await this.dot('t', x, y, true); await this.hold(0.25); }
      else { await this.moveTo(x, y); await this.hold(0.12); await this.page.evaluate(([a, b]) => window.__ring?.(a, b), [x, y]); }
      await sel.evaluate((e) => {
        const go = () => {
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, 'confirmed');
          e.dispatchEvent(new Event('change', { bubbles: true }));
        };
        if (document.startViewTransition) document.startViewTransition(go); else go();
      });
      await this.tick();
      if (this.phone) await this.dot('t', x, y, false);
      await this.hold(after);
    } catch (e) { console.log('   (דילגתי על המיון)', e.message.split('\n')[0]); }
  }

  /** The visible middle of the map (not under the list). */
  async mapSpot(fx = 0.5, fy = 0.5) {
    const a = await this.page.evaluate(() => {
      const panel = document.querySelector('.panel')?.getBoundingClientRect();
      let l = 0, r = innerWidth, t = 70, b = innerHeight;
      if (panel) {
        if (panel.top > innerHeight * 0.3) b = panel.top;
        else if (panel.left > innerWidth / 2) r = panel.left;
        else l = panel.right;
      }
      return { l, r, t, b };
    });
    return { x: a.l + (a.r - a.l) * fx, y: a.t + (a.b - a.t) * fy };
  }

  /** Drag the map (mouse or finger), frame by frame. */
  async pan(dx, dy, sec = 1.5) {
    const s = await this.mapSpot(0.5, 0.55);
    if (this.phone) {
      await this.dot('t', s.x, s.y, true); await this.hold(0.2);
      await this.raw.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: s.x, y: s.y }] });
      await this.over(sec, async (p) => {
        const x = s.x + dx * p, y = s.y + dy * p;
        await this.raw.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
        await this.dot('t', x, y, true);
      });
      await this.raw.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await this.dot('t', s.x + dx, s.y + dy, false);
    } else {
      await this.moveTo(s.x, s.y, 0.5);
      await this.page.mouse.down();
      await this.over(sec, (p) => this.page.mouse.move(s.x + dx * p, s.y + dy * p));
      await this.page.mouse.up();
      this.x = s.x + dx; this.y = s.y + dy;
    }
  }

  /** Zoom the map in (+1) or out (-1): mouse wheel, or two fingers on the phone. */
  async zoom(dir, sec = 1.2) {
    const s = await this.mapSpot(0.5, 0.5);
    if (!this.phone) await this.moveTo(s.x, s.y, 0.5);
    else await this.page.mouse.move(s.x, s.y);
    const g0 = dir > 0 ? 40 : 120, g1 = dir > 0 ? 120 : 40;
    const show = async (g, on) => { if (!this.phone) return; await this.dot('a', s.x - g * 0.6, s.y - g, on); await this.dot('b', s.x + g * 0.6, s.y + g, on); };
    await show(g0, true);
    const n = Math.round(sec * FPS);
    for (let i = 1; i <= n; i += 1) {
      if (i % 3 === 1) await this.page.mouse.wheel(0, dir > 0 ? -100 : 100);
      await show(g0 + (g1 - g0) * ease(i / n), true);
      await this.tick();
    }
    await show(g1, false);
  }

  async sheet(state) {
    if (!this.phone) return;
    for (let i = 0; i < 3; i += 1) {
      const now = await this.page.evaluate(() => document.querySelector('.app')?.getAttribute('data-sheet') ?? 'peek');
      if (state === 'peek' ? !['half', 'full'].includes(now) : now === state) break;
      await this.press(this.page.locator('.sheet-handle'), 0.45, 'click');
    }
  }

  /** A place in the list confirmed by people (not an automatic guess). */
  async confirmedItem(skip = 0) {
    const i = await this.page.evaluate((skip) => {
      const items = [...document.querySelectorAll('.panel-body .list > li')];
      const good = items.map((li, i) => [li, i]).filter(([li]) => li.querySelector('.badge:not(.soft):not(.bad)'));
      return good[skip]?.[1] ?? Math.min(skip, Math.max(items.length - 1, 0));
    }, skip);
    return this.page.locator('.panel-body .list > li .item').nth(i);
  }
}

async function film(dev) {
  console.log(`\nמקליטה: ${dev.name === 'phone' ? 'טלפון' : 'מחשב'}`);
  const browser = await chromium.launch({ headless: false, args: [`--window-size=${dev.w + 20},${dev.h + 140}`] });
  const context = await browser.newContext({
    viewport: { width: dev.w, height: dev.h }, deviceScaleFactor: dev.dpr, ...dev.ctx,
    locale: 'he-IL', colorScheme: 'light',
    geolocation: { latitude: SPOT.lat, longitude: SPOT.lng }, permissions: ['geolocation'],
  });
  await context.addCookies([{ name: 'okeat-lang', value: 'he', url: SITE }]);
  await context.addInitScript((spot) => {
    try {
      localStorage.setItem('okeat-notice-ok', '1');
      sessionStorage.setItem('okeat-location-asked', 'no');
      localStorage.setItem('okeat:my-location', JSON.stringify(spot));
    } catch { /* first page */ }
  }, SPOT);
  await context.addInitScript(FX, { phone: dev.name === 'phone' });
  const page = await context.newPage();
  await page.clock.install();
  const cdp = await context.newCDPSession(page);

  // Warm up the map tiles, then open where the video starts, with time running normally.
  await page.goto(`${SITE}/map`, { waitUntil: 'load' }); await realWait(9000);
  await page.goto(`${SITE}/`, { waitUntil: 'load' }); await realWait(4000);

  const dir = `${OUT}/frames-${dev.name}`;
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const f = new Filmer(dev, page, cdp, dir);
  f.raw = cdp;
  let inflight = 0;
  page.on('request', () => { inflight += 1; });
  page.on('requestfinished', () => { inflight = Math.max(inflight - 1, 0); });
  page.on('requestfailed', () => { inflight = Math.max(inflight - 1, 0); });
  f.inflight = () => inflight;
  if (!f.phone) await page.mouse.move(f.x, f.y);
  // From here time moves only frame by frame.
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.evaluate(() => window.__step?.());

  // ---------- one video, 30 seconds ----------
  await f.hold(f.phone ? 1.4 : 0.5);                                     // home page (a little longer on the phone)
  await f.scroll(f.phone ? 700 : 520, f.phone ? 2.4 : 1.3); await f.hold(f.phone ? 0.5 : 0.2);
  const openMap = page.getByText('לפתוח את המפה');                        // the button in the card, no scrolling back up
  await f.press((await openMap.count()) > 1 ? openMap.nth(1) : openMap.first(), 0.3, 'veil');
  await f.zoom(-1, 1.3); await f.hold(0.3);                               // the map
  await f.pan(f.phone ? -80 : -260, f.phone ? 110 : 160, 1.5); await f.hold(0.3);
  await f.zoom(1, 1.3); await f.hold(0.3);
  await f.sheet('half');
  await f.sortConfirmed(1.0);                                             // most confirmed first
  await f.scroll(300, 1.5, '.panel-body'); await f.hold(0.3);
  await f.press(await f.confirmedItem(0), 2.0, 'fade');                   // a confirmed place: its route
  await f.sheet('full');
  await f.scroll(420, 2.2, '.panel-body'); await f.hold(0.5);            // its seals
  await f.bringUp(page.getByText('ביקורות וקהילה')); await f.hold(0.2);
  await f.press(page.getByText('ביקורות וקהילה'), 0.9, 'fade');           // what people confirmed
  await f.scroll(260, 1.4, '.panel-body'); await f.hold(0.4);
  await f.sheet('peek'); await f.hold(0.3);
  if (FRAMES - f.n > 2.2 * FPS) await f.zoom(-1, 1.6);                    // the route on the map
  await f.hold(1.0);                                                    // a moment on the route, then the end

  await browser.close();
  const out = `${OUT}/Okeat ${dev.name}.mp4`;
  const args = ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', `${dir}/%05d.jpg`];
  let vf;
  if (f.phone) {
    // Status bar on top, its background following the colour at the top of the page (like Safari).
    writeFileSync(`${dir}/bar.png`, Buffer.from(STATUS_BAR, 'base64'));
    args.push('-i', `${dir}/bar.png`);
    const runs = [];
    f.tops.forEach((c, i) => { if (!runs.length || runs.at(-1).c !== c) runs.push({ c, a: i, b: i }); else runs.at(-1).b = i; });
    const clean = runs.filter((r, i) => i === 0 || r.b - r.a >= 2);
    let g = `[0:v]format=rgb24,pad=1179:2556:0:162:color=0x${clean[0].c}[b0]`;
    clean.slice(1).forEach((r, i) => { g += `;[b${i}]drawbox=x=0:y=0:w=1179:h=162:color=0x${r.c}:t=fill:enable='gte(n,${r.a})'[b${i + 1}]`; });
    g += `;[b${clean.length - 1}][1:v]overlay=0:0,scale=1180:2556:flags=lanczos,format=yuv420p[v]`;
    args.push('-filter_complex', g, '-map', '[v]');
  } else {
    vf = 'scale=3840:2160:flags=lanczos,format=yuv420p';
    args.push('-vf', vf);
  }
  args.push('-r', String(FPS), '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-movflags', '+faststart', out);
  execFileSync(ffmpeg, args, { stdio: 'inherit' });
  rmSync(dir, { recursive: true, force: true });
  console.log('   נשמר:', out);
}

mkdirSync(OUT, { recursive: true });
const want = process.argv.slice(2);   // "phone" or "desktop" for only one of them
for (const dev of [PHONE, DESKTOP].filter((d) => !want.length || want.includes(d.name))) {
  try { await film(dev); } catch (e) { console.log('   משהו נתקע, מנסה שוב...', e.message.split('\n')[0]); await film(dev); }
}
console.log('\nסיימנו. הסרטונים בתיקייה linkedin-images/video: Okeat phone.mp4 ו-Okeat desktop.mp4');
