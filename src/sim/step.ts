import { buildingDef } from './defs';
import { AI_INTERVAL } from './ai';
import type { AiController } from './ai';
import { tickBuildingWeapons, tickProjectiles } from './combat';
import { FOG_INTERVAL, updateFog } from './fog';
import { tickMobile } from './mobile';
import { tickBuilding } from './production';
import { EKind, TICK_RATE } from './types';
import type { Entity, PlayerId } from './types';
import { applySeparation, tickUnit } from './units';
import type { World } from './world';

/**
 * Advances the simulation by exactly one tick.
 *
 * Order matters: vision and AI decide first, then production and orders run,
 * then projectiles resolve, then the dead are swept up. Running cleanup last
 * means every system in a tick sees a consistent set of entities.
 */
function tickEntity(w: World, e: Entity): void {
  if (!e.alive) return;
  if (e.kind === EKind.Unit) {
    tickUnit(w, e);
  } else if (e.kind === EKind.Building) {
    tickMobile(w, e);
    tickBuilding(w, e);
    tickBuildingWeapons(w, e);
  }
}

export function stepWorld(w: World, ais: AiController[]): void {
  w.tick++;

  // Rebuild the broadphase from this tick's positions.
  w.spatial.clear();
  for (const e of w.entities) {
    if (e.alive) w.spatial.insert(e.id, e.x, e.y);
  }

  if (w.tick % FOG_INTERVAL === 0) {
    for (const pid of w.playerIds) updateFog(w, pid);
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

  w.deferDeaths = true;
  // Whoever updates later sees the others' new positions and gets the first
  // shot, so the direction alternates every tick. Otherwise the player whose
  // units happen to have lower ids loses every even fight. Anything spawned
  // during the pass still ticks this tick, as before.
  const n = w.entities.length;
  const reverse = (w.tick & 1) === 1;
  for (let i = 0; i < n; i++) tickEntity(w, w.entities[reverse ? n - 1 - i : i]);
  for (let i = n; i < w.entities.length; i++) tickEntity(w, w.entities[i]);

  if (w.tick % TICK_RATE === 0) applyRegeneration(w);

  // Separation runs after movement so pushes resolve against final positions.
  const m = w.entities.length;
  for (let i = 0; i < m; i++) {
    const e = w.entities[reverse ? m - 1 - i : i];
    if (e.alive && e.kind === EKind.Unit) applySeparation(w, e);
  }

  tickProjectiles(w);
  w.deferDeaths = false;
  w.flushDeaths();

  for (const fx of w.effects) fx.age++;

  w.compact();
  w.recomputeSupply();

  if (w.tick % 10 === 0) checkVictory(w);
}

/**
 * A player is out once they have no structures left and no workers to rebuild
 * with — stray soldiers alone are not a comeback. The match ends when only
 * one team still has a live member.
 */
function checkVictory(w: World): void {
  if (w.winner !== 0) return;

  const hasBuilding = new Set<PlayerId>();
  const hasWorker = new Set<PlayerId>();

  for (const e of w.entities) {
    if (!e.alive || e.owner === 0) continue;
    if (e.kind === EKind.Building) {
      hasBuilding.add(e.owner);
    } else if (e.kind === EKind.Unit) {
      const def = w.unitDefOf(e);
      if (def?.worker) hasWorker.add(e.owner);
    }
  }

  for (const pid of w.playerIds) {
    const p = w.players[pid];
    if (p.defeated) continue;
    if (!hasBuilding.has(pid) && !hasWorker.has(pid)) {
      p.defeated = true;
      w.notice(`${p.name} has been eliminated`, pid);
    }
  }

  // Count the teams still standing.
  const liveTeams = new Set<number>();
  for (const pid of w.playerIds) {
    const p = w.players[pid];
    if (!p.defeated) liveTeams.add(p.team);
  }

  if (liveTeams.size > 1) return;

  if (liveTeams.size === 1) {
    const team = [...liveTeams][0];
    w.winnerTeam = team;
    // Report a representative survivor so single-player UI keeps working.
    for (const pid of w.playerIds) {
      if (!w.players[pid].defeated && w.players[pid].team === team) {
        w.winner = pid;
        return;
      }
    }
  } else {
    // Mutual annihilation — award it to the lowest surviving slot.
    w.winner = w.playerIds[0];
    w.winnerTeam = w.players[w.winner].team;
  }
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

/** Faction regeneration: a slice of max HP each second once out of combat. */
function applyRegeneration(w: World): void {
  const quiet = TICK_RATE * 5;
  for (const e of w.entities) {
    if (!e.alive || e.owner === 0 || e.kind === EKind.Resource) continue;
    if (e.hp >= e.maxHp || e.underConstruction) continue;
    const rate = w.factionOf(e.owner).specialty.regenPerSec;
    if (rate <= 0 || w.tick - e.lastHitTick < quiet) continue;
    e.hp = Math.min(e.maxHp, e.hp + Math.max(1, Math.round(e.maxHp * rate)));
  }
}
