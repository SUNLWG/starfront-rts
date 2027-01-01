import type { InputFrame } from './lockstep';
import type { PeerConnection } from './peer';
import type { PlayerId } from '../sim/types';
import { isValidCommand } from '../sim/commands';
import type { GameCommand } from '../sim/commands';

/**
 * Commands from the wire, minus anything malformed. Every client filters the
 * same relayed payload the same way, so a bad or version-mismatched command is
 * dropped everywhere instead of throwing inside one client's tick loop.
 */
function cleanCommands(raw: unknown): GameCommand[] {
  return Array.isArray(raw) ? raw.filter(isValidCommand) : [];
}

function validTick(t: unknown): t is number {
  return typeof t === 'number' && Number.isInteger(t) && t >= 0;
}

/** The optional gap start of a frame, kept only when it makes sense. */
function validFrom(from: unknown, tick: number): number | undefined {
  return validTick(from) && from < tick ? from : undefined;
}

/** How often each link is timed. */
const PING_MS = 500;

/**
 * Round-trip estimate for one link: the second-slowest of the last 16 pings
 * (8 seconds). Slow pings that keep coming raise it, so a jittery link keeps
 * its margin, but a single hitch (a long frame while the match loads, a
 * garbage-collection pause) is ignored and forgotten within seconds.
 */
class RttMeter {
  private samples: number[] = [];

  sample(ms: number): void {
    if (!(ms >= 0) || ms > 10_000) return;
    this.samples.push(ms);
    if (this.samples.length > 16) this.samples.shift();
  }

  /** 0 until enough replies have arrived to judge. */
  get estimate(): number {
    if (this.samples.length < 3) return 0;
    const sorted = [...this.samples].sort((a, b) => b - a);
    return sorted[1];
  }
}

/**
 * How a client exchanges lockstep traffic with the rest of the match.
 *
 * Deliberately small: input frames and checksums are the only game traffic
 * that crosses the wire, plus pings that time the links. No world state is
 * ever sent — if it were, this would stop being lockstep and start being a
 * netcode problem an order of magnitude harder.
 */
export interface MatchTransport {
  onFrame: ((f: InputFrame) => void) | null;
  onChecksum: ((tick: number, pid: PlayerId, sum: number) => void) | null;
  /** `afterTick`: the last tick the player still counts for (-1: none). */
  onDrop: ((pid: PlayerId, afterTick: number) => void) | null;
  sendFrame(f: InputFrame): void;
  broadcastChecksum(tick: number, sum: number): void;
  /**
   * Worst round trip in the match, in ms (0 while still unknown). Frames
   * between two guests go through the host, so their one-way time is half of
   * one guest's round trip plus half of the other's — never more than this.
   */
  readonly latencyMs: number;
  close(): void;
}

type Wire =
  | { t: 'f'; tick: number; pid: PlayerId; cmds: unknown[]; from?: number }
  | { t: 'c'; tick: number; pid: PlayerId; sum: number }
  | { t: 'd'; pid: PlayerId; after: number }
  /** Ping and its echo, timed by the sender's own clock. */
  | { t: 'p'; s: number }
  | { t: 'q'; s: number }
  /** The host's worst round trip, shared so every client sizes its delay alike. */
  | { t: 'r'; ms: number };

function frameWire(f: InputFrame, pid: PlayerId): string {
  const msg: Wire = { t: 'f', tick: f.tick, pid, cmds: f.cmds };
  if (f.from !== undefined) msg.from = f.from;
  return JSON.stringify(msg);
}

/**
 * Host side of a star topology: every guest holds one connection to the host,
 * and the host repeats each message to everyone else.
 *
 * A full mesh would be the obvious alternative and needs no relay, but with
 * manual copy-paste signalling it costs n(n-1)/2 handshakes — 28 of them at
 * eight players, against 7 here. The cost is that the host's latency is added
 * to every guest-to-guest hop, and that losing the host ends the match.
 */
export class HostTransport implements MatchTransport {
  onFrame: ((f: InputFrame) => void) | null = null;
  onChecksum: ((tick: number, pid: PlayerId, sum: number) => void) | null = null;
  onDrop: ((pid: PlayerId, afterTick: number) => void) | null = null;

  /** Guest connections by the player slot each one drives. */
  private peers = new Map<PlayerId, PeerConnection>();
  /** Highest frame tick relayed for each guest: the cut tick if it drops. */
  private lastTick = new Map<PlayerId, number>();
  private rtt = new Map<PlayerId, RttMeter>();
  private pinger: ReturnType<typeof setInterval>;

  constructor(private localPid: PlayerId) {
    this.pinger = setInterval(() => this.ping(), PING_MS);
  }

  get latencyMs(): number {
    let worst = 0;
    for (const m of this.rtt.values()) worst = Math.max(worst, m.estimate);
    return worst;
  }

  /** Registers a connected guest and starts relaying for it. */
  addGuest(pid: PlayerId, peer: PeerConnection): void {
    this.peers.set(pid, peer);
    this.rtt.set(pid, new RttMeter());
    peer.onMessage = (data) => this.handle(pid, data);
    peer.onDisconnected = () => {
      this.peers.delete(pid);
      this.rtt.delete(pid);
      // Everyone stops waiting for this player after the last tick the host
      // relayed for them. The notice follows those frames on the same ordered
      // channel, so every guest holds them before it applies the cut.
      const after = this.lastTick.get(pid) ?? -1;
      this.relay(pid, JSON.stringify({ t: 'd', pid, after }));
      this.onDrop?.(pid, after);
    };
  }

  private ping(): void {
    const s = performance.now();
    const ping = JSON.stringify({ t: 'p', s });
    const hint = JSON.stringify({ t: 'r', ms: Math.round(this.latencyMs) });
    for (const peer of this.peers.values()) {
      peer.send(ping);
      peer.send(hint);
    }
  }

  private handle(fromPid: PlayerId, data: string): void {
    let msg: Wire;
    try {
      msg = JSON.parse(data) as Wire;
    } catch {
      return; // A malformed frame is dropped, never allowed to throw mid-tick.
    }
    // The sender's identity comes from the connection it arrived on, not from
    // the payload, so a guest cannot submit commands as another player.
    if (msg.t === 'f') {
      if (!validTick(msg.tick)) return;
      this.lastTick.set(fromPid, Math.max(this.lastTick.get(fromPid) ?? -1, msg.tick));
      const frame: InputFrame = { tick: msg.tick, pid: fromPid, cmds: cleanCommands(msg.cmds) as never[] };
      const from = validFrom(msg.from, msg.tick);
      if (from !== undefined) frame.from = from;
      this.onFrame?.(frame);
      this.relay(fromPid, frameWire(frame, fromPid));
    } else if (msg.t === 'c') {
      this.onChecksum?.(msg.tick, fromPid, msg.sum);
      this.relay(fromPid, JSON.stringify({ ...msg, pid: fromPid }));
    } else if (msg.t === 'p') {
      this.peers.get(fromPid)?.send(JSON.stringify({ t: 'q', s: msg.s }));
    } else if (msg.t === 'q' && typeof msg.s === 'number') {
      this.rtt.get(fromPid)?.sample(performance.now() - msg.s);
    }
  }

  /** Repeats a message to every guest except the one it came from. */
  private relay(except: PlayerId, payload: string): void {
    for (const [pid, peer] of this.peers) {
      if (pid === except) continue;
      peer.send(payload);
    }
  }

  sendFrame(f: InputFrame): void {
    const payload = frameWire(f, this.localPid);
    for (const peer of this.peers.values()) peer.send(payload);
  }

  broadcastChecksum(tick: number, sum: number): void {
    const payload = JSON.stringify({ t: 'c', tick, pid: this.localPid, sum });
    for (const peer of this.peers.values()) peer.send(payload);
  }

  close(): void {
    clearInterval(this.pinger);
    for (const peer of this.peers.values()) peer.close();
    this.peers.clear();
  }
}

/** Guest side: one connection, to the host, which relays onward. */
export class GuestTransport implements MatchTransport {
  onFrame: ((f: InputFrame) => void) | null = null;
  onChecksum: ((tick: number, pid: PlayerId, sum: number) => void) | null = null;
  onDrop: ((pid: PlayerId, afterTick: number) => void) | null = null;

  private own = new RttMeter();
  /** The host's worst link, which covers guest-to-guest paths too. */
  private hostWorst = 0;
  private pinger: ReturnType<typeof setInterval>;

  constructor(
    private peer: PeerConnection,
    private localPid: PlayerId,
    private hostPid: PlayerId,
  ) {
    peer.onMessage = (data) => this.handle(data);
    peer.onDisconnected = () => this.onDrop?.(this.hostPid, -1);
    this.pinger = setInterval(
      () => this.peer.send(JSON.stringify({ t: 'p', s: performance.now() })),
      PING_MS,
    );
  }

  get latencyMs(): number {
    return Math.max(this.own.estimate, this.hostWorst);
  }

  private handle(data: string): void {
    let msg: Wire;
    try {
      msg = JSON.parse(data) as Wire;
    } catch {
      return;
    }
    if (msg.t === 'f') {
      if (!validTick(msg.tick)) return;
      const frame: InputFrame = { tick: msg.tick, pid: msg.pid, cmds: cleanCommands(msg.cmds) as never[] };
      const from = validFrom(msg.from, msg.tick);
      if (from !== undefined) frame.from = from;
      this.onFrame?.(frame);
    } else if (msg.t === 'c') {
      this.onChecksum?.(msg.tick, msg.pid, msg.sum);
    } else if (msg.t === 'd' && typeof msg.after === 'number') {
      this.onDrop?.(msg.pid, msg.after);
    } else if (msg.t === 'p') {
      this.peer.send(JSON.stringify({ t: 'q', s: msg.s }));
    } else if (msg.t === 'q' && typeof msg.s === 'number') {
      this.own.sample(performance.now() - msg.s);
    } else if (msg.t === 'r' && typeof msg.ms === 'number' && msg.ms >= 0) {
      this.hostWorst = Math.min(10_000, msg.ms);
    }
  }

  sendFrame(f: InputFrame): void {
    this.peer.send(frameWire(f, this.localPid));
  }

  broadcastChecksum(tick: number, sum: number): void {
    this.peer.send(JSON.stringify({ t: 'c', tick, pid: this.localPid, sum }));
  }

  close(): void {
    clearInterval(this.pinger);
    this.peer.close();
  }
}
