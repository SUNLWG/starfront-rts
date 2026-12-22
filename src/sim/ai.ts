import { TILE, worldToTile } from '../engine/grid';
import { dist } from '../engine/math';
import { FACTIONS, buildingDef, unitDef } from './defs';
import { EKind, TICK_RATE } from './types';
import type { Entity, PlayerId } from './types';
import { canPlaceBuilding, enqueueUnit, placeBuilding } from './production';
import { beginAnchor, beginPack, mobileSpec, orderRelocate } from './mobile';
import { setMoveTarget } from './units';
import type { World } from './world';

/** The AI re-evaluates twice a second; it does not need per-tick reflexes. */
export const AI_INTERVAL = 15;

export type AiDifficulty = 'cadet' | 'veteran' | 'warlord';

interface DifficultyProfile {
  workerTarget: number;
  /** Army supply the AI banks before committing to an attack. */
  firstPushSupply: number;
  pushGrowth: number;
  maxProductionBuildings: number;
  turrets: number;
  /** Multiplier on how aggressively it expands its economy. */
  tempo: number;
}

const PROFILES: Record<AiDifficulty, DifficultyProfile> = {
  cadet: {
    workerTarget: 10,
    firstPushSupply: 14,
    pushGrowth: 8,
    maxProductionBuildings: 1,
    turrets: 0,
    tempo: 0.8,
  },
  veteran: {
    workerTarget: 16,
    firstPushSupply: 20,
    pushGrowth: 10,
    maxProductionBuildings: 2,
    turrets: 2,
    tempo: 1,
  },
  warlord: {
    workerTarget: 22,
    firstPushSupply: 26,
    pushGrowth: 12,
    maxProductionBuildings: 3,
    turrets: 3,
    tempo: 1.25,
  },
};

export class AiController {
  /** Round-robin cursor over each production building's menu, by id. */
  private trainTurn = new Map<number, number>();
  /**
   * Scrap and lumen held back for the next structure. Without this the army
   * spends every coin the moment it lands and the base never grows past its
   * first barracks.
   */
  private reserve = { scrap: 0, lumen: 0 };
  readonly pid: PlayerId;
  private readonly profile: DifficultyProfile;
  private nextPushSupply: number;
  private attacking = false;
  private lastPlaceTick = -999;
  /** Rotating staging point so pushes do not always take the same lane. */
  private pushIndex = 0;
  /** Who the current push is aimed at; 0 when not attacking. */
  private targetPid: 0 | PlayerId = 0;

  constructor(pid: PlayerId, difficulty: AiDifficulty) {
    this.pid = pid;
    this.profile = PROFILES[difficulty];
    this.nextPushSupply = this.profile.firstPushSupply;
  }

  update(w: World): void {
    const me = w.players[this.pid];
    if (me.defeated || w.winner !== 0) return;

    const info = FACTIONS[me.faction];
    const myUnits: Entity[] = [];
    const myBuildings: Entity[] = [];
    let workers = 0;
    let armySupply = 0;
    let idleWorkers: Entity[] = [];

    for (const e of w.entities) {
      if (!e.alive || e.owner !== this.pid) continue;
      if (e.kind === EKind.Unit) {
        myUnits.push(e);
        const def = unitDef(e.defId);
        if (def.worker) {
          workers++;
          if (e.order.kind === 'idle') idleWorkers.push(e);
        } else {
          armySupply += def.supply;
        }
      } else if (e.kind === EKind.Building) {
        myBuildings.push(e);
      }
    }

    this.manageRelocation(w, info, myBuildings);
    this.manageEconomy(w, info, myBuildings, workers);
    this.balanceGathering(w, myUnits, myBuildings);
    this.resumeSites(w, myUnits, myBuildings);
    this.manageConstruction(w, info, myBuildings, idleWorkers);
    this.manageArmyProduction(w, info, myBuildings);
    this.manageAggression(w, myUnits, armySupply);
    this.defendHome(w, myUnits, myBuildings);
  }

  // -- abandoned sites -----------------------------------------------------

  /**
   * Sends a worker back to any foundation nobody is building. A builder can
   * be killed or pulled away, and without this the site sits half-finished
   * for the rest of the match, its cost already spent.
   */
  private resumeSites(w: World, units: Entity[], buildings: Entity[]): void {
    if (w.tick % TICK_RATE !== 0) return;
    for (const site of buildings) {
      if (!site.underConstruction) continue;
      const staffed = units.some((u) => u.order.kind === 'build' && u.order.targetId === site.id);
      if (staffed) continue;
      let best: Entity | null = null;
      let bestD = Infinity;
      for (const u of units) {
        if (!unitDef(u.defId).worker || u.cargo > 0) continue;
        if (u.order.kind !== 'harvest' && u.order.kind !== 'idle') continue;
        const d = Math.hypot(u.x - site.x, u.y - site.y);
        if (d < bestD) { bestD = d; best = u; }
      }
      if (!best) return;
      best.order.kind = 'build';
      best.order.targetId = site.id;
      best.path = [];
      best.pathIdx = 0;
    }
  }

  // -- gathering -----------------------------------------------------------

  /**
   * Keeps roughly a quarter of the workforce on lumen. New workers all go to
   * the nearest field, which is nearly always scrap, so without this the AI
   * never banks the lumen that tech, siege and aircraft need.
   */
  private balanceGathering(w: World, units: Entity[], buildings: Entity[]): void {
    if (w.tick % (TICK_RATE * 2) !== 0) return;
    const miners = units.filter((e) => unitDef(e.defId).worker && e.order.kind === 'harvest');
    if (miners.length < 6) return;
    // Enough banked: send the lumen crew back to scrap, which everything
    // costs, rather than hoard a currency only tech needs.
    if (w.players[this.pid].lumen > 300) {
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
    const wanted = Math.max(2, Math.floor(miners.length / 4));
    if (onLumen >= wanted) return;

    const bases = buildings.filter((b) => buildingDef(b.defId).isHQ && !b.underConstruction);
    let field: Entity | null = null;
    let best = TILE * 14;
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Resource || e.resKind !== 'lumen' || e.amount <= 0) continue;
      for (const b of bases) {
        const d = Math.hypot(e.x - b.x, e.y - b.y);
        if (d < best) { best = d; field = e; }
      }
    }
    if (!field) return;

    // Move scrap miners that are empty-handed, so no cargo is thrown away.
    let need = wanted - onLumen;
    for (const m of miners) {
      if (need <= 0) break;
      if (m.cargo > 0 || w.get(m.nodeId)?.resKind === 'lumen') continue;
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
  private manageRelocation(
    w: World,
    info: (typeof FACTIONS)[keyof typeof FACTIONS],
    buildings: Entity[],
  ): void {
    const hq = buildings.find((b) => b.defId === info.hq && !b.underConstruction);
    if (!hq) return;
    const spec = mobileSpec(hq);
    if (!spec) return;

    if (hq.mobility === 'walking') {
      // Already packed: head for the destination picked when we set off.
      if (hq.order.kind !== 'relocate') {
        const target = this.richestField(w, hq.x, hq.y);
        if (target) orderRelocate(w, hq, this.pid, target.x, target.y);
        else beginAnchor(w, hq, this.pid);
      }
      return;
    }
    if (hq.mobility !== 'anchored') return;

    // Only consider moving once home is genuinely spent.
    const nearby = this.resourcesWithin(w, hq.x, hq.y, TILE * 12);
    if (nearby > 400) return;
    if (!w.canAfford(this.pid, spec.costScrap, spec.costLumen)) return;

    // And only if somewhere meaningfully better exists.
    const target = this.richestField(w, hq.x, hq.y);
    if (!target) return;
    if (this.resourcesWithin(w, target.x, target.y, TILE * 8) < 1200) return;

    beginPack(w, hq, this.pid);
  }

  /**
   * Whether to plant another headquarters.
   *
   * Two triggers: the ground around the existing bases is running out, or
   * there is simply money spare. Both matter — the first keeps the AI alive
   * past the opening, the second stops a rich AI sitting on one base while
   * the map is free.
   */
  private wantsExpansion(
    w: World,
    me: { scrap: number; lumen: number },
    buildings: Entity[],
    info: (typeof FACTIONS)[keyof typeof FACTIONS],
  ): 'urgent' | 'due' | false {
    const bases = buildings.filter((b) => b.defId === info.hq).length;
    if (bases >= 3) return false;

    let homeLeft = 0;
    for (const b of buildings) {
      if (b.defId !== info.hq) continue;
      homeLeft += this.resourcesWithin(w, b.x, b.y, TILE * 11);
    }
    const thin = homeLeft < 2600 * bases;
    // Take a second base by mid-game even if home is still rich; a third
    // only once the mines run low.
    if (thin) return 'urgent';
    return bases < 2 && w.tick > TICK_RATE * 60 * 5 ? 'due' : false;
  }

  /** A build site beside the best unworked resource cluster. */
  private findExpansionSpot(
    w: World,
    defId: string,
    tw: number,
    th: number,
  ): { tx: number; ty: number } | null {
    const hqs = w.entities.filter(
      (e) => e.alive && e.owner === this.pid && e.kind === EKind.Building && buildingDef(e.defId).isHQ,
    );
    let best: { tx: number; ty: number } | null = null;
    let bestScore = -Infinity;

    for (const node of w.entities) {
      if (!node.alive || node.kind !== EKind.Resource || node.amount <= 0) continue;
      // Skip ground already being worked from an existing base.
      if (hqs.some((b) => dist(b.x, b.y, node.x, node.y) < TILE * 12)) continue;
      const cluster = this.resourcesWithin(w, node.x, node.y, TILE * 6);
      if (cluster < 1500) continue;
      const home = hqs[0];
      const trek = home ? dist(home.x, home.y, node.x, node.y) / TILE : 0;
      const score = cluster - trek * 55;
      if (score <= bestScore) continue;

      // Place beside the cluster, never on top of it.
      const ntx = worldToTile(node.x);
      const nty = worldToTile(node.y);
      for (let r = 3; r <= 7 && true; r++) {
        let placed = false;
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2;
          const tx = Math.round(ntx + Math.cos(ang) * r) - (tw >> 1);
          const ty = Math.round(nty + Math.sin(ang) * r) - (th >> 1);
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

  private manageEconomy(
    w: World,
    info: (typeof FACTIONS)[keyof typeof FACTIONS],
    buildings: Entity[],
    workers: number,
  ): void {
    const hq = buildings.find((b) => b.defId === info.hq && !b.underConstruction);
    if (!hq || hq.mobility !== 'anchored') return;
    const target = Math.round(this.profile.workerTarget * this.profile.tempo);
    if (workers < target && hq.queue.length < 2) {
      enqueueUnit(w, hq, info.worker);
    }
  }

  /**
   * Decides what structure to add next and hands the job to an idle worker,
   * pulling one off mining if everybody is busy.
   */
  private manageConstruction(
    w: World,
    info: (typeof FACTIONS)[keyof typeof FACTIONS],
    buildings: Entity[],
    idleWorkers: Entity[],
  ): void {
    if (w.tick - this.lastPlaceTick < TICK_RATE * 2) return;

    const me = w.players[this.pid];
    const built = (id: string) => buildings.filter((b) => b.defId === id).length;
    const supplyHeadroom = me.supplyCap - me.supplyUsed;

    let want: string | null = null;
    if (supplyHeadroom <= 4 && me.supplyCap < 120) {
      want = info.supplyBuilding;
    } else if (built(info.militaryBuilding) === 0) {
      want = info.militaryBuilding;
    } else if (this.wantsExpansion(w, me, buildings, info) === 'urgent') {
      // A mined-out base comes before anything else: nothing else can be
      // paid for without new fields.
      want = info.hq;
    } else if (
      built(info.militaryBuilding) < this.profile.maxProductionBuildings &&
      built(info.techBuilding) > 0
    ) {
      want = info.militaryBuilding;
    } else if (built(info.techBuilding) === 0) {
      want = info.techBuilding;
    } else if (this.wantsExpansion(w, me, buildings, info)) {
      want = info.hq;
    } else if (built(info.defenceBuilding) < this.profile.turrets && me.scrap > 260) {
      want = info.defenceBuilding;
    } else if (supplyHeadroom <= 10 && me.supplyCap < 120) {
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

    const hq = buildings.find((b) => b.defId === info.hq);
    if (!hq) return;

    const spot = def.isHQ
      ? this.findExpansionSpot(w, want, def.tilesW, def.tilesH)
      : this.findSpot(w, want, hq, def.tilesW, def.tilesH);
    if (!spot) return;

    let worker = idleWorkers[0];
    if (!worker) {
      // Borrow the miner closest to the site.
      let best: Entity | null = null;
      let bestD = Infinity;
      for (const e of w.entities) {
        if (!e.alive || e.owner !== this.pid || e.kind !== EKind.Unit) continue;
        if (!unitDef(e.defId).worker) continue;
        if (e.order.kind === 'build') continue;
        const d = dist(e.x, e.y, spot.tx * TILE, spot.ty * TILE);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
      if (!best) return;
      worker = best;
    }

    const site = placeBuilding(w, this.pid, want, spot.tx, spot.ty, [worker], false);
    if (site) this.lastPlaceTick = w.tick;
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

    for (let r = 3; r <= 16; r++) {
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * Math.PI * 2 + r * 0.4;
        const tx = Math.round(originX + Math.cos(ang) * r) - (tw >> 1);
        const ty = Math.round(originY + Math.sin(ang) * r) - (th >> 1);
        if (!w.grid.inBounds(tx, ty) || !w.grid.inBounds(tx + tw, ty + th)) continue;
        // Leave a lane around the footprint so the base does not self-wall.
        if (!w.grid.canPlace(tx - 1, ty - 1, tw + 2, th + 2)) continue;
        if (canPlaceBuilding(w, this.pid, defId, tx, ty, false).ok) return { tx, ty };
      }
    }
    return null;
  }

  // -- army ----------------------------------------------------------------

  private manageArmyProduction(
    w: World,
    info: (typeof FACTIONS)[keyof typeof FACTIONS],
    buildings: Entity[],
  ): void {
    const me = w.players[this.pid];
    // Melee and artillery are dead weight against aircraft, so once the enemy
    // fields any, only build what can shoot back.
    const enemyAir = w.entities.some(
      (e) => e.alive && e.kind === EKind.Unit && w.isHostile(this.pid, e.owner) && unitDef(e.defId).flying,
    );
    let healers = 0;
    let armySize = 0;
    for (const e of w.entities) {
      if (!e.alive || e.owner !== this.pid || e.kind !== EKind.Unit) continue;
      const u = unitDef(e.defId);
      if (u.worker) continue;
      armySize++;
      if (u.heals) healers++;
    }
    for (const b of buildings) {
      if (b.underConstruction) continue;
      const def = buildingDef(b.defId);
      if (def.isHQ || def.produces.length === 0) continue;
      if (b.queue.length >= 2) continue;

      // Spare cash goes into the forge upgrades before more bodies.
      if (me.scrap > 450 && me.lumen > 160) {
        const ups = def.produces.filter((id) => unitDef(id).role === 'Upgrade');
        if (ups.some((id) => enqueueUnit(w, b, id).ok)) continue;
      }

      let options = def.produces.filter((id) => {
        const u = unitDef(id);
        if (u.role === 'Upgrade' || u.worker) return false;
        if (u.heals && healers * 6 > armySize) return false;
        return !enemyAir || u.flying || (u.ranged && u.role !== 'Siege');
      });
      if (options.length === 0) options = def.produces.filter((id) => unitDef(id).role !== 'Upgrade');
      if (options.length === 0) continue;

      // Rotate through the menu so armies come out mixed rather than all one
      // type. Waiting on the picked unit (instead of grabbing whatever is
      // cheapest) is what keeps the mix honest.
      options.sort((a, c) => unitDef(a).costScrap - unitDef(c).costScrap);
      // A minimum standing army comes before saving for anything: a base with
      // no defenders loses every worker to the first raid.
      const guarded = armySize >= 4 + Math.floor(w.tick / (TICK_RATE * 60)) * 2;
      const spare = (id: string) => {
        const u = unitDef(id);
        if (!guarded) return me.scrap >= u.costScrap && me.lumen >= u.costLumen;
        return me.scrap - u.costScrap >= this.reserve.scrap && me.lumen - u.costLumen >= this.reserve.lumen;
      };
      const turn = this.trainTurn.get(b.id) ?? 0;
      const pick = options[turn % options.length];
      // Lumen comes in slowly; if this pick needs more than is banked, move
      // on rather than stall the building. Short on scrap, just wait.
      if (me.lumen < unitDef(pick).costLumen) {
        this.trainTurn.set(b.id, turn + 1);
      } else if (spare(pick) && enqueueUnit(w, b, pick).ok) {
        this.trainTurn.set(b.id, turn + 1);
      }
    }
  }

  private manageAggression(w: World, units: Entity[], armySupply: number): void {
    const army = units.filter((e) => !unitDef(e.defId).worker);
    const me = w.players[this.pid];

    if (!this.attacking && armySupply >= this.nextPushSupply) {
      // Pick the weakest reachable enemy rather than always the nearest, so
      // the AI finishes off a crippled rival instead of feeding a strong one.
      const target = this.chooseTarget(w, me.startX, me.startY);
      if (!target) return;
      this.attacking = true;
      this.targetPid = target.id;
      const stagger = this.pushIndex++ % 3;
      const jitterX = (stagger - 1) * TILE * 6;
      const jitterY = (1 - stagger) * TILE * 6;
      for (const u of army) {
        u.order.kind = 'attackMove';
        u.order.targetId = -1;
        setMoveTarget(w, u, target.startX + jitterX, target.startY + jitterY);
      }
      w.notice(`${me.name} is on the move`, this.pid);
    }

    if (this.attacking) {
      // The push ends when the army is spent; then rebuild to a bigger one.
      if (army.length === 0) {
        this.attacking = false;
        this.nextPushSupply += this.profile.pushGrowth;
        this.targetPid = 0;
      } else {
        // Keep stragglers moving, retargeting if the victim is already out.
        let target = this.targetPid === 0 ? null : w.players[this.targetPid];
        if (!target || target.defeated || w.areAllied(this.pid, target.id)) {
          target = this.chooseTarget(w, me.startX, me.startY);
          this.targetPid = target ? target.id : 0;
        }
        if (!target) return;
        for (const u of army) {
          if (u.order.kind === 'idle') {
            u.order.kind = 'attackMove';
            setMoveTarget(w, u, target.startX, target.startY);
          }
        }
      }
    }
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

  /** Pulls idle defenders onto anything shooting at the base. */
  private defendHome(w: World, units: Entity[], buildings: Entity[]): void {
    const hq = buildings.find((b) => buildingDef(b.defId).isHQ);
    if (!hq) return;

    let threat: Entity | null = null;
    for (const e of w.entities) {
      if (!e.alive || !w.isHostile(this.pid, e.owner)) continue;
      if (e.kind === EKind.Resource) continue;
      if (dist(e.x, e.y, hq.x, hq.y) < TILE * 16) {
        threat = e;
        break;
      }
    }
    if (!threat) return;

    for (const u of units) {
      const def = unitDef(u.defId);
      if (def.worker) continue;
      if (this.attacking && dist(u.x, u.y, hq.x, hq.y) > TILE * 24) continue;
      if (u.order.kind === 'attack') continue;
      u.order.kind = 'attackMove';
      u.order.targetId = -1;
      setMoveTarget(w, u, threat.x, threat.y);
    }
  }
}
