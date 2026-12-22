/**
 * Lockstep coordinator for deterministic RTS multiplayer.
 *
 * Both clients advance tick T only once they have both players' input for T.
 * Local orders are tagged BUFFER ticks ahead so the peer always has them in
 * time. At 30 Hz with BUFFER=4, this allows ~133 ms of round-trip latency
 * before any stall occurs.
 */

export const NET_BUFFER = 4;

export interface NetOrder {
  kind: string;
  [key: string]: unknown;
}

export interface InputFrame {
  tick: number;
  pid: number;
  orders: NetOrder[];
}

export class LockstepNet {
  readonly localPid: number;
  readonly remotePid: number;

  private pendingLocal: NetOrder[] = [];
  /** local frames[futureT] = orders to apply at futureT */
  private localFrames = new Map<number, NetOrder[]>();
  /** remote frames as they arrive */
  private remoteFrames = new Map<number, NetOrder[]>();

  constructor(localPid: number, remotePid: number) {
    this.localPid = localPid;
    this.remotePid = remotePid;
  }

  /** Queue a local order to be committed on the next tick advance. */
  queue(order: NetOrder): void {
    this.pendingLocal.push(order);
  }

  /**
   * Called once per tick (before simulating tick `currentTick`).
   * Commits pending local orders to `currentTick + BUFFER` and returns a
   * frame to send to the peer.
   */
  commitLocalTick(currentTick: number): InputFrame {
    const targetTick = currentTick + NET_BUFFER;
    const orders = [...this.pendingLocal];
    this.pendingLocal = [];
    this.localFrames.set(targetTick, orders);
    return { tick: targetTick, pid: this.localPid, orders };
  }

  /** Store an arriving remote frame. */
  receiveRemote(frame: InputFrame): void {
    this.remoteFrames.set(frame.tick, frame.orders);
  }

  /** Whether we have enough info to simulate tick `t`. */
  canAdvance(t: number): boolean {
    return this.localFrames.has(t) && this.remoteFrames.has(t);
  }

  /** Drain local orders for tick `t`. */
  drainLocal(t: number): NetOrder[] {
    const o = this.localFrames.get(t) ?? [];
    this.localFrames.delete(t);
    return o;
  }

  /** Drain remote orders for tick `t`. */
  drainRemote(t: number): NetOrder[] {
    const o = this.remoteFrames.get(t) ?? [];
    this.remoteFrames.delete(t);
    return o;
  }
}
