// Adds a Stash button to every post on X. It reads the post from the page you're looking at.
(() => {
  const ICON = '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path d="M6 3h12v18l-6-4.500L6 21z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M6 8h12" stroke="currentColor" stroke-width="1.8"/></svg>';
  function permalink(article) {
    // The timestamp links to the post itself; a quoted post has its own, inside a nested link role.
    const a = [...article.querySelectorAll('a[href*="/status/"]')].find((x) => x.querySelector('time') && !x.closest('[data-testid="quoteTweet"], div[role="link"]'));
    const m = a?.getAttribute('href').match(/^(?:https:\/\/(?:x|twitter)\.com)?\/([^/]+)\/status\/(\d+)/);
    return m ? { url: `https://x.com/${m[1]}/status/${m[2]}`, handle: m[1], id: m[2], date: a.querySelector('time').dateTime } : null;
  }
  function textOf(el) {
    if (!el) return '';
    let out = '';
    (function walk(n) {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.data;
        else if (c.tagName === 'IMG') out += c.alt || '';
        else if (c.tagName === 'BR') out += '\n';
        else if (c.tagName === 'A' && /^https?:/.test(c.getAttribute('href') || '') && !/^[@#$]/.test(c.textContent)) {
          const shown = c.textContent.replace(/…/g, '').trim();
          out += /^https?:\/\//.test(shown) ? shown : `https://${shown}`;
        } else walk(c);
      }
    })(el);
    return out;
  }
  function read(article) {
    const link = permalink(article);
    if (!link) return null;
    const quoted = article.querySelector('div[role="link"] [data-testid="tweetText"]')?.closest('div[role="link"]');
    const own = (sel) => [...article.querySelectorAll(sel)].filter((x) => !quoted?.contains(x));
    const name = (root) => root?.querySelector('[data-testid="User-Name"] span')?.textContent.trim();
    const media = own('[data-testid="tweetPhoto"] img').map((i) => ({ type: 'photo', src: i.src.replace(/name=\w+/, 'name=large'), alt: i.alt === 'Image' ? '' : i.alt }));
    for (const v of own('video')) if (v.poster) media.push({ type: 'photo', src: v.poster, alt: 'Video. Open the original to play it.' });
    const quoteHandle = quoted?.querySelector('[data-testid="User-Name"]')?.textContent.match(/@(\w+)/)?.[1];
    return {
      ...link, name: name(article) || link.handle, text: textOf(own('[data-testid="tweetText"]')[0]), media,
      // "Show more" means the page holds only part of the text.
      link: own('[data-testid="tweet-text-show-more-link"]').length ? { url: link.url, title: 'This is a long post. Read the rest on X.' } : null,
      quote: quoted ? { name: name(quoted) || quoteHandle || '', handle: quoteHandle || '', text: textOf(quoted.querySelector('[data-testid="tweetText"]')), media: [] } : null,
    };
  }
  function addButton(article) {
    const bar = article.querySelector('[role="group"]:last-of-type') || article.querySelector('[role="group"]');
    if (!bar || article.querySelector('.stash-save')) return;
    const b = document.createElement('button');
    b.className = 'stash-save'; b.type = 'button'; b.title = 'Save to Stash'; b.setAttribute('aria-label', 'Save to Stash');
    b.innerHTML = ICON;
    b.addEventListener('click', async (e) => {
      e.preventDefault(); e.stopPropagation();
      const more = article.querySelector('[data-testid="tweet-text-show-more-link"]');
      if (more && more.tagName === 'BUTTON') { more.click(); await new Promise((r) => setTimeout(r, 250)); }
      const post = read(article);
      if (!post) { b.dataset.state = 'failed'; b.title = 'This post has no link to save'; return; }
      b.dataset.state = 'busy';
      try {
        const r = await chrome.runtime.sendMessage({ type: 'save-post', url: post.url, post: post.text || post.media.length ? post : null });
        b.dataset.state = r === 'sent' || r === 'later' ? 'saved' : 'failed';
        b.title = r === 'sent' ? 'Saved' : r === 'later' ? 'Saved here, will send when your server is reachable' : 'Finish setting up Stash first. This post is kept and will be sent then.';
      } catch { b.dataset.state = 'failed'; b.title = 'Reload this page, then try again'; }
    });
    bar.append(b);
  }
  const scan = () => document.querySelectorAll('article[data-testid="tweet"]').forEach(addButton);
  let waiting = false;
  new MutationObserver(() => { if (!waiting) { waiting = true; setTimeout(() => { waiting = false; scan(); }, 200); } }).observe(document.body, { childList: true, subtree: true });
  scan();
  chrome.runtime.onMessage.addListener((m, _s, reply) => {
    if (m.type !== 'read-post') return;
    const hit = [...document.querySelectorAll('article[data-testid="tweet"]')].map(read).find((p) => p?.id === m.id);
    reply(hit && (hit.text || hit.media.length) ? hit : null);
  });
})();
