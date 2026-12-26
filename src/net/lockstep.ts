import type { GameCommand } from '../sim/commands';
import type { PlayerId } from '../sim/types';

/**
 * Lockstep coordinator for deterministic multiplayer.
 *
 * Nobody sends world state. Every client runs the same simulation and
 * exchanges only the commands players issue, so a tick can advance once every
 * human's input for that tick has arrived. Local commands are stamped BUFFER
 * ticks into the future, which is what gives the network time to deliver them
 * before anyone needs them.
 *
 * At 30 Hz with BUFFER = 4 that is ~133 ms of latency absorbed before anyone
 * stalls. AI players are not represented here at all: every client runs the
 * same AI code over the same world state, so their decisions are reproduced
 * rather than transmitted.
 */
export const NET_BUFFER = 4;

export interface InputFrame {
  tick: number;
  pid: PlayerId;
  cmds: GameCommand[];
}

/** What a tick's worth of input looks like once every player has reported. */
export interface TickInput {
  pid: PlayerId;
  cmds: GameCommand[];
}

export class LockstepNet {
  readonly localPid: PlayerId;
  /** Every human-controlled slot, including this one, ascending. */
  readonly humanPids: PlayerId[];
  /** Ticks of input delay. Zero in single player, where there is no wire. */
  readonly buffer: number;

  private pending: GameCommand[] = [];
  /** Highest tick already sealed, so a retried tick cannot re-commit. */
  private lastCommitted = -1;
  /** Highest tick already simulated, so late frames can be discarded. */
  private lastDrained = -1;
  /** frames[tick][pid] = that player's commands for that tick. */
  private frames = new Map<number, Map<PlayerId, GameCommand[]>>();
  /**
   * Players who have dropped, with the last tick they still count for. Every
   * client gets the same cut tick, so they all stop waiting at the same point.
   */
  private readonly dropped = new Map<PlayerId, number>();

  constructor(localPid: PlayerId, humanPids: PlayerId[], buffer = NET_BUFFER) {
    this.localPid = localPid;
    this.humanPids = [...humanPids].sort((a, b) => a - b);
    this.buffer = buffer;

    // Seed the opening ticks as empty for everyone.
    //
    // Input is stamped `buffer` ticks ahead, so the very first commit targets
    // tick `buffer` and nobody ever sends a frame for ticks 0..buffer-1 — no
    // player could have issued a command before the match began. Without this
    // the match deadlocks on tick 0 waiting for input that will never exist.
    for (let t = 0; t < buffer; t++) {
      for (const pid of this.humanPids) this.store(t, pid, []);
    }
  }

  /** True when this client is the only human — no waiting, no buffering. */
  get isSolo(): boolean {
    return this.humanPids.length <= 1;
  }

  /** Queues a local command for the next tick commit. */
  submit(cmd: GameCommand): void {
    this.pending.push(cmd);
  }

  /**
   * Seals this client's input for `currentTick + buffer` and returns the frame
   * to broadcast, or null if this tick was already sealed. Call once per tick
   * attempt, even with nothing to send — an empty frame is how the other
   * clients learn they may advance.
   *
   * The already-sealed guard matters more than it looks. While waiting on a
   * slow peer the game loop retries the same tick every animation frame, so
   * without it commit() would run repeatedly for one tick: each call empties
   * `pending`, and store() keeps only the first frame per (tick, player) — so
   * every command the player issued during the stall would be collected and
   * then thrown away. Clicks would simply vanish whenever the network hiccuped.
   */
  commit(currentTick: number): InputFrame | null {
    if (currentTick <= this.lastCommitted) return null;
    this.lastCommitted = currentTick;
    const tick = currentTick + this.buffer;
    const cmds = this.pending;
    this.pending = [];
    this.store(tick, this.localPid, cmds);
    return { tick, pid: this.localPid, cmds };
  }

  /**
   * Records a frame that arrived from another client.
   *
   * Frames for ticks already simulated are dropped. They can never be applied
   * — the tick is gone — and keeping them would leak a map entry per late or
   * duplicated frame for the whole match.
   */
  receive(frame: InputFrame): void {
    if (frame.pid === this.localPid) return;
    if (frame.tick <= this.lastDrained) return;
    this.store(frame.tick, frame.pid, frame.cmds);
  }

  private store(tick: number, pid: PlayerId, cmds: GameCommand[]): void {
    let byPid = this.frames.get(tick);
    if (!byPid) {
      byPid = new Map();
      this.frames.set(tick, byPid);
    }
    // First frame wins. A duplicate for the same (tick, pid) would otherwise
    // let a resend change history after the fact.
    if (!byPid.has(pid)) byPid.set(pid, cmds);
  }

  /** A player who has disconnected no longer blocks the simulation. */
  drop(pid: PlayerId, afterTick = -1): void {
    this.dropped.set(pid, afterTick);
  }

  private isDropped(pid: PlayerId, tick: number): boolean {
    const after = this.dropped.get(pid);
    return after !== undefined && tick > after;
  }

  /** Whether every player still in the match has reported for `tick`. */
  canAdvance(tick: number): boolean {
    const byPid = this.frames.get(tick);
    for (const pid of this.humanPids) {
      if (this.isDropped(pid, tick)) continue;
      if (!byPid?.has(pid)) return false;
    }
    return true;
  }

  /** Which players are holding the simulation up — for the stall notice. */
  waitingOn(tick: number): PlayerId[] {
    const byPid = this.frames.get(tick);
    return this.humanPids.filter((p) => !this.isDropped(p, tick) && !byPid?.has(p));
  }

  /**
   * Takes the input for `tick`, ordered by player id.
   *
   * The ordering is the whole point: two commands landing on the same tick
   * must be applied in the same sequence everywhere, or the two worlds drift
   * apart. Player id is stable and known to all clients, so it is the tiebreak.
   */
  drain(tick: number): TickInput[] {
    const byPid = this.frames.get(tick);
    this.frames.delete(tick);
    if (tick > this.lastDrained) this.lastDrained = tick;
    if (!byPid) return [];
    const out: TickInput[] = [];
    for (const pid of this.humanPids) {
      const cmds = byPid.get(pid);
      if (cmds && cmds.length > 0) out.push({ pid, cmds });
    }
    return out;
  }

  /** Frames held for ticks already simulated — a leak check for long matches. */
  get bufferedTicks(): number {
    return this.frames.size;
  }
}
