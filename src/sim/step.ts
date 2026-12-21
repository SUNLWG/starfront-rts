import { buildingDef } from './defs';
import { AI_INTERVAL } from './ai';
import type { AiController } from './ai';
import { tickBuildingWeapons, tickProjectiles } from './combat';
import { FOG_INTERVAL, updateFog } from './fog';
import { tickBuilding } from './production';
import { EKind } from './types';
import type { PlayerId } from './types';
import { applySeparation, tickUnit } from './units';
import type { World } from './world';

/**
 * Advances the simulation by exactly one tick.
 *
 * Order matters: vision and AI decide first, then production and orders run,
 * then projectiles resolve, then the dead are swept up. Running cleanup last
 * means every system in a tick sees a consistent set of entities.
 */
export function stepWorld(w: World, ais: AiController[]): void {
  w.tick++;

  // Rebuild the broadphase from this tick's positions.
  w.spatial.clear();
  for (const e of w.entities) {
    if (e.alive) w.spatial.insert(e.id, e.x, e.y);
  }

  if (w.tick % FOG_INTERVAL === 0) {
    updateFog(w, 1);
    updateFog(w, 2);
  }

  if (w.tick % AI_INTERVAL === 0) {
    for (const ai of ais) ai.update(w);
  }

  // Remember last-tick positions so the renderer can interpolate.
  for (const e of w.entities) {
    if (!e.alive) continue;
    e.px = e.x;
    e.py = e.y;
  }

  for (const e of w.entities) {
    if (!e.alive) continue;
    if (e.kind === EKind.Unit) {
      tickUnit(w, e);
    } else if (e.kind === EKind.Building) {
      tickBuilding(w, e);
      tickBuildingWeapons(w, e);
    }
  }

  // Separation runs after movement so pushes resolve against final positions.
  for (const e of w.entities) {
    if (e.alive && e.kind === EKind.Unit) applySeparation(w, e);
  }

  tickProjectiles(w);

  for (const fx of w.effects) fx.age++;

  w.compact();
  w.recomputeSupply();

  if (w.tick % 10 === 0) checkVictory(w);
}

/**
 * A player is out once they have no structures left and no workers to rebuild
 * with — stray soldiers alone are not a comeback.
 */
function checkVictory(w: World): void {
  if (w.winner !== 0) return;

  const alive: Record<PlayerId, boolean> = { 1: false, 2: false };
  const hasWorker: Record<PlayerId, boolean> = { 1: false, 2: false };

  for (const e of w.entities) {
    if (!e.alive || e.owner === 0) continue;
    if (e.kind === EKind.Building) {
      alive[e.owner] = true;
    } else if (e.kind === EKind.Unit) {
      const def = w.unitDefOf(e);
      if (def?.worker) hasWorker[e.owner] = true;
    }
  }

  for (const pid of [1, 2] as PlayerId[]) {
    const stillIn = alive[pid] || hasWorker[pid];
    if (!stillIn && !w.players[pid].defeated) {
      w.players[pid].defeated = true;
    }
  }

  const p1Out = w.players[1].defeated;
  const p2Out = w.players[2].defeated;
  if (p1Out && !p2Out) w.winner = 2;
  else if (p2Out && !p1Out) w.winner = 1;
  else if (p1Out && p2Out) w.winner = 1;
}

/** Total HP of everything a player owns — used for the match summary graph. */
export function armyValue(w: World, pid: PlayerId): number {
  let total = 0;
  for (const e of w.entities) {
    if (!e.alive || e.owner !== pid) continue;
    if (e.kind === EKind.Unit) total += e.hp;
    else if (e.kind === EKind.Building && !e.underConstruction) {
      total += buildingDef(e.defId).hp * 0.25;
    }
  }
  return Math.round(total);
}
