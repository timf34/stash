// The reading stats page, and the archive dates behind it, against a local server.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || '/opt/node-tools/')('playwright');
const root = new URL('..', import.meta.url).pathname; const tmp = mkdtempSync(join(tmpdir(), 'stash-'));
const shots = process.env.SHOTS || tmp; mkdirSync(shots, { recursive: true });
const KEY = 'stats-test-key-123'; const URL_ = 'http://localhost:8794'; const DB = join(tmp, 's.db');
const server = spawn('node', ['--no-warnings', join(root, 'server/node.mjs')], { env: { ...process.env, APP_TOKEN: KEY, PORT: 8794, DB_FILE: DB }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout.once('data', r));
let failed = 0; const ok = (c, name) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${name}`); if (!c) failed++; };
const sync = async (...ops) => (await (await fetch(`${URL_}/api/sync`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` }, body: JSON.stringify({ since: 0, ops }) })).json()).records;
const DAY = 864e5; const ago = (n) => new Date(new Date().setHours(12, 0, 0, 0)).setDate(new Date().getDate() - n);
const op = (id, at, set) => ({ type: 'item', id: `record-${id}`, at, set });
const saved = (id, at, words, title = `Essay ${id}`) => op(id, at, { url: `https://e.example.org/${id}`, kind: 'article', title, words, saved_at: at, archived: 0, deleted: 0, status: 'ok' });
const find = (recs, id) => recs.find((r) => r.id === `record-${id}`);

const browser = await chromium.launch();
const errors = [];
const open = async (width, height, extra) => {
  const p = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, locale: 'en-IE', ...extra })).newPage();
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.addInitScript((k) => localStorage.setItem('key', k), KEY); await p.goto(URL_); return p;
};
const figures = (p) => p.locator('.figures dd').allTextContents();
try {
  // dates
  const t = ago(3);
  let recs = await sync(saved('a', t - DAY, 1000), op('a', t, { archived: 1 }));
  ok(find(recs, 'a').archived_at === t, 'archiving records when, even from an app that doesn’t know about dates');
  recs = await sync(op('a', t + 1, { fav: 1 }), op('a', t - 5, { archived: 0 }));
  ok(find(recs, 'a').archived_at === t && find(recs, 'a').archived === 1, 'later edits and late changes leave the date alone');
  recs = await sync(op('a', t + 2, { archived: 0 })); ok(find(recs, 'a').archived_at === 0, 'moving it back clears the date');
  recs = await sync(op('a', t + 3, { archived: 1, archived_at: t })); ok(find(recs, 'a').archived_at === t, 'and undoing that brings the old date back');
  // a row written by the server before this field existed
  const db = new DatabaseSync(DB);
  db.prepare('INSERT INTO records (id, type, rev, data, ts) VALUES (?, ?, 9000, ?, ?)').run('record-old', 'item', JSON.stringify({ id: 'record-old', type: 'item', url: 'https://e.example.org/old', title: 'Old', words: 500, saved_at: ago(9), archived: 1 }), JSON.stringify({ archived: ago(5), fav: ago(1) }));
  db.close();
  recs = await sync(); ok(find(recs, 'old').archived_at === ago(5), 'things archived earlier get the day they were archived');
  recs = await sync(op('old', ago(7), { archived: 0 })); ok(find(recs, 'old').archived_at === ago(5), 'and keep it when a late change arrives');

  // the page
  const p = await open(1100, 1000);
  await p.locator('.tabs').waitFor(); ok(await p.locator('.tabs button').count() === 4, 'the home page keeps its four tabs');
  await p.getByLabel('Settings').click(); await p.getByRole('button', { name: 'Reading stats' }).click(); await p.locator('.figures').waitFor();
  ok(JSON.stringify(await figures(p)) === '["2","1.5k","0.3","250"]', `totals and averages are right: ${await figures(p)}`);
  const readout = p.locator('.readout').first();
  ok(/nothing read/.test(await readout.textContent()), 'it opens on today');
  await sync(saved('b', Date.now() - 1000, 2300), op('b', Date.now(), { archived: 1 })); await p.evaluate(() => Store.sync());
  await p.waitForFunction(() => /1 read, 2,300 words/.test(document.querySelector('.readout').textContent)); ok(true, 'something archived on another device shows up while the page is open');
  await p.locator('.grid .cell').last().focus(); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp');
  ok(/1 read, 1,000 words/.test(await readout.textContent()), 'arrow keys move through the days');
  await sync(op('b', Date.now() + 1, { deleted: 1 })); await p.evaluate(() => Store.sync()); ok((await figures(p))[0] === '3', 'deleting something you read doesn’t undo the reading');
  await p.getByLabel('Back').click(); await p.locator('.tabs').waitFor(); ok(true, 'back returns to the library');

  // archiving in the browser, before the server has answered
  await sync(saved('c', Date.now() - 1000, 700)); await p.evaluate(() => Store.sync()); await p.locator('.row', { hasText: 'Essay c' }).getByLabel('Archive').click();
  ok(await p.evaluate(() => Date.now() - Store.records.get('record-c').archived_at < 5000), 'archiving counts at once');
  await p.getByRole('tab', { name: 'Archive' }).click(); await p.waitForTimeout(300);
  await p.locator('.row', { hasText: 'Old' }).getByLabel('Move back').click(); await p.getByRole('button', { name: 'Undo' }).click();
  await p.waitForTimeout(400); recs = await sync(); ok(find(recs, 'old').archived_at === ago(5) && find(recs, 'old').archived === 1, 'undo in the app keeps the day it was read');

  // a year of made-up reading, for the pictures
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const ops = [];
  for (let d = 362; d > 0; d--) for (let i = Math.floor(rnd() * rnd() * (d < 120 ? 7 : 4)); i > 0; i--) { const id = `y${d}-${i}`; ops.push(saved(id, ago(d) - DAY, Math.round(200 + rnd() * rnd() * 6000)), op(id, ago(d), { archived: 1 })); }
  for (let i = 0; i < ops.length; i += 200) await sync(...ops.slice(i, i + 200));
  for (const [name, w, hgt] of [['laptop', 1100, 1000], ['phone', 390, 900], ['small', 320, 800]]) {
    const q = await open(w, hgt); await q.locator('.tabs').waitFor(); await q.evaluate(() => { location.hash = 'stats'; }); await q.locator('.figures').waitFor();
    ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: fits the screen`);
    ok(await q.evaluate(() => { const g = document.querySelector('.grid'); return g.scrollLeft + g.clientWidth >= g.scrollWidth - 1; }), `${name}: shows the latest weeks first`);
    ok(await q.evaluate(() => { const edge = document.querySelector('.bars').getBoundingClientRect().right + 1; const r = document.createRange(); r.selectNodeContents(document.querySelector('.col:last-child small')); return r.getBoundingClientRect().right <= edge; }), `${name}: the last date stays inside the chart`);
    await q.screenshot({ path: join(shots, `stats-${name}.png`) });
    if (name === 'small') continue;
    for (const theme of await q.evaluate(() => [...Look.THEMES.light, ...Look.THEMES.dark].map(([v]) => v))) {
      await q.evaluate((v) => { document.documentElement.dataset.theme = v; }, theme);
      // Each step must be told apart from the one before it: compare lightness (OKLab), as drawn.
      const steps = await q.evaluate(() => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); return [...document.querySelectorAll('.key .cell')].map((e) => { c.fillStyle = getComputedStyle(e).backgroundColor; c.fillRect(0, 0, 1, 1); const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) + 0.793617785 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) - 0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); }); });
      const gaps = steps.slice(1).map((x, i) => Math.abs(x - steps[i])); const oneWay = steps.slice(1).every((x, i) => Math.sign(x - steps[i]) === Math.sign(steps[4] - steps[0]));
      if (name === 'phone') ok(oneWay && Math.min(...gaps) > 0.06, `${theme}: the shades of the grid are distinct (${gaps.map((g) => g.toFixed(2)).join(' ')})`);
      if (['forest', 'sepia', 'black'].includes(theme)) await q.screenshot({ path: join(shots, `stats-${name}-${theme}.png`) });
    }
  }
  // on the phone's own storage, with nothing read
  const n = await open(390, 844); await n.addInitScript(() => { window.Native = { snapshot: () => '[]', pending: () => 0, sync() {}, config: () => '{}' }; }); await n.reload();
  await n.getByLabel('Settings').click(); await n.getByRole('button', { name: 'Reading stats' }).click(); await n.getByText('Nothing read yet').waitFor();
  ok(await n.evaluate(() => nativeBack()) === true && await n.locator('.tabs').waitFor().then(() => true), 'Android’s back button leaves the page');
  ok(!errors.length, `no script errors ${errors.join(' | ')}`);
} catch (e) { failed++; console.log('FAIL', e.message.slice(0, 900)); } finally { await browser.close(); server.kill(); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
