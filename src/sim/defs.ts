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
  | 'sentinel'
  // Wayfarers — walking machines, folding legs, slung cargo.
  | 'porter'
  | 'drifter'
  | 'rambler'
  | 'lofter'
  | 'tinker'
  | 'skipper'
  | 'braceback'
  // Air
  | 'kestrel'
  | 'mirage'
  | 'kite';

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
  /**
   * Flies over terrain and structures.
   *
   * Air units ignore the grid entirely — no pathfinding, no walls, no
   * footprints — which is the whole appeal: a map's chokepoints stop meaning
   * anything to them. They still take fire normally, so the cost of that
   * freedom is paid in hitpoints rather than in access.
   */
  flying?: boolean;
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

/**
 * Lets a structure pack up and walk to a new site.
 *
 * The real cost is downtime, not resources: while mobile it trains nothing,
 * accepts no cargo and supplies nothing, so if it is the player's only
 * drop-off the whole mining line idles for the trip. Unpacking is slower than
 * packing on purpose — bailing out of a bad position is cheap, committing to a
 * new one is slow and exposed.
 */
export interface MobileSpec {
  packTicks: number;
  unpackTicks: number;
  /** World units per second while walking. */
  speed: number;
  costScrap: number;
  costLumen: number;
  /** Sight multiplier while not anchored, so it is not a free armoured scout. */
  sightMul: number;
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
  /** Set when the structure can pack up and relocate; null for everything else. */
  mobile: MobileSpec | null;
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
    damage: 32,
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
    id: 'kestrel',
    name: 'Kestrel',
    faction: 'concord',
    role: 'Air',
    hp: 110,
    armor: 0,
    speed: 150,
    radius: 8,
    damage: 13,
    cooldown: 26, // 15.0 DPS
    range: t(4),
    ranged: true,
    splash: 0,
    sight: t(10),
    supply: 2,
    costScrap: 120,
    costLumen: 50,
    buildTime: sec(16),
    worker: false,
    flying: true,
    from: 'arsenal',
    hotkey: 'A',
    shape: 'kestrel',
    size: 9,
    blurb: 'Gunship. Flies over walls and canyons; ignores every chokepoint on the map.',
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
    mobile: null,
    hotkey: 'D',
    blurb: 'Trains drones, accepts cargo, grants 10 supply. Build another on a fresh field to expand.',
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
    mobile: null,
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
    mobile: null,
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
    produces: ['warden', 'medic', 'juggernaut', 'kestrel', 'concord_wpn', 'concord_arm'],
    requires: 'forge',
    attack: null,
    mobile: null,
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
    mobile: null,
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
    damage: 33,
    range: t(9),
    cooldown: 64,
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
    id: 'mirage',
    name: 'Mirage',
    faction: 'tessellate',
    role: 'Air',
    hp: 88,
    armor: 0,
    speed: 158,
    radius: 8,
    damage: 12,
    cooldown: 23, // 15.7 DPS
    range: t(4.75),
    ranged: true,
    splash: 0,
    sight: t(10.5),
    supply: 2,
    costScrap: 115,
    costLumen: 60,
    buildTime: sec(16),
    worker: false,
    flying: true,
    from: 'conflux',
    hotkey: 'A',
    shape: 'mirage',
    size: 9,
    blurb: 'Drifting lens. Outranges the other air, and dies to anything that reaches it.',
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

// ---------------------------------------------------------------------------
// Wayfarers — nomadic salvagers. Their headquarters packs up and walks to the
// next field, so they trade a little staying power for reach.
//
// Every entry below is tuned to sit between its Concord and Tessellate
// counterparts, so no faction has a strictly better unit in any slot. DPS is
// damage / cooldown * 30 (the tick rate).
// ---------------------------------------------------------------------------

const WAYFARER_UNITS: UnitDef[] = [
  {
    id: 'porter',
    name: 'Porter',
    faction: 'wayfarer',
    role: 'Worker',
    hp: 68, // drone 70 / mote 65
    armor: 0,
    speed: 99, // drone 96 / mote 102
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
    from: 'caravan',
    hotkey: 'Q',
    shape: 'porter',
    size: 7,
    blurb: 'Three-legged hauler. Mines scrap and lumen, raises structures.',
  },
  {
    id: 'drifter',
    name: 'Drifter',
    faction: 'wayfarer',
    role: 'Line infantry',
    hp: 102, // lancer 110 / shard 95
    armor: 0,
    speed: 87,
    radius: 8,
    damage: 10,
    cooldown: 26, // 11.5 DPS — lancer 11.25, shard 11.79
    range: t(4.75),
    ranged: true,
    splash: 0,
    sight: t(8.25),
    supply: 2,
    costScrap: 78,
    costLumen: 0,
    buildTime: sec(10),
    worker: false,
    from: 'workshop',
    hotkey: 'Q',
    shape: 'drifter',
    size: 9,
    blurb: 'Canopied rifleman. Middling range, steady output.',
  },
  {
    id: 'rambler',
    name: 'Rambler',
    faction: 'wayfarer',
    role: 'Breacher',
    hp: 220, // scorcher 230 / prism 210
    armor: 1,
    speed: 85,
    radius: 10,
    damage: 17,
    cooldown: 26, // 19.6 DPS — scorcher 19.3, prism 19.2
    range: t(1.45),
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 3,
    costScrap: 112,
    costLumen: 15,
    buildTime: sec(13),
    worker: false,
    from: 'workshop',
    hotkey: 'W',
    shape: 'rambler',
    size: 11,
    blurb: 'Striding bruiser. Walks over rough ground into the line.',
  },
  {
    id: 'skipper',
    name: 'Skipper',
    faction: 'wayfarer',
    role: 'Skirmisher',
    hp: 78, // raider 85 / phantom 70
    armor: 0,
    speed: 161,
    radius: 7,
    damage: 12,
    cooldown: 21, // 17.1 DPS — raider 16.5, phantom 19.1
    range: t(4.25),
    ranged: true,
    splash: 0,
    sight: t(9.25),
    supply: 1,
    costScrap: 58,
    costLumen: 0,
    buildTime: sec(9),
    worker: false,
    from: 'workshop',
    hotkey: 'E',
    shape: 'skipper',
    size: 8,
    blurb: 'Sail-rigged scout. Leans into turns; harass and run.',
  },
  {
    id: 'lofter',
    name: 'Lofter',
    faction: 'wayfarer',
    role: 'Siege',
    hp: 155, // warden 160 / obelisk 150
    armor: 1,
    speed: 59,
    radius: 10,
    damage: 32,
    cooldown: 62, // 15.48 DPS — matched to warden and obelisk
    range: t(8.75),
    ranged: true,
    splash: t(1.3),
    sight: t(10.25),
    supply: 4,
    costScrap: 142,
    costLumen: 90,
    buildTime: sec(20),
    worker: false,
    from: 'loomworks',
    hotkey: 'Q',
    shape: 'lofter',
    size: 12,
    blurb: 'Walking sling. Lobs salvage at range; helpless up close.',
  },
  {
    id: 'tinker',
    name: 'Tinker',
    faction: 'wayfarer',
    role: 'Support',
    hp: 60,
    armor: 0,
    speed: 110,
    radius: 7,
    damage: 0,
    range: t(0),
    cooldown: 24,
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 1,
    costScrap: 60,
    costLumen: 25,
    buildTime: sec(10),
    worker: false,
    heals: true,
    // 4 per 24 ticks = 0.167 hp/tick, the same rate as the Medic's 3 per 18.
    healAmount: 4,
    healRange: t(3.5),
    from: 'loomworks',
    hotkey: 'W',
    shape: 'tinker',
    size: 8,
    blurb: 'Field mechanic. Patches nearby machines. No attack.',
  },
  {
    id: 'braceback',
    name: 'Braceback',
    faction: 'wayfarer',
    role: 'Heavy walker',
    hp: 345, // juggernaut 350 / sentinel 340
    armor: 2,
    speed: 50,
    radius: 11,
    damage: 26,
    cooldown: 20, // 39 DPS — juggernaut 43.6, sentinel 33.3 (+splash)
    range: t(1.8), // reach is its edge: it plants and strikes first
    ranged: false,
    splash: 0,
    sight: t(7),
    supply: 4,
    costScrap: 185,
    costLumen: 72,
    buildTime: sec(22),
    worker: false,
    from: 'loomworks',
    hotkey: 'E',
    shape: 'braceback',
    size: 12,
    blurb: 'Plants its front legs before it swings. Longest melee reach.',
  },
  {
    id: 'kite',
    name: 'Kite',
    faction: 'wayfarer',
    role: 'Air',
    hp: 96,
    armor: 0,
    speed: 168,
    radius: 8,
    damage: 12,
    cooldown: 24, // 15.0 DPS
    range: t(4.25),
    ranged: true,
    splash: 0,
    sight: t(10.5),
    supply: 2,
    costScrap: 118,
    costLumen: 55,
    buildTime: sec(16),
    worker: false,
    flying: true,
    from: 'loomworks',
    hotkey: 'A',
    shape: 'kite',
    size: 9,
    blurb: 'Canvas glider. The quickest thing in the sky; strikes and is gone.',
  },
  {
    id: 'wayfarer_wpn',
    name: 'Honed Salvage',
    faction: 'wayfarer',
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
    costScrap: 115,
    costLumen: 65,
    buildTime: sec(28),
    worker: false,
    isUpgrade: true,
    upgradeKind: 'weapon',
    from: 'loomworks',
    hotkey: 'R',
    shape: 'hexlet',
    size: 0,
    blurb: '+3 damage to all Wayfarer units. One-time research.',
  },
  {
    id: 'wayfarer_arm',
    name: 'Layered Hide',
    faction: 'wayfarer',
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
    costScrap: 95,
    costLumen: 85,
    buildTime: sec(25),
    worker: false,
    isUpgrade: true,
    upgradeKind: 'armor',
    from: 'loomworks',
    hotkey: 'T',
    shape: 'hexlet',
    size: 0,
    blurb: '+2 armor to all Wayfarer units. One-time research.',
  },
];

const WAYFARER_BUILDINGS: BuildingDef[] = [
  {
    id: 'caravan',
    name: 'Caravan',
    faction: 'wayfarer',
    role: 'Headquarters',
    // Slightly under the other HQs: it can walk out of trouble instead.
    hp: 1420,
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
    produces: ['porter'],
    requires: null,
    attack: null,
    // 75 lumen is the real gate: STARTING_LUMEN is 0, so a Caravan cannot
    // pack up until a vent has been worked. That keeps the ability out of
    // the opening entirely without needing an artificial tech prerequisite.
    mobile: {
      packTicks: sec(5),
      unpackTicks: sec(7),
      speed: 36,
      costScrap: 0,
      costLumen: 75,
      sightMul: 0.6,
    },
    hotkey: 'D',
    blurb: 'Trains porters, accepts cargo, grants 10 supply. Can pack up and walk, or build a second.',
  },
  {
    id: 'bivouac',
    name: 'Bivouac',
    faction: 'wayfarer',
    role: 'Supply',
    hp: 485,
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
    mobile: null,
    hotkey: 'E',
    blurb: 'Grants 8 supply.',
  },
  {
    id: 'workshop',
    name: 'Workshop',
    faction: 'wayfarer',
    role: 'Military',
    hp: 885,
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
    produces: ['drifter', 'rambler', 'skipper'],
    requires: null,
    attack: null,
    mobile: null,
    hotkey: 'F',
    blurb: 'Builds drifters, ramblers, and skippers.',
  },
  {
    id: 'loomworks',
    name: 'Loomworks',
    faction: 'wayfarer',
    role: 'Tech',
    hp: 835,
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
    produces: ['lofter', 'tinker', 'braceback', 'kite', 'wayfarer_wpn', 'wayfarer_arm'],
    requires: 'workshop',
    attack: null,
    mobile: null,
    hotkey: 'C',
    blurb: 'Builds lofters, tinkers, and bracebacks. Researches upgrades. Requires a Workshop.',
  },
  {
    id: 'picket',
    name: 'Picket',
    faction: 'wayfarer',
    role: 'Defence',
    hp: 680,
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
    requires: 'workshop',
    attack: { damage: 13, range: t(6.75), cooldown: 21, splash: 0 },
    mobile: null,
    hotkey: 'B',
    blurb: 'Staked autogun. Requires a Workshop.',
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
    mobile: null,
    hotkey: 'D',
    blurb: 'Grows motes, accepts cargo, grants 10 supply. Grow another on a fresh field to expand.',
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
    mobile: null,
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
    mobile: null,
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
    produces: ['obelisk', 'specter', 'sentinel', 'mirage', 'tessellate_wpn', 'tessellate_arm'],
    requires: 'crucible',
    attack: null,
    mobile: null,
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
    mobile: null,
    hotkey: 'B',
    blurb: 'Automated lattice turret. Requires a Crucible.',
  },
];

// ---------------------------------------------------------------------------
// Lookup tables
// ---------------------------------------------------------------------------

export const UNIT_DEFS: Record<string, UnitDef> = {};
for (const d of [...CONCORD_UNITS, ...TESSELLATE_UNITS, ...WAYFARER_UNITS]) UNIT_DEFS[d.id] = d;

export const BUILDING_DEFS: Record<string, BuildingDef> = {};
for (const d of [...CONCORD_BUILDINGS, ...TESSELLATE_BUILDINGS, ...WAYFARER_BUILDINGS]) BUILDING_DEFS[d.id] = d;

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

/**
 * Visual family for a faction's structures. Unit silhouettes are chosen per
 * unit via ShapeId; this picks the building styling and is the thing to extend
 * when a new faction is added, rather than another `=== 'tessellate'` test.
 */
export type FactionStyle = 'industrial' | 'crystal' | 'nomad';

export interface FactionInfo {
  id: FactionId;
  name: string;
  tagline: string;
  hq: string;
  worker: string;
  supplyBuilding: string;
  /**
   * Named structural roles. The AI used to reach into `buildMenu` by index
   * (`[1]` military, `[2]` tech, `[3]` defence); a faction whose menu was
   * ordered differently would have made it quietly build nothing all match.
   */
  militaryBuilding: string;
  techBuilding: string;
  defenceBuilding: string;
  /** Build-menu order for worker build commands. */
  buildMenu: string[];
  primary: string;
  accent: string;
  dark: string;
  /** Structure styling family. */
  style: FactionStyle;
  /** Weapon muzzle-flash tint. */
  muzzle: string;
  /** The passive that sets the faction's style of play. */
  specialty: FactionSpecialty;
}

export interface FactionSpecialty {
  name: string;
  text: string;
  /** Fraction of incoming damage structures shrug off (0 = none). */
  structureDamageCut: number;
  /** Fraction of max HP restored per second once out of combat (0 = none). */
  regenPerSec: number;
  /** Multiplier on ground-unit speed. */
  groundSpeed: number;
  /**
   * Fraction of a unit's scrap cost paid out when any unit — friend or foe —
   * dies within `salvageRadius` tiles of one of this faction's finished
   * structures (0 = none).
   */
  salvageFraction: number;
  salvageRadius: number;
  /**
   * Fraction of a ranged unit's direct (non-splash) hit that arcs on to the
   * nearest other enemy within `refractRadius` tiles of the target (0 = none).
   */
  refractFraction: number;
  refractRadius: number;
  /** Multiplier on how much a worker carries per trip. */
  cargoMul: number;
}

/** Everything off: the baseline a faction specialty is written against. */
const NO_SPECIALTY = {
  structureDamageCut: 0,
  regenPerSec: 0,
  groundSpeed: 1,
  salvageFraction: 0,
  salvageRadius: 0,
  refractFraction: 0,
  refractRadius: 0,
  cargoMul: 1,
};

export const FACTIONS: Record<FactionId, FactionInfo> = {
  concord: {
    id: 'concord',
    name: 'Vanguard Concord',
    tagline: 'Salvage everything. Hold the line.',
    hq: 'depot',
    worker: 'drone',
    supplyBuilding: 'habitat',
    militaryBuilding: 'forge',
    techBuilding: 'arsenal',
    defenceBuilding: 'bulwark',
    buildMenu: ['habitat', 'forge', 'arsenal', 'bulwark', 'depot'],
    primary: '#f0a23c',
    accent: '#ffd9a0',
    dark: '#6d3f10',
    style: 'industrial',
    muzzle: '#ffce7a',
    specialty: {
      ...NO_SPECIALTY,
      name: 'Salvage Rights',
      text: 'Enemy units destroyed near your structures pay you 50% of their scrap cost. Structures take 25% less damage.',
      structureDamageCut: 0.25,
      salvageFraction: 0.5,
      salvageRadius: 11,
    },
  },
  tessellate: {
    id: 'tessellate',
    name: 'Tessellate',
    tagline: 'The lattice remembers every shape it has worn.',
    hq: 'seedcore',
    worker: 'mote',
    supplyBuilding: 'strata',
    militaryBuilding: 'crucible',
    techBuilding: 'conflux',
    defenceBuilding: 'spike',
    buildMenu: ['strata', 'crucible', 'conflux', 'spike', 'seedcore'],
    primary: '#49d6e0',
    accent: '#c6f6ff',
    dark: '#114a56',
    style: 'crystal',
    muzzle: '#8ff5ff',
    specialty: {
      ...NO_SPECIALTY,
      name: 'Refraction',
      text: 'Ranged unit shots arc to a second nearby enemy unit for 15% damage. Your forces regenerate after 5 seconds out of combat.',
      regenPerSec: 0.015,
      refractFraction: 0.15,
      refractRadius: 3,
    },
  },
  wayfarer: {
    id: 'wayfarer',
    name: 'The Wayfarers',
    tagline: 'Nothing is home. Everything is carried.',
    hq: 'caravan',
    worker: 'porter',
    supplyBuilding: 'bivouac',
    militaryBuilding: 'workshop',
    techBuilding: 'loomworks',
    defenceBuilding: 'picket',
    buildMenu: ['bivouac', 'workshop', 'loomworks', 'picket', 'caravan'],
    primary: '#b8d14a',
    accent: '#e9f5b0',
    dark: '#4a5312',
    style: 'nomad',
    muzzle: '#e2f59a',
    specialty: {
      ...NO_SPECIALTY,
      name: 'Scavengers',
      text: 'Workers haul about 15% more per trip and combat units move 10% faster. The Caravan can pack up and walk.',
      groundSpeed: 1.1,
      cargoMul: 1.17,
    },
  },
};

/** Every playable faction, in menu order. */
export const FACTION_IDS = Object.keys(FACTIONS) as FactionId[];

/**
 * Picks an opponent faction for `self`. Used wherever the game needs "someone
 * other than me" — previously a two-faction ternary, which silently returned
 * the wrong thing as soon as a third faction existed.
 */
export function opposingFaction(self: FactionId, offset = 1): FactionId {
  const i = FACTION_IDS.indexOf(self);
  // indexOf returning -1 would otherwise quietly hand back FACTION_IDS[0],
  // turning a bad faction id into a plausible-looking opponent instead of a
  // visible error.
  if (i < 0) throw new Error(`Unknown faction: ${self}`);
  return FACTION_IDS[(i + offset) % FACTION_IDS.length];
}

/**
 * Validates a faction id arriving from outside the type system — a DOM select
 * value, a saved setting, a network message. An unchecked `as FactionId` cast
 * flows an invalid string into FACTIONS[...] and throws deep inside map
 * generation; this fails soft at the boundary instead.
 */
export function parseFaction(value: string | undefined | null): FactionId {
  return FACTION_IDS.includes(value as FactionId) ? (value as FactionId) : FACTION_IDS[0];
}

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

export function isBuildingDef(defId: string): boolean {
  return Object.prototype.hasOwnProperty.call(BUILDING_DEFS, defId);
}
