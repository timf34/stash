// Runs the same server on an ordinary machine (Node 22.13 or newer), storing data in one SQLite file.
//   APP_TOKEN=... PORT=8787 DB_FILE=stash.db node server/node.mjs
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { join, normalize, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import worker from './worker.js';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = join(here, '..', 'web');
const db = new DatabaseSync(process.env.DB_FILE || 'stash.db');
db.exec('PRAGMA journal_mode = WAL;');
db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));

const statement = (sql, args = []) => ({
  bind: (...a) => statement(sql, a),
  all: async () => ({ results: db.prepare(sql).all(...args) }),
  first: async () => db.prepare(sql).get(...args) ?? null,
  exec: () => db.prepare(sql).run(...args),
});
const DB = {
  prepare: (sql) => statement(sql),
  batch: async (list) => {
    db.exec('BEGIN IMMEDIATE');
    try { list.forEach((s) => s.exec()); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const ASSETS = {
  async fetch(req) {
    let path = decodeURIComponent(new URL(req.url).pathname);
    if (path === '/') path = '/index.html';
    const file = normalize(join(webDir, path));
    if (!file.startsWith(webDir)) return new Response('no', { status: 403 });
    try {
      return new Response(await readFile(file), { headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' } });
    } catch { return new Response('Not found', { status: 404 }); }
  },
};
const env = { APP_TOKEN: process.env.APP_TOKEN, DB, ASSETS };
if (!env.APP_TOKEN || env.APP_TOKEN.length < 8) { console.error('Set APP_TOKEN to at least 8 characters.'); process.exit(1); }

createServer(async (req, res) => {
  try {
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    const headers = new Headers(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
    // Set here, never by the visitor. Behind your own proxy, start with TRUST_PROXY=1 and have it send X-Real-IP.
    headers.set('cf-connecting-ip', (process.env.TRUST_PROXY && req.headers['x-real-ip']) || req.socket.remoteAddress || 'unknown');
    const out = await worker.fetch(new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method, headers, ...(hasBody ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
    }), env);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    if (out.body) Readable.fromWeb(out.body).pipe(res); else res.end();
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); }
}).listen(Number(process.env.PORT) || 8787, process.env.HOST || '127.0.0.1', function () { console.log('Stash on', this.address()); });
