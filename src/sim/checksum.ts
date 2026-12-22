import { EKind } from './types';
import type { World } from './world';

/**
 * How often clients compare world hashes. Cheap enough to run often, rare
 * enough that the comparison traffic is negligible.
 */
export const CHECKSUM_INTERVAL = 30;

/**
 * A 32-bit fingerprint of everything the simulation is allowed to depend on.
 *
 * Lockstep has no authoritative server: each client simulates independently
 * and trusts that identical inputs produce identical worlds. When that breaks,
 * nothing complains — the games just quietly diverge until the players notice
 * they are seeing different battles. This turns that into a detectable event.
 *
 * Only deterministic simulation state goes in. Effects, sound cues and notices
 * are deliberately excluded: they are presentation, and some are trimmed by
 * budgets that depend on nothing meaningful.
 */
/**
 * Collects each client's hash for a tick and reports the first disagreement.
 *
 * Hashes arrive out of order and at different wall-clock times, so entries are
 * kept per tick until they can be compared, then discarded.
 */
export class ChecksumLedger {
  private byTick = new Map<number, Map<number, number>>();
  private desynced = false;
  /** Tick where the two worlds first disagreed, or -1. */
  firstBadTick = -1;

  record(tick: number, pid: number, sum: number): { desynced: boolean } {
    let m = this.byTick.get(tick);
    if (!m) {
      m = new Map();
      this.byTick.set(tick, m);
    }
    m.set(pid, sum);

    // Any two reports for the same tick are enough to spot a mismatch.
    let first: number | undefined;
    for (const v of m.values()) {
      if (first === undefined) first = v;
      else if (v !== first && !this.desynced) {
        this.desynced = true;
        this.firstBadTick = tick;
      }
    }

    // Keep the map from growing for the whole match.
    if (this.byTick.size > 64) {
      const oldest = Math.min(...this.byTick.keys());
      this.byTick.delete(oldest);
    }
    return { desynced: this.desynced };
  }

  get isDesynced(): boolean {
    return this.desynced;
  }
}

export function worldChecksum(w: World): number {
  // FNV-1a over a stream of integers.
  let h = 0x811c9dc5;
  const mix = (n: number): void => {
    h ^= n | 0;
    h = Math.imul(h, 0x01000193);
  };

  mix(w.tick);
  mix(w.winner);
  mix(w.winnerTeam);

  for (const pid of w.playerIds) {
    const p = w.players[pid];
    mix(pid);
    mix(p.scrap);
    mix(p.lumen);
    mix(p.supplyUsed);
    mix(p.supplyCap);
    mix(p.techWeapon);
    mix(p.techArmor);
    mix(p.defeated ? 1 : 0);
  }

  // w.entities keeps a stable order: entities are appended on spawn and
  // compact() preserves relative order, so this needs no sort.
  for (const e of w.entities) {
    if (!e.alive) continue;
    mix(e.id);
    mix(e.owner);
    mix(e.kind);
    mix(e.hp);
    // Positions are quantised to 1/16 of a world unit. Exact float bits would
    // flag drift far below anything that can affect the game, and the point is
    // to catch real divergence, not rounding noise in trig.
    mix(Math.round(e.x * 16));
    mix(Math.round(e.y * 16));
    if (e.kind === EKind.Unit) {
      mix(e.order.kind.length);
      mix(e.order.targetId);
      mix(e.cargo);
    } else if (e.kind === EKind.Building) {
      mix(e.queue.length);
      mix(Math.round(e.buildProgress * 1000));
    } else {
      mix(e.amount);
    }
  }

  // Terrain never changes, but blocked tiles do — and a disagreement there
  // changes pathfinding for every unit on the map.
  const blocked = w.grid.blocked;
  for (let i = 0; i < blocked.length; i++) {
    if (blocked[i]) mix(i);
  }

  return h >>> 0;
}
