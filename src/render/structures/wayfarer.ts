import type { Ctx, StructureArgs } from './common';
import { poly, smoke } from './common';

/*
 * The Wayfarers: nomads whose bases are pitched, not poured. Weathered canvas
 * and hide over dark timber, rope lashings, patched cloth. Team colour lives
 * on pennants, banners and painted stripes only. Light comes from the
 * top-left, so lit edges face up/left and shadowed edges face down/right.
 */

const CANVAS = '#b39a6c';
const CANVAS_LIT = '#cfb88b';
const CANVAS_SH = '#7a6644';
const CANVAS_DK = '#5c4c33';
const PATCH = '#a08a5e';
const TIMBER = '#5e4128';
const TIMBER_LIT = '#86613d';
const TIMBER_DK = '#36251a';
const ROPE = '#d9c9a0';
const IRON = '#4b4d52';
const IRON_LIT = '#8a8d94';
const EARTH = '#3e3226';

function lw(s: number, k: number): number {
  return Math.max(1, s * k);
}

/** A pole seen from above (a dark knob) with a flag streaming to the right. */
function pennant(
  ctx: Ctx,
  x: number,
  y: number,
  len: number,
  body: string,
  edge: string,
  phase: number,
  seed: number,
): void {
  const wave = Math.sin(phase * 3 + seed) * len * 0.1;
  // Swallowtail banner: straight hoist, rippling fly with a notch.
  const h = len * 0.55;
  const top = y - h * 0.55;
  const bot = y + h * 0.45;
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.quadraticCurveTo(x + len * 0.5, top - wave, x + len, top + wave);
  ctx.lineTo(x + len * 0.72, y + wave * 0.5);
  ctx.lineTo(x + len, bot + wave);
  ctx.quadraticCurveTo(x + len * 0.5, bot - wave, x, bot);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.lineWidth = Math.max(0.75, len * 0.07);
  ctx.beginPath();
  ctx.moveTo(x + len, bot + wave);
  ctx.quadraticCurveTo(x + len * 0.5, bot - wave, x, bot);
  ctx.stroke();
  ctx.strokeStyle = edge;
  ctx.globalAlpha = 0.7;
  ctx.lineWidth = Math.max(0.75, len * 0.05);
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.quadraticCurveTo(x + len * 0.5, top - wave, x + len, top + wave);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = TIMBER_DK;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.4, len * 0.13), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = TIMBER_LIT;
  ctx.beginPath();
  ctx.arc(x - len * 0.03, y - len * 0.03, Math.max(0.7, len * 0.06), 0, Math.PI * 2);
  ctx.fill();
}

/** A spoked wagon wheel seen at a three-quarter angle. */
function wheel(ctx: Ctx, x: number, y: number, r: number, spin: number): void {
  ctx.fillStyle = TIMBER_DK;
  ctx.beginPath();
  ctx.ellipse(x, y, r * 0.62, r, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = TIMBER_LIT;
  ctx.lineWidth = Math.max(1, r * 0.2);
  ctx.beginPath();
  ctx.ellipse(x, y, r * 0.52, r * 0.88, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = TIMBER;
  ctx.lineWidth = Math.max(0.8, r * 0.13);
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const t = spin + (i * Math.PI) / 3;
    const cx = Math.cos(t) * r * 0.5;
    const cy = Math.sin(t) * r * 0.85;
    ctx.moveTo(x - cx, y - cy);
    ctx.lineTo(x + cx, y + cy);
  }
  ctx.stroke();
  ctx.fillStyle = IRON_LIT;
  ctx.beginPath();
  ctx.ellipse(x, y, r * 0.16, r * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** Small timber crate with a lit top-left edge and a cross brace. */
function crate(ctx: Ctx, x: number, y: number, c: number): void {
  ctx.fillStyle = TIMBER;
  ctx.fillRect(x - c / 2, y - c / 2, c, c);
  ctx.strokeStyle = TIMBER_LIT;
  ctx.lineWidth = Math.max(0.8, c * 0.12);
  ctx.beginPath();
  ctx.moveTo(x - c / 2, y + c / 2);
  ctx.lineTo(x - c / 2, y - c / 2);
  ctx.lineTo(x + c / 2, y - c / 2);
  ctx.stroke();
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = Math.max(0.7, c * 0.09);
  ctx.beginPath();
  ctx.moveTo(x - c * 0.4, y - c * 0.4);
  ctx.lineTo(x + c * 0.4, y + c * 0.4);
  ctx.moveTo(x + c * 0.4, y - c * 0.4);
  ctx.lineTo(x - c * 0.4, y + c * 0.4);
  ctx.moveTo(x + c / 2, y - c / 2);
  ctx.lineTo(x + c / 2, y + c / 2);
  ctx.lineTo(x - c / 2, y + c / 2);
  ctx.stroke();
}

// ---------------------------------------------------------------- hq

/** One covered wagon, length along y, centred on (cx, cy). */
function coveredWagon(
  ctx: Ctx,
  cx: number,
  cy: number,
  ww: number,
  wh: number,
  a: StructureArgs,
  s: number,
  stripeAt: number,
): void {
  const { pal } = a;
  // Timber bed peeking out around the cover.
  ctx.fillStyle = TIMBER;
  ctx.beginPath();
  ctx.roundRect(cx - ww * 0.56, cy - wh * 0.5, ww * 1.12, wh, ww * 0.12);
  ctx.fill();
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.012);
  ctx.stroke();

  // Canvas cover, a half-cylinder lit from the left.
  const g = ctx.createLinearGradient(cx - ww / 2, 0, cx + ww / 2, 0);
  g.addColorStop(0, CANVAS_LIT);
  g.addColorStop(0.45, CANVAS);
  g.addColorStop(1, CANVAS_SH);
  ctx.fillStyle = g;
  const top = cy - wh * 0.47;
  const bot = cy + wh * 0.4;
  const fl = ww * 0.56; // flared bonnet half-width at the ends
  const hw = ww * 0.5;
  const mid = (top + bot) / 2;
  const cover = (): void => {
    ctx.beginPath();
    ctx.moveTo(cx - fl, top);
    ctx.quadraticCurveTo(cx, top + ww * 0.22, cx + fl, top);
    ctx.quadraticCurveTo(cx + hw * 0.98, mid, cx + fl, bot);
    ctx.quadraticCurveTo(cx, bot - ww * 0.22, cx - fl, bot);
    ctx.quadraticCurveTo(cx - hw * 0.98, mid, cx - fl, top);
    ctx.closePath();
  };
  // Dark interior seen through the puckered openings.
  ctx.fillStyle = '#24190f';
  ctx.beginPath();
  ctx.ellipse(cx, top + ww * 0.06, fl * 0.9, ww * 0.14, 0, 0, Math.PI * 2);
  ctx.ellipse(cx, bot - ww * 0.06, fl * 0.9, ww * 0.14, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = g;
  cover();
  ctx.fill();
  ctx.strokeStyle = CANVAS_DK;
  ctx.lineWidth = lw(s, 0.014);
  ctx.stroke();

  // Patch.
  ctx.fillStyle = PATCH;
  ctx.fillRect(cx + ww * 0.05, cy - wh * 0.06, ww * 0.26, wh * 0.11);
  ctx.strokeStyle = CANVAS_DK;
  ctx.lineWidth = Math.max(0.6, s * 0.006);
  ctx.strokeRect(cx + ww * 0.05, cy - wh * 0.06, ww * 0.26, wh * 0.11);

  // Painted team band across the cover.
  const by = cy + wh * stripeAt;
  const bh = wh * 0.1;
  ctx.fillStyle = pal.body;
  ctx.beginPath();
  ctx.moveTo(cx - hw, by);
  ctx.quadraticCurveTo(cx, by - ww * 0.06, cx + hw, by);
  ctx.lineTo(cx + hw, by + bh);
  ctx.quadraticCurveTo(cx, by + bh - ww * 0.06, cx - hw, by + bh);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(cx + ww * 0.18, by - ww * 0.02, ww * 0.32, bh);

  // Hoops: the canvas sags between ribs, so draw each rib as a fold line.
  ctx.strokeStyle = 'rgba(54, 37, 26, 0.6)';
  ctx.lineWidth = lw(s, 0.013);
  ctx.beginPath();
  for (let i = 1; i < 5; i++) {
    const y = top + ((bot - top) * i) / 5;
    ctx.moveTo(cx - hw * 0.96, y);
    ctx.quadraticCurveTo(cx, y - ww * 0.06, cx + hw * 0.96, y);
  }
  ctx.stroke();
  // Light catching the lit half of each hoop.
  ctx.strokeStyle = 'rgba(255, 244, 215, 0.5)';
  ctx.lineWidth = Math.max(0.6, s * 0.008);
  ctx.beginPath();
  for (let i = 1; i < 5; i++) {
    const y = top + ((bot - top) * i) / 5 - lw(s, 0.011);
    ctx.moveTo(cx - hw * 0.9, y);
    ctx.quadraticCurveTo(cx - hw * 0.4, y - ww * 0.05, cx, y - ww * 0.04);
  }
  ctx.stroke();
}

function paintCaravan(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const { pal } = a;
  const ww = s * 0.29;
  const wh = s * 0.74;
  const wx = s * 0.235;
  const wy = s * 0.02;
  const spin = a.walking ? a.phase * 6 : 0.4;

  // Dust kicked up behind the train.
  if (a.walking) {
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const t = (a.phase * 1.4 + i * 0.25) % 1;
      const side = i % 2 ? 1 : -1;
      ctx.globalAlpha = 0.55 * (1 - t);
      ctx.fillStyle = '#b8a888';
      ctx.beginPath();
      ctx.arc(side * s * (0.36 + t * 0.06), s * (0.4 + t * 0.07), s * (0.045 + t * 0.06), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Drawbar and yoke out front.
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.03);
  ctx.beginPath();
  ctx.moveTo(-wx, -s * 0.33);
  ctx.lineTo(0, -s * 0.47);
  ctx.lineTo(wx, -s * 0.33);
  ctx.moveTo(0, -s * 0.47);
  ctx.lineTo(0, -s * 0.3);
  ctx.stroke();
  ctx.strokeStyle = TIMBER_LIT;
  ctx.lineWidth = lw(s, 0.022);
  ctx.beginPath();
  ctx.moveTo(-s * 0.12, -s * 0.46);
  ctx.lineTo(s * 0.12, -s * 0.46);
  ctx.stroke();

  // Outer wheels, behind the beds.
  for (const side of [-1, 1]) {
    for (const yy of [-0.24, 0.26]) {
      wheel(ctx, side * (wx + ww * 0.6), wy + s * yy, s * 0.12, spin * side + yy);
    }
  }

  // Timber deck linking the two wagons.
  ctx.fillStyle = TIMBER;
  ctx.fillRect(-wx, -s * 0.24, wx * 2, s * 0.5);
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.01);
  ctx.beginPath();
  for (let i = 1; i < 6; i++) {
    const y = -s * 0.24 + (s * 0.5 * i) / 6;
    ctx.moveTo(-wx, y);
    ctx.lineTo(wx, y);
  }
  ctx.stroke();
  ctx.strokeStyle = TIMBER_LIT;
  ctx.lineWidth = lw(s, 0.008);
  ctx.beginPath();
  ctx.moveTo(-wx, -s * 0.24);
  ctx.lineTo(wx, -s * 0.24);
  ctx.stroke();

  coveredWagon(ctx, -wx, wy, ww, wh, a, s, 0.14);
  coveredWagon(ctx, wx, wy, ww, wh, a, s, 0.14);

  // Cargo on the deck between the wagons: crates and a rolled hide.
  crate(ctx, -s * 0.02, s * 0.15, s * 0.1);
  ctx.fillStyle = CANVAS_SH;
  ctx.beginPath();
  ctx.roundRect(-s * 0.08, -s * 0.04, s * 0.15, s * 0.07, s * 0.035);
  ctx.fill();
  ctx.strokeStyle = ROPE;
  ctx.lineWidth = lw(s, 0.008);
  ctx.beginPath();
  ctx.moveTo(-s * 0.04, -s * 0.04);
  ctx.lineTo(-s * 0.04, s * 0.03);
  ctx.moveTo(s * 0.03, -s * 0.04);
  ctx.lineTo(s * 0.03, s * 0.03);
  ctx.stroke();

  // Rope lashings linking the wagons.
  ctx.strokeStyle = ROPE;
  ctx.lineWidth = lw(s, 0.01);
  ctx.beginPath();
  ctx.moveTo(-wx + ww / 2, -s * 0.28);
  ctx.quadraticCurveTo(0, -s * 0.22, wx - ww / 2, -s * 0.28);
  ctx.moveTo(-wx + ww / 2, s * 0.33);
  ctx.quadraticCurveTo(0, s * 0.39, wx - ww / 2, s * 0.33);
  ctx.stroke();

  // Banners on poles at the rear corners of the deck.
  pennant(ctx, -wx - ww * 0.3, -s * 0.34, s * 0.2, pal.body, pal.edge, a.phase, 0);
  pennant(ctx, wx - ww * 0.3, s * 0.3, s * 0.18, pal.body, pal.edge, a.phase, 1.7);

  // Lantern glow on the front of each wagon.
  ctx.fillStyle = pal.glow;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * wx, -s * 0.36, lw(s, 0.022), 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------------------------------------------------------------- supply

function paintBivouac(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const { pal } = a;
  const r = s * 0.42;

  // Stake ropes out to the ground.
  ctx.strokeStyle = ROPE;
  ctx.lineWidth = lw(s, 0.018);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const t = Math.PI / 4 + (i * Math.PI) / 2;
    ctx.moveTo(Math.cos(t) * r * 0.9, Math.sin(t) * r * 0.9);
    ctx.lineTo(Math.cos(t) * s * 0.49, Math.sin(t) * s * 0.49);
  }
  ctx.stroke();

  // Lattice wall rim (felt over timber).
  ctx.fillStyle = TIMBER;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // Domed felt roof lit from the top-left.
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 0.95);
  g.addColorStop(0, CANVAS_LIT);
  g.addColorStop(0.55, CANVAS);
  g.addColorStop(1, CANVAS_SH);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
  ctx.fill();

  // Patch.
  ctx.fillStyle = PATCH;
  poly(ctx, [
    [r * 0.2, r * 0.38],
    [r * 0.48, r * 0.3],
    [r * 0.56, r * 0.55],
    [r * 0.3, r * 0.62],
  ]);
  ctx.fill();

  // Painted team band around the roof.
  ctx.strokeStyle = pal.body;
  ctx.lineWidth = s * 0.06;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.58, 0.1, Math.PI * 0.9);
  ctx.stroke();

  // Radial roof poles/seams.
  ctx.strokeStyle = 'rgba(54, 37, 26, 0.7)';
  ctx.lineWidth = lw(s, 0.022);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const t = (i * Math.PI) / 4 + Math.PI / 8;
    ctx.moveTo(Math.cos(t) * r * 0.22, Math.sin(t) * r * 0.22);
    ctx.lineTo(Math.cos(t) * r * 0.9, Math.sin(t) * r * 0.9);
  }
  ctx.stroke();

  // Rim rope.
  ctx.strokeStyle = CANVAS_DK;
  ctx.lineWidth = lw(s, 0.025);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
  ctx.stroke();

  // Crown ring and smoke hole.
  ctx.fillStyle = TIMBER;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1f1610';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.glow;
  ctx.globalAlpha = 0.35 + 0.15 * Math.sin(a.phase * 4);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Hearth smoke curling out of the smoke hole.
  smoke(ctx, 0, 0, r * 0.08, a.phase, { n: 4, rise: r * 0.9, alpha: 0.36 });

  // Timber door at the front (bottom).
  ctx.fillStyle = TIMBER_DK;
  ctx.fillRect(-s * 0.07, r * 0.8, s * 0.14, s * 0.1);
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 0.045, r * 0.84, s * 0.09, s * 0.055);

  pennant(ctx, -r * 0.72, -r * 0.62, s * 0.24, pal.body, pal.edge, a.phase, 0.6);
}

// ---------------------------------------------------------------- military

function paintWorkshop(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const { pal } = a;
  const L = -s * 0.46;
  const R = s * 0.46;
  const T = -s * 0.44;
  const ridge = -s * 0.17;
  const B = s * 0.12;

  // Packed-earth work floor.
  ctx.fillStyle = EARTH;
  ctx.beginPath();
  ctx.roundRect(L + s * 0.02, T + s * 0.04, R - L - s * 0.04, s * 0.84, s * 0.06);
  ctx.fill();

  // Work yard in front of the awning: anvil on a stump, crates, a bench.
  // Bench (long plank) on the right.
  ctx.fillStyle = TIMBER_LIT;
  ctx.fillRect(s * 0.06, B + s * 0.02, s * 0.34, s * 0.1);
  ctx.fillStyle = TIMBER_DK;
  ctx.fillRect(s * 0.06, B + s * 0.1, s * 0.34, s * 0.025);
  ctx.fillStyle = IRON;
  ctx.fillRect(s * 0.12, B + s * 0.035, s * 0.09, s * 0.04);
  ctx.fillStyle = IRON_LIT;
  ctx.fillRect(s * 0.25, B + s * 0.04, s * 0.1, s * 0.02);

  // Anvil on a stump at centre-left.
  ctx.fillStyle = TIMBER;
  ctx.beginPath();
  ctx.arc(-s * 0.12, B + s * 0.2, s * 0.085, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.012);
  ctx.beginPath();
  ctx.arc(-s * 0.12, B + s * 0.2, s * 0.05, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = IRON;
  poly(ctx, [
    [-s * 0.24, B + s * 0.16],
    [-s * 0.04, B + s * 0.16],
    [-s * 0.01, B + s * 0.2],
    [-s * 0.04, B + s * 0.235],
    [-s * 0.2, B + s * 0.235],
  ]);
  ctx.fill();
  ctx.fillStyle = IRON_LIT;
  ctx.fillRect(-s * 0.23, B + s * 0.16, s * 0.18, s * 0.022);
  // Forge glow.
  ctx.fillStyle = pal.glow;
  ctx.globalAlpha = 0.5 + 0.2 * Math.sin(a.phase * 5);
  ctx.beginPath();
  ctx.arc(s * 0.14, B + s * 0.25, s * 0.04, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#6d6a66';
  ctx.lineWidth = lw(s, 0.018);
  ctx.beginPath();
  ctx.arc(s * 0.14, B + s * 0.25, s * 0.06, 0, Math.PI * 2);
  ctx.stroke();
  // Sparks spit from the forge, then smoke drifts off it.
  for (let i = 0; i < 3; i++) {
    const t = (a.phase * 1.3 + i / 3) % 1;
    ctx.globalAlpha = 1 - t;
    ctx.fillStyle = '#ffd27a';
    ctx.fillRect(s * 0.14 + Math.sin(i * 2.4 + Math.floor(a.phase * 1.3 + i / 3)) * s * 0.06 * t, B + s * 0.25 - t * s * 0.1, 1.4, 1.4);
  }
  ctx.globalAlpha = 1;
  smoke(ctx, s * 0.14, B + s * 0.22, s * 0.03, a.phase, { n: 4, rise: s * 0.3, alpha: 0.3 });

  // Crates stacked at the bottom-left corner.
  crate(ctx, -s * 0.36, B + s * 0.12, s * 0.13);
  crate(ctx, -s * 0.36, B + s * 0.27, s * 0.13);
  crate(ctx, s * 0.36, B + s * 0.27, s * 0.11);

  // Awning: gable ridge along x, upper slope lit, lower slope in shade.
  ctx.fillStyle = CANVAS_LIT;
  poly(ctx, [
    [L, T + s * 0.02],
    [R, T + s * 0.02],
    [R, ridge],
    [L, ridge],
  ]);
  ctx.fill();
  ctx.fillStyle = CANVAS;
  poly(ctx, [
    [L, ridge],
    [R, ridge],
    [R + s * 0.01, B],
    [L - s * 0.01, B],
  ]);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(s * 0.2, ridge, R - s * 0.2, B - ridge);

  // Patched panel.
  ctx.fillStyle = PATCH;
  ctx.fillRect(-s * 0.3, T + s * 0.08, s * 0.16, s * 0.1);
  ctx.strokeStyle = CANVAS_DK;
  ctx.lineWidth = Math.max(0.6, s * 0.008);
  ctx.strokeRect(-s * 0.3, T + s * 0.08, s * 0.16, s * 0.1);

  // Team stripe painted along both slopes, crossing the ridge.
  ctx.fillStyle = pal.body;
  ctx.fillRect(s * 0.06, T + s * 0.02, s * 0.12, B - T - s * 0.02);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(s * 0.06, ridge, s * 0.12, B - ridge);

  // Seams and ridge pole.
  ctx.strokeStyle = 'rgba(54, 37, 26, 0.55)';
  ctx.lineWidth = lw(s, 0.012);
  ctx.beginPath();
  for (const x of [-0.24, -0.04, 0.3]) {
    ctx.moveTo(s * x, T + s * 0.02);
    ctx.lineTo(s * x, B);
  }
  ctx.stroke();
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.03);
  ctx.beginPath();
  ctx.moveTo(L - s * 0.02, ridge);
  ctx.lineTo(R + s * 0.02, ridge);
  ctx.stroke();

  // Scalloped valance along the open front edge.
  ctx.fillStyle = CANVAS_SH;
  ctx.beginPath();
  ctx.moveTo(L - s * 0.01, B);
  const n = 6;
  const step = (R - L + s * 0.02) / n;
  for (let i = 0; i < n; i++) {
    const x0 = L - s * 0.01 + i * step;
    ctx.quadraticCurveTo(x0 + step / 2, B + s * 0.07, x0 + step, B);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = CANVAS_DK;
  ctx.lineWidth = lw(s, 0.014);
  ctx.beginPath();
  ctx.moveTo(L - s * 0.01, B);
  ctx.lineTo(R + s * 0.01, B);
  ctx.stroke();

  // Corner poles with guy ropes.
  ctx.strokeStyle = ROPE;
  ctx.lineWidth = lw(s, 0.01);
  ctx.beginPath();
  ctx.moveTo(L, T + s * 0.02);
  ctx.lineTo(L - s * 0.03, T - s * 0.04);
  ctx.moveTo(R, T + s * 0.02);
  ctx.lineTo(R + s * 0.03, T - s * 0.04);
  ctx.stroke();
  for (const [x, y] of [
    [L, T + s * 0.02],
    [R, T + s * 0.02],
    [L, B],
    [R, B],
  ]) {
    ctx.fillStyle = TIMBER_DK;
    ctx.beginPath();
    ctx.arc(x, y, lw(s, 0.035), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = TIMBER_LIT;
    ctx.beginPath();
    ctx.arc(x - s * 0.008, y - s * 0.008, lw(s, 0.015), 0, Math.PI * 2);
    ctx.fill();
  }

  pennant(ctx, L, T + s * 0.02, s * 0.2, pal.body, pal.edge, a.phase, 2.1);
}

// ---------------------------------------------------------------- tech

function paintLoomworks(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const { pal } = a;

  // Timber platform the loom stands on.
  const dy = s * 0.12;
  ctx.fillStyle = TIMBER;
  ctx.beginPath();
  ctx.roundRect(-s * 0.46, dy, s * 0.92, s * 0.34, s * 0.04);
  ctx.fill();
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.012);
  ctx.beginPath();
  for (let i = 1; i < 4; i++) {
    const y = dy + (s * 0.34 * i) / 4;
    ctx.moveTo(-s * 0.46, y);
    ctx.lineTo(s * 0.46, y);
  }
  ctx.stroke();
  ctx.strokeStyle = TIMBER_LIT;
  ctx.lineWidth = lw(s, 0.014);
  ctx.beginPath();
  ctx.moveTo(-s * 0.45, dy + s * 0.3);
  ctx.lineTo(-s * 0.45, dy + s * 0.01);
  ctx.lineTo(s * 0.45, dy + s * 0.01);
  ctx.stroke();

  // Bolts of finished cloth on the platform.
  const bolt = (x: number, y: number, c: string): void => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.roundRect(x - s * 0.09, y - s * 0.04, s * 0.18, s * 0.08, s * 0.04);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(x + s * 0.07, y, s * 0.02, s * 0.04, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  bolt(-s * 0.3, dy + s * 0.25, CANVAS_LIT);
  bolt(s * 0.3, dy + s * 0.25, pal.dim);

  // A-frame: legs from the platform up to an apex (tall, drawn up-screen).
  const apexY = -s * 0.4;
  const footY = dy + s * 0.1;
  const footX = s * 0.36;
  const barY = -s * 0.1;
  const barX = footX * ((barY - apexY) / (footY - apexY));

  // Woven team cloth stretched between crossbar and lower beam.
  const lowY = dy + s * 0.02;
  const lowX = footX * ((lowY - apexY) / (footY - apexY));
  poly(ctx, [
    [-barX, barY],
    [barX, barY],
    [lowX, lowY],
    [-lowX, lowY],
  ]);
  ctx.fillStyle = pal.body;
  ctx.fill();
  // Weave: alternating dark cells and natural weft bands.
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  const cell = s * 0.06;
  for (let yy = barY, row = 0; yy < lowY; yy += cell, row++) {
    for (let xx = -lowX + (row % 2) * cell, col = 0; xx < lowX; xx += cell * 2, col++) {
      ctx.fillRect(xx, yy, cell, cell);
    }
  }
  ctx.fillStyle = CANVAS_LIT;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(-lowX, barY + (lowY - barY) * 0.45, lowX * 2, s * 0.045);
  ctx.restore();

  // Unwoven warp threads above the crossbar.
  ctx.strokeStyle = ROPE;
  ctx.lineWidth = Math.max(0.6, s * 0.008);
  ctx.beginPath();
  for (let i = -3; i <= 3; i++) {
    const t = i / 4;
    ctx.moveTo(t * barX, barY);
    ctx.lineTo(t * s * 0.05, apexY + s * 0.08);
  }
  ctx.stroke();

  // Heavy timber legs and beams.
  ctx.lineCap = 'round';
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.065);
  ctx.beginPath();
  ctx.moveTo(-footX, footY);
  ctx.lineTo(0, apexY);
  ctx.lineTo(footX, footY);
  ctx.moveTo(-barX - s * 0.03, barY);
  ctx.lineTo(barX + s * 0.03, barY);
  ctx.moveTo(-lowX - s * 0.03, lowY);
  ctx.lineTo(lowX + s * 0.03, lowY);
  ctx.stroke();
  ctx.strokeStyle = TIMBER_LIT;
  ctx.lineWidth = lw(s, 0.025);
  ctx.beginPath();
  ctx.moveTo(-footX - s * 0.012, footY - s * 0.01);
  ctx.lineTo(-s * 0.012, apexY + s * 0.005);
  ctx.moveTo(-barX - s * 0.02, barY - s * 0.012);
  ctx.lineTo(barX + s * 0.02, barY - s * 0.012);
  ctx.stroke();
  ctx.lineCap = 'butt';

  // Rope lashings at the joints.
  ctx.fillStyle = ROPE;
  for (const [x, y] of [
    [-barX, barY],
    [barX, barY],
    [-lowX, lowY],
    [lowX, lowY],
  ]) {
    ctx.fillRect(x - s * 0.025, y - s * 0.02, s * 0.05, s * 0.04);
  }

  // Windsock streaming from the apex.
  const ax = 0;
  const ay = apexY;
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.02);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(ax, ay - s * 0.06);
  ctx.stroke();
  const segs = 4;
  for (let i = 0; i < segs; i++) {
    const x0 = ax + s * 0.02 + i * s * 0.085;
    const w0 = s * (0.06 - i * 0.01);
    const w1 = s * (0.06 - (i + 1) * 0.01);
    const f0 = Math.sin(a.phase * 4 - i * 0.9) * s * 0.012 * i;
    const f1 = Math.sin(a.phase * 4 - (i + 1) * 0.9) * s * 0.012 * (i + 1);
    const yy = ay - s * 0.06;
    poly(ctx, [
      [x0, yy - w0 / 2 + f0],
      [x0 + s * 0.085, yy - w1 / 2 + f1],
      [x0 + s * 0.085, yy + w1 / 2 + f1],
      [x0, yy + w0 / 2 + f0],
    ]);
    ctx.fillStyle = i % 2 ? CANVAS_LIT : pal.body;
    ctx.fill();
  }
  ctx.fillStyle = TIMBER_DK;
  ctx.beginPath();
  ctx.arc(ax, ay, lw(s, 0.04), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.glow;
  ctx.beginPath();
  ctx.arc(ax, ay, lw(s, 0.018), 0, Math.PI * 2);
  ctx.fill();
}

// ---------------------------------------------------------------- defence

function paintPicket(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const { pal } = a;
  const r = s * 0.44;

  // Trampled earth inside the ring.
  ctx.fillStyle = EARTH;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
  ctx.fill();

  // Abatis: four long sharpened stakes angled out at the diagonals.
  for (let i = 0; i < 4; i++) {
    const t = Math.PI / 4 + (i * Math.PI) / 2;
    const c = Math.cos(t);
    const si = Math.sin(t);
    const hw = s * 0.035;
    poly(ctx, [
      [c * r * 0.7 - si * hw, si * r * 0.7 + c * hw],
      [c * r * 1.1, si * r * 1.1],
      [c * r * 0.7 + si * hw, si * r * 0.7 - c * hw],
    ]);
    ctx.fillStyle = i === 2 ? TIMBER_LIT : TIMBER;
    ctx.fill();
  }

  // Palisade: a ring of upright logs, sharpened tops seen from above.
  const n = 12;
  const pr = r * 0.8;
  const lr = s * 0.072;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = Math.cos(t) * pr;
    const y = Math.sin(t) * pr;
    ctx.fillStyle = TIMBER_DK;
    ctx.beginPath();
    ctx.arc(x + lr * 0.15, y + lr * 0.2, lr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = TIMBER;
    ctx.beginPath();
    ctx.arc(x, y, lr * 0.92, 0, Math.PI * 2);
    ctx.fill();
    // Lit facet of the sharpened point (top-left) and a pale tip.
    ctx.fillStyle = TIMBER_LIT;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, lr * 0.92, Math.PI * 0.9, Math.PI * 1.75);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#d6bc8e';
    ctx.beginPath();
    ctx.arc(x, y, lr * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }

  // Lashing rope binding the logs.
  ctx.strokeStyle = ROPE;
  ctx.lineWidth = lw(s, 0.022);
  ctx.beginPath();
  ctx.arc(0, 0, pr - lr * 0.95, 0, Math.PI * 2);
  ctx.stroke();

  // Swivel base with a painted team ring.
  ctx.fillStyle = TIMBER;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.body;
  ctx.lineWidth = s * 0.045;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.13, 0, Math.PI * 2);
  ctx.stroke();

  // Ballista, rotated to its aim.
  ctx.save();
  ctx.rotate(a.facing);
  // Stock.
  ctx.fillStyle = TIMBER_DK;
  ctx.fillRect(-s * 0.2, -s * 0.045, s * 0.44, s * 0.09);
  ctx.fillStyle = TIMBER_LIT;
  ctx.fillRect(-s * 0.2, -s * 0.045, s * 0.44, s * 0.025);
  // Bow arms.
  ctx.lineCap = 'round';
  ctx.strokeStyle = TIMBER_DK;
  ctx.lineWidth = lw(s, 0.075);
  ctx.beginPath();
  ctx.moveTo(-s * 0.04, -s * 0.28);
  ctx.quadraticCurveTo(s * 0.12, -s * 0.2, s * 0.13, 0);
  ctx.quadraticCurveTo(s * 0.12, s * 0.2, -s * 0.04, s * 0.28);
  ctx.stroke();
  ctx.strokeStyle = '#a57c4c';
  ctx.lineWidth = lw(s, 0.04);
  ctx.stroke();
  ctx.lineCap = 'butt';
  // String drawn back.
  ctx.strokeStyle = ROPE;
  ctx.lineWidth = lw(s, 0.018);
  ctx.beginPath();
  ctx.moveTo(-s * 0.04, -s * 0.28);
  ctx.lineTo(-s * 0.13, 0);
  ctx.lineTo(-s * 0.04, s * 0.28);
  ctx.stroke();
  // Bolt with an iron head and team fletching.
  ctx.strokeStyle = '#a88a5e';
  ctx.lineWidth = lw(s, 0.028);
  ctx.beginPath();
  ctx.moveTo(-s * 0.13, 0);
  ctx.lineTo(s * 0.34, 0);
  ctx.stroke();
  ctx.fillStyle = IRON_LIT;
  poly(ctx, [
    [s * 0.32, -s * 0.04],
    [s * 0.44, 0],
    [s * 0.32, s * 0.04],
  ]);
  ctx.fill();
  ctx.fillStyle = pal.body;
  poly(ctx, [
    [-s * 0.13, -s * 0.06],
    [-s * 0.04, 0],
    [-s * 0.13, s * 0.06],
  ]);
  ctx.fill();
  // Pivot pin.
  ctx.fillStyle = IRON;
  ctx.beginPath();
  ctx.arc(0, 0, lw(s, 0.04), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Dispatches to the Wayfarer painter for this building role. */
export function paintWayfarer(ctx: Ctx, a: StructureArgs): void {
  ctx.save();
  switch (a.look) {
    case 'hq':
      paintCaravan(ctx, a);
      break;
    case 'supply':
      paintBivouac(ctx, a);
      break;
    case 'military':
      paintWorkshop(ctx, a);
      break;
    case 'tech':
      paintLoomworks(ctx, a);
      break;
    case 'defence':
      paintPicket(ctx, a);
      break;
  }
  ctx.restore();
}
