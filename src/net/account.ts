/**
 * Player accounts: sign in with a username and password, and the save
 * (campaign progress and match stats) follows you to any device.
 *
 * Playing never needs an account. Everything is kept in this browser first;
 * signing in only adds a copy on the server (server/src/account.js) and
 * merges the two. The password never leaves the browser: it is stretched
 * with PBKDF2 here, and only the stretched key is sent.
 */
import { completedMissions, replaceCompleted } from '../sim/campaign';

const SERVER: string = (import.meta.env.VITE_ACCOUNT_SERVER as string | undefined) ??
  'https://ashfall-rooms.sunhyungpak.workers.dev';

const SESSION_KEY = 'ashfall.account.v1';
const STATS_KEY = 'ashfall.stats.v1';

export const NAME_RULE = /^[A-Za-z0-9_]{3,16}$/;

export interface Stats {
  games: number;
  wins: number;
  losses: number;
  onlineGames: number;
  onlineWins: number;
}

export interface SaveData {
  campaign: string[];
  stats: Stats;
}

interface Session {
  name: string;
  token: string;
  /** Server revision of the save this browser last merged. */
  rev: number;
}

export type AccountError =
  | 'exists'
  | 'none'
  | 'wrong'
  | 'locked'
  | 'session'
  | 'slow_down'
  | 'offline'
  | 'bad_request'
  | 'server';

export class AccountFailure extends Error {
  constructor(readonly reason: AccountError) {
    super(reason);
  }
}

/** Plain-words explanation of a failure, for the sign-in panel. */
export function explain(reason: AccountError): string {
  switch (reason) {
    case 'exists':
      return 'That username is taken. Try another one.';
    case 'none':
      return 'No account with that username. Check the spelling, or create one.';
    case 'wrong':
      return 'That password (or recovery code) is not right.';
    case 'locked':
      return 'Too many wrong tries. Wait 15 minutes, then try again.';
    case 'slow_down':
      return 'Too many tries at once. Wait a minute and try again.';
    case 'session':
      return 'You were signed out. Please sign in again.';
    case 'offline':
      return 'Could not reach the account server. Check your connection.';
    case 'bad_request':
      return 'Usernames are 3 to 16 letters, numbers or _.';
    default:
      return 'Something went wrong on the server. Try again in a moment.';
  }
}

const emptyStats = (): Stats => ({ games: 0, wins: 0, losses: 0, onlineGames: 0, onlineWins: 0 });

// -- local storage -------------------------------------------------------------

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, v: unknown): void {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // Storage blocked: the account still works for this visit.
  }
}

export function localStats(): Stats {
  const s = readJson<Partial<Stats>>(STATS_KEY) ?? {};
  const out = emptyStats();
  for (const k of Object.keys(out) as Array<keyof Stats>) {
    const v = s[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = Math.floor(v);
  }
  return out;
}

function localSave(): SaveData {
  return { campaign: [...completedMissions()].sort(), stats: localStats() };
}

function applyLocal(d: SaveData): void {
  replaceCompleted(d.campaign);
  writeJson(STATS_KEY, d.stats);
}

/**
 * Two saves made apart (another device, or play while signed out) are
 * combined: every mission finished anywhere counts, and each stat keeps the
 * higher of the two. Nothing the player earned is ever lost.
 */
export function mergeSaves(a: SaveData, b: SaveData): SaveData {
  const stats = emptyStats();
  for (const k of Object.keys(stats) as Array<keyof Stats>) stats[k] = Math.max(a.stats[k] ?? 0, b.stats[k] ?? 0);
  return { campaign: [...new Set([...a.campaign, ...b.campaign])].sort(), stats };
}

function parseSave(raw: string | null | undefined): SaveData | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<SaveData>;
    const campaign = Array.isArray(d.campaign) ? d.campaign.filter((x): x is string => typeof x === 'string') : [];
    const stats = emptyStats();
    const s = (d.stats ?? {}) as Partial<Stats>;
    for (const k of Object.keys(stats) as Array<keyof Stats>) {
      const v = s[k];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) stats[k] = Math.floor(v);
    }
    return { campaign, stats };
  } catch {
    return null;
  }
}

// -- network ---------------------------------------------------------------------

async function call<T>(path: string, body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${SERVER}/acct/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AccountFailure('offline');
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // Fall through with the status code.
  }
  if (!res.ok || typeof json.error === 'string') {
    const e = (json.error as AccountError | undefined) ?? (res.status === 429 ? 'slow_down' : 'server');
    throw new AccountFailure(e);
  }
  return json as T;
}

/**
 * Stretches the password into a 256-bit key. The username (lower-cased) is
 * the salt, so the same password gives different keys for different players.
 */
async function stretch(name: string, password: string): Promise<string> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`ashfall:${name.toLowerCase()}`), iterations: 150_000 },
    base,
    256,
  );
  return [...new Uint8Array(bits)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// -- the account ---------------------------------------------------------------

type Listener = () => void;

class AccountStore {
  private session: Session | null = readJson<Session>(SESSION_KEY);
  private listeners = new Set<Listener>();
  /** Last sync outcome, for the panel: 'saved', 'saving', or an error. */
  syncState: 'idle' | 'saving' | 'saved' | 'offline' = 'idle';
  private pushTimer: ReturnType<typeof setTimeout> | null = null;

  get name(): string | null {
    return this.session?.name ?? null;
  }

  get signedIn(): boolean {
    return this.session !== null;
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  private setSession(s: Session | null): void {
    this.session = s;
    this.syncState = 'idle';
    writeJson(SESSION_KEY, s);
    this.changed();
  }

  /** Creates an account. Returns the one-time recovery code to show. */
  async register(name: string, password: string): Promise<string> {
    const key = await stretch(name, password);
    const r = await call<{ name: string; token: string; code: string }>('register', { name, key });
    this.setSession({ name: r.name, token: r.token, rev: 0 });
    await this.sync();
    return r.code;
  }

  async login(name: string, password: string): Promise<void> {
    const key = await stretch(name, password);
    const r = await call<{ name: string; token: string }>('login', { name, key });
    this.setSession({ name: r.name, token: r.token, rev: -1 });
    await this.sync();
  }

  /** Forgotten password: recovery code plus a new password. Returns a new code. */
  async reset(name: string, code: string, password: string): Promise<string> {
    const key = await stretch(name, password);
    const r = await call<{ name: string; token: string; code: string }>('reset', { name, code, key });
    this.setSession({ name: r.name, token: r.token, rev: -1 });
    await this.sync();
    return r.code;
  }

  async logout(): Promise<void> {
    const s = this.session;
    this.setSession(null);
    if (s) await call('logout', { name: s.name, token: s.token }).catch(() => {});
  }

  /** Deletes the account on the server. This browser keeps its own copy. */
  async deleteAccount(): Promise<void> {
    const s = this.session;
    if (!s) return;
    await call('delete', { name: s.name, token: s.token });
    this.setSession(null);
  }

  /**
   * Brings the server save and this browser's save together: fetch, merge,
   * write both sides. Safe to call any time; does nothing signed out.
   */
  async sync(): Promise<void> {
    const s = this.session;
    if (!s) return;
    this.syncState = 'saving';
    this.changed();
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const remote = await call<{ rev: number; data: string | null }>('load', { name: s.name, token: s.token });
        const merged = mergeSaves(localSave(), parseSave(remote.data) ?? { campaign: [], stats: emptyStats() });
        applyLocal(merged);
        const r = await call<{ rev?: number; conflict?: boolean }>('save', {
          name: s.name,
          token: s.token,
          rev: remote.rev,
          data: JSON.stringify(merged),
        });
        if (!r.conflict && typeof r.rev === 'number') {
          s.rev = r.rev;
          writeJson(SESSION_KEY, s);
          this.syncState = 'saved';
          this.changed();
          return;
        }
        // Another device saved in between: go round again with its copy.
      }
      this.syncState = 'offline';
    } catch (err) {
      if (err instanceof AccountFailure && err.reason === 'session') this.setSession(null);
      this.syncState = 'offline';
    }
    this.changed();
  }

  /** Saves soon, coalescing bursts of changes into one request. */
  saveSoon(): void {
    if (!this.session) return;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.sync();
    }, 1500);
  }
}

export const account = new AccountStore();

/** Counts a finished match, locally and (signed in) on the account. */
export function recordResult(won: boolean, online: boolean): void {
  const s = localStats();
  s.games++;
  if (won) s.wins++;
  else s.losses++;
  if (online) {
    s.onlineGames++;
    if (won) s.onlineWins++;
  }
  writeJson(STATS_KEY, s);
  account.saveSoon();
}
