// The library, held in memory, with two back ends:
//  - in the Android app, window.Native keeps everything in the phone's own database;
//  - in a browser, changes wait in localStorage until the server has them.
(() => {
  const S = globalThis.Stash;
  const native = globalThis.Native || null;
  const records = new Map();
  const listeners = new Set();
  let state = { sync: 'idle', error: '' };
  const changed = () => listeners.forEach((f) => f());
  const setState = (s) => { state = { ...state, ...s }; changed(); };

  function applyLocal(op) {
    const type = op.type === 'content' ? 'item' : op.type;
    const rec = records.get(op.id) || { id: op.id, type };
    Object.assign(rec, op.set);
    // The server and the phone work this out in the same way.
    if ('archived' in op.set && !('archived_at' in op.set)) rec.archived_at = op.set.archived ? op.at : 0;
    if (op.type === 'content') rec.content_at = op.at;
    records.set(op.id, rec);
  }

  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  // One entry per change, so two open tabs never overwrite each other's unsent work.
  // Sending the same change twice is harmless: the server merges by time.
  let outbox = native ? [] : Object.keys(localStorage).filter((k) => k.startsWith('op:')).sort()
    .map((k) => ({ ...read(k, {}), k })).filter((op) => op.id);
  function remember(op) {
    op.k = `op:${String(op.at).padStart(15, '0')}-${S.newId()}`;
    try { localStorage.setItem(op.k, JSON.stringify(op)); return true; } catch { return false; }
  }
  const key = () => localStorage.getItem('key') || '';
  let cursor = 0;
  let running = null;
  let again = false;

  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { authorization: `Bearer ${key()}`, ...(opts.body ? { 'content-type': 'application/json' } : {}) } });
    if (res.status === 401) { const e = new Error('That password was not accepted.'); e.auth = true; throw e; }
    if (res.status === 429) { const e = new Error((await res.json().catch(() => ({}))).error || 'Too many tries. Wait 15 minutes.'); e.wait = true; throw e; }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Server answered ${res.status}`);
    return res;
  }

  async function syncOnce() {
    let more = true;
    while (more) {
      const sending = [];
      let size = 0;
      for (const op of outbox) {
        size += (op.html || '').length + 500;
        if (sending.length && (size > 1_800_000 || sending.length >= 100)) break;
        sending.push(op);
      }
      const res = await (await api('/api/sync', { method: 'POST', body: JSON.stringify({ since: cursor, ops: sending }) })).json();
      const sent = new Set(sending);
      outbox = outbox.filter((op) => !sent.has(op));
      for (const op of sending) localStorage.removeItem(op.k);
      for (const r of res.records) records.set(r.id, r);
      outbox.forEach(applyLocal);
      cursor = res.cursor;
      more = res.more || outbox.length > 0;
    }
  }
  function sync() {
    if (native) { native.sync(); return Promise.resolve(); }
    if (!key() || state.sync === 'auth') return Promise.resolve(); // no point repeating a refused password
    if (running) { again = true; return running; }
    setState({ sync: 'busy' });
    running = syncOnce().then(
      () => setState({ sync: 'idle', error: '' }),
      (e) => setState({ sync: e.auth ? 'auth' : 'failed', error: e.auth || e.wait ? e.message : 'Can’t reach the server. Changes are kept here and will be sent later.' }),
    ).finally(() => { running = null; if (again) { again = false; sync(); } });
    return running;
  }

  function apply(op) {
    if (native) {
      if (!native.apply(JSON.stringify(op))) { setState({ error: 'The phone could not store that change.' }); return; }
      applyLocal(op); changed(); return;
    }
    const kept = remember(op);
    outbox.push(op);
    applyLocal(op);
    if (!kept) setState({ error: 'Browser storage is full. Keep this page open until syncing finishes.' });
    changed();
    sync();
  }
  const update = (id, set, type = 'item') => apply({ type, id, at: Date.now(), set });

  const contentCache = new Map();
  async function content(id) {
    const rec = records.get(id);
    if (!rec?.content_at) return null;
    const hit = contentCache.get(id);
    if (hit && hit.at === rec.content_at) return hit.html;
    const mine = outbox.findLast?.((o) => o.type === 'content' && o.id === id);
    if (mine) return S.forReading(mine.html, rec.url || 'https://x.com/');
    const html = native ? native.content(id) : (await (await api(`/api/content/${id}`)).json()).html;
    // Cleaned again on the way in: whatever is stored, only safe markup reaches the page.
    const safe = html ? S.forReading(html, rec.url || 'https://x.com/') : null;
    if (safe) contentCache.set(id, { at: rec.content_at, html: safe });
    return safe;
  }

  // Fetches and reads the page behind a saved link. In the app, the phone does this itself.
  const loading = new Map();
  function extract(id) {
    const rec = records.get(id);
    if (!rec?.url || loading.has(id)) return loading.get(id) || Promise.resolve();
    if (native) { native.extract(id); return Promise.resolve(); }
    const job = (async () => {
      try {
        const from = `/api/fetch?url=${encodeURIComponent(S.sourceFor(rec.url))}`;
        let res;
        for (let tries = 1; !res; tries++) {
          try { res = await api(from); } catch (e) {
            // Sites sometimes turn away a first request and accept the next.
            if (tries === 3 || !/answered (403|429|5\d\d)/.test(e.message)) throw e;
            await new Promise((r) => setTimeout(r, tries * 1500));
          }
        }
        const type = res.headers.get('x-page-type') || '';
        if (!/html|json|xml|^$/.test(type)) throw new Error('This link is a file, not an article.');
        const got = S.parseSource(rec.url, await res.text(), res.headers.get('x-final-url'));
        if (!got) throw new Error('No readable article was found on that page.');
        apply({ type: 'content', id, at: Date.now(), set: got.set, html: got.html });
      } catch (e) {
        if (!records.get(id)?.content_at) update(id, { status: `failed: ${e.message}` });
      } finally { loading.delete(id); changed(); }
    })();
    loading.set(id, job);
    changed();
    return job;
  }

  async function save(url, hint) {
    const op = await S.saveOp(url, hint);
    if (!op) return null;
    apply(op);
    if (!records.get(op.id).content_at) extract(op.id);
    return op.id;
  }

  function loadNative() {
    records.clear();
    for (const r of JSON.parse(native.snapshot())) records.set(r.id, r);
    changed();
  }
  if (native) {
    globalThis.nativeChanged = loadNative;
    globalThis.nativeSync = (s, error) => setState({ sync: s, error });
    loadNative();
  } else {
    outbox.forEach(applyLocal);
    addEventListener('online', sync);
    addEventListener('focus', sync);
    addEventListener('storage', (e) => { if (e.key === 'key') location.reload(); });
    setInterval(() => { if (!document.hidden) sync(); }, 60_000);
  }

  globalThis.Store = {
    native, records, apply, update, save, sync, content, extract,
    isLoading: (id) => loading.has(id),
    get state() { return state; },
    get pending() { return native ? native.pending() : outbox.length; },
    onChange: (f) => listeners.add(f),
    signedIn: () => !!native || !!key(),
    signIn: async (k) => { localStorage.setItem('key', k.trim()); cursor = 0; setState({ sync: 'idle', error: '' }); await sync(); if (state.sync === 'auth' || state.sync === 'failed') { localStorage.removeItem('key'); return false; } return true; },
    signOut: () => { localStorage.removeItem('key'); location.reload(); },
    key,
  };
})();
