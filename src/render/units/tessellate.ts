import type { ShapeId } from '../../sim/defs';
import type { PlayerPalette } from '../../sim/colors';

/*
 * Tessellate units: small living-crystal constructs. Obsidian frames (matching
 * the faction's buildings) carry faceted team-coloured crystals, each facet
 * shaded by which way it faces, with a bright ridge on the lit side and a
 * small glow on weapons and cores. All coordinates below are in units of
 * `size`, facing +x.
 */

type Ctx = CanvasRenderingContext2D;
type Pts = number[][];

const OB_LINE = '#0c0d13';
/** Obsidian facet tones, lit (top-left) to shadow. */
const OB_TONES = ['#4a5175', '#383d57', '#23263a', '#1a1d2b', '#14161f'];
const OB_RIDGE = 'rgba(130, 140, 190, 0.55)';

const LX = -Math.SQRT1_2;
const LY = -Math.SQRT1_2;

interface Tones {
  f: string[];
  line: string;
}

const toneCache = new WeakMap<PlayerPalette, Tones>();

function hex(c: string): number[] {
  const n = parseInt(c.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a: string, b: string, t: number): string {
  const x = hex(a);
  const y = hex(b);
  const r = Math.round(x[0] + (y[0] - x[0]) * t);
  const g = Math.round(x[1] + (y[1] - x[1]) * t);
  const bl = Math.round(x[2] + (y[2] - x[2]) * t);
  return `rgb(${r},${g},${bl})`;
}

function tones(pal: PlayerPalette): Tones {
  let t = toneCache.get(pal);
  if (!t) {
    t = {
      f: [
        mix(pal.body, pal.edge, 0.6),
        mix(pal.body, pal.edge, 0.25),
        pal.body,
        mix(pal.body, pal.dim, 0.45),
        mix(pal.dim, '#000000', 0.2),
      ],
      line: mix(pal.dim, '#000000', 0.55),
    };
    toneCache.set(pal, t);
  }
  return t;
}

function toneIdx(nx: number, ny: number): number {
  const len = Math.hypot(nx, ny) || 1;
  const d = (nx * LX + ny * LY) / len;
  if (d > 0.6) return 0;
  if (d > 0.15) return 1;
  if (d > -0.15) return 2;
  if (d > -0.6) return 3;
  return 4;
}

function scale(pts: Pts, s: number): Pts {
  return pts.map((p) => [p[0] * s, p[1] * s]);
}

function mirrorY(pts: Pts): Pts {
  return pts.map((p) => [p[0], -p[1]]).reverse();
}

function path(ctx: Ctx, pts: Pts): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/**
 * A faceted solid: every edge of the outline slopes up to a peak, each facet
 * shaded by its outward direction; outlined dark, lit-side ridges bright.
 */
function facet(
  ctx: Ctx, pts: Pts, px: number, py: number, f: string[], line: string,
  ridge: string, lw: number,
): void {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    ctx.fillStyle = f[toneIdx((a[0] + b[0]) / 2 - px, (a[1] + b[1]) / 2 - py)];
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.closePath();
    ctx.fill();
    // Seal hairline seams between facets.
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = lw * 0.5;
    ctx.stroke();
  }
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw;
  ctx.strokeStyle = line;
  path(ctx, pts);
  ctx.stroke();
  ctx.lineWidth = lw * 0.6;
  ctx.strokeStyle = ridge;
  ctx.beginPath();
  for (const p of pts) {
    if ((p[0] - px) * LX + (p[1] - py) * LY > 0) {
      ctx.moveTo(px, py);
      ctx.lineTo(p[0], p[1]);
    }
  }
  ctx.stroke();
}

function obs(ctx: Ctx, pts: Pts, px: number, py: number, s: number, lw: number): void {
  facet(ctx, scale(pts, s), px * s, py * s, OB_TONES, OB_LINE, OB_RIDGE, lw);
}

function cry(
  ctx: Ctx, pts: Pts, px: number, py: number, s: number, lw: number,
  t: Tones, pal: PlayerPalette,
): void {
  facet(ctx, scale(pts, s), px * s, py * s, t.f, t.line, pal.edge, lw);
}

/** A small glowing light: soft halo plus a hot core. */
function glow(ctx: Ctx, x: number, y: number, r: number, pal: PlayerPalette): void {
  const a = ctx.globalAlpha;
  ctx.globalAlpha = a * 0.35;
  ctx.fillStyle = pal.glow;
  ctx.beginPath();
  ctx.arc(x, y, r * 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = a;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x - r * 0.25, y - r * 0.25, r * 0.45, 0, Math.PI * 2);
  ctx.fill();
}

function ngon(n: number, r: number, rot: number, cx = 0, cy = 0, ry = r): Pts {
  const out: Pts = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * ry]);
  }
  return out;
}

/**
 * Paints one Tessellate unit facing +x, centred on the origin. Returns false for
 * shapes this faction does not own, so the caller can fall back.
 */
export function paintTessellateUnit(
  ctx: CanvasRenderingContext2D,
  shape: ShapeId,
  size: number,
  pal: PlayerPalette,
): boolean {
  const s = size;
  const lw = Math.max(0.55, s * 0.075);
  const t = tones(pal);
  switch (shape) {
    case 'mote': {
      // Worker: hex obsidian frame, big crystal core, twin mining tines.
      const tine: Pts = [[0.25, -0.62], [1.05, -0.42], [1.05, -0.22], [0.35, -0.3]];
      obs(ctx, tine, 0.7, -0.4, s, lw);
      obs(ctx, mirrorY(tine), 0.7, 0.4, s, lw);
      obs(ctx, ngon(6, 0.82, 0), -0.1, -0.08, s, lw);
      cry(ctx, ngon(6, 0.6, Math.PI / 6), -0.1, -0.1, s, lw, t, pal);
      glow(ctx, 1.0 * s, 0, s * 0.13, pal);
      return true;
    }
    case 'sliver': {
      // Line infantry: one long forward crystal lance on an obsidian chevron.
      obs(ctx, [[-0.95, -0.78], [-0.15, -0.3], [0.15, 0], [-0.15, 0.3], [-0.95, 0.78], [-0.6, 0]],
        -0.4, -0.05, s, lw);
      cry(ctx, [[1.2, 0], [0.15, -0.44], [-0.8, 0], [0.15, 0.44]], 0.15, -0.08, s, lw, t, pal);
      glow(ctx, 1.12 * s, 0, s * 0.12, pal);
      return true;
    }
    case 'cluster': {
      // Breacher: a ram of three crystals on a wide obsidian wedge.
      obs(ctx, [[0.3, -0.9], [-0.7, -0.8], [-0.92, 0], [-0.7, 0.8], [0.3, 0.9], [0.6, 0]],
        -0.25, -0.05, s, lw);
      const side: Pts = [[0.95, -0.82], [0.15, -0.72], [-0.25, -0.42], [0.35, -0.38]];
      cry(ctx, side, 0.3, -0.6, s, lw, t, pal);
      cry(ctx, mirrorY(side), 0.3, 0.6, s, lw, t, pal);
      cry(ctx, [[1.08, 0], [0.6, -0.42], [-0.3, -0.42], [-0.6, 0], [-0.3, 0.42], [0.6, 0.42]],
        0.25, -0.06, s, lw, t, pal);
      glow(ctx, 1.0 * s, 0, s * 0.1, pal);
      return true;
    }
    case 'monolith': {
      // Siege: crystal-cored body with a long obsidian obelisk barrel.
      obs(ctx, [[1.62, 0], [1.42, -0.16], [-0.05, -0.24], [-0.05, 0.24], [1.42, 0.16]],
        0.7, -0.04, s, lw);
      obs(ctx, ngon(8, 0.74, Math.PI / 8, -0.4, 0), -0.45, -0.05, s, lw);
      cry(ctx, ngon(6, 0.5, 0, -0.42, 0), -0.45, -0.06, s, lw, t, pal);
      cry(ctx, [[1.3, 0], [0.55, -0.1], [0.15, 0], [0.55, 0.1]], 0.6, -0.02, s, lw * 0.8, t, pal);
      glow(ctx, 1.56 * s, 0, s * 0.12, pal);
      return true;
    }
    case 'specter': {
      // Infiltrator: a swept obsidian dart trailing a faint afterimage.
      const dart: Pts = [[0.95, 0], [-0.85, -0.85], [-0.45, 0], [-0.85, 0.85]];
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * 0.3;
      ctx.fillStyle = pal.glow;
      path(ctx, scale(dart.map((p) => [p[0] - 0.55, p[1]]), s));
      ctx.fill();
      ctx.globalAlpha = a;
      obs(ctx, dart, 0.0, -0.05, s, lw);
      cry(ctx, [[1.1, 0], [-0.05, -0.36], [-0.65, 0], [-0.05, 0.36]], 0.05, -0.06, s, lw, t, pal);
      glow(ctx, 0.45 * s, 0, s * 0.11, pal);
      return true;
    }
    case 'phantom': {
      // Skirmisher: twin parallel crystal prongs off a small obsidian core.
      obs(ctx, [[0.25, -0.8], [-0.6, -0.7], [-0.9, 0], [-0.6, 0.7], [0.25, 0.8], [0.4, 0]],
        -0.3, -0.05, s, lw);
      const prong: Pts = [[1.15, -0.45], [0.35, -0.72], [-0.55, -0.45], [0.35, -0.2]];
      cry(ctx, prong, 0.35, -0.5, s, lw, t, pal);
      cry(ctx, mirrorY(prong), 0.35, 0.4, s, lw, t, pal);
      glow(ctx, 1.08 * s, -0.45 * s, s * 0.11, pal);
      glow(ctx, 1.08 * s, 0.45 * s, s * 0.11, pal);
      return true;
    }
    case 'sentinel': {
      // Heavy guardian: a broad obsidian block, crystal heart, crystal shield wall.
      obs(ctx, [[0.55, -0.82], [-0.6, -0.9], [-0.92, -0.58], [-0.92, 0.58], [-0.6, 0.9],
        [0.55, 0.82], [0.62, 0]], -0.2, -0.05, s, lw);
      cry(ctx, ngon(4, 0.48, 0, -0.3, 0), -0.32, -0.04, s, lw, t, pal);
      cry(ctx, [[0.55, -1.0], [0.98, -0.62], [1.02, 0], [0.98, 0.62], [0.55, 1.0], [0.4, 0.55],
        [0.4, -0.55]], 0.62, -0.1, s, lw, t, pal);
      glow(ctx, -0.3 * s, 0, s * 0.1, pal);
      return true;
    }
    case 'mirage': {
      // Air: swept crystal wings on an obsidian spine, with a ground shadow
      // cast down-right in world space whatever the heading.
      const wing: Pts = [[0.5, -0.1], [-0.15, -1.1], [-0.8, -1.12], [-0.55, -0.62], [-0.6, -0.12]];
      const spine: Pts = [[1.0, 0], [0.15, -0.26], [-0.85, 0], [0.15, 0.26]];
      const m = ctx.getTransform();
      const ang = Math.atan2(m.b, m.a);
      const wx = 0.45 * s;
      const wy = 0.75 * s;
      const ox = Math.cos(-ang) * wx - Math.sin(-ang) * wy;
      const oy = Math.sin(-ang) * wx + Math.cos(-ang) * wy;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      for (const p of [wing, mirrorY(wing), spine]) {
        path(ctx, scale(p, s).map((q) => [q[0] + ox, q[1] + oy]));
        ctx.fill();
      }
      cry(ctx, wing, -0.25, -0.55, s, lw, t, pal);
      cry(ctx, mirrorY(wing), -0.25, 0.55, s, lw, t, pal);
      obs(ctx, spine, 0.1, -0.05, s, lw);
      glow(ctx, 0.75 * s, 0, s * 0.1, pal);
      glow(ctx, -0.8 * s, 0, s * 0.09, pal);
      return true;
    }
    default:
      return false;
  }
}
