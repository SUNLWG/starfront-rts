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

/**
 * How a client exchanges lockstep traffic with the rest of the match.
 *
 * Deliberately small: input frames and checksums are the only things that
 * cross the wire. No world state is ever sent — if it were, this would stop
 * being lockstep and start being a netcode problem an order of magnitude
 * harder.
 */
export interface MatchTransport {
  onFrame: ((f: InputFrame) => void) | null;
  onChecksum: ((tick: number, pid: PlayerId, sum: number) => void) | null;
  onDrop: ((pid: PlayerId) => void) | null;
  sendFrame(f: InputFrame): void;
  broadcastChecksum(tick: number, sum: number): void;
  close(): void;
}

type Wire =
  | { t: 'f'; tick: number; pid: PlayerId; cmds: unknown[] }
  | { t: 'c'; tick: number; pid: PlayerId; sum: number };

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
  onDrop: ((pid: PlayerId) => void) | null = null;

  /** Guest connections by the player slot each one drives. */
  private peers = new Map<PlayerId, PeerConnection>();

  constructor(private localPid: PlayerId) {}

  /** Registers a connected guest and starts relaying for it. */
  addGuest(pid: PlayerId, peer: PeerConnection): void {
    this.peers.set(pid, peer);
    peer.onMessage = (data) => this.handle(pid, data);
    peer.onDisconnected = () => {
      this.peers.delete(pid);
      this.onDrop?.(pid);
    };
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
      const frame: InputFrame = { tick: msg.tick, pid: fromPid, cmds: cleanCommands(msg.cmds) as never[] };
      this.onFrame?.(frame);
      this.relay(fromPid, JSON.stringify({ ...msg, pid: fromPid }));
    } else if (msg.t === 'c') {
      this.onChecksum?.(msg.tick, fromPid, msg.sum);
      this.relay(fromPid, JSON.stringify({ ...msg, pid: fromPid }));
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
    const payload = JSON.stringify({ t: 'f', tick: f.tick, pid: this.localPid, cmds: f.cmds });
    for (const peer of this.peers.values()) peer.send(payload);
  }

  broadcastChecksum(tick: number, sum: number): void {
    const payload = JSON.stringify({ t: 'c', tick, pid: this.localPid, sum });
    for (const peer of this.peers.values()) peer.send(payload);
  }

  close(): void {
    for (const peer of this.peers.values()) peer.close();
    this.peers.clear();
  }
}

/** Guest side: one connection, to the host, which relays onward. */
export class GuestTransport implements MatchTransport {
  onFrame: ((f: InputFrame) => void) | null = null;
  onChecksum: ((tick: number, pid: PlayerId, sum: number) => void) | null = null;
  onDrop: ((pid: PlayerId) => void) | null = null;

  constructor(
    private peer: PeerConnection,
    private localPid: PlayerId,
    private hostPid: PlayerId,
  ) {
    peer.onMessage = (data) => this.handle(data);
    peer.onDisconnected = () => this.onDrop?.(this.hostPid);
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
      this.onFrame?.({ tick: msg.tick, pid: msg.pid, cmds: cleanCommands(msg.cmds) as never[] });
    } else if (msg.t === 'c') {
      this.onChecksum?.(msg.tick, msg.pid, msg.sum);
    }
  }

  sendFrame(f: InputFrame): void {
    this.peer.send(JSON.stringify({ t: 'f', tick: f.tick, pid: this.localPid, cmds: f.cmds }));
  }

  broadcastChecksum(tick: number, sum: number): void {
    this.peer.send(JSON.stringify({ t: 'c', tick, pid: this.localPid, sum }));
  }

  close(): void {
    this.peer.close();
  }
}
