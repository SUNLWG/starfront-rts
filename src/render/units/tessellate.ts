import type { ShapeId } from '../../sim/defs';
import type { PlayerPalette } from '../../sim/colors';
import { LX, LY, PX, MOVING, RECOIL, T, SEED, wave, worldOffset } from './kit';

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
  if (glintOn) {
    // A slow shimmer: every few seconds the facet nearest the light flashes.
    const g = Math.sin(T * 1.7 + SEED + px * 0.31 + py * 0.17);
    if (g > 0.55) {
      let best = 0;
      let bd = -2;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        const mx = (a[0] + b[0]) / 2 - px;
        const my = (a[1] + b[1]) / 2 - py;
        const d = (mx * LX + my * LY) / (Math.hypot(mx, my) || 1);
        if (d > bd) { bd = d; best = i; }
      }
      const a = pts[best];
      const b = pts[(best + 1) % n];
      ctx.globalAlpha = (g - 0.55) * 1.6;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    }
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

let glintOn = false;

function cry(
  ctx: Ctx, pts: Pts, px: number, py: number, s: number, lw: number,
  t: Tones, pal: PlayerPalette,
): void {
  glintOn = true;
  facet(ctx, scale(pts, s), px * s, py * s, t.f, t.line, pal.edge, lw);
  glintOn = false;
}

/** Weapon focus: a glow that pulses idly and flares when the unit fires. */
function wglow(ctx: Ctx, x: number, y: number, r: number, pal: PlayerPalette): void {
  const k = 1 + 0.12 * wave(4) + RECOIL * 1.0;
  glow(ctx, x, y, r * k, pal);
  if (RECOIL > 0.4) {
    ctx.globalAlpha = (RECOIL - 0.4) * 1.2;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = r * 0.6;
    ctx.beginPath();
    ctx.moveTo(x - r * 2.6 * RECOIL, y);
    ctx.lineTo(x + r * 2.6 * RECOIL, y);
    ctx.moveTo(x, y - r * 2.6 * RECOIL);
    ctx.lineTo(x, y + r * 2.6 * RECOIL);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

/** Faint energy wake behind a moving construct. */
function wake(ctx: Ctx, x: number, w: number, s: number, pal: PlayerPalette): void {
  if (!MOVING) return;
  ctx.fillStyle = pal.glow;
  for (let i = 0; i < 3; i++) {
    const k = (T * 2.5 + SEED + i / 3) % 1;
    ctx.globalAlpha = 0.28 * (1 - k);
    ctx.beginPath();
    ctx.ellipse(x - k * s * 0.8, 0, s * (0.3 - 0.12 * k), w * 0.55 * (1 - k * 0.6), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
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
const OWN = new Set<ShapeId>(['mote', 'sliver', 'cluster', 'monolith', 'specter', 'phantom', 'sentinel', 'mirage']);

export function paintTessellateUnit(
  ctx: CanvasRenderingContext2D,
  shape: ShapeId,
  size: number,
  pal: PlayerPalette,
): boolean {
  if (!OWN.has(shape)) return false;
  const s = size;
  const lw = Math.max(0.55, s * 0.075, PX * 0.9);
  const t = tones(pal);
  if (shape === 'mirage') return paintMirage(ctx, s, lw, t, pal);
  // Tessellate constructs float a hand's width off the ground, bobbing gently
  // in world-up above the contact shadow the renderer lays down.
  const bob = wave(2.2) * s * 0.07 + s * 0.06;
  const ow = worldOffset(0, -bob);
  ctx.save();
  ctx.translate(ow[0], ow[1]);
  const ok = paintBody(ctx, shape, s, lw, t, pal);
  ctx.restore();
  return ok;
}

function paintBody(ctx: Ctx, shape: ShapeId, s: number, lw: number, t: Tones, pal: PlayerPalette): boolean {
  switch (shape) {
    case 'mote': {
      // Worker: hex obsidian frame, big crystal core, twin mining tines.
      wake(ctx, -0.8 * s, s * 0.35, s, pal);
      const tine: Pts = [[0.25, -0.62], [1.05, -0.42], [1.05, -0.22], [0.35, -0.3]];
      obs(ctx, tine, 0.7, -0.4, s, lw);
      obs(ctx, mirrorY(tine), 0.7, 0.4, s, lw);
      obs(ctx, ngon(6, 0.82, 0), -0.1, -0.08, s, lw);
      cry(ctx, ngon(6, 0.6, Math.PI / 6), -0.1, -0.1, s, lw, t, pal);
      glow(ctx, 1.0 * s, 0, s * (0.13 + 0.03 * wave(5)), pal);
      return true;
    }
    case 'sliver': {
      // Line infantry: one long forward crystal lance on an obsidian chevron.
      wake(ctx, -0.8 * s, s * 0.3, s, pal);
      obs(ctx, [[-0.95, -0.78], [-0.15, -0.3], [0.15, 0], [-0.15, 0.3], [-0.95, 0.78], [-0.6, 0]],
        -0.4, -0.05, s, lw);
      cry(ctx, [[1.2, 0], [0.15, -0.44], [-0.8, 0], [0.15, 0.44]], 0.15, -0.08, s, lw, t, pal);
      wglow(ctx, 1.12 * s, 0, s * 0.12, pal);
      return true;
    }
    case 'cluster': {
      // Breacher: a ram of three crystals on a wide obsidian wedge.
      wake(ctx, -0.9 * s, s * 0.45, s, pal);
      obs(ctx, [[0.3, -0.9], [-0.7, -0.8], [-0.92, 0], [-0.7, 0.8], [0.3, 0.9], [0.6, 0]],
        -0.25, -0.05, s, lw);
      const side: Pts = [[0.95, -0.82], [0.15, -0.72], [-0.25, -0.42], [0.35, -0.38]];
      cry(ctx, side, 0.3, -0.6, s, lw, t, pal);
      cry(ctx, mirrorY(side), 0.3, 0.6, s, lw, t, pal);
      cry(ctx, [[1.08, 0], [0.6, -0.42], [-0.3, -0.42], [-0.6, 0], [-0.3, 0.42], [0.6, 0.42]],
        0.25, -0.06, s, lw, t, pal);
      wglow(ctx, 1.0 * s, 0, s * 0.1, pal);
      return true;
    }
    case 'monolith': {
      wake(ctx, -1.0 * s, s * 0.45, s, pal);
      // Siege: crystal-cored body with a long obsidian obelisk barrel.
      obs(ctx, [[1.62, 0], [1.42, -0.16], [-0.05, -0.24], [-0.05, 0.24], [1.42, 0.16]],
        0.7, -0.04, s, lw);
      obs(ctx, ngon(8, 0.74, Math.PI / 8, -0.4, 0), -0.45, -0.05, s, lw);
      cry(ctx, ngon(6, 0.5, T * 0.6 + SEED, -0.42, 0), -0.45, -0.06, s, lw, t, pal);
      cry(ctx, [[1.3, 0], [0.55, -0.1], [0.15, 0], [0.55, 0.1]], 0.6, -0.02, s, lw * 0.8, t, pal);
      // Core shard turns slowly inside its frame.
      wglow(ctx, 1.56 * s, 0, s * 0.12, pal);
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
      wglow(ctx, 0.45 * s, 0, s * 0.11, pal);
      return true;
    }
    case 'phantom': {
      // Skirmisher: twin parallel crystal prongs off a small obsidian core.
      wake(ctx, -0.8 * s, s * 0.4, s, pal);
      obs(ctx, [[0.25, -0.8], [-0.6, -0.7], [-0.9, 0], [-0.6, 0.7], [0.25, 0.8], [0.4, 0]],
        -0.3, -0.05, s, lw);
      const prong: Pts = [[1.15, -0.45], [0.35, -0.72], [-0.55, -0.45], [0.35, -0.2]];
      cry(ctx, prong, 0.35, -0.5, s, lw, t, pal);
      cry(ctx, mirrorY(prong), 0.35, 0.4, s, lw, t, pal);
      wglow(ctx, 1.08 * s, -0.45 * s, s * 0.11, pal);
      wglow(ctx, 1.08 * s, 0.45 * s, s * 0.11, pal);
      return true;
    }
    case 'sentinel': {
      // Heavy guardian: a broad obsidian block, crystal heart, crystal shield wall.
      wake(ctx, -0.9 * s, s * 0.5, s, pal);
      obs(ctx, [[0.55, -0.82], [-0.6, -0.9], [-0.92, -0.58], [-0.92, 0.58], [-0.6, 0.9],
        [0.55, 0.82], [0.62, 0]], -0.2, -0.05, s, lw);
      cry(ctx, ngon(4, 0.48, 0, -0.3, 0), -0.32, -0.04, s, lw, t, pal);
      cry(ctx, [[0.55, -1.0], [0.98, -0.62], [1.02, 0], [0.98, 0.62], [0.55, 1.0], [0.4, 0.55],
        [0.4, -0.55]], 0.62, -0.1, s, lw, t, pal);
      glow(ctx, -0.3 * s, 0, s * (0.1 + 0.04 * wave(3)), pal);
      if (RECOIL > 0) wglow(ctx, 1.0 * s, 0, s * 0.08, pal);
      return true;
    }
    default:
      return false;
  }
}

/** Air: swept crystal wings on an obsidian spine, hovering above its shadow. */
function paintMirage(ctx: Ctx, s: number, lw: number, t: Tones, pal: PlayerPalette): boolean {
  const wing: Pts = [[0.5, -0.1], [-0.15, -1.1], [-0.8, -1.12], [-0.55, -0.62], [-0.6, -0.12]];
  const spine: Pts = [[1.0, 0], [0.15, -0.26], [-0.85, 0], [0.15, 0.26]];
  const bob = wave(2.4);
  const [ox, oy] = worldOffset(s * (0.5 + bob * 0.05), s * (0.85 + bob * 0.08));
  ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
  for (const p of [wing, mirrorY(wing), spine]) {
    path(ctx, scale(p, s * 0.92).map((q) => [q[0] + ox, q[1] + oy]));
    ctx.fill();
  }
  ctx.save();
  // Wings flex a touch with the hover.
  const flex = 1 + bob * 0.04;
  ctx.scale(1, flex);
  wake(ctx, -0.85 * s, s * 0.25, s, pal);
  cry(ctx, wing, -0.25, -0.55, s, lw, t, pal);
  cry(ctx, mirrorY(wing), -0.25, 0.55, s, lw, t, pal);
  obs(ctx, spine, 0.1, -0.05, s, lw);
  wglow(ctx, 0.75 * s, 0, s * 0.1, pal);
  glow(ctx, -0.8 * s, 0, s * (0.09 + 0.03 * wave(9)), pal);
  ctx.restore();
  return true;
}
