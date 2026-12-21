import type { ShapeId } from '../sim/defs';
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
): void {
  ctx.lineJoin = 'round';
  ctx.fillStyle = pal.body;
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = Math.max(1, size * 0.16);

  switch (shape) {
    // Vanguard Concord — hard angles, forward-leaning plates.
    case 'chevron':
      poly(ctx, [
        [size * 1.25, 0],
        [-size * 0.6, size * 0.85],
        [-size * 0.2, 0],
        [-size * 0.6, -size * 0.85],
      ]);
      ctx.fill();
      ctx.stroke();
      break;

    case 'wedge':
      poly(ctx, [
        [size * 1.1, 0],
        [-size * 0.7, size * 0.7],
        [-size * 0.7, -size * 0.7],
      ]);
      ctx.fill();
      ctx.stroke();
      break;

    case 'bulk':
      // Slab-sided bruiser with a bolted front plate.
      poly(ctx, [
        [size * 0.95, size * 0.5],
        [size * 0.95, -size * 0.5],
        [size * 0.2, -size * 0.95],
        [-size * 0.85, -size * 0.75],
        [-size * 0.85, size * 0.75],
        [size * 0.2, size * 0.95],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.dim;
      poly(ctx, [
        [size * 0.95, size * 0.35],
        [size * 0.95, -size * 0.35],
        [size * 0.35, -size * 0.45],
        [size * 0.35, size * 0.45],
      ]);
      ctx.fill();
      break;

    case 'mortar': {
      // Squat chassis with a long barrel.
      ctx.save();
      ctx.fillStyle = pal.dim;
      ctx.fillRect(-size * 0.85, -size * 0.7, size * 1.5, size * 1.4);
      ctx.strokeRect(-size * 0.85, -size * 0.7, size * 1.5, size * 1.4);
      ctx.restore();
      ctx.fillStyle = pal.body;
      ctx.fillRect(-size * 0.1, -size * 0.22, size * 1.5, size * 0.44);
      ctx.strokeRect(-size * 0.1, -size * 0.22, size * 1.5, size * 0.44);
      ctx.beginPath();
      ctx.arc(-size * 0.1, 0, size * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    // Tessellate — crystalline, radial, faceted.
    case 'hexlet':
      ngon(ctx, size, 6, Math.PI / 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.42, 6, Math.PI / 6);
      ctx.fill();
      break;

    case 'sliver':
      poly(ctx, [
        [size * 1.35, 0],
        [0, size * 0.62],
        [-size * 0.75, 0],
        [0, -size * 0.62],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      poly(ctx, [
        [size * 0.7, 0],
        [0, size * 0.26],
        [-size * 0.3, 0],
        [0, -size * 0.26],
      ]);
      ctx.fill();
      break;

    case 'cluster': {
      // Three bonded crystals orbiting a core.
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        ctx.save();
        ctx.translate(Math.cos(a) * size * 0.52, Math.sin(a) * size * 0.52);
        ctx.rotate(a);
        ngon(ctx, size * 0.58, 3, 0);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.38, 6, 0);
      ctx.fill();
      break;
    }

    case 'monolith':
      poly(ctx, [
        [size * 0.55, size * 1.1],
        [size * 0.9, -size * 0.3],
        [0, -size * 1.2],
        [-size * 0.9, -size * 0.3],
        [-size * 0.55, size * 1.1],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.glow;
      poly(ctx, [
        [0, -size * 0.95],
        [size * 0.4, -size * 0.1],
        [0, size * 0.5],
        [-size * 0.4, -size * 0.1],
      ]);
      ctx.fill();
      break;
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
 * world units; `crystal` picks the Tessellate styling over the Concord one.
 */
export function drawBuildingShape(
  ctx: Ctx,
  look: BuildingLook,
  w: number,
  h: number,
  pal: PlayerPalette,
  crystal: boolean,
  phase: number,
): void {
  const hw = w / 2;
  const hh = h / 2;
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.06);
  ctx.strokeStyle = pal.edge;

  if (crystal) {
    // Tessellate: chamfered, faceted slabs.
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
  } else {
    // Concord: riveted boxes with a cut corner.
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
  }

  // Role marker in the middle.
  ctx.save();
  ctx.fillStyle = pal.glow;
  const r = Math.min(hw, hh) * 0.36;
  switch (look) {
    case 'hq':
      ngon(ctx, r, crystal ? 6 : 4, crystal ? 0 : Math.PI / 4);
      ctx.fill();
      ctx.fillStyle = pal.edge;
      ngon(ctx, r * 0.45, crystal ? 6 : 4, crystal ? 0 : Math.PI / 4);
      ctx.fill();
      break;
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
      // Turret barrel pointing along the structure's facing.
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
    ctx.fillStyle = fill;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.6;
      ctx.save();
      ctx.translate(Math.cos(a) * radius * 0.34, Math.sin(a) * radius * 0.34);
      ctx.rotate(a * 1.7);
      const s = radius * 0.62 * scale;
      poly(ctx, [
        [-s, s * 0.6],
        [0, -s],
        [s, s * 0.6],
      ]);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  } else {
    const pulse = 0.85 + Math.sin(phase) * 0.15;
    ctx.fillStyle = fill;
    ngon(ctx, radius * scale * pulse, 6, Math.PI / 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = edge;
    ngon(ctx, radius * 0.42 * scale * pulse, 6, Math.PI / 6);
    ctx.fill();
  }
}
