// Every colour theme: readable contrast, the same paper colour on Android, and the picker working on a phone screen.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { essay } from './fixtures.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || '/opt/node-tools/')('playwright');
const root = new URL('..', import.meta.url).pathname; const shots = process.env.SHOTS || mkdtempSync(join(tmpdir(), 'stash-')); mkdirSync(shots, { recursive: true });
let failed = 0; const ok = (c, name) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${name}`); if (!c) failed++; };

const css = readFileSync(join(root, 'web/style.css'), 'utf8'); const android = readFileSync(join(root, 'android/res/values-v31/themes.xml'), 'utf8');
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const PAIRS = [['ink', 'paper', 7], ['ink', 'raised', 7], ['soft', 'paper', 4.5], ['soft', 'raised', 4.5], ['pine', 'paper', 4.5], ['pine', 'raised', 4.5], ['on-pine', 'pine', 4.5], ['mark-ink', 'mark', 4.5], ['bad', 'raised', 4.5], ['bad', 'paper', 4.5]];
const themes = [...css.matchAll(/\[data-theme=(\w+)\] \{([^}]+)\}/g)].map(([, name, body]) => [name, Object.fromEntries([...body.matchAll(/--([\w-]+): (#\w{6})/g)].map((m) => [m[1], m[2]]))]);
for (const [name, c] of themes) {
  const low = PAIRS.filter(([a, b, min]) => ratio(c[a], c[b]) < min).map(([a, b]) => `${a} on ${b} ${ratio(c[a], c[b]).toFixed(2)}`);
  ok(!low.length && android.toLowerCase().includes(`"start_${name}" parent="@style/app"><item name="android:windowsplashscreenbackground">${c.paper}`), `${name} is readable and matches Android ${low.join(', ')}`);
}

const DB = join(mkdtempSync(join(tmpdir(), 'stash-')), 'b.db');
const server = spawn('node', ['--no-warnings', join(root, 'server/node.mjs')], { env: { ...process.env, APP_TOKEN: 'theme-test-key-123', PORT: 8793, DB_FILE: DB }, stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((r) => server.stdout.once('data', r));
const browser = await chromium.launch();
try {
  const recs = [['a', 'On Keeping Things', 'Ada Writer', 1, 'essays.example.org'], ['b', 'The quiet pleasure of a slow library', 'Bo Reader', 0, 'example.org'], ['c', 'Notes from a small workshop', 'Cy Maker', 0, 'example.com']].map(([id, title, author, fav, site], i) => ({ id: id.repeat(24), type: 'item', url: `https://${site}/${id}`, title, author, site, fav, words: 1400, kind: 'article', status: 'ok', saved_at: Date.now() - i * 864e5, content_at: 5 }));
  const body = essay.match(/<article[\s\S]*?<\/article>/)?.[0] || essay;
  const text = body.replace(/<script[\s\S]*?<\/script>/g, '');
  recs.push({ id: 'd'.repeat(24), type: 'highlight', item_id: recs[0].id, quote: 'QUOTE', pos: 0, note: 'x', created_at: 1 });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); ctx.setDefaultTimeout(6000);
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([r, html]) => {
    const doc = new DOMParser().parseFromString(html, 'text/html'); const p = [...doc.querySelectorAll('p')].find((x) => x.textContent.length > 120); r.at(-1).quote = p.textContent.slice(10, 80);
    window.looked = []; window.dark = false;
    window.Native = { snapshot: () => JSON.stringify(r), content: () => html, pending: () => 0, apply: () => true, sync() {}, extract() {}, config: () => '{}', setConfig: () => true, copy() {}, night: () => window.dark, look: (...a) => { looked.push(a); } };
  }, [recs, text]);
  await page.goto('http://localhost:8793'); await page.locator('.row').first().waitFor();
  const now = () => page.evaluate(() => document.documentElement.dataset.theme);
  const night = (v) => page.evaluate((d) => { window.dark = d; nativeNight(); }, v);
  ok(await now() === 'ivory', 'starts in Ivory'); await night(true); ok(await now() === 'forest', 'and follows the phone into the dark'); await night(false);
  await page.locator('.row .open').first().click(); await page.locator('.body p').first().waitFor();
  await page.getByLabel('Text size and theme').click();
  const tap = (n) => page.locator('dialog').getByRole('button', { name: n, exact: true }).click();
  await tap('Cream'); ok(await now() === 'cream' && await page.getByText('Follows your device: Cream').count() === 1, 'a light pick shows at once and auto stays on');
  await tap('Black'); ok(await now() === 'black' && await page.getByText('Always Black').count() === 1, 'a dark pick by day shows at once');
  await page.screenshot({ path: join(shots, 'picker-black.png') });
  await tap('Auto'); ok(await now() === 'cream', 'auto goes back to the light pick'); await page.screenshot({ path: join(shots, 'picker-cream.png') });
  await night(true); ok(await now() === 'black', 'and switches to the dark pick at night'); await night(false);
  ok(await page.evaluate(() => JSON.stringify(looked.at(-1)) === '["cream","#f6ecd6",false]'), 'the phone is told the colour of its bars');
  const fits = await page.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollHeight <= d.clientHeight && d.scrollWidth <= d.clientWidth; }); ok(fits, 'the picker fits without scrolling');
  for (const [name] of themes) {
    await page.locator(`dialog [data-theme=${name}]`).click(); await page.evaluate(() => { document.querySelector('dialog').style.visibility = 'hidden'; });
    await page.screenshot({ path: join(shots, `read-${name}.png`) }); await page.evaluate(() => { document.querySelector('dialog').style.visibility = ''; });
  }
  await tap('Sepia'); await page.reload(); await page.locator('.body p').first().waitFor(); ok(await now() === 'sepia', 'the pick is kept');
  await page.evaluate(() => { location.hash = ''; }); await page.locator('.row').first().waitFor(); await page.screenshot({ path: join(shots, 'library-sepia.png') });
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('light', 'mist'); }); await page.reload(); ok(await now() === 'mist', 'someone who picked Mist keeps it');
  await page.evaluate(() => { localStorage.clear(); Look.set({ dark: 'ink', mode: 'dark' }); }); ok(await page.evaluate(() => localStorage.getItem('light') === null), 'picking a dark colour doesn’t fix the light one');
  await page.evaluate(() => { localStorage.setItem('theme', 'dark'); localStorage.removeItem('dark'); }); await page.reload(); ok(await now() === 'forest', 'a choice made in the old version still counts');
  ok(!errors.length, `no script errors ${errors.join(' | ')}`);
} catch (e) { failed++; console.log('FAIL', e.message.slice(0, 900)); } finally { await browser.close(); server.kill(); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
