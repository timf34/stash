// Shared by the web app, the Android app's web view and the browser extension.
// Classic script: everything hangs off globalThis.Stash.
(() => {
  const TRACKING = /^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref_src|ref_url|_hsenc|_hsmi|r|s|t|publication_id|post_id|triedRedirect|isFreemail|token|showWelcomeOnShare|si)$/;
  // These are only noise on some sites; elsewhere they may choose the page.
  const SITE_ONLY = new Set(['r', 's', 't', 'publication_id', 'post_id', 'token', 'si', 'triedRedirect', 'isFreemail', 'showWelcomeOnShare']);

  // UrlTools.java must give the same answers. tests/urls.json holds both to that.
  function normalizeUrl(raw) {
    let u;
    try { u = new URL(raw.trim()); } catch { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    let host = u.hostname.toLowerCase().replace(/^www\./, '');
    let path = u.pathname;
    const tweet = /^(?:mobile\.|m\.)?(?:twitter|x)\.com$/.test(host) && path.match(/^\/(?:i\/(?:web\/)?|[A-Za-z0-9_]+\/)status(?:es)?\/(\d+)/);
    if (tweet) return `https://x.com/i/status/${tweet[1]}`;
    const sub = host === 'open.substack.com' && path.match(/^\/pub\/([^/]+)\/p\/([^/]+)/);
    if (sub) { host = `${sub[1].toLowerCase()}.substack.com`; path = `/p/${sub[2]}`; }
    const substack = host.endsWith('.substack.com') || /^\/p\/[^/]+\/?$/.test(path);
    const keep = u.search.slice(1).split('&').filter((pair) => {
      const name = pair.split('=')[0];
      if (!name) return false;
      return !TRACKING.test(name) || (SITE_ONLY.has(name) && !substack);
    });
    path = path.replace(/\/+$/, '');
    return `https://${host}${u.port ? `:${u.port}` : ''}${path}${keep.length ? `?${keep.join('&')}` : ''}`;
  }

  async function idFor(text) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const tweetId = (url) => (normalizeUrl(url || '') || '').match(/^https:\/\/x\.com\/i\/status\/(\d+)$/)?.[1] || null;

  async function saveOp(url, hint, extra = {}) {
    const clean = normalizeUrl(url);
    if (!clean) return null;
    const at = Date.now();
    const set = { url: url.trim(), kind: tweetId(url) ? 'tweet' : 'article', saved_at: at, deleted: 0, archived: 0, ...extra };
    if (hint) set.hint = hint.trim().slice(0, 300);
    return { type: 'item', id: await idFor(clean), at, set };
  }

  // ---- cleaning -------------------------------------------------------------
  const ALLOWED = new Set('A ABBR ASIDE B BLOCKQUOTE BR CAPTION CITE CODE DD DEL DIV DL DT EM FIGCAPTION FIGURE H1 H2 H3 H4 H5 H6 HR I IMG INS KBD LI MARK OL P PRE Q S SAMP SECTION SMALL SPAN STRONG SUB SUP TABLE TBODY TD TFOOT TH THEAD TR U UL VAR VIDEO'.split(' '));
  const DROP = new Set('SCRIPT STYLE NOSCRIPT IFRAME OBJECT EMBED FORM INPUT BUTTON SELECT TEXTAREA SVG MATH TEMPLATE LINK META BASE AUDIO CANVAS DIALOG'.split(' '));
  const ATTRS = { A: ['href'], IMG: ['src', 'alt', 'width', 'height'], VIDEO: ['src', 'poster'], TD: ['colspan', 'rowspan'], TH: ['colspan', 'rowspan'], OL: ['start'] };
  const CLASSES = /^tw-[a-z]+$/;

  function safeUrl(value, base, image) {
    try {
      const u = new URL(value, base);
      if (u.protocol === 'https:' || u.protocol === 'http:') { if (image) u.protocol = 'https:'; return u.href; }
      if (!image && u.protocol === 'mailto:') return u.href;
    } catch { /* not an address */ }
    return null;
  }

  function cleanInto(from, to, doc, base) {
    for (const node of from.childNodes) {
      if (node.nodeType === 3) { to.appendChild(doc.createTextNode(node.data)); continue; }
      if (node.nodeType !== 1) continue;
      const tag = node.tagName.toUpperCase();
      if (DROP.has(tag) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
      if (!ALLOWED.has(tag)) { cleanInto(node, to, doc, base); continue; }
      const el = doc.createElement(tag);
      for (const name of ATTRS[tag] || []) {
        let value = node.getAttribute(name);
        if (name === 'src' && tag === 'IMG' && (!value || value.startsWith('data:'))) {
          value = node.getAttribute('data-src') || (node.getAttribute('srcset') || '').trim().split(/\s+/)[0];
        }
        if (value == null || value === '') continue;
        if (['href', 'src', 'poster'].includes(name)) value = safeUrl(value, base, name !== 'href');
        else if (name !== 'alt' && !/^\d+$/.test(value)) value = null;
        if (value != null) el.setAttribute(name, value);
      }
      const cls = [...node.classList].filter((c) => CLASSES.test(c));
      if (cls.length) el.className = cls.join(' ');
      if (tag === 'IMG') { if (!el.getAttribute('src')) continue; el.loading = 'lazy'; }
      if (tag === 'VIDEO') { el.controls = true; el.preload = 'none'; }
      if (tag === 'A') { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
      cleanInto(node, el, doc, base);
      to.appendChild(el);
    }
  }
  // Articles saved by the first version can hold a footnote's "[" as a paragraph of its own,
  // cut off from the "5] ..." after it. Moves it back without changing any text, so highlights still fit.
  const BLOCK = /^(ASIDE|BLOCKQUOTE|DIV|DL|FIGURE|H[1-6]|HR|OL|P|PRE|SECTION|TABLE|UL|VIDEO)$/;
  function joinBrackets(root) {
    for (const p of root.querySelectorAll('p')) {
      if (p.textContent.trim() !== '[' || p.children.length) continue;
      let next = p.nextSibling;
      while (next && next.nodeType === 3 && !next.data.trim()) next = next.nextSibling;
      if (!next) continue;
      if (next.nodeName === 'P') { next.prepend(...p.childNodes); p.remove(); continue; }
      while (p.nextSibling && !BLOCK.test(p.nextSibling.nodeName)) p.append(p.nextSibling);
    }
  }
  function clean(html, base) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const out = document.implementation.createHTMLDocument('');
    const root = out.createElement('div');
    cleanInto(doc.body, root, out, base);
    joinBrackets(root);
    return root.innerHTML;
  }

  // ---- footnotes ------------------------------------------------------------
  // Works on stored articles when they are opened, so older saves benefit too. A stored footnote
  // keeps its original links: a number that points to a note, and usually a link in the note that
  // points back. "footnote-1-ab" and "footnote-anchor-1-ab", or "fn:1" and "fnref:1", are such pairs.
  const NUMBER = /^\[?(\d{1,3}(:\d+)?|[*†‡§])\]?$/;
  const LETTER = /^\[?[a-z]{1,2}\]?$/; // only counts when a link leads back
  const label = (a) => a.textContent.trim();
  const hashOf = (a) => { const h = a.getAttribute('href') || ''; const i = h.indexOf('#'); try { return i < 0 ? '' : decodeURIComponent(h.slice(i + 1)); } catch { return ''; } };
  const pairKey = (hash) => hash.toLowerCase().replace(/ref|anchor|note|[^a-z0-9]/g, '');
  const isBack = (hash) => /anchor|back|ref(?!erence)/i.test(hash);
  const after = (a, b) => !!(a.compareDocumentPosition(b) & 4);

  // Text lying directly between blocks becomes a paragraph, so it is spaced and found like one.
  function wrapLoose(root) {
    for (const box of [root, ...root.querySelectorAll('div, section, blockquote, aside')]) {
      if (!Array.from(box.children).some((c) => BLOCK.test(c.nodeName))) continue;
      let run = [];
      const close = () => {
        if (run.some((n) => n.textContent.trim() || n.querySelector?.('img, video') || n.nodeName === 'IMG')) { const p = root.ownerDocument.createElement('p'); run[0].before(p); p.append(...run); }
        run = [];
      };
      for (const n of [...box.childNodes]) { if (n.nodeType === 1 && BLOCK.test(n.nodeName)) close(); else run.push(n); }
      close();
    }
  }

  function linkNotes(root) {
    const links = [...root.querySelectorAll('a')];
    const backs = links.filter((a) => isBack(hashOf(a)));
    const bare = links.filter((a) => !a.hasAttribute('href') && NUMBER.test(label(a)));
    const done = new Map();
    let count = 0;
    for (const ref of links) {
      const hash = hashOf(ref);
      if (!hash || isBack(hash) || !(NUMBER.test(label(ref)) || LETTER.test(label(ref)))) continue;
      let k = done.get(hash);
      if (!k) {
        const back = backs.find((b) => pairKey(hashOf(b)) === pairKey(hash) && after(ref, b))
          || NUMBER.test(label(ref)) && bare.find((b) => label(b) === label(ref) && after(ref, b) && !b.id);
        if (!back) continue;
        k = ++count; done.set(hash, k);
        if (NUMBER.test(label(back))) {
          let host = back.closest('p, li');
          if (!host || label(host) === label(back)) {
            // The number stands alone above its note: move it to the start of the note's first line.
            const first = [...root.querySelectorAll('p, li')].find((p) => p !== host && after(back, p) && p.textContent.trim());
            if (first) {
              let old = back.parentNode;
              first.prepend(back);
              while (old !== root && !old.textContent.trim() && !old.querySelector('img, video')) { const up = old.parentNode; old.remove(); old = up; }
              host = first;
            }
          }
          back.classList.add('tw-num');
        }
        const note = back.closest('p, li') || back.parentNode;
        if (note === root) { count--; done.delete(hash); continue; }
        if (LETTER.test(label(ref))) note.closest('ol')?.setAttribute('type', 'a');
        note.id = `note-${k}`; back.id = `noteback-${k}`;
        back.setAttribute('href', `#noteref-${k}`); back.removeAttribute('target');
        ref.id = `noteref-${k}`;
      }
      ref.setAttribute('href', `#note-${k}`); ref.removeAttribute('target');
      const before = ref.previousSibling?.textContent || '';
      if (!ref.closest('sup') && !before.endsWith('[') && !label(ref).startsWith('[')) ref.classList.add('tw-ref');
    }
  }
  // The note and any further paragraphs that belong to it.
  function noteParts(note) {
    const parts = [note];
    for (let n = note.nextElementSibling; n && note.nodeName === 'P'; n = n.nextElementSibling) {
      if (n.id.startsWith('note-') || n.querySelector('[id^="note-"]') || /^H[1-6R]$/.test(n.nodeName) || /^(B|STRONG)$/.test(n.firstChild?.nodeName || '')) break;
      parts.push(n);
    }
    return parts;
  }
  function forReading(html, base) {
    const out = document.implementation.createHTMLDocument('');
    const root = out.createElement('div');
    root.innerHTML = clean(html, base);
    wrapLoose(root);
    linkNotes(root);
    return root.innerHTML;
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const countWords = (s) => (s.match(/\S+/g) || []).length;
  const meta = (doc, ...names) => {
    for (const n of names) {
      const v = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.getAttribute('content')?.trim();
      if (v) return v;
    }
    return '';
  };

  const VIDEO_PAGE = [
    [/^https?:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/, (m) => `https://www.youtube.com/watch?v=${m[1]}`],
    [/^https?:\/\/player\.vimeo\.com\/video\/(\d+)/, (m) => `https://vimeo.com/${m[1]}`],
    [/^https?:\/\/(?:open\.spotify\.com|w\.soundcloud\.com|embed\.podcasts\.apple\.com|codepen\.io|datawrapper\.dwcdn\.net|bandcamp\.com|www\.ted\.com|embed\.ted\.com)\//, (m) => m.input],
  ];
  // Ghost builds bookmarks, callouts and the like from nested boxes, and players sit in frames that
  // can't be saved. Readability drops or flattens those, so rewrite them as ordinary text and links first.
  function openCards(doc) {
    const make = (tag, ...kids) => { const el = doc.createElement(tag); el.append(...kids.filter(Boolean)); return el; };
    const link = (href, text) => { const a = make('a', text); a.setAttribute('href', href); return a; };
    const textIn = (el, sel) => el.querySelector(sel)?.textContent.trim() || '';
    const each = (sel, f) => doc.querySelectorAll(sel).forEach(f);

    const SIGN_UP = 'a[href*="/signup"], a[href*="#/portal"], a[href*="/subscribe"], a[href$="/join/"], a[href$="/join"]';
    each('.kg-cta-card, .kg-callout-card, .kg-button-card', (card) => { if (card.querySelector(SIGN_UP)) card.remove(); });
    each('.kg-video-card', (card) => {
      const src = card.querySelector('video')?.getAttribute('src');
      if (!src) return;
      const video = make('video'); video.setAttribute('src', src);
      const poster = card.getAttribute('data-kg-custom-thumbnail') || card.getAttribute('data-kg-thumbnail');
      if (poster) video.setAttribute('poster', poster);
      card.replaceWith(make('figure', video, card.querySelector('figcaption')));
    });
    each('.kg-bookmark-card', (card) => {
      const href = card.querySelector('a[href]')?.getAttribute('href');
      if (!href) return;
      const about = [textIn(card, '.kg-bookmark-description'), [textIn(card, '.kg-bookmark-author'), textIn(card, '.kg-bookmark-publisher')].filter(Boolean).join(', ')].filter(Boolean);
      const caption = card.querySelector('figcaption');
      card.replaceWith(make('blockquote', make('p', link(href, textIn(card, '.kg-bookmark-title') || href)), ...about.map((t) => make('p', t)), caption && make('p', ...caption.childNodes)));
    });
    each('.kg-callout-card', (card) => {
      const body = card.querySelector('.kg-callout-text');
      if (!body) return;
      const emoji = textIn(card, '.kg-callout-emoji');
      card.replaceWith(make('blockquote', body.querySelector('p, ul, ol') ? make('div', emoji && make('p', emoji), ...body.childNodes) : make('p', emoji && `${emoji} `, ...body.childNodes)));
    });
    each('.kg-toggle-card', (card) => {
      const body = card.querySelector('.kg-toggle-content');
      card.replaceWith(make('p', make('strong', textIn(card, '.kg-toggle-heading-text'))), ...(body ? body.childNodes : []));
    });
    each('.kg-button-card', (card) => { const a = card.querySelector('a[href]'); if (/^(sponsor|advertise)\b/i.test(textIn(card, 'a'))) card.remove(); else if (a) card.replaceWith(make('p', link(a.getAttribute('href'), a.textContent.trim()))); });
    each('.kg-file-card', (card) => { const a = card.querySelector('a[href]'); if (a) card.replaceWith(make('p', link(a.getAttribute('href'), textIn(card, '.kg-file-card-title') || 'Download the file'))); });
    each('.kg-audio-card', (card) => { const src = card.querySelector('audio')?.getAttribute('src'); if (src) card.replaceWith(make('p', link(src, `Listen: ${textIn(card, '.kg-audio-title') || 'audio'}`))); });
    each('.kg-gallery-card', (card) => {
      const figures = [...card.querySelectorAll('img')].map((img) => make('figure', img));
      const caption = card.querySelector('figcaption');
      if (figures.length && caption) figures[figures.length - 1].append(caption);
      if (figures.length) card.replaceWith(...figures);
    });
    each('iframe[src], iframe[data-src]', (frame) => {
      const src = (frame.getAttribute('src') || frame.getAttribute('data-src')).replace(/^\/\//, 'https://');
      const known = VIDEO_PAGE.map(([re, page]) => { const m = src.match(re); return m && page(m); }).find(Boolean);
      const href = known || (frame.closest('.kg-embed-card') && /^https?:/.test(src) ? src : null);
      if (!href) return;
      const host = new URL(href).hostname.replace(/^(www|open|w)\./, '');
      const title = (frame.getAttribute('title') || '').trim();
      const line = make('p', link(href, title && !/player$/i.test(title) ? `${title} (${host})` : `Open on ${host}`));
      const box = frame.closest('figure');
      const caption = box?.querySelector('figcaption');
      if (caption) line.append(' ', ...caption.childNodes);
      (box || frame).replaceWith(line);
    });
  }

  // Substack and Ghost always put the post in the same box. Taking that box whole keeps the notes, cards and
  // captions that a general guess at "the article" tends to lose. (List grew from github.com/timf34/blogpack.)
  const POST_BOXES = ['.available-content .body.markup', '.available-content', '.gh-content', '.post-full-content .post-content', '.post-full-content'];
  const LOCKED = '.paywall, .paywall-title, [data-testid="paywall"], .gh-post-upgrade-cta';
  function postBox(doc) {
    for (const sel of POST_BOXES) {
      const found = doc.querySelectorAll(sel);
      if (found.length === 1 && found[0].textContent.trim().length > 200) return found[0];
    }
    return null;
  }

  // The picture and subtitle that sit above the post, outside its box.
  function aboveBox(box) {
    const around = box.closest('article, .post, main') || box.parentNode;
    const before = (sel) => [...around.querySelectorAll(sel)].filter((el) => after(el, box) && !el.contains(box) && !el.closest('[class*="author"], [class*="related"], nav, aside'));
    const out = [];
    const sub = before('.subtitle, [class*="excerpt"], [class*="subtitle"], [class*="deck"]').find((el) => el.textContent.trim().length > 3);
    if (sub) { const p = box.ownerDocument.createElement('p'); const em = p.appendChild(box.ownerDocument.createElement('em')); em.textContent = sub.textContent.trim(); out.push(p); }
    const figure = before('figure').filter((el) => el.querySelector('img')).pop();
    const src = figure?.querySelector('img').getAttribute('src');
    if (figure && !(src && [...box.querySelectorAll('img')].some((i) => i.getAttribute('src') === src))) out.push(figure);
    return out.map((el) => el.outerHTML).join('');
  }
  // A picture used three times or more is a divider, not an illustration.
  function dividers(root) {
    const seen = new Map();
    root.querySelectorAll('img[src]').forEach((i) => { const s = i.getAttribute('src'); seen.set(s, [...(seen.get(s) || []), i]); });
    for (const list of seen.values()) if (list.length > 2) list.forEach((i) => { const f = i.closest('figure'); (f && !f.textContent.trim() ? f : i).replaceWith(root.ownerDocument.createElement('hr')); });
  }

  // Gives { set, html } for a page, or null when there is no article in it.
  function extractArticle(doc, url) {
    const copy = doc.cloneNode(true);
    const locked = !!copy.querySelector(LOCKED);
    // Made absolute by hand: this app's own security policy ignores <base> in parsed pages.
    const base = safeUrl(doc.querySelector('base[href]')?.getAttribute('href') || url, url) || url;
    for (const [sel, name] of [['a[href]', 'href'], ['img[src]', 'src'], ['img[data-src]', 'data-src'], ['video[src]', 'src'], ['source[src]', 'src'], ['video[poster]', 'poster']]) {
      copy.querySelectorAll(sel).forEach((el) => {
        const v = el.getAttribute(name);
        if (/^(data:|#)/.test(v)) return;
        const full = safeUrl(v, base);
        if (full) el.setAttribute(name, full); else el.removeAttribute(name);
      });
    }
    copy.querySelectorAll('img[srcset]').forEach((el) => {
      if (el.getAttribute('src')) { el.removeAttribute('srcset'); return; }
      const first = safeUrl(el.getAttribute('srcset').trim().split(/\s+/)[0], base); if (first) el.setAttribute('src', first);
    });
    copy.querySelectorAll('.subscription-widget-wrap, .subscribe-widget, .button-wrapper, .image-link-expand, .share-dialog, .kg-signup-card, .gh-subscribe, .gh-post-upgrade-cta').forEach((n) => n.remove());
    openCards(copy);
    // Readability ends a paragraph at a <font> inside a link, which split old-style footnotes like "[5]".
    copy.querySelectorAll('font').forEach((el) => { const span = copy.createElement('span'); span.append(...el.childNodes); el.replaceWith(span); });
    // Substack keeps each note in boxes of its own. Readability drops boxes that hold a link or little
    // text, so turn them into plain paragraphs that start with the number.
    copy.querySelectorAll('.footnote').forEach((box) => {
      const number = box.querySelector('.footnote-number');
      const inner = box.querySelector('.footnote-content');
      if (!number || !inner) return;
      if (!inner.querySelector('p')) { const line = copy.createElement('p'); line.append(...inner.childNodes); inner.append(line); }
      inner.querySelector('p').prepend(number);
      box.replaceWith(...inner.childNodes);
    });
    const image = safeUrl(meta(copy, 'og:image', 'twitter:image'), url, true) || '';
    const site = meta(copy, 'og:site_name') || new URL(url).hostname.replace(/^www\./, '');
    const published = meta(copy, 'article:published_time') || copy.querySelector('time[datetime]')?.getAttribute('datetime');
    const fallbackTitle = meta(copy, 'og:title') || copy.title;
    const place = postBox(copy); // all of this before Readability takes the page apart
    const above = place ? aboveBox(place) : '';
    const box = place?.cloneNode(true);
    if (box) dividers(box);
    const art = new Readability(copy, { charThreshold: 200 }).parse();
    const words = box ? box.textContent : art?.textContent || '';
    if (words.trim().length < 80) return null;
    const byline = (meta(doc, 'author') || art?.byline || '').replace(/\s+/g, ' ').replace(/^by\s+/i, '').trim();
    return {
      set: {
        title: ((box && meta(doc, 'og:title')) || art?.title || fallbackTitle || url).trim(), author: byline.length < 100 ? byline : '',
        site: art?.siteName || site, excerpt: (art?.excerpt || '').trim().slice(0, 300), image,
        words: countWords(words), published: art?.publishedTime || published || '', status: locked ? 'preview' : 'ok',
      },
      html: clean(box ? above + box.innerHTML : art.content, base),
    };
  }

  // ---- tweets ---------------------------------------------------------------
  const paragraphs = (text) => text.trim().split(/\n{2,}/).map((p) => `<p>${linkify(p)}</p>`).join('');
  const linkify = (text) => esc(text).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`).replace(/\n/g, '<br>');

  // t: { name, handle, date, text, media: [{ type, src, poster }], quote: t, link: { url, title } }
  function tweetArticle(t) {
    const part = (x) => paragraphs(x.text || '')
      + (x.media || []).map((m) => (m.type === 'video'
        ? `<figure><video src="${esc(m.src)}" poster="${esc(m.poster)}"></video></figure>`
        : `<figure><img src="${esc(m.src)}" alt="${esc(m.alt || '')}"></figure>`)).join('')
      + (x.link ? `<p><a href="${esc(x.link.url)}">${esc(x.link.title || x.link.url)}</a></p>` : '');
    const html = part(t) + (t.quote ? `<blockquote><p><strong>${esc(t.quote.name)}</strong> @${esc(t.quote.handle)}</p>${part(t.quote)}</blockquote>` : '');
    const oneLine = (t.text || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
    return {
      set: {
        title: oneLine.slice(0, 280) || `Post by ${t.name}`, author: t.name, site: `@${t.handle}`, excerpt: '',
        image: (t.media || [])[0]?.poster || (t.media || [])[0]?.src || '', words: countWords(t.text || ''),
        published: t.date || '', kind: 'tweet', status: 'ok',
      },
      // The extension's background has no DOM. Everything above is escaped, and readers clean it again.
      html: typeof DOMParser === 'undefined' ? html : clean(html, 'https://x.com/'),
    };
  }

  // X's official embed service. It gives the text, author and date, but no photos or videos.
  function tweetApi(url) {
    const handle = url.match(/(?:twitter|x)\.com\/([A-Za-z0-9_]+)\/status/)?.[1] || 'i';
    return `https://publish.twitter.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(`https://twitter.com/${handle}/status/${tweetId(url)}`)}`;
  }
  function fromTweetApi(j) {
    const quote = new DOMParser().parseFromString(j?.html || '', 'text/html').querySelector('blockquote');
    const p = quote?.querySelector('p');
    if (!p) return null;
    let link = null;
    p.querySelectorAll('a').forEach((a) => {
      if (/^pic\.(twitter|x)\.com\//.test(a.textContent)) { link = { url: j.url, title: 'See the photo or video on X' }; a.remove(); }
    });
    p.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    const when = [...quote.children].filter((x) => x.tagName === 'A').pop()?.textContent || '';
    return {
      name: j.author_name || '', handle: (j.author_url || '').split('/').pop(), text: p.textContent.trim(), link,
      // Read as UTC noon so that the day is the same in every time zone nearby.
      date: Number.isNaN(Date.parse(when)) ? '' : new Date(`${when} 12:00 UTC`).toISOString(),
    };
  }

  // Where to fetch a saved item from, and how to read the answer.
  const sourceFor = (url) => (tweetId(url) ? tweetApi(url) : url);
  function parseSource(url, text, finalUrl) {
    if (tweetId(url)) {
      const t = fromTweetApi(JSON.parse(text));
      return t && tweetArticle(t);
    }
    return extractArticle(new DOMParser().parseFromString(text, 'text/html'), finalUrl || url);
  }

  globalThis.Stash = { normalizeUrl, idFor, newId, tweetId, saveOp, clean, forReading, noteParts, extractArticle, tweetArticle, tweetApi, sourceFor, parseSource, esc };
})();
