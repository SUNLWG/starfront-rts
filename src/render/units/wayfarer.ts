import type { ShapeId } from '../../sim/defs';
import type { PlayerPalette } from '../../sim/colors';
import { LX, LY, PX, SX, SY, MOVING, RECOIL, T, SEED, bevel, stride, wave, worldOffset } from './kit';

/*
 * Wayfarer units: nomad riders, carts, skiffs and walkers built from the same
 * weathered canvas, hide and dark timber as their camps. Team colour is worn
 * as big painted cloth (cloaks, saddle blankets, sails, wing panels) so the
 * owner reads at a glance even at 14 px across. Facing +x, light top-left.
 */

type Ctx = CanvasRenderingContext2D;

const CANVAS = '#b39a6c';
const CANVAS_LIT = '#cfb88b';
const CANVAS_SH = '#7a6644';
const HIDE = '#8c6a45';
const HIDE_LIT = '#a8835a';
const TIMBER = '#5e4128';
const TIMBER_LIT = '#86613d';
const TIMBER_DK = '#36251a';
const ROPE = '#d9c9a0';
const IRON = '#4b4d52';
const IRON_LIT = '#8a8d94';
const SKIN = '#c79a6e';
const INK = 'rgba(22,15,9,0.9)';

function lw(s: number, k: number): number {
  return Math.max(0.75, s * k, PX * 0.9);
}

function ell(ctx: Ctx, x: number, y: number, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Fill the current path, then outline it in dark ink for small-scale readability. */
function fillInk(ctx: Ctx, fill: string, s: number, k = 0.09): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = lw(s, k);
  ctx.stroke();
}

/** fillInk plus a world-lit rim: bright on the light side, shaded opposite. */
function fillLit(ctx: Ctx, fill: string, lit: string, s: number, k = 0.09): void {
  fillInk(ctx, fill, s, k);
  bevel(ctx, lw(s, k), lit, '#1a1008', 0.35, 0.4);
}

/** A soft highlight blob toward the light, centred on (x, y) of a rounded body. */
function sheen(ctx: Ctx, x: number, y: number, rx: number, ry: number, col: string, a: number): void {
  ell(ctx, x + LX * rx * 0.45, y + LY * ry * 0.45, rx * 0.5, ry * 0.4);
  ctx.fillStyle = col;
  ctx.globalAlpha = a;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** Dust colours by fade step, built once instead of per puff per frame. */
const DUST = Array.from({ length: 11 }, (_, i) => `rgba(170, 146, 108, ${(i * 0.035).toFixed(3)})`);

/** Dust kicked up behind a moving unit. */
function dust(ctx: Ctx, x: number, y: number, s: number): void {
  if (!MOVING) return;
  for (let i = 0; i < 3; i++) {
    const k = (T * 2 + SEED + i / 3) % 1;
    ctx.fillStyle = DUST[Math.round((1 - k) * 10)];
    ctx.beginPath();
    ctx.arc(x - k * s * 0.8, y + Math.sin(i * 2.3 + SEED) * k * s * 0.3, s * (0.1 + k * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Two little feet that step while walking. */
function feet(ctx: Ctx, x: number, half: number, r: number, s: number, rate: number): void {
  const g = MOVING ? Math.sin(stride(rate)) * s * 0.34 : 0;
  ell(ctx, x + g, -half, r * 1.3, r);
  fillInk(ctx, TIMBER_DK, s, 0.05);
  ell(ctx, x - g, half, r * 1.3, r);
  fillInk(ctx, TIMBER_DK, s, 0.05);
}

function line(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, col: string, w: number): void {
  ctx.strokeStyle = col;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

/** Hooded head seen from above: team-colour hood with a skin face toward +x. */
function head(ctx: Ctx, x: number, y: number, r: number, pal: PlayerPalette, s: number): void {
  ell(ctx, x, y, r, r);
  fillInk(ctx, pal.dim, s, 0.07);
  ell(ctx, x + r * 0.35, y, r * 0.55, r * 0.6);
  ctx.fillStyle = SKIN;
  ctx.fill();
  ell(ctx, x + LX * r * 0.4, y + LY * r * 0.4, r * 0.35, r * 0.3);
  ctx.fillStyle = pal.edge;
  ctx.globalAlpha = 0.6;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** Top-down wheel: a dark tyre slab with a lit rim edge. */
function wheel(ctx: Ctx, x: number, y: number, len: number, wid: number, s: number): void {
  rrect(ctx, x - len / 2, y - wid / 2, len, wid, wid * 0.4);
  fillInk(ctx, TIMBER_DK, s, 0.06);
  // Spokes rolling past while moving.
  const step = len / 3;
  const off = (((-stride(9) * step) % step) + step) % step;
  ctx.strokeStyle = TIMBER;
  ctx.lineWidth = lw(s, 0.05);
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const tx = x - len / 2 + i * step + off;
    if (tx < x - len * 0.42 || tx > x + len * 0.42) continue;
    ctx.moveTo(tx, y - wid * 0.35);
    ctx.lineTo(tx, y + wid * 0.35);
  }
  ctx.stroke();
  line(ctx, x - len * 0.4, y + LY * wid * 0.3, x + len * 0.4, y + LY * wid * 0.3, TIMBER_LIT, lw(s, 0.06));
}

/** Small shadow pool beneath grounded units, to seat them on the terrain. */
function groundShadow(ctx: Ctx, rx: number, ry: number, s: number): void {
  ell(ctx, SX * s * 0.16, SY * s * 0.16, rx, ry);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fill();
}

export function paintWayfarerUnit(
  ctx: CanvasRenderingContext2D,
  shape: ShapeId,
  size: number,
  pal: PlayerPalette,
): boolean {
  const s = size;
  switch (shape) {
    case 'porter': {
      // Worker: a small walker hauling an oversized pack frame, pick forward.
      groundShadow(ctx, s * 1.0, s * 0.8, s);
      dust(ctx, -s * 0.9, 0, s);
      feet(ctx, s * 0.42, s * 0.36, s * 0.16, s, 12);
      // Pick haft and head forward-right.
      line(ctx, s * 0.1, s * 0.35, s * 0.95, s * 0.55, TIMBER_LIT, lw(s, 0.14));
      line(ctx, s * 0.85, s * 0.2, s * 1.0, s * 0.85, IRON_LIT, lw(s, 0.16));
      // Pack frame behind (timber rails) with lashed canvas bundle.
      const pb = MOVING ? Math.abs(Math.sin(stride(12))) * s * 0.06 : 0;
      rrect(ctx, -s * 1.0 - pb, -s * 0.72, s * 0.85, s * 1.44, s * 0.2);
      fillInk(ctx, CANVAS, s);
      rrect(ctx, -s * 0.95, -s * 0.72, s * 0.3, s * 1.44, s * 0.15);
      ctx.fillStyle = CANVAS_SH;
      ctx.fill();
      line(ctx, -s * 0.9, -s * 0.5, -s * 0.25, s * 0.5, ROPE, lw(s, 0.1));
      line(ctx, -s * 0.9, s * 0.5, -s * 0.25, -s * 0.5, ROPE, lw(s, 0.1));
      // Body: team cloak (broad shoulders).
      ell(ctx, s * 0.1, 0, s * 0.55, s * 0.78);
      fillLit(ctx, pal.body, pal.edge, s);
      head(ctx, s * 0.25, 0, s * 0.34, pal, s);
      return true;
    }

    case 'drifter': {
      // Line infantry: a lancer riding a long-necked strider.
      groundShadow(ctx, s * 1.15, s * 0.6, s);
      dust(ctx, -s * 1.1, 0, s);
      // Strider legs: diagonal pairs swing in a trot while moving.
      const g = MOVING ? Math.sin(stride(10)) * s * 0.28 : 0;
      for (const [lx, sy, ph] of [[s * 0.35, -1, 1], [s * 0.35, 1, -1], [-s * 0.65, -1, -1], [-s * 0.65, 1, 1]]) {
        const fx = lx + g * ph;
        line(ctx, lx, sy * s * 0.3, fx + s * 0.08, sy * s * 0.66, TIMBER_DK, lw(s, 0.15));
        ell(ctx, fx + s * 0.08, sy * s * 0.68, s * 0.1, s * 0.08);
        ctx.fillStyle = IRON;
        ctx.fill();
      }
      // Mount: long hide body, neck and head forward; head nods as it walks.
      const nod = MOVING ? Math.sin(stride(10) * 2) * s * 0.05 : wave(1.3) * s * 0.03;
      ell(ctx, -s * 0.15, 0, s * 0.95, s * 0.5);
      fillInk(ctx, HIDE, s);
      sheen(ctx, -s * 0.15, 0, s * 0.95, s * 0.5, HIDE_LIT, 0.8);
      ell(ctx, s * 0.75 + nod, 0, s * 0.32, s * 0.24);
      fillInk(ctx, HIDE, s, 0.07);
      // Tail tuft.
      line(ctx, -s * 1.05, 0, -s * 1.35, s * 0.12, TIMBER_DK, lw(s, 0.14));
      // Saddle blanket in team colour draping both flanks.
      rrect(ctx, -s * 0.7, -s * 0.66, s * 0.95, s * 1.32, s * 0.16);
      fillLit(ctx, pal.body, pal.edge, s);
      line(ctx, -s * 0.62, -s * 0.55, -s * 0.62, s * 0.55, pal.edge, lw(s, 0.09));
      line(ctx, s * 0.18, -s * 0.55, s * 0.18, s * 0.55, pal.dim, lw(s, 0.09));
      // Lance: long, held couched across the mount, iron tip well forward.
      const thrust = RECOIL > 0 ? Math.sin(RECOIL * Math.PI) * s * 0.35 : 0;
      line(ctx, -s * 0.7 + thrust, s * 0.3, s * 1.45 + thrust, s * 0.3, TIMBER_LIT, lw(s, 0.11));
      line(ctx, s * 1.2 + thrust, s * 0.3, s * 1.6 + thrust, s * 0.3, IRON_LIT, lw(s, 0.15));
      // Rider.
      head(ctx, -s * 0.2, 0, s * 0.32, pal, s);
      return true;
    }

    case 'rambler': {
      // Breacher: a wheeled ram wagon under a painted canvas roof.
      groundShadow(ctx, s * 1.15, s * 0.95, s);
      dust(ctx, -s * 1.1, -s * 0.6, s);
      dust(ctx, -s * 1.1, s * 0.6, s);
      // Wheels.
      for (const wx of [-s * 0.55, s * 0.35]) {
        wheel(ctx, wx, -s * 0.8, s * 0.5, s * 0.22, s);
        wheel(ctx, wx, s * 0.8, s * 0.5, s * 0.22, s);
      }
      // Ram log out the front with an iron cap.
      // The ram punches forward on each hit.
      const ram = RECOIL > 0 ? Math.sin(RECOIL * Math.PI) * s * 0.3 : 0;
      ctx.save();
      ctx.translate(ram, 0);
      rrect(ctx, -s * 0.3, -s * 0.2, s * 1.35, s * 0.4, s * 0.12);
      fillInk(ctx, TIMBER, s);
      line(ctx, -s * 0.2, -s * 0.09, s * 0.95, -s * 0.09, TIMBER_LIT, lw(s, 0.07));
      rrect(ctx, s * 0.95, -s * 0.3, s * 0.3, s * 0.6, s * 0.08);
      fillInk(ctx, IRON, s);
      line(ctx, s * 1.02, -s * 0.2, s * 1.02, s * 0.15, IRON_LIT, lw(s, 0.07));
      ctx.restore();
      // Wagon bed.
      rrect(ctx, -s * 0.95, -s * 0.72, s * 1.55, s * 1.44, s * 0.12);
      fillLit(ctx, TIMBER, TIMBER_LIT, s);
      // Ridged canvas roof: one half team colour, one half lit canvas.
      ctx.beginPath();
      ctx.moveTo(-s * 0.85, -s * 0.62);
      ctx.lineTo(s * 0.5, -s * 0.62);
      ctx.lineTo(s * 0.5, 0);
      ctx.lineTo(-s * 0.85, 0);
      ctx.closePath();
      fillInk(ctx, pal.body, s, 0.06);
      ctx.beginPath();
      ctx.moveTo(-s * 0.85, 0);
      ctx.lineTo(s * 0.5, 0);
      ctx.lineTo(s * 0.5, s * 0.62);
      ctx.lineTo(-s * 0.85, s * 0.62);
      ctx.closePath();
      fillInk(ctx, pal.dim, s, 0.06);
      // Canvas hoops across both halves.
      for (const hx of [-s * 0.5, -s * 0.05, s * 0.35]) {
        line(ctx, hx, -s * 0.62, hx, s * 0.62, CANVAS_LIT, lw(s, 0.08));
      }
      line(ctx, -s * 0.85, 0, s * 0.5, 0, TIMBER_DK, lw(s, 0.08));
      // Light falls across the roof ridge: the lit half brightens.
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = LY < 0 ? '#ffffff' : '#000000';
      ctx.fillRect(-s * 0.85, -s * 0.62, s * 1.35, s * 0.62);
      ctx.fillStyle = LY < 0 ? '#000000' : '#ffffff';
      ctx.fillRect(-s * 0.85, 0, s * 1.35, s * 0.62);
      ctx.globalAlpha = 1;
      return true;
    }

    case 'skipper': {
      // Skirmisher: a narrow sand-skiff with a big team-colour sail.
      groundShadow(ctx, s * 1.1, s * 0.6, s);
      dust(ctx, -s * 1.0, -s * 0.62, s);
      dust(ctx, -s * 1.0, s * 0.62, s);
      // Outrigger runners.
      line(ctx, -s * 0.9, -s * 0.62, s * 0.6, -s * 0.62, TIMBER_DK, lw(s, 0.14));
      line(ctx, -s * 0.9, s * 0.62, s * 0.6, s * 0.62, TIMBER_DK, lw(s, 0.14));
      line(ctx, -s * 0.2, -s * 0.62, -s * 0.2, s * 0.62, TIMBER, lw(s, 0.12));
      // Hull: pointed bow forward.
      ctx.beginPath();
      ctx.moveTo(s * 1.25, 0);
      ctx.quadraticCurveTo(s * 0.4, -s * 0.38, -s * 1.0, -s * 0.28);
      ctx.lineTo(-s * 1.0, s * 0.28);
      ctx.quadraticCurveTo(s * 0.4, s * 0.38, s * 1.25, 0);
      ctx.closePath();
      fillInk(ctx, TIMBER, s);
      line(ctx, -s * 0.9, -s * 0.12, s * 0.9, -s * 0.05, TIMBER_LIT, lw(s, 0.08));
      // Sail: triangle sheeted out to one side, team colour.
      // Sail luffs and fills: the belly and the clew swing in the wind.
      const luff = wave(MOVING ? 7 : 3.5) * s * (MOVING ? 0.12 : 0.07);
      ctx.beginPath();
      ctx.moveTo(s * 0.45, 0);
      ctx.quadraticCurveTo(s * 0.2 + luff, -s * 1.0 - luff, -s * 0.95, -s * 1.25 - luff * 0.5);
      ctx.quadraticCurveTo(-s * 1.0 + luff * 0.6, -s * 0.6, -s * 0.85, s * 0.05);
      ctx.closePath();
      fillLit(ctx, pal.body, pal.edge, s);
      line(ctx, s * 0.4, -s * 0.08, -s * 0.85, -s * 1.15 - luff * 0.5, pal.edge, lw(s, 0.1));
      line(ctx, -s * 0.25, -s * 0.05, -s * 0.35 + luff * 0.4, -s * 0.85, pal.dim, lw(s, 0.1));
      // Boom along the sail foot and mast knob.
      line(ctx, s * 0.45, 0, -s * 0.9, s * 0.02, TIMBER_DK, lw(s, 0.1));
      ell(ctx, s * 0.45, 0, s * 0.13, s * 0.13);
      fillInk(ctx, TIMBER_DK, s, 0.05);
      // Pilot at the stern.
      head(ctx, -s * 0.62, s * 0.12, s * 0.26, pal, s);
      return true;
    }

    case 'lofter': {
      // Siege: a long-armed throwing engine on a wheeled timber frame.
      groundShadow(ctx, s * 1.2, s * 0.85, s);
      for (const wx of [-s * 0.6, s * 0.3]) {
        wheel(ctx, wx, -s * 0.72, s * 0.46, s * 0.2, s);
        wheel(ctx, wx, s * 0.72, s * 0.46, s * 0.2, s);
      }
      // Frame rails painted with team-colour panels.
      rrect(ctx, -s * 0.95, -s * 0.6, s * 1.55, s * 0.36, s * 0.08);
      fillInk(ctx, pal.body, s, 0.07);
      rrect(ctx, -s * 0.95, s * 0.24, s * 1.55, s * 0.36, s * 0.08);
      fillInk(ctx, pal.body, s, 0.07);
      line(ctx, -s * 0.9, -s * 0.52, s * 0.55, -s * 0.52, pal.edge, lw(s, 0.07));
      // Cross beams.
      line(ctx, -s * 0.8, -s * 0.5, -s * 0.8, s * 0.5, TIMBER, lw(s, 0.14));
      line(ctx, s * 0.45, -s * 0.5, s * 0.45, s * 0.5, TIMBER, lw(s, 0.14));
      // Counterweight box at the rear, team dim with rope bands.
      rrect(ctx, -s * 1.15, -s * 0.3, s * 0.5, s * 0.6, s * 0.08);
      fillInk(ctx, pal.dim, s);
      line(ctx, -s * 0.9, -s * 0.3, -s * 0.9, s * 0.3, ROPE, lw(s, 0.07));
      // Long throwing arm reaching far forward.
      // On a throw the arm whips up and over: foreshortened toward the
      // pivot, then springs back out empty.
      const sw = RECOIL > 0 ? Math.sin(RECOIL * Math.PI) : 0;
      ctx.save();
      ctx.translate(-s * 0.15, 0);
      ctx.scale(1 - sw * 0.55, 1);
      ctx.translate(s * 0.15, 0);
      line(ctx, -s * 0.85, 0, s * 1.45, 0, TIMBER_DK, lw(s, 0.26));
      line(ctx, -s * 0.8, s * LY * 0.06, s * 1.4, s * LY * 0.06, TIMBER_LIT, lw(s, 0.09));
      // Axle pivot.
      ell(ctx, -s * 0.15, 0, s * 0.16, s * 0.16);
      fillInk(ctx, IRON, s, 0.05);
      // Sling cup with a stone at the tip.
      ell(ctx, s * 1.5, 0, s * 0.24, s * 0.24);
      fillInk(ctx, CANVAS_SH, s, 0.07);
      if (RECOIL < 0.15) {
        ell(ctx, s * 1.48, -s * 0.03, s * 0.13, s * 0.13);
        ctx.fillStyle = IRON_LIT;
        ctx.fill();
      }
      ctx.restore();
      dust(ctx, -s * 1.2, 0, s);
      return true;
    }

    case 'tinker': {
      // Support: a hunched mender under a domed team-colour tool tent with a lantern.
      groundShadow(ctx, s * 0.95, s * 0.85, s);
      dust(ctx, -s * 0.9, 0, s);
      // Toolbox runners poking out the sides.
      line(ctx, -s * 0.6, -s * 0.85, s * 0.2, -s * 0.85, TIMBER, lw(s, 0.18));
      line(ctx, -s * 0.6, s * 0.85, s * 0.2, s * 0.85, TIMBER, lw(s, 0.18));
      // Dome canopy split into quartered panels: team / canvas alternating.
      const r = s * 0.82;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(-s * 0.15, 0);
        ctx.arc(-s * 0.15, 0, r, (i * Math.PI) / 2 + Math.PI / 4, ((i + 1) * Math.PI) / 2 + Math.PI / 4);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? pal.body : CANVAS;
        ctx.fill();
      }
      ell(ctx, -s * 0.15, 0, r, r);
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw(s, 0.09);
      ctx.stroke();
      bevel(ctx, lw(s, 0.09), '#ffffff', '#000000', 0.35, 0.35);
      sheen(ctx, -s * 0.15, 0, r, r, '#ffffff', 0.22);
      // Peak knot.
      ell(ctx, -s * 0.15, 0, s * 0.17, s * 0.17);
      fillInk(ctx, TIMBER_DK, s, 0.05);
      // Crane arm with a wrench head reaching forward.
      // The wrench taps away while it works.
      const tap = RECOIL > 0 ? Math.sin(RECOIL * Math.PI) * s * 0.18 : wave(5) * s * 0.03;
      line(ctx, -s * 0.15, 0, s * 0.95 + tap, -s * 0.35, TIMBER_LIT, lw(s, 0.13));
      ell(ctx, s * 1.0 + tap, -s * 0.38, s * 0.17, s * 0.17);
      fillInk(ctx, IRON_LIT, s, 0.06);
      // Hanging lantern in team glow.
      // Lantern swings a little and its flame flickers.
      const sway = wave(2.2) * s * 0.05;
      ctx.translate(sway, 0);
      ell(ctx, s * 0.75, s * 0.45, s * (0.36 + 0.04 * wave(13)), s * (0.36 + 0.04 * wave(13)));
      ctx.fillStyle = pal.glow;
      ctx.globalAlpha = 0.3 + 0.1 * wave(11);
      ctx.fill();
      ctx.globalAlpha = 1;
      ell(ctx, s * 0.75, s * 0.45, s * 0.19, s * 0.19);
      fillInk(ctx, pal.glow, s, 0.06);
      ell(ctx, s * 0.72, s * 0.42, s * 0.08, s * 0.08);
      ctx.fillStyle = '#fffbe8';
      ctx.fill();
      ctx.translate(-sway, 0);
      return true;
    }

    case 'braceback': {
      // Heavy walker: a humped hide beast-machine on six thick jointed legs,
      // carrying a square team-colour howdah and a bolt-thrower.
      groundShadow(ctx, s * 1.3, s * 1.2, s);
      dust(ctx, -s * 1.2, 0, s * 1.2);
      const legW = lw(s, 0.26);
      // Alternating tripod gait: legs 0, 3, 4 swing while 1, 2, 5 plant.
      const gait = MOVING ? Math.sin(stride(6)) * s * 0.22 : 0;
      let li = 0;
      for (const lx0 of [-s * 0.65, -s * 0.05, s * 0.55]) {
        for (const sy of [-1, 1]) {
          const lx = lx0 + (li++ % 3 === 0 || li === 5 ? gait : -gait);
          const kx = lx + s * 0.2;
          const ky = sy * s * 1.05;
          line(ctx, lx, sy * s * 0.5, kx, ky, TIMBER_DK, legW);
          line(ctx, kx, ky, lx - s * 0.12, sy * s * 1.3, TIMBER_DK, legW * 0.85);
          line(ctx, lx + s * 0.02, sy * s * 0.55, kx, ky - sy * s * 0.05, TIMBER_LIT, lw(s, 0.08));
          ell(ctx, lx - s * 0.12, sy * s * 1.3, s * 0.13, s * 0.11);
          ctx.fillStyle = IRON;
          ctx.fill();
        }
      }
      // Humped hide hull.
      // Hull sways with the gait.
      const sway = MOVING ? Math.sin(stride(6)) * s * 0.04 : wave(1.2) * s * 0.015;
      ctx.translate(0, sway);
      ell(ctx, -s * 0.05, 0, s * 1.08, s * 0.86);
      fillInk(ctx, HIDE, s, 0.1);
      sheen(ctx, -s * 0.05, 0, s * 1.08, s * 0.86, HIDE_LIT, 0.7);
      // Rope girth straps.
      line(ctx, -s * 0.75, -s * 0.62, -s * 0.75, s * 0.62, ROPE, lw(s, 0.08));
      line(ctx, s * 0.5, -s * 0.66, s * 0.5, s * 0.66, ROPE, lw(s, 0.08));
      // Square howdah: team-colour painted walls, canvas roof centre.
      rrect(ctx, -s * 0.72, -s * 0.68, s * 1.22, s * 1.36, s * 0.1);
      fillLit(ctx, pal.body, pal.edge, s, 0.09);
      rrect(ctx, -s * 0.3, -s * 0.24, s * 0.4, s * 0.48, s * 0.06);
      fillInk(ctx, CANVAS, s, 0.06);
      line(ctx, -s * 0.72, 0, -s * 0.3, 0, pal.dim, lw(s, 0.08));
      line(ctx, -s * 0.55, -s * 0.52, s * 0.35, -s * 0.52, pal.edge, lw(s, 0.07));
      line(ctx, -s * 0.55, s * 0.52, s * 0.35, s * 0.52, pal.dim, lw(s, 0.07));
      // Bolt-thrower forward with iron tip and bow arms.
      // Bolt flies (it vanishes and the bow snaps flat) on each shot.
      const loaded = RECOIL < 0.2;
      line(ctx, s * 0.4, 0, s * 1.55, 0, TIMBER_LIT, lw(s, 0.17));
      if (loaded) line(ctx, s * 1.3, 0, s * 1.62, 0, IRON_LIT, lw(s, 0.22));
      const draw = loaded ? s * 0.35 : s * 0.05 + RECOIL * s * 0.1;
      ctx.beginPath();
      ctx.moveTo(s * 0.7, -s * 0.5);
      ctx.quadraticCurveTo(s * 0.7 + draw, 0, s * 0.7, s * 0.5);
      ctx.strokeStyle = TIMBER_DK;
      ctx.lineWidth = lw(s, 0.11);
      ctx.stroke();
      ctx.translate(0, -sway);
      return true;
    }

    case 'kite': {
      // Air: a hide-and-spar kite glider with team-colour wings, shadow far below.
      const wing = (): void => {
        ctx.beginPath();
        ctx.moveTo(s * 1.15, 0);
        ctx.lineTo(-s * 0.35, -s * 1.25);
        ctx.lineTo(-s * 0.75, -s * 1.05);
        ctx.lineTo(-s * 0.4, 0);
        ctx.lineTo(-s * 0.75, s * 1.05);
        ctx.lineTo(-s * 0.35, s * 1.25);
        ctx.closePath();
      };
      // Shadow cast down-right in world space, whatever the heading; it
      // drifts with the glider's gentle rise and fall on the thermals.
      const bob = wave(1.9);
      const [ox, oy] = worldOffset(s * (0.55 + bob * 0.06), s * (0.95 + bob * 0.1));
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(0.8, 0.8);
      wing();
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.fill();
      ctx.restore();
      // Wings, flexing slightly with the bob.
      ctx.save();
      ctx.scale(1, 1 + bob * 0.04);
      wing();
      fillLit(ctx, pal.body, pal.edge, s);
      // Canvas centre panel and darker trailing patches.
      ctx.beginPath();
      ctx.moveTo(s * 0.9, 0);
      ctx.lineTo(-s * 0.2, -s * 0.5);
      ctx.lineTo(-s * 0.4, 0);
      ctx.lineTo(-s * 0.2, s * 0.5);
      ctx.closePath();
      fillInk(ctx, CANVAS, s, 0.06);
      ctx.beginPath();
      ctx.moveTo(-s * 0.35, s * 1.25);
      ctx.lineTo(-s * 0.75, s * 1.05);
      ctx.lineTo(-s * 0.55, s * 0.55);
      ctx.closePath();
      ctx.fillStyle = pal.dim;
      ctx.fill();
      // Spars.
      line(ctx, s * 1.1, 0, -s * 0.36, -s * 1.18, TIMBER_DK, lw(s, 0.1));
      line(ctx, s * 1.1, 0, -s * 0.36, s * 1.18, TIMBER_DK, lw(s, 0.1));
      line(ctx, s * 1.15, 0, -s * 0.9, 0, TIMBER_DK, lw(s, 0.11));
      line(ctx, s * 0.9, -s * 0.12, -s * 0.2, -s * 0.85, pal.edge, lw(s, 0.07));
      // Tail streamer.
      const fl = wave(9) * s * 0.18;
      ctx.beginPath();
      ctx.moveTo(-s * 0.9, 0);
      ctx.bezierCurveTo(-s * 1.1, -s * 0.2 + fl, -s * 1.3, s * 0.15 - fl, -s * 1.6, fl * 0.6);
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = lw(s, 0.14);
      ctx.stroke();
      // Pilot.
      head(ctx, s * 0.15, 0, s * 0.27, pal, s);
      ctx.restore();
      return true;
    }

    default:
      return false;
  }
}
