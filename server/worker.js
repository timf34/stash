// Stash server. Runs on Cloudflare Workers + D1, or on any machine through node.mjs.
// It only stores and merges records. Turning pages into readable articles happens on
// the clients, because the free plan allows very little CPU time per request.

const FIELDS = {
  item: ['url', 'kind', 'hint', 'title', 'author', 'site', 'excerpt', 'image', 'words', 'published',
    'saved_at', 'fav', 'archived', 'archived_at', 'deleted', 'note', 'progress', 'status'],
  highlight: ['item_id', 'quote', 'shown', 'pos', 'note', 'created_at', 'deleted'],
  tag: ['name', 'created_at', 'deleted'],
};
// Whether an item has a tag is a field of its own ("tag:<id>", 1 or 0), so tags added on two
// devices at once are both kept, and renaming a tag changes one record.
const TAG_FIELD = /^tag:[\w-]{8,64}$/;
const fieldsOf = (type, set) => (type === 'item' ? [...FIELDS.item, ...Object.keys(set).filter((k) => TAG_FIELD.test(k))] : FIELDS[type]);
const MAX_HTML = 1_500_000;
const PAGE = 500;
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-max-age': '86400',
};

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS },
});

async function sha(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
async function sameKey(given, real) {
  const [a, b] = await Promise.all([sha(given), sha(real)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Wrong guesses are counted in the database, so the limits hold across all of Cloudflare.
// Networks that signed in during the last 30 days skip the shared limit, so strangers
// guessing can't shut the owner out. Every limit ends by itself.
const DAY = 86_400_000;
const PER_NETWORK = { max: 10, ms: 15 * 60_000 };
const EVERYONE = { max: 300, ms: DAY };
const ALL = '*';

function networkOf(req) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  if (!ip.includes(':')) return ip;
  // One IPv6 customer holds a whole /64, so count that as one.
  const [head, tail] = ip.toLowerCase().split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const full = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}

// Adds one guess in a single step and returns the new count. Repeating the same wrong key is
// not a new guess: a device that still has an old key would otherwise lock its own network.
async function countGuess(env, who, limit, mark, now) {
  const row = await env.DB.prepare(
    `INSERT INTO visitors (who, n, since, mark, ok_at) VALUES (?1, 1, ?2, ?3, 0)
     ON CONFLICT(who) DO UPDATE SET
       n = CASE WHEN since < ?4 THEN 1 WHEN mark = ?3 THEN n ELSE n + 1 END,
       since = CASE WHEN since < ?4 THEN ?2 ELSE since END, mark = ?3
     RETURNING n`,
  ).bind(who, now, mark, now - limit.ms).first();
  return row.n;
}

// Returns 'ok', 'wrong' or 'wait'.
async function checkKey(req, env) {
  const given = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!given || !env.APP_TOKEN || env.APP_TOKEN.length < 8) return 'wrong';
  const now = Date.now();
  const who = networkOf(req);
  const { results } = await env.DB.prepare('SELECT who, n, since, ok_at FROM visitors WHERE who IN (?, ?)').bind(who, ALL).all();
  const mine = results.find((r) => r.who === who);
  const all = results.find((r) => r.who === ALL);
  const accept = () => env.DB.prepare(
    `INSERT INTO visitors (who, n, since, mark, ok_at) VALUES (?1, 0, ?2, '', ?2)
     ON CONFLICT(who) DO UPDATE SET n = 0, mark = '', ok_at = ?2`,
  ).bind(who, now).all();

  if (mine && mine.ok_at > now - 30 * DAY) {
    if (await sameKey(given, env.APP_TOKEN)) {
      if (mine.ok_at < now - DAY) await accept();
      return 'ok';
    }
    await env.DB.prepare('UPDATE visitors SET ok_at = 0 WHERE who = ?').bind(who).all();
  }

  // Counted before the key is compared, so many guesses sent at once can't slip through.
  const full = (r, limit) => r && r.n > limit.max && r.since >= now - limit.ms;
  if (full(mine, PER_NETWORK) || full(all, EVERYONE)) return 'wait';
  const mark = [...(await sha(given)).slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (await countGuess(env, who, PER_NETWORK, mark, now) > PER_NETWORK.max) return 'wait';
  if (await countGuess(env, ALL, EVERYONE, mark, now) > EVERYONE.max) return 'wait';
  if (await sameKey(given, env.APP_TOKEN)) { await accept(); return 'ok'; }
  await env.DB.prepare('DELETE FROM visitors WHERE since < ? AND ok_at < ?').bind(now - 2 * DAY, now - 30 * DAY).all();
  return 'wrong';
}

const validOp = (op) => op && typeof op.id === 'string' && op.id.length >= 8 && op.id.length <= 64
  && Number.isFinite(op.at) && op.set && typeof op.set === 'object'
  && ['item', 'highlight', 'tag', 'content'].includes(op.type);

// Each field keeps its own timestamp, so a note written on the laptop and a favourite
// set on an offline phone both survive.
function mergeOp(row, op) {
  const type = op.type === 'content' ? 'item' : op.type;
  const next = row || { id: op.id, type, data: { id: op.id, type }, ts: {} };
  for (const field of fieldsOf(type, op.set)) {
    if (!(field in op.set)) continue;
    if ((next.ts[field] || 0) > op.at) continue;
    next.data[field] = op.set[field];
    next.ts[field] = op.at;
    // The day something was read, for the stats page. Clients rarely send it: it is when the change was made.
    if (field === 'archived' && !('archived_at' in op.set)) {
      next.data.archived_at = op.set.archived ? op.at : 0;
      next.ts.archived_at = op.at;
    }
  }
  if (op.type === 'content' && (next.ts.content || 0) <= op.at) {
    next.data.content_at = op.at;
    next.ts.content = op.at;
  }
  return next;
}

// Things archived before archived_at existed still have the time of that change.
function outgoing(row) {
  const data = JSON.parse(row.data);
  if (data.archived && !data.archived_at) data.archived_at = JSON.parse(row.ts).archived || 0;
  return data;
}

async function sync(req, env) {
  const body = await req.json().catch(() => null);
  if (!body) return json({ error: 'bad json' }, 400);
  const ops = Array.isArray(body.ops) ? body.ops.slice(0, 200) : [];
  const good = ops.filter(validOp);

  if (good.length) {
    const ids = [...new Set(good.map((o) => o.id))];
    const { results } = await env.DB.prepare(
      'SELECT id, type, data, ts FROM records WHERE id IN (SELECT value FROM json_each(?))',
    ).bind(JSON.stringify(ids)).all();
    const rows = new Map(results.map((r) => [r.id, { ...r, data: JSON.parse(r.data), ts: JSON.parse(r.ts) }]));
    for (const op of good) rows.set(op.id, mergeOp(rows.get(op.id), op));

    const payload = [...rows.values()].map((r) => ({
      id: r.id, type: r.type, data: JSON.stringify(r.data), ts: JSON.stringify(r.ts),
    }));
    const writes = [];
    for (const op of good) {
      if (op.type !== 'content') continue;
      writes.push(env.DB.prepare(
        `INSERT INTO content (id, html, at) VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET html = ?2, at = ?3 WHERE at <= ?3`,
      ).bind(op.id, String(op.html || '').slice(0, MAX_HTML), op.at));
    }
    writes.push(env.DB.prepare(
      `INSERT INTO records (id, type, rev, data, ts)
       SELECT value->>'id', value->>'type', (SELECT COALESCE(MAX(rev), 0) + 1 FROM records),
              value->>'data', value->>'ts' FROM json_each(?) WHERE true
       ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, data = excluded.data, ts = excluded.ts`,
    ).bind(JSON.stringify(payload)));
    await env.DB.batch(writes);
  }

  const since = Number(body.since) || 0;
  let { results: changed } = await env.DB.prepare(
    'SELECT rev, data, ts FROM records WHERE rev > ? ORDER BY rev LIMIT ?',
  ).bind(since, PAGE + 1).all();
  const more = changed.length > PAGE;
  if (more) {
    // Rows written together share a rev; never split such a group across pages.
    const last = changed[changed.length - 1].rev;
    const whole = changed.filter((r) => r.rev < last);
    changed = whole.length ? whole : changed;
  }
  return json({
    records: changed.map(outgoing),
    cursor: changed.length ? changed[changed.length - 1].rev : since,
    more,
    accepted: ops.length,
  });
}

async function content(id, env) {
  const row = await env.DB.prepare('SELECT html, at FROM content WHERE id = ?').bind(id).first();
  return row ? json(row) : json({ error: 'not found' }, 404);
}

const PRIVATE = /^(localhost|.*\.(local|internal|localhost)|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i;
function publicUrl(raw) {
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol) || PRIVATE.test(u.hostname) || !u.hostname.includes('.')) return null;
    return u;
  } catch { return null; }
}

// Lets the web page read an article it is not allowed to fetch itself.
async function fetchPage(req, env) {
  let url = publicUrl(new URL(req.url).searchParams.get('url'));
  for (let hop = 0; url && hop < 6; hop++) {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: {
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
        accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'accept-language': 'en',
      },
    });
    const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (to) { url = publicUrl(new URL(to, url)); continue; }
    if (!res.ok) return json({ error: `site answered ${res.status}` }, 502);
    return new Response(res.body, {
      headers: {
        // Never served as HTML from this origin.
        'content-type': 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'x-page-type': res.headers.get('content-type') || '',
        'x-final-url': url.href,
        'access-control-expose-headers': 'x-page-type, x-final-url',
        ...CORS,
      },
    });
  }
  return json({ error: 'address not allowed' }, 400);
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      const key = await checkKey(req, env);
      if (key === 'wait') return json({ error: 'Too many wrong passwords. Wait 15 minutes, then try again.' }, 429);
      if (key !== 'ok') return json({ error: 'wrong key' }, 401);
      if (pathname === '/api/sync' && req.method === 'POST') return await sync(req, env);
      if (pathname.startsWith('/api/content/')) return await content(decodeURIComponent(pathname.slice(13)), env);
      if (pathname === '/api/fetch') return await fetchPage(req, env);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: 'server error' }, 500);
    }
  },
};
