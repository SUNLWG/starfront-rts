import { TILE, worldToTile } from '../engine/grid';
import { buildingDef, unitDef } from './defs';
import { EKind } from './types';
import type { Entity, PlayerId } from './types';
import { setMoveTarget } from './units';
import type { World } from './world';

export interface CommandResult {
  ok: boolean;
  reason?: string;
}

/**
 * Queues a unit at a structure. Cost is taken immediately; cancelling the
 * queue entry refunds it in full.
 */
/**
 * The validity half of `enqueueUnit`, with no side effects.
 *
 * The UI calls this to decide whether a click should feel accepted, which it
 * must do immediately — but under lockstep the real enqueue happens several
 * ticks later, on every client at once. Keeping the rules in one place stops
 * the preview and the authoritative check from drifting apart.
 */
export function canEnqueueUnit(w: World, building: Entity, unitId: string): CommandResult {
  return enqueueUnit(w, building, unitId, true);
}

export function enqueueUnit(
  w: World,
  building: Entity,
  unitId: string,
  checkOnly = false,
): CommandResult {
  if (building.owner === 0) return { ok: false, reason: 'Not yours' };
  if (building.underConstruction) return { ok: false, reason: 'Still building' };
  if (building.mobility !== 'anchored') return { ok: false, reason: 'Not anchored' };

  const bdef = buildingDef(building.defId);
  if (!bdef.produces.includes(unitId)) return { ok: false, reason: 'Cannot train here' };
  if (building.queue.length >= 6) return { ok: false, reason: 'Queue full' };

  const udef = unitDef(unitId);
  const p = w.players[building.owner];

  // Block re-research of already-applied upgrades.
  if (udef.isUpgrade) {
    if (udef.upgradeKind === 'weapon' && p.techWeapon >= 1) return { ok: false, reason: 'Already researched' };
    if (udef.upgradeKind === 'armor' && p.techArmor >= 1) return { ok: false, reason: 'Already researched' };
    // Only one of each upgrade can queue at a time, across all of the
    // player's buildings: two tech buildings must not stack it to tier II.
    for (const b of w.entities) {
      if (!b.alive || b.owner !== building.owner || b.kind !== EKind.Building) continue;
      for (const q of b.queue) {
        const qd = unitDef(q.defId);
        if (qd.isUpgrade && qd.upgradeKind === udef.upgradeKind) return { ok: false, reason: 'Already queued' };
      }
    }
  }

  if (p.supplyUsed + pendingSupply(w, building.owner) + udef.supply > p.supplyCap) {
    return { ok: false, reason: 'Not enough supply' };
  }
  if (!w.canAfford(building.owner, udef.costScrap, udef.costLumen)) {
    return { ok: false, reason: 'Not enough resources' };
  }

  if (checkOnly) return { ok: true };

  w.pay(building.owner, udef.costScrap, udef.costLumen);
  building.queue.push({ defId: unitId, remaining: udef.buildTime, total: udef.buildTime });
  return { ok: true };
}

/** Supply already committed to units sitting in production queues. */
function pendingSupply(w: World, owner: PlayerId): number {
  let n = 0;
  for (const e of w.entities) {
    if (!e.alive || e.owner !== owner || e.kind !== EKind.Building) continue;
    for (const q of e.queue) n += unitDef(q.defId).supply;
  }
  return n;
}

export function cancelQueueItem(w: World, building: Entity, index: number): void {
  if (index < 0 || index >= building.queue.length) return;
  const item = building.queue[index];
  const udef = unitDef(item.defId);
  if (building.owner !== 0) w.refund(building.owner, udef.costScrap, udef.costLumen);
  building.queue.splice(index, 1);
}

export function tickBuilding(w: World, e: Entity): void {
  if (e.underConstruction || e.owner === 0) return;
  // Progress is preserved, not refunded: item.remaining is untouched and
  // resumes when the structure anchors again.
  if (e.mobility !== 'anchored') return;
  if (e.queue.length === 0) return;

  const p = w.players[e.owner];
  const item = e.queue[0];
  const udef = unitDef(item.defId);

  // Production stalls at the supply cap rather than silently overflowing it.
  if (p.supplyUsed + udef.supply > p.supplyCap) return;

  item.remaining--;
  if (item.remaining > 0) return;

  e.queue.shift();

  // Upgrades apply instantly instead of spawning a unit.
  if (udef.isUpgrade) {
    if (udef.upgradeKind === 'weapon') {
      p.techWeapon++;
      w.notice(`Weapons upgraded to Mk.${['I','II','III'][p.techWeapon - 1] ?? p.techWeapon}`, e.owner);
    } else if (udef.upgradeKind === 'armor') {
      p.techArmor++;
      w.notice(`Armor upgraded to Mk.${['I','II','III'][p.techArmor - 1] ?? p.techArmor}`, e.owner);
    }
    w.cue('buildDone', e.owner);
    return;
  }

  const spot = w.spawnPointFor(e);
  const unit = w.spawnUnit(item.defId, e.owner, spot.x, spot.y);
  w.cue('unitDone', e.owner);

  // Send it to the rally point, and put new workers straight onto a field.
  const rallyDist = Math.hypot(e.rallyX - e.x, e.rallyY - e.y);
  if (udef.worker) {
    const node = nearestNode(w, e.x, e.y);
    if (node) {
      unit.order.kind = 'harvest';
      unit.order.targetId = node.id;
      unit.nodeId = node.id;
      unit.depotId = e.id;
    }
  } else if (rallyDist > TILE) {
    // Fan new units out around the rally point (a golden-angle spiral keyed
    // on the unit id) instead of stacking them all on one spot.
    const k = unit.id % 14;
    const ang = unit.id * 2.399963;
    const r = k === 0 ? 0 : TILE * 0.55 * Math.sqrt(k);
    let rx = e.rallyX + Math.cos(ang) * r;
    let ry = e.rallyY + Math.sin(ang) * r;
    if (!w.grid.passable(worldToTile(rx), worldToTile(ry))) {
      rx = e.rallyX;
      ry = e.rallyY;
    }
    unit.order.kind = 'move';
    setMoveTarget(w, unit, rx, ry);
  }
}

function nearestNode(w: World, x: number, y: number): Entity | null {
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const e of w.entities) {
    if (!e.alive || e.kind !== EKind.Resource || e.amount <= 0) continue;
    // Prefer scrap early: it is what everything costs.
    const bias = e.resKind === 'scrap' ? 0 : TILE * 6;
    const d = Math.hypot(e.x - x, e.y - y) + bias;
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

/**
 * Whether a footprint is clear ground for a structure.
 *
 * grid.canPlace covers terrain and other buildings but NOT resource fields,
 * which deliberately set no blocked bits so units can walk over them. A
 * structure landing on a scrap field would block the tile and make the field
 * permanently unminable, so they are checked separately.
 */
export function footprintClear(
  w: World,
  tx: number,
  ty: number,
  tw: number,
  th: number,
): boolean {
  if (!w.grid.canPlace(tx, ty, tw, th)) return false;
  for (const e of w.entities) {
    if (!e.alive || e.kind !== EKind.Resource) continue;
    if (e.tileX >= tx && e.tileX < tx + tw && e.tileY >= ty && e.tileY < ty + th) return false;
  }
  return true;
}
/**
 * Validates a structure placement: footprint clear, prerequisites met,
 * affordable, and (for the human player) inside explored ground.
 */
export function canPlaceBuilding(
  w: World,
  owner: PlayerId,
  defId: string,
  tileX: number,
  tileY: number,
  requireExplored: boolean,
): CommandResult {
  const def = buildingDef(defId);
  if (w.players[owner].faction !== def.faction) return { ok: false, reason: 'Wrong faction' };
  if (def.requires && !w.hasCompleted(owner, def.requires)) {
    return { ok: false, reason: `Requires ${buildingDef(def.requires).name}` };
  }
  if (!w.canAfford(owner, def.costScrap, def.costLumen)) {
    return { ok: false, reason: 'Not enough resources' };
  }
  if (!w.grid.canPlace(tileX, tileY, def.tilesW, def.tilesH)) {
    return { ok: false, reason: 'Blocked' };
  }
  if (requireExplored) {
    const fog = w.players[owner].fog;
    for (let y = tileY; y < tileY + def.tilesH; y++) {
      for (let x = tileX; x < tileX + def.tilesW; x++) {
        if (fog[y * w.grid.w + x] === 0) return { ok: false, reason: 'Unexplored' };
      }
    }
  }
  // Resource fields are walkable, so the grid check above misses them.
  if (!footprintClear(w, tileX, tileY, def.tilesW, def.tilesH)) {
    return { ok: false, reason: 'Resource field in the way' };
  }
  return { ok: true };
}

/**
 * Pays for and drops a foundation, then assigns the given workers to it.
 * Returns the new site, or null if placement was rejected.
 */
export function placeBuilding(
  w: World,
  owner: PlayerId,
  defId: string,
  tileX: number,
  tileY: number,
  workers: Entity[],
  requireExplored: boolean,
): Entity | null {
  const check = canPlaceBuilding(w, owner, defId, tileX, tileY, requireExplored);
  if (!check.ok) return null;

  const def = buildingDef(defId);
  w.pay(owner, def.costScrap, def.costLumen);
  const site = w.spawnBuilding(defId, owner, tileX, tileY, false);

  for (const worker of workers) {
    if (!worker.alive || worker.kind !== EKind.Unit) continue;
    if (!unitDef(worker.defId).worker) continue;
    worker.order.kind = 'build';
    worker.order.targetId = site.id;
    worker.order.buildDefId = defId;
    worker.order.buildTx = tileX;
    worker.order.buildTy = tileY;
    setMoveTarget(w, worker, site.x, site.y);
  }
  return site;
}

/** Refunds a foundation and clears its footprint. */
export function cancelConstruction(w: World, site: Entity): void {
  if (!site.underConstruction || site.owner === 0) return;
  const def = buildingDef(site.defId);
  // Refund scales down with the work already sunk into it.
  const factor = 1 - 0.5 * site.buildProgress;
  w.refund(
    site.owner,
    Math.round(def.costScrap * factor),
    Math.round(def.costLumen * factor),
  );
  w.kill(site);
}
