import type { AiDifficulty } from './ai';
import { buildingDef } from './defs';
import type { MapType } from './mapgen';
import { EKind, TICK_RATE } from './types';
import type { FactionId, PlayerId } from './types';
import type { World } from './world';

/**
 * What a mission asks of the player.
 *
 * Skirmish has exactly one win condition — be the last team standing — which
 * makes every match the same shape. Objectives are what let a campaign teach
 * one idea at a time: survive without attacking, mine under pressure, move a
 * base. The simulation is untouched by these; they are read-only checks run
 * against the world.
 */
export type Objective =
  /** The skirmish rule: eliminate every enemy. */
  | { kind: 'destroyAll'; text: string }
  /** Stay alive for a stretch. Teaches defence without demanding a push. */
  | { kind: 'survive'; text: string; seconds: number }
  /** Own this many completed structures of a type. */
  | { kind: 'build'; text: string; defId: string; count: number }
  /** Mine a cumulative total, so the player must expand rather than turtle. */
  | { kind: 'gather'; text: string; scrap: number }
  /** Finish one specific structure — a decapitation, not a cleanup. */
  | { kind: 'destroyHQ'; text: string };

export interface Mission {
  id: string;
  name: string;
  /** Short line under the name in the mission list. */
  tagline: string;
  faction: FactionId;
  mapType: MapType;
  seed: number;
  /** Briefing paragraphs, shown before launch. */
  briefing: string[];
  objective: Objective;
  enemies: { faction: FactionId; difficulty: AiDifficulty }[];
  /** A head start, where the mission wants the player past the opening. */
  startScrap?: number;
  startLumen?: number;
}

/**
 * Six missions, two per faction, ordered so each one introduces a single new
 * demand: build, then hold, then attack, then expand, then relocate, then all
 * of it at once.
 */
export const CAMPAIGN: Mission[] = [
  {
    id: 'first-light',
    name: 'First Light',
    tagline: 'Raise a working base',
    faction: 'concord',
    mapType: 'ashfall',
    seed: 1001,
    briefing: [
      'The relay fell quiet eleven days ago. Concord command assumes the worst and sends you to find out.',
      'There is nothing hostile within marching distance yet. Use the quiet: put every drone on a scrap field and raise a Forge before anything changes.',
    ],
    objective: { kind: 'build', text: 'Build a Forge and reach 10 drones', defId: 'forge', count: 1 },
    enemies: [{ faction: 'tessellate', difficulty: 'cadet' }],
  },
  {
    id: 'hold-the-line',
    name: 'Hold the Line',
    tagline: 'Survive the counterattack',
    faction: 'concord',
    mapType: 'canyon',
    seed: 1002,
    briefing: [
      'They know you are here now. The gorge has two crossings and you cannot hold both with what you have.',
      'Pick one, wall it with Bulwarks, and keep your Lancers behind them. You do not need to win this — you need to still be standing when the relief column arrives.',
    ],
    objective: { kind: 'survive', text: 'Survive for four minutes', seconds: 240 },
    enemies: [{ faction: 'tessellate', difficulty: 'veteran' }],
    startScrap: 600,
  },
  {
    id: 'the-lattice-wakes',
    name: 'The Lattice Wakes',
    tagline: 'Break the Concord foothold',
    faction: 'tessellate',
    mapType: 'ashfall',
    seed: 1003,
    briefing: [
      'The lattice remembers this valley from before there was anything here to remember it.',
      'Concord has planted a Depot on the archive. Shards outrange their Lancers — do not let the fight close. Break the Depot and the rest will leave on their own.',
    ],
    objective: { kind: 'destroyHQ', text: 'Destroy the Concord Depot' },
    enemies: [{ faction: 'concord', difficulty: 'veteran' }],
    startScrap: 500,
  },
  {
    id: 'shardfall',
    name: 'Shardfall',
    tagline: 'Mine the contested seam',
    faction: 'tessellate',
    mapType: 'archipelago',
    seed: 1004,
    briefing: [
      'The richest seam on the shelf sits on an island nobody can hold for long.',
      'You are not here to win the ground, only to strip it. Expand onto the bridges, keep the motes working, and leave when the quota is met.',
    ],
    objective: { kind: 'gather', text: 'Mine 2,000 scrap', scrap: 2000 },
    enemies: [{ faction: 'concord', difficulty: 'veteran' }],
  },
  {
    id: 'nothing-is-home',
    name: 'Nothing Is Home',
    tagline: 'Walk the Caravan to open ground',
    faction: 'wayfarer',
    mapType: 'fortress',
    seed: 1005,
    briefing: [
      'The seam under your wheels is finished. It has been finished for a week and everyone has been pretending otherwise.',
      'Pack the Caravan and walk it. Press P to fold up, right-click where you want to stand, and press P again to anchor. It trains nothing and feeds nobody while it walks, so do not start the journey with an empty bank.',
    ],
    objective: { kind: 'gather', text: 'Mine 1,500 scrap after relocating', scrap: 1500 },
    enemies: [{ faction: 'concord', difficulty: 'cadet' }],
  },
  {
    id: 'last-ferry',
    name: 'Last Ferry',
    tagline: 'Hold the crossing for everyone still coming',
    faction: 'wayfarer',
    mapType: 'canyon',
    seed: 1006,
    briefing: [
      'An ash storm is closing from the west. Concord wants the relay to guide its evacuation ships out. Tessellate says the relay is the last surviving record of the city underneath it.',
      'You are carrying the power cell, which means for the next few minutes both of them need you alive and neither of them trusts you.',
      'Hold the crossing. Everyone still walking is behind you.',
    ],
    objective: { kind: 'destroyAll', text: 'Outlast both rivals' },
    enemies: [
      { faction: 'concord', difficulty: 'veteran' },
      { faction: 'tessellate', difficulty: 'veteran' },
    ],
    startScrap: 700,
    startLumen: 200,
  },
];

export function missionById(id: string): Mission | undefined {
  return CAMPAIGN.find((m) => m.id === id);
}

export interface ObjectiveState {
  /** Human-readable progress, e.g. "2 / 4 minutes". */
  progress: string;
  complete: boolean;
}

/**
 * Reads the world and reports how the objective is going.
 *
 * Pure and read-only: it never writes to the world, so it cannot affect the
 * simulation or desync a lockstep match.
 */
export function evaluateObjective(
  w: World,
  pid: PlayerId,
  obj: Objective,
  elapsedTicks: number,
): ObjectiveState {
  switch (obj.kind) {
    case 'survive': {
      const need = obj.seconds * TICK_RATE;
      const left = Math.max(0, need - elapsedTicks);
      const mm = Math.floor(left / TICK_RATE / 60);
      const ss = Math.floor((left / TICK_RATE) % 60);
      return {
        progress: `${mm}:${String(ss).padStart(2, '0')} remaining`,
        complete: elapsedTicks >= need,
      };
    }
    case 'build': {
      const have = w.countOwned(pid, obj.defId, false);
      const info = w.players[pid];
      const workers = w.entities.filter(
        (e) => e.alive && e.owner === pid && e.kind === EKind.Unit && w.unitDefOf(e)?.worker,
      ).length;
      void info;
      const structureDone = have >= obj.count;
      const workersDone = workers >= 10;
      return {
        progress: `${buildingDef(obj.defId).name} ${have}/${obj.count} · workers ${workers}/10`,
        complete: structureDone && workersDone,
      };
    }
    case 'gather': {
      const mined = w.players[pid].scrapMined;
      return {
        progress: `${mined.toLocaleString()} / ${obj.scrap.toLocaleString()} scrap`,
        complete: mined >= obj.scrap,
      };
    }
    case 'destroyHQ': {
      let standing = 0;
      for (const e of w.entities) {
        if (!e.alive || e.kind !== EKind.Building) continue;
        if (!w.isHostile(pid, e.owner)) continue;
        if (buildingDef(e.defId).isHQ) standing++;
      }
      return {
        progress: standing === 0 ? 'Destroyed' : `${standing} still standing`,
        complete: standing === 0,
      };
    }
    case 'destroyAll':
    default: {
      const left = w.enemiesOf(pid).length;
      return {
        progress: left === 0 ? 'Clear' : `${left} rival${left === 1 ? '' : 's'} remaining`,
        complete: left === 0,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Progress, kept in the browser
// ---------------------------------------------------------------------------

const SAVE_KEY = 'ashfall.campaign.v1';

/** Mission ids the player has finished. */
export function completedMissions(): Set<string> {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return new Set();
    const list = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    // Private windows and cleared site data both land here; an empty campaign
    // is a fine fallback, and losing progress must never break the menu.
    return new Set();
  }
}

export function markCompleted(id: string): void {
  try {
    const done = completedMissions();
    done.add(id);
    localStorage.setItem(SAVE_KEY, JSON.stringify([...done]));
  } catch {
    /* Progress is a convenience, not a requirement. */
  }
}

export function resetCampaign(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * A mission is available once the one before it is done. The first is always
 * open, and finishing a mission never re-locks a later one.
 */
export function isUnlocked(index: number, done: Set<string>): boolean {
  if (index <= 0) return true;
  return done.has(CAMPAIGN[index - 1].id);
}
