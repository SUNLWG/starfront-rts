import type { AiDifficulty } from './ai';
import { TILE } from '../engine/grid';
import { buildingDef, unitDef } from './defs';
import type { MapType } from './mapgen';
import type { MatchConfig, Slot } from './match';
import { defaultSlotName, defaultSlots } from './match';
import { EKind, TICK_RATE } from './types';
import type { FactionId, PlayerId } from './types';
import type { World } from './world';
import { CONCORD_CAMPAIGN } from './campaigns/concord';
import { TESSELLATE_CAMPAIGN } from './campaigns/tessellate';
import { WAYFARER_CAMPAIGN } from './campaigns/wayfarer';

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
  /** Own this many completed structures of a type, and optionally this many workers. */
  | { kind: 'build'; text: string; defId: string; count: number; workers?: number }
  /** Mine a cumulative total, so the player must expand rather than turtle. */
  | { kind: 'gather'; text: string; scrap: number }
  /** Level every enemy headquarters — a decapitation, not a cleanup. */
  | { kind: 'destroyHQ'; text: string }
  /** Field an army of at least this much supply at one moment. */
  | { kind: 'army'; text: string; supply: number }
  /**
   * Destroy every enemy structure with this role ('Tech', 'Military',
   * 'Defence', 'Supply'). A surgical strike rather than a full war.
   */
  | { kind: 'destroyRole'; text: string; role: string }
  /** Anchor a headquarters at least this many tiles from where it started. */
  | { kind: 'relocate'; text: string; tiles: number };

/** A line of radio chatter that plays at a set point in a mission. */
export interface Transmission {
  /** Seconds after the mission starts. */
  at: number;
  /** Who is speaking, e.g. "Marshal Oduya". */
  from: string;
  text: string;
}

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
  /** AI players fighting on the player's side. */
  allies?: { faction: FactionId; difficulty: AiDifficulty }[];
  /** Story beats delivered over the radio during play. */
  transmissions?: Transmission[];
  /** Shown on the victory screen: what the win meant for the story. */
  debrief?: string;
  /**
   * Seconds into the mission when enemy AIs launch their first attack, so the
   * radio warnings land just before it. Omit to use each AI's own timing.
   */
  firstWaveAt?: number;
  /** A head start, where the mission wants the player past the opening. */
  startScrap?: number;
  startLumen?: number;
}

/** One story campaign per faction, each in play order. */
export const CAMPAIGNS: Record<FactionId, Mission[]> = {
  concord: CONCORD_CAMPAIGN,
  tessellate: TESSELLATE_CAMPAIGN,
  wayfarer: WAYFARER_CAMPAIGN,
};

/** Every mission, flat, for lookups by id. */
export const CAMPAIGN: Mission[] = [...CONCORD_CAMPAIGN, ...TESSELLATE_CAMPAIGN, ...WAYFARER_CAMPAIGN];

export function missionById(id: string): Mission | undefined {
  return CAMPAIGN.find((m) => m.id === id);
}

/**
 * Turns a mission into a playable roster.
 *
 * The player is always slot 1 so the rest of the game — camera, HUD, fog —
 * needs no special case for campaign play. Allies join team 1; each enemy
 * gets its own team, which is what makes a two-rival mission a genuine
 * three-way rather than the player against a coalition.
 */
export function missionToConfig(m: Mission): MatchConfig {
  const slots: Slot[] = defaultSlots().map((s) => ({ ...s, kind: 'closed' as const }));
  slots[0] = { ...slots[0], kind: 'human', faction: m.faction, team: 1, name: 'You' };
  let next = 1;
  const add = (e: { faction: FactionId; difficulty: AiDifficulty }, team: number) => {
    const id = (next + 1) as PlayerId;
    slots[next] = {
      ...slots[next],
      id,
      kind: 'ai',
      faction: e.faction,
      team,
      aiDifficulty: e.difficulty,
      name: defaultSlotName(id, 'ai', e.difficulty),
    };
    next++;
  };
  for (const a of m.allies ?? []) add(a, 1);
  m.enemies.forEach((e, i) => add(e, i + 2));

  return { seed: m.seed, mapType: m.mapType, localPid: 1, slots, missionId: m.id };
}

/**
 * Applies a mission's starting conditions to a freshly generated world.
 * Runs identically on every client before the first tick.
 */
export function prepareMissionWorld(w: World, m: Mission, pid: PlayerId): void {
  const p = w.players[pid];
  if (m.startScrap !== undefined) p.scrap = m.startScrap;
  if (m.startLumen !== undefined) p.lumen = m.startLumen;
}

/** Applies a mission's first-wave timing to the AIs hostile to the player. */
export function applyMissionTiming(
  ais: { pid: PlayerId; firstPushAt: number | null }[],
  m: Mission,
  w: World,
  pid: PlayerId,
): void {
  if (m.firstWaveAt === undefined) return;
  for (const ai of ais) {
    if (ai.pid !== pid && w.isHostile(pid, ai.pid)) ai.firstPushAt = Math.round(m.firstWaveAt * TICK_RATE);
  }
}

/** Transmissions whose time falls in (prevTick, tick]. */
export function transmissionsDue(m: Mission, prevTick: number, tick: number): Transmission[] {
  return (m.transmissions ?? []).filter((t) => {
    const at = Math.round(t.at * TICK_RATE);
    return at > prevTick && at <= tick;
  });
}

/**
 * What an objective needs to remember between checks. Kept by the caller,
 * outside the world, so evaluation still never writes to the simulation.
 */
export interface ObjectiveMemory {
  /** destroyRole: an enemy structure of the role has existed at some point. */
  roleSeen?: boolean;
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
  memory: ObjectiveMemory = {},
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
      const needWorkers = obj.workers ?? 0;
      let workers = 0;
      for (const e of w.entities) {
        if (e.alive && e.owner === pid && e.kind === EKind.Unit && unitDef(e.defId).worker) workers++;
      }
      const name = buildingDef(obj.defId).name;
      return {
        progress:
          needWorkers > 0
            ? `${name} ${have}/${obj.count} · workers ${workers}/${needWorkers}`
            : `${name} ${have}/${obj.count}`,
        complete: have >= obj.count && workers >= needWorkers,
      };
    }
    case 'gather': {
      const mined = w.players[pid].scrapMined;
      return {
        progress: `${mined.toLocaleString()} / ${obj.scrap.toLocaleString()} scrap`,
        complete: mined >= obj.scrap,
      };
    }
    case 'army': {
      let supply = 0;
      for (const e of w.entities) {
        if (!e.alive || e.owner !== pid || e.kind !== EKind.Unit) continue;
        const u = unitDef(e.defId);
        if (!u.worker) supply += u.supply;
      }
      return { progress: `Army ${supply} / ${obj.supply}`, complete: supply >= obj.supply };
    }
    case 'destroyRole': {
      let standing = 0;
      for (const e of w.entities) {
        if (!e.alive || e.kind !== EKind.Building || !w.isHostile(pid, e.owner)) continue;
        if (buildingDef(e.defId).role === obj.role) standing++;
      }
      // Nobody owns one at the start, so "none standing" alone would count
      // as a win before the enemy has built anything.
      if (standing > 0) memory.roleSeen = true;
      return {
        progress: !memory.roleSeen ? 'None built yet' : standing === 0 ? 'Destroyed' : `${standing} still standing`,
        complete: memory.roleSeen === true && standing === 0,
      };
    }
    case 'relocate': {
      const p = w.players[pid];
      let best = 0;
      for (const e of w.entities) {
        if (!e.alive || e.owner !== pid || e.kind !== EKind.Building) continue;
        if (!buildingDef(e.defId).isHQ || e.underConstruction || e.mobility !== 'anchored') continue;
        best = Math.max(best, Math.hypot(e.x - p.startX, e.y - p.startY) / TILE);
      }
      return {
        progress: `Base moved ${Math.floor(best)} / ${obj.tiles} tiles`,
        complete: best >= obj.tiles,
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

/** Replaces the finished-mission list (used when a save is merged from an account). */
export function replaceCompleted(ids: string[]): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify([...new Set(ids)]));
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
 * A mission is available once the one before it in the same faction's
 * campaign is done. Each faction's first mission is always open, so the three
 * stories can be played in any order.
 */
export function isUnlocked(m: Mission, done: Set<string>): boolean {
  const list = CAMPAIGNS[m.faction];
  const i = list.indexOf(m);
  return i <= 0 || done.has(list[i - 1].id);
}
