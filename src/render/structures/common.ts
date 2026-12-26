import type { PlayerPalette } from '../../sim/colors';
import type { BuildingLook } from '../shapes';

export type Ctx = CanvasRenderingContext2D;

/**
 * Everything a faction's structure painter gets. The canvas is already
 * translated so the footprint is centred on the origin; `w`/`h` are the full
 * footprint in world units (48, 72 or 96).
 */
export interface StructureArgs {
  look: BuildingLook;
  w: number;
  h: number;
  /** Team colours. Use for trim, lights and banners, not the whole hull. */
  pal: PlayerPalette;
  /** Seconds-ish animation clock, for spinning dishes and pulsing lights. */
  phase: number;
  /** Turret aim in radians (defence structures only). */
  facing: number;
  /** True while a mobile HQ is on the move. */
  walking: boolean;
  /**
   * Construction progress 0..1 while the structure is being built. When set
   * (and below 1) drawStructure paints the foundation, scaffolding and the
   * rising build line itself; the caller should not clip.
   */
  build?: number;
}

export type StructurePainter = (ctx: Ctx, a: StructureArgs) => void;

export function poly(ctx: Ctx, pts: number[][]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/**
 * Soft drop shadow down-right of a footprint, so structures sit on the ground.
 * `roundness` is the corner radius as a fraction of the shorter side (0.5 = round).
 */
export function groundShadow(ctx: Ctx, w: number, h: number, roundness = 0.12): void {
  ctx.save();
  const o = Math.max(2, Math.min(w, h) * 0.06);
  const rr = Math.min(w, h) * roundness;
  // Wide faint penumbra, then the core shadow: a soft edge without blur.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.beginPath();
  ctx.roundRect(-w / 2 + o * 0.6, -h / 2 + o * 0.9, w + o * 0.9, h + o * 0.9, Math.min(rr * 1.4, (Math.min(w, h) + o * 0.9) / 2));
  ctx.fill();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath();
  ctx.roundRect(-w / 2 + o, -h / 2 + o * 1.3, w, h, rr);
  ctx.fill();
  ctx.restore();
}

/**
 * A rising smoke column from (x, y): puffs drift up and slightly right with
 * the wind, swelling and fading. Each puff is two discs (shadow then lit) so
 * the column reads as volume rather than a flat smear.
 */
export function smoke(
  ctx: Ctx, x: number, y: number, r: number, phase: number,
  opts: { n?: number; rise?: number; alpha?: number; dark?: boolean; seed?: number } = {},
): void {
  const n = opts.n ?? 4;
  const rise = opts.rise ?? r * 6;
  const alpha = opts.alpha ?? 0.3;
  const seed = opts.seed ?? 0;
  const base = opts.dark ? '#2b2826' : '#8f9196';
  const lit = opts.dark ? '#4a4541' : '#c3c5c9';
  const ga = ctx.globalAlpha;
  for (let i = 0; i < n; i++) {
    const t = (phase * 0.3 + i / n + seed * 0.37) % 1;
    const px = x + t * rise * 0.45 + Math.sin(phase * 0.9 + i * 1.7 + seed) * r * 0.35 * t;
    const py = y - t * rise;
    const pr = r * (0.55 + t * 1.3);
    const a = alpha * (t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88);
    ctx.globalAlpha = ga * a;
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.arc(px + pr * 0.18, py + pr * 0.18, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = lit;
    ctx.beginPath();
    ctx.arc(px - pr * 0.12, py - pr * 0.12, pr * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = ga;
}
