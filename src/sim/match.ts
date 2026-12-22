import { FACTION_IDS } from './defs';
import type { AiDifficulty } from './ai';
import type { MapType } from './mapgen';
import { PLAYER_COLORS } from './colors';
import { MAX_PLAYERS } from './types';
import type { FactionId, PlayerId } from './types';
import type { PlayerSetup } from './world';

export type SlotKind = 'human' | 'ai' | 'closed';

export interface Slot {
  id: PlayerId;
  kind: SlotKind;
  faction: FactionId;
  /** Alliance group. Slots sharing a team fight together. */
  team: number;
  aiDifficulty: AiDifficulty;
  name: string;
}

export interface MatchConfig {
  seed: number;
  mapType: MapType;
  slots: Slot[];
  /** Which slot this client drives. */
  localPid: PlayerId;
  /** Campaign mission this match is playing, if any. */
  missionId?: string;
}

/** Team layout presets offered in the lobby. */
export type TeamPreset = 'ffa' | 'teams' | 'two-teams';

export function activeSlots(cfg: MatchConfig): Slot[] {
  return cfg.slots.filter((s) => s.kind !== 'closed').sort((a, b) => a.id - b.id);
}

export function toPlayerSetups(cfg: MatchConfig): PlayerSetup[] {
  return activeSlots(cfg).map((s) => ({
    id: s.id,
    faction: s.faction,
    team: s.team,
    isAI: s.kind === 'ai',
    name: s.name,
  }));
}

/** Distinct teams actually in play. */
export function teamCount(cfg: MatchConfig): number {
  return new Set(activeSlots(cfg).map((s) => s.team)).size;
}

export function defaultSlotName(id: PlayerId, kind: SlotKind, diff: AiDifficulty): string {
  if (kind === 'ai') {
    const label = diff.charAt(0).toUpperCase() + diff.slice(1);
    return `${label} AI (${PLAYER_COLORS[id].name})`;
  }
  return `Player ${id} (${PLAYER_COLORS[id].name})`;
}

/**
 * A fresh eight-slot roster: slot 1 human, slot 2 an AI, the rest closed.
 * That reproduces the old 1v1 default while leaving six seats to open.
 */
export function defaultSlots(): Slot[] {
  const out: Slot[] = [];
  for (let i = 1; i <= MAX_PLAYERS; i++) {
    const id = i as PlayerId;
    const kind: SlotKind = i === 1 ? 'human' : i === 2 ? 'ai' : 'closed';
    out.push({
      id,
      kind,
      faction: FACTION_IDS[(i - 1) % FACTION_IDS.length],
      team: i,
      aiDifficulty: 'veteran',
      name: defaultSlotName(id, kind, 'veteran'),
    });
  }
  return out;
}

/** Rewrites team numbers across the open slots to match a preset. */
export function applyTeamPreset(slots: Slot[], preset: TeamPreset): void {
  const open = slots.filter((s) => s.kind !== 'closed').sort((a, b) => a.id - b.id);
  open.forEach((s, i) => {
    if (preset === 'ffa') {
      s.team = s.id;
    } else if (preset === 'two-teams') {
      // Split the table down the middle: first half vs second half.
      s.team = i < Math.ceil(open.length / 2) ? 1 : 2;
    } else {
      // Pairs: 1&2, 3&4, ...
      s.team = Math.floor(i / 2) + 1;
    }
  });
}

/** Validation for the Start button. */
export function validateConfig(cfg: MatchConfig): string | null {
  const open = activeSlots(cfg);
  if (open.length < 2) return 'Need at least two players';
  if (open.length > MAX_PLAYERS) return `At most ${MAX_PLAYERS} players`;
  if (teamCount(cfg) < 2) return 'Everyone is on the same team';
  if (!open.some((s) => s.id === cfg.localPid)) return 'Your slot is closed';
  return null;
}
