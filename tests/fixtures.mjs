// Preloaded into the test server: answers for made-up sites, so tests never touch the internet.
const para = (n) => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i + 1}. The habit of keeping a commonplace book is older than print, and it rewards <a href="/other?x=1">patient readers</a> with a second memory. It also asks for <em>care</em>, since a note without a source is only a rumour.</p>`).join('');
export const essay = `<!doctype html><html><head><title>On Keeping Things | Example Review</title><meta property="og:site_name" content="Example Review"><meta property="og:title" content="On Keeping Things"><meta name="author" content="Ada Writer"><meta property="og:image" content="https://img.example/cover.png"><meta property="article:published_time" content="2026-11-02T09:00:00Z"></head>
<body><nav><a href="/">Home</a><a href="/about">About</a></nav><article><h1>On Keeping Things</h1><p class="byline">By Ada Writer</p>${para(4)}<h2>A second part</h2><img src="/inline.png" alt="A shelf" onerror="window.HACKED=1"><script>window.HACKED=1</script><blockquote><p>Copy only what you would read twice.</p></blockquote>${para(22)}<p onclick="window.HACKED=1"><a href="javascript:window.HACKED=1">bad link</a></p></article><footer>Subscribe to our newsletter</footer></body></html>`;
export const tweet = { url: 'https://twitter.com/tess/status/20', author_name: 'Tess Poster', author_url: 'https://twitter.com/tess', type: 'rich', html: '<blockquote class="twitter-tweet" data-dnt="true"><p lang="en" dir="ltr">Reading is &amp; remains the best tool.<br><br>Second line about &lt;tools&gt; <a href="https://t.co/abc">https://t.co/abc</a> <a href="https://t.co/pic">pic.twitter.com/pic</a></p>&mdash; Tess Poster (@tess) <a href="https://twitter.com/tess/status/20?ref_src=x">December 1, 2026</a></blockquote>\n' };
let turnedAway = false;
const marker = (n) => `<a id="footnote-anchor-${n}-9" href="#footnote-${n}-9" target="_self" class="footnote-anchor">${n}</a>`;
const footnote = (n, t) => `<div class="footnote"><a id="footnote-${n}-9" href="#footnote-anchor-${n}-9" class="footnote-number">${n}</a><div class="footnote-content">${t}</div></div>`;
const noted = `<!doctype html><title>With Footnotes</title><article><h1>With Footnotes</h1>${para(3)}<p>Most readers never check a source,${marker(1)} and the few who do are often surprised.${marker(2)}</p>${para(14)}${footnote(1, '<p>This is the common finding, though <a href="https://example.com/p">one study</a> disagrees.</p>')}${footnote(2, '<p>Pleasantly, for the most part.</p><p>The exceptions are worth a post of their own.</p>')}</article>`;
const real = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const url = new URL(u);
  if (url.hostname === 'publish.twitter.com' && url.searchParams.get('url') === 'https://twitter.com/tess/status/20') return new Response(JSON.stringify(tweet), { headers: { 'content-type': 'application/json' } });
  if (url.hostname === 'short.example.org') return new Response(null, { status: 302, headers: { location: 'https://essays.example.org/keeping' } });
  if (url.hostname === 'essays.example.org' && !turnedAway) { turnedAway = true; return new Response('busy', { status: 429 }); }
  if (url.hostname === 'essays.example.org') return new Response(essay, { headers: { 'content-type': 'text/html' } });
  if (url.hostname === 'notes.example.org') return new Response(noted, { headers: { 'content-type': 'text/html' } });
  if (url.hostname === 'gone.example.org') return new Response('no', { status: 404 });
  if (url.hostname === 'evil.example.org') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } });
  return real(u, o);
};
