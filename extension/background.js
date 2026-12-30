if (typeof importScripts === 'function') importScripts('core.js'); // Chrome; Firefox lists core.js in its manifest
const S = globalThis.Stash;

async function badge(tabId, text, color) {
  await chrome.action.setBadgeBackgroundColor({ color, tabId }).catch(() => {});
  await chrome.action.setBadgeText({ text, tabId }).catch(() => {});
  if (text) setTimeout(() => chrome.action.setBadgeText({ text: '', tabId }).catch(() => {}), 2500);
}

// Each change is its own storage entry, written before anything is sent.
async function queue(op) {
  await chrome.storage.local.set({ [`op:${String(op.at).padStart(15, '0')}-${S.newId()}`]: op });
}
let sending = null;
function flush() {
  sending = (sending || Promise.resolve()).then(send, send);
  return sending;
}
async function send() {
  const all = await chrome.storage.local.get(null);
  if (!all.url || !all.key) return 'setup';
  const keys = Object.keys(all).filter((k) => k.startsWith('op:')).sort();
  for (const k of keys) {
    try {
      // since: a huge number, because the extension never needs the library back
      const res = await fetch(`${all.url}/api/sync`, { method: 'POST', headers: { authorization: `Bearer ${all.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ since: 9e15, ops: [all[k]] }) });
      if (res.status === 401) return 'key';
      if (!res.ok) throw new Error(res.status);
      await chrome.storage.local.remove(k);
    } catch {
      chrome.alarms.create('flush', { delayInMinutes: 1 });
      return 'later';
    }
  }
  return 'sent';
}

async function finish(tabId) {
  const result = await flush();
  if (result === 'setup' || result === 'key') { await badge(tabId, '!', '#a4342a'); chrome.runtime.openOptionsPage(); } else await badge(tabId, result === 'sent' ? '✓' : '…', '#17453b');
  return result;
}

async function savePage(tab) {
  if (!/^https?:/.test(tab.url || '')) { await badge(tab.id, '✕', '#a4342a'); return; }
  const op = await S.saveOp(tab.url, tab.title);
  await queue(op);
  try {
    if (S.tweetId(tab.url)) {
      const t = await chrome.tabs.sendMessage(tab.id, { type: 'read-post', id: S.tweetId(tab.url) });
      if (t) await queue(tweetContent(op.id, t));
    } else {
      // Reads the page as you see it, so posts you're subscribed to are saved in full.
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['Readability.js', 'core.js'] });
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { try { return globalThis.Stash.extractArticle(document, location.href); } catch { return null; } } });
      if (result) await queue({ type: 'content', id: op.id, at: Date.now(), set: result.set, html: result.html });
    }
  } catch { /* the link is saved; your phone or the website fetches the text instead */ }
  await finish(tab.id);
}
function tweetContent(id, t) {
  const { set, html } = S.tweetArticle(t);
  return { type: 'content', id, at: Date.now(), set, html };
}

chrome.action.onClicked.addListener(savePage);
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const op = await S.saveOp(info.linkUrl, info.selectionText);
  if (op) { await queue(op); await finish(tab?.id); }
});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'save-post') {
    (async () => {
      const op = await S.saveOp(msg.url, '');
      await queue(op);
      if (msg.post) await queue(tweetContent(op.id, msg.post));
      reply(await finish(sender.tab.id));
    })();
    return true;
  }
  if (msg.type === 'flush') { flush().then(reply); return true; }
});
chrome.alarms.onAlarm.addListener(flush);
chrome.runtime.onStartup.addListener(flush);
chrome.runtime.onInstalled.addListener((d) => {
  chrome.contextMenus.create({ id: 'link', title: 'Save link to Stash', contexts: ['link'] });
  if (d.reason === 'install') chrome.runtime.openOptionsPage();
});
