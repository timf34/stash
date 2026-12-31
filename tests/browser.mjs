// End-to-end checks of the web app and extension in Chrome, against a local server.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { essay } from './fixtures.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || '/opt/node-tools/')('playwright');
const root = new URL('..', import.meta.url).pathname; const tmp = mkdtempSync(join(tmpdir(), 'stash-'));
const shots = process.env.SHOTS || tmp; mkdirSync(shots, { recursive: true });
const KEY = 'browser-test-key-123'; const URL_ = 'http://localhost:8792';
const start = async () => { const p = spawn('node', ['--no-warnings', '--import', join(root, 'tests/fixtures.mjs'), join(root, 'server/node.mjs')], { env: { ...process.env, APP_TOKEN: KEY, PORT: 8792, DB_FILE: join(tmp, 'b.db') }, stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((r) => p.stdout.once('data', r)); return p; };
let server = await start(); let failed = 0;
const ok = (c, name) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${name}`); if (!c) failed++; };
const api = async (path, body, key = KEY) => fetch(`http://127.0.0.1:8792${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}` }, body: body && JSON.stringify(body) });
const all = async () => (await (await api('/api/sync', { since: 0 })).json()).records;

const ctx = await chromium.launchPersistentContext(join(tmp, 'profile'), { channel: 'chromium', headless: true, viewport: { width: 1100, height: 800 }, args: [`--disable-extensions-except=${root}dist/extension`, `--load-extension=${root}dist/extension`] });
ctx.setDefaultTimeout(6000);
await ctx.route(/^https:\/\//, (r) => {
  const u = r.request().url();
  if (u.startsWith('https://essays.example.org')) return r.fulfill({ contentType: 'text/html', body: essay });
  if (u.startsWith('https://x.com')) return r.fulfill({ contentType: 'text/html', body: X });
  if (/\.(png|jpg)/.test(u)) return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#7fa396"/><circle cx="430" cy="150" r="90" fill="#d9e4df"/></svg>' });
  return r.abort();
});
const post = (h, n, id, text, extra = '') => `<article data-testid="tweet"><div data-testid="User-Name"><a href="/${h}"><span>${n}</span></a><span>@${h}</span><a href="/${h}/status/${id}"><time datetime="2026-12-02T10:00:00.000Z">2h</time></a></div><div data-testid="tweetText"><span>${text}</span></div>${extra}<div role="group"><button>Reply</button></div></article>`;
const X = `<!doctype html><title>X</title><main>${post('ada', 'Ada', '111', 'First post &lt;b&gt;here&lt;/b&gt;', '<div role="link"><div data-testid="User-Name"><span>Bo</span><span>@bo</span><time>1d</time></div><div data-testid="tweetText">Quoted words</div></div>')}${post('cy', 'Cy', '222', 'Second post')}</main>`;

try {
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/401|502|ERR_/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL_);
  await page.getByLabel('Password').fill('not-the-right-key!'); await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByText('That password was not accepted').waitFor(); ok(true, 'a wrong password is refused');
  await page.getByLabel('Password').fill(KEY); await page.getByRole('button', { name: 'Open library' }).click();
  await page.getByText('Nothing to read yet').waitFor();
  const add = async (u) => { await page.getByLabel('Add a link').click(); await page.getByLabel('Link', { exact: true }).fill(u); await page.getByRole('button', { name: 'Save', exact: true }).click(); };
  await add('https://short.example.org/abc'); await page.locator('.row', { hasText: 'On Keeping Things' }).waitFor(); ok(true, 'pasted link becomes a titled article, through a redirect, after being turned away once');
  await add('https://x.com/tess/status/20?s=20'); await page.locator('.row', { hasText: 'Reading is & remains' }).waitFor(); ok(true, 'pasted post on X is read');
  await add('https://gone.example.org/x'); await page.getByText('Link only').waitFor(); ok(true, 'a page that can’t be read is kept as a link');
  await page.screenshot({ path: join(shots, 'library.png') });
  ok((await api('/api/fetch?url=http://127.0.0.1:8792/')).status === 400 && (await api('/api/fetch?url=https://evil.example.org/')).status === 400, 'server refuses to fetch private addresses');
  ok((await api('/api/sync', { since: 0 }, 'nope')).status === 401, 'nothing is readable without the key');

  await page.locator('.row .open', { hasText: 'On Keeping Things' }).click(); await page.locator('.body h2').waitFor();
  const html = await page.locator('.body').innerHTML();
  ok(!/script|onclick|onerror|javascript:/i.test(html) && !(await page.evaluate(() => window.HACKED)), 'scripts in saved pages are removed');
  ok(!/newsletter/.test(html) && /https:\/\/essays.example.org\/other\?x=1/.test(html), 'page clutter gone, links absolute');
  const select = (from, to) => page.evaluate(([f, t]) => { const p = document.querySelectorAll('.body p'); const r = document.createRange(); r.setStart(p[f].firstChild, 14); r.setEnd(p[t].lastChild, 20); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, [from, to]);
  await select(1, 2); await page.getByRole('button', { name: 'Highlight', exact: true }).click(); await page.locator('mark[data-h]').first().waitFor();
  await select(7, 7); await page.getByRole('button', { name: 'Add note' }).click(); await page.getByLabel('Note on this highlight').fill('Worth quoting'); await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('mark.noted').first().waitFor();
  const saved = (await all()).filter((r) => r.type === 'highlight');
  const painted = await page.evaluate((ids) => ids.map((id) => [...document.querySelectorAll(`mark[data-h="${id}"]`)].map((m) => m.textContent).join('')), saved.map((s) => s.id));
  ok(saved.length === 2 && saved.every((s, i) => s.quote === painted[i]), 'highlights cover exactly the selected words, across paragraphs');
  await page.getByLabel('Your notes').fill('My own thoughts'); await page.getByRole('button', { name: 'Favourite', exact: true }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(shots, 'reader.png') });
  let rec; for (let i = 0; i < 20; i++) { rec = (await all()).find((r) => r.title === 'On Keeping Things'); if (rec.note && rec.fav) break; await page.waitForTimeout(250); } ok(rec.note === 'My own thoughts' && rec.fav === 1, 'note and favourite reach the server');
  await page.reload(); await page.locator('mark.noted').first().waitFor(); ok(await page.getByLabel('Your notes').inputValue() === 'My own thoughts', 'everything is there after a reload');

  // server down, change made, tab closed, server back
  server.kill(); await new Promise((r) => server.once('exit', r));
  await page.getByLabel('Your notes').fill('Written offline'); await page.waitForTimeout(900); await page.close();
  server = await start(); const p2 = await ctx.newPage(); await p2.setViewportSize({ width: 390, height: 844 }); await p2.goto(URL_); await p2.locator('.row').first().waitFor(); await p2.waitForTimeout(500);
  rec = (await all()).find((r) => r.id === rec.id); ok(rec.note === 'Written offline', 'a note written offline survives closing the tab');
  // different fields changed on two devices: both kept, older note loses
  await api('/api/sync', { since: 0, ops: [{ type: 'item', id: rec.id, at: Date.now() - 6e5, set: { note: 'stale', archived: 0 } }, { type: 'item', id: rec.id, at: Date.now(), set: { progress: 0.5 } }] });
  rec = (await all()).find((r) => r.id === rec.id); ok(rec.note === 'Written offline' && rec.progress === 0.5, 'late changes from another device don’t overwrite newer ones');
  await p2.getByRole('tab', { name: 'Highlights' }).click(); await p2.getByText('Worth quoting').waitFor(); ok(await p2.locator('.hl').count() === 2 && await p2.locator('.hl', { has: p2.getByRole('img', { name: 'Your note' }) }).count() === 1 && await p2.locator('.hl', { hasText: 'Worth quoting' }).getByRole('img', { name: 'Your note' }).isVisible(), 'only highlights with a note are marked as having one'); await p2.screenshot({ path: join(shots, 'phone-highlights.png') });
  await p2.getByRole('tab', { name: 'To read' }).click(); await p2.screenshot({ path: join(shots, 'phone-library.png') });
  ok(await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone screen');
  await p2.locator('.row', { hasText: 'On Keeping' }).getByLabel('Archive').click(); await p2.getByRole('button', { name: 'Undo' }).click(); await p2.locator('.row', { hasText: 'On Keeping' }).waitFor(); ok(true, 'archive can be undone');
  // tags
  const essayRow = p2.locator('.row', { hasText: 'On Keeping' }); const postRow = p2.locator('.row', { hasText: 'Reading is' });
  const pick = (name) => p2.getByRole('checkbox', { name, exact: true }); const done = () => p2.getByRole('button', { name: 'Done' }).click();
  const newTag = async (name) => { await p2.getByLabel('New tag').fill(name); await p2.getByRole('button', { name: 'Add', exact: true }).click(); await pick(name).waitFor(); };
  const openTags = () => p2.getByLabel('Search', { exact: true }).click(); const chip = (name) => p2.locator('.chips button', { hasText: name });
  const height = () => p2.evaluate(() => [...document.querySelectorAll('.row')].find((x) => x.textContent.includes('Reading is')).offsetHeight); const heightBefore = await height();
  await postRow.getByLabel('Add tags').click(); await newTag('AI'); await newTag('Opus 5'); await p2.screenshot({ path: join(shots, 'phone-tag-picker.png') }); await done();
  await essayRow.getByLabel('Add tags').click(); await pick('AI').click(); ok(await pick('AI').getAttribute('aria-checked') === 'true' && await pick('Opus 5').getAttribute('aria-checked') === 'false', 'tags are made in the picker and reused on another article'); await done();
  ok(await height() === heightBefore && await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'tags don’t make a row taller or wider'); await p2.screenshot({ path: join(shots, 'phone-tagged.png') });
  await essayRow.getByLabel('Archive').click(); ok((await p2.getByRole('tab').allTextContents()).join() === 'To read,Favourites,Archive,Highlights', 'the home page has only its four tabs'); await openTags(); await p2.screenshot({ path: join(shots, 'phone-tags.png') });
  await chip('AI').click(); await essayRow.getByText('Archived').waitFor(); ok(await p2.locator('.row').count() === 2, 'a tag shows everything in it, archived too'); await p2.screenshot({ path: join(shots, 'phone-tag.png') });
  await postRow.locator('.open').click(); await p2.locator('.head .tag', { hasText: 'AI, Opus 5' }).waitFor(); await p2.screenshot({ path: join(shots, 'phone-reader-tags.png') }); await p2.getByLabel('More').click(); await p2.getByRole('button', { name: 'Tags', exact: true }).click(); await pick('AI').waitFor(); await done(); await p2.getByLabel('Back', { exact: true }).click(); await p2.getByRole('heading', { name: 'AI', exact: true }).waitFor(); ok(await p2.locator('.row').count() === 2, 'and the reader goes back to that tag');
  await p2.waitForTimeout(400); const recs = await all(); const ai = recs.find((r) => r.type === 'tag' && r.name === 'AI'); const postId = recs.find((r) => /status\/20/.test(r.url || '')).id;
  // two devices tag the same article while apart: both tags stay
  const other = 'other-device-tag-1'; await api('/api/sync', { since: 0, ops: [{ type: 'tag', id: other, at: Date.now(), set: { name: 'Later', created_at: 1, deleted: 0, junk: 1 } }, { type: 'item', id: postId, at: Date.now(), set: { [`tag:${other}`]: 1, 'tag:': 1, junk: 1 } }] });
  const post2 = (await all()).find((r) => r.id === postId); ok(post2[`tag:${ai.id}`] === 1 && post2[`tag:${other}`] === 1 && !('tag:' in post2) && !('junk' in post2), 'tags from two devices are both kept, and nothing else gets in');
  await p2.reload(); await p2.getByRole('heading', { name: 'AI', exact: true }).waitFor(); await postRow.getByText('Later').waitFor(); ok(true, 'a tag’s page survives a reload');
  const rename = async (name) => { await p2.getByLabel('Edit tag').click(); await p2.getByLabel('Tag name').fill(name); await p2.getByRole('button', { name: 'Save', exact: true }).click(); };
  await rename('opus 5'); await p2.getByText('You already have a tag').waitFor(); await p2.keyboard.press('Escape'); await rename('Machine learning'); await p2.getByRole('heading', { name: 'Machine learning' }).waitFor(); ok(await p2.locator('.row').count() === 2, 'a tag can be renamed, but not to one that exists');
  await postRow.locator('.tag').click(); await newTag('AI'); await done(); await p2.getByLabel('Back', { exact: true }).click(); await openTags(); await chip('AI').click(); await p2.getByRole('heading', { name: 'AI', exact: true }).waitFor(); ok(await p2.locator('.row').count() === 1, 'an old name used again starts empty'); await p2.getByLabel('Back', { exact: true }).click();
  await openTags(); await chip('Machine').click(); await p2.getByLabel('Edit tag').click(); await p2.getByRole('button', { name: 'Delete tag' }).click(); await p2.locator('.tabs').waitFor(); await openTags(); await chip('AI').waitFor(); ok(await chip('Machine').count() === 0 && (await all()).find((r) => r.id === postId).deleted !== 1, 'deleting a tag keeps its articles');
  await p2.getByRole('button', { name: 'Undo' }).click(); await chip('Machine').waitFor(); await p2.getByRole('searchbox').fill('machine'); await essayRow.waitFor(); ok(true, 'search finds articles by tag'); await p2.getByLabel('Search', { exact: true }).click();
  await p2.getByRole('tab', { name: 'Archive' }).click(); await essayRow.getByLabel('Move back').click(); await p2.getByRole('tab', { name: 'To read' }).click();
  await p2.emulateMedia({ colorScheme: 'dark' }); await p2.locator('.row .open', { hasText: 'On Keeping' }).click(); await p2.locator('.body h2').waitFor(); await p2.waitForTimeout(300); await p2.screenshot({ path: join(shots, 'phone-reader-dark.png') });
  await p2.goBack(); await p2.locator('.row .open', { hasText: 'Reading is' }).click(); await p2.locator('.body a', { hasText: 'See the photo' }).waitFor(); await p2.emulateMedia({ colorScheme: 'light' }); await p2.screenshot({ path: join(shots, 'phone-post.png') });
  ok(/https:\/\/t.co\/abc/.test(await p2.locator('.body').innerHTML()) && /<tools>/.test(await p2.locator('.body').textContent()), 'post text and links are right');
  await p2.goBack(); await p2.getByLabel('Settings').click(); await p2.getByRole('button', { name: 'Show phone code' }).click(); await p2.screenshot({ path: join(shots, 'pair.png') });
  await p2.goto('about:blank'); await p2.goto(`${URL_}/#pair=${KEY}`); ok((await p2.getByRole('link', { name: 'Open Stash' }).getAttribute('href')).startsWith('stash://connect?url=http%3A%2F%2Flocalhost'), 'phone code leads to the app');

  await p2.goto('about:blank'); await p2.goto(URL_); await p2.getByLabel('Add a link').click(); await p2.getByLabel('Link', { exact: true }).fill('https://notes.example.org/p/n'); await p2.getByRole('button', { name: 'Save', exact: true }).click();
  await p2.locator('.row .open', { hasText: 'With Footnotes' }).click(); await p2.locator('.tw-ref').first().scrollIntoViewIfNeeded(); await p2.waitForTimeout(1200); await p2.screenshot({ path: join(shots, 'notes-text.png') });
  await p2.locator('.tw-ref').nth(1).scrollIntoViewIfNeeded(); const place = await p2.evaluate(() => scrollY); await p2.locator('.tw-ref').nth(1).click(); await p2.getByText('The exceptions are worth').last().waitFor(); await p2.screenshot({ path: join(shots, 'notes-open.png') });
  const shownNote = await p2.locator('dialog').innerText(); ok(/^Note 2/.test(shownNote) && /Pleasantly/.test(shownNote) && !/common finding/.test(shownNote) && await p2.evaluate(() => scrollY) === place, 'a footnote opens in place, whole and alone');
  await p2.getByRole('button', { name: 'Go to note' }).click(); await p2.waitForTimeout(400); await p2.screenshot({ path: join(shots, 'notes-end.png') });
  await p2.locator('.tw-num').nth(1).click(); await p2.waitForTimeout(400); ok(Math.abs(await p2.evaluate(() => document.querySelectorAll('.tw-ref')[1].getBoundingClientRect().top - innerHeight / 2)) < 60 && await p2.locator('.reader').count() === 1, 'and its number leads back to the text');

  // extension
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker'); const ext = sw.url().split('/')[2];
  const x = await ctx.newPage(); await x.goto('https://x.com/home'); await x.locator('.stash-save').first().waitFor(); ok(await x.locator('.stash-save').count() === 2, 'each post on X gets one save button');
  await x.locator('.stash-save').first().click(); await x.locator('.stash-save[data-state=failed]').waitFor(); ok(true, 'before set-up, a save is kept and says so');
  const opt = await ctx.newPage(); await opt.goto(`chrome-extension://${ext}/options.html`); await opt.fill('#url', URL_); await opt.fill('#key', 'wrong'); await opt.click('button'); await opt.getByText('didn’t accept').waitFor();
  await opt.fill('#key', KEY); await opt.click('button'); await opt.getByText('Connected').waitFor();
  let t = (await all()).find((r) => r.url === 'https://x.com/ada/status/111'); ok(t?.title === 'First post <b>here</b>' && t.content_at, 'and is sent once connected');
  const tc = await (await api(`/api/content/${t.id}`)).json(); ok(/Quoted words/.test(tc.html) && /&lt;b&gt;/.test(tc.html), 'with its quote, safely escaped');
  await x.bringToFront(); await x.locator('.stash-save').nth(1).click(); await x.locator('.stash-save[data-state=saved]').waitFor(); ok(true, 'one click saves a post');
  const e = await ctx.newPage(); await e.goto('https://essays.example.org/from-extension?utm_source=q');
  const swNow = ctx.serviceWorkers()[0];
  // The toolbar click itself can't be simulated, so call what it calls. activeTab isn't granted then; the page read is checked below.
  await swNow.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); await savePage({ id: tab.id, url: 'https://essays.example.org/from-extension?utm_source=q', title: 'On Keeping Things' }); });
  ok((await all()).some((r) => r.url?.includes('from-extension')), 'toolbar save stores the page');
  await e.addScriptTag({ path: join(root, 'web/vendor/Readability.js') }); await e.addScriptTag({ path: join(root, 'web/core.js') });
  ok(await e.evaluate(() => { const before = document.body.innerHTML.length; const r = Stash.extractArticle(document, location.href); return r.set.title === 'On Keeping Things' && r.set.author === 'Ada Writer' && document.body.innerHTML.length === before; }), 'and reading a page leaves it untouched');

  // the page reader exactly as the Android app drives it
  const a = await ctx.newPage(); await a.addInitScript((h) => { window.Extract = { ready() { window.up = true; }, url: () => 'https://essays.example.org/k', text: () => h, finalUrl: () => 'https://essays.example.org/k', source: (s) => { window.src = s; }, result: (r) => { window.res = r; } }; }, essay);
  await a.goto(`${URL_}/extract.html`); ok(await a.evaluate(() => { sendSource(); sendResult(); return window.up && window.src === 'https://essays.example.org/k' && JSON.parse(window.res).set.words > 500; }), 'the phone’s page reader works');
  // the app's screen with a stand-in for the phone side
  const n = await ctx.newPage(); await n.setViewportSize({ width: 390, height: 844 });
  await n.addInitScript((recs) => { const ops = []; window.ops = ops; window.Native = { snapshot: () => JSON.stringify(recs), content: () => '<p>Hello from the phone, a stored article.</p>', pending: () => 0, apply: (o) => { ops.push(JSON.parse(o)); return true; }, sync() {}, extract() {}, config: () => '{}', setConfig: () => true, copy() {} }; }, await all());
  await n.goto(URL_); await n.locator('.row .open', { hasText: 'On Keeping' }).last().click(); await n.getByText('Hello from the phone').waitFor(); await n.getByRole('button', { name: 'Archive' }).click(); await n.locator('.tabs').waitFor();
  await n.getByLabel('Search', { exact: true }).click(); await n.locator('.chips button', { hasText: 'Opus 5' }).click(); await n.locator('.taghead').waitFor(); await n.locator('.row .tag').click(); await n.getByRole('checkbox', { name: 'Opus 5' }).click();
  ok(await n.evaluate(async () => { const o = ops[ops.length - 1]; const key = Object.keys(o.set)[0]; const w = () => new Promise((r) => setTimeout(r, 60)); nativeBack(); await w(); const inTag = !!document.querySelector('.taghead'); nativeBack(); await w(); return /^tag:/.test(key) && o.set[key] === 0 && inTag && !document.querySelector('.taghead'); }), 'tags work on the phone, and its back button steps out one level at a time');
  ok(await n.evaluate(() => ops.some((o) => o.set.archived === 1) && nativeBack() === false), 'the same screens work on the phone’s own storage');
  ok(errors.length === 0, `no script errors ${errors.join(' | ')}`);
} catch (e) { failed++; console.log('FAIL', e.message.slice(0, 900)); } finally { await ctx.close(); server.kill(); }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0);
