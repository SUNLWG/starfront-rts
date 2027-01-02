/**
 * Room codes: the easy way into a multiplayer match.
 *
 * A host opens a room under a short code; guests type the code (or open an
 * invite link) and the two sides swap their WebRTC handshake through a tiny
 * relay (server/ in this repo, a Cloudflare Worker). Once the data channel
 * opens, the relay is out of the picture: all game traffic goes directly
 * between the browsers, exactly as with the manual copy-paste codes, which
 * stay available as a fallback when the relay cannot be reached.
 */

/** Where the relay lives. A build can point elsewhere with VITE_ROOM_SERVER. */
export const ROOM_SERVER: string =
  (import.meta.env.VITE_ROOM_SERVER as string | undefined) ?? 'wss://ashfall-rooms.sunhyungpak.workers.dev';

/** No I, L, O, 0 or 1: nothing that reads two ways on a phone screen. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

export function makeRoomCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/**
 * Cleans up what a player typed (case, spaces and dashes don't matter).
 * Returns null when it cannot be a code.
 */
export function normalizeRoomCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z2-9]{4,8}$/.test(s) ? s : null;
}

/** The link a host shares: opening it lands straight in the join screen. */
export function inviteLink(code: string): string {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('join', code);
  return u.toString();
}

/** A code from ?join=CODE in the page address, if there is one. */
export function codeFromAddress(): string | null {
  const raw = new URLSearchParams(location.search).get('join');
  return raw ? normalizeRoomCode(raw) : null;
}

/** What a listed room shows to strangers. */
export interface OpenGameInfo {
  name: string;
  free: number;
  map: string;
  v: string;
}

/** One room on the open-games board. `since` is when it was first listed. */
export interface OpenGame extends OpenGameInfo {
  code: string;
  since: number;
}

/** The open-games board, oldest first. Throws when the server can't be reached. */
export async function fetchOpenGames(server = ROOM_SERVER, timeoutMs = 6000): Promise<OpenGame[]> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${server.replace(/^ws/, 'http')}/lobby`, { signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`lobby ${res.status}`);
    const body = (await res.json()) as { games?: unknown };
    return Array.isArray(body.games) ? body.games.filter(isOpenGame) : [];
  } finally {
    clearTimeout(timer);
  }
}

function isOpenGame(g: unknown): g is OpenGame {
  if (!g || typeof g !== 'object') return false;
  const o = g as Record<string, unknown>;
  return (
    typeof o.code === 'string' &&
    normalizeRoomCode(o.code) === o.code &&
    typeof o.free === 'number' &&
    typeof o.name === 'string' &&
    typeof o.map === 'string' &&
    typeof o.v === 'string'
  );
}

export type RoomRefusal = 'taken' | 'nohost' | 'full' | 'unreachable';

export class RoomError extends Error {
  constructor(readonly reason: RoomRefusal) {
    super(reason);
  }
}

type FromServer =
  | { t: 'open'; id?: string }
  | { t: 'joined'; id: string }
  | { t: 'left'; id: string }
  | { t: 'msg'; from?: string; data: unknown }
  | { t: 'closed' }
  | { t: 'taken' }
  | { t: 'full' }
  | { t: 'nohost' }
  | { t: 'pong' };

/** One player's connection to the relay, for one room. */
export class RoomLink {
  /** Host only: a guest arrived or left. */
  onJoined: ((id: string) => void) | null = null;
  onLeft: ((id: string) => void) | null = null;
  /** `from` is the guest id on the host side, undefined on a guest. */
  onMessage: ((data: unknown, from?: string) => void) | null = null;
  /** The relay connection ended (the host left, or the network dropped). */
  onClosed: (() => void) | null = null;

  private closedByUs = false;
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  private constructor(private ws: WebSocket) {}

  /** Connects to a room; resolves once the relay lets this player in. */
  static open(code: string, role: 'host' | 'guest', server = ROOM_SERVER): Promise<RoomLink> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(`${server}/room/${code}?as=${role}`);
      } catch {
        reject(new RoomError('unreachable'));
        return;
      }
      const link = new RoomLink(ws);
      let settled = false;
      const fail = (reason: RoomRefusal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // Already closing.
        }
        reject(new RoomError(reason));
      };
      const timer = setTimeout(() => fail('unreachable'), 8000);
      ws.onerror = () => fail('unreachable');
      ws.onclose = () => {
        if (!settled) fail('unreachable');
        else link.ended();
      };
      ws.onmessage = (ev) => {
        let msg: FromServer;
        try {
          msg = JSON.parse(String(ev.data)) as FromServer;
        } catch {
          return;
        }
        if (!settled) {
          if (msg.t === 'open') {
            settled = true;
            clearTimeout(timer);
            link.startHeartbeat();
            resolve(link);
          } else if (msg.t === 'taken' || msg.t === 'full' || msg.t === 'nohost') {
            fail(msg.t);
          }
          return;
        }
        link.dispatch(msg);
      };
    });
  }

  private dispatch(msg: FromServer): void {
    if (msg.t === 'joined') this.onJoined?.(msg.id);
    else if (msg.t === 'left') this.onLeft?.(msg.id);
    else if (msg.t === 'msg') this.onMessage?.(msg.data, msg.from);
    else if (msg.t === 'closed') this.ended();
  }

  private startHeartbeat(): void {
    // Some networks drop a quiet WebSocket after a minute or so.
    this.heartbeat = setInterval(() => this.raw({ t: 'ping' }), 25_000);
  }

  private ended(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (this.closedByUs) return;
    this.closedByUs = true;
    this.onClosed?.();
  }

  private raw(msg: unknown): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /**
   * Host: show this room on the public open-games board (Quick match), or
   * take it off with null. Only what is passed here is shown.
   */
  announce(info: OpenGameInfo | null): void {
    this.raw(info ? { t: 'public', on: true, ...info } : { t: 'public', on: false });
  }

  /** Host: `to` is the guest id. Guest: leave it out, it always goes to the host. */
  send(data: unknown, to?: string): void {
    this.raw(to === undefined ? { t: 'msg', data } : { t: 'msg', to, data });
  }

  close(): void {
    this.closedByUs = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    try {
      this.ws.close();
    } catch {
      // Already closed.
    }
  }
}
