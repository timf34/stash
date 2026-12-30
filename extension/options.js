const $ = (id) => document.getElementById(id);
const mac = navigator.platform.startsWith('Mac');
chrome.commands.getAll().then((all) => {
  const keys = all.find((c) => c.name === '_execute_action')?.shortcut;
  $('keys').textContent = !keys ? 'the shortcut you choose in your browser’s extension settings' : mac ? keys.replace('MacCtrl', '⌃').replace(/Command|Ctrl/, '⌘').replace('Alt', '⌥').replace('Shift', '⇧').replaceAll('+', '') : keys;
});
// Firefox lets you switch site access off, or may not have given it at all.
const X = { origins: ['https://x.com/*', 'https://twitter.com/*'] };
const checkX = () => chrome.permissions.contains(X).then((has) => { $('x').hidden = has; });
if (chrome.runtime.getURL('').startsWith('moz-')) { checkX(); $('allow').addEventListener('click', () => chrome.permissions.request(X).then(checkX)); }
chrome.storage.local.get(['url', 'key']).then((c) => { $('url').value = c.url || ''; $('key').value = c.key || ''; });
document.querySelector('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('out');
  let url;
  try { url = new URL($('url').value).origin; } catch { out.textContent = 'That address isn’t complete.'; return; }
  const key = $('key').value.trim();
  out.textContent = 'Checking…';
  try {
    const res = await fetch(`${url}/api/sync`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: '{"since":9e15}' });
    if (res.status === 401) { out.textContent = 'The server is there, but it didn’t accept that password.'; return; }
    if (res.status === 429) { out.textContent = 'Too many wrong passwords. Wait 15 minutes, then try again.'; return; }
    if (!res.ok) throw new Error();
  } catch { out.textContent = 'No Stash server answered at that address.'; return; }
  await chrome.storage.local.set({ url, key });
  await chrome.runtime.sendMessage({ type: 'flush' });
  out.textContent = 'Connected. You can close this tab.';
});
