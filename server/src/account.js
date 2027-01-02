/**
 * Ashfall accounts: a username and password, a save that follows the player
 * between devices, and nothing else. No email, so no personal data.
 *
 * One Durable Object per username (lower-cased). The browser stretches the
 * password with PBKDF2 before sending it, so the server never sees the
 * password itself; it stores a salted hash of that stretched key. Sign-ins
 * hand out random session tokens (stored hashed, 180 days, 10 per account).
 * Ten wrong passwords lock the account for 15 minutes. A one-time recovery
 * code, shown at sign-up, resets a forgotten password.
 *
 *   POST /acct/register {name, key}          → {name, token, code}
 *   POST /acct/login    {name, key}          → {name, token}
 *   POST /acct/reset    {name, code, key}    → {name, token, code}
 *   POST /acct/load     {name, token}        → {rev, data}
 *   POST /acct/save     {name, token, rev, data} → {rev} | {conflict, rev, data}
 *   POST /acct/logout   {name, token}        → {ok}
 *   POST /acct/delete   {name, token}        → {ok}
 */
import { DurableObject } from 'cloudflare:workers';

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const rnd = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const same = (a, b) => {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  return x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
};
const newCode = () => {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(15));
  return [...r].map((x) => A[x % A.length]).join('').replace(/(.{5})(?=.)/g, '$1-');
};
const DAY = 864e5;
const MAX_SAVE = 64 * 1024;

export class Player extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = ctx.storage.sql;
  }
  init() {
    this.db.exec('CREATE TABLE IF NOT EXISTS a(k TEXT PRIMARY KEY, v TEXT); CREATE TABLE IF NOT EXISTS s(t TEXT PRIMARY KEY, e INTEGER)');
  }
  exists() {
    return this.db.exec("SELECT name FROM sqlite_master WHERE name='a'").toArray().length > 0 && this.get('made') !== null;
  }
  get(k) {
    const r = this.db.exec('SELECT v FROM a WHERE k=?', k).toArray();
    return r.length ? r[0].v : null;
  }
  put(k, v) {
    this.db.exec('INSERT OR REPLACE INTO a VALUES(?,?)', k, String(v));
  }
  async setKey(key) {
    const salt = rnd(16);
    this.put('salt', salt);
    this.put('key', await sha(salt + key));
  }
  async setCode() {
    const c = newCode();
    this.put('code', await sha(c));
    return c;
  }
  async session() {
    const t = rnd(32);
    this.db.exec('DELETE FROM s WHERE e<?', Date.now());
    this.db.exec('DELETE FROM s WHERE t NOT IN (SELECT t FROM s ORDER BY e DESC LIMIT 9)');
    this.db.exec('INSERT INTO s VALUES(?,?)', await sha(t), Date.now() + 180 * DAY);
    return t;
  }
  async auth(token) {
    return this.exists() && this.db.exec('SELECT t FROM s WHERE t=? AND e>?', await sha(String(token)), Date.now()).toArray().length > 0;
  }
  locked() {
    return Number(this.get('until') || 0) > Date.now();
  }
  miss() {
    const n = Number(this.get('bad') || 0) + 1;
    this.put('bad', n % 10);
    if (n >= 10) this.put('until', Date.now() + 15 * 60e3);
  }

  async register(display, key) {
    if (this.exists()) return { error: 'exists' };
    this.init();
    this.put('made', Date.now());
    this.put('display', display);
    this.put('rev', 0);
    await this.setKey(key);
    return { name: display, code: await this.setCode(), token: await this.session() };
  }
  async login(key) {
    if (!this.exists()) return { error: 'none' };
    if (this.locked()) return { error: 'locked' };
    if (!same(await sha(this.get('salt') + key), this.get('key'))) {
      this.miss();
      return { error: 'wrong' };
    }
    this.put('bad', 0);
    return { name: this.get('display'), token: await this.session() };
  }
  async reset(code, key) {
    if (!this.exists()) return { error: 'none' };
    if (this.locked()) return { error: 'locked' };
    if (!same(await sha(code), this.get('code') || '')) {
      this.miss();
      return { error: 'wrong' };
    }
    this.put('bad', 0);
    this.db.exec('DELETE FROM s');
    await this.setKey(key);
    return { name: this.get('display'), code: await this.setCode(), token: await this.session() };
  }
  async load(token) {
    if (!(await this.auth(token))) return { error: 'session' };
    return { name: this.get('display'), rev: Number(this.get('rev') || 0), data: this.get('save') };
  }
  /** Optimistic save: only on top of the revision the client last saw. */
  async save(token, rev, data) {
    if (!(await this.auth(token))) return { error: 'session' };
    const now = Number(this.get('rev') || 0);
    if (rev !== now) return { conflict: true, rev: now, data: this.get('save') };
    this.put('save', data);
    this.put('rev', now + 1);
    return { rev: now + 1 };
  }
  async logout(token) {
    if (await this.auth(token)) this.db.exec('DELETE FROM s WHERE t=?', await sha(String(token)));
    return { ok: true };
  }
  async remove(token) {
    if (!(await this.auth(token))) return { error: 'session' };
    await this.ctx.storage.deleteAll();
    return { ok: true };
  }
}

const NAME = /^[A-Za-z0-9_]{3,16}$/;
const KEY = /^[0-9a-f]{64}$/;
const STATUS = { session: 401, wrong: 401, locked: 429, none: 404, exists: 409 };

export async function account(path, req, env, reply) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  const guard = path === 'save' || path === 'load' ? env.SAVE_LIMIT : env.AUTH_LIMIT;
  if (guard) {
    const { success } = await guard.limit({ key: path + ':' + ip });
    if (!success) return reply({ error: 'slow_down' }, 429);
  }
  if (Number(req.headers.get('content-length') || 0) > MAX_SAVE + 4096) return reply({ error: 'too_large' }, 413);
  let b;
  try {
    b = await req.json();
  } catch {
    return reply({ error: 'bad_request' }, 400);
  }
  const bad = () => reply({ error: 'bad_request' }, 400);
  const send = (r) => reply(r, r.error ? STATUS[r.error] || 400 : 200);
  if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !NAME.test(b.name)) return bad();
  const P = env.PLAYER.getByName(b.name.toLowerCase());
  const tok = typeof b.token === 'string' && KEY.test(b.token) ? b.token : '';
  if (['register', 'login', 'reset'].includes(path) && !KEY.test(b.key)) return bad();
  if (['load', 'save', 'logout', 'delete'].includes(path) && !tok) return reply({ error: 'session' }, 401);
  switch (path) {
    case 'register':
      return send(await P.register(b.name, b.key));
    case 'login':
      return send(await P.login(b.key));
    case 'reset': {
      const c = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.{5})(?=.)/g, '$1-');
      return c.length === 17 ? send(await P.reset(c, b.key)) : reply({ error: 'wrong' }, 401);
    }
    case 'load':
      return send(await P.load(tok));
    case 'save':
      if (!Number.isInteger(b.rev) || typeof b.data !== 'string' || b.data.length > MAX_SAVE) return bad();
      return send(await P.save(tok, b.rev, b.data));
    case 'logout':
      return send(await P.logout(tok));
    case 'delete':
      return send(await P.remove(tok));
  }
  return reply({ error: 'not_found' }, 404);
}
