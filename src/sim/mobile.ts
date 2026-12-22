import { TILE, nearestPassable, tileCenter, worldToTile } from '../engine/grid';
import { buildingDef } from './defs';
import type { MobileSpec } from './defs';
import { EKind } from './types';
import type { Entity, PlayerId } from './types';
import { footprintClear } from './production';
import { clearPath, setMoveTarget, stepToward } from './units';
import type { World } from './world';

export interface MobileResult {
  ok: boolean;
  reason?: string;
}

/** The mobile spec for a structure, or null if it cannot move. */
export function mobileSpec(e: Entity): MobileSpec | null {
  if (e.kind !== EKind.Building) return null;
  return buildingDef(e.defId).mobile;
}

/** Begins packing up. Costs resources and cannot be started mid-move. */
export function beginPack(w: World, e: Entity, pid: PlayerId): MobileResult {
  const spec = mobileSpec(e);
  if (!spec) return { ok: false, reason: 'Cannot move' };
  if (e.owner !== pid) return { ok: false, reason: 'Not yours' };
  if (e.underConstruction) return { ok: false, reason: 'Still building' };
  if (e.mobility !== 'anchored') return { ok: false, reason: 'Already moving' };
  if (!w.canAfford(pid, spec.costScrap, spec.costLumen)) {
    return { ok: false, reason: 'Not enough resources' };
  }
  w.pay(pid, spec.costScrap, spec.costLumen);
  e.mobility = 'packing';
  e.phaseTimer = spec.packTicks;
  w.notice('Packing up…', pid);
  return { ok: true };
}

/** Orders a walking structure toward a tile where it will try to anchor. */
export function orderRelocate(w: World, e: Entity, pid: PlayerId, x: number, y: number): MobileResult {
  if (e.owner !== pid) return { ok: false, reason: 'Not yours' };
  if (e.mobility !== 'walking') return { ok: false, reason: 'Not packed up' };
  e.order.kind = 'relocate';
  e.order.tx = x;
  e.order.ty = y;
  e.order.targetId = -1;
  setMoveTarget(w, e, x, y);
  return { ok: true };
}

/** Starts planting the structure where it currently stands. */
export function beginAnchor(w: World, e: Entity, pid: PlayerId): MobileResult {
  const spec = mobileSpec(e);
  if (!spec) return { ok: false, reason: 'Cannot move' };
  if (e.owner !== pid) return { ok: false, reason: 'Not yours' };
  if (e.mobility !== 'walking') return { ok: false, reason: 'Not packed up' };
  return tryAnchorHere(w, e, spec);
}

/**
 * Cancels the current phase.
 *
 * Packing reverts to anchored, having wasted the elapsed ticks and the cost —
 * no refund, or packing and cancelling would be a free way to bank resources.
 * Unpacking reverts to walking, which is the escape hatch for a player caught
 * landing somewhere that has just become dangerous.
 */
export function cancelPhase(w: World, e: Entity, pid: PlayerId): MobileResult {
  if (e.owner !== pid) return { ok: false, reason: 'Not yours' };
  if (e.mobility === 'packing') {
    e.mobility = 'anchored';
    e.phaseTimer = 0;
    return { ok: true };
  }
  if (e.mobility === 'unpacking') {
    releaseFootprint(w, e);
    e.mobility = 'walking';
    e.phaseTimer = 0;
    return { ok: true };
  }
  return { ok: false, reason: 'Nothing to cancel' };
}

function releaseFootprint(w: World, e: Entity): void {
  w.grid.setBlocked(e.tileX, e.tileY, e.tileW, e.tileH, false);
}

/**
 * Claims the footprint at the structure's current position, if it is legal.
 *
 * Legality is decided on integer tile indices, never on a float distance: the
 * decision permanently blocks map tiles, so it must not be able to hinge on a
 * sub-ULP difference between two clients.
 */
function tryAnchorHere(w: World, e: Entity, spec: MobileSpec): MobileResult {
  const tw = e.tileW;
  const th = e.tileH;
  const tx = worldToTile(e.x) - (tw >> 1);
  const ty = worldToTile(e.y) - (th >> 1);

  const spot = footprintClear(w, tx, ty, tw, th)
    ? { tx, ty }
    : findAnchorSpot(w, tx, ty, tw, th);

  if (!spot) {
    w.notice('No room to anchor', e.owner);
    e.order.kind = 'idle';
    clearPath(e);
    return { ok: false, reason: 'No room to anchor' };
  }

  // Order matters. tileX/tileY are written BEFORE the tiles are blocked so
  // that if the structure dies during the unpack, World.kill frees the tiles
  // it actually holds rather than the ones it left behind.
  e.tileX = spot.tx;
  e.tileY = spot.ty;
  e.x = spot.tx * TILE + (tw * TILE) / 2;
  e.y = spot.ty * TILE + (th * TILE) / 2;
  e.px = e.x;
  e.py = e.y;
  w.grid.setBlocked(spot.tx, spot.ty, tw, th, true);
  ejectUnitsFrom(w, spot.tx, spot.ty, tw, th);

  e.mobility = 'unpacking';
  e.phaseTimer = spec.unpackTicks;
  e.order.kind = 'idle';
  clearPath(e);
  return { ok: true };
}

/**
 * Ring-searches outward for a legal footprint near a blocked one.
 *
 * Fixed loop order, no RNG and no distance ties — every client walks the
 * candidates in exactly the same sequence and therefore picks the same tile.
 */
function findAnchorSpot(
  w: World,
  tx: number,
  ty: number,
  tw: number,
  th: number,
): { tx: number; ty: number } | null {
  for (let r = 1; r <= 6; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        // Only the ring itself, so nearer candidates are always tried first.
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (footprintClear(w, nx, ny, tw, th)) return { tx: nx, ty: ny };
      }
    }
  }
  return null;
}

/**
 * Pushes any unit standing inside a freshly claimed footprint out of it.
 *
 * grid.blocked does not track units, so a footprint can be perfectly legal and
 * still have workers inside it. Blocking those tiles under their feet leaves a
 * unit deep in a 4x4 permanently entombed — canStand fails and nudge cannot
 * find a way out.
 */
function ejectUnitsFrom(w: World, tx: number, ty: number, tw: number, th: number): void {
  const x0 = tx * TILE;
  const y0 = ty * TILE;
  const x1 = x0 + tw * TILE;
  const y1 = y0 + th * TILE;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;

  for (const u of w.entities) {
    if (!u.alive || u.kind !== EKind.Unit) continue;
    if (u.x < x0 || u.x >= x1 || u.y < y0 || u.y >= y1) continue;

    // Push straight out along the axis with the shortest exit, so a unit near
    // an edge leaves by that edge. Derived only from position, so it is stable.
    const dx = u.x - cx;
    const dy = u.y - cy;
    const outX = (tw * TILE) / 2 - Math.abs(dx);
    const outY = (th * TILE) / 2 - Math.abs(dy);
    const pad = u.radius + 2;

    // Try the short axis, then the other one. The obvious exit is often into
    // rock — the Caravan tends to anchor in gaps — and dropping a unit onto an
    // impassable tile strands it permanently: canStand fails, so nudge can
    // never move it again and it sits there for the rest of the match.
    const candidates: Array<[number, number]> =
      outX < outY
        ? [
            [dx >= 0 ? x1 + pad : x0 - pad, u.y],
            [u.x, dy >= 0 ? y1 + pad : y0 - pad],
          ]
        : [
            [u.x, dy >= 0 ? y1 + pad : y0 - pad],
            [dx >= 0 ? x1 + pad : x0 - pad, u.y],
          ];

    let placed = false;
    for (const [nx, ny] of candidates) {
      if (w.grid.passable(worldToTile(nx), worldToTile(ny))) {
        u.x = nx;
        u.y = ny;
        placed = true;
        break;
      }
    }
    if (!placed) {
      // Both exits are blocked. Fall back to the nearest standable tile, which
      // scans in a fixed order and so picks the same tile on every client.
      const spot = nearestPassable(w.grid, worldToTile(u.x), worldToTile(u.y));
      if (spot) {
        u.x = tileCenter(spot.tx);
        u.y = tileCenter(spot.ty);
      }
    }

    u.px = u.x;
    u.py = u.y;
    clearPath(u);
  }
}

/**
 * Runs the state machine for one structure, once per tick.
 *
 * Note the repathCd decrement. Buildings never pass through tickUnit, which is
 * where units get theirs — so without this, setMoveTarget's cooldown would sit
 * at its initial value forever, both re-plan branches inside stepToward would
 * be unreachable, and the structure would degrade to blind nudging the moment
 * its first path ran out: wall-hugging indefinitely and never re-planning.
 */
export function tickMobile(w: World, e: Entity): void {
  const spec = mobileSpec(e);
  if (!spec || e.owner === 0) return;
  if (e.mobility === 'anchored') return;

  if (e.repathCd > 0) e.repathCd--;

  if (e.mobility === 'packing') {
    if (--e.phaseTimer <= 0) {
      releaseFootprint(w, e);
      e.mobility = 'walking';
      e.phaseTimer = 0;
      w.notice('Caravan on the move', e.owner);
    }
    return;
  }

  if (e.mobility === 'unpacking') {
    if (--e.phaseTimer <= 0) {
      e.mobility = 'anchored';
      e.phaseTimer = 0;
      w.notice('Anchored', e.owner);
    }
    return;
  }

  // Walking. Reuses the unit movement code verbatim — introducing a second
  // movement formulation would give it its own independently drifting float
  // behaviour, which is exactly how clients quietly fall out of sync.
  if (e.order.kind !== 'relocate' && e.order.kind !== 'move') return;
  const result = stepToward(w, e, { speed: spec.speed }, e.order.tx, e.order.ty, TILE * 0.4);
  if (result === 'moving') return;
  // 'stuck' must not plant the structure. stepToward re-plans on its own once
  // stuckTicks builds up, so the right move is to keep trying; anchoring here
  // would drop a headquarters wherever it happened to snag on a wall.
  if (result === 'stuck') return;

  clearPath(e);
  if (e.order.kind === 'relocate') {
    tryAnchorHere(w, e, spec);
  } else {
    e.order.kind = 'idle';
  }
}
