import { TILE, worldToTile } from '../engine/grid';
import { Rng, dist } from '../engine/math';
import { FACTIONS, buildingDef, unitDef } from './defs';
import type { UnitDef } from './defs';
import { EKind, TICK_RATE } from './types';
import type { Entity, Player, PlayerId } from './types';
import { canPlaceBuilding, enqueueUnit, placeBuilding } from './production';
import { beginAnchor, beginPack, mobileSpec, orderRelocate } from './mobile';
import { setMoveTarget } from './units';
import type { World } from './world';

/** The AI re-evaluates twice a second; it does not need per-tick reflexes. */
export const AI_INTERVAL = 15;

export type AiDifficulty = 'cadet' | 'veteran' | 'warlord';

type FactionInfo = (typeof FACTIONS)[keyof typeof FACTIONS];

const MINUTE = TICK_RATE * 60;

/** A closed range; each AI rolls its own value inside it once per match. */
type Span = readonly [number, number];

interface DifficultyProfile {
  /** Workers wanted on one base, and how many more each extra base adds. */
  workerBase: number;
  workerPerBase: number;
  workerMax: number;
  /** Production buildings on one base; each extra base allows one more. */
  maxProductionBuildings: number;
  turrets: number;
  /** Army supply banked before the first push, and how much later pushes grow. */
  firstPushSupply: Span;
  pushGrowth: number;
  /** Earliest first push, in minutes. */
  firstPushMinute: Span;
  /** Minute a second base becomes due; null rolls mean "only when mined out". */
  expandMinute: Span;
  /** Chance this AI plans an expansion at all (it still expands when starving). */
  expandChance: number;
  /** Earliest minute an upgrade is considered, and the army it wants first. */
  upgradeMinute: Span;
  upgradeArmy: number;
  /** Minimum standing army in supply: base plus per game minute, capped. */
  guardBase: number;
  guardPerMinute: number;
  guardMax: number;
  /** Fraction of the push (by supply) that must reach the staging point. */
  gatherFraction: number;
  /** How long it will wait at staging for stragglers, in seconds. */
  gatherSeconds: number;
  /**
   * Retreat once this fraction of the push is lost and the local fight is
   * worse than `retreatRatio` against us. Infinity never retreats.
   */
  retreatLoss: Span;
  retreatRatio: number;
  /** Whether the push marches as a group (waypoint by waypoint). */
  cohesive: boolean;
  /** How strongly it re-weights its army against what it has seen (0 = not at all). */
  adapt: number;
}

const PROFILES: Record<AiDifficulty, DifficultyProfile> = {
  cadet: {
    workerBase: 10,
    workerPerBase: 4,
    workerMax: 16,
    maxProductionBuildings: 1,
    turrets: 1,
    firstPushSupply: [12, 18],
    pushGrowth: 6,
    firstPushMinute: [2.5, 4.5],
    expandMinute: [8, 12],
    expandChance: 0.3,
    upgradeMinute: [9, 13],
    upgradeArmy: 20,
    guardBase: 2,
    guardPerMinute: 1.5,
    guardMax: 14,
    gatherFraction: 0.5,
    gatherSeconds: 8,
    retreatLoss: [Infinity, Infinity],
    retreatRatio: Infinity,
    cohesive: false,
    adapt: 0,
  },
  veteran: {
    workerBase: 18,
    workerPerBase: 8,
    workerMax: 34,
    maxProductionBuildings: 2,
    turrets: 3,
    firstPushSupply: [28, 40],
    pushGrowth: 10,
    firstPushMinute: [4.5, 6.5],
    expandMinute: [4, 6],
    expandChance: 1,
    upgradeMinute: [3.5, 6],
    upgradeArmy: 12,
    guardBase: 4,
    guardPerMinute: 3,
    guardMax: 36,
    gatherFraction: 0.75,
    gatherSeconds: 25,
    retreatLoss: [0.3, 0.45],
    retreatRatio: 1.3,
    cohesive: true,
    adapt: 0.4,
  },
  warlord: {
    workerBase: 24,
    workerPerBase: 10,
    workerMax: 44,
    maxProductionBuildings: 3,
    turrets: 4,
    firstPushSupply: [34, 46],
    pushGrowth: 12,
    firstPushMinute: [4.25, 6],
    expandMinute: [2.75, 4],
    expandChance: 1,
    upgradeMinute: [3, 5],
    upgradeArmy: 10,
    guardBase: 6,
    guardPerMinute: 3.5,
    guardMax: 44,
    gatherFraction: 0.8,
    gatherSeconds: 25,
    retreatLoss: [0.25, 0.4],
    retreatRatio: 1.2,
    cohesive: true,
    adapt: 1,
  },
};

/** Army roles the AI balances between. Air and healers are keyed by trait. */
type Role = 'Line' | 'Breacher' | 'Skirmisher' | 'Infiltrator' | 'Heavy' | 'Siege' | 'Air' | 'Support';

function roleOf(u: UnitDef): Role {
  if (u.flying) return 'Air';
  if (u.heals) return 'Support';
  const r = u.role.split(' ')[0];
  if (r === 'Line' || r === 'Breacher' || r === 'Skirmisher' || r === 'Infiltrator' || r === 'Heavy' || r === 'Siege') {
    return r;
  }
  return 'Line';
}

/**
 * Army-composition doctrines, as relative supply weights. Each AI rolls one,
 * so two identical AIs on a mirrored map still field different armies.
 */
const DOCTRINES: Record<string, Record<Role, number>> = {
  balanced: { Line: 3, Breacher: 2, Skirmisher: 0.6, Infiltrator: 1, Heavy: 2, Siege: 1.6, Air: 0.8, Support: 0.5 },
  armour: { Line: 2, Breacher: 3, Skirmisher: 0.5, Infiltrator: 0.6, Heavy: 3, Siege: 0.6, Air: 0.5, Support: 0.7 },
  artillery: { Line: 3.5, Breacher: 1.5, Skirmisher: 0.5, Infiltrator: 1, Heavy: 1, Siege: 2.5, Air: 0.5, Support: 0.6 },
  air: { Line: 3, Breacher: 1.2, Skirmisher: 0.8, Infiltrator: 1, Heavy: 0.8, Siege: 0.6, Air: 2.2, Support: 0.4 },
  mobile: { Line: 3, Breacher: 1.5, Skirmisher: 1, Infiltrator: 1.5, Heavy: 1, Siege: 1, Air: 1.5, Support: 0.4 },
};
const DOCTRINE_NAMES = Object.keys(DOCTRINES);
/** A warlord knows which doctrines hold up in a straight fight. */
const WARLORD_DOCTRINES = ['armour', 'artillery'];

/** One match's worth of rolled preferences. */
interface Personality {
  doctrine: string;
  firstPushSupply: number;
  firstPushTick: number;
  expandTick: number;
  thirdBaseTick: number;
  upgradeTick: number;
  techFirst: boolean;
  weaponFirst: boolean;
  retreatLoss: number;
  workerBonus: number;
  /** Army it wants, relative to the enemy army it has seen, before pushing. */
  nerve: number;
  /** First scouting run, in ticks; Infinity never scouts. */
  scoutTick: number;
}

type ArmyState = 'home' | 'gather' | 'advance' | 'retreat';

/** Resource value of a unit or turret, scaled by remaining health. */
function entityValue(e: Entity): number {
  if (e.kind === EKind.Unit) {
    const u = unitDef(e.defId);
    if (u.worker) return 0;
    return (u.costScrap + u.costLumen * 1.5) * (0.35 + 0.65 * (e.hp / e.maxHp));
  }
  if (e.kind === EKind.Building && !e.underConstruction) {
    const b = buildingDef(e.defId);
    if (!b.attack) return 0;
    // Turrets are cheap for what they do; count them generously.
    return (b.costScrap + b.costLumen) * 2.5 * (e.hp / e.maxHp);
  }
  return 0;
}

/**
 * A stable per-match number every client derives identically: the match
 * seed when the world carries one, otherwise a hash of the generated map,
 * which the seed alone determines.
 */
function matchSeed(w: World): number {
  const carried = (w as unknown as { seed?: unknown }).seed;
  if (typeof carried === 'number') return carried >>> 0;
  let h = 0x811c9dc5;
  const mix = (v: number) => {
    h = Math.imul(h ^ (v & 0xffff), 0x01000193);
    h = Math.imul(h ^ (v >>> 16), 0x01000193);
  };
  const t = w.grid.terrain;
  for (let i = 0; i < t.length; i++) if (t[i] !== 0) mix(i * 4 + t[i]);
  for (const e of w.entities) {
    if (e.kind !== EKind.Resource) continue;
    mix(e.tileX * 1024 + e.tileY);
    mix(e.resKind === 'scrap' ? 1 : 2);
  }
  return h >>> 0;
}

export class AiController {
  readonly pid: PlayerId;
  readonly difficulty: AiDifficulty;
  private readonly profile: DifficultyProfile;
  /** Rolled on the first update, once the map exists to seed it from. */
  private persona: Personality | null = null;

  /**
   * Scrap and lumen held back for the next structure. Without this the army
   * spends every coin the moment it lands and the base never grows past its
   * first barracks.
   */
  private reserve = { scrap: 0, lumen: 0 };
  private lastPlaceTick = -999;
  private nextPushSupply = 0;
  /** No new push before this tick (a cooldown after a failed one). */
  private pushNotBefore = 0;
  /** When the push conditions were first met, or -1. */
  private readySince = -1;

  // -- army state machine ------------------------------------------------
  private state: ArmyState = 'home';
  private stateTick = 0;
  /** Unit ids committed to the current push. */
  private group = new Set<number>();
  /** Peak value of the push, so losses can be judged. */
  private groupPeak = 0;
  private targetPid: 0 | PlayerId = 0;
  private targetX = 0;
  private targetY = 0;
  private stageX = 0;
  private stageY = 0;
  /** March waypoints, flattened [x0, y0, x1, y1, ...]. */
  private route: number[] = [];
  private routeIdx = 0;
  private routeTick = 0;
  private wasInContact = false;

  /** Where new units gather: just outside the main base, toward the enemy. */
  private rallyX = 0;
  private rallyY = 0;
  private rallyTick = -999;
  /** Largest enemy army (supply) seen recently, decaying over time. */
  private enemySeen = 0;
  /** Last tick an enemy start position was in sight. */
  private lastLookTick = -1e9;
  /** Share of each role in the enemy armies seen so far (roughly sums to 1). */
  private enemyMix: Record<Role, number> = {
    Line: 0, Breacher: 0, Skirmisher: 0, Infiltrator: 0, Heavy: 0, Siege: 0, Air: 0, Support: 0,
  };
  /** Whether something hostile is inside the base this update. */
  private homeThreat: Entity | null = null;
  private homeThreatValue = 0;
  /** The unit out looking at the enemy base, or -1. */
  private scoutId = -1;
  private scoutReturning = false;
  private nextScoutTick = 0;

  constructor(pid: PlayerId, difficulty: AiDifficulty) {
    this.pid = pid;
    this.difficulty = difficulty;
    this.profile = PROFILES[difficulty];
  }

  /** Exposed for tests and tooling: the rolled preferences, once rolled. */
  get personality(): Readonly<Personality> | null {
    return this.persona;
  }

  private roll(w: World): Personality {
    const diffIdx = this.difficulty === 'cadet' ? 1 : this.difficulty === 'veteran' ? 2 : 3;
    const seed = (matchSeed(w) ^ Math.imul(this.pid, 0x9e3779b1) ^ Math.imul(diffIdx, 0x85ebca6b)) >>> 0;
    const rng = new Rng(seed);
    const p = this.profile;
    const span = (s: Span) => (s[0] === s[1] ? s[0] : rng.range(s[0], s[1]));
    const expands = rng.chance(p.expandChance);
    const expandMin = span(p.expandMinute);
    const persona: Personality = {
      doctrine: rng.pick(this.difficulty === 'warlord' ? WARLORD_DOCTRINES : DOCTRINE_NAMES),
      firstPushSupply: Math.round(span(p.firstPushSupply)),
      firstPushTick: Math.round(span(p.firstPushMinute) * MINUTE),
      expandTick: expands ? Math.round(expandMin * MINUTE) : Infinity,
      thirdBaseTick: expands ? Math.round((expandMin + rng.range(4, 7)) * MINUTE) : Infinity,
      upgradeTick: Math.round(span(p.upgradeMinute) * MINUTE),
      techFirst: rng.chance(0.5),
      weaponFirst: rng.chance(0.5),
      retreatLoss: span(p.retreatLoss),
      workerBonus: rng.int(-2, 2),
      nerve: this.difficulty === 'cadet' ? 0 : this.difficulty === 'veteran' ? rng.range(0.9, 1.3) : rng.range(1.0, 1.35),
      scoutTick: this.difficulty === 'cadet' ? Infinity : Math.round(rng.range(1.75, 2.75) * MINUTE),
    };
    this.nextPushSupply = persona.firstPushSupply;
    return persona;
  }

  update(w: World): void {
    const me = w.players[this.pid];
    if (me.defeated || w.winner !== 0) return;
    if (!this.persona) this.persona = this.roll(w);

    const info = FACTIONS[me.faction];
    const myUnits: Entity[] = [];
    const myBuildings: Entity[] = [];
    const army: Entity[] = [];
    let workers = 0;
    let armySupply = 0;
    const idleWorkers: Entity[] = [];

    for (const e of w.entities) {
      if (!e.alive || e.owner !== this.pid) continue;
      if (e.kind === EKind.Unit) {
        myUnits.push(e);
        const def = unitDef(e.defId);
        if (def.worker) {
          workers++;
          if (e.order.kind === 'idle') idleWorkers.push(e);
        } else {
          army.push(e);
          armySupply += def.supply;
        }
      } else if (e.kind === EKind.Building) {
        myBuildings.push(e);
      }
    }

    this.scout(w, me);
    this.updateRally(w, me, myBuildings);
    this.findHomeThreat(w, myBuildings);
    this.manageRelocation(w, info, myBuildings);
    this.manageEconomy(w, info, myBuildings, workers);
    this.balanceGathering(w, myUnits, myBuildings);
    this.resumeSites(w, myUnits, myBuildings);
    this.manageConstruction(w, info, myBuildings, idleWorkers, armySupply);
    this.manageArmyProduction(w, myBuildings, army, armySupply);
    this.manageAggression(w, me, army, armySupply, myBuildings);
    this.manageScout(w, army);
    this.defendHome(w, army, myBuildings);
  }

  /** Minimum standing army, in supply, before anything else is saved for. */
  private guardSupply(w: World): number {
    const p = this.profile;
    const byTime = Math.min(p.guardMax, p.guardBase + p.guardPerMinute * (w.tick / MINUTE));
    return Math.max(byTime, Math.min(p.guardMax, this.enemySeen * 0.6));
  }

  /** Remembers the largest enemy army this AI has actually seen. */
  private scout(w: World, me: Player): void {
    let seen = 0;
    const gw = w.grid.w;
    const mix: Partial<Record<Role, number>> = {};
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Unit || !w.isHostile(this.pid, e.owner)) continue;
      const u = unitDef(e.defId);
      if (u.worker) continue;
      const tx = worldToTile(e.x);
      const ty = worldToTile(e.y);
      if (!w.grid.inBounds(tx, ty) || me.fog[ty * gw + tx] !== 2) continue;
      seen += u.supply;
      const r = roleOf(u);
      mix[r] = (mix[r] ?? 0) + u.supply;
    }
    for (const p of w.enemiesOf(this.pid)) {
      const tx = worldToTile(p.startX);
      const ty = worldToTile(p.startY);
      if (w.grid.inBounds(tx, ty) && me.fog[ty * gw + tx] === 2) this.lastLookTick = w.tick;
    }
    // Half-life of roughly a minute and a half.
    this.enemySeen = Math.max(seen, this.enemySeen * 0.996);
    // A slowly updated picture of what the enemy fields, for counter-building.
    if (seen >= 6) {
      for (const r of Object.keys(this.enemyMix) as Role[]) this.enemyMix[r] *= 0.9;
      for (const [r, v] of Object.entries(mix) as [Role, number][]) this.enemyMix[r] = (this.enemyMix[r] ?? 0) + (v / seen) * 0.1;
    }
  }

  // -- abandoned sites -----------------------------------------------------

  /**
   * Sends a worker back to any foundation nobody is building. A builder can
   * be killed or pulled away, and without this the site sits half-finished
   * for the rest of the match, its cost already spent.
   */
  private resumeSites(w: World, units: Entity[], buildings: Entity[]): void {
    if (w.tick % TICK_RATE !== 0) return;
    const taken = new Set<number>();
    for (const site of buildings) {
      if (!site.underConstruction) continue;
      const staffed = units.some((u) => u.order.kind === 'build' && u.order.targetId === site.id);
      if (staffed) continue;
      // Do not send builders into a fight.
      if (this.homeThreat && dist(this.homeThreat.x, this.homeThreat.y, site.x, site.y) < TILE * 8) continue;
      let best: Entity | null = null;
      let bestD = Infinity;
      for (const u of units) {
        if (taken.has(u.id) || !unitDef(u.defId).worker || u.cargo > 0) continue;
        if (u.order.kind !== 'harvest' && u.order.kind !== 'idle') continue;
        const d = Math.hypot(u.x - site.x, u.y - site.y);
        if (d < bestD) { bestD = d; best = u; }
      }
      // No free worker for this site; another site may still find one.
      if (!best) continue;
      taken.add(best.id);
      best.order.kind = 'build';
      best.order.targetId = site.id;
      best.path = [];
      best.pathIdx = 0;
    }
  }

  // -- gathering -----------------------------------------------------------

  /**
   * Keeps part of the workforce on lumen. New workers all go to the nearest
   * field, which is nearly always scrap, so without this the AI never banks
   * the lumen that tech, siege and aircraft need. The share grows once there
   * is a tech building to spend it in.
   */
  private balanceGathering(w: World, units: Entity[], buildings: Entity[]): void {
    if (w.tick % (TICK_RATE * 2) !== 0) return;
    const miners = units.filter((e) => unitDef(e.defId).worker && e.order.kind === 'harvest');
    if (miners.length < 6) return;
    const info = FACTIONS[w.players[this.pid].faction];
    const teched = buildings.some((b) => b.defId === info.techBuilding && !b.underConstruction);
    // Enough banked: send the lumen crew back to scrap, which everything
    // costs, rather than hoard a currency only tech needs.
    if (w.players[this.pid].lumen > (teched ? 350 : 200)) {
      for (const m of miners) {
        if (m.cargo > 0 || w.get(m.nodeId)?.resKind !== 'lumen') continue;
        let scrap: Entity | null = null;
        let bestD = TILE * 20;
        for (const e of w.entities) {
          if (!e.alive || e.kind !== EKind.Resource || e.resKind !== 'scrap' || e.amount <= 0) continue;
          const d = Math.hypot(e.x - m.x, e.y - m.y);
          if (d < bestD) { bestD = d; scrap = e; }
        }
        if (!scrap) break;
        m.nodeId = scrap.id;
        m.order.targetId = scrap.id;
        m.path = [];
        m.pathIdx = 0;
      }
      return;
    }
    const onLumen = miners.filter((e) => w.get(e.nodeId)?.resKind === 'lumen').length;
    const wanted = Math.max(2, Math.floor(miners.length / (teched ? 4 : 5)));
    if (onLumen >= wanted) return;

    const bases = buildings.filter((b) => buildingDef(b.defId).isHQ && !b.underConstruction);
    let need = wanted - onLumen;
    // Prefer a vent beside whichever base the miner works from.
    for (const m of miners) {
      if (need <= 0) break;
      if (m.cargo > 0 || w.get(m.nodeId)?.resKind === 'lumen') continue;
      let field: Entity | null = null;
      let best = TILE * 14;
      for (const b of bases) {
        if (dist(b.x, b.y, m.x, m.y) > TILE * 14) continue;
        for (const e of w.entities) {
          if (!e.alive || e.kind !== EKind.Resource || e.resKind !== 'lumen' || e.amount <= 0) continue;
          const d = Math.hypot(e.x - b.x, e.y - b.y);
          if (d < best) { best = d; field = e; }
        }
      }
      if (!field) continue;
      m.nodeId = field.id;
      m.order.targetId = field.id;
      m.path = [];
      m.pathIdx = 0;
      need--;
    }
  }

  // -- relocation ----------------------------------------------------------

  /**
   * Moves a mobile headquarters once the ground around it is mined out.
   *
   * This is the whole point of the Wayfarers: a base that follows the
   * resources instead of dying with them. Without it a Wayfarer AI would sit
   * on an exhausted patch and slowly starve while holding an ability that
   * would have saved it.
   */
  private manageRelocation(w: World, info: FactionInfo, buildings: Entity[]): void {
    for (const hq of buildings) {
      if (hq.defId !== info.hq || hq.underConstruction) continue;
      const spec = mobileSpec(hq);
      if (!spec) continue;

      if (hq.mobility === 'walking') {
        // Already packed: head for the destination picked when we set off.
        if (hq.order.kind !== 'relocate') {
          const target = this.richestField(w, hq.x, hq.y);
          if (target) orderRelocate(w, hq, this.pid, target.x, target.y);
          else beginAnchor(w, hq, this.pid);
        }
        continue;
      }
      if (hq.mobility !== 'anchored') continue;

      // Only consider moving once home is genuinely spent.
      const nearby = this.resourcesWithin(w, hq.x, hq.y, TILE * 12);
      if (nearby > 400) continue;
      if (!w.canAfford(this.pid, spec.costScrap, spec.costLumen)) continue;

      // And only if somewhere meaningfully better exists.
      const target = this.richestField(w, hq.x, hq.y);
      if (!target) continue;
      if (this.resourcesWithin(w, target.x, target.y, TILE * 8) < 1200) continue;

      beginPack(w, hq, this.pid);
      return;
    }
  }

  /**
   * Whether to plant another headquarters.
   *
   * Two triggers: the ground around the existing bases is running out, or the
   * rolled expansion time has come and the base is safe. Both matter — the
   * first keeps the AI alive past the opening, the second is what makes the
   * mid game about holding more of the map.
   */
  private wantsExpansion(
    w: World,
    buildings: Entity[],
    info: FactionInfo,
    armySupply: number,
  ): 'urgent' | 'due' | false {
    const hqs = buildings.filter((b) => b.defId === info.hq);
    const bases = hqs.length;
    if (bases >= 3) return false;
    // One foundation at a time.
    if (hqs.some((b) => b.underConstruction)) return false;

    let homeLeft = 0;
    for (const b of hqs) homeLeft += this.resourcesWithin(w, b.x, b.y, TILE * 11);
    if (homeLeft < 2600 * bases) return 'urgent';

    const persona = this.persona!;
    const due = bases < 2 ? persona.expandTick : persona.thirdBaseTick;
    if (w.tick < due) return false;
    // Expanding with the enemy at the gate, or no army to guard it, loses both bases.
    if (this.homeThreat) return false;
    if (armySupply < this.guardSupply(w) * 0.8) return false;
    return 'due';
  }

  /** A build site beside the best unworked resource cluster. */
  private findExpansionSpot(
    w: World,
    defId: string,
    tw: number,
    th: number,
    urgent: boolean,
  ): { tx: number; ty: number } | null {
    const hqs = w.entities.filter(
      (e) => e.alive && e.owner === this.pid && e.kind === EKind.Building && buildingDef(e.defId).isHQ,
    );
    const me = w.players[this.pid];
    let best: { tx: number; ty: number } | null = null;
    let bestScore = -Infinity;

    for (const node of w.entities) {
      if (!node.alive || node.kind !== EKind.Resource || node.amount <= 0) continue;
      // Skip ground already being worked from an existing base.
      if (hqs.some((b) => dist(b.x, b.y, node.x, node.y) < TILE * 12)) continue;
      // Never on the enemy's side of the map: it could not be held.
      const foe = w.nearestEnemy(this.pid, node.x, node.y);
      const fromHome = dist(me.startX, me.startY, node.x, node.y);
      if (foe && dist(foe.startX, foe.startY, node.x, node.y) < fromHome * (urgent ? 1.15 : 1.5)) continue;
      // A planned expansion stays close enough for the army to reach in time.
      if (!urgent && fromHome > TILE * 34) continue;
      // And ground somebody else already holds.
      let held = false;
      for (const e of w.entities) {
        if (!e.alive || e.kind !== EKind.Building || e.owner === 0 || e.owner === this.pid) continue;
        if (dist(e.x, e.y, node.x, node.y) < TILE * 10) { held = true; break; }
      }
      if (held) continue;
      const cluster = this.resourcesWithin(w, node.x, node.y, TILE * 6);
      if (cluster < 1500) continue;
      const trek = dist(me.startX, me.startY, node.x, node.y) / TILE;
      // Closer to home is safer; closer to the enemy is worse.
      const enemy = w.nearestEnemy(this.pid, node.x, node.y);
      const exposure = enemy ? Math.max(0, 40 - dist(enemy.startX, enemy.startY, node.x, node.y) / TILE) : 0;
      const score = cluster - trek * 55 - exposure * 60;
      if (score <= bestScore) continue;

      // Place beside the cluster, never on top of it.
      const ntx = worldToTile(node.x);
      const nty = worldToTile(node.y);
      const face = this.facing(w, me.startX, me.startY);
      for (let r = 3; r <= 7; r++) {
        let placed = false;
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2 + face;
          const tx = Math.round(ntx + 0.5 + Math.cos(ang) * r - tw / 2);
          const ty = Math.round(nty + 0.5 + Math.sin(ang) * r - th / 2);
          if (!w.grid.canPlace(tx - 1, ty - 1, tw + 2, th + 2)) continue;
          if (!canPlaceBuilding(w, this.pid, defId, tx, ty, false).ok) continue;
          best = { tx, ty };
          bestScore = score;
          placed = true;
          break;
        }
        if (placed) break;
      }
    }
    return best;
  }

  private resourcesWithin(w: World, x: number, y: number, radius: number): number {
    let total = 0;
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Resource || e.amount <= 0) continue;
      if (dist(e.x, e.y, x, y) > radius) continue;
      total += e.amount;
    }
    return total;
  }

  /**
   * Best remaining resource cluster, scored on size against travel distance.
   * Ties break on entity id so every client picks the same one.
   */
  private richestField(w: World, fromX: number, fromY: number): Entity | null {
    let best: Entity | null = null;
    let bestScore = -Infinity;
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Resource || e.amount <= 0) continue;
      const d = dist(e.x, e.y, fromX, fromY);
      if (d < TILE * 10) continue; // no point shuffling next door
      const cluster = this.resourcesWithin(w, e.x, e.y, TILE * 6);
      const score = cluster - (d / TILE) * 40;
      if (score > bestScore || (score === bestScore && best !== null && e.id < best.id)) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  // -- economy -------------------------------------------------------------

  private manageEconomy(w: World, info: FactionInfo, buildings: Entity[], workers: number): void {
    const hqs = buildings.filter((b) => b.defId === info.hq && !b.underConstruction && b.mobility === 'anchored');
    if (hqs.length === 0) return;
    const p = this.profile;
    const target = Math.min(
      p.workerMax,
      p.workerBase + this.persona!.workerBonus + p.workerPerBase * (hqs.length - 1),
    );
    if (workers >= target) return;
    // Hold off on workers while the base is under attack with no army to answer.
    if (this.homeThreatValue > 400 && w.players[this.pid].scrap < 150) return;
    // Train at whichever base has the shortest queue, newest base first so an
    // expansion fills up with its own miners.
    let best: Entity | null = null;
    for (let i = hqs.length - 1; i >= 0; i--) {
      if (!best || hqs[i].queue.length < best.queue.length) best = hqs[i];
    }
    if (best && best.queue.length < 2) enqueueUnit(w, best, info.worker);
  }

  /**
   * Decides what structure to add next and hands the job to an idle worker,
   * pulling one off mining if everybody is busy.
   */
  private manageConstruction(
    w: World,
    info: FactionInfo,
    buildings: Entity[],
    idleWorkers: Entity[],
    armySupply: number,
  ): void {
    if (w.tick - this.lastPlaceTick < TICK_RATE * 2) return;

    const me = w.players[this.pid];
    const persona = this.persona!;
    const built = (id: string) => buildings.filter((b) => b.defId === id).length;
    const supplyHeadroom = me.supplyCap - me.supplyUsed;
    const bases = buildings.filter((b) => b.defId === info.hq && !b.underConstruction).length;
    const producers = built(info.militaryBuilding) + built(info.techBuilding);
    const maxMilitary = this.profile.maxProductionBuildings + Math.max(0, bases - 1);
    const expansion = this.wantsExpansion(w, buildings, info, armySupply);
    const pendingSupply = buildings.some((b) => b.defId === info.supplyBuilding && b.underConstruction);

    let want: string | null = null;
    if (supplyHeadroom <= 3 + producers * 2 && me.supplyCap < 120 && !pendingSupply) {
      want = info.supplyBuilding;
    } else if (built(info.militaryBuilding) === 0) {
      want = info.militaryBuilding;
    } else if (expansion === 'urgent') {
      // A mined-out base comes before anything else: nothing else can be
      // paid for without new fields.
      want = info.hq;
    } else if (persona.techFirst && built(info.techBuilding) === 0) {
      want = info.techBuilding;
    } else if (built(info.militaryBuilding) < Math.min(2, maxMilitary)) {
      want = info.militaryBuilding;
    } else if (built(info.techBuilding) === 0) {
      want = info.techBuilding;
    } else if (built(info.defenceBuilding) < Math.min(2, this.profile.turrets) && me.scrap > 150) {
      want = info.defenceBuilding;
    } else if (expansion) {
      want = info.hq;
    } else if (built(info.militaryBuilding) < maxMilitary) {
      want = info.militaryBuilding;
    } else if (me.lumen > 350 && built(info.techBuilding) < 2 && w.tick > MINUTE * 6) {
      // Lumen piling up means one tech building cannot spend it fast enough.
      want = info.techBuilding;
    } else if (me.scrap > 500 && built(info.militaryBuilding) < maxMilitary + 2) {
      // Floating scrap: more production, not a bigger bank.
      want = info.militaryBuilding;
    } else if (built(info.defenceBuilding) < this.profile.turrets + Math.max(0, bases - 1) && me.scrap > 260) {
      want = info.defenceBuilding;
    } else if (supplyHeadroom <= 10 + producers * 2 && me.supplyCap < 120 && !pendingSupply) {
      want = info.supplyBuilding;
    }

    this.reserve = { scrap: 0, lumen: 0 };
    if (!want) return;
    const def = buildingDef(want);
    if (!w.canAfford(this.pid, def.costScrap, def.costLumen)) {
      this.reserve = { scrap: def.costScrap, lumen: def.costLumen };
      return;
    }
    if (def.requires && !w.hasCompleted(this.pid, def.requires)) return;

    const hq = this.mainBase(w, buildings);
    if (!hq) return;

    let spot: { tx: number; ty: number } | null;
    if (def.isHQ) {
      spot = this.findExpansionSpot(w, want, def.tilesW, def.tilesH, expansion === 'urgent');
    } else if (want === info.defenceBuilding && bases > 1 && built(info.defenceBuilding) >= this.profile.turrets) {
      // Extra turrets guard the newest base.
      const newest = buildings.filter((b) => b.defId === info.hq && !b.underConstruction).pop()!;
      spot = this.findSpot(w, want, newest, def.tilesW, def.tilesH);
    } else {
      spot = this.findSpot(w, want, hq, def.tilesW, def.tilesH);
    }
    if (!spot) return;

    // Expansions are slow to raise alone and exposed while they go up.
    const crew = def.isHQ ? 2 : 1;
    const builders: Entity[] = idleWorkers.slice(0, crew);
    while (builders.length < crew) {
      // Borrow the miner closest to the site.
      let best: Entity | null = null;
      let bestD = Infinity;
      for (const e of w.entities) {
        if (!e.alive || e.owner !== this.pid || e.kind !== EKind.Unit) continue;
        if (!unitDef(e.defId).worker || builders.includes(e)) continue;
        if (e.order.kind === 'build') continue;
        const d = dist(e.x, e.y, spot.tx * TILE, spot.ty * TILE);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
      if (!best) break;
      builders.push(best);
    }
    if (builders.length === 0) return;

    const site = placeBuilding(w, this.pid, want, spot.tx, spot.ty, builders, false);
    if (site) this.lastPlaceTick = w.tick;
  }

  /** The headquarters nearest the start position: the base that matters most. */
  private mainBase(w: World, buildings: Entity[]): Entity | null {
    const me = w.players[this.pid];
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const b of buildings) {
      if (!buildingDef(b.defId).isHQ) continue;
      const d = dist(b.x, b.y, me.startX, me.startY) + (b.underConstruction ? TILE * 100 : 0);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /** Bearing from the map centre to a point: rotates searches per start. */
  private facing(w: World, x: number, y: number): number {
    const mid = (w.grid.w * TILE) / 2;
    return Math.atan2(y - mid, x - mid);
  }

  /** Spirals outward from the HQ looking for a legal footprint. */
  private findSpot(
    w: World,
    defId: string,
    hq: Entity,
    tw: number,
    th: number,
  ): { tx: number; ty: number } | null {
    const isTurret = buildingDef(defId).attack !== null;
    const baseX = worldToTile(hq.x);
    const baseY = worldToTile(hq.y);
    // Turrets go forward, toward the closest threat; everything else hugs the base.
    const enemy = w.nearestEnemy(this.pid, hq.x, hq.y);
    const towardX = isTurret && enemy ? Math.sign(enemy.startX - hq.x) : 0;
    const towardY = isTurret && enemy ? Math.sign(enemy.startY - hq.y) : 0;
    const originX = baseX + towardX * 6;
    const originY = baseY + towardY * 6;

    // The spiral starts from the side facing away from the map centre, so
    // mirrored starts search mirrored ground in the same order.
    const face = this.facing(w, hq.x, hq.y);
    for (let r = 3; r <= 16; r++) {
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * Math.PI * 2 + r * 0.4 + face;
        const tx = Math.round(originX + Math.cos(ang) * r - tw / 2);
        const ty = Math.round(originY + Math.sin(ang) * r - th / 2);
        if (!w.grid.inBounds(tx, ty) || !w.grid.inBounds(tx + tw, ty + th)) continue;
        // Leave a lane around the footprint so the base does not self-wall.
        if (!w.grid.canPlace(tx - 1, ty - 1, tw + 2, th + 2)) continue;
        if (canPlaceBuilding(w, this.pid, defId, tx, ty, false).ok) return { tx, ty };
      }
    }
    return null;
  }

  // -- army production -----------------------------------------------------

  private manageArmyProduction(w: World, buildings: Entity[], army: Entity[], armySupply: number): void {
    const me = w.players[this.pid];
    const persona = this.persona!;
    const info = FACTIONS[me.faction];
    // Melee and artillery are dead weight against aircraft, so once the enemy
    // fields any, only build what can shoot back.
    const enemyAir = w.entities.some(
      (e) => e.alive && e.kind === EKind.Unit && w.isHostile(this.pid, e.owner) && unitDef(e.defId).flying,
    );

    // Current mix by supply, counting what is already queued.
    const have: Record<Role, number> = {
      Line: 0, Breacher: 0, Skirmisher: 0, Infiltrator: 0, Heavy: 0, Siege: 0, Air: 0, Support: 0,
    };
    let total = 0;
    let healers = 0;
    for (const e of army) {
      const u = unitDef(e.defId);
      have[roleOf(u)] += u.supply;
      total += u.supply;
      if (u.heals) healers++;
    }
    const producers = buildings.filter((b) => {
      if (b.underConstruction) return false;
      const def = buildingDef(b.defId);
      return !def.isHQ && def.produces.length > 0;
    });
    for (const b of producers) {
      for (const q of b.queue) {
        const u = unitDef(q.defId);
        if (u.isUpgrade || u.worker) continue;
        have[roleOf(u)] += u.supply;
        total += u.supply;
        if (u.heals) healers++;
      }
    }
    // Tech buildings first: they need the scarcer, pricier picks, and the
    // barracks would otherwise spend every scrap the moment it lands.
    producers.sort((a, c) => {
      const ta = a.defId === info.techBuilding ? 0 : 1;
      const tc = c.defId === info.techBuilding ? 0 : 1;
      return ta - tc || a.id - c.id;
    });

    const weights = this.counterWeights(DOCTRINES[persona.doctrine]);
    const roles = new Set<Role>();
    for (const b of producers) {
      for (const id of buildingDef(b.defId).produces) {
        const u = unitDef(id);
        if (!u.isUpgrade && !u.worker) roles.add(roleOf(u));
      }
    }
    let weightSum = 0;
    for (const r of roles) weightSum += weights[r];

    const guarded = armySupply >= this.guardSupply(w);
    // Extra scrap set aside this update for a pricier pick elsewhere.
    const hold = { scrap: this.reserve.scrap, lumen: this.reserve.lumen };
    const spare = (scrap: number, lumen: number) => {
      if (!guarded) return me.scrap >= scrap && me.lumen >= lumen;
      return me.scrap - scrap >= hold.scrap && me.lumen - lumen >= hold.lumen;
    };

    for (const b of producers) {
      const def = buildingDef(b.defId);
      const isTech = b.defId === info.techBuilding;
      if (b.queue.length >= 2) continue;

      // Research once there is an army to protect and money to spare.
      if (isTech && guarded && w.tick >= persona.upgradeTick && armySupply >= this.profile.upgradeArmy) {
        const ups = def.produces.filter((id) => unitDef(id).isUpgrade);
        ups.sort((a, c) => {
          const wa = unitDef(a).upgradeKind === 'weapon' ? 0 : 1;
          const wc = unitDef(c).upgradeKind === 'weapon' ? 0 : 1;
          return persona.weaponFirst ? wa - wc : wc - wa;
        });
        let researching = false;
        let wantsUp: UnitDef | null = null;
        for (const id of ups) {
          const u = unitDef(id);
          if (u.upgradeKind === 'weapon' ? me.techWeapon >= 1 : me.techArmor >= 1) continue;
          wantsUp = u;
          if (spare(u.costScrap + 30, u.costLumen + 10) && enqueueUnit(w, b, id).ok) researching = true;
          break;
        }
        if (researching) continue;
        if (wantsUp && me.lumen >= wantsUp.costLumen) {
          // Save the scrap for it rather than let the barracks eat it.
          hold.scrap += wantsUp.costScrap;
          continue;
        }
      }

      let options = def.produces.filter((id) => {
        const u = unitDef(id);
        if (u.isUpgrade || u.worker) return false;
        if (u.heals && (healers + 1) * 7 > army.length) return false;
        return !enemyAir || u.flying || (u.ranged && u.role !== 'Siege');
      });
      if (options.length === 0) options = def.produces.filter((id) => !unitDef(id).isUpgrade && !unitDef(id).worker);
      // Lumen comes in slowly; skip what cannot be paid for in it.
      options = options.filter((id) => me.lumen >= unitDef(id).costLumen);
      if (options.length === 0) continue;

      // The role furthest below its doctrine share is next. Waiting on that
      // pick (instead of grabbing whatever is cheapest) keeps the mix honest.
      let pick = options[0];
      let bestGap = -Infinity;
      for (const id of options) {
        const r = roleOf(unitDef(id));
        const share = total > 0 ? have[r] / total : 0;
        const gap = weights[r] / Math.max(0.001, weightSum) - share;
        if (gap > bestGap) {
          bestGap = gap;
          pick = id;
        }
      }
      const u = unitDef(pick);
      if (spare(u.costScrap, u.costLumen) && enqueueUnit(w, b, pick).ok) {
        have[roleOf(u)] += u.supply;
        total += u.supply;
        if (u.heals) healers++;
      } else if (isTech && guarded) {
        // Bank for the tech unit instead of letting cheap infantry soak it up.
        hold.scrap += u.costScrap;
      }
    }
  }

  /**
   * Leans the doctrine toward what beats the enemy army actually seen:
   * aircraft against artillery (which cannot shoot up), artillery against
   * slow melee, heavies against massed light infantry.
   */
  private counterWeights(base: Record<Role, number>): Record<Role, number> {
    const k = this.profile.adapt;
    if (k <= 0) return base;
    const m = this.enemyMix;
    const total = Object.values(m).reduce((a, b) => a + b, 0);
    if (total < 0.3) return base;
    const share = (r: Role) => m[r] / total;
    const out = { ...base };
    out.Air += k * 6 * share('Siege');
    out.Skirmisher += k * 2 * share('Siege');
    out.Siege += k * 4 * (share('Breacher') + share('Heavy'));
    out.Heavy += k * 3 * (share('Line') + share('Skirmisher'));
    out.Line += k * 3 * share('Air');
    return out;
  }

  // -- army movement -------------------------------------------------------

  /**
   * Picks the gathering point for new units: a short walk out of the main
   * base along the road toward the nearest enemy, and points every
   * production building's rally there.
   */
  private updateRally(w: World, me: Player, buildings: Entity[]): void {
    if (w.tick - this.rallyTick >= TICK_RATE * 10 || this.rallyX === 0) {
      const hq = this.mainBase(w, buildings);
      const enemy = hq ? w.nearestEnemy(this.pid, hq.x, hq.y) : null;
      if (hq && enemy) {
        const p = this.pointAlong(w, hq.x, hq.y, enemy.startX, enemy.startY, TILE * 8);
        this.rallyX = p.x;
        this.rallyY = p.y;
      } else if (hq) {
        this.rallyX = hq.x;
        this.rallyY = hq.y + TILE * 4;
      } else {
        this.rallyX = me.startX;
        this.rallyY = me.startY;
      }
      this.rallyTick = w.tick;
    }
    for (const b of buildings) {
      const def = buildingDef(b.defId);
      if (def.isHQ || def.produces.length === 0) continue;
      b.rallyX = this.rallyX;
      b.rallyY = this.rallyY;
    }
  }

  /** The point `along` world units down the walking route from one place to another. */
  private pointAlong(w: World, fx: number, fy: number, tx: number, ty: number, along: number) {
    const path = this.routeBetween(w, fx, fy, tx, ty);
    let px = fx;
    let py = fy;
    let left = along;
    for (let i = 0; i < path.length; i += 2) {
      const seg = dist(px, py, path[i], path[i + 1]);
      if (seg >= left) {
        const f = left / Math.max(seg, 0.001);
        return { x: px + (path[i] - px) * f, y: py + (path[i + 1] - py) * f };
      }
      left -= seg;
      px = path[i];
      py = path[i + 1];
    }
    return { x: px, y: py };
  }

  private routeBetween(w: World, fx: number, fy: number, tx: number, ty: number): number[] {
    const path = w.pf.find(w.grid, fx, fy, tx, ty, w.grid.w * w.grid.h, true);
    if (path.length > 0) return path;
    return [tx, ty];
  }

  /** Splits a route into marching legs about `step` apart. */
  private densify(fx: number, fy: number, path: number[], step: number): number[] {
    const out: number[] = [];
    let px = fx;
    let py = fy;
    for (let i = 0; i < path.length; i += 2) {
      const nx = path[i];
      const ny = path[i + 1];
      const seg = dist(px, py, nx, ny);
      const n = Math.max(1, Math.round(seg / step));
      for (let k = 1; k <= n; k++) out.push(px + ((nx - px) * k) / n, py + ((ny - py) * k) / n);
      px = nx;
      py = ny;
    }
    return out;
  }

  private setState(w: World, s: ArmyState): void {
    this.state = s;
    this.stateTick = w.tick;
  }

  private order(w: World, u: Entity, kind: 'attackMove' | 'move', x: number, y: number): void {
    u.order.kind = kind;
    u.order.targetId = -1;
    setMoveTarget(w, u, x, y);
  }

  /** Sends a unit to (x, y) unless it is already headed there or fighting. */
  private steer(w: World, u: Entity, x: number, y: number, slack = TILE * 3): void {
    const k = u.order.kind;
    if (k === 'attack') return;
    if (k === 'idle') {
      if (dist(u.x, u.y, x, y) > slack) this.order(w, u, 'attackMove', x, y);
      return;
    }
    if (dist(u.order.tx, u.order.ty, x, y) > slack) this.order(w, u, 'attackMove', x, y);
  }

  private manageAggression(w: World, me: Player, army: Entity[], armySupply: number, buildings: Entity[]): void {
    const p = this.profile;
    const persona = this.persona!;
    // Drop the dead from the push.
    for (const id of [...this.group]) if (!w.get(id)) this.group.delete(id);

    if (this.state === 'home') {
      const maxed = me.supplyUsed >= 104;
      const ready =
        w.tick >= this.pushNotBefore &&
        ((w.tick >= persona.firstPushTick && armySupply >= this.nextPushSupply) ||
          // A fresh look at the enemy shows it has run dry: go and finish it.
          (w.tick >= persona.firstPushTick && w.tick - this.lastLookTick < MINUTE &&
            armySupply >= 16 && armySupply >= this.enemySeen * 2.5) ||
          (maxed && armySupply >= 30));
      if (!ready) {
        this.readySince = -1;
        return;
      }
      if (this.readySince < 0) this.readySince = w.tick;
      // Wait (a while) for a better moment than marching into a bigger army.
      if (!maxed && armySupply < this.enemySeen * persona.nerve && w.tick < this.readySince + MINUTE * 2) return;
      if (this.homeThreatValue > 150) return;
      this.readySince = -1;
      const target = this.chooseTarget(w, me.startX, me.startY);
      if (!target) return;
      this.targetPid = target.id;
      const aim = this.aimPoint(w, target.id, this.rallyX, this.rallyY) ?? { x: target.startX, y: target.startY };
      this.targetX = aim.x;
      this.targetY = aim.y;
      const hq = this.mainBase(w, buildings);
      const from = hq ?? { x: me.startX, y: me.startY };
      const stage = this.pointAlong(w, from.x, from.y, aim.x, aim.y, TILE * 13);
      this.stageX = stage.x;
      this.stageY = stage.y;
      this.group = new Set(army.filter((u) => u.id !== this.scoutId).map((u) => u.id));
      this.groupPeak = this.groupValue(w);
      for (const u of army) if (this.group.has(u.id)) this.order(w, u, 'attackMove', this.stageX, this.stageY);
      this.setState(w, 'gather');
      return;
    }

    if (this.group.size === 0) {
      this.endPush(w, this.profile.pushGrowth);
      return;
    }

    // New arrivals join a push that has not left yet.
    if (this.state === 'gather') {
      for (const u of army) if (u.id !== this.scoutId) this.group.add(u.id);
    }

    let groupSupply = 0;
    let cx = 0;
    let cy = 0;
    let slowest = Infinity;
    const members: Entity[] = [];
    for (const id of this.group) {
      const u = w.get(id)!;
      const def = unitDef(u.defId);
      members.push(u);
      groupSupply += def.supply;
      cx += u.x * def.supply;
      cy += u.y * def.supply;
      slowest = Math.min(slowest, def.speed);
    }
    cx /= groupSupply;
    cy /= groupSupply;
    const value = this.groupValue(w);
    this.groupPeak = Math.max(this.groupPeak, value);

    if (this.state === 'retreat') {
      let home = 0;
      for (const u of members) {
        if (dist(u.x, u.y, this.rallyX, this.rallyY) < TILE * 8) home += unitDef(u.defId).supply;
        else if (u.order.kind !== 'move' || dist(u.order.tx, u.order.ty, this.rallyX, this.rallyY) > TILE * 2) {
          this.order(w, u, 'move', this.rallyX, this.rallyY);
        }
      }
      if (home >= groupSupply * 0.7 || w.tick - this.stateTick > TICK_RATE * 40) this.endPush(w, Math.round(this.profile.pushGrowth / 2));
      return;
    }

    if (this.state === 'gather') {
      if (this.homeThreatValue > Math.max(150, value * 0.25)) {
        // Defend first; the push can wait.
        this.endPush(w, 0, 0);
        return;
      }
      let near = 0;
      for (const u of members) {
        const d = dist(u.x, u.y, this.stageX, this.stageY);
        if (d < TILE * 7) near += unitDef(u.defId).supply;
        else this.steer(w, u, this.stageX, this.stageY);
      }
      const waited = w.tick - this.stateTick;
      if (near >= groupSupply * p.gatherFraction || waited > p.gatherSeconds * TICK_RATE) {
        this.planRoute(w, this.stageX, this.stageY);
        this.setState(w, 'advance');
        w.notice(`${me.name} is on the move`, this.pid);
      }
      return;
    }

    // -- advancing ----------------------------------------------------------
    let target = this.targetPid === 0 ? null : w.players[this.targetPid];
    if (!target || target.defeated || w.areAllied(this.pid, target.id)) {
      target = this.chooseTarget(w, cx, cy);
      this.targetPid = target ? target.id : 0;
      if (!target) {
        this.endPush(w, this.profile.pushGrowth);
        return;
      }
      const aim = this.aimPoint(w, target.id, cx, cy) ?? { x: target.startX, y: target.startY };
      this.targetX = aim.x;
      this.targetY = aim.y;
      this.planRoute(w, cx, cy);
    }

    // Who is near the army, on both sides.
    const contact = this.contactNear(w, cx, cy, TILE * 11);
    const fight = this.localBalance(w, contact ? contact.x : cx, contact ? contact.y : cy, TILE * 12);

    // Retreat when the fight has turned and the push has bled.
    const lost = this.groupPeak > 0 ? 1 - value / this.groupPeak : 0;
    if (
      (lost >= persona.retreatLoss && fight.enemy > fight.mine * p.retreatRatio) ||
      (Number.isFinite(p.retreatRatio) && lost >= 0.12 && fight.enemy > fight.mine * 1.7)
    ) {
      this.setState(w, 'retreat');
      for (const u of members) this.order(w, u, 'move', this.rallyX, this.rallyY);
      return;
    }
    // A big raid at home recalls an army that is not yet committed.
    if (!contact && this.homeThreat && this.homeThreatValue > 300) {
      const homeDefence = this.homeDefenceValue(w, army);
      if (this.homeThreatValue > homeDefence * 1.3) {
        this.setState(w, 'retreat');
        for (const u of members) this.order(w, u, 'move', this.rallyX, this.rallyY);
        return;
      }
    }

    if (contact) {
      // Everyone converges on the fight rather than trickling past it.
      for (const u of members) this.steer(w, u, contact.x, contact.y, TILE * 6);
      this.wasInContact = true;
      return;
    }
    if (this.wasInContact) {
      // Fight over: pick the next objective from where the army now stands.
      this.wasInContact = false;
      const aim = this.aimPoint(w, this.targetPid as PlayerId, cx, cy);
      if (aim) {
        this.targetX = aim.x;
        this.targetY = aim.y;
      }
      this.planRoute(w, cx, cy);
    }

    // Reinforcements waiting at home join as a batch, not one at a time.
    if (!this.homeThreat) {
      let homeSupply = 0;
      const home: Entity[] = [];
      for (const u of army) {
        if (this.group.has(u.id) || u.id === this.scoutId) continue;
        homeSupply += unitDef(u.defId).supply;
        home.push(u);
      }
      const reserveFloor = Math.min(this.guardSupply(w) * 0.3, 8);
      if (homeSupply - reserveFloor >= Math.max(8, groupSupply * 0.3)) {
        for (const u of home) this.group.add(u.id);
      }
    }

    if (this.routeIdx * 2 >= this.route.length) {
      // Reached the objective: on to the next structure.
      const aim = this.aimPoint(w, this.targetPid as PlayerId, cx, cy);
      if (!aim) {
        // Nothing left standing for this enemy that we know of; try another.
        this.targetPid = 0;
        return;
      }
      this.targetX = aim.x;
      this.targetY = aim.y;
      this.planRoute(w, cx, cy);
    }

    const wx = this.route[this.routeIdx * 2];
    const wy = this.route[this.routeIdx * 2 + 1];
    if (!p.cohesive) {
      // Green commanders just point at the objective.
      for (const u of members) this.steer(w, u, this.targetX, this.targetY, TILE * 4);
      this.routeIdx = this.route.length;
      return;
    }
    let atWaypoint = 0;
    for (const u of members) {
      if (dist(u.x, u.y, wx, wy) < TILE * 5) atWaypoint += unitDef(u.defId).supply;
      this.steer(w, u, wx, wy);
    }
    const legTicks = TICK_RATE * (6 + (2 * TILE * 8) / Math.max(30, slowest));
    if (atWaypoint >= groupSupply * 0.7 || w.tick - this.routeTick > legTicks) {
      this.routeIdx++;
      this.routeTick = w.tick;
    }
  }

  /** Lays out the march from (fx, fy) to the current objective. */
  private planRoute(w: World, fx: number, fy: number): void {
    const path = this.routeBetween(w, fx, fy, this.targetX, this.targetY);
    this.route = this.densify(fx, fy, path, TILE * 8);
    this.routeIdx = 0;
    this.routeTick = w.tick;
  }

  /** Ends the current push; the next waits a while and needs `growth` more supply. */
  private endPush(w: World, growth: number, cooldownSeconds = 35): void {
    this.setState(w, 'home');
    this.group.clear();
    this.wasInContact = false;
    this.targetPid = 0;
    this.nextPushSupply += growth;
    this.nextPushSupply = Math.min(this.nextPushSupply, 70);
    this.pushNotBefore = w.tick + cooldownSeconds * TICK_RATE;
  }

  private groupValue(w: World): number {
    let v = 0;
    for (const id of this.group) {
      const u = w.get(id);
      if (u) v += entityValue(u);
    }
    return v;
  }

  private homeDefenceValue(w: World, army: Entity[]): number {
    let v = 0;
    for (const u of army) if (!this.group.has(u.id)) v += entityValue(u);
    for (const e of w.entities) {
      if (e.alive && e.owner === this.pid && e.kind === EKind.Building) v += entityValue(e);
    }
    return v;
  }

  /** Nearest hostile fighter (or any structure) to a point, within a radius. */
  private contactNear(w: World, x: number, y: number, radius: number): Entity | null {
    let best: Entity | null = null;
    let bestD = radius;
    for (const id of w.near(x, y, radius)) {
      const e = w.byId.get(id);
      if (!e || !e.alive || !w.isHostile(this.pid, e.owner)) continue;
      if (e.kind === EKind.Resource) continue;
      const d = dist(e.x, e.y, x, y);
      // Structures and workers count only once the army is right on them.
      const fighter = e.kind === EKind.Unit ? !unitDef(e.defId).worker : buildingDef(e.defId).attack !== null;
      const dd = fighter ? d : d + TILE * 4;
      if (dd < bestD) {
        bestD = dd;
        best = e;
      }
    }
    return best;
  }

  /** Army value for each side around a point. */
  private localBalance(w: World, x: number, y: number, radius: number) {
    let mine = 0;
    let enemy = 0;
    for (const id of w.near(x, y, radius)) {
      const e = w.byId.get(id);
      if (!e || !e.alive || e.owner === 0) continue;
      if (dist(e.x, e.y, x, y) > radius) continue;
      if (e.owner === this.pid || w.areAllied(this.pid, e.owner)) {
        if (e.kind === EKind.Unit) mine += entityValue(e);
      } else {
        enemy += entityValue(e);
      }
    }
    return { mine, enemy };
  }

  /**
   * The next thing to march on for an enemy: its structure nearest the army,
   * so an expansion on the way is hit first and a scattered base is cleaned
   * up rather than abandoned once the HQ falls.
   */
  private aimPoint(w: World, pid: PlayerId, fromX: number, fromY: number): { x: number; y: number } | null {
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const e of w.entities) {
      if (!e.alive || e.owner !== pid || e.kind !== EKind.Building) continue;
      const d = dist(e.x, e.y, fromX, fromY);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) {
      // No structures: hunt the survivors.
      for (const e of w.entities) {
        if (!e.alive || e.owner !== pid || e.kind !== EKind.Unit) continue;
        const d = dist(e.x, e.y, fromX, fromY);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
    }
    return best ? { x: best.x, y: best.y } : null;
  }

  /**
   * Scores live enemies by distance and weakness. Closer and weaker wins, so
   * an eight-player free-for-all does not have everyone beeline one victim.
   */
  private chooseTarget(w: World, fromX: number, fromY: number) {
    const enemies = w.enemiesOf(this.pid);
    if (enemies.length === 0) return null;

    let best = enemies[0];
    let bestScore = -Infinity;
    for (const p of enemies) {
      const d = dist(p.startX, p.startY, fromX, fromY) / TILE;
      // Supply is a cheap proxy for how much army is waiting for us.
      const score = -d * 1.5 - p.supplyUsed * 0.8;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  // -- scouting ------------------------------------------------------------

  /**
   * Now and then walks one fast unit past the nearest enemy base and back, so
   * the standing army can be sized against what the enemy actually has.
   */
  private manageScout(w: World, army: Entity[]): void {
    if (this.nextScoutTick === 0) this.nextScoutTick = this.persona!.scoutTick;
    const scout = this.scoutId === -1 ? undefined : w.get(this.scoutId);
    if (scout) {
      const enemy = w.nearestEnemy(this.pid, scout.x, scout.y);
      if (!this.scoutReturning && (!enemy || scout.order.kind === 'idle' || scout.hp < scout.maxHp * 0.6 ||
          dist(scout.x, scout.y, enemy.startX, enemy.startY) < TILE * 6)) {
        this.scoutReturning = true;
        this.order(w, scout, 'move', this.rallyX, this.rallyY);
      } else if (this.scoutReturning && (scout.order.kind === 'idle' ||
          dist(scout.x, scout.y, this.rallyX, this.rallyY) < TILE * 4)) {
        this.scoutId = -1;
      }
      return;
    }
    this.scoutId = -1;
    if (w.tick < this.nextScoutTick || this.state !== 'home' || this.homeThreat) return;
    let best: Entity | null = null;
    for (const u of army) {
      const d = unitDef(u.defId);
      if (d.heals || this.group.has(u.id)) continue;
      if (!best || d.speed > unitDef(best.defId).speed) best = u;
    }
    if (!best) return;
    const enemy = w.nearestEnemy(this.pid, best.x, best.y);
    if (!enemy) return;
    this.scoutId = best.id;
    this.scoutReturning = false;
    this.nextScoutTick = w.tick + Math.round(1.75 * MINUTE);
    this.order(w, best, 'move', enemy.startX, enemy.startY);
  }

  // -- defence -------------------------------------------------------------

  /** Finds the most pressing hostile inside any of our bases. */
  private findHomeThreat(w: World, buildings: Entity[]): void {
    this.homeThreat = null;
    this.homeThreatValue = 0;
    const counted = new Set<number>();
    const hostiles: Entity[] = [];
    let sx = 0;
    let sy = 0;
    let sv = 0;
    for (const b of buildings) {
      const r = buildingDef(b.defId).isHQ ? TILE * 15 : TILE * 10;
      for (const id of w.near(b.x, b.y, r)) {
        const e = w.byId.get(id);
        if (!e || !e.alive || !w.isHostile(this.pid, e.owner)) continue;
        if (e.kind === EKind.Resource) continue;
        // A lone scout or builder is not worth pulling the army for.
        if (e.kind === EKind.Unit && unitDef(e.defId).worker) continue;
        const d = dist(e.x, e.y, b.x, b.y);
        if (d > r) continue;
        if (counted.has(e.id)) continue;
        counted.add(e.id);
        const v = entityValue(e) + (e.kind === EKind.Building ? 50 : 20);
        this.homeThreatValue += v;
        hostiles.push(e);
        sx += e.x * v;
        sy += e.y * v;
        sv += v;
      }
    }
    if (hostiles.length === 0) return;
    // Aim at the heart of the raid, not at whichever outrider crossed the
    // line first: chasing the first scout drags the defence into the main
    // force piecemeal.
    sx /= sv;
    sy /= sv;
    let bestD = Infinity;
    for (const e of hostiles) {
      const d = dist(e.x, e.y, sx, sy);
      if (d < bestD) {
        bestD = d;
        this.homeThreat = e;
      }
    }
  }

  /**
   * Answers anything inside the base with the units at home, and walks them
   * back to the rally point afterwards instead of letting them chase a
   * retreating enemy across the map.
   */
  private defendHome(w: World, army: Entity[], buildings: Entity[]): void {
    const threat = this.homeThreat;
    const home = army.filter((u) => (!this.group.has(u.id) || this.state === 'home') && u.id !== this.scoutId);
    // Answer in proportion: a lone scout gets a couple of units, not the
    // whole army chasing it out of the base.
    const responders = new Set<number>();
    if (threat) {
      const byRange = [...home].sort(
        (a, c) => dist(a.x, a.y, threat.x, threat.y) - dist(c.x, c.y, threat.x, threat.y) || a.id - c.id,
      );
      let sent = 0;
      for (const u of byRange) {
        if (sent >= this.homeThreatValue * 2.5 + 60) break;
        responders.add(u.id);
        sent += entityValue(u);
      }
    }
    for (const u of home) {
      if (responders.has(u.id)) {
        this.steer(w, u, threat!.x, threat!.y, TILE * 5);
        continue;
      }
      // Leash: too far from every building means it is chasing; come home.
      let nearest = Infinity;
      for (const b of buildings) nearest = Math.min(nearest, dist(u.x, u.y, b.x, b.y));
      const away = dist(u.x, u.y, this.rallyX, this.rallyY);
      if (nearest > TILE * 20) {
        if (u.order.kind !== 'move' || dist(u.order.tx, u.order.ty, this.rallyX, this.rallyY) > TILE * 2) {
          this.order(w, u, 'move', this.rallyX, this.rallyY);
        }
      } else if (u.order.kind === 'idle' && away > TILE * 7) {
        this.order(w, u, 'attackMove', this.rallyX, this.rallyY);
      }
    }
  }
}
