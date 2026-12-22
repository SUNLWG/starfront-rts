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

    // ---- Vanguard Concord: angular, riveted, industrial --------------------

    case 'chevron': {
      // Arrowhead hull
      poly(ctx, [
        [size * 1.25, 0],
        [-size * 0.6, size * 0.85],
        [-size * 0.2, 0],
        [-size * 0.6, -size * 0.85],
      ]);
      ctx.fill();
      ctx.stroke();
      // Sensor dome (cockpit)
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.52, 0, size * 0.2, 0, Math.PI * 2);
      ctx.fill();
      // Engine exhausts at rear
      ctx.fillStyle = pal.dim;
      ctx.fillRect(-size * 0.62, -size * 0.56, size * 0.22, size * 0.3);
      ctx.fillRect(-size * 0.62, size * 0.26, size * 0.22, size * 0.3);
      break;
    }

    case 'wedge': {
      // Heavy triangular hull
      poly(ctx, [
        [size * 1.1, 0],
        [-size * 0.7, size * 0.7],
        [-size * 0.7, -size * 0.7],
      ]);
      ctx.fill();
      ctx.stroke();
      // Frontal armour brace line
      ctx.strokeStyle = pal.dim;
      ctx.lineWidth = size * 0.11;
      ctx.beginPath();
      ctx.moveTo(size * 0.6, -size * 0.3);
      ctx.lineTo(size * 0.6, size * 0.3);
      ctx.stroke();
      // Twin barrel slots
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.58, -size * 0.11, size * 0.56, size * 0.1);
      ctx.fillRect(size * 0.58, size * 0.01, size * 0.56, size * 0.1);
      break;
    }

    case 'bulk': {
      // Slab-sided bruiser — hexagonal hull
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
      // Turret dome
      ctx.fillStyle = pal.dim;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.12;
      ctx.beginPath();
      ctx.arc(size * 0.1, 0, size * 0.46, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Barrel
      ctx.fillStyle = pal.edge;
      ctx.fillRect(size * 0.1, -size * 0.1, size * 0.92, size * 0.2);
      // Rivet dots on hull flanks
      ctx.fillStyle = pal.glow;
      for (const [rx, ry] of [[-0.5, 0.58], [-0.6, -0.42], [0.45, 0.72]] as [number, number][]) {
        ctx.beginPath();
        ctx.arc(rx * size, ry * size, size * 0.09, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'mortar': {
      // Squat chassis with elevation cylinder + barrel
      ctx.save();
      ctx.fillStyle = pal.dim;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.12;
      ctx.fillRect(-size * 0.85, -size * 0.7, size * 1.5, size * 1.4);
      ctx.strokeRect(-size * 0.85, -size * 0.7, size * 1.5, size * 1.4);
      // Stabiliser legs
      ctx.lineWidth = size * 0.13;
      ctx.beginPath(); ctx.moveTo(-size * 0.85, -size * 0.5); ctx.lineTo(-size * 1.15, -size * 0.9); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-size * 0.85, size * 0.5); ctx.lineTo(-size * 1.15, size * 0.9); ctx.stroke();
      ctx.restore();
      // Barrel
      ctx.fillStyle = pal.body;
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = size * 0.12;
      ctx.fillRect(-size * 0.1, -size * 0.22, size * 1.5, size * 0.44);
      ctx.strokeRect(-size * 0.1, -size * 0.22, size * 1.5, size * 0.44);
      // Rotation ring
      ctx.beginPath();
      ctx.arc(-size * 0.1, 0, size * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Sight scope
      ctx.fillStyle = pal.glow;
      ctx.beginPath();
      ctx.arc(size * 0.5, -size * 0.22, size * 0.13, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    // ---- Tessellate: crystalline, faceted, radially symmetric -------------

    case 'hexlet': {
      // Outer hexagon hull
      ctx.lineWidth = Math.max(1, size * 0.16);
      ngon(ctx, size, 6, Math.PI / 6);
      ctx.fill();
      ctx.stroke();
      // Inner facet ring
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.09;
      ngon(ctx, size * 0.68, 6, Math.PI / 6);
      ctx.stroke();
      // Pulsing core
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.3, 6, Math.PI / 6);
      ctx.fill();
      // Crystal shard pointing forward
      ctx.fillStyle = pal.edge;
      poly(ctx, [[size * 1.05, 0], [size * 0.65, size * 0.18], [size * 0.65, -size * 0.18]]);
      ctx.fill();
      break;
    }

    case 'sliver': {
      // Long diamond hull
      poly(ctx, [
        [size * 1.35, 0],
        [0, size * 0.62],
        [-size * 0.75, 0],
        [0, -size * 0.62],
      ]);
      ctx.fill();
      ctx.stroke();
      // Refraction spine line
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.08;
      ctx.beginPath();
      ctx.moveTo(-size * 0.6, 0);
      ctx.lineTo(size * 1.1, 0);
      ctx.stroke();
      // Bright inner shard
      ctx.fillStyle = pal.glow;
      poly(ctx, [
        [size * 0.7, 0],
        [0, size * 0.26],
        [-size * 0.3, 0],
        [0, -size * 0.26],
      ]);
      ctx.fill();
      // Wing crystal tips
      ctx.fillStyle = pal.edge;
      poly(ctx, [[size * 0.1, size * 0.62], [-size * 0.05, size * 0.9], [-size * 0.2, size * 0.62]]);
      ctx.fill();
      poly(ctx, [[size * 0.1, -size * 0.62], [-size * 0.05, -size * 0.9], [-size * 0.2, -size * 0.62]]);
      ctx.fill();
      break;
    }

    case 'cluster': {
      // Three bonded crystals orbiting a core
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
        // Crystal highlight
        ctx.fillStyle = pal.glow;
        ngon(ctx, size * 0.26, 3, 0);
        ctx.fill();
        ctx.restore();
      }
      // Orbital ring
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = size * 0.07;
      ctx.setLineDash([size * 0.15, size * 0.12]);
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // Core
      ctx.fillStyle = pal.glow;
      ngon(ctx, size * 0.28, 6, 0);
      ctx.fill();
      break;
    }

    case 'monolith': {
      // Tall faceted spire
      poly(ctx, [
        [size * 0.55, size * 1.1],
        [size * 0.9, -size * 0.3],
        [0, -size * 1.2],
        [-size * 0.9, -size * 0.3],
        [-size * 0.55, size * 1.1],
      ]);
      ctx.fill();
      ctx.stroke();
      // Energy channel down the spine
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
      // Shoulder crystals
      ctx.fillStyle = pal.glow;
      poly(ctx, [[size * 0.9, -size * 0.3], [size * 1.2, -size * 0.55], [size * 0.65, -size * 0.55]]);
      ctx.fill();
      poly(ctx, [[-size * 0.9, -size * 0.3], [-size * 1.2, -size * 0.55], [-size * 0.65, -size * 0.55]]);
      ctx.fill();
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
    // Inner crystal diamond
    ctx.fillStyle = pal.body;
    poly(ctx, [
      [0, -hh * 0.72],
      [hw * 0.72, 0],
      [0, hh * 0.72],
      [-hw * 0.72, 0],
    ]);
    ctx.fill();
    // Facet lines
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
    // Rivet corners
    ctx.fillStyle = pal.glow;
    for (const [rx, ry] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55]] as [number, number][]) {
      ctx.beginPath();
      ctx.arc(rx * hw, ry * hh, Math.min(hw, hh) * 0.07, 0, Math.PI * 2);
      ctx.fill();
    }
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
