/**
 * The public board of open games, for Quick match.
 *
 * One Durable Object ('public'). A host who ticks "Let anyone join" is listed
 * under their room code with a name, free seats, map and game version; the
 * host's room heartbeat (every 25 s) keeps the entry fresh, and anything not
 * refreshed for 75 s drops off, so a crashed tab never leaves a ghost game.
 * Only what the host chose to show is stored: no addresses, no accounts.
 */
import { DurableObject } from 'cloudflare:workers';

const STALE_MS = 75_000;
const MAX_LISTED = 200;

export class Lobby extends DurableObject {
  async entries() {
    return (await this.ctx.storage.get('rooms')) || {};
  }

  async set(code, info) {
    const rooms = await this.entries();
    const now = Date.now();
    rooms[code] = { ...info, since: rooms[code]?.since ?? now, at: now };
    const codes = Object.keys(rooms);
    if (codes.length > MAX_LISTED) {
      codes.sort((a, b) => rooms[a].at - rooms[b].at);
      for (const c of codes.slice(0, codes.length - MAX_LISTED)) delete rooms[c];
    }
    await this.ctx.storage.put('rooms', rooms);
  }

  async touch(code) {
    const rooms = await this.entries();
    if (!rooms[code]) return;
    rooms[code].at = Date.now();
    await this.ctx.storage.put('rooms', rooms);
  }

  async remove(code) {
    const rooms = await this.entries();
    if (!rooms[code]) return;
    delete rooms[code];
    await this.ctx.storage.put('rooms', rooms);
  }

  /** Open games with a free seat, oldest first (they have waited longest). */
  async list() {
    const rooms = await this.entries();
    const now = Date.now();
    let dirty = false;
    const out = [];
    for (const [code, r] of Object.entries(rooms)) {
      if (now - r.at > STALE_MS) {
        delete rooms[code];
        dirty = true;
        continue;
      }
      if (r.free > 0) out.push({ code, name: r.name, free: r.free, map: r.map, v: r.v, since: r.since });
    }
    if (dirty) await this.ctx.storage.put('rooms', rooms);
    return out.slice(0, 30);
  }
}
