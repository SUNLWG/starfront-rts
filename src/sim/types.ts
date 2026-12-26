export const TICK_RATE = 30;
export const SUPPLY_CAP_MAX = 120;

export type PlayerId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
/** 0 is the neutral "owner" used for resource fields. */
export type Owner = 0 | PlayerId;

export const MAX_PLAYERS = 8;
export const ALL_PLAYER_IDS: readonly PlayerId[] = [1, 2, 3, 4, 5, 6, 7, 8];

export type FactionId = 'concord' | 'tessellate' | 'wayfarer';
export type ResourceKind = 'scrap' | 'lumen';

export enum EKind {
  Unit = 0,
  Building = 1,
  Resource = 2,
}

export type OrderKind =
  | 'idle'
  | 'move'
  | 'attack'
  | 'attackMove'
  | 'harvest'
  | 'returnCargo'
  | 'build'
  | 'hold'
  /** A packed mobile structure walking to a spot where it will re-anchor. */
  | 'relocate';

/**
 * Lifecycle of a structure that can pick itself up and walk.
 *
 * Everything except 'walking' holds the building's footprint on the grid:
 * packing keeps it so an enemy cannot wall you in mid-pack, and unpacking
 * claims it up front so nothing can slide into the hole during the animation.
 */
export type MobileState = 'anchored' | 'packing' | 'walking' | 'unpacking';

export interface Order {
  kind: OrderKind;
  /** Target position in world units. */
  tx: number;
  ty: number;
  /** Target entity id, or -1. */
  targetId: number;
  /** For `build` orders: what to build, and the footprint's top-left tile. */
  buildDefId: string;
  buildTx: number;
  buildTy: number;
}

export function idleOrder(): Order {
  return {
    kind: 'idle',
    tx: 0,
    ty: 0,
    targetId: -1,
    buildDefId: '',
    buildTx: 0,
    buildTy: 0,
  };
}

export interface QueueItem {
  defId: string;
  /** Ticks of work remaining. */
  remaining: number;
  total: number;
}

export interface Entity {
  id: number;
  alive: boolean;
  kind: EKind;
  defId: string;
  owner: Owner;

  /** Centre position in world units. */
  x: number;
  y: number;
  /** Position at the previous tick, for render interpolation. */
  px: number;
  py: number;
  radius: number;
  facing: number;

  hp: number;
  maxHp: number;
  /** Tick this entity last took damage; drives out-of-combat regeneration. */
  lastHitTick: number;

  // --- units ---
  order: Order;
  /** Flattened world-space waypoints: [x0, y0, x1, y1, ...]. */
  path: number[];
  pathIdx: number;
  repathCd: number;
  stuckTicks: number;
  attackCd: number;
  healCd: number;
  /** Ticks remaining of the current harvest cycle. */
  harvestTimer: number;
  cargo: number;
  cargoKind: ResourceKind | null;
  /** Resource field this worker keeps returning to. */
  nodeId: number;
  /** Drop-off structure this worker delivers to. */
  depotId: number;

  // --- buildings ---
  underConstruction: boolean;
  /** 0..1 */
  buildProgress: number;
  /** Ticks of construction work this structure still needs. */
  buildRemaining: number;
  buildTotal: number;
  queue: QueueItem[];
  rallyX: number;
  rallyY: number;
  /** Mobile-structure state. Always 'anchored' for everything else. */
  mobility: MobileState;
  /** Integer ticks left in packing/unpacking. Never scaled by frame time. */
  phaseTimer: number;
  /** Footprint top-left tile and size, so it can be unblocked on death. */
  tileX: number;
  tileY: number;
  tileW: number;
  tileH: number;

  // --- resource fields ---
  amount: number;
  resKind: ResourceKind;
}

export interface Projectile {
  x: number;
  y: number;
  px: number;
  py: number;
  targetId: number;
  /** Last known target position, so a projectile still lands if its target dies. */
  tx: number;
  ty: number;
  speed: number;
  damage: number;
  splash: number;
  owner: Owner;
  color: string;
  size: number;
  alive: boolean;
  /**
   * Fraction of `damage` that arcs on to a second enemy when this shot lands
   * directly (Tessellate Refraction). Absent or 0 for ordinary shots.
   */
  refract?: number;
  /** Search radius for the arc, in world units. */
  refractRange?: number;
}

export type EffectKind =
  | 'hit'
  | 'explosion'
  | 'spark'
  | 'collapse'
  | 'muzzle'
  | 'heal'
  | 'dmg'
  /** Floating "+N" resource text (salvage payouts, big hauls). */
  | 'gain'
  /** A brief crystal beam from (x, y) to (x2, y2). */
  | 'arc';

export interface Effect {
  kind: EffectKind;
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
  color: string;
  label?: string;
  /** For 'dmg': the entity hit, so rapid hits merge into one number. */
  targetId?: number;
  /** Second endpoint, for 'arc'. */
  x2?: number;
  y2?: number;
}

export interface Player {
  id: PlayerId;
  faction: FactionId;
  isAI: boolean;
  defeated: boolean;
  scrap: number;
  lumen: number;
  supplyUsed: number;
  supplyCap: number;
  /** Per-tile visibility: 0 unexplored, 1 explored, 2 currently visible. */
  fog: Uint8Array;
  /** Totals for the post-match summary. */
  scrapMined: number;
  lumenMined: number;
  unitsBuilt: number;
  unitsLost: number;
  startX: number;
  startY: number;
  /** Alliance group. Players sharing a team never fight and share vision. */
  team: number;
  /** Display name, shown in the HUD and score panel. */
  name: string;
  /** Upgrade tiers (0 = base, 1 = tier I). */
  techWeapon: number;
  techArmor: number;
}
