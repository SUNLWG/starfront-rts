import type { ShapeId } from '../../sim/defs';
import type { PlayerPalette } from '../../sim/colors';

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
  return Math.max(0.75, s * k);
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
  ell(ctx, x - r * 0.25, y - r * 0.3, r * 0.35, r * 0.3);
  ctx.fillStyle = pal.edge;
  ctx.globalAlpha = 0.6;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/** Top-down wheel: a dark tyre slab with a lit rim edge. */
function wheel(ctx: Ctx, x: number, y: number, len: number, wid: number, s: number): void {
  rrect(ctx, x - len / 2, y - wid / 2, len, wid, wid * 0.4);
  fillInk(ctx, TIMBER_DK, s, 0.06);
  line(ctx, x - len * 0.4, y - wid * 0.15, x + len * 0.4, y - wid * 0.15, TIMBER_LIT, lw(s, 0.06));
}

/** Small shadow pool beneath grounded units, to seat them on the terrain. */
function groundShadow(ctx: Ctx, rx: number, ry: number, s: number): void {
  ell(ctx, s * 0.12, s * 0.14, rx, ry);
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
      // Pick haft and head forward-right.
      line(ctx, s * 0.1, s * 0.35, s * 0.95, s * 0.55, TIMBER_LIT, lw(s, 0.14));
      line(ctx, s * 0.85, s * 0.2, s * 1.0, s * 0.85, IRON_LIT, lw(s, 0.16));
      // Pack frame behind (timber rails) with lashed canvas bundle.
      rrect(ctx, -s * 1.0, -s * 0.72, s * 0.85, s * 1.44, s * 0.2);
      fillInk(ctx, CANVAS, s);
      rrect(ctx, -s * 0.95, -s * 0.72, s * 0.3, s * 1.44, s * 0.15);
      ctx.fillStyle = CANVAS_SH;
      ctx.fill();
      line(ctx, -s * 0.9, -s * 0.5, -s * 0.25, s * 0.5, ROPE, lw(s, 0.1));
      line(ctx, -s * 0.9, s * 0.5, -s * 0.25, -s * 0.5, ROPE, lw(s, 0.1));
      // Body: team cloak (broad shoulders).
      ell(ctx, s * 0.1, 0, s * 0.55, s * 0.78);
      fillInk(ctx, pal.body, s);
      ell(ctx, -s * 0.02, -s * 0.3, s * 0.3, s * 0.22);
      ctx.fillStyle = pal.edge;
      ctx.globalAlpha = 0.45;
      ctx.fill();
      ctx.globalAlpha = 1;
      head(ctx, s * 0.25, 0, s * 0.34, pal, s);
      return true;
    }

    case 'drifter': {
      // Line infantry: a lancer riding a long-necked strider.
      groundShadow(ctx, s * 1.15, s * 0.6, s);
      // Mount: long hide body, neck and head forward.
      ell(ctx, -s * 0.15, 0, s * 0.95, s * 0.5);
      fillInk(ctx, HIDE, s);
      ell(ctx, s * 0.75, 0, s * 0.32, s * 0.24);
      fillInk(ctx, HIDE, s, 0.07);
      ell(ctx, -s * 0.3, -s * 0.22, s * 0.6, s * 0.14);
      ctx.fillStyle = HIDE_LIT;
      ctx.fill();
      // Tail tuft.
      line(ctx, -s * 1.05, 0, -s * 1.35, s * 0.12, TIMBER_DK, lw(s, 0.14));
      // Saddle blanket in team colour draping both flanks.
      rrect(ctx, -s * 0.7, -s * 0.66, s * 0.95, s * 1.32, s * 0.16);
      fillInk(ctx, pal.body, s);
      line(ctx, -s * 0.62, -s * 0.55, -s * 0.62, s * 0.55, pal.edge, lw(s, 0.09));
      line(ctx, s * 0.18, -s * 0.55, s * 0.18, s * 0.55, pal.dim, lw(s, 0.09));
      // Lance: long, held couched across the mount, iron tip well forward.
      line(ctx, -s * 0.7, s * 0.3, s * 1.45, s * 0.3, TIMBER_LIT, lw(s, 0.11));
      line(ctx, s * 1.2, s * 0.3, s * 1.6, s * 0.3, IRON_LIT, lw(s, 0.15));
      // Rider.
      head(ctx, -s * 0.2, 0, s * 0.32, pal, s);
      return true;
    }

    case 'rambler': {
      // Breacher: a wheeled ram wagon under a painted canvas roof.
      groundShadow(ctx, s * 1.15, s * 0.95, s);
      // Wheels.
      for (const wx of [-s * 0.55, s * 0.35]) {
        wheel(ctx, wx, -s * 0.8, s * 0.5, s * 0.22, s);
        wheel(ctx, wx, s * 0.8, s * 0.5, s * 0.22, s);
      }
      // Ram log out the front with an iron cap.
      rrect(ctx, -s * 0.3, -s * 0.2, s * 1.35, s * 0.4, s * 0.12);
      fillInk(ctx, TIMBER, s);
      line(ctx, -s * 0.2, -s * 0.09, s * 0.95, -s * 0.09, TIMBER_LIT, lw(s, 0.07));
      rrect(ctx, s * 0.95, -s * 0.3, s * 0.3, s * 0.6, s * 0.08);
      fillInk(ctx, IRON, s);
      line(ctx, s * 1.02, -s * 0.2, s * 1.02, s * 0.15, IRON_LIT, lw(s, 0.07));
      // Wagon bed.
      rrect(ctx, -s * 0.95, -s * 0.72, s * 1.55, s * 1.44, s * 0.12);
      fillInk(ctx, TIMBER, s);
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
      return true;
    }

    case 'skipper': {
      // Skirmisher: a narrow sand-skiff with a big team-colour sail.
      groundShadow(ctx, s * 1.1, s * 0.6, s);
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
      ctx.beginPath();
      ctx.moveTo(s * 0.45, 0);
      ctx.quadraticCurveTo(s * 0.2, -s * 1.0, -s * 0.95, -s * 1.25);
      ctx.lineTo(-s * 0.85, s * 0.05);
      ctx.closePath();
      fillInk(ctx, pal.body, s);
      line(ctx, s * 0.4, -s * 0.08, -s * 0.85, -s * 1.15, pal.edge, lw(s, 0.1));
      line(ctx, -s * 0.25, -s * 0.05, -s * 0.35, -s * 0.85, pal.dim, lw(s, 0.1));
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
      line(ctx, -s * 0.85, 0, s * 1.45, 0, TIMBER_DK, lw(s, 0.26));
      line(ctx, -s * 0.8, -s * 0.05, s * 1.4, -s * 0.05, TIMBER_LIT, lw(s, 0.09));
      // Axle pivot.
      ell(ctx, -s * 0.15, 0, s * 0.16, s * 0.16);
      fillInk(ctx, IRON, s, 0.05);
      // Sling cup with a stone at the tip.
      ell(ctx, s * 1.5, 0, s * 0.24, s * 0.24);
      fillInk(ctx, CANVAS_SH, s, 0.07);
      ell(ctx, s * 1.48, -s * 0.03, s * 0.13, s * 0.13);
      ctx.fillStyle = IRON_LIT;
      ctx.fill();
      return true;
    }

    case 'tinker': {
      // Support: a hunched mender under a domed team-colour tool tent with a lantern.
      groundShadow(ctx, s * 0.95, s * 0.85, s);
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
      ell(ctx, -s * 0.4, -s * 0.3, s * 0.28, s * 0.2);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fill();
      // Peak knot.
      ell(ctx, -s * 0.15, 0, s * 0.17, s * 0.17);
      fillInk(ctx, TIMBER_DK, s, 0.05);
      // Crane arm with a wrench head reaching forward.
      line(ctx, -s * 0.15, 0, s * 0.95, -s * 0.35, TIMBER_LIT, lw(s, 0.13));
      ell(ctx, s * 1.0, -s * 0.38, s * 0.17, s * 0.17);
      fillInk(ctx, IRON_LIT, s, 0.06);
      // Hanging lantern in team glow.
      ell(ctx, s * 0.75, s * 0.45, s * 0.36, s * 0.36);
      ctx.fillStyle = pal.glow;
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
      ell(ctx, s * 0.75, s * 0.45, s * 0.19, s * 0.19);
      fillInk(ctx, pal.glow, s, 0.06);
      return true;
    }

    case 'braceback': {
      // Heavy walker: a humped hide beast-machine on six thick jointed legs,
      // carrying a square team-colour howdah and a bolt-thrower.
      groundShadow(ctx, s * 1.3, s * 1.2, s);
      const legW = lw(s, 0.26);
      for (const lx of [-s * 0.65, -s * 0.05, s * 0.55]) {
        for (const sy of [-1, 1]) {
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
      ell(ctx, -s * 0.05, 0, s * 1.08, s * 0.86);
      fillInk(ctx, HIDE, s, 0.1);
      ell(ctx, -s * 0.3, -s * 0.38, s * 0.6, s * 0.28);
      ctx.fillStyle = HIDE_LIT;
      ctx.fill();
      // Rope girth straps.
      line(ctx, -s * 0.75, -s * 0.62, -s * 0.75, s * 0.62, ROPE, lw(s, 0.08));
      line(ctx, s * 0.5, -s * 0.66, s * 0.5, s * 0.66, ROPE, lw(s, 0.08));
      // Square howdah: team-colour painted walls, canvas roof centre.
      rrect(ctx, -s * 0.72, -s * 0.68, s * 1.22, s * 1.36, s * 0.1);
      fillInk(ctx, pal.body, s, 0.09);
      rrect(ctx, -s * 0.3, -s * 0.24, s * 0.4, s * 0.48, s * 0.06);
      fillInk(ctx, CANVAS, s, 0.06);
      line(ctx, -s * 0.72, 0, -s * 0.3, 0, pal.dim, lw(s, 0.08));
      line(ctx, -s * 0.55, -s * 0.52, s * 0.35, -s * 0.52, pal.edge, lw(s, 0.07));
      line(ctx, -s * 0.55, s * 0.52, s * 0.35, s * 0.52, pal.dim, lw(s, 0.07));
      // Bolt-thrower forward with iron tip and bow arms.
      line(ctx, s * 0.4, 0, s * 1.55, 0, TIMBER_LIT, lw(s, 0.17));
      line(ctx, s * 1.3, 0, s * 1.62, 0, IRON_LIT, lw(s, 0.22));
      ctx.beginPath();
      ctx.moveTo(s * 0.7, -s * 0.5);
      ctx.quadraticCurveTo(s * 1.05, 0, s * 0.7, s * 0.5);
      ctx.strokeStyle = TIMBER_DK;
      ctx.lineWidth = lw(s, 0.11);
      ctx.stroke();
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
      // Shadow cast down-right in world space, whatever the heading.
      const m = ctx.getTransform();
      const th = Math.atan2(m.b, m.a);
      const wx = s * 0.6;
      const wy = s * 1.0;
      ctx.save();
      ctx.translate(wx * Math.cos(th) + wy * Math.sin(th), -wx * Math.sin(th) + wy * Math.cos(th));
      ctx.scale(0.8, 0.8);
      wing();
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.fill();
      ctx.restore();
      // Wings.
      wing();
      fillInk(ctx, pal.body, s);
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
      ctx.beginPath();
      ctx.moveTo(-s * 0.9, 0);
      ctx.quadraticCurveTo(-s * 1.2, -s * 0.2, -s * 1.45, s * 0.05);
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = lw(s, 0.14);
      ctx.stroke();
      // Pilot.
      head(ctx, s * 0.15, 0, s * 0.27, pal, s);
      return true;
    }

    default:
      return false;
  }
}
