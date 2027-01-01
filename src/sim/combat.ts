import { TILE } from '../engine/grid';
import { dist } from '../engine/math';
import { FACTIONS, buildingDef, unitDef } from './defs';
import type { UnitDef } from './defs';
import { EKind } from './types';
import type { Entity, Owner, Projectile } from './types';
import type { World } from './world';

/** Workers are the last thing anything shoots at if soldiers are available. */
function threatScore(w: World, e: Entity): number {
  if (e.kind === EKind.Building) {
    const def = buildingDef(e.defId);
    // A structure caught in the open is the most valuable thing on the field.
    if (def.mobile && e.mobility !== 'anchored') return 5;
    return def.attack ? 3 : 1;
  }
  const def = unitDef(e.defId);
  return def.worker ? 2 : 4;
}

/** True when the target is airborne. */
function airborne(e: Entity): boolean {
  return e.kind === EKind.Unit && unitDef(e.defId).flying === true;
}

/**
 * Whether an attacker can engage a target at all. Melee arms cannot reach
 * aircraft, and artillery cannot track them; rifles, turrets and other
 * aircraft can. A null def means a structure, which always can.
 */
export function canEngage(def: UnitDef | null, target: Entity): boolean {
  if (!def || !airborne(target)) return true;
  if (def.flying) return true;
  return def.ranged && def.role !== 'Siege';
}

/**
 * Finds the best enemy inside `radius`.
 *
 * Preference order: higher threat class first, then closer. This stops armies
 * from walking past turrets to poke at a drone.
 */
export function acquireTarget(
  w: World,
  e: Entity,
  def: UnitDef | null,
  radius: number,
): Entity | null {
  if (e.owner === 0) return null;
  const ids = w.near(e.x, e.y, radius + e.radius);
  let best: Entity | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < ids.length; i++) {
    const other = w.byId.get(ids[i]);
    // hp <= 0 means already dealt a lethal blow this step; it dies at the
    // end of the step, so shooting it again would only waste the volley.
    if (!other || !other.alive || other.hp <= 0) continue;
    if (!w.isHostile(e.owner, other.owner)) continue;
    if (other.kind === EKind.Resource) continue;
    if (!canEngage(def, other)) continue;
    const d = w.edgeDist(e, other);
    if (d > radius) continue;
    const score = threatScore(w, other) * 1000 - d;
    if (score > bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best;
}

/** Fires if the cooldown is up and the target is in range. */
export function tryAttack(w: World, e: Entity, def: UnitDef, target: Entity): boolean {
  if (e.attackCd > 0) return false;
  if (!canEngage(def, target)) return false;
  const gap = w.edgeDist(e, target);
  if (gap > def.range) return false;

  e.facing = Math.atan2(target.y - e.y, target.x - e.x);
  e.attackCd = def.cooldown;

  const techBonus = e.owner !== 0 ? w.players[e.owner].techWeapon * 3 : 0;
  const totalDamage = def.damage + techBonus;

  if (def.ranged) {
    w.cue(def.splash > 0 ? 'shootHeavy' : 'shoot');
    spawnProjectile(w, e, target, totalDamage, def.splash, def.range);
    const muzzleColor = FACTIONS[def.faction].muzzle;
    w.effects.push({
      kind: 'muzzle',
      x: e.x + Math.cos(e.facing) * e.radius * 1.3,
      y: e.y + Math.sin(e.facing) * e.radius * 1.3,
      age: 0,
      life: 5,
      size: def.splash > 0 ? 10 : 6,
      color: muzzleColor,
    });
  } else {
    w.cue('melee');
    w.damage(target, totalDamage, e.owner);
    w.effects.push({
      kind: 'hit',
      x: target.x,
      y: target.y,
      age: 0,
      life: 8,
      size: 5,
      color: '#fff1cf',
    });
  }
  return true;
}

function spawnProjectile(
  w: World,
  shooter: Entity,
  target: Entity,
  damage: number,
  splash: number,
  range: number,
): void {
  const faction = shooter.owner === 0 ? null : w.factionOf(shooter.owner);
  // Projectile speed scales with range so long shots do not crawl.
  const speed = Math.max(260, range * 2.4);
  const p: Projectile = {
    x: shooter.x,
    y: shooter.y,
    px: shooter.x,
    py: shooter.y,
    targetId: target.id,
    tx: target.x,
    ty: target.y,
    speed,
    damage,
    splash,
    owner: shooter.owner,
    color: faction ? faction.accent : '#ffffff',
    size: splash > 0 ? 4.5 : 2.6,
    alive: true,
  };
  // Refraction only bends a single bolt; area shells already hit a crowd.
  if (faction && splash <= 0 && faction.specialty.refractFraction > 0) {
    p.refract = faction.specialty.refractFraction;
    p.refractRange = faction.specialty.refractRadius * TILE;
  }
  w.projectiles.push(p);
}

const TICK_SECONDS = 1 / 30;

export function tickProjectiles(w: World): void {
  for (const p of w.projectiles) {
    if (!p.alive) continue;
    p.px = p.x;
    p.py = p.y;

    const target = w.get(p.targetId);
    if (target) {
      p.tx = target.x;
      p.ty = target.y;
    }

    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const d = Math.hypot(dx, dy);
    const step = p.speed * TICK_SECONDS;

    if (d <= step || d < 0.001) {
      p.x = p.tx;
      p.y = p.ty;
      p.alive = false;
      detonate(w, p, target ?? null);
      continue;
    }
    p.x += (dx / d) * step;
    p.y += (dy / d) * step;
  }
}

function detonate(w: World, p: Projectile, direct: Entity | null): void {
  if (p.splash > 0) {
    // Splash damages everything hostile in radius, falling off with distance.
    const ids = w.near(p.x, p.y, p.splash + TILE);
    const hit = new Set<number>();
    for (let i = 0; i < ids.length; i++) {
      const other = w.byId.get(ids[i]);
      if (!other || !other.alive || hit.has(other.id)) continue;
      // Friends are spared, except the one the shot was deliberately aimed
      // at (a forced attack): that one takes the blast like anyone else.
      if (!w.isHostile(p.owner, other.owner) && other.id !== p.targetId) continue;
      if (other.kind === EKind.Resource) continue;
      const d = Math.max(0, dist(other.x, other.y, p.x, p.y) - other.radius);
      if (d > p.splash) continue;
      hit.add(other.id);
      const falloff = 1 - 0.55 * (d / p.splash);
      w.damage(other, Math.max(1, Math.round(p.damage * falloff)), p.owner);
    }
    w.cue('explodeBig');
    w.effects.push({
      kind: 'explosion',
      x: p.x,
      y: p.y,
      age: 0,
      life: 16,
      size: p.splash,
      color: p.color,
    });
  } else if (direct) {
    w.damage(direct, p.damage, p.owner);
    w.effects.push({
      kind: 'hit',
      x: p.x,
      y: p.y,
      age: 0,
      life: 8,
      size: 4,
      color: p.color,
    });
    if (p.refract && p.refract > 0) refract(w, p, direct);
  } else {
    w.effects.push({
      kind: 'spark',
      x: p.x,
      y: p.y,
      age: 0,
      life: 6,
      size: 3,
      color: p.color,
    });
  }
}

/**
 * Tessellate Refraction: a landed bolt splits, and a fraction of it jumps to
 * the nearest other enemy around the target. One jump only, never back to the
 * target it came from, never to anything not hostile to the shooter.
 */
function refract(w: World, p: Projectile, from: Entity): void {
  const range = p.refractRange ?? 0;
  if (range <= 0) return;
  const ids = w.near(from.x, from.y, range + TILE);
  let best: Entity | null = null;
  let bestD = Infinity;
  for (let i = 0; i < ids.length; i++) {
    const other = w.byId.get(ids[i]);
    if (!other || other === from || !other.alive || other.hp <= 0) continue;
    // Refraction jumps between units only; it never chips at buildings.
    if (other.kind !== EKind.Unit) continue;
    if (!w.isHostile(p.owner, other.owner)) continue;
    const d = w.edgeDist(from, other);
    if (d > range) continue;
    // Ties go to the lower id so every client picks the same victim.
    if (d < bestD || (d === bestD && best !== null && other.id < best.id)) {
      bestD = d;
      best = other;
    }
  }
  if (!best) return;
  w.damage(best, Math.max(1, Math.round(p.damage * (p.refract ?? 0))), p.owner);
  w.effects.push({
    kind: 'arc',
    x: from.x,
    y: from.y,
    x2: best.x,
    y2: best.y,
    age: 0,
    life: 9,
    size: 2,
    color: p.color,
  });
}

/** Defensive structures scan and fire on their own. */
export function tickBuildingWeapons(w: World, e: Entity): void {
  const def = buildingDef(e.defId);
  if (!def.attack || e.underConstruction || e.owner === 0) return;
  if (e.attackCd > 0) {
    e.attackCd--;
    return;
  }

  const ids = w.near(e.x, e.y, def.attack.range + e.radius);
  let best: Entity | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < ids.length; i++) {
    const other = w.byId.get(ids[i]);
    if (!other || !other.alive) continue;
    if (!w.isHostile(e.owner, other.owner)) continue;
    if (other.kind === EKind.Resource) continue;
    const d = w.edgeDist(e, other);
    if (d > def.attack.range) continue;
    const score = threatScore(w, other) * 1000 - d;
    if (score > bestScore) {
      bestScore = score;
      best = other;
    }
  }
  if (!best) return;

  e.attackCd = def.attack.cooldown;
  e.facing = Math.atan2(best.y - e.y, best.x - e.x);
  const faction = FACTIONS[w.players[e.owner].faction];
  w.projectiles.push({
    x: e.x,
    y: e.y,
    px: e.x,
    py: e.y,
    targetId: best.id,
    tx: best.x,
    ty: best.y,
    speed: 420,
    damage: def.attack.damage,
    splash: def.attack.splash,
    owner: e.owner as Owner,
    color: faction.accent,
    size: 3,
    alive: true,
  });
}
