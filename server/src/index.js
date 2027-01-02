/**
 * Ashfall room-code relay.
 *
 *   GET /room/<CODE>?as=host   → WebSocket for the player hosting room CODE
 *   GET /room/<CODE>?as=guest  → WebSocket for a player joining it
 *
 * One Durable Object per room. The host's socket receives
 *   {t:'open'} · {t:'joined', id} · {t:'left', id} · {t:'msg', from:id, data}
 * and sends {t:'msg', to:id, data}. A guest receives {t:'open', id} and
 * {t:'msg', data}, sends {t:'msg', data} (always to the host), and gets
 * {t:'closed'} when the host leaves. {t:'taken'}, {t:'full'} and
 * {t:'nohost'} refuse a connection.
 *
 * Only the WebRTC handshake passes through here; once two players are
 * connected the game talks directly between their browsers.
 */
import { DurableObject } from 'cloudflare:workers';
import { account, Player } from './account.js';
export { Player };

/** Pages allowed to use accounts (the game's own sites, and local testing). */
const ORIGINS = ['https://sunlwg.github.io', 'http://localhost:5199', 'http://localhost:5173'];

function replier(origin) {
  const allow = ORIGINS.includes(origin) ? origin : ORIGINS[0];
  return (body, status) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        'content-type': 'application/json',
        'access-control-allow-origin': allow,
        'access-control-allow-methods': 'POST',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '86400',
        vary: 'Origin',
      },
    });
}

const CODE = /^[A-Z2-9]{4,8}$/;
const MAX_GUESTS = 7;
const MAX_MSG = 64 * 1024;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response('ashfall rooms ok', { headers: { 'access-control-allow-origin': '*' } });
    }
    const acct = url.pathname.match(/^\/acct\/([a-z]+)$/);
    if (acct) {
      const origin = req.headers.get('origin') || '';
      const reply = replier(origin);
      if (req.method === 'OPTIONS') return reply({}, 200);
      if (req.method !== 'POST' || !ORIGINS.includes(origin)) return reply({ error: 'not_allowed' }, 403);
      try {
        return await account(acct[1], req, env, reply);
      } catch (e) {
        console.error('acct', acct[1], e && e.message);
        return reply({ error: 'server' }, 500);
      }
    }
    const m = url.pathname.match(/^\/room\/([A-Za-z0-9]+)$/);
    if (!m) return new Response('not found', { status: 404 });
    const code = m[1].toUpperCase();
    if (!CODE.test(code)) return new Response('bad code', { status: 400 });
    if (req.headers.get('upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const role = url.searchParams.get('as') === 'host' ? 'host' : 'guest';
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    return stub.fetch(`https://room/${role}`, req);
  },
};

export class Room extends DurableObject {
  host() {
    return this.ctx.getWebSockets('host')[0] ?? null;
  }

  guests() {
    return this.ctx.getWebSockets('guest');
  }

  guestById(id) {
    return this.guests().find((ws) => ws.deserializeAttachment()?.id === id) ?? null;
  }

  /** Accepts a socket only to say why it cannot stay, then hangs up. */
  refuse(server, client, t, code) {
    this.ctx.acceptWebSocket(server, ['reject']);
    server.send(JSON.stringify({ t }));
    server.close(code, t);
    return new Response(null, { status: 101, webSocket: client });
  }

  async fetch(req) {
    const role = new URL(req.url).pathname.slice(1);
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    if (role === 'host') {
      // Someone already hosts this code: the new host picks another one.
      if (this.host()) return this.refuse(server, client, 'taken', 4001);
      this.ctx.acceptWebSocket(server, ['host']);
      server.send(JSON.stringify({ t: 'open' }));
      return new Response(null, { status: 101, webSocket: client });
    }

    const host = this.host();
    if (!host) return this.refuse(server, client, 'nohost', 4002);
    if (this.guests().length >= MAX_GUESTS) return this.refuse(server, client, 'full', 4002);
    const id = crypto.randomUUID().slice(0, 8);
    this.ctx.acceptWebSocket(server, ['guest']);
    server.serializeAttachment({ id });
    server.send(JSON.stringify({ t: 'open', id }));
    host.send(JSON.stringify({ t: 'joined', id }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg?.t === 'ping') {
      ws.send('{"t":"pong"}');
      return;
    }
    if (msg?.t !== 'msg') return;
    const tags = this.ctx.getTags(ws);
    if (tags.includes('host')) {
      this.guestById(msg.to)?.send(JSON.stringify({ t: 'msg', data: msg.data }));
    } else if (tags.includes('guest')) {
      const id = ws.deserializeAttachment()?.id;
      this.host()?.send(JSON.stringify({ t: 'msg', from: id, data: msg.data }));
    }
  }

  async webSocketClose(ws) {
    this.gone(ws);
  }

  async webSocketError(ws) {
    this.gone(ws);
  }

  gone(ws) {
    const tags = this.ctx.getTags(ws);
    if (tags.includes('host')) {
      for (const g of this.guests()) {
        try {
          g.send('{"t":"closed"}');
          g.close(4003, 'host left');
        } catch {
          // Already gone.
        }
      }
    } else if (tags.includes('guest')) {
      const id = ws.deserializeAttachment()?.id;
      try {
        this.host()?.send(JSON.stringify({ t: 'left', id }));
      } catch {
        // Host already gone.
      }
    }
  }
}
