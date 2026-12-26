import { Grid, TILE, tileCenter, worldToTile } from '../engine/grid';
import { PathFinder } from '../engine/pathfind';
import { SpatialHash } from '../engine/spatial';
import { Rng, dist } from '../engine/math';
import {
  BUILD_RATE_PER_WORKER,
  FACTIONS,
  LUMEN_VENT_AMOUNT,
  SCRAP_FIELD_AMOUNT,
  STARTING_LUMEN,
  STARTING_SCRAP,
  buildingDef,
  isUnitDef,
  unitDef,
} from './defs';
import type { BuildingDef, UnitDef } from './defs';
import type { SoundId } from '../audio/sound';
import {
  EKind,
  SUPPLY_CAP_MAX,
  idleOrder,
} from './types';
import type {
  Effect,
  Entity,
  FactionId,
  Owner,
  Player,
  PlayerId,
  Projectile,
  ResourceKind,
} from './types';

/**
 * Above this many live effects, new floating damage numbers are dropped.
 * Explosions and hit sparks still spawn — they carry more information per
 * pixel than a stream of two-digit numbers.
 */
const DMG_TEXT_BUDGET = 150;

/** Colour of floating "+N scrap" payouts. */
const SCRAP_GAIN_COLOR = '#ffcf5a';

export interface PlayerSetup {
  id: PlayerId;
  faction: FactionId;
  /** Players sharing a team never fight each other and share vision. */
  team: number;
  isAI: boolean;
  name?: string;
}

export interface WorldOptions {
  grid: Grid;
  seed: number;
  players: PlayerSetup[];
}

export class World {
  readonly grid: Grid;
  readonly rng: Rng;
  readonly pf: PathFinder;
  readonly spatial: SpatialHash;

  readonly entities: Entity[] = [];
  readonly byId = new Map<number, Entity>();
  readonly projectiles: Projectile[] = [];
  readonly effects: Effect[] = [];
  readonly players: Record<PlayerId, Player>;
  /** Exactly the player slots in play this match, ascending. */
  readonly playerIds: PlayerId[];

  tick = 0;
  /** 0 while the match is live, otherwise a surviving member of the winning team. */
  winner: 0 | PlayerId = 0;
  /** 0 while the match is live, otherwise the winning team number. */
  winnerTeam = 0;
  /** Short, human-readable notices for the HUD ticker. */
  readonly notices: { text: string; tick: number; player: Owner }[] = [];
  /**
   * Sound cues raised this tick. The simulation never touches Web Audio — it
   * only names what happened, and the audio layer drains this each frame.
   *
   * Each cue carries who it belongs to. Owner 0 is a world event everyone
   * hears (an explosion); anything else is private to that player, so eight
   * people are not all listening to each other's production chimes.
   */
  readonly soundQueue: { id: SoundId; owner: Owner }[] = [];

  private nextId = 1;
  private scratch: number[] = [];

  constructor(opts: WorldOptions) {
    this.grid = opts.grid;
    this.rng = new Rng(opts.seed);
    this.pf = new PathFinder(opts.grid.w, opts.grid.h);
    this.spatial = new SpatialHash(opts.grid.worldW, opts.grid.worldH, TILE * 3);

    const mk = (s: PlayerSetup): Player => ({
      id: s.id,
      faction: s.faction,
      isAI: s.isAI,
      defeated: false,
      scrap: STARTING_SCRAP,
      lumen: STARTING_LUMEN,
      supplyUsed: 0,
      supplyCap: 0,
      fog: new Uint8Array(opts.grid.w * opts.grid.h),
      scrapMined: 0,
      lumenMined: 0,
      unitsBuilt: 0,
      unitsLost: 0,
      startX: 0,
      startY: 0,
      team: s.team,
      name: s.name ?? `Player ${s.id}`,
      techWeapon: 0,
      techArmor: 0,
    });

    this.players = {} as Record<PlayerId, Player>;
    this.playerIds = opts.players.map((s) => s.id).sort((a, b) => a - b);
    for (const s of opts.players) this.players[s.id] = mk(s);
  }

  // -- alliances -----------------------------------------------------------

  /**
   * Two owners are allied when they share a team. Neutral (0) is allied with
   * nobody, and a player is always allied with themselves.
   */
  areAllied(a: Owner, b: Owner): boolean {
    if (a === 0 || b === 0) return false;
    if (a === b) return true;
    return this.players[a].team === this.players[b].team;
  }

  /** True when `b` is a legal target for `a` — a live, non-allied owner. */
  isHostile(a: Owner, b: Owner): boolean {
    if (a === 0 || b === 0) return false;
    return !this.areAllied(a, b);
  }

  /** Every live player not allied with `pid`. */
  enemiesOf(pid: PlayerId): Player[] {
    const out: Player[] = [];
    for (const id of this.playerIds) {
      const p = this.players[id];
      if (p.defeated || this.areAllied(pid, id)) continue;
      out.push(p);
    }
    return out;
  }

  /** The nearest live enemy start position, for AI targeting. */
  nearestEnemy(pid: PlayerId, x: number, y: number): Player | null {
    let best: Player | null = null;
    let bestD = Infinity;
    for (const p of this.enemiesOf(pid)) {
      const d = dist(p.startX, p.startY, x, y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // -- entity lifecycle ----------------------------------------------------

  private baseEntity(kind: EKind, defId: string, owner: Owner, x: number, y: number): Entity {
    const e: Entity = {
      id: this.nextId++,
      alive: true,
      kind,
      defId,
      owner,
      x,
      y,
      px: x,
      py: y,
      radius: 8,
      facing: 0,
      hp: 1,
      maxHp: 1,
      lastHitTick: -1_000_000,
      order: idleOrder(),
      path: [],
      pathIdx: 0,
      repathCd: 0,
      stuckTicks: 0,
      attackCd: 0,
      healCd: 0,
      harvestTimer: 0,
      cargo: 0,
      cargoKind: null,
      nodeId: -1,
      depotId: -1,
      underConstruction: false,
      buildProgress: 1,
      buildRemaining: 0,
      buildTotal: 0,
      queue: [],
      rallyX: x,
      rallyY: y,
      // This is the only entity construction site, so both fields are total.
      // If either were left undefined, `mobility !== 'anchored'` would be true
      // for everything and every drop-off, supply source and production
      // building in the game would quietly switch off.
      mobility: 'anchored',
      phaseTimer: 0,
      tileX: 0,
      tileY: 0,
      tileW: 0,
      tileH: 0,
      amount: 0,
      resKind: 'scrap',
    };
    this.entities.push(e);
    this.byId.set(e.id, e);
    return e;
  }

  spawnUnit(defId: string, owner: PlayerId, x: number, y: number): Entity {
    const def = unitDef(defId);
    const e = this.baseEntity(EKind.Unit, defId, owner, x, y);
    e.hp = def.hp;
    e.maxHp = def.hp;
    e.radius = def.radius;
    e.facing = this.rng.range(0, Math.PI * 2);
    this.players[owner].unitsBuilt++;
    return e;
  }

  /**
   * Places a structure. `complete` spawns it finished (used for starting
   * bases); otherwise it begins as a foundation that workers must finish.
   */
  spawnBuilding(
    defId: string,
    owner: PlayerId,
    tileX: number,
    tileY: number,
    complete: boolean,
  ): Entity {
    const def = buildingDef(defId);
    const cx = tileX * TILE + (def.tilesW * TILE) / 2;
    const cy = tileY * TILE + (def.tilesH * TILE) / 2;
    const e = this.baseEntity(EKind.Building, defId, owner, cx, cy);
    e.maxHp = def.hp;
    e.radius = (Math.max(def.tilesW, def.tilesH) * TILE) / 2;
    e.tileX = tileX;
    e.tileY = tileY;
    e.tileW = def.tilesW;
    e.tileH = def.tilesH;
    e.underConstruction = !complete;
    e.buildProgress = complete ? 1 : 0;
    e.buildTotal = def.buildTime;
    e.buildRemaining = complete ? 0 : def.buildTime;
    // Foundations start at a sliver of health and heal in as they are built.
    e.hp = complete ? def.hp : Math.max(1, Math.round(def.hp * 0.08));
    e.rallyX = cx;
    e.rallyY = cy + def.tilesH * TILE * 0.8;
    this.grid.setBlocked(tileX, tileY, def.tilesW, def.tilesH, true);
    return e;
  }

  spawnResource(kind: ResourceKind, tileX: number, tileY: number): Entity {
    const cx = tileCenter(tileX);
    const cy = tileCenter(tileY);
    const e = this.baseEntity(EKind.Resource, kind === 'scrap' ? 'scrapField' : 'lumenVent', 0, cx, cy);
    e.resKind = kind;
    e.amount = kind === 'scrap' ? SCRAP_FIELD_AMOUNT : LUMEN_VENT_AMOUNT;
    e.maxHp = e.amount;
    e.hp = e.amount;
    e.radius = kind === 'scrap' ? 11 : 12;
    e.tileX = tileX;
    e.tileY = tileY;
    e.tileW = 1;
    e.tileH = 1;
    // Resource fields block construction but units can walk over them.
    return e;
  }

  get(id: number): Entity | undefined {
    const e = this.byId.get(id);
    return e && e.alive ? e : undefined;
  }

  notice(text: string, player: Owner): void {
    this.notices.push({ text, tick: this.tick, player });
    if (this.notices.length > 40) this.notices.shift();
  }

  /** Raises a sound cue. Capped so a big battle cannot flood the queue. */
  cue(id: SoundId, owner: Owner = 0): void {
    if (this.soundQueue.length < 24) this.soundQueue.push({ id, owner });
  }

  // -- queries -------------------------------------------------------------

  unitDefOf(e: Entity): UnitDef | null {
    return e.kind === EKind.Unit ? unitDef(e.defId) : null;
  }

  buildingDefOf(e: Entity): BuildingDef | null {
    return e.kind === EKind.Building ? buildingDef(e.defId) : null;
  }

  /** Edge-to-edge distance; negative when the two shapes overlap. */
  edgeDist(a: Entity, b: Entity): number {
    return dist(a.x, a.y, b.x, b.y) - a.radius - b.radius;
  }

  sightOf(e: Entity): number {
    if (e.kind === EKind.Unit) return unitDef(e.defId).sight;
    if (e.kind === EKind.Building) {
      const def = buildingDef(e.defId);
      if (e.mobility !== 'anchored' && def.mobile) return def.sight * def.mobile.sightMul;
      return def.sight;
    }
    return 0;
  }

  /** Ids within `radius` world units of a point. Reuses a shared buffer. */
  near(x: number, y: number, radius: number): number[] {
    return this.spatial.query(x, y, radius, this.scratch);
  }

  nearestDropOff(owner: PlayerId, x: number, y: number): Entity | null {
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const e of this.entities) {
      if (!e.alive || e.owner !== owner || e.kind !== EKind.Building) continue;
      if (e.underConstruction) continue;
      if (e.mobility !== 'anchored') continue;
      if (!buildingDef(e.defId).dropOff) continue;
      const d = dist(e.x, e.y, x, y);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  hasCompleted(owner: PlayerId, defId: string): boolean {
    for (const e of this.entities) {
      if (e.alive && e.owner === owner && e.kind === EKind.Building && e.defId === defId && !e.underConstruction) {
        return true;
      }
    }
    return false;
  }

  countOwned(owner: PlayerId, defId: string, includeUnderConstruction = true): number {
    let n = 0;
    for (const e of this.entities) {
      if (!e.alive || e.owner !== owner || e.defId !== defId) continue;
      if (!includeUnderConstruction && e.underConstruction) continue;
      n++;
    }
    return n;
  }

  factionOf(owner: PlayerId) {
    return FACTIONS[this.players[owner].faction];
  }

  // -- resources -----------------------------------------------------------

  canAfford(owner: PlayerId, scrap: number, lumen: number): boolean {
    const p = this.players[owner];
    return p.scrap >= scrap && p.lumen >= lumen;
  }

  pay(owner: PlayerId, scrap: number, lumen: number): void {
    const p = this.players[owner];
    p.scrap -= scrap;
    p.lumen -= lumen;
  }

  refund(owner: PlayerId, scrap: number, lumen: number): void {
    const p = this.players[owner];
    p.scrap += scrap;
    p.lumen += lumen;
  }

  recomputeSupply(): void {
    for (const pid of this.playerIds) {
      const p = this.players[pid];
      p.supplyUsed = 0;
      p.supplyCap = 0;
    }
    for (const e of this.entities) {
      if (!e.alive) continue;
      if (e.kind === EKind.Unit && e.owner !== 0) {
        this.players[e.owner].supplyUsed += unitDef(e.defId).supply;
      } else if (e.kind === EKind.Building && e.owner !== 0 && !e.underConstruction) {
        if (e.mobility !== 'anchored') continue;
        this.players[e.owner].supplyCap += buildingDef(e.defId).supplyAdd;
      }
    }
    for (const pid of this.playerIds) {
      const p = this.players[pid];
      p.supplyCap = Math.min(p.supplyCap, SUPPLY_CAP_MAX);
    }
  }

  // -- damage & death ------------------------------------------------------

  /**
   * While true, lethal damage is recorded rather than applied, and the step
   * kills everything at once at the end of combat. Units are processed in
   * spawn order, so killing on the spot let whoever spawned first strike
   * first in every melee and remove victims before they could hit back,
   * which decided mirror matches by player slot. Outside a step (tests,
   * scripted setups) deaths stay immediate.
   */
  deferDeaths = false;
  private dying: Entity[] = [];

  /** Kills everything that took lethal damage this step and was not healed back. */
  flushDeaths(): void {
    const list = this.dying;
    this.dying = [];
    for (const e of list) if (e.alive && e.hp <= 0) this.kill(e);
  }

  damage(target: Entity, amount: number, _source: Owner): void {
    if (!target.alive || target.kind === EKind.Resource) return;
    const baseArmor =
      target.kind === EKind.Unit
        ? unitDef(target.defId).armor
        : target.mobility === 'anchored'
          ? buildingDef(target.defId).armor
          : 0;
    const techBonus = target.owner !== 0 ? this.players[target.owner].techArmor : 0;
    let dealt = Math.max(1, amount - baseArmor - techBonus);
    if (target.kind === EKind.Building && target.owner !== 0) {
      const cut = this.factionOf(target.owner).specialty.structureDamageCut;
      if (cut > 0) dealt = Math.max(1, Math.round(dealt * (1 - cut)));
    }
    target.hp -= dealt;
    target.lastHitTick = this.tick;
    // Floating combat text is the most numerous effect by far, so it yields
    // first when a big battle fills the queue. The check is on simulation
    // state, so every client drops the same ones.
    // Rapid hits on one target fold into its newest number while that number
    // is still fresh, so focus fire counts up instead of stacking unreadable
    // digits on top of each other.
    const merged = this.mergeDamageText(target.id, dealt);
    if (!merged && this.effects.length < DMG_TEXT_BUDGET) {
      this.effects.push({
        kind: 'dmg',
        x: target.x,
        y: target.y - target.radius - 2,
        age: 0,
        life: 18,
        size: dealt,
        color: dealt >= 25 ? '#ff9966' : dealt >= 12 ? '#ffdd77' : '#ffffff',
        label: String(dealt),
        targetId: target.id,
      });
    }
    if (target.hp <= 0) {
      if (this.deferDeaths) this.dying.push(target);
      else this.kill(target);
    }
  }

  private mergeDamageText(targetId: number, dealt: number): boolean {
    const fx = this.effects;
    for (let i = fx.length - 1; i >= 0; i--) {
      const f = fx[i];
      if (f.kind !== 'dmg' || f.targetId !== targetId) continue;
      if (f.age > 7) return false;
      f.size += dealt;
      f.label = String(f.size);
      f.color = f.size >= 25 ? '#ff9966' : f.size >= 12 ? '#ffdd77' : '#ffffff';
      f.age = Math.min(f.age, 3);
      return true;
    }
    return false;
  }

  kill(e: Entity): void {
    if (!e.alive) return;
    e.alive = false;
    e.hp = 0;

    if (e.kind === EKind.Building) {
      // A structure killed mid-walk holds no footprint — its tiles were
      // released when it packed up, and by now another building may stand
      // there. Unblocking them here would silently punch a hole in the grid
      // under someone else's base.
      if (e.mobility !== 'walking') {
        this.grid.setBlocked(e.tileX, e.tileY, e.tileW, e.tileH, false);
      }
      this.cue('collapse');
      this.effects.push({
        kind: 'collapse',
        x: e.x,
        y: e.y,
        age: 0,
        life: 36,
        size: e.radius * 1.6,
        color: '#ffb067',
      });
    } else if (e.kind === EKind.Unit) {
      if (e.owner !== 0) this.players[e.owner].unitsLost++;
      this.cue('explode');
      this.effects.push({
        kind: 'explosion',
        x: e.x,
        y: e.y,
        age: 0,
        life: 18,
        size: e.radius * 1.4,
        color: '#ffd089',
      });
      this.paySalvage(e);
    }
  }

  /**
   * Concord Salvage Rights: every player whose faction salvages and who has a
   * finished structure close to the wreck is paid a cut of its scrap cost —
   * whoever owned the unit. Called from kill(), which runs once per death.
   */
  private paySalvage(e: Entity): void {
    const cost = unitDef(e.defId).costScrap;
    if (cost <= 0) return;
    let shown = 0;
    for (const pid of this.playerIds) {
      const sp = this.factionOf(pid).specialty;
      // Only enemy wrecks pay out: losing your own army is never profitable.
      if (sp.salvageFraction <= 0 || !this.isHostile(pid, e.owner)) continue;
      const gain = Math.round(cost * sp.salvageFraction);
      if (gain <= 0 || !this.hasStructureNear(pid, e.x, e.y, sp.salvageRadius * TILE)) continue;
      this.players[pid].scrap += gain;
      this.effects.push({
        kind: 'gain',
        x: e.x,
        // Stack the labels if more than one salvager is paid for one wreck.
        y: e.y - e.radius - 4 - shown * 12,
        age: 0,
        life: 48,
        size: gain,
        color: SCRAP_GAIN_COLOR,
        label: `+${gain}`,
      });
      shown++;
    }
  }

  /** True if `pid` owns a finished, live structure within `r` of (x, y). */
  private hasStructureNear(pid: PlayerId, x: number, y: number, r: number): boolean {
    for (const b of this.entities) {
      if (!b.alive || b.owner !== pid || b.kind !== EKind.Building || b.underConstruction) continue;
      if (dist(b.x, b.y, x, y) <= r) return true;
    }
    return false;
  }

  /** Removes dead entities and finished projectiles/effects. */
  compact(): void {
    let w = 0;
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i];
      if (e.alive) {
        this.entities[w++] = e;
      } else {
        this.byId.delete(e.id);
      }
    }
    this.entities.length = w;

    let pw = 0;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.alive) this.projectiles[pw++] = p;
    }
    this.projectiles.length = pw;

    let ew = 0;
    for (let i = 0; i < this.effects.length; i++) {
      const fx = this.effects[i];
      if (fx.age < fx.life) this.effects[ew++] = fx;
    }
    this.effects.length = ew;
  }

  // -- construction --------------------------------------------------------

  /** Advances a foundation. Returns true when it completes this tick. */
  applyConstruction(site: Entity, workers: number): boolean {
    if (!site.underConstruction) return false;
    const work = workers * BUILD_RATE_PER_WORKER;
    if (work <= 0) return false;
    site.buildRemaining -= work;
    const def = buildingDef(site.defId);
    site.buildProgress = Math.max(0, Math.min(1, 1 - site.buildRemaining / site.buildTotal));
    site.hp = Math.max(site.hp, Math.round(def.hp * (0.08 + 0.92 * site.buildProgress)));
    if (site.buildRemaining <= 0) {
      site.underConstruction = false;
      site.buildRemaining = 0;
      site.buildProgress = 1;
      site.hp = def.hp;
      return true;
    }
    return false;
  }

  /** Where a freshly produced unit should pop out of a structure. */
  spawnPointFor(building: Entity): { x: number; y: number } {
    const def = buildingDef(building.defId);
    const halfW = (def.tilesW * TILE) / 2;
    const halfH = (def.tilesH * TILE) / 2;
    // Units leave on the side facing the rally point (or, with no rally set,
    // the map centre), then the ring just outside the footprint is walked
    // outward from there, alternating sides, until open ground turns up.
    const rallied = Math.hypot(building.rallyX - building.x, building.rallyY - building.y) > TILE;
    const mid = (this.grid.w * TILE) / 2;
    const tx = rallied ? building.rallyX : mid;
    const ty = rallied ? building.rallyY : mid;
    const toward = Math.atan2(ty - building.y, tx - building.x);
    for (let r = 1; r <= 6; r++) {
      for (let k = 0; k < 16; k++) {
        const step = k === 0 ? 0 : (k & 1 ? 1 : -1) * ((k + 1) >> 1);
        const ang = toward + (step / 16) * Math.PI * 2;
        const x = building.x + Math.cos(ang) * (halfW + r * TILE * 0.6);
        const y = building.y + Math.sin(ang) * (halfH + r * TILE * 0.6);
        if (this.grid.passable(worldToTile(x), worldToTile(y))) return { x, y };
      }
    }
    return { x: building.x, y: building.y + halfH + TILE };
  }

  isUnit(defId: string): boolean {
    return isUnitDef(defId);
  }
}
