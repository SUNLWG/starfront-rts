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
}

export type StructurePainter = (ctx: Ctx, a: StructureArgs) => void;

export function poly(ctx: Ctx, pts: number[][]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** Soft drop shadow down-right of a footprint, so structures sit on the ground. */
export function groundShadow(ctx: Ctx, w: number, h: number): void {
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  const o = Math.max(2, Math.min(w, h) * 0.06);
  ctx.beginPath();
  ctx.roundRect(-w / 2 + o, -h / 2 + o * 1.3, w, h, Math.min(w, h) * 0.12);
  ctx.fill();
  ctx.restore();
}
