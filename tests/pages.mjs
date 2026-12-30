// Page markup that once came out wrong. Run: node tests/pages.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || '/opt/node-tools/')('playwright');
const root = new URL('..', import.meta.url).pathname;
const text = 'Some people are more willing to look naive than others, and that turns out to matter a great deal when starting anything new. ';
// Written the way paulgraham.com writes essays: <font> everywhere, <br><br> between paragraphs, named anchors in notes.
const note = (n, t) => `[<a name="f${n}n"><font color=#000000>${n}</font></a>] ${t}<br><br>`;
const page = `<html><head><title>An Essay</title></head><body><table><tr><td><font size=2 face="verdana">July 2026<br><br>${`${text.repeat(3)}<font color=#dddddd>[<a href="#f5n"><font color=#dddddd>5</font></a>]</font><br><br>`.repeat(6)}<b>Notes</b><br><br>${note(4, 'The first note, which has <i>emphasis</i> in it.')}${note(5, 'It is a bigger social error to seem naive in some places than in others.')}${note(6, `${text}<br><br>A second paragraph of the same note.`)}<b>Thanks</b> to everyone.<br><br></font></td></tr></table></body></html>`;
// What earlier versions stored for the same notes.
const stored = '<div><p>Before.</p><p>[</p><a><span>5</span></a>] It is a <i>bigger</i> social error.<p>[</p><p><a>6</a>] Next note.</p><p>After.</p></div>';
const b = await chromium.launch(); const p = await b.newPage();
for (const f of ['vendor/Readability.js', 'core.js']) await p.addScriptTag({ path: `${root}web/${f}` });
const lines = (html) => p.evaluate((h) => { document.body.innerHTML = h; return document.body.innerText.split('\n').map((x) => x.trim()).filter(Boolean); }, html);
let bad = 0; const is = (c, name, more) => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', name, c ? '' : (JSON.stringify(more) || '').slice(0, 600)); };
const got = await p.evaluate((h) => Stash.parseSource('https://example.org/e.html', h, 'https://example.org/e.html').html, page);
const a = await lines(got);
is(!a.includes('[') && a.some((x) => /^\[5\] It is a bigger/.test(x)) && a.some((x) => /^\[4\] The first note, which has emphasis/.test(x)), 'footnote numbers stay with their notes', a.slice(-8));
is(a.includes('A second paragraph of the same note.'), 'and separate paragraphs stay separate', a.slice(-8));
const c = await lines(await p.evaluate((h) => Stash.clean(h, 'https://example.org/'), stored));
is(c.join('|') === 'Before.|[5] It is a bigger social error.|[6] Next note.|After.', 'articles saved earlier are put right when opened', c);
// ---- footnotes ----
const filler = `<p>${text.repeat(4)}</p>`.repeat(5);
const sub = (n, t, more = '') => `<div data-component-name="Footnote" class="footnote"><a id="footnote-${n}-1717" href="#footnote-anchor-${n}-1717" contenteditable="false" target="_self" class="footnote-number">${n}</a><div class="footnote-content"><p>${t}</p>${more}</div></div>`;
const anchor = (n) => `<a data-component-name="FootnoteAnchor" id="footnote-anchor-${n}-1717" href="#footnote-${n}-1717" target="_self" class="footnote-anchor">${n}</a>`;
const substack = `<html><head><title>A Post</title></head><body><article><div class="available-content"><div class="body markup">${filler}<p>A claim that needs support.${anchor(1)} And another one${anchor(2)}, in the same line.</p>${filler}${sub(1, 'The <b>first</b> note, see <a href="https://example.com/paper">a paper</a>.')}${sub(2, 'The second note.', '<p>It goes on for another paragraph.</p>')}</div></div></article></body></html>`;
const markdown = `<html><head><title>B</title></head><body><article>${filler}<p>Said so<sup id="fnref:1"><a href="#fn:1">1</a></sup> once.</p>${filler}<div class="footnotes"><ol><li id="fn:1"><p>Said where.&#160;<a href="#fnref:1">&#8617;</a></p></li></ol></div></article></body></html>`;
const read = async (html, url) => {
  const kept = await p.evaluate(([h, u]) => Stash.parseSource(u, h, u).html, [html, url]);
  // Opened under a different address than it was fetched from, as with a link shared from the Substack app.
  const shown = await p.evaluate(([h, u]) => Stash.forReading(h, u), [kept, 'https://open.substack.com/pub/x/p/y']);
  const facts = await p.evaluate((h) => { const d = document.createElement('div'); d.innerHTML = h; document.body.replaceChildren(d); const q = (s) => [...d.querySelectorAll(s)];
    return { refs: q('a[href^="#note-"]').map((a) => a.textContent), small: q('.tw-ref').length, broken: q('a[href^="#note"]').filter((a) => !document.getElementById(a.getAttribute('href').slice(1))).length, backs: q('a[href^="#noteref-"]').length,
      notes: q('[id^="note-"]').map((n) => Stash.noteParts(n).map((x) => x.textContent.trim()).join(' / ')), text: d.textContent }; }, shown);
  return { ...facts, sameText: facts.text === await p.evaluate((h) => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent; }, kept), shown };
};
const s1 = await read(substack, 'https://blog.example.org/p/post');
is(s1.refs.join() === '1,2' && s1.small === 2 && s1.backs === 2 && !s1.broken, 'Substack markers are small, linked, and lead back', { ...s1, text: 0, shown: 0 });
is(s1.notes[0] === '1The first note, see a paper.' && s1.notes[1] === '2The second note. / It goes on for another paragraph.', 'each Substack note starts on the line with its number', s1.notes);
is(s1.sameText, 'and the text is unchanged, so highlights still fit');
const s2 = await read(markdown, 'https://blog.example.org/x'); is(s2.refs.join() === '1' && s2.backs === 1 && !s2.broken && /^Said where/.test(s2.notes[0]), 'footnotes made by blog tools work', s2);
const s3 = await read(page, 'https://example.org/e.html'); is(s3.refs.length === 6 && s3.backs === 1 && !s3.broken && /^\[5\] It is a bigger/.test(s3.notes[0]) && s3.sameText, 'Paul Graham’s notes work too', { ...s3, text: 0 });
const quoted = '<div><p>One.<a href="https://a.org/e#f21n">21</a> Two.<a href="https://a.org/e#f22n">22</a></p><blockquote>A quotation.</blockquote>\n[<a><span>21</span></a>]\nDerived from it.<p>[<a><span>22</span></a>]\nAnother.</p></div>';
const q = await lines(await p.evaluate((h) => Stash.forReading(h, 'https://a.org/e'), quoted)); is(q.includes('[21] Derived from it.') && q.includes('[22] Another.') && await p.evaluate(() => document.querySelectorAll('a[href^="#note-"]').length === 2 && [...document.querySelectorAll('a[href^="#note"]')].every((a) => document.getElementById(a.getAttribute('href').slice(1)))), 'a note right after a quotation keeps its own number', q);
const s4 = await read(`<html><body><article>${filler}<p>See section <a href="#s2">2</a> and <a href="https://example.com/#7">7</a>.</p><h2 id="s2">Two</h2>${filler}</article></body></html>`, 'https://blog.example.org/z'); is(s4.refs.length === 0, 'ordinary links with numbers are left alone', s4.refs);
// ---- Ghost ----
const ghost = `<html><head><title>Ghost Post</title><meta name="generator" content="Ghost 5.9"></head><body><article class="gh-article"><section class="gh-content">
<p>Opening claim.<sup class="footnote-ref"><a href="#fn1" id="fnref1">[1]</a></sup> And again.<sup class="footnote-ref"><a href="#fn1" id="fnref1:1">[1:1]</a></sup> ${text}</p>${filler}
<div class="kg-card kg-callout-card kg-callout-card-blue"><div class="kg-callout-emoji">\u{1F4A1}</div><div class="kg-callout-text">A callout worth keeping.</div></div>
<div class="kg-card kg-toggle-card" data-kg-toggle-state="close"><div class="kg-toggle-heading"><h4 class="kg-toggle-heading-text"><span>A hidden question</span></h4><button class="kg-toggle-card-icon"><svg></svg></button></div><div class="kg-toggle-content"><p>And its answer.</p></div></div>
<figure class="kg-card kg-bookmark-card"><a class="kg-bookmark-container" href="https://example.com/linked"><div class="kg-bookmark-content"><div class="kg-bookmark-title">A linked story</div><div class="kg-bookmark-description">What it is about.</div><div class="kg-bookmark-metadata"><img class="kg-bookmark-icon" src="https://example.com/icon.png"><span class="kg-bookmark-author">The Paper</span><span class="kg-bookmark-publisher">Jo</span></div></div><div class="kg-bookmark-thumbnail"><img src="https://example.com/thumb.png"></div></a></figure>
<figure class="kg-card kg-embed-card"><iframe width="200" src="https://www.youtube.com/embed/abc123?feature=oembed" title="A talk"></iframe></figure>
<figure class="kg-card kg-gallery-card"><div class="kg-gallery-container"><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="/g1.png" width="10" height="10"></div><div class="kg-gallery-image"><img src="/g2.png" width="10" height="10"></div></div></div><figcaption>Two pictures</figcaption></figure>
<div class="kg-card kg-button-card"><a href="https://example.com/act" class="kg-btn">Take part</a></div>
<div class="kg-card kg-signup-card"><h2>Join my newsletter</h2><form><input></form></div>
${filler}<hr class="footnotes-sep"><section class="footnotes"><ol class="footnotes-list"><li id="fn1" class="footnote-item"><p>Said in <a href="https://example.com/src">the source</a>. <a href="#fnref1" class="footnote-backref">\u21a9\ufe0e</a> <a href="#fnref1:1" class="footnote-backref">\u21a9\ufe0e</a></p></li></ol></section></section></article></body></html>`;
const g = await read(ghost, 'https://ghost.example.org/p/');
const has = (re) => re.test(g.shown);
is(g.refs.length === 2 && !g.broken && g.notes.length === 1 && /^Said in the source/.test(g.notes[0]), 'Ghost footnotes work, also when cited twice', { ...g, text: 0, shown: g.shown.slice(-700) });
is(has(/A callout worth keeping/) && has(/A hidden question/) && has(/And its answer/), 'callouts and toggles are kept, opened out');
is(has(/href="https:\/\/example.com\/linked"[^>]*>(<[^>]+>)*A linked story/) && !has(/icon.png/), 'bookmark cards become a plain link', g.shown.match(/.{200}A linked story.{300}/s)?.[0]);
is(has(/href="https:\/\/www.youtube.com\/watch\?v=abc123"/), 'embedded videos become a link');
is(has(/g1.png/) && has(/g2.png/) && has(/Two pictures/) && has(/Take part/), 'galleries and buttons are kept');
is(!has(/newsletter/), 'sign-up boxes are dropped');
const letters = await read(`<html><head><title>L</title></head><body><article><header><img class="author-photo" src="/me.png"><p class="article-excerpt">PLUS: a subtitle</p><figure class="top"><img src="/lead.png"><figcaption>Lead caption</figcaption></figure></header><div class="gh-content">${filler}
<p>Claim<sup id="footnote-anchor-1" class="footnote-anchor"><a href="#footnote-1">a</a></sup> and cited<sup id="reference-anchor-1" class="reference-anchor"><a href="#reference-1">1</a></sup> twice<sup id="reference-anchor-2" class="reference-anchor"><a href="#reference-1">1</a></sup>.</p><figure class="kg-card kg-image-card"><img src="/line.png"></figure>${filler}<figure class="kg-card kg-image-card"><img src="/line.png"></figure>
<figure class="kg-card kg-video-card" data-kg-thumbnail="/t.jpg"><div class="kg-video-container"><video src="/v.mp4" poster="data:image/gif;base64,AA"></video><div class="kg-video-player">0:00 / 0:20</div></div></figure><div class="kg-card kg-audio-card"><img src="/a.png"><audio src="/a.mp3"></audio><div class="kg-audio-title">Read aloud</div><span>0:00</span></div>
<div class="kg-card kg-cta-card"><p>Please join</p><a href="https://x.org/signup/">Subscribe</a></div><figure class="kg-card kg-image-card"><img src="/line.png"></figure>
<div class="footnotes"><h4>Footnotes</h4><ol style="list-style: lower-alpha;"><li id="footnote-1"><p>I count primaries. <a href="#footnote-anchor-1" title="Jump back">\u21a9</a></p></li></ol></div><div class="references"><h4>References</h4><ol><li id="reference-1"><p><a href="https://nyt.example/x">The Industry</a>. <a href="#reference-anchor-1">\u21a9</a></p></li></ol></div></div></article></body></html>`, 'https://l.example.org/p/');
is(letters.refs.join() === 'a,1,1' && letters.notes.length === 2 && letters.backs === 2 && !letters.broken && /<ol type="a">/.test(letters.shown), 'lettered footnotes and numbered references both work', { ...letters, text: 0, shown: 0 });
is(/PLUS: a subtitle/.test(letters.shown) && /lead.png/.test(letters.shown) && /Lead caption/.test(letters.shown) && !/me.png/.test(letters.shown), 'the picture and subtitle above a post are kept', letters.shown.slice(0, 500));
is(!/line.png|0:00|Please join/.test(letters.shown) && (letters.shown.match(/<hr>/g) || []).length === 3 && /poster="https:\/\/l.example.org\/t.jpg"/.test(letters.shown) && /Listen: Read aloud/.test(letters.shown), 'dividers, players and prompts are tidied', letters.shown.slice(-1500));
const paid = await p.evaluate(([h, u]) => Stash.parseSource(u, h, u).set, [substack.replace('</article>', '<div class="paywall"><h2 class="paywall-title">Keep reading</h2></div></article>'), 'https://blog.example.org/p/q']);
is(paid.status === 'preview' && (await p.evaluate(([h, u]) => Stash.parseSource(u, h, u).set.status, [substack, 'https://blog.example.org/p/q'])) === 'ok', 'a paid post saved in part is marked as such', paid);
if (process.argv[2] === '-v') console.log(got.slice(-900));
await b.close(); process.exit(bad ? 1 : 0);
