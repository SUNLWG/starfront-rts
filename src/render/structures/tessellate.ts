import type { PlayerPalette } from '../../sim/colors';
import type { Ctx, StructureArgs } from './common';
import { poly } from './common';

/*
 * Tessellate: an alien crystal lattice that grows its buildings. Hulls are
 * dark faceted obsidian; the crystals are the team colour, shaded per facet
 * with the light coming from the top-left.
 */

const OB_TOP = '#23263a';
const OB_LINE = '#0c0d13';
/** Obsidian bevel tones, from fully lit (top-left) to full shadow. */
const OB_TONES = ['#40466a', '#323752', '#262a3f', '#1b1e2c', '#121319'];

/** Light direction (toward the light), normalised top-left. */
const LX = -Math.SQRT1_2;
const LY = -Math.SQRT1_2;

interface Tones {
  /** Five crystal facet tones from lit to shadow. */
  f: string[];
  line: string;
}

const toneCache = new WeakMap<PlayerPalette, Tones>();

function hex(c: string): number[] {
  const n = parseInt(c.slice(1), 16);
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
        mix(pal.body, pal.edge, 0.55),
        mix(pal.body, pal.edge, 0.22),
        pal.body,
        mix(pal.body, pal.dim, 0.5),
        mix(pal.dim, '#000000', 0.25),
      ],
      line: mix(pal.dim, '#000000', 0.55),
    };
    toneCache.set(pal, t);
  }
  return t;
}

/** Map a facet normal to a tone index 0 (lit) .. 4 (shadow). */
function toneIdx(nx: number, ny: number): number {
  const len = Math.hypot(nx, ny) || 1;
  const d = (nx * LX + ny * LY) / len;
  if (d > 0.6) return 0;
  if (d > 0.15) return 1;
  if (d > -0.15) return 2;
  if (d > -0.6) return 3;
  return 4;
}

function regPts(n: number, rx: number, ry: number, rot: number, cx = 0, cy = 0): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}

/**
 * A faceted obsidian plinth: the outer outline bevels down to an inner top
 * face (scaled by k toward its centre), each bevel face shaded by its normal.
 */
function plinth(ctx: Ctx, outer: number[][], k: number, lw: number, top = OB_TOP): number[][] {
  let cx = 0;
  let cy = 0;
  for (const p of outer) {
    cx += p[0];
    cy += p[1];
  }
  cx /= outer.length;
  cy /= outer.length;
  const inner = outer.map((p) => [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k]);
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const mx = (outer[i][0] + outer[j][0]) / 2 - cx;
    const my = (outer[i][1] + outer[j][1]) / 2 - cy;
    ctx.fillStyle = OB_TONES[toneIdx(mx, my)];
    ctx.beginPath();
    ctx.moveTo(outer[i][0], outer[i][1]);
    ctx.lineTo(outer[j][0], outer[j][1]);
    ctx.lineTo(inner[j][0], inner[j][1]);
    ctx.lineTo(inner[i][0], inner[i][1]);
    ctx.closePath();
    ctx.fill();
  }
  poly(ctx, inner);
  ctx.fillStyle = top;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OB_LINE;
  poly(ctx, outer);
  ctx.stroke();
  ctx.lineWidth = lw * 0.6;
  ctx.strokeStyle = 'rgba(120, 130, 175, 0.35)';
  poly(ctx, inner);
  ctx.stroke();
  return inner;
}

/**
 * A crystal seen from straight above: an n-sided gem whose facets all meet
 * at a peak, each shaded by which way it faces.
 */
function gem(
  ctx: Ctx, x: number, y: number, rx: number, ry: number, n: number, rot: number,
  t: Tones, pal: PlayerPalette, lw: number, lean = 0.12,
): void {
  const px = x - rx * lean;
  const py = y - ry * lean;
  let prevX = 0;
  let prevY = 0;
  let firstX = 0;
  let firstY = 0;
  for (let i = 0; i <= n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    const vx = x + Math.cos(a) * rx;
    const vy = y + Math.sin(a) * ry;
    if (i === 0) {
      firstX = vx;
      firstY = vy;
    } else {
      const ex = i === n ? firstX : vx;
      const ey = i === n ? firstY : vy;
      ctx.fillStyle = t.f[toneIdx((prevX + ex) / 2 - x, (prevY + ey) / 2 - y)];
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(prevX, prevY);
      ctx.lineTo(ex, ey);
      ctx.closePath();
      ctx.fill();
    }
    prevX = vx;
    prevY = vy;
  }
  ctx.lineWidth = lw;
  ctx.strokeStyle = t.line;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    const vx = x + Math.cos(a) * rx;
    const vy = y + Math.sin(a) * ry;
    if (i === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
  ctx.stroke();
  // Bright ridges on the lit side.
  ctx.lineWidth = lw * 0.7;
  ctx.strokeStyle = pal.edge;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    const cx = Math.cos(a);
    const cy = Math.sin(a);
    if (cx * LX + cy * LY > -0.2) {
      ctx.moveTo(px, py);
      ctx.lineTo(x + cx * rx, y + cy * ry);
    }
  }
  ctx.stroke();
}

/**
 * A spire lying outward from (x, y) along angle `ang`: a kite with a central
 * ridge, the half that faces the light drawn bright.
 */
function shard(
  ctx: Ctx, x: number, y: number, ang: number, len: number, wid: number,
  t: Tones, pal: PlayerPalette, lw: number,
): void {
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  const nx = -dy;
  const ny = dx;
  const tx = x + dx * len;
  const ty = y + dy * len;
  const bx = x - dx * len * 0.1;
  const by = y - dy * len * 0.1;
  const sx = x + dx * len * 0.32;
  const sy = y + dy * len * 0.32;
  const hw = wid / 2;
  // Side +n
  ctx.fillStyle = t.f[toneIdx(nx, ny)];
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(sx + nx * hw, sy + ny * hw);
  ctx.lineTo(tx, ty);
  ctx.closePath();
  ctx.fill();
  // Side -n
  ctx.fillStyle = t.f[toneIdx(-nx, -ny)];
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(sx - nx * hw, sy - ny * hw);
  ctx.lineTo(tx, ty);
  ctx.closePath();
  ctx.fill();
  // Outline
  ctx.lineWidth = lw;
  ctx.strokeStyle = t.line;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(sx + nx * hw, sy + ny * hw);
  ctx.lineTo(tx, ty);
  ctx.lineTo(sx - nx * hw, sy - ny * hw);
  ctx.closePath();
  ctx.stroke();
  // Ridge highlight
  ctx.lineWidth = lw * 0.7;
  ctx.strokeStyle = pal.edge;
  ctx.beginPath();
  ctx.moveTo(bx + dx * len * 0.1, by + dy * len * 0.1);
  ctx.lineTo(tx - dx * len * 0.06, ty - dy * len * 0.06);
  ctx.stroke();
}

function glow(ctx: Ctx, x: number, y: number, r: number, color: string, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function dot(ctx: Ctx, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

// ---------------------------------------------------------------------------

/** Four-point twinkle. */
function sparkle(ctx: Ctx, x: number, y: number, r: number, color: string, alpha: number): void {
  if (alpha <= 0.02) return;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.22, y - r * 0.22);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x + r * 0.22, y + r * 0.22);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r * 0.22, y + r * 0.22);
  ctx.lineTo(x - r, y);
  ctx.lineTo(x - r * 0.22, y - r * 0.22);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** Motes of lumen drifting up off a crystal and winking out. */
function rising(ctx: Ctx, r: number, phase: number, color: string, n: number): void {
  for (let i = 0; i < n; i++) {
    const k = (phase * 0.4 + i / n) % 1;
    const cyc = Math.floor(phase * 0.4 + i / n);
    const x = Math.sin(i * 7.3 + cyc * 2.9) * r * 0.5;
    const y = Math.cos(i * 3.1 + cyc * 1.7) * r * 0.3 - k * r * 0.7;
    sparkle(ctx, x, y, r * 0.07 * (1 - k * 0.5), color, Math.sin(k * Math.PI) * 0.9);
  }
}

function seedcore(ctx: Ctx, a: StructureArgs, s: number, lw: number, t: Tones): void {
  const { pal, phase } = a;
  const r = s / 2;
  const outer = regPts(8, r * 0.98, r * 0.98, Math.PI / 8);
  plinth(ctx, outer, 0.86, lw);
  const step = regPts(8, r * 0.7, r * 0.7, Math.PI / 8);
  plinth(ctx, step, 0.84, lw, '#1e2133');

  // Team-lit seams at the four diagonal corners of the lower tier.
  for (let i = 0; i < 4; i++) {
    const ang = Math.PI / 4 + (i * Math.PI) / 2;
    const cx = Math.cos(ang);
    const cy = Math.sin(ang);
    ctx.strokeStyle = pal.dim;
    ctx.lineWidth = lw * 1.6;
    ctx.beginPath();
    ctx.moveTo(cx * r * 0.72, cy * r * 0.72);
    ctx.lineTo(cx * r * 0.88, cy * r * 0.88);
    ctx.stroke();
    dot(ctx, cx * r * 0.82, cy * r * 0.82, lw * 1.2, pal.glow);
  }

  const pulse = 0.5 + 0.5 * Math.sin(phase * 2.2);
  glow(ctx, 0, 0, r * 0.78, pal.glow, 0.28 + 0.14 * pulse);

  // Five radiating spires, slightly irregular so it reads as grown, not built.
  const lens = [0.66, 0.44, 0.6, 0.4, 0.56, 0.36];
  const wids = [0.36, 0.28, 0.34, 0.26, 0.32, 0.22];
  const angs = [-1.9, -0.75, 0.25, 1.2, 2.3, 3.3];
  for (let i = 0; i < 6; i++) {
    const off = r * (0.1 + 0.08 * (i % 2));
    shard(ctx, Math.cos(angs[i]) * off, Math.sin(angs[i]) * off, angs[i], r * lens[i], r * wids[i], t, pal, lw);
  }
  // Core crystal capping the cluster.
  gem(ctx, 0, 0, r * 0.3, r * 0.3, 6, 0.3, t, pal, lw, 0.2);
  ctx.save();
  ctx.globalAlpha = 0.45 + 0.4 * pulse;
  dot(ctx, -r * 0.03, -r * 0.03, r * 0.08, pal.edge);
  ctx.restore();
  // Three seed shards orbit the core on a tilted ring.
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const ang = phase * 0.7 + (i * Math.PI * 2) / 3;
    const ox = Math.cos(ang) * r * 0.62;
    const oy = Math.sin(ang) * r * 0.42 - r * 0.04;
    const front = Math.sin(ang) > 0;
    ctx.globalAlpha = front ? 1 : 0.7;
    glow(ctx, ox, oy, r * 0.1, pal.glow, 0.35);
    gem(ctx, ox, oy, r * 0.07, r * 0.1, 4, ang, t, pal, lw * 0.7, 0.2);
  }
  ctx.restore();
  rising(ctx, r, phase, pal.edge, 4);
  sparkle(ctx, -r * 0.18, -r * 0.3, r * 0.12, '#ffffff', Math.max(0, Math.sin(phase * 1.3)) ** 6);
}

function strata(ctx: Ctx, a: StructureArgs, s: number, lw: number, t: Tones): void {
  const { pal } = a;
  const r = s / 2;
  // Lower slab: a broad irregular hexagon.
  const low: number[][] = [
    [-r * 0.92, -r * 0.35], [-r * 0.45, -r * 0.88], [r * 0.6, -r * 0.8],
    [r * 0.95, -r * 0.1], [r * 0.55, r * 0.88], [-r * 0.7, r * 0.78],
  ];
  plinth(ctx, low, 0.8, lw);
  // Upper slab, offset up-left so the layering reads.
  const up: number[][] = [
    [-r * 0.7, -r * 0.3], [-r * 0.35, -r * 0.66], [r * 0.4, -r * 0.6],
    [r * 0.62, -r * 0.05], [r * 0.3, r * 0.52], [-r * 0.5, r * 0.45],
  ];
  plinth(ctx, up, 0.74, lw, '#2a2e45');
  glow(ctx, r * 0.05, 0, r * 0.6, pal.glow, 0.25);
  // Three short shards growing at angles from a shared root.
  shard(ctx, -r * 0.1, r * 0.15, -2.15, r * 0.82, r * 0.44, t, pal, lw);
  shard(ctx, r * 0.05, r * 0.12, -0.75, r * 0.7, r * 0.4, t, pal, lw);
  shard(ctx, 0, r * 0.2, 1.6, r * 0.56, r * 0.36, t, pal, lw);
  rising(ctx, r, a.phase + 1.3, pal.edge, 3);
  sparkle(ctx, -r * 0.35, -r * 0.42, r * 0.16, '#ffffff', Math.max(0, Math.sin(a.phase * 1.1 + 2)) ** 6);
}

function crucible(ctx: Ctx, a: StructureArgs, s: number, lw: number, t: Tones): void {
  const { pal, phase } = a;
  const r = s / 2;
  plinth(ctx, regPts(8, r * 0.98, r * 0.98, Math.PI / 8), 0.84, lw);

  // Sunken pool rim.
  const pr = r * 0.46;
  ctx.fillStyle = '#0e0f16';
  ctx.beginPath();
  ctx.arc(0, 0, pr * 1.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OB_TONES[0];
  ctx.beginPath();
  ctx.arc(0, 0, pr * 1.12, Math.PI * 0.75, Math.PI * 1.75);
  ctx.stroke();

  // Portal pool.
  const pulse = 0.5 + 0.5 * Math.sin(phase * 2.5);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, pr);
  g.addColorStop(0, pal.edge);
  g.addColorStop(0.35 + 0.1 * pulse, pal.glow);
  g.addColorStop(1, pal.dim);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, pr, 0, Math.PI * 2);
  ctx.fill();
  // Swirl arms.
  ctx.save();
  ctx.rotate(phase * 1.2);
  ctx.strokeStyle = pal.dim;
  ctx.lineWidth = lw * 1.3;
  ctx.globalAlpha = 0.75;
  for (let i = 0; i < 3; i++) {
    const a0 = (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.arc(0, 0, pr * 0.62, a0, a0 + 1.3);
    ctx.stroke();
  }
  ctx.restore();

  // Ring of six pylons, linked by a lattice arc.
  const ringR = r * 0.72;
  ctx.strokeStyle = pal.dim;
  ctx.lineWidth = lw * 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, ringR, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 6; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 3;
    const cx = Math.cos(ang) * ringR;
    const cy = Math.sin(ang) * ringR;
    shard(ctx, cx - Math.cos(ang) * r * 0.1, cy - Math.sin(ang) * r * 0.1, ang, r * 0.32, r * 0.3, t, pal, lw);
  }
}

function conflux(ctx: Ctx, a: StructureArgs, s: number, lw: number, t: Tones): void {
  const { pal, phase } = a;
  const r = s / 2;
  const inner = plinth(ctx, regPts(6, r * 0.98, r * 0.98, 0), 0.78, lw);
  // Recessed inner hex well.
  const well = regPts(6, r * 0.5, r * 0.5, 0);
  poly(ctx, well);
  ctx.fillStyle = '#12131c';
  ctx.fill();
  ctx.strokeStyle = pal.dim;
  ctx.lineWidth = lw * 1.2;
  ctx.stroke();
  // Team-lit conduits from the corners of the top face to the well.
  ctx.lineWidth = lw;
  ctx.strokeStyle = pal.dim;
  ctx.beginPath();
  for (let i = 0; i < 6; i += 2) {
    ctx.moveTo(inner[i][0] * 0.95, inner[i][1] * 0.95);
    ctx.lineTo(well[i][0], well[i][1]);
  }
  ctx.stroke();
  for (let i = 0; i < 6; i += 2) dot(ctx, inner[i][0] * 0.9, inner[i][1] * 0.9, lw * 1.3, pal.glow);

  const bob = Math.sin(phase * 1.8) * r * 0.03;
  // Orb shadow on the well floor, offset down-right: it floats.
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(r * 0.12, r * 0.14, r * 0.24, r * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  glow(ctx, 0, bob, r * 0.62, pal.glow, 0.35);

  // Floating orb: a faceted sphere.
  const or = r * 0.28;
  const g = ctx.createRadialGradient(-or * 0.35, bob - or * 0.35, or * 0.1, 0, bob, or);
  g.addColorStop(0, pal.edge);
  g.addColorStop(0.45, pal.body);
  g.addColorStop(1, pal.dim);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, bob, or, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = t.line;
  ctx.stroke();
  ctx.lineWidth = lw * 0.6;
  ctx.strokeStyle = pal.edge;
  ctx.globalAlpha = 0.6;
  poly(ctx, regPts(6, or * 0.6, or * 0.6, phase * 0.4, 0, bob));
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Three orbiting shards.
  const orbit = r * 0.64;
  for (let i = 0; i < 3; i++) {
    const ang = phase * 0.9 + (i * Math.PI * 2) / 3;
    const cx = Math.cos(ang) * orbit;
    const cy = Math.sin(ang) * orbit;
    gem(ctx, cx, cy, r * 0.24, r * 0.15, 4, 0, t, pal, lw * 0.9);
  }
}

function spike(ctx: Ctx, a: StructureArgs, s: number, lw: number, t: Tones): void {
  const { pal, phase } = a;
  const r = s / 2;
  // Narrow diamond base, long axis north-south.
  const base: number[][] = [[0, -r * 0.98], [r * 0.72, 0], [0, r * 0.98], [-r * 0.72, 0]];
  plinth(ctx, base, 0.62, lw);
  // Long shadow of the spike cast down-right shows it stands tall.
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  poly(ctx, [[r * 0.16, -r * 0.16], [r * 0.5, r * 0.62], [-r * 0.16, r * 0.16]]);
  ctx.fill();
  glow(ctx, 0, 0, r * 0.75, pal.glow, 0.3 + 0.1 * Math.sin(phase * 3));
  // The spike itself, seen from above: a tall four-faced crystal whose peak
  // leans toward the viewer's light so its height reads.
  gem(ctx, 0, 0, r * 0.4, r * 0.7, 4, -Math.PI / 2, t, pal, lw, 0.05);

  // Rotating focus head, mounted on an obsidian collar at the peak.
  ctx.save();
  ctx.rotate(a.facing);
  ctx.fillStyle = OB_TONES[1];
  ctx.strokeStyle = OB_LINE;
  ctx.lineWidth = lw;
  poly(ctx, regPts(6, r * 0.22, r * 0.22, 0));
  ctx.fill();
  ctx.stroke();
  // Prism barrel: two facets, then a glowing lens at the tip.
  ctx.fillStyle = OB_TONES[0];
  poly(ctx, [[-r * 0.1, 0], [r * 0.2, -r * 0.16], [r * 0.85, 0]]);
  ctx.fill();
  ctx.fillStyle = OB_TONES[3];
  poly(ctx, [[-r * 0.1, 0], [r * 0.2, r * 0.16], [r * 0.85, 0]]);
  ctx.fill();
  ctx.strokeStyle = OB_LINE;
  poly(ctx, [[-r * 0.1, 0], [r * 0.2, -r * 0.16], [r * 0.85, 0], [r * 0.2, r * 0.16]]);
  ctx.stroke();
  ctx.strokeStyle = pal.glow;
  ctx.lineWidth = lw * 0.7;
  ctx.beginPath();
  ctx.moveTo(-r * 0.05, 0);
  ctx.lineTo(r * 0.78, 0);
  ctx.stroke();
  glow(ctx, r * 0.84, 0, r * 0.3, pal.glow, 0.7);
  dot(ctx, r * 0.84, 0, lw * 1.8, pal.edge);
  ctx.restore();
}

export function paintTessellate(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const lw = Math.max(1, s * 0.022);
  const t = tones(a.pal);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  switch (a.look) {
    case 'hq':
      seedcore(ctx, a, s, lw, t);
      break;
    case 'supply':
      strata(ctx, a, s, lw, t);
      break;
    case 'military':
      crucible(ctx, a, s, lw, t);
      break;
    case 'tech':
      conflux(ctx, a, s, lw, t);
      break;
    case 'defence':
      spike(ctx, a, s, lw, t);
      break;
    default:
      seedcore(ctx, a, s, lw, t);
  }
  ctx.restore();
}
