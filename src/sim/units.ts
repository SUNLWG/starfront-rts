import { TILE, worldToTile } from '../engine/grid';
import { dist, turnToward } from '../engine/math';
import {
  HARVEST_TICKS,
  LUMEN_PER_TRIP,
  SCRAP_PER_TRIP,
  unitDef,
} from './defs';
import type { UnitDef } from './defs';
import { EKind, TICK_RATE } from './types';
import type { Entity, ResourceKind } from './types';
import { acquireTarget, canEngage, tryAttack } from './combat';
import type { World } from './world';

const DT = 1 / TICK_RATE;
/** Haul labels are cosmetic; they stop spawning once a fight crowds the effect list. */
const HAUL_TEXT_BUDGET = 120;
/** How close a unit must get to a waypoint before moving on to the next. */
const WAYPOINT_SLACK = TILE * 0.45;

/** Points a unit at a destination and computes a fresh path. */
export function setMoveTarget(w: World, e: Entity, tx: number, ty: number): void {
  e.order.tx = tx;
  e.order.ty = ty;
  // Air units fly straight at the goal, so a path would only be ignored.
  e.path = isFlying(e) ? [] : w.pf.find(w.grid, e.x, e.y, tx, ty);
  e.pathIdx = 0;
  e.stuckTicks = 0;
  e.repathCd = 18;
}

/** Whether this entity moves through the air. */
export function isFlying(e: Entity): boolean {
  return e.kind === EKind.Unit && unitDef(e.defId).flying === true;
}

export function clearPath(e: Entity): void {
  e.path.length = 0;
  e.pathIdx = 0;
}

export type StepResult = 'arrived' | 'moving' | 'stuck';

/**
 * Moves one tick toward (tx, ty), stopping once within `arriveDist`.
 *
 * Paths are recomputed lazily: when the goal drifts, when the unit runs out
 * of waypoints, or when it has failed to make progress for a while.
 */
export function stepToward(
  w: World,
  e: Entity,
  // Only .speed is read. Narrowing this lets a mobile STRUCTURE reuse unit
  // movement verbatim; UnitDef still satisfies it structurally, so every
  // existing call site is unchanged.
  def: { speed: number; flying?: boolean },
  tx: number,
  ty: number,
  arriveDist: number,
): StepResult {
  const directD = dist(e.x, e.y, tx, ty);
  if (directD <= arriveDist) {
    clearPath(e);
    return 'arrived';
  }

  // Air units need none of the path machinery below: no route to plan, no
  // wall to slide along, nothing that can wedge them.
  if (def.flying) {
    return nudge(w, e, def, tx, ty) ? 'moving' : 'arrived';
  }

  // If the goal has moved away from what we pathed to, re-plan.
  const goalDrift = dist(tx, ty, e.order.tx, e.order.ty);
  if (goalDrift > TILE * 1.5 && e.repathCd <= 0) {
    setMoveTarget(w, e, tx, ty);
  } else if (e.path.length === 0 && e.repathCd <= 0) {
    setMoveTarget(w, e, tx, ty);
  }

  if (e.path.length === 0) {
    // No route found. Nudge straight at the goal so units pressed against a
    // wall still slide along it instead of freezing.
    return nudge(w, e, def, tx, ty) ? 'moving' : 'stuck';
  }

  let wx = e.path[e.pathIdx * 2];
  let wy = e.path[e.pathIdx * 2 + 1];
  while (dist(e.x, e.y, wx, wy) <= WAYPOINT_SLACK) {
    e.pathIdx++;
    if (e.pathIdx * 2 >= e.path.length) {
      clearPath(e);
      return directD <= arriveDist ? 'arrived' : 'moving';
    }
    wx = e.path[e.pathIdx * 2];
    wy = e.path[e.pathIdx * 2 + 1];
  }

  const before = e.x * 1000 + e.y;
  nudge(w, e, def, wx, wy);
  const after = e.x * 1000 + e.y;

  if (Math.abs(after - before) < 0.01) {
    e.stuckTicks++;
    if (e.stuckTicks === 24 && e.repathCd <= 0) {
      // setMoveTarget zeroes the counter; keep it, or a unit whose new path
      // is the old path would re-plan every 24 ticks forever and never reach
      // the recovery below.
      const stuck = e.stuckTicks;
      setMoveTarget(w, e, tx, ty);
      e.stuckTicks = stuck;
    } else if (e.stuckTicks > 90) {
      e.stuckTicks = 0;
      clearPath(e);
      return 'stuck';
    }
  } else {
    e.stuckTicks = 0;
  }

  return 'moving';
}

/** One step of raw movement toward a point, respecting terrain. */
function nudge(w: World, e: Entity, def: { speed: number; flying?: boolean; worker?: boolean }, tx: number, ty: number): boolean {
  const dx = tx - e.x;
  const dy = ty - e.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.0001) return false;

  const terrainMul = def.flying ? 1 : w.grid.speedMul(worldToTile(e.x), worldToTile(e.y));
  const factionMul =
    !def.flying && e.kind === EKind.Unit && e.owner !== 0 && !def.worker
      ? w.factionOf(e.owner).specialty.groundSpeed
      : 1;
  const step = def.speed * DT * terrainMul * factionMul;
  const nx = e.x + (dx / d) * Math.min(step, d);
  const ny = e.y + (dy / d) * Math.min(step, d);

  e.facing = turnToward(e.facing, Math.atan2(dy, dx), 0.35);

  // Terrain simply does not apply in the air.
  if (def.flying) {
    e.x = nx;
    e.y = ny;
    return true;
  }

  // A unit already overlapping a wall (a structure was raised against it)
  // fails the rim test for every small step, including steps away, and would
  // be pinned for good. Let it move on centre-passability alone until free,
  // and move freely if the structure went up right on top of it.
  if (!canStand(w, e.x, e.y, e.radius)) {
    const inside = !w.grid.passable(worldToTile(e.x), worldToTile(e.y));
    if (inside || w.grid.passable(worldToTile(nx), worldToTile(ny))) {
      e.x = nx;
      e.y = ny;
      return true;
    }
  }

  // Slide along walls rather than sticking to them: try the full move, then
  // each axis on its own.
  if (canStand(w, nx, ny, e.radius)) {
    e.x = nx;
    e.y = ny;
    return true;
  }
  if (canStand(w, nx, e.y, e.radius)) {
    e.x = nx;
    return true;
  }
  if (canStand(w, e.x, ny, e.radius)) {
    e.y = ny;
    return true;
  }
  return false;
}

function canStand(w: World, x: number, y: number, radius: number): boolean {
  const g = w.grid;
  // Sample the centre plus four rim points so units cannot clip corners.
  if (!g.passable(worldToTile(x), worldToTile(y))) return false;
  const r = radius * 0.7;
  return (
    g.passable(worldToTile(x + r), worldToTile(y)) &&
    g.passable(worldToTile(x - r), worldToTile(y)) &&
    g.passable(worldToTile(x), worldToTile(y + r)) &&
    g.passable(worldToTile(x), worldToTile(y - r))
  );
}

/**
 * Soft collision. Units push each other apart instead of blocking, which
 * keeps crowds flowing — hard collision on a grid this size deadlocks.
 */
export function applySeparation(w: World, e: Entity): void {
  const airborne = isFlying(e);
  const ids = w.near(e.x, e.y, e.radius * 4);
  let pushX = 0;
  let pushY = 0;
  let count = 0;

  for (let i = 0; i < ids.length; i++) {
    const other = w.byId.get(ids[i]);
    if (!other || other === e || !other.alive || other.kind !== EKind.Unit) continue;
    // Crowding only happens within a layer; a gunship does not jostle a tank.
    if (isFlying(other) !== airborne) continue;
    const dx = e.x - other.x;
    const dy = e.y - other.y;
    const d2 = dx * dx + dy * dy;
    const minD = e.radius + other.radius;
    if (d2 >= minD * minD || d2 < 0.0001) continue;
    const d = Math.sqrt(d2);
    const overlap = (minD - d) / minD;
    pushX += (dx / d) * overlap;
    pushY += (dy / d) * overlap;
    count++;
  }

  if (count === 0) return;
  const strength = Math.min(1.6, 0.9 + count * 0.12) * TILE * 0.09;
  const nx = e.x + pushX * strength;
  const ny = e.y + pushY * strength;
  if (airborne) {
    e.x = nx;
    e.y = ny;
    return;
  }
  if (canStand(w, nx, ny, e.radius)) {
    e.x = nx;
    e.y = ny;
  } else if (canStand(w, nx, e.y, e.radius)) {
    e.x = nx;
  } else if (canStand(w, e.x, ny, e.radius)) {
    e.y = ny;
  }
}

// ---------------------------------------------------------------------------
// Order execution
// ---------------------------------------------------------------------------

export function tickUnit(w: World, e: Entity): void {
  const def = unitDef(e.defId);
  if (e.attackCd > 0) e.attackCd--;
  if (e.healCd > 0) e.healCd--;
  if (e.repathCd > 0) e.repathCd--;

  switch (e.order.kind) {
    case 'idle':
      doIdle(w, e, def);
      break;
    case 'move':
      doMove(w, e, def);
      break;
    case 'hold':
      doHold(w, e, def);
      break;
    case 'attackMove':
      doAttackMove(w, e, def);
      break;
    case 'attack':
      doAttack(w, e, def);
      break;
    case 'harvest':
      doHarvest(w, e, def);
      break;
    case 'returnCargo':
      doReturnCargo(w, e, def);
      break;
    case 'build':
      doBuild(w, e, def);
      break;
    case 'relocate':
      // Only mobile STRUCTURES relocate. A unit holding this order would
      // otherwise match no case and sit inert forever.
      goIdle(e);
      break;
  }
}

function goIdle(e: Entity): void {
  e.order.kind = 'idle';
  e.order.targetId = -1;
  clearPath(e);
}

function doIdle(w: World, e: Entity, def: UnitDef): void {
  // Workers that finish a job drift back to mining on their own.
  if (def.worker && e.nodeId !== -1 && w.get(e.nodeId)) {
    e.order.kind = e.cargo > 0 ? 'returnCargo' : 'harvest';
    e.order.targetId = e.cargo > 0 ? -1 : e.nodeId;
    return;
  }
  if (def.worker) return;
  if (def.heals) { doHeal(w, e, def); return; }
  const target = acquireTarget(w, e, def, def.range + TILE * 2.5);
  if (target) tryAttack(w, e, def, target);
}

function doHeal(w: World, e: Entity, def: UnitDef): void {
  if (e.healCd > 0) return;
  const healRange = def.healRange ?? TILE * 3;
  const healAmount = def.healAmount ?? 2;
  const ids = w.near(e.x, e.y, healRange + e.radius);
  let best: Entity | null = null;
  let bestHpFrac = 1.0;
  for (let i = 0; i < ids.length; i++) {
    const other = w.byId.get(ids[i]);
    if (!other || !other.alive || other.owner !== e.owner) continue;
    if (other.kind !== EKind.Unit || other.id === e.id) continue;
    const frac = other.hp / other.maxHp;
    if (frac < 0.995 && frac < bestHpFrac) {
      bestHpFrac = frac;
      best = other;
    }
  }
  if (!best) return;
  e.facing = Math.atan2(best.y - e.y, best.x - e.x);
  best.hp = Math.min(best.maxHp, best.hp + healAmount);
  e.healCd = def.cooldown;
  w.effects.push({ kind: 'heal', x: best.x, y: best.y - best.radius - 4, age: 0, life: 14, size: 5, color: '#44ff99' });
}

function doMove(w: World, e: Entity, def: UnitDef): void {
  const r = stepToward(w, e, def, e.order.tx, e.order.ty, TILE * 0.5);
  if (r === 'arrived' || r === 'stuck') goIdle(e);
}

function doHold(w: World, e: Entity, def: UnitDef): void {
  const target = acquireTarget(w, e, def, def.range + TILE * 0.5);
  if (target) tryAttack(w, e, def, target);
}

function doAttackMove(w: World, e: Entity, def: UnitDef): void {
  const target = acquireTarget(w, e, def, def.range + TILE * 3.5);
  if (target) {
    // Engage without abandoning the attack-move destination.
    const gap = w.edgeDist(e, target);
    if (gap <= def.range) {
      clearPath(e);
      tryAttack(w, e, def, target);
    } else {
      stepToward(w, e, def, target.x, target.y, def.range + e.radius + target.radius * 0.5);
    }
    return;
  }
  const r = stepToward(w, e, def, e.order.tx, e.order.ty, TILE * 0.6);
  if (r === 'arrived' || r === 'stuck') goIdle(e);
}

function doAttack(w: World, e: Entity, def: UnitDef): void {
  const target = w.get(e.order.targetId);
  // An order to hit something this unit cannot reach (a swordsman told to
  // attack an aircraft) would otherwise chase it forever.
  if (!target || target.kind === EKind.Resource || !canEngage(def, target)) {
    goIdle(e);
    return;
  }
  const gap = w.edgeDist(e, target);
  if (gap <= def.range) {
    clearPath(e);
    tryAttack(w, e, def, target);
  } else {
    stepToward(w, e, def, target.x, target.y, def.range + e.radius + target.radius * 0.5);
  }
}

function doHarvest(w: World, e: Entity, def: UnitDef): void {
  if (!def.worker) {
    goIdle(e);
    return;
  }
  if (e.cargo > 0) {
    e.order.kind = 'returnCargo';
    clearPath(e);
    return;
  }

  let node = w.get(e.order.targetId);
  if (!node || node.kind !== EKind.Resource || node.amount <= 0) {
    node = findNearbyNode(w, e) ?? undefined;
    if (!node) {
      goIdle(e);
      return;
    }
    e.order.targetId = node.id;
    clearPath(e);
  }
  e.nodeId = node.id;

  const gap = w.edgeDist(e, node);
  if (gap > TILE * 0.35) {
    e.harvestTimer = 0;
    stepToward(w, e, def, node.x, node.y, e.radius + node.radius + TILE * 0.25);
    return;
  }

  clearPath(e);
  e.facing = Math.atan2(node.y - e.y, node.x - e.x);
  if (e.harvestTimer <= 0) e.harvestTimer = HARVEST_TICKS;
  e.harvestTimer--;
  if (e.harvestTimer > 0) return;

  const per = cargoPerTrip(w, e, node.resKind);
  const taken = Math.min(per, node.amount);
  node.amount -= taken;
  node.hp = node.amount;
  e.cargo = taken;
  e.cargoKind = node.resKind;
  e.harvestTimer = 0;

  if (node.amount <= 0) {
    node.alive = false;
    w.effects.push({
      kind: 'collapse',
      x: node.x,
      y: node.y,
      age: 0,
      life: 24,
      size: node.radius,
      color: node.resKind === 'scrap' ? '#b9a07c' : '#9fe8ff',
    });
  }

  e.order.kind = 'returnCargo';
  clearPath(e);
}

/** How much one trip yields for this worker, after its faction's cargo bonus. */
export function cargoPerTrip(w: World, e: Entity, kind: ResourceKind): number {
  const base = kind === 'scrap' ? SCRAP_PER_TRIP : LUMEN_PER_TRIP;
  const mul = e.owner !== 0 ? w.factionOf(e.owner).specialty.cargoMul : 1;
  return Math.floor(base * mul);
}

function doReturnCargo(w: World, e: Entity, def: UnitDef): void {
  if (e.cargo <= 0 || e.owner === 0) {
    e.order.kind = 'harvest';
    e.order.targetId = e.nodeId;
    clearPath(e);
    return;
  }

  let depot = w.get(e.depotId);
  // The mobility check matters as much as the others: a worker already en
  // route caches its depot, so without it the whole mining line would keep
  // walking to a packed-up headquarters and deliver into thin air.
  if (
    !depot ||
    depot.kind !== EKind.Building ||
    depot.underConstruction ||
    depot.mobility !== 'anchored'
  ) {
    depot = w.nearestDropOff(e.owner, e.x, e.y) ?? undefined;
    if (!depot) {
      // Nowhere to deliver — hold the cargo and wait for a new depot. Drop the
      // stale path too, so workers stand at the field instead of freezing
      // mid-stride on the way to somewhere that no longer accepts cargo.
      clearPath(e);
      return;
    }
    e.depotId = depot.id;
    clearPath(e);
  }

  const gap = w.edgeDist(e, depot);
  if (gap > TILE * 0.3) {
    stepToward(w, e, def, depot.x, depot.y, e.radius + depot.radius + TILE * 0.2);
    return;
  }

  const p = w.players[e.owner];
  if (e.cargoKind === 'lumen') {
    p.lumen += e.cargo;
    p.lumenMined += e.cargo;
  } else {
    p.scrap += e.cargo;
    p.scrapMined += e.cargo;
  }
  // Factions that haul big loads show each one landing, so the bonus reads
  // on screen rather than only in the resource counter.
  if (w.factionOf(e.owner).specialty.cargoMul > 1 && w.effects.length < HAUL_TEXT_BUDGET) {
    w.effects.push({
      kind: 'gain',
      x: e.x,
      y: e.y - e.radius - 4,
      age: 0,
      life: 30,
      size: e.cargo,
      color: e.cargoKind === 'lumen' ? '#9ff0ff' : w.factionOf(e.owner).accent,
      label: `+${e.cargo}`,
    });
  }
  e.cargo = 0;
  e.cargoKind = null;

  const node = w.get(e.nodeId);
  if (node && node.amount > 0) {
    e.order.kind = 'harvest';
    e.order.targetId = node.id;
  } else {
    const next = findNearbyNode(w, e);
    if (next) {
      e.nodeId = next.id;
      e.order.kind = 'harvest';
      e.order.targetId = next.id;
    } else {
      goIdle(e);
    }
  }
  clearPath(e);
}

function doBuild(w: World, e: Entity, def: UnitDef): void {
  const site = w.get(e.order.targetId);
  if (!site || site.kind !== EKind.Building) {
    goIdle(e);
    return;
  }
  if (!site.underConstruction) {
    // Finished — fall back to mining rather than standing around.
    goIdle(e);
    return;
  }

  const gap = w.edgeDist(e, site);
  if (gap > TILE * 0.4) {
    stepToward(w, e, def, site.x, site.y, e.radius + site.radius + TILE * 0.3);
    return;
  }

  clearPath(e);
  e.facing = Math.atan2(site.y - e.y, site.x - e.x);
  const done = w.applyConstruction(site, 1);
  if (done) {
    w.cue('buildDone', site.owner);
    w.notice(`${w.buildingDefOf(site)?.name ?? 'Structure'} complete`, site.owner);
    goIdle(e);
  }
}

/** Closest live resource field, preferring whatever is near the worker. */
function findNearbyNode(w: World, e: Entity): Entity | null {
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const other of w.entities) {
    if (!other.alive || other.kind !== EKind.Resource || other.amount <= 0) continue;
    const d = dist(other.x, other.y, e.x, e.y);
    if (d < bestD) {
      bestD = d;
      best = other;
    }
  }
  // Don't send workers across the whole map on their own initiative.
  return best && bestD < TILE * 30 ? best : null;
}
