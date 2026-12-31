(() => {
  const S = globalThis.Stash;
  const app = document.getElementById('app');

  // ---- small helpers ----
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...kids.flat().filter((x) => x != null && x !== false));
    return el;
  }
  const PATHS = {
    star: 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.600 9.700l5.800-.8z',
    archive: 'M4 5h16v4H4zM5.500 9v10h13V9M10 13h4', back: 'M15 5l-7 7 7 7', plus: 'M12 5v14M5 12h14',
    gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5', out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
    tag: 'M4 4h7.500l8.500 8.500-7.500 7.500L4 11.500zM8 8h.01', check: 'M5 12.500l4.500 4.500L19 7.500', note: 'M4 5h16v11h-8l-4.500 4v-4H4zM8 9h8M8 12h5',
    more: 'M5 12h.01M12 12h.01M19 12h.01', type: 'M4 18L9 6l5 12M5.800 14h6.400M16 18l2.500-6 2.500 6M17 16h3', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l4.500 4.500',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', `i i-${name}`); svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', PATHS[name]); svg.append(p);
    return svg;
  }
  const iconBtn = (name, label, onclick, on) => h('button', { class: `icon${on ? ' on' : ''}`, 'aria-label': label, title: label, 'aria-pressed': on == null ? null : String(!!on), onclick }, icon(name));
  let toastTimer;
  function toast(text, undo) {
    const t = document.getElementById('toast');
    t.replaceChildren(text, ...(undo ? [h('button', { onclick: () => { undo(); t.classList.remove('show'); } }, 'Undo')] : []));
    t.classList.add('show'); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 5000 : 2200);
  }
  function sheet(title, ...body) {
    const d = h('dialog', {}, h('h2', {}, title), ...body);
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
    return d;
  }
  const items = () => [...Store.records.values()].filter((r) => r.type === 'item' && !r.deleted);
  const highlights = (id) => [...Store.records.values()].filter((r) => r.type === 'highlight' && !r.deleted && (!id || r.item_id === id));
  const titleOf = (r) => r.title || r.hint || (r.url || '').replace(/^https?:\/\/(www\.)?/, '') || 'Untitled';
  const hostOf = (r) => { try { return new URL(r.url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const minutes = (r) => (r.words && r.kind !== 'tweet' ? `${Math.max(1, Math.round(r.words / 230))} min` : '');
  function when(ms) {
    const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5);
    if (days <= 0) return 'Today'; if (days === 1) return 'Yesterday'; if (days < 7) return `${days} days ago`;
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: days > 300 ? 'numeric' : undefined });
  }
  const flip = (r, field, on, off) => {
    const was = r[field] ? 1 : 0;
    const read = field === 'archived' && was ? { archived_at: r.archived_at || 0 } : {}; // undo keeps the day it was read
    Store.update(r.id, { [field]: was ? 0 : 1 });
    if (on) toast(was ? off : on, () => Store.update(r.id, { [field]: was, ...read }));
  };

  // ---- preferences ----
  // Colours are in theme.js, because they have to be ready before the first paint.
  let size = Number(localStorage.getItem('size')) || 19;
  function setSize(v) {
    size = Math.min(30, Math.max(14, v));
    document.documentElement.style.setProperty('--size', `${size}px`);
    localStorage.setItem('size', size);
  }
  setSize(size);

  // ---- library ----
  const TABS = [['library', 'To read'], ['fav', 'Favourites'], ['archive', 'Archive'], ['highlights', 'Highlights']];
  let tab = 'library';
  let query = '';
  let searching = false;
  let tagId = ''; // set while one tag's page is showing
  const scrolls = {}; // where each list was left

  const matches = (r, q) => [r.title, r.hint, r.author, r.site, r.url, r.note, r.excerpt, ...tagsOf(r).map((t) => t.name)].some((x) => x && String(x).toLowerCase().includes(q))
    || highlights(r.id).some((x) => `${x.quote} ${x.note || ''}`.toLowerCase().includes(q));

  // ---- tags ----
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const tags = () => [...Store.records.values()].filter((t) => t.type === 'tag' && !t.deleted && t.name).sort(byName);
  const tagsOf = (r) => tags().filter((t) => r[`tag:${t.id}`]);
  const tidy = (name) => name.trim().replace(/\s+/g, ' ').slice(0, 60);
  const sameName = (name, not) => tags().find((t) => t.id !== not && t.name.toLowerCase() === name.toLowerCase());
  async function makeTag(name) {
    const have = sameName(name);
    if (have) return have.id;
    // The id comes from the name, so the same tag made on two offline devices is one tag. An id
    // used before, by a tag since renamed or deleted, would bring its old articles along.
    let id = await S.idFor(`tag:${name.toLowerCase()}`);
    if (Store.records.has(id)) id = S.newId();
    Store.update(id, { name, created_at: Date.now(), deleted: 0 }, 'tag');
    return id;
  }
  function tagSheet(id) {
    const list = h('div', { class: 'picks' });
    const name = h('input', { class: 'field', placeholder: 'New tag', 'aria-label': 'New tag', maxlength: '60', enterkeyhint: 'done' });
    const redraw = (focus) => {
      const r = Store.records.get(id);
      list.replaceChildren(...tags().map((t) => {
        const on = !!r[`tag:${t.id}`];
        return h('button', { class: 'pick', type: 'button', role: 'checkbox', 'aria-checked': String(on), 'data-t': t.id, onclick: () => { Store.update(id, { [`tag:${t.id}`]: on ? 0 : 1 }); redraw(t.id); } }, h('span', {}, t.name), icon('check'));
      }));
      const at = focus && list.querySelector(`[data-t="${CSS.escape(focus)}"]`);
      if (at) { at.focus({ preventScroll: true }); at.scrollIntoView({ block: 'nearest' }); }
    };
    redraw();
    const d = sheet('Tags', list, h('form', { class: 'bar', onsubmit: async (e) => {
      e.preventDefault();
      const v = tidy(name.value);
      if (!v) return;
      name.value = '';
      const t = await makeTag(v);
      Store.update(id, { [`tag:${t}`]: 1 });
      redraw(); list.querySelector(`[data-t="${CSS.escape(t)}"]`)?.scrollIntoView({ block: 'nearest' });
    } }, name, h('button', { class: 'btn quiet' }, 'Add')), h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => d.close() }, 'Done')));
    if (!tags().length) name.focus();
  }
  function editTag(t) {
    const name = h('input', { class: 'field', 'aria-label': 'Tag name', maxlength: '60' }); name.value = t.name;
    const err = h('p', { class: 'err', hidden: true }, 'You already have a tag with that name.');
    const d = sheet('Edit tag', h('form', { onsubmit: (e) => {
      e.preventDefault();
      const v = tidy(name.value);
      if (!v) return;
      if (sameName(v, t.id)) { err.hidden = false; return; }
      d.close(); if (v !== t.name) Store.update(t.id, { name: v }, 'tag');
    } }, name, err, h('div', { class: 'actions' }, h('button', { class: 'btn' }, 'Save'),
      h('button', { class: 'btn bad', type: 'button', onclick: () => { d.close(); go(''); Store.update(t.id, { deleted: 1 }, 'tag'); toast('Tag deleted. Its articles are kept.', () => Store.update(t.id, { deleted: 0 }, 'tag')); } }, 'Delete tag'))));
  }
  function tagButton(r) {
    const names = tagsOf(r).map((t) => t.name).join(', ');
    return h('button', { class: `tag${names ? ' on' : ''}`, 'aria-label': names ? `Tags: ${names}` : 'Add tags', title: names ? 'Change tags' : 'Add tags', onclick: () => tagSheet(r.id) }, icon('tag'), names ? h('span', {}, names) : null);
  }

  function row(r) {
    const marks = highlights(r.id).length;
    const state = r.content_at ? (r.status === 'preview' ? 'Free part only' : '') : (r.status || '').startsWith('failed') ? 'Link only' : r.url ? 'Fetching article' : '';
    const img = r.image && h('img', { src: r.image, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() });
    // The title's button is stretched over the whole of .open, so the tag button can sit on top of it.
    return h('li', { class: `row ${r.kind === 'tweet' ? 'tweet' : ''}` },
      h('div', { class: 'open' },
        h('div', { class: 'txt' }, h('button', { class: 't', onclick: () => go(`item/${r.id}`) }, h('span', {}, titleOf(r))),
          h('div', { class: 'm' }, ...[r.kind === 'tweet' ? `${r.author || ''} ${r.site || 'x.com'}`.trim() : r.site || hostOf(r) || 'Note', minutes(r), when(r.saved_at), tagId && r.archived ? 'Archived' : '', state].filter(Boolean).map((x) => h('span', {}, x)),
            marks ? h('span', { class: 'n' }, `${marks} highlight${marks > 1 ? 's' : ''}`) : null, r.note ? h('span', {}, 'Has note') : null, tagButton(r))),
        img),
      h('div', { class: 'side' },
        iconBtn('star', r.fav ? 'Remove favourite' : 'Favourite', () => flip(r, 'fav'), r.fav),
        iconBtn('archive', r.archived ? 'Move back to To read' : 'Archive', () => flip(r, 'archived', 'Archived', 'Moved to To read'), r.archived)));
  }

  const EMPTY = {
    library: ['Nothing to read yet', Store.native ? 'Share a link from any app and choose Stash, or tap + to paste one.' : 'Paste a link with the + button, or save from your phone or the browser extension.'],
    fav: ['No favourites yet', 'Tap the star on anything worth coming back to.'],
    archive: ['Archive is empty', 'Finished pieces go here when you archive them.'],
    tag: ['Nothing has this tag yet', 'Tap the small tag under anything you’ve saved to add it.'],
    highlights: ['No highlights yet', 'Select text while reading, then choose Highlight.'],
  };
  function listBody() {
    const q = query.trim().toLowerCase();
    if (tab === 'highlights' && !tagId) {
      const all = highlights().filter((x) => Store.records.get(x.item_id) && !Store.records.get(x.item_id).deleted)
        .filter((x) => !q || `${x.quote} ${x.note || ''} ${titleOf(Store.records.get(x.item_id))}`.toLowerCase().includes(q)).sort((a, b) => b.created_at - a.created_at);
      if (all.length) return h('div', {}, all.map((x) => h('button', { class: 'hl', onclick: () => go(`item/${x.item_id}/${x.id}`) }, h('q', {}, x.shown || x.quote), x.note?.trim() ? h('div', { class: 'own' }, h('span', { role: 'img', 'aria-label': 'Your note:' }, icon('note')), h('p', {}, x.note.trim())) : null, h('div', { class: 'from' }, titleOf(Store.records.get(x.item_id))))));
    } else {
      const all = items().filter((r) => (tagId ? r[`tag:${tagId}`] && (!q || matches(r, q)) : q ? matches(r, q) && (tab !== 'fav' || r.fav) : tab === 'fav' ? r.fav : tab === 'archive' ? r.archived : !r.archived)).sort((a, b) => b.saved_at - a.saved_at);
      if (all.length) return h('ul', { class: 'list' }, all.map(row));
    }
    if (q) return h('div', { class: 'empty' }, h('strong', {}, `Nothing matches “${query.trim()}”`), 'Search covers titles, authors, sites, notes, tags and highlights.');
    const [head, text] = EMPTY[tagId ? 'tag' : tab];
    return h('div', { class: 'empty' }, h('strong', {}, head), text);
  }
  let listEl;
  function drawList() {
    const tag = tagId && Store.records.get(tagId);
    // On a fresh page the tag may still be on its way from the server.
    if (tagId && (tag ? tag.deleted : Store.records.size && Store.state.sync === 'idle')) { go(''); return; }
    const body = h('div', {}, listBody());
    listEl = body;
    const search = h('input', { class: 'field', type: 'search', placeholder: tag ? `Search in ${tag.name}` : 'Search your library', 'aria-label': 'Search your library', oninput: (e) => { query = e.target.value; listEl.replaceChildren(listBody()); } });
    search.value = query;
    const st = Store.state;
    app.replaceChildren(h('div', { class: 'shell' },
      h('header', { class: 'top' }, h('h1', {}, 'Stash'),
        iconBtn('search', 'Search', () => { searching = !searching; if (!searching) query = ''; draw(); if (searching) app.querySelector('input[type=search]').focus(); }, searching),
        iconBtn('plus', 'Add a link', addSheet), iconBtn('gear', 'Settings', settings)),
      tag ? h('div', { class: 'taghead' }, iconBtn('back', 'Back', () => (cameFromList ? history.back() : go(''))), h('h2', {}, tag.name), iconBtn('more', 'Edit tag', () => editTag(tag)))
        : h('nav', { class: 'tabs', role: 'tablist' }, TABS.map(([k, label]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; draw(); scrollTo(0, 0); } }, label))),
      searching ? h('div', { class: 'bar' }, search) : null,
      searching && !tag && tags().length ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Tags' }, tags().map((t) => h('button', { onclick: () => go(`tag/${t.id}`) }, icon('tag'), h('span', {}, t.name)))) : null,
      st.error ? h('div', { class: 'notice' }, st.error) : null,
      body));
  }

  function addSheet() {
    const url = h('input', { class: 'field', type: 'url', placeholder: 'https://', 'aria-label': 'Link', autocapitalize: 'off' });
    const err = h('p', { class: 'err', hidden: true }, 'That doesn’t look like a web link.');
    const d = sheet('Add a link', h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const v = url.value.trim();
      const id = await Store.save(/^https?:\/\//i.test(v) ? v : `https://${v}`);
      if (!id || !/\./.test(v)) { err.hidden = false; return; }
      d.close(); toast('Saved');
    } }, url, err, h('div', { class: 'actions' }, h('button', { class: 'btn' }, 'Save'))));
    url.focus();
  }

  // ---- reader ----
  let open = null; // { id, body, contentAt, noteBox }
  const textNodes = (root) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const out = []; while (w.nextNode()) out.push(w.currentNode); return out; };

  function locate(text, quote, pos) {
    if (text.startsWith(quote, pos)) return pos;
    let best = -1;
    for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) if (best < 0 || Math.abs(i - pos) < Math.abs(best - pos)) best = i;
    return best;
  }
  function paint(body, id) {
    // Repainting would drop a selection in progress, so only do it when highlights changed.
    const now = JSON.stringify(highlights(id).map((x) => [x.id, !!x.note]));
    if (body.painted === now) return;
    body.painted = now;
    body.querySelectorAll('mark[data-h]').forEach((m) => m.replaceWith(...m.childNodes));
    body.normalize();
    const text = body.textContent;
    for (const hl of highlights(id)) {
      const start = locate(text, hl.quote, hl.pos || 0);
      if (start < 0) continue;
      const end = start + hl.quote.length;
      let at = 0;
      for (const node of textNodes(body)) {
        const from = Math.max(start, at) - at; const to = Math.min(end, at + node.length) - at;
        at += node.length;
        if (from >= to || (!node.data.slice(from, to).trim() && /^(UL|OL|TABLE|TBODY|TR|DIV|SECTION)$/.test(node.parentNode.tagName))) continue;
        const part = node.splitText(from); part.splitText(to - from);
        const m = h('mark', { 'data-h': hl.id, class: hl.note ? 'noted' : '' });
        part.replaceWith(m); m.append(part);
      }
    }
  }
  function selection() {
    const sel = getSelection();
    if (!open || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    if (!open.body.contains(r.commonAncestorContainer)) return null;
    const before = document.createRange(); before.selectNodeContents(open.body); before.setEnd(r.startContainer, r.startOffset);
    const raw = r.cloneContents().textContent;
    const quote = raw.trim();
    return quote ? { quote, shown: sel.toString().trim().replace(/\n{2,}/g, '\n\n'), pos: before.cloneContents().textContent.length + (raw.length - raw.trimStart().length) } : null;
  }
  const selBar = h('div', { class: 'sel', hidden: true });
  let picked = null;
  function addHighlight(withNote) {
    if (!picked || !open) return;
    const id = S.newId();
    Store.update(id, { item_id: open.id, quote: picked.quote, shown: picked.shown, pos: picked.pos, note: '', created_at: Date.now(), deleted: 0 }, 'highlight');
    getSelection().removeAllRanges(); picked = null; selBar.hidden = true;
    if (withNote) editHighlight(id, true);
  }
  for (const [label, note] of [['Highlight', false], ['Add note', true]]) {
    // Keeps the selection alive while the button is pressed.
    selBar.append(h('button', { onpointerdown: (e) => e.preventDefault(), onclick: () => addHighlight(note) }, label));
  }
  document.body.append(selBar);
  document.addEventListener('selectionchange', () => { const s = selection(); if (s) picked = s; else setTimeout(() => { if (!selection()) { picked = null; selBar.hidden = true; } }, 150); selBar.hidden = !s; });

  function editHighlight(id, fresh) {
    const hl = Store.records.get(id);
    const box = h('textarea', { class: 'field', placeholder: 'Your note', 'aria-label': 'Note on this highlight' });
    box.value = hl.note || '';
    const d = sheet(fresh ? 'Add a note' : 'Highlight', h('p', { class: 'quote' }, hl.shown || hl.quote), box, h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => d.close() }, 'Done'),
      h('button', { class: 'btn bad', onclick: () => { box.value = hl.note || ''; d.close(); Store.update(id, { deleted: 1 }, 'highlight'); toast('Highlight removed', () => Store.update(id, { deleted: 0 }, 'highlight')); } }, 'Remove highlight')));
    // Closing by any route keeps what was typed.
    d.addEventListener('close', () => { if (box.value !== (hl.note || '')) Store.update(id, { note: box.value }, 'highlight'); });
    if (fresh) box.focus();
  }

  // A footnote's number opens the note where you are; the number beside the note goes back up.
  function jumpTo(el) {
    el.scrollIntoView({ block: 'center' });
    el.classList.add('here'); setTimeout(() => el.classList.remove('here'), 1600);
  }
  function noteClick(e) {
    const a = e.target.closest('a[href^="#note"]');
    if (!a) return false;
    e.preventDefault();
    const target = open.body.querySelector(`[id="${a.getAttribute('href').slice(1)}"]`);
    if (!target) return true;
    if (!target.id.startsWith('note-')) { jumpTo(target); return true; }
    const box = h('div', { class: 'note' }, S.noteParts(target).map((n) => n.cloneNode(true)));
    box.querySelectorAll('[id^="noteback-"]').forEach((x) => x.remove());
    box.querySelectorAll('a').forEach((x) => { if (/^[↩↑^]\uFE0E?$/.test(x.textContent.trim())) x.remove(); });
    box.querySelectorAll('mark').forEach((m) => m.replaceWith(...m.childNodes));
    box.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
    box.normalize();
    // "[5] Text" leaves "[] " behind once its number is gone.
    const first = textNodes(box).slice(0, 2);
    const lead = first.map((t) => t.data).join('').match(/^\s*\[\]\s*/);
    if (lead) { let n = lead[0].length; for (const t of first) { const cut = Math.min(n, t.length); t.deleteData(0, cut); n -= cut; } }
    const d = sheet(`Note ${a.textContent.replace(/[[\]]|:\d+/g, '').trim()}`, box, h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => d.close() }, 'Done'),
      h('button', { class: 'btn quiet', onclick: () => { d.close(); jumpTo(target); } }, 'Go to note')));
    return true;
  }

  function drawTools(r) {
    return h('div', { class: 'tools' }, iconBtn('back', 'Back', () => cameFromList ? history.back() : go(listPath)), h('span', { class: 'gap' }),
      iconBtn('type', 'Text size and theme', looks),
      iconBtn('star', r.fav ? 'Remove favourite' : 'Favourite', () => flip(r, 'fav'), r.fav),
      iconBtn('archive', r.archived ? 'Move back to To read' : 'Archive', () => { const was = r.archived; flip(r, 'archived', 'Archived', 'Moved to To read'); if (!was) go(listPath); }, r.archived),
      iconBtn('more', 'More', () => more(r)));
  }
  function more(r) {
    const act = (label, cls, f) => h('button', { class: `btn ${cls}`, onclick: () => { d.close(); f(); } }, label);
    const d = sheet(titleOf(r), h('div', { class: 'actions' },
      r.url ? h('a', { class: 'btn quiet', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open original') : null,
      act('Tags', 'quiet', () => tagSheet(r.id)),
      r.url ? act('Fetch again', 'quiet', () => { Store.extract(r.id); toast('Fetching the article again'); }) : null,
      highlights(r.id).length || r.note ? act('Copy highlights and notes', 'quiet', () => copyNotes(r)) : null,
      act('Delete', 'bad', () => { Store.update(r.id, { deleted: 1 }); go(listPath); toast('Deleted', () => Store.update(r.id, { deleted: 0 })); })));
  }
  async function copyNotes(r) {
    const text = [`# ${titleOf(r)}`, r.url, ...highlights(r.id).sort((a, b) => a.pos - b.pos).map((x) => `> ${(x.shown || x.quote).replace(/\n/g, '\n> ')}${x.note ? `\n\n${x.note}` : ''}`), r.note].filter(Boolean).join('\n\n');
    try { if (Store.native) Store.native.copy(text); else await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copying was blocked by the browser'); }
  }
  function looks() {
    const { THEMES, look, set } = Look;
    const nameOf = (group) => THEMES[group].find(([v]) => v === look[group])[1];
    const modes = h('div', {}); const papers = h('div', {}); const hint = h('p', { class: 'soft' });
    const redraw = () => {
      const on = (group) => look.mode === 'auto' || look.mode === group;
      modes.replaceChildren(...[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, label]) => h('button', { 'aria-pressed': String(look.mode === v), onclick: () => change({ mode: v }) }, label)));
      // Picking a colour always shows it at once, so a dark one leaves auto if the phone is light just now.
      papers.replaceChildren(...['light', 'dark'].map((group) => h('div', { class: 'papers', role: 'group', 'aria-label': `${group === 'light' ? 'Light' : 'Dark'} colours` }, THEMES[group].map(([v, label]) => h('button', {
        'data-theme': v, 'aria-pressed': String(on(group) && look[group] === v),
        onclick: () => change({ [group]: v, mode: look.mode === 'auto' && THEMES[group].some(([x]) => x === document.documentElement.dataset.theme) ? 'auto' : group }),
      }, h('span', {}, label))))));
      hint.textContent = look.mode === 'auto' ? `Follows your device: ${nameOf('light')} when it’s light, ${nameOf('dark')} when it’s dark.` : `Always ${nameOf(look.mode)}. Auto switches between your light and dark picks.`;
    };
    const change = (c) => {
      const at = document.activeElement?.textContent;
      set(c); redraw();
      [...d.querySelectorAll('button')].find((b) => b.textContent === at)?.focus({ preventScroll: true });
    };
    const d = sheet('Reading', h('div', { class: 'set' }, 'Text size', h('div', {}, h('button', { 'aria-label': 'Smaller text', onclick: () => setSize(size - 1) }, 'A−'), h('button', { 'aria-label': 'Larger text', onclick: () => setSize(size + 1) }, 'A+'))),
      h('div', { class: 'set' }, 'Colours', modes), papers, hint);
    d.classList.add('looks');
    redraw();
  }

  async function fillBody(o) {
    const r = Store.records.get(o.id);
    o.contentAt = r.content_at || 0;
    let html = null; let err = '';
    try { html = await Store.content(o.id); } catch { err = 'The saved text couldn’t be loaded. It will appear when you’re back online.'; }
    if (open !== o) return;
    if (html) {
      o.body.painted = null;
      o.body.innerHTML = html; // cleaned in Store.content
      paint(o.body, o.id);
      o.more.hidden = r.status !== 'preview';
      const target = o.focus && o.body.querySelector(`mark[data-h="${CSS.escape(o.focus)}"]`);
      if (target) target.scrollIntoView({ block: 'center' });
      else if (r.progress > 0.02 && r.progress < 0.97) requestAnimationFrame(() => scrollTo(0, r.progress * (document.documentElement.scrollHeight - innerHeight)));
      return;
    }
    const failed = (r.status || '').startsWith('failed');
    const link = r.url && h('a', { class: 'btn', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open original');
    if (!r.url) { o.body.replaceChildren(h('p', {}, r.hint || '')); return; }
    if (!failed && !err) { Store.extract(o.id); }
    o.body.replaceChildren(h('div', { class: 'notice' }, h('p', {}, err || (failed ? `The link is saved, but the text isn’t. ${r.status.slice(8)}` : 'The link is saved. Fetching the article text now.')),
      h('div', { class: 'actions' }, link, failed ? h('button', { class: 'btn quiet', onclick: () => { Store.update(o.id, { status: '' }); Store.extract(o.id); } }, 'Try again') : null)));
  }
  function drawReader(id, focus) {
    const r = Store.records.get(id);
    if (!r || r.deleted) { go(''); return; }
    const body = h('article', { class: `body${r.kind === 'tweet' ? ' is-tweet' : ''}`, onclick: (e) => { if (noteClick(e)) return; const m = e.target.closest('mark[data-h]'); if (m && getSelection().isCollapsed) { e.preventDefault(); editHighlight(m.dataset.h); } } });
    const note = h('textarea', { class: 'field', id: 'note', placeholder: 'What did you make of it?' });
    note.value = r.note || '';
    let t;
    const keep = () => { clearTimeout(t); const cur = Store.records.get(id); if (cur && note.value !== (cur.note || '')) Store.update(id, { note: note.value }); };
    note.addEventListener('input', () => { clearTimeout(t); t = setTimeout(keep, 600); });
    note.addEventListener('blur', keep);
    const tools = h('div', {}); const head = h('header', { class: 'head' });
    const more = h('div', { class: 'notice', hidden: true }, 'This is only the free part of the post. To keep all of it, open it on your laptop where you’re signed in, and save it with the browser extension.');
    open = { id, body, more, focus, note, keep, tools, head, contentAt: -1 };
    app.replaceChildren(h('div', { class: 'reader' }, tools, head, body, more, h('section', { class: 'notes' }, h('label', { for: 'note' }, 'Your notes'), note)));
    refreshReader(); scrollTo(0, 0); fillBody(open);
  }
  function refreshReader() {
    const r = Store.records.get(open.id);
    if (!r) return;
    open.tools.replaceChildren(...drawTools(r).childNodes); open.tools.className = 'tools';
    const parts = [r.author, r.site || hostOf(r), r.published && !Number.isNaN(Date.parse(r.published)) ? new Date(r.published).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '', minutes(r)].filter(Boolean);
    open.head.replaceChildren(r.kind === 'tweet' ? '' : h('h1', {}, titleOf(r)), h('div', { class: 'm' }, r.url ? h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, parts.join(', ') || r.url) : parts.join(', ')), tagButton(r));
    if (document.activeElement !== open.note && open.note.value !== (r.note || '')) open.note.value = r.note || '';
  }
  function leaveReader() {
    if (!open) return;
    open.keep();
    const max = document.documentElement.scrollHeight - innerHeight;
    const r = Store.records.get(open.id);
    if (r?.content_at && max > 200) { const p = Math.round((scrollY / max) * 1000) / 1000; if (Math.abs(p - (r.progress || 0)) > 0.02) Store.update(open.id, { progress: p }); }
    open = null; selBar.hidden = true;
  }

  // ---- reading stats ----
  // Read means archived. Something deleted after it was read still counts.
  const WEEKS = 53; const BARS = 12;
  const dayOf = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); // by calendar, so clock changes don't matter
  const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const short = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 9950 ? 1 : 0).replace(/\.0$/, '')}k`);
  const dayMonth = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const level = (n) => (n < 3 ? n : n < 5 ? 3 : 4);
  function readingDays() {
    const days = new Map();
    for (const r of Store.records.values()) {
      if (r.type !== 'item' || !r.archived || !r.archived_at) continue;
      const k = dayOf(new Date(r.archived_at));
      const d = days.get(k) || { n: 0, words: 0 };
      d.n++; d.words += r.words || 0; days.set(k, d);
    }
    return days;
  }
  let shownStats = ''; // what the page was drawn from, so syncing doesn't redraw it under a finger
  function drawStats() {
    const days = readingDays();
    const today = plus(new Date(), 0);
    const now = JSON.stringify([dayOf(today), ...days]);
    if (now === shownStats && app.querySelector('.stats')) return;
    shownStats = now;
    const at = (d) => days.get(dayOf(d)) || { n: 0, words: 0 };
    const monday = plus(today, -((today.getDay() + 6) % 7));
    const start = plus(monday, -7 * (WEEKS - 1));
    const all = []; // one per day, oldest first
    for (let d = start; d <= today; d = plus(d, 1)) all.push({ d, ...at(d) });
    const first = all.findIndex((x) => x.n);
    const page = (...body) => app.replaceChildren(h('div', { class: 'stats' }, h('div', { class: 'taghead' }, iconBtn('back', 'Back', () => (cameFromList ? history.back() : go(''))), h('h2', {}, 'Reading stats')), ...body));
    if (first < 0) { page(h('div', { class: 'empty' }, h('strong', {}, 'Nothing read yet'), 'Archive something when you’ve finished it, and it’s counted here.')); return; }

    const sum = (list, k) => list.reduce((t, x) => t + x[k], 0);
    const span = all.length - first;
    const read = sum(all, 'n'); const words = sum(all, 'words');
    const perDay = read / span;
    const figure = (value, label) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
    const figures = h('dl', { class: 'figures' }, figure(read.toLocaleString(), 'Read'), figure(short(words), 'Words'),
      figure(perDay < 10 ? perDay.toFixed(1).replace(/\.0$/, '') : Math.round(perDay).toLocaleString(), 'Read a day'), figure(short(Math.round(words / span)), 'Words a day'));
    const since = h('p', { class: 'soft' }, first ? `Averages are per day since ${all[first].d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.` : 'Totals and averages are for the past year.');

    // Marks share one line of text that says what the pointer, finger or keyboard is on.
    const chart = (marks, say, step) => {
      const out = h('p', { class: 'readout', role: 'status' });
      const show = (i, focus) => {
        marks.forEach((m, j) => { m.tabIndex = i === j ? 0 : -1; m.classList.toggle('at', i === j); });
        out.textContent = say(i); if (focus) marks[i].focus();
      };
      marks.forEach((m, i) => {
        m.setAttribute('aria-label', say(i));
        m.addEventListener('pointerenter', () => show(i)); m.addEventListener('click', () => show(i));
        m.addEventListener('keydown', (e) => {
          const to = i + ({ ArrowLeft: -step, ArrowRight: step, ArrowUp: step > 1 ? -1 : 0, ArrowDown: step > 1 ? 1 : 0 }[e.key] || 0);
          if (to !== i && marks[to]) { e.preventDefault(); show(to, true); }
        });
      });
      show(marks.length - 1);
      return out;
    };

    const cells = all.map((x) => h('button', { class: 'cell', 'data-l': String(level(x.n)) }));
    const dayText = (i) => { const x = all[i]; return `${x.d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}: ${x.n ? `${x.n} read, ${count(x.words, 'word')}` : 'nothing read'}`; };
    const cols = Array.from({ length: WEEKS }, (_, w) => {
      const d = all[w * 7].d; const before = w && all[w * 7 - 7].d;
      // The first month is named only when it has room before the next one.
      const named = w ? d.getMonth() !== before.getMonth() : all[14].d.getMonth() === d.getMonth();
      return h('div', { class: 'week' }, h('span', { class: 'month', 'aria-hidden': 'true' }, named ? d.toLocaleDateString(undefined, { month: 'short' }) : ''), cells.slice(w * 7, w * 7 + 7));
    });
    const grid = h('div', { class: 'grid', role: 'group', 'aria-label': 'Read each day, past year' }, cols);
    const key = h('div', { class: 'key', 'aria-hidden': 'true' }, 'Less', [0, 1, 2, 3, 4].map((l) => h('i', { class: 'cell', 'data-l': String(l) })), 'More');
    const dayLine = chart(cells, dayText, 7);

    const weeks = Array.from({ length: BARS }, (_, i) => { const from = all.length - 1 - ((today.getDay() + 6) % 7) - 7 * (BARS - 1 - i); const list = all.slice(from, from + 7); return { d: all[from].d, n: sum(list, 'n'), words: sum(list, 'words') }; });
    const most = Math.max(...weeks.map((w) => w.words)); const top = weeks.findIndex((w) => w.words === most);
    const bars = weeks.map((w, i) => {
      const bar = h('i', {}); bar.style.height = most ? `${(w.words / most) * 100}%` : '0'; if (w.words) bar.classList.add('some');
      return h('button', { class: 'col' }, h('span', { class: 'plot' }, most && (i === top || i === BARS - 1) && w.words ? h('b', {}, short(w.words)) : null, bar), h('small', {}, (BARS - 1 - i) % 3 ? '' : dayMonth(w.d)));
    });
    const weekLine = chart(bars, (i) => `Week of ${weeks[i].d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}: ${count(weeks[i].words, 'word')}, ${weeks[i].n} read`, 1);

    page(figures, since, h('h3', {}, 'Each day'),
      h('div', { class: 'year' }, h('div', { class: 'names', 'aria-hidden': 'true' }, ['Mon', '', 'Wed', '', 'Fri', '', ''].map((x) => h('span', {}, x))), grid), h('div', { class: 'under' }, dayLine, key),
      h('h3', {}, 'Words each week'), h('div', { class: 'bars', role: 'group', 'aria-label': 'Words each week, past 12 weeks' }, bars), weekLine);
    grid.scrollLeft = grid.scrollWidth; // the latest weeks, when a year doesn't fit
  }

  // ---- settings ----
  function settings() {
    const n = Store.pending;
    if (Store.native) {
      const cfg = JSON.parse(Store.native.config());
      const url = h('input', { class: 'field', type: 'url', placeholder: 'https://stash.example.workers.dev', 'aria-label': 'Server address' }); url.value = cfg.url || '';
      const k = h('input', { class: 'field', type: 'password', placeholder: 'Key', 'aria-label': 'Key' }); k.value = cfg.key || '';
      const d = sheet('Settings', h('p', { class: 'soft' }, cfg.url ? `Syncing with ${cfg.url}. ${n ? `${n} change${n > 1 ? 's' : ''} waiting to send.` : 'Everything is sent.'}` : 'Everything is on this phone only. Connect your server to read on your laptop too.'),
        h('div', { class: 'bar' }, url), h('div', { class: 'bar' }, k),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => { if (Store.native.setConfig(url.value.trim(), k.value.trim())) { d.close(); toast('Connected. Syncing now.'); } else toast('Use an https:// address and your key'); } }, 'Save and sync')),
        h('div', { class: 'actions' }, h('button', { class: 'btn quiet', onclick: () => { d.close(); looks(); } }, 'Text size and theme'), h('button', { class: 'btn quiet', onclick: () => { d.close(); go('stats'); } }, 'Reading stats')));
      return;
    }
    const pair = `${location.origin}/#pair=${encodeURIComponent(Store.key())}`;
    const qr = qrcode(0, 'M'); qr.addData(pair); qr.make();
    const img = h('div', { class: 'qr', hidden: true }, h('img', { src: qr.createDataURL(6, 0), alt: 'Code that connects your phone' }));
    const show = h('button', { class: 'btn', onclick: () => { img.hidden = false; show.hidden = true; } }, 'Show phone code');
    const d = sheet('Settings', h('p', { class: 'soft' }, n ? `${n} change${n > 1 ? 's' : ''} waiting to send.` : 'Everything is synced.'),
      h('p', {}, 'Install Stash on your phone, then scan this code with its camera to connect it. The code contains your key, so don’t share it.'), img,
      h('div', { class: 'actions' }, show, h('button', { class: 'btn quiet', onclick: () => { d.close(); looks(); } }, 'Text size and theme'), h('button', { class: 'btn quiet', onclick: () => { d.close(); go('stats'); } }, 'Reading stats'),
        h('button', { class: 'btn bad', onclick: () => (Store.pending && !confirmLeave(d) ? null : Store.signOut()) }, 'Sign out')));
  }
  function confirmLeave(d) {
    if (d.dataset.warned) return true;
    d.dataset.warned = '1'; toast('Some changes haven’t been sent. Press Sign out again to go anyway.'); return false;
  }
  function gate(message) {
    const k = h('input', { class: 'field', type: 'password', autocomplete: 'current-password', 'aria-label': 'Password', placeholder: 'Your password' });
    const err = h('p', { class: 'err' }, message || '');
    app.replaceChildren(h('div', { class: 'gate' }, h('h1', {}, 'Stash'), h('p', {}, 'Enter your password. If setup made one for you, it’s in a file called stash-key.txt in your home folder.'),
      h('form', { onsubmit: async (e) => { e.preventDefault(); if (!k.value.trim()) return; err.textContent = ''; if (await Store.signIn(k.value)) route(); else gate(Store.state.error); } }, k, h('button', { class: 'btn' }, 'Open library')), err));
    k.focus();
  }
  function pairPage(k) {
    app.replaceChildren(h('div', { class: 'gate' }, h('h1', {}, 'Connect this phone'), h('p', {}, 'Open the Stash app to finish. If it isn’t installed yet, install it first and scan the code again.'),
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: `stash://connect?url=${encodeURIComponent(location.origin)}&key=${encodeURIComponent(k)}` }, 'Open Stash'),
        h('button', { class: 'btn quiet', onclick: async () => { history.replaceState(null, '', '/'); await Store.signIn(k); route(); } }, 'Use the website here'))));
  }

  // ---- routing ----
  let cameFromList = false;
  let listPath = ''; // the list the reader goes back to
  const go = (path) => { if (location.hash.slice(1) === path) route(); else location.hash = path; };
  let last = 'start';
  function route() {
    const path = location.hash.slice(1);
    if (path.startsWith('pair=')) { pairPage(decodeURIComponent(path.slice(5))); return; }
    if (!Store.signedIn()) { gate(); return; }
    if (!last.startsWith('item/') && app.querySelector('.shell')) scrolls[last] = scrollY;
    leaveReader();
    const [kind, id, focus] = path.split('/');
    cameFromList = (last === '' && kind !== '') || (last.startsWith('tag/') && kind === 'item');
    const opened = last === '' && kind === 'tag';
    last = path;
    document.querySelectorAll('dialog').forEach((d) => d.close());
    if (kind === 'item' && id) { drawReader(id, focus); return; }
    if (kind === 'stats') { shownStats = ''; drawStats(); scrollTo(0, 0); return; }
    tagId = kind === 'tag' ? id || '' : '';
    if (opened) { scrolls[path] = 0; searching = false; query = ''; }
    listPath = tagId ? path : '';
    drawList(); scrollTo(0, scrolls[path] || 0);
  }
  function draw() {
    if (location.hash.startsWith('#pair=') || !Store.signedIn()) return;
    if (Store.state.sync === 'auth') { gate(Store.state.error); return; }
    if (open) {
      refreshReader();
      const r = Store.records.get(open.id);
      if ((r?.content_at || 0) !== open.contentAt || (!r.content_at && open.status !== r.status)) { open.status = r.status; fillBody(open); }
      else if (r?.content_at) paint(open.body, open.id);
      return;
    }
    if (app.querySelector('.stats')) { drawStats(); return; }
    if (app.querySelector('.shell')) {
      // Redrawing while someone types a search would drop their cursor.
      if (document.activeElement?.type === 'search') { listEl.replaceChildren(listBody()); return; }
      const y = scrollY; drawList(); scrollTo(0, y);
    }
  }
  let queued = false;
  Store.onChange(() => { if (!queued) { queued = true; queueMicrotask(() => { queued = false; draw(); }); } });
  addEventListener('hashchange', route);
  addEventListener('pagehide', leaveReader);
  document.addEventListener('visibilitychange', () => { if (document.hidden && open) { const o = open; leaveReader(); open = o; } });
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA/.test(e.target.tagName) || document.querySelector('dialog')) return;
    if (open) {
      const r = Store.records.get(open.id);
      if (e.key === 'h') addHighlight(false); else if (e.key === 'n') addHighlight(true);
      else if (e.key === 'f') flip(r, 'fav'); else if (e.key === 'a') { flip(r, 'archived', 'Archived', 'Moved to To read'); go(listPath); } else if (e.key === 't') { e.preventDefault(); tagSheet(r.id); } else if (e.key === 'Escape') go(listPath);
    } else if (e.key === '/' && app.querySelector('.shell')) { e.preventDefault(); searching = true; draw(); app.querySelector('input[type=search]').focus(); }
  });
  // Android's back button: true when the page used it.
  globalThis.nativeBack = () => {
    const d = document.querySelector('dialog'); if (d) { d.close(); return true; }
    if (open) { go(listPath); return true; }
    if (searching) { searching = false; query = ''; draw(); return true; }
    if (tagId || app.querySelector('.stats')) { go(''); return true; }
    return false;
  };
  route();
  Store.sync();
})();
