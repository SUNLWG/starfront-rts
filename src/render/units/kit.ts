/*
 * Shared per-unit drawing state. drawUnitShape() calls beginUnit() once per
 * unit; the faction painters then read the animation clock, the movement and
 * firing cues, and the light direction from here instead of threading them
 * through every helper.
 *
 * The light is fixed in WORLD space (top-left, like the structures), but the
 * painters draw in the unit's rotated frame. beginUnit() reads the canvas
 * rotation once and turns the world light into a local vector, so a tank
 * driving south still has its lit edge on the top-left of the screen.
 */

type Ctx = CanvasRenderingContext2D;

/** Optional animation cues for one unit. Everything is render-only. */
export interface UnitAnim {
  /** Seconds, any origin. Drives idle loops. */
  t: number;
  /** True while the unit is changing position this tick. */
  moving: boolean;
  /** 1 on the frame a shot leaves the barrel, easing to 0. */
  recoil: number;
  /** Stable per-unit number, so a crowd does not bob in lock-step. */
  seed: number;
  /** True while the weapon is cycling (in a fight): idle fidgets stop. */
  busy?: boolean;
}

/** Animation clock in seconds. */
export let T = 0;
export let MOVING = false;
export let RECOIL = 0;
export let BUSY = false;
/** Per-unit phase offset in radians. */
export let SEED = 0;
/** Unit vector TOWARD the light, in the unit's local frame. */
export let LX = -Math.SQRT1_2;
export let LY = -Math.SQRT1_2;
/** Unit vector toward world down-right (where shadows fall), local frame. */
export let SX = Math.SQRT1_2;
export let SY = Math.SQRT1_2;
/** Rotation of the local frame relative to the screen. */
export let ANGLE = 0;
/** Local units per screen pixel: keeps outlines visible when zoomed out. */
export let PX = 1;

const now = (): number =>
  (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;

export function beginUnit(ctx: Ctx, anim?: UnitAnim): void {
  if (anim) {
    T = anim.t;
    MOVING = anim.moving;
    RECOIL = anim.recoil > 0 ? Math.min(1, anim.recoil) : 0;
    BUSY = anim.busy ?? RECOIL > 0;
    SEED = (anim.seed * 2.399) % (Math.PI * 2);
  } else {
    T = now();
    MOVING = false;
    RECOIL = 0;
    BUSY = false;
    SEED = 0;
  }
  const m = ctx.getTransform();
  ANGLE = Math.atan2(m.b, m.a);
  PX = 1 / (Math.hypot(m.a, m.b) || 1);
  const c = Math.cos(-ANGLE);
  const s = Math.sin(-ANGLE);
  // World (-1,-1)/sqrt2 rotated into the local frame.
  const k = Math.SQRT1_2;
  LX = (-c + s) * k;
  LY = (-s - c) * k;
  SX = -LX;
  SY = -LY;
}

/** Moving clock: advances only while the unit moves, for treads and legs. */
export function stride(rate: number): number {
  return MOVING ? T * rate + SEED : SEED * 0.3;
}

/** Idle sine in [-1, 1] with this unit's phase. */
export function wave(rate: number, off = 0): number {
  return Math.sin(T * rate + SEED + off);
}

/** World-space offset (wx, wy) expressed in the local frame. */
export function worldOffset(wx: number, wy: number): [number, number] {
  const c = Math.cos(-ANGLE);
  const s = Math.sin(-ANGLE);
  return [wx * c - wy * s, wx * s + wy * c];
}

/**
 * Lit and shaded rims for the current path: a bright stroke inside the edge
 * that faces the light and a dark one inside the opposite edge. Clipped to the
 * path so it never bleeds past the outline.
 */
export function bevel(ctx: Ctx, lw: number, lit: string, shade: string, litAlpha = 0.6, shadeAlpha = 0.45): void {
  ctx.save();
  ctx.clip();
  const base = ctx.globalAlpha;
  // Two-tone body: the half of the unit turned away from the light is
  // shaded, the half facing it gets a faint sheen. Split through the unit
  // centre so the whole hull reads as one rounded volume.
  ctx.save();
  ctx.rotate(Math.atan2(LY, LX));
  ctx.globalAlpha = base * 0.11;
  ctx.fillStyle = '#000';
  ctx.fillRect(-400, -400, 400 - lw * 0.8, 800);
  ctx.fillRect(-400, -400, 400 - lw * 3.5, 800);
  ctx.globalAlpha = base * 0.1;
  ctx.fillStyle = '#fff';
  ctx.fillRect(lw * 3, -400, 400, 800);
  ctx.restore();
  // Broad soft shade band first, then a crisp lit lip on the other side.
  const o2 = lw * 1.6;
  ctx.lineWidth = lw * 2.6;
  ctx.globalAlpha = base * shadeAlpha;
  ctx.strokeStyle = shade;
  ctx.translate(LX * o2, LY * o2);
  ctx.stroke();
  ctx.translate(-LX * o2, -LY * o2);
  const o = lw * 0.95;
  ctx.lineWidth = lw * 1.4;
  ctx.globalAlpha = base * litAlpha;
  ctx.strokeStyle = lit;
  ctx.translate(-LX * o, -LY * o);
  ctx.stroke();
  ctx.restore();
}

/** Air units: soft shadow of the given radius dropped down-right by `alt`. */
export function airShadow(ctx: Ctx, rx: number, ry: number, alt: number): void {
  const [ox, oy] = worldOffset(alt * 0.55, alt);
  ctx.save();
  ctx.globalAlpha *= 0.26;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(ox, oy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
