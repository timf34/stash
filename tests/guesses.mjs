// The limit on wrong passwords, with many made-up networks. Run: node tests/guesses.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../server/worker.js';
let db; const RealNow = Date.now; let ahead = 0; Date.now = () => RealNow() + ahead;
const st = (sql, a = []) => ({ bind: (...b) => st(sql, b), all: async () => ({ results: db.prepare(sql).all(...a) }), first: async () => db.prepare(sql).get(...a) ?? null });
const env = { APP_TOKEN: 'eight-ch', DB: { prepare: (s) => st(s) } };
const fresh = () => { db = new DatabaseSync(':memory:'); db.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8')); ahead = 0; };
const go = async (ip, key) => (await worker.fetch(new Request('https://s/api/sync', { method: 'POST', body: '{}', headers: { 'cf-connecting-ip': ip, ...(key ? { authorization: `Bearer ${key}` } : {}) } }), env)).status;
let bad = 0; const is = (got, want, name) => { const ok = String(got) === String(want); if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${got}, want ${want}`); };
fresh(); is(await go('1.1.1.1', 'eight-ch'), 200, 'an 8-character password works'); is(await go('1.1.1.1'), 401, 'no password is refused');
fresh(); const r = []; for (let i = 0; i < 12; i++) r.push(await go('2.2.2.2', `g${i}`)); is(r.filter((x) => x === 401).length, 10, 'ten wrong guesses, then a wait'); is(await go('2.2.2.2', 'eight-ch'), 429, 'the right password waits too');
is(await go('3.3.3.3', 'eight-ch'), 200, 'other networks are unaffected'); ahead = 16 * 60e3; is(await go('2.2.2.2', 'eight-ch'), 200, 'and it ends after 15 minutes');
fresh(); is((await Promise.all(Array.from({ length: 60 }, (_, i) => go('4.4.4.4', `p${i}`)))).filter((x) => x === 401).length, 10, 'guesses sent all at once are limited the same');
fresh(); for (let i = 0; i < 40; i++) await go('5.5.5.5', 'old-password'); is(await go('5.5.5.5', 'eight-ch'), 200, 'a device repeating an old password locks nobody out');
fresh(); await go('6.6.6.6', 'eight-ch'); let wrong = 0; for (let i = 0; i < 700; i++) if (await go(`9.${i % 250}.${i >> 8}.1`, `w${i}`) === 401) wrong++;
is(wrong <= 300 && wrong > 290, true, 'guesses from many networks stop at 300 a day'); is(await go('6.6.6.6', 'eight-ch'), 200, 'and the owner still gets in from a known network'); is(await go('7.7.7.7', 'eight-ch'), 429, 'while new networks wait'); ahead = 86.5e6; is(await go('7.7.7.7', 'eight-ch'), 200, 'until the next day');
fresh(); for (let i = 0; i < 12; i++) await go(`2001:db8:1:2::${i + 1}`, `v${i}`); is(await go('2001:db8:1:2:ffff::9', 'eight-ch'), 429, 'one IPv6 customer counts as one network'); is(await go('2001:db8:1:3::1', 'eight-ch'), 200, 'and its neighbour does not');
process.exit(bad ? 1 : 0);
