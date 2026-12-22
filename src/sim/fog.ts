import { TILE, worldToTile } from '../engine/grid';
import { EKind } from './types';
import type { Entity, PlayerId } from './types';
import type { World } from './world';

export const FOG_UNSEEN = 0;
export const FOG_EXPLORED = 1;
export const FOG_VISIBLE = 2;

/** How often visibility is recomputed. Vision does not need per-tick fidelity. */
export const FOG_INTERVAL = 6;

/**
 * Recomputes visibility for one player.
 *
 * Anything currently visible drops to "explored", then every owned entity
 * re-stamps a circle of sight. Explored tiles stay explored forever — you
 * remember terrain you have walked, you just cannot see what moved there.
 *
 * Allies share vision: a teammate's scout lights the map for you too.
 */
export function updateFog(w: World, pid: PlayerId): void {
  const p = w.players[pid];
  const fog = p.fog;
  const gw = w.grid.w;
  const gh = w.grid.h;

  for (let i = 0; i < fog.length; i++) {
    if (fog[i] === FOG_VISIBLE) fog[i] = FOG_EXPLORED;
  }

  for (const e of w.entities) {
    if (!e.alive || e.owner === 0) continue;
    if (e.owner !== pid && !w.areAllied(pid, e.owner)) continue;
    const sight = w.sightOf(e);
    if (sight <= 0) continue;
    stamp(fog, gw, gh, e, sight);
  }
}

function stamp(fog: Uint8Array, gw: number, gh: number, e: Entity, sight: number): void {
  const cx = e.x;
  const cy = e.y;
  // Structures see from their whole footprint, not just their centre.
  const pad = e.kind === EKind.Building ? e.radius : 0;
  const r = sight + pad;
  const rt = Math.ceil(r / TILE);
  const ctx = worldToTile(cx);
  const cty = worldToTile(cy);
  const r2 = r * r;

  const minX = Math.max(0, ctx - rt);
  const maxX = Math.min(gw - 1, ctx + rt);
  const minY = Math.max(0, cty - rt);
  const maxY = Math.min(gh - 1, cty + rt);

  for (let ty = minY; ty <= maxY; ty++) {
    const wy = ty * TILE + TILE / 2 - cy;
    const row = ty * gw;
    for (let tx = minX; tx <= maxX; tx++) {
      const wx = tx * TILE + TILE / 2 - cx;
      if (wx * wx + wy * wy <= r2) fog[row + tx] = FOG_VISIBLE;
    }
  }
}

/** Is a world position currently visible to this player? */
export function isVisible(w: World, pid: PlayerId, x: number, y: number): boolean {
  const tx = worldToTile(x);
  const ty = worldToTile(y);
  if (!w.grid.inBounds(tx, ty)) return false;
  return w.players[pid].fog[ty * w.grid.w + tx] === FOG_VISIBLE;
}

export function isExplored(w: World, pid: PlayerId, x: number, y: number): boolean {
  const tx = worldToTile(x);
  const ty = worldToTile(y);
  if (!w.grid.inBounds(tx, ty)) return false;
  return w.players[pid].fog[ty * w.grid.w + tx] !== FOG_UNSEEN;
}

/**
 * Can this player see that entity right now? Own units always; enemies only
 * while a tile they occupy is lit.
 */
export function canSeeEntity(w: World, pid: PlayerId, e: Entity): boolean {
  if (e.owner === pid || w.areAllied(pid, e.owner)) return true;
  return isVisible(w, pid, e.x, e.y);
}
