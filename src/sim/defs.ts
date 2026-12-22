import { TILE } from '../engine/grid';
import type { FactionId } from './types';

/** Convenience: express ranges and sight in tiles, store them in world units. */
const t = (tiles: number) => tiles * TILE;
/** Express build/production times in seconds, store them in ticks. */
const sec = (s: number) => Math.round(s * 30);

export type ShapeId =
  | 'chevron'
  | 'wedge'
  | 'bulk'
  | 'mortar'
  | 'hexlet'
  | 'sliver'
  | 'cluster'
  | 'monolith'
  | 'medic'
  | 'specter'
  | 'drone'
  | 'mote'
  | 'raider'
  | 'phantom'
  | 'sentinel';

export interface UnitDef {
  id: string;
  name: string;
  faction: FactionId;
  role: string;
  hp: number;
  armor: number;
  /** World units per second. */
  speed: number;
  radius: number;
  damage: number;
  /** Attack range measured edge-to-edge, in world units. */
  range: number;
  /** Ticks between attacks. */
  cooldown: number;
  /** Ranged units fire projectiles; melee units apply damage directly. */
  ranged: boolean;
  /** Splash radius in world units; 0 for single-target. */
  splash: number;
  sight: number;
  supply: number;
  costScrap: number;
  costLumen: number;
  /** Ticks to produce. */
  buildTime: number;
  worker: boolean;
  /** If true, unit auto-heals nearby friendly units instead of attacking. */
  heals?: boolean;
  healAmount?: number;
  healRange?: number;
  /** If true, this entry is a research upgrade rather than a trainable unit. */
  isUpgrade?: boolean;
  upgradeKind?: 'weapon' | 'armor';
  /** Building defId that trains this unit. */
  from: string;
  hotkey: string;
  shape: ShapeId;
  size: number;
  blurb: string;
}

export interface BuildingAttack {
  damage: number;
  range: number;
  cooldown: number;
  splash: number;
}

export interface BuildingDef {
  id: string;
  name: string;
  faction: FactionId;
  role: string;
  hp: number;
  armor: number;
  sight: number;
  tilesW: number;
  tilesH: number;
  costScrap: number;
  costLumen: number;
  /** Ticks of worker labour to finish. */
  buildTime: number;
  supplyAdd: number;
  isHQ: boolean;
  dropOff: boolean;
  produces: string[];
  /** defId of a completed structure required before this can be placed. */
  requires: string | null;
  attack: BuildingAttack | null;
  hotkey: string;
  blurb: string;
}

// ---------------------------------------------------------------------------
// Vanguard Concord — scavenger-industrialists. Cheap, sturdy, forward-built.
// ---------------------------------------------------------------------------

const CONCORD_UNITS: UnitDef[] = [
  {
    id: 'drone',
    name: 'Drone',
    faction: 'concord',
    role: 'Worker',
    hp: 70,
    armor: 0,
    speed: 96,
    radius: 7,
    damage: 5,
    range: t(0.9),
    cooldown: 22,
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 1,
    costScrap: 50,
    costLumen: 0,
    buildTime: sec(8),
    worker: true,
    from: 'depot',
    hotkey: 'Q',
    shape: 'drone',
    size: 7,
    blurb: 'Mines scrap and lumen, raises structures.',
  },
  {
    id: 'lancer',
    name: 'Lancer',
    faction: 'concord',
    role: 'Line infantry',
    hp: 110,
    armor: 0,
    speed: 86,
    radius: 8,
    damage: 9,
    range: t(4.5),
    cooldown: 24,
    ranged: true,
    splash: 0,
    sight: t(8),
    supply: 2,
    costScrap: 75,
    costLumen: 0,
    buildTime: sec(10),
    worker: false,
    from: 'forge',
    hotkey: 'Q',
    shape: 'chevron',
    size: 9,
    blurb: 'Cheap ranged infantry. Wins on numbers.',
  },
  {
    id: 'scorcher',
    name: 'Scorcher',
    faction: 'concord',
    role: 'Breacher',
    hp: 230,
    armor: 2,
    speed: 80,
    radius: 10,
    damage: 18,
    range: t(1.5),
    cooldown: 28,
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 3,
    costScrap: 110,
    costLumen: 15,
    buildTime: sec(13),
    worker: false,
    from: 'forge',
    hotkey: 'W',
    shape: 'bulk',
    size: 11,
    blurb: 'Armoured close-range bruiser. Soaks damage.',
  },
  {
    id: 'warden',
    name: 'Warden',
    faction: 'concord',
    role: 'Siege',
    hp: 160,
    armor: 1,
    speed: 62,
    radius: 10,
    damage: 34,
    range: t(8.5),
    cooldown: 62,
    ranged: true,
    splash: t(1.2),
    sight: t(10),
    supply: 4,
    costScrap: 140,
    costLumen: 90,
    buildTime: sec(20),
    worker: false,
    from: 'arsenal',
    hotkey: 'Q',
    shape: 'mortar',
    size: 12,
    blurb: 'Long-range splash. Fragile up close.',
  },
  {
    id: 'medic',
    name: 'Medic',
    faction: 'concord',
    role: 'Support',
    hp: 55,
    armor: 0,
    speed: 115,
    radius: 7,
    damage: 0,
    range: t(0),
    cooldown: 18,
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 1,
    costScrap: 60,
    costLumen: 25,
    buildTime: sec(10),
    worker: false,
    heals: true,
    healAmount: 3,
    healRange: t(3.5),
    from: 'arsenal',
    hotkey: 'W',
    shape: 'medic',
    size: 8,
    blurb: 'Auto-heals nearby friendly units. No attack ability.',
  },
  {
    id: 'raider',
    name: 'Raider',
    faction: 'concord',
    role: 'Skirmisher',
    hp: 85,
    armor: 0,
    speed: 162,
    radius: 7,
    damage: 11,
    range: t(4),
    cooldown: 20,
    ranged: true,
    splash: 0,
    sight: t(9),
    supply: 1,
    costScrap: 55,
    costLumen: 0,
    buildTime: sec(9),
    worker: false,
    from: 'forge',
    hotkey: 'E',
    shape: 'raider',
    size: 8,
    blurb: 'Fastest unit on the field. Glass cannon — harass and retreat.',
  },
  {
    id: 'juggernaut',
    name: 'Juggernaut',
    faction: 'concord',
    role: 'Heavy tank',
    hp: 350,
    armor: 3,
    speed: 52,
    radius: 11,
    damage: 32,
    range: t(1.6),
    cooldown: 22,
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 4,
    costScrap: 190,
    costLumen: 70,
    buildTime: sec(22),
    worker: false,
    from: 'arsenal',
    hotkey: 'E',
    shape: 'wedge',
    size: 12,
    blurb: 'Heavily armoured brawler. Absorbs punishment and punishes back.',
  },
  {
    id: 'concord_wpn',
    name: 'Ballistic Mk.II',
    faction: 'concord',
    role: 'Upgrade',
    hp: 1,
    armor: 0,
    speed: 0,
    radius: 0,
    damage: 0,
    range: 0,
    cooldown: 1,
    ranged: false,
    splash: 0,
    sight: 0,
    supply: 0,
    costScrap: 120,
    costLumen: 60,
    buildTime: sec(28),
    worker: false,
    isUpgrade: true,
    upgradeKind: 'weapon',
    from: 'arsenal',
    hotkey: 'R',
    shape: 'hexlet',
    size: 0,
    blurb: '+3 damage to all Concord units. One-time research.',
  },
  {
    id: 'concord_arm',
    name: 'Alloy Plating',
    faction: 'concord',
    role: 'Upgrade',
    hp: 1,
    armor: 0,
    speed: 0,
    radius: 0,
    damage: 0,
    range: 0,
    cooldown: 1,
    ranged: false,
    splash: 0,
    sight: 0,
    supply: 0,
    costScrap: 100,
    costLumen: 80,
    buildTime: sec(25),
    worker: false,
    isUpgrade: true,
    upgradeKind: 'armor',
    from: 'arsenal',
    hotkey: 'T',
    shape: 'hexlet',
    size: 0,
    blurb: '+2 armor to all Concord units. One-time research.',
  },
];

const CONCORD_BUILDINGS: BuildingDef[] = [
  {
    id: 'depot',
    name: 'Depot',
    faction: 'concord',
    role: 'Headquarters',
    hp: 1500,
    armor: 2,
    sight: t(9),
    tilesW: 4,
    tilesH: 4,
    costScrap: 400,
    costLumen: 0,
    buildTime: sec(40),
    supplyAdd: 10,
    isHQ: true,
    dropOff: true,
    produces: ['drone'],
    requires: null,
    attack: null,
    hotkey: 'D',
    blurb: 'Trains drones, accepts cargo, grants 10 supply.',
  },
  {
    id: 'habitat',
    name: 'Habitat',
    faction: 'concord',
    role: 'Supply',
    hp: 500,
    armor: 1,
    sight: t(6),
    tilesW: 2,
    tilesH: 2,
    costScrap: 90,
    costLumen: 0,
    buildTime: sec(11),
    supplyAdd: 8,
    isHQ: false,
    dropOff: false,
    produces: [],
    requires: null,
    attack: null,
    hotkey: 'E',
    blurb: 'Grants 8 supply.',
  },
  {
    id: 'forge',
    name: 'Forge',
    faction: 'concord',
    role: 'Military',
    hp: 900,
    armor: 1,
    sight: t(7),
    tilesW: 3,
    tilesH: 3,
    costScrap: 140,
    costLumen: 0,
    buildTime: sec(18),
    supplyAdd: 0,
    isHQ: false,
    dropOff: false,
    produces: ['lancer', 'scorcher', 'raider'],
    requires: null,
    attack: null,
    hotkey: 'F',
    blurb: 'Trains lancers, scorchers, and raiders.',
  },
  {
    id: 'arsenal',
    name: 'Arsenal',
    faction: 'concord',
    role: 'Tech',
    hp: 850,
    armor: 1,
    sight: t(7),
    tilesW: 3,
    tilesH: 3,
    costScrap: 160,
    costLumen: 80,
    buildTime: sec(22),
    supplyAdd: 0,
    isHQ: false,
    dropOff: false,
    produces: ['warden', 'medic', 'juggernaut', 'concord_wpn', 'concord_arm'],
    requires: 'forge',
    attack: null,
    hotkey: 'C',
    blurb: 'Trains wardens, medics, and juggernauts. Researches upgrades. Requires a Forge.',
  },
  {
    id: 'bulwark',
    name: 'Bulwark',
    faction: 'concord',
    role: 'Defence',
    hp: 700,
    armor: 3,
    sight: t(8),
    tilesW: 2,
    tilesH: 2,
    costScrap: 110,
    costLumen: 20,
    buildTime: sec(14),
    supplyAdd: 0,
    isHQ: false,
    dropOff: false,
    produces: [],
    requires: 'forge',
    attack: { damage: 14, range: t(6.5), cooldown: 22, splash: 0 },
    hotkey: 'B',
    blurb: 'Automated gun emplacement. Requires a Forge.',
  },
];

// ---------------------------------------------------------------------------
// Tessellate — a crystalline machine lattice. Faster, frailer, higher ceiling.
// ---------------------------------------------------------------------------

const TESSELLATE_UNITS: UnitDef[] = [
  {
    id: 'mote',
    name: 'Mote',
    faction: 'tessellate',
    role: 'Worker',
    hp: 65,
    armor: 0,
    speed: 102,
    radius: 7,
    damage: 5,
    range: t(0.9),
    cooldown: 22,
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 1,
    costScrap: 50,
    costLumen: 0,
    buildTime: sec(8),
    worker: true,
    from: 'seedcore',
    hotkey: 'Q',
    shape: 'mote',
    size: 7,
    blurb: 'Mines scrap and lumen, grows structures.',
  },
  {
    id: 'shard',
    name: 'Shard',
    faction: 'tessellate',
    role: 'Line infantry',
    hp: 95,
    armor: 0,
    speed: 88,
    radius: 8,
    damage: 11,
    range: t(5),
    cooldown: 28,
    ranged: true,
    splash: 0,
    sight: t(8.5),
    supply: 2,
    costScrap: 80,
    costLumen: 0,
    buildTime: sec(10),
    worker: false,
    from: 'crucible',
    hotkey: 'Q',
    shape: 'sliver',
    size: 9,
    blurb: 'Outranges most infantry. Dies fast if caught.',
  },
  {
    id: 'prism',
    name: 'Prism',
    faction: 'tessellate',
    role: 'Breacher',
    hp: 210,
    armor: 1,
    speed: 90,
    radius: 10,
    damage: 16,
    range: t(1.4),
    cooldown: 25,
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 3,
    costScrap: 115,
    costLumen: 15,
    buildTime: sec(13),
    worker: false,
    from: 'crucible',
    hotkey: 'W',
    shape: 'cluster',
    size: 11,
    blurb: 'Fast melee swarm piece. Flanks and collapses lines.',
  },
  {
    id: 'obelisk',
    name: 'Obelisk',
    faction: 'tessellate',
    role: 'Siege',
    hp: 150,
    armor: 1,
    speed: 56,
    radius: 10,
    damage: 30,
    range: t(9),
    cooldown: 68,
    ranged: true,
    splash: t(1.4),
    sight: t(10.5),
    supply: 4,
    costScrap: 145,
    costLumen: 90,
    buildTime: sec(20),
    worker: false,
    from: 'conflux',
    hotkey: 'Q',
    shape: 'monolith',
    size: 12,
    blurb: 'Wide splash at extreme range. Needs a screen.',
  },
  {
    id: 'specter',
    name: 'Specter',
    faction: 'tessellate',
    role: 'Infiltrator',
    hp: 60,
    armor: 0,
    speed: 135,
    radius: 7,
    damage: 20,
    range: t(5.5),
    cooldown: 32,
    ranged: true,
    splash: 0,
    sight: t(9),
    supply: 2,
    costScrap: 85,
    costLumen: 45,
    buildTime: sec(14),
    worker: false,
    from: 'conflux',
    hotkey: 'W',
    shape: 'specter',
    size: 8,
    blurb: 'Phase-shifted infiltrator. High speed, long range.',
  },
  {
    id: 'phantom',
    name: 'Phantom',
    faction: 'tessellate',
    role: 'Skirmisher',
    hp: 70,
    armor: 0,
    speed: 160,
    radius: 7,
    damage: 14,
    range: t(4.5),
    cooldown: 22,
    ranged: true,
    splash: 0,
    sight: t(9.5),
    supply: 1,
    costScrap: 60,
    costLumen: 0,
    buildTime: sec(9),
    worker: false,
    from: 'crucible',
    hotkey: 'E',
    shape: 'phantom',
    size: 8,
    blurb: 'Phase-swept crystal scout. Blitzes past slow defenders.',
  },
  {
    id: 'sentinel',
    name: 'Sentinel',
    faction: 'tessellate',
    role: 'Heavy guardian',
    hp: 340,
    armor: 2,
    speed: 48,
    radius: 11,
    damage: 20,
    range: t(1.6),
    cooldown: 18,
    ranged: false,
    splash: t(0.9),
    sight: t(7),
    supply: 4,
    costScrap: 180,
    costLumen: 75,
    buildTime: sec(22),
    worker: false,
    from: 'conflux',
    hotkey: 'E',
    shape: 'sentinel',
    size: 12,
    blurb: 'Crystal war-form with AOE melee. Slow but devastating.',
  },
  {
    id: 'tessellate_wpn',
    name: 'Crystal Lattice',
    faction: 'tessellate',
    role: 'Upgrade',
    hp: 1,
    armor: 0,
    speed: 0,
    radius: 0,
    damage: 0,
    range: 0,
    cooldown: 1,
    ranged: false,
    splash: 0,
    sight: 0,
    supply: 0,
    costScrap: 110,
    costLumen: 70,
    buildTime: sec(28),
    worker: false,
    isUpgrade: true,
    upgradeKind: 'weapon',
    from: 'conflux',
    hotkey: 'R',
    shape: 'hexlet',
    size: 0,
    blurb: '+3 damage to all Tessellate units. One-time research.',
  },
  {
    id: 'tessellate_arm',
    name: 'Phase Carapace',
    faction: 'tessellate',
    role: 'Upgrade',
    hp: 1,
    armor: 0,
    speed: 0,
    radius: 0,
    damage: 0,
    range: 0,
    cooldown: 1,
    ranged: false,
    splash: 0,
    sight: 0,
    supply: 0,
    costScrap: 90,
    costLumen: 90,
    buildTime: sec(25),
    worker: false,
    isUpgrade: true,
    upgradeKind: 'armor',
    from: 'conflux',
    hotkey: 'T',
    shape: 'hexlet',
    size: 0,
    blurb: '+2 armor to all Tessellate units. One-time research.',
  },
];

const TESSELLATE_BUILDINGS: BuildingDef[] = [
  {
    id: 'seedcore',
    name: 'Seedcore',
    faction: 'tessellate',
    role: 'Headquarters',
    hp: 1450,
    armor: 2,
    sight: t(9),
    tilesW: 4,
    tilesH: 4,
    costScrap: 400,
    costLumen: 0,
    buildTime: sec(40),
    supplyAdd: 10,
    isHQ: true,
    dropOff: true,
    produces: ['mote'],
    requires: null,
    attack: null,
    hotkey: 'D',
    blurb: 'Grows motes, accepts cargo, grants 10 supply.',
  },
  {
    id: 'strata',
    name: 'Strata',
    faction: 'tessellate',
    role: 'Supply',
    hp: 470,
    armor: 1,
    sight: t(6),
    tilesW: 2,
    tilesH: 2,
    costScrap: 90,
    costLumen: 0,
    buildTime: sec(11),
    supplyAdd: 8,
    isHQ: false,
    dropOff: false,
    produces: [],
    requires: null,
    attack: null,
    hotkey: 'E',
    blurb: 'Grants 8 supply.',
  },
  {
    id: 'crucible',
    name: 'Crucible',
    faction: 'tessellate',
    role: 'Military',
    hp: 870,
    armor: 1,
    sight: t(7),
    tilesW: 3,
    tilesH: 3,
    costScrap: 140,
    costLumen: 0,
    buildTime: sec(18),
    supplyAdd: 0,
    isHQ: false,
    dropOff: false,
    produces: ['shard', 'prism', 'phantom'],
    requires: null,
    attack: null,
    hotkey: 'F',
    blurb: 'Grows shards, prisms, and phantoms.',
  },
  {
    id: 'conflux',
    name: 'Conflux',
    faction: 'tessellate',
    role: 'Tech',
    hp: 820,
    armor: 1,
    sight: t(7),
    tilesW: 3,
    tilesH: 3,
    costScrap: 160,
    costLumen: 80,
    buildTime: sec(22),
    supplyAdd: 0,
    isHQ: false,
    dropOff: false,
    produces: ['obelisk', 'specter', 'sentinel', 'tessellate_wpn', 'tessellate_arm'],
    requires: 'crucible',
    attack: null,
    hotkey: 'C',
    blurb: 'Grows obelisks, specters, and sentinels. Researches upgrades. Requires a Crucible.',
  },
  {
    id: 'spike',
    name: 'Spike',
    faction: 'tessellate',
    role: 'Defence',
    hp: 660,
    armor: 3,
    sight: t(8),
    tilesW: 2,
    tilesH: 2,
    costScrap: 110,
    costLumen: 20,
    buildTime: sec(14),
    supplyAdd: 0,
    isHQ: false,
    dropOff: false,
    produces: [],
    requires: 'crucible',
    attack: { damage: 13, range: t(7), cooldown: 20, splash: 0 },
    hotkey: 'B',
    blurb: 'Automated lattice turret. Requires a Crucible.',
  },
];

// ---------------------------------------------------------------------------
// Lookup tables
// ---------------------------------------------------------------------------

export const UNIT_DEFS: Record<string, UnitDef> = {};
for (const d of [...CONCORD_UNITS, ...TESSELLATE_UNITS]) UNIT_DEFS[d.id] = d;

export const BUILDING_DEFS: Record<string, BuildingDef> = {};
for (const d of [...CONCORD_BUILDINGS, ...TESSELLATE_BUILDINGS]) BUILDING_DEFS[d.id] = d;

export function isUnitDef(defId: string): boolean {
  return Object.prototype.hasOwnProperty.call(UNIT_DEFS, defId);
}

export function unitDef(defId: string): UnitDef {
  const d = UNIT_DEFS[defId];
  if (!d) throw new Error(`Unknown unit def: ${defId}`);
  return d;
}

export function buildingDef(defId: string): BuildingDef {
  const d = BUILDING_DEFS[defId];
  if (!d) throw new Error(`Unknown building def: ${defId}`);
  return d;
}

export interface FactionInfo {
  id: FactionId;
  name: string;
  tagline: string;
  hq: string;
  worker: string;
  supplyBuilding: string;
  /** Build-menu order for worker build commands. */
  buildMenu: string[];
  primary: string;
  accent: string;
  dark: string;
}

export const FACTIONS: Record<FactionId, FactionInfo> = {
  concord: {
    id: 'concord',
    name: 'Vanguard Concord',
    tagline: 'Salvage everything. Hold the line.',
    hq: 'depot',
    worker: 'drone',
    supplyBuilding: 'habitat',
    buildMenu: ['habitat', 'forge', 'arsenal', 'bulwark'],
    primary: '#f0a23c',
    accent: '#ffd9a0',
    dark: '#6d3f10',
  },
  tessellate: {
    id: 'tessellate',
    name: 'Tessellate',
    tagline: 'The lattice remembers every shape it has worn.',
    hq: 'seedcore',
    worker: 'mote',
    supplyBuilding: 'strata',
    buildMenu: ['strata', 'crucible', 'conflux', 'spike'],
    primary: '#49d6e0',
    accent: '#c6f6ff',
    dark: '#114a56',
  },
};

// --- Economy tuning -------------------------------------------------------

export const SCRAP_FIELD_AMOUNT = 1500;
export const LUMEN_VENT_AMOUNT = 2600;
/** How much a worker carries per trip. */
export const SCRAP_PER_TRIP = 8;
export const LUMEN_PER_TRIP = 6;
/** Ticks spent standing at the field per trip. */
export const HARVEST_TICKS = 48;
export const STARTING_SCRAP = 350;
export const STARTING_LUMEN = 0;
export const STARTING_WORKERS = 5;
/** Ticks of construction work one worker contributes per tick. */
export const BUILD_RATE_PER_WORKER = 1;
