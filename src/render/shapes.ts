import { paintConcordUnit } from './units/concord';
import { paintTessellateUnit } from './units/tessellate';
import { paintWayfarerUnit } from './units/wayfarer';
import { beginUnit } from './units/kit';
import type { UnitAnim } from './units/kit';
import { unitDef } from '../sim/defs';
import type { FactionStyle, ShapeId } from '../sim/defs';
import type { Entity } from '../sim/types';

export type { UnitAnim } from './units/kit';

/**
 * On the battlefield (when animation cues are passed) units are drawn a
 * little larger than their collision footprint so the silhouettes read at
 * default zoom; the hit circle is unchanged. Static callers such as HUD
 * portraits pass no cues and keep the 1:1 framing they were laid out for.
 */
const UNIT_ART_SCALE = 1.25;

/** Frames of barrel kick after a shot (30 Hz ticks). */
const RECOIL_TICKS = 7;

const animScratch: UnitAnim = { t: 0, moving: false, recoil: 0, seed: 0 };

/**
 * Animation cues for one unit, read from sim state without touching it.
 * Returns a shared scratch object: use it before the next call.
 */
export function unitAnim(e: Entity): UnitAnim {
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  animScratch.t = now;
  animScratch.moving = e.x !== e.px || e.y !== e.py;
  let recoil = 0;
  if (e.attackCd > 0) {
    const cd = unitDef(e.defId).cooldown;
    recoil = (e.attackCd - (cd - RECOIL_TICKS)) / RECOIL_TICKS;
    if (recoil < 0) recoil = 0;
  }
  animScratch.recoil = recoil;
  animScratch.busy = e.attackCd > 0;
  animScratch.seed = e.id;
  return animScratch;
}
import type { PlayerPalette } from '../sim/colors';

type Ctx = CanvasRenderingContext2D;

function poly(ctx: Ctx, pts: number[][]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function ngon(ctx: Ctx, r: number, sides: number, rotation = 0): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rotation + (i / sides) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Draws a unit silhouette. The context is already translated to the unit's
 * position and rotated to its facing, so +X is "forward".
 */
export function drawUnitShape(
  ctx: Ctx,
  shape: ShapeId,
  size: number,
  pal: PlayerPalette,
  anim?: UnitAnim,
): void {
  ctx.save();
  if (anim) ctx.scale(UNIT_ART_SCALE, UNIT_ART_SCALE);
  beginUnit(ctx, anim);
  const painted =
    paintConcordUnit(ctx, shape, size, pal) ||
    paintTessellateUnit(ctx, shape, size, pal) ||
    paintWayfarerUnit(ctx, shape, size, pal);
  ctx.restore();
  if (painted) return;

  ctx.lineJoin = 'round';
  ctx.fillStyle = pal.body;
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(1, size * 0.16);

  switch (shape) {

    // ---- Vanguard Concord: angular, riveted, industrial --------------------

    case 'drone': {
      // Compact utility bot with mining drill arm.
      // Wheeled base
      ctx.fillStyle = pal.dim;
      ctx.fillRect(-size * 0.78, size * 0.48, size * 1.56, size * 0.42);
      ctx.strokeRect(-size * 0.78, size * 0.48, size * 1.56, size * 0.42);
      // Wheel circles
      for (const wx of [-0.42, 0.42]) {
        ctx.beginPath();
        ctx.arc(wx * size, size * 0.75, size * 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      // Top mirror base plate
      ctx.fillRect(-size * 0.78, -size * 0.9, size * 1.56, size * 0.42);
      ctx.strokeRect(-size * 0.78, -size * 0.9, size * 1.56, size * 0.42);
      for (const wx of [-0.42, 0.42]) {
        ctx.beginPath();
        ctx.arc(wx * size, -size * 0.75, size * 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      // Main body box
      ctx.fillStyle = pal.body;
      ctx.fillRect(-size * 0.68, -size * 0.5, size * 1.36, size * 1.0);
      ctx.strokeRect(-size * 0.68, -size * 0.5, size * 1.36, size * 1.0);
      // Mining arm extending forward
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.68, -size * 0.1, size * 0.72, size * 0.2);
      // Drill tip
      poly(ctx, [[size * 1.4, 0], [size * 1.08, size * 0.22], [size * 1.08, -size * 0.22]]);
      ctx.fill();
      // Sensor visor
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.22, 0, size * 0.22, 0, Math.PI * 2);
      ctx.fill();
      // Rivet
      ctx.fillStyle = pal.edge;
      ctx.beginPath();
      ctx.arc(-size * 0.42, 0, size * 0.08, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'chevron': {
      // Bipedal marine — legs, armoured torso, helmet, rifle barrel.
      const lw = Math.max(1, size * 0.16);
      // Legs
      ctx.fillStyle = pal.dim;
      ctx.lineWidth = lw;
      ctx.fillRect(-size * 0.52, size * 0.22, size * 0.26, size * 0.52);
      ctx.fillRect(-size * 0.18, size * 0.22, size * 0.26, size * 0.52);
      ctx.fillRect(-size * 0.52, -size * 0.74, size * 0.26, size * 0.52);
      ctx.fillRect(-size * 0.18, -size * 0.74, size * 0.26, size * 0.52);
      // Torso
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 0.6, size * 0.42],
        [size * 0.6, -size * 0.42],
        [-size * 0.14, -size * 0.52],
        [-size * 0.52, -size * 0.3],
        [-size * 0.52, size * 0.3],
        [-size * 0.14, size * 0.52],
      ]);
      ctx.fill();
      ctx.stroke();
      // Helmet
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.arc(size * 0.42, 0, size * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Visor
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.5, 0, size * 0.15, 0, Math.PI * 2);
      ctx.fill();
      // Rifle barrel
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.42, -size * 0.09, size * 0.78, size * 0.18);
      // Flash suppressor
      ctx.fillRect(size * 1.1, -size * 0.13, size * 0.1, size * 0.26);
      break;
    }

    case 'raider': {
      // SC-Vulture hover bike: low elongated body, twin forward guns, speed lines.
      const lw = Math.max(1, size * 0.16);
      ctx.lineWidth = lw;
      // Speed exhaust streaks at rear
      ctx.strokeStyle = pal.glow + '99';
      ctx.lineWidth = size * 0.07;
      for (const oy of [-0.3, 0, 0.3]) {
        ctx.beginPath();
        ctx.moveTo(-size * 0.6, oy * size);
        ctx.lineTo(-size * 1.5, oy * size * 1.4);
        ctx.stroke();
      }
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = lw;
      // Twin forward gun pods
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.38, -size * 0.68, size * 0.92, size * 0.26);
      ctx.fillRect(size * 0.38, size * 0.42, size * 0.92, size * 0.26);
      // Gun tip caps
      ctx.fillRect(size * 1.22, -size * 0.72, size * 0.1, size * 0.34);
      ctx.fillRect(size * 1.22, size * 0.38, size * 0.1, size * 0.34);
      // Main hover body
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 1.0, size * 0.28],
        [size * 1.0, -size * 0.28],
        [size * 0.5, -size * 0.52],
        [-size * 0.6, -size * 0.48],
        [-size * 0.9, -size * 0.22],
        [-size * 0.9, size * 0.22],
        [-size * 0.6, size * 0.48],
        [size * 0.5, size * 0.52],
      ]);
      ctx.fill();
      ctx.stroke();
      // Pilot dome
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.arc(size * 0.1, 0, size * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.18, 0, size * 0.14, 0, Math.PI * 2);
      ctx.fill();
      // Hover skirt engine glow
      ctx.fillStyle = pal.glow + 'aa';
      ctx.beginPath();
      ctx.ellipse(-size * 0.75, 0, size * 0.18, size * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'wedge': {
      // Juggernaut heavy tank: wide tracked base, armoured hull, massive cannon.
      const lw = Math.max(1, size * 0.14);
      ctx.lineWidth = lw;
      // Track sponsons (top and bottom)
      ctx.fillStyle = pal.dim;
      ctx.fillRect(-size * 0.95, size * 0.55, size * 2.0, size * 0.52);
      ctx.strokeRect(-size * 0.95, size * 0.55, size * 2.0, size * 0.52);
      ctx.fillRect(-size * 0.95, -size * 1.07, size * 2.0, size * 0.52);
      ctx.strokeRect(-size * 0.95, -size * 1.07, size * 2.0, size * 0.52);
      // Track link detail
      ctx.fillStyle = pal.edge;
      for (let i = 0; i < 5; i++) {
        const tx = -size * 0.75 + i * size * 0.38;
        ctx.fillRect(tx, size * 0.59, size * 0.22, size * 0.44);
        ctx.fillRect(tx, -size * 1.03, size * 0.22, size * 0.44);
      }
      // Armoured hull
      ctx.fillStyle = pal.body;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = lw;
      poly(ctx, [
        [size * 0.9, size * 0.52],
        [size * 0.9, -size * 0.52],
        [size * 0.3, -size * 0.9],
        [-size * 0.85, -size * 0.72],
        [-size * 0.85, size * 0.72],
        [size * 0.3, size * 0.9],
      ]);
      ctx.fill();
      ctx.stroke();
      // Turret dome
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.arc(size * 0.1, 0, size * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Large cannon barrel
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.1, -size * 0.17, size * 1.35, size * 0.34);
      ctx.strokeRect(size * 0.1, -size * 0.17, size * 1.35, size * 0.34);
      // Mantlet ring
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.arc(size * 0.1, 0, size * 0.26, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Muzzle brake
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 1.32, -size * 0.22, size * 0.13, size * 0.44);
      // Rivets
      ctx.fillStyle = pal.glow;
      for (const [rx, ry] of [[-0.55, 0.55], [-0.6, -0.4], [0.5, 0.7]] as [number,number][]) {
        ctx.beginPath();
        ctx.arc(rx * size, ry * size, size * 0.08, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'bulk': {
      // Heavy mech breacher — wide armoured body with extended arm-claws.
      const lw = Math.max(1, size * 0.16);
      ctx.lineWidth = lw;
      // Arm claw extensions
      ctx.fillStyle = pal.dim;
      ctx.fillRect(size * 0.3, -size * 0.95, size * 0.5, size * 0.4);
      ctx.fillRect(size * 0.3, size * 0.55, size * 0.5, size * 0.4);
      // Claw tips
      ctx.fillStyle = pal.edge;
      poly(ctx, [[size * 0.8, -size * 0.95], [size * 1.1, -size * 0.72], [size * 0.8, -size * 0.55]]);
      ctx.fill();
      poly(ctx, [[size * 0.8, size * 0.55], [size * 1.1, size * 0.72], [size * 0.8, size * 0.95]]);
      ctx.fill();
      // Main body
      ctx.fillStyle = pal.body;
      ctx.strokeStyle = pal.edge;
      poly(ctx, [
        [size * 0.7, size * 0.52],
        [size * 0.7, -size * 0.52],
        [0, -size * 0.95],
        [-size * 0.85, -size * 0.72],
        [-size * 0.85, size * 0.72],
        [0, size * 0.95],
      ]);
      ctx.fill();
      ctx.stroke();
      // Chest plate
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.arc(size * 0.1, 0, size * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Core glow
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.1, 0, size * 0.2, 0, Math.PI * 2);
      ctx.fill();
      // Rivets
      ctx.fillStyle = pal.glow;
      for (const [rx, ry] of [[-0.5, 0.58], [-0.6, -0.42], [0.4, 0.72]] as [number,number][]) {
        ctx.beginPath();
        ctx.arc(rx * size, ry * size, size * 0.08, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'mortar': {
      // Artillery siege platform: low chassis + elevated barrel + spotter scope.
      const lw = Math.max(1, size * 0.13);
      ctx.lineWidth = lw;
      // Chassis base
      ctx.fillStyle = pal.dim;
      ctx.fillRect(-size * 0.9, -size * 0.72, size * 1.6, size * 1.44);
      ctx.strokeRect(-size * 0.9, -size * 0.72, size * 1.6, size * 1.44);
      // Stabiliser legs angled back
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.14;
      ctx.beginPath(); ctx.moveTo(-size * 0.9, -size * 0.5); ctx.lineTo(-size * 1.3, -size * 0.95); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-size * 0.9, size * 0.5); ctx.lineTo(-size * 1.3, size * 0.95); ctx.stroke();
      // Barrel ring / pivot
      ctx.fillStyle = pal.body;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(-size * 0.1, 0, size * 0.52, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Long barrel extending forward
      ctx.fillStyle = pal.edge;
      ctx.fillRect(-size * 0.1, -size * 0.2, size * 1.65, size * 0.4);
      ctx.strokeRect(-size * 0.1, -size * 0.2, size * 1.65, size * 0.4);
      // Barrel end cap / muzzle brake
      ctx.fillRect(size * 1.4, -size * 0.26, size * 0.15, size * 0.52);
      // Scope on top of barrel pivot
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.42, -size * 0.22, size * 0.14, 0, Math.PI * 2);
      ctx.fill();
      // Ammo feed lines
      ctx.strokeStyle = pal.glow + 'aa';
      ctx.lineWidth = size * 0.07;
      ctx.beginPath(); ctx.moveTo(size * 0.3, 0); ctx.lineTo(size * 0.5, size * 0.52); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(size * 0.3, 0); ctx.lineTo(size * 0.5, -size * 0.52); ctx.stroke();
      break;
    }

    case 'medic': {
      // Circular body with cross symbol — Concord support unit.
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.95, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Cross arms
      ctx.fillStyle = '#e8fff4';
      ctx.fillRect(-size * 0.22, -size * 0.72, size * 0.44, size * 1.44);
      ctx.fillRect(-size * 0.72, -size * 0.22, size * 1.44, size * 0.44);
      // Forward visor/sensor
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.5, 0, size * 0.22, 0, Math.PI * 2);
      ctx.fill();
      // Medical pack
      ctx.fillStyle = pal.edge;
      ctx.fillRect(-size * 0.9, -size * 0.3, size * 0.4, size * 0.6);
      break;
    }

    // ---- Tessellate: crystalline, faceted, radially symmetric -------------

    case 'mote': {
      // Floating crystal worker — smooth gem body with harvest tendrils.
      // Outer glow aura
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 1.08, 6, Math.PI / 6);
      ctx.fill();
      ctx.globalAlpha = 1;
      // Main crystal body
      ctx.fillStyle = pal.body;
      ngon(ctx, size * 0.86, 6, Math.PI / 6);
      ctx.fill();
      ctx.stroke();
      // Inner facet ring
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.09;
      ngon(ctx, size * 0.56, 6, Math.PI / 6);
      ctx.stroke();
      // Core
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.3, 6, Math.PI / 6);
      ctx.fill();
      // Harvest tendrils extending forward
      ctx.strokeStyle = pal.glow + 'cc';
      ctx.lineWidth = size * 0.08;
      for (const oy of [-0.26, 0, 0.26]) {
        ctx.beginPath();
        ctx.moveTo(size * 0.76, oy * size);
        ctx.lineTo(size * 1.35, oy * size * 1.6);
        ctx.stroke();
      }
      break;
    }

    case 'hexlet': {
      // Generic hex unit (fallback / legacy).
      ctx.lineWidth = Math.max(1, size * 0.16);
      ngon(ctx, size, 6, Math.PI / 6);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.09;
      ngon(ctx, size * 0.68, 6, Math.PI / 6);
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.3, 6, Math.PI / 6);
      ctx.fill();
      ctx.fillStyle = pal.edge;
      poly(ctx, [[size * 1.05, 0], [size * 0.65, size * 0.18], [size * 0.65, -size * 0.18]]);
      ctx.fill();
      break;
    }

    case 'sliver': {
      // Long diamond hull — Tessellate ranged unit.
      poly(ctx, [
        [size * 1.35, 0],
        [0, size * 0.62],
        [-size * 0.75, 0],
        [0, -size * 0.62],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.08;
      ctx.beginPath();
      ctx.moveTo(-size * 0.6, 0);
      ctx.lineTo(size * 1.1, 0);
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      poly(ctx, [
        [size * 0.7, 0],
        [0, size * 0.26],
        [-size * 0.3, 0],
        [0, -size * 0.26],
      ]);
      ctx.fill();
      ctx.fillStyle = pal.edge;
      poly(ctx, [[size * 0.1, size * 0.62], [-size * 0.05, size * 0.9], [-size * 0.2, size * 0.62]]);
      ctx.fill();
      poly(ctx, [[size * 0.1, -size * 0.62], [-size * 0.05, -size * 0.9], [-size * 0.2, -size * 0.62]]);
      ctx.fill();
      break;
    }

    case 'phantom': {
      // Swept-wing crystal hunter: crescent blades + phase trail.
      // Phase exhaust at rear
      ctx.strokeStyle = pal.glow + '77';
      ctx.lineWidth = size * 0.09;
      for (const oy of [-0.4, 0, 0.4]) {
        ctx.beginPath();
        ctx.moveTo(-size * 0.55, oy * size);
        ctx.lineTo(-size * 1.5, oy * size * 1.6);
        ctx.stroke();
      }
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = Math.max(1, size * 0.16);
      // Upper swept wing blade
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 1.1, 0],
        [size * 0.5, -size * 0.28],
        [-size * 0.25, -size * 0.9],
        [-size * 0.6, -size * 0.68],
        [-size * 0.08, -size * 0.28],
        [size * 0.3, -size * 0.14],
      ]);
      ctx.fill();
      ctx.stroke();
      // Lower swept wing blade
      poly(ctx, [
        [size * 1.1, 0],
        [size * 0.3, size * 0.14],
        [-size * 0.08, size * 0.28],
        [-size * 0.6, size * 0.68],
        [-size * 0.25, size * 0.9],
        [size * 0.5, size * 0.28],
      ]);
      ctx.fill();
      ctx.stroke();
      // Central spine
      ctx.fillStyle = pal.glow;
      poly(ctx, [
        [size * 1.1, 0],
        [size * 0.3, size * 0.1],
        [-size * 0.52, 0],
        [size * 0.3, -size * 0.1],
      ]);
      ctx.fill();
      // Bright tip
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(size * 0.75, 0, size * 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      break;
    }

    case 'cluster': {
      // Three bonded crystals orbiting a core.
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        ctx.save();
        ctx.translate(Math.cos(a) * size * 0.52, Math.sin(a) * size * 0.52);
        ctx.rotate(a);
        ctx.fillStyle = pal.body;
        ctx.strokeStyle = pal.edge;
        ctx.lineWidth = size * 0.12;
        ngon(ctx, size * 0.58, 3, 0);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = pal.glow;
        ngon(ctx, size * 0.26, 3, 0);
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.07;
      ctx.setLineDash([size * 0.15, size * 0.12]);
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.28, 6, 0);
      ctx.fill();
      break;
    }

    case 'sentinel': {
      // Crystal war-form: wide body with four pylon corners + energy matrix.
      // Corner crystal pylons
      const pylonPos: [number,number][] = [[0.78, 0.72],[0.78,-0.72],[-0.68,-0.62],[-0.68, 0.62]];
      for (const [px, py] of pylonPos) {
        ctx.fillStyle = pal.glow;
        ctx.strokeStyle = pal.edge;
        ctx.lineWidth = Math.max(1, size * 0.1);
        poly(ctx, [
          [px * size, py * size - size * 0.22],
          [(px + 0.26) * size, py * size],
          [px * size, py * size + size * 0.22],
          [(px - 0.26) * size, py * size],
        ]);
        ctx.fill();
        ctx.stroke();
      }
      // Energy connecting lattice between pylons
      ctx.strokeStyle = pal.glow + '77';
      ctx.lineWidth = size * 0.055;
      for (let i = 0; i < 4; i++) {
        const p1 = pylonPos[i], p2 = pylonPos[(i + 1) % 4];
        ctx.beginPath();
        ctx.moveTo(p1[0] * size, p1[1] * size);
        ctx.lineTo(p2[0] * size, p2[1] * size);
        ctx.stroke();
      }
      // Main body
      ctx.fillStyle = pal.body;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = Math.max(1, size * 0.16);
      poly(ctx, [
        [size * 0.82, size * 0.42],
        [size * 0.82, -size * 0.42],
        [size * 0.22, -size * 0.9],
        [-size * 0.6, -size * 0.78],
        [-size * 0.78, 0],
        [-size * 0.6, size * 0.78],
        [size * 0.22, size * 0.9],
      ]);
      ctx.fill();
      ctx.stroke();
      // Energy ring
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.1;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      // Core
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.26, 6, 0);
      ctx.fill();
      break;
    }

    case 'specter': {
      // Phase-shifted infiltrator: elongated crystal with trailing wisps.
      poly(ctx, [
        [size * 1.4, 0],
        [size * 0.3, size * 0.5],
        [-size * 0.9, size * 0.3],
        [-size * 1.0, 0],
        [-size * 0.9, -size * 0.3],
        [size * 0.3, -size * 0.5],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      poly(ctx, [
        [size * 1.0, 0],
        [size * 0.1, size * 0.26],
        [-size * 0.55, 0],
        [size * 0.1, -size * 0.26],
      ]);
      ctx.fill();
      ctx.strokeStyle = pal.glow + 'aa';
      ctx.lineWidth = size * 0.07;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(-size * 0.85, i * size * 0.18);
        ctx.lineTo(-size * 1.5, i * size * 0.28);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      poly(ctx, [[size * 1.4, 0], [size * 1.05, size * 0.14], [size * 1.05, -size * 0.14]]);
      ctx.fill();
      break;
    }

    case 'monolith': {
      // Tall faceted spire.
      poly(ctx, [
        [size * 0.55, size * 1.1],
        [size * 0.9, -size * 0.3],
        [0, -size * 1.2],
        [-size * 0.9, -size * 0.3],
        [-size * 0.55, size * 1.1],
      ]);
      ctx.fill();
      ctx.stroke();
      const grad = ctx.createLinearGradient(0, -size * 1.1, 0, size * 1.0);
      grad.addColorStop(0, pal.glow);
      grad.addColorStop(0.5, pal.edge);
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      poly(ctx, [
        [size * 0.07, -size * 1.1],
        [size * 0.18, 0],
        [size * 0.07, size * 0.9],
        [-size * 0.07, size * 0.9],
        [-size * 0.18, 0],
        [-size * 0.07, -size * 1.1],
      ]);
      ctx.fill();
      ctx.fillStyle = pal.glow;
      poly(ctx, [[size * 0.9, -size * 0.3], [size * 1.2, -size * 0.55], [size * 0.65, -size * 0.55]]);
      ctx.fill();
      poly(ctx, [[-size * 0.9, -size * 0.3], [-size * 1.2, -size * 0.55], [-size * 0.65, -size * 0.55]]);
      ctx.fill();
      break;
    }

    // ---- Wayfarers: walking frames, folding legs, slung cargo --------------
    // Read by their legs. Concord rolls on tracks and wheels, Tessellate
    // floats; every Wayfarer machine stands on visible jointed limbs, so the
    // faction is identifiable from outline alone even at a distance.

    case 'porter': {
      // Three-legged hauler: tripod stance, drum body, cargo sling underneath.
      const lw = Math.max(1, size * 0.14);
      ctx.lineWidth = lw;
      // Legs at 120° — two forward, one trailing.
      ctx.strokeStyle = pal.edge; // legs read against dark ground
      ctx.lineWidth = size * 0.26;
      for (const a of [-2.2, 0.0, 2.2]) {
        const kx = Math.cos(a) * size * 1.15;
        const ky = Math.sin(a) * size * 1.15;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(kx * 0.55, ky * 0.55); // knee
        ctx.lineTo(kx, ky);
        ctx.stroke();
        // Foot pad
        ctx.fillStyle = pal.edge;
        ctx.beginPath();
        ctx.arc(kx, ky, size * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
      // Cargo sling slung beneath the frame.
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.ellipse(-size * 0.15, size * 0.3, size * 0.62, size * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Drum body
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = lw;
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.ellipse(0, -size * 0.05, size * 0.92, size * 0.74, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Forward sensor lamp
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.5, -size * 0.05, size * 0.24, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'drifter': {
      // Canopied rifleman: two folding legs under a stretched fabric awning.
      const lw = Math.max(1, size * 0.14);
      ctx.lineWidth = size * 0.2;
      ctx.strokeStyle = pal.edge; // legs read against dark ground
      for (const oy of [-0.5, 0.5]) {
        ctx.beginPath();
        ctx.moveTo(-size * 0.1, oy * size * 0.6);
        ctx.lineTo(-size * 0.5, oy * size * 1.15);
        ctx.lineTo(-size * 0.14, oy * size * 1.6);
        ctx.stroke();
      }
      // Fabric canopy — a shallow arc, the faction's signature.
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.moveTo(-size * 0.62, -size * 0.62);
      ctx.quadraticCurveTo(size * 0.25, -size * 1.05, size * 0.6, -size * 0.3);
      ctx.lineTo(size * 0.42, -size * 0.18);
      ctx.quadraticCurveTo(size * 0.1, -size * 0.72, -size * 0.56, -size * 0.44);
      ctx.closePath();
      ctx.fill();
      // Torso
      ctx.lineWidth = lw;
      ctx.strokeStyle = pal.edge;
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 0.62, size * 0.44],
        [size * 0.68, -size * 0.44],
        [-size * 0.26, -size * 0.62],
        [-size * 0.6, 0],
        [-size * 0.26, size * 0.62],
      ]);
      ctx.fill();
      ctx.stroke();
      // Visor
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.3, 0, size * 0.13, 0, Math.PI * 2);
      ctx.fill();
      // Long rifle
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.44, -size * 0.08, size * 0.82, size * 0.16);
      break;
    }

    case 'rambler': {
      // Breacher: hunched frame striding on two heavy forward limbs.
      const lw = Math.max(1, size * 0.15);
      ctx.lineWidth = size * 0.2;
      ctx.strokeStyle = pal.edge; // legs read against dark ground
      // Heavy forward legs, mid-stride (one extended, one gathered).
      ctx.beginPath();
      ctx.moveTo(size * 0.1, -size * 0.4);
      ctx.lineTo(size * 0.62, -size * 0.74);
      ctx.lineTo(size * 0.52, -size * 1.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(size * 0.1, size * 0.4);
      ctx.lineTo(size * 0.38, size * 0.82);
      ctx.lineTo(size * 0.72, size * 0.98);
      ctx.stroke();
      // Trailing limb
      ctx.beginPath();
      ctx.moveTo(-size * 0.35, 0);
      ctx.lineTo(-size * 0.85, size * 0.3);
      ctx.stroke();
      // Hunched body
      ctx.lineWidth = lw;
      ctx.strokeStyle = pal.edge;
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 0.72, 0],
        [size * 0.34, -size * 0.58],
        [-size * 0.44, -size * 0.6],
        [-size * 0.7, 0],
        [-size * 0.44, size * 0.6],
        [size * 0.34, size * 0.58],
      ]);
      ctx.fill();
      ctx.stroke();
      // Ram plate
      ctx.fillStyle = pal.edge;
      poly(ctx, [
        [size * 0.72, -size * 0.34],
        [size * 1.05, -size * 0.16],
        [size * 1.05, size * 0.16],
        [size * 0.72, size * 0.34],
      ]);
      ctx.fill();
      ctx.fillStyle = pal.glow;
      ctx.fillRect(-size * 0.1, -size * 0.14, size * 0.3, size * 0.28);
      break;
    }

    case 'skipper': {
      // Sail scout: triangular sail raked back, slim hull, one outrigger.
      const lw = Math.max(1, size * 0.13);
      ctx.lineWidth = lw;
      // Outrigger float and spar
      ctx.strokeStyle = pal.edge; // legs read against dark ground
      ctx.lineWidth = size * 0.15;
      ctx.beginPath();
      ctx.moveTo(0, size * 0.2);
      ctx.lineTo(-size * 0.1, size * 0.95);
      ctx.stroke();
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.ellipse(-size * 0.12, size * 0.84, size * 0.42, size * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
      // Sail — the silhouette that names the unit.
      ctx.fillStyle = pal.body;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = lw;
      poly(ctx, [
        [size * 0.46, -size * 0.1],
        [-size * 0.3, -size * 1.18],
        [-size * 0.56, -size * 0.06],
      ]);
      ctx.fill();
      ctx.stroke();
      // Mast
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.09;
      ctx.beginPath();
      ctx.moveTo(size * 0.46, -size * 0.1);
      ctx.lineTo(-size * 0.3, -size * 1.18);
      ctx.stroke();
      // Slim hull
      ctx.fillStyle = pal.dim;
      poly(ctx, [
        [size * 0.92, 0],
        [size * 0.2, -size * 0.3],
        [-size * 0.72, -size * 0.2],
        [-size * 0.72, size * 0.2],
        [size * 0.2, size * 0.3],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.4, 0, size * 0.11, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'lofter': {
      // Walking sling: tall A-frame with a counterweighted throwing arm.
      const lw = Math.max(1, size * 0.13);
      ctx.strokeStyle = pal.edge; // legs read against dark ground
      ctx.lineWidth = size * 0.15;
      // Four splayed legs
      for (const [lx, ly] of [[-0.55, -0.8], [-0.55, 0.8], [0.5, -0.72], [0.5, 0.72]]) {
        ctx.beginPath();
        ctx.moveTo(lx * size * 0.4, ly * size * 0.3);
        ctx.lineTo(lx * size, ly * size);
        ctx.stroke();
      }
      // Platform
      ctx.lineWidth = lw;
      ctx.strokeStyle = pal.edge;
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 0.5, size * 0.44],
        [size * 0.5, -size * 0.44],
        [-size * 0.6, -size * 0.52],
        [-size * 0.6, size * 0.52],
      ]);
      ctx.fill();
      ctx.stroke();
      // A-frame mast
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.11;
      ctx.beginPath();
      ctx.moveTo(-size * 0.3, -size * 0.3);
      ctx.lineTo(size * 0.05, -size * 0.95);
      ctx.lineTo(-size * 0.3, size * 0.3);
      ctx.stroke();
      // Throwing arm reaching forward
      ctx.lineWidth = size * 0.13;
      ctx.beginPath();
      ctx.moveTo(size * 0.05, -size * 0.95);
      ctx.lineTo(size * 1.08, -size * 0.34);
      ctx.stroke();
      // Sling pouch
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 1.12, -size * 0.3, size * 0.17, 0, Math.PI * 2);
      ctx.fill();
      // Counterweight
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.arc(-size * 0.42, 0, size * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'tinker': {
      // Field mechanic: small walker with a canopy and two tool arms.
      const lw = Math.max(1, size * 0.13);
      ctx.strokeStyle = pal.edge; // legs read against dark ground
      ctx.lineWidth = size * 0.19;
      for (const oy of [-0.55, 0.55]) {
        ctx.beginPath();
        ctx.moveTo(-size * 0.1, oy * size * 0.5);
        ctx.lineTo(-size * 0.38, oy * size * 1.25);
        ctx.stroke();
      }
      // Canopy
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.moveTo(-size * 0.5, -size * 0.5);
      ctx.quadraticCurveTo(size * 0.1, -size * 0.92, size * 0.5, -size * 0.3);
      ctx.lineTo(size * 0.34, -size * 0.2);
      ctx.quadraticCurveTo(size * 0.0, -size * 0.62, -size * 0.44, -size * 0.34);
      ctx.closePath();
      ctx.fill();
      // Body
      ctx.lineWidth = lw;
      ctx.strokeStyle = pal.edge;
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.82, size * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Tool arms
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.1;
      for (const oy of [-0.34, 0.34]) {
        ctx.beginPath();
        ctx.moveTo(size * 0.3, oy * size);
        ctx.lineTo(size * 0.82, oy * size * 1.5);
        ctx.stroke();
      }
      // Repair spark — the green cross reads as "support" at a glance.
      ctx.fillStyle = '#9bf07a';
      ctx.fillRect(-size * 0.16, -size * 0.5, size * 0.32, size * 1.0);
      ctx.fillRect(-size * 0.5, -size * 0.16, size * 1.0, size * 0.32);
      break;
    }

    case 'braceback': {
      // Heavy walker braced to strike: front legs planted wide and dug in.
      const lw = Math.max(1, size * 0.15);
      ctx.strokeStyle = pal.edge; // legs read against dark ground
      ctx.lineWidth = size * 0.22;
      // Planted front legs, angled forward into the ground.
      for (const oy of [-0.62, 0.62]) {
        ctx.beginPath();
        ctx.moveTo(size * 0.2, oy * size * 0.5);
        ctx.lineTo(size * 0.78, oy * size * 0.86);
        ctx.lineTo(size * 1.0, oy * size * 1.18);
        ctx.stroke();
      }
      // Rear legs gathered
      ctx.lineWidth = size * 0.17;
      for (const oy of [-0.5, 0.5]) {
        ctx.beginPath();
        ctx.moveTo(-size * 0.3, oy * size * 0.5);
        ctx.lineTo(-size * 0.78, oy * size * 0.92);
        ctx.stroke();
      }
      // Broad armoured carapace
      ctx.lineWidth = lw;
      ctx.strokeStyle = pal.edge;
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 0.66, size * 0.5],
        [size * 0.66, -size * 0.5],
        [size * 0.2, -size * 0.82],
        [-size * 0.6, -size * 0.74],
        [-size * 0.88, 0],
        [-size * 0.6, size * 0.74],
        [size * 0.2, size * 0.82],
      ]);
      ctx.fill();
      ctx.stroke();
      // Dorsal ridge plates
      ctx.fillStyle = pal.dim;
      for (const rx of [-0.4, -0.05, 0.3]) {
        ctx.fillRect(rx * size, -size * 0.2, size * 0.16, size * 0.4);
      }
      // Striking maul held forward
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.6, -size * 0.14, size * 0.5, size * 0.28);
      poly(ctx, [
        [size * 1.1, -size * 0.36],
        [size * 1.42, -size * 0.2],
        [size * 1.42, size * 0.2],
        [size * 1.1, size * 0.36],
      ]);
      ctx.fill();
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.1, 0, size * 0.16, 0, Math.PI * 2);
      ctx.fill();
      break;
    }


    // ---- Air: no legs, no tracks, nothing touching the ground -------------
    // The renderer drops their shadow further below them, so the silhouette
    // only has to say "this thing is not walking".

    case 'kestrel': {
      // Concord gunship: blunt fuselage, stub wings, twin engine pods.
      const lw = Math.max(1, size * 0.13);
      ctx.lineWidth = lw;
      // Rotor blur discs over each pod.
      ctx.fillStyle = pal.glow + '55';
      for (const oy of [-0.78, 0.78]) {
        ctx.beginPath();
        ctx.ellipse(size * 0.1, oy * size, size * 0.52, size * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Stub wings
      ctx.fillStyle = pal.dim;
      ctx.fillRect(-size * 0.1, -size * 0.92, size * 0.42, size * 1.84);
      ctx.strokeRect(-size * 0.1, -size * 0.92, size * 0.42, size * 1.84);
      // Fuselage
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 1.05, 0],
        [size * 0.45, -size * 0.38],
        [-size * 0.75, -size * 0.32],
        [-size * 0.95, 0],
        [-size * 0.75, size * 0.32],
        [size * 0.45, size * 0.38],
      ]);
      ctx.fill();
      ctx.stroke();
      // Chin gun
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.75, -size * 0.09, size * 0.62, size * 0.18);
      // Canopy
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.ellipse(size * 0.34, 0, size * 0.22, size * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'mirage': {
      // Tessellate lens: a faceted disc with shards held in orbit around it.
      const lw = Math.max(1, size * 0.12);
      ctx.lineWidth = lw;
      ctx.fillStyle = pal.dim;
      ngon(ctx, size * 0.78, 6, 0.26);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.body;
      ngon(ctx, size * 0.5, 6, 0.26);
      ctx.fill();
      // Focus
      ctx.fillStyle = pal.glow;
      poly(ctx, [
        [size * 0.86, 0],
        [size * 0.3, -size * 0.22],
        [size * 0.3, size * 0.22],
      ]);
      ctx.fill();
      // Orbiting shards, fixed offsets so there is no per-frame allocation.
      ctx.fillStyle = pal.edge;
      for (const a of [0.9, 2.6, 4.3]) {
        const ox = Math.cos(a) * size * 1.08;
        const oy = Math.sin(a) * size * 1.08;
        poly(ctx, [
          [ox + size * 0.2, oy],
          [ox, oy - size * 0.24],
          [ox - size * 0.2, oy],
          [ox, oy + size * 0.24],
        ]);
        ctx.fill();
      }
      break;
    }

    case 'kite': {
      // Wayfarer glider: a swept canvas delta with the cargo pod slung under.
      const lw = Math.max(1, size * 0.12);
      ctx.lineWidth = lw;
      // Canvas wing
      ctx.fillStyle = pal.body;
      poly(ctx, [
        [size * 1.15, 0],
        [-size * 0.5, -size * 1.02],
        [-size * 0.78, -size * 0.2],
        [-size * 0.78, size * 0.2],
        [-size * 0.5, size * 1.02],
      ]);
      ctx.fill();
      ctx.stroke();
      // Spars
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.07;
      for (const oy of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(size * 1.15, 0);
        ctx.lineTo(-size * 0.5, oy * size * 1.02);
        ctx.stroke();
      }
      // Slung pod
      ctx.fillStyle = pal.dim;
      ctx.beginPath();
      ctx.ellipse(size * 0.05, 0, size * 0.46, size * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.34, 0, size * 0.13, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    default: {
      // A new ShapeId with no case here would otherwise draw nothing at all —
      // an invisible unit that still moves, fights and dies. This makes that a
      // compile error, and still draws something if one slips through.
      const _exhaustive: never = shape;
      void _exhaustive;
      ctx.fillStyle = pal.body;
      ngon(ctx, size, 6);
      ctx.fill();
      ctx.stroke();
      break;
    }
  }
}

export type BuildingLook = 'hq' | 'supply' | 'military' | 'tech' | 'defence';

export function lookForRole(role: string): BuildingLook {
  switch (role) {
    case 'Headquarters':
      return 'hq';
    case 'Supply':
      return 'supply';
    case 'Military':
      return 'military';
    case 'Tech':
      return 'tech';
    default:
      return 'defence';
  }
}

/**
 * Draws a structure centred at the origin. `w`/`h` are the full footprint in
 * world units; `style` picks the faction's structural family.
 */
export function drawBuildingShape(
  ctx: Ctx,
  look: BuildingLook,
  w: number,
  h: number,
  pal: PlayerPalette,
  style: FactionStyle,
  phase: number,
): void {
  const hw = w / 2;
  const hh = h / 2;
  const crystal = style === 'crystal';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.06);
  ctx.strokeStyle = pal.edge;

  if (crystal) {
    const c = Math.min(hw, hh) * 0.42;
    ctx.fillStyle = pal.dim;
    poly(ctx, [
      [-hw + c, -hh],
      [hw - c, -hh],
      [hw, -hh + c],
      [hw, hh - c],
      [hw - c, hh],
      [-hw + c, hh],
      [-hw, hh - c],
      [-hw, -hh + c],
    ]);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.body;
    poly(ctx, [
      [0, -hh * 0.72],
      [hw * 0.72, 0],
      [0, hh * 0.72],
      [-hw * 0.72, 0],
    ]);
    ctx.fill();
    ctx.strokeStyle = pal.glow;
    ctx.lineWidth = Math.max(1, Math.min(hw, hh) * 0.04);
    ctx.setLineDash([Math.min(hw, hh) * 0.1, Math.min(hw, hh) * 0.08]);
    poly(ctx, [
      [0, -hh * 0.72],
      [hw * 0.72, 0],
      [0, hh * 0.72],
      [-hw * 0.72, 0],
    ]);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (style === 'nomad') {
    // Wayfarer structures are pitched, not poured: a staked ground sheet with
    // a tented roof over it and guy lines at the corners.
    const m = Math.min(hw, hh);
    // Ground sheet, corners pulled in unevenly so it reads as fabric.
    ctx.fillStyle = pal.dim;
    poly(ctx, [
      [-hw + m * 0.3, -hh],
      [hw - m * 0.14, -hh + m * 0.1],
      [hw, hh - m * 0.3],
      [-hw + m * 0.16, hh],
      [-hw, -hh + m * 0.34],
    ]);
    ctx.fill();
    ctx.stroke();
    // Tented roof: two panels meeting at a ridge line.
    ctx.fillStyle = pal.body;
    poly(ctx, [
      [-hw * 0.74, 0],
      [0, -hh * 0.78],
      [hw * 0.74, 0],
      [0, hh * 0.26],
    ]);
    ctx.fill();
    ctx.stroke();
    // Ridge pole
    ctx.strokeStyle = pal.edge;
    ctx.lineWidth = Math.max(1, m * 0.05);
    ctx.beginPath();
    ctx.moveTo(-hw * 0.74, 0);
    ctx.lineTo(0, -hh * 0.78);
    ctx.lineTo(hw * 0.74, 0);
    ctx.stroke();
    // Guy lines staked to the corners.
    ctx.strokeStyle = pal.glow;
    ctx.lineWidth = Math.max(1, m * 0.035);
    for (const [gx, gy] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as [number, number][]) {
      ctx.beginPath();
      ctx.moveTo(0, -hh * 0.72);
      ctx.lineTo(gx * hw, gy * hh);
      ctx.stroke();
    }
  } else {
    const c = Math.min(hw, hh) * 0.28;
    ctx.fillStyle = pal.dim;
    poly(ctx, [
      [-hw, -hh],
      [hw - c, -hh],
      [hw, -hh + c],
      [hw, hh],
      [-hw + c, hh],
      [-hw, hh - c],
    ]);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.body;
    ctx.fillRect(-hw * 0.62, -hh * 0.62, hw * 1.24, hh * 1.24);
    ctx.fillStyle = pal.glow;
    for (const [rx, ry] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55]] as [number, number][]) {
      ctx.beginPath();
      ctx.arc(rx * hw, ry * hh, Math.min(hw, hh) * 0.07, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.save();
  ctx.fillStyle = pal.glow;
  const r = Math.min(hw, hh) * 0.36;
  switch (look) {
    case 'hq': {
      // Hex for crystal, square for industrial, a pitched triangle for nomad.
      const sides = crystal ? 6 : style === 'nomad' ? 3 : 4;
      const spin = crystal ? 0 : style === 'nomad' ? -Math.PI / 2 : Math.PI / 4;
      ngon(ctx, r, sides, spin);
      ctx.fill();
      ctx.fillStyle = pal.edge;
      ngon(ctx, r * 0.45, sides, spin);
      ctx.fill();
      break;
    }
    case 'supply':
      ctx.fillRect(-r * 0.8, -r * 0.25, r * 1.6, r * 0.5);
      ctx.fillRect(-r * 0.25, -r * 0.8, r * 0.5, r * 1.6);
      break;
    case 'military':
      poly(ctx, [
        [0, -r],
        [r * 0.9, r * 0.7],
        [-r * 0.9, r * 0.7],
      ]);
      ctx.fill();
      break;
    case 'tech':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.75, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = Math.max(1, r * 0.18);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.15, phase, phase + Math.PI * 1.3);
      ctx.stroke();
      break;
    case 'defence':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(0, -r * 0.22, r * 1.9, r * 0.44);
      break;
  }
  ctx.restore();
}

/** Scrap heaps and lumen vents. */
export function drawResourceShape(
  ctx: Ctx,
  kind: 'scrap' | 'lumen',
  radius: number,
  fill: string,
  edge: string,
  remaining: number,
  phase: number,
): void {
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = edge;
  const scale = 0.55 + 0.45 * remaining;

  if (kind === 'scrap') {
    // SC-style mineral cluster — 4 angular chunks.
    const angles = [0.3, 1.4, 2.5, 3.9];
    const sizes  = [0.72, 0.60, 0.68, 0.55];
    for (let i = 0; i < 4; i++) {
      const a = angles[i];
      const d = i < 2 ? radius * 0.3 : radius * 0.18;
      ctx.save();
      ctx.translate(Math.cos(a) * d, Math.sin(a) * d);
      ctx.rotate(a * 1.3);
      const s = radius * sizes[i] * scale;
      ctx.fillStyle = fill;
      poly(ctx, [
        [0, -s],
        [s * 0.65, -s * 0.1],
        [s * 0.5, s * 0.75],
        [-s * 0.5, s * 0.75],
        [-s * 0.65, -s * 0.1],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = edge;
      poly(ctx, [[0, -s], [s * 0.65, -s * 0.1], [s * 0.1, s * 0.2]]);
      ctx.fill();
      ctx.restore();
    }
  } else {
    // Pulsing concentric hexagon lumen vent.
    const pulse = 0.88 + Math.sin(phase) * 0.12;
    ctx.globalAlpha = 0.22 + Math.sin(phase * 1.3) * 0.08;
    ctx.fillStyle = edge;
    ngon(ctx, radius * scale * pulse * 1.35, 6, Math.PI / 6);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = fill;
    ngon(ctx, radius * scale * pulse, 6, Math.PI / 6);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.2;
    ngon(ctx, radius * 0.65 * scale * pulse, 6, Math.PI / 6);
    ctx.stroke();
    ctx.fillStyle = edge;
    ngon(ctx, radius * 0.38 * scale * pulse, 6, Math.PI / 6);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.6 + Math.sin(phase * 1.7) * 0.3;
    ngon(ctx, radius * 0.16 * scale, 6, Math.PI / 6);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}
