import type { ShapeId } from '../../sim/defs';
import type { PlayerPalette } from '../../sim/colors';

/*
 * Vanguard Concord units: industrial salvage machines. Gunmetal hulls, brass
 * fittings and hazard stripes like their structures, but with a large block
 * of team colour on every hull because units are tiny. Faces +x, origin at the
 * unit centre, light from the top-left.
 */

type Ctx = CanvasRenderingContext2D;

const STEEL = '#4c5158';
const STEEL_LIT = '#6d737b';
const STEEL_DARK = '#30343a';
const STEEL_DEEP = '#1f2226';
const BRASS = '#b08a4a';
const BRASS_LIT = '#d8b373';
const HAZARD = '#d9a520';
const OUTLINE = 'rgba(8, 10, 12, 0.85)';

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w - k, y);
  ctx.lineTo(x + w, y + k);
  ctx.lineTo(x + w, y + h - k);
  ctx.lineTo(x + w - k, y + h);
  ctx.lineTo(x + k, y + h);
  ctx.lineTo(x, y + h - k);
  ctx.lineTo(x, y + k);
  ctx.closePath();
}

function polyPath(ctx: Ctx, pts: number[][]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** Fill the current path, outline it dark, then add a lit top/left lip. */
function finish(ctx: Ctx, fill: string, lw: number, lit?: string): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  if (lit) {
    ctx.save();
    ctx.clip();
    ctx.translate(lw * 0.9, lw * 0.9);
    ctx.lineWidth = lw * 1.2;
    ctx.strokeStyle = lit;
    ctx.globalAlpha = 0.55;
    ctx.stroke();
    ctx.restore();
  }
}

/** A chamfered plate: dark outline plus a lit lip on the top/left. */
function plate(ctx: Ctx, x: number, y: number, w: number, h: number, c: number, fill: string, lw: number, lit?: string): void {
  rr(ctx, x, y, w, h, c);
  finish(ctx, fill, lw, lit);
}

/** A track run along x, with tread bars. */
function track(ctx: Ctx, x: number, y: number, w: number, h: number, lw: number): void {
  rr(ctx, x, y, w, h, h * 0.35);
  ctx.fillStyle = STEEL_DEEP;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.strokeStyle = STEEL;
  ctx.lineWidth = Math.max(0.5, lw * 0.8);
  const n = Math.max(3, Math.round(w / (h * 0.8)));
  ctx.beginPath();
  for (let i = 1; i < n; i++) {
    const tx = x + (w * i) / n;
    ctx.moveTo(tx, y + h * 0.2);
    ctx.lineTo(tx, y + h * 0.8);
  }
  ctx.stroke();
}

function wheel(ctx: Ctx, x: number, y: number, w: number, h: number, lw: number): void {
  rr(ctx, x - w / 2, y - h / 2, w, h, h * 0.4);
  ctx.fillStyle = STEEL_DEEP;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.fillStyle = STEEL;
  ctx.fillRect(x - w * 0.15, y - h * 0.25, w * 0.3, h * 0.5);
}

function dot(ctx: Ctx, x: number, y: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** Black/yellow hazard stripes inside a rectangle. */
function hazard(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = HAZARD;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = STEEL_DEEP;
  const step = Math.max(1.2, Math.min(w, h) * 0.9);
  for (let i = -h; i < w + h; i += step * 2) {
    ctx.beginPath();
    ctx.moveTo(x + i, y + h);
    ctx.lineTo(x + i + step, y + h);
    ctx.lineTo(x + i + step + h, y);
    ctx.lineTo(x + i + h, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** A barrel along +x from x0 to x1, with a muzzle block. */
function barrel(ctx: Ctx, x0: number, x1: number, y: number, t: number, lw: number): void {
  plate(ctx, x0, y - t / 2, x1 - x0, t, t * 0.2, STEEL_DARK, lw * 0.8);
  ctx.fillStyle = STEEL_LIT;
  ctx.fillRect(x0, y - t / 2 + lw * 0.6, x1 - x0, Math.max(0.4, t * 0.22));
}

function drone(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Little tracked salvage crawler: twin tracks, team-coloured cargo hopper,
  // brass grab arms out front.
  track(ctx, -s * 0.85, -s * 0.95, s * 1.5, s * 0.5, lw);
  track(ctx, -s * 0.85, s * 0.45, s * 1.5, s * 0.5, lw);
  // Grab arms
  ctx.strokeStyle = BRASS;
  ctx.lineWidth = s * 0.17;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(s * 0.3, -s * 0.35);
  ctx.lineTo(s * 0.95, -s * 0.4);
  ctx.lineTo(s * 1.1, -s * 0.15);
  ctx.moveTo(s * 0.3, s * 0.35);
  ctx.lineTo(s * 0.95, s * 0.4);
  ctx.lineTo(s * 1.1, s * 0.15);
  ctx.stroke();
  // Chassis
  plate(ctx, -s * 0.75, -s * 0.6, s * 1.4, s * 1.2, s * 0.25, STEEL, lw, STEEL_LIT);
  // Hopper (team colour)
  plate(ctx, -s * 0.85, -s * 0.5, s * 0.95, s * 1.0, s * 0.18, pal.body, lw, pal.edge);
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 0.62, -s * 0.28, s * 0.5, s * 0.56);
  // Cab light
  dot(ctx, s * 0.38, 0, s * 0.17, pal.glow);
}

function chevron(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Lancer: armoured trooper. Team-coloured carapace, steel pauldrons,
  // brass-visored helm and a long rifle held forward.
  // Backpack
  plate(ctx, -s * 0.95, -s * 0.42, s * 0.45, s * 0.84, s * 0.12, STEEL_DARK, lw);
  // Rifle (under the arm on the right side)
  barrel(ctx, -s * 0.1, s * 1.4, s * 0.34, s * 0.24, lw);
  // Carapace
  polyPath(ctx, [
    [-s * 0.7, -s * 0.85],
    [s * 0.2, -s * 0.9],
    [s * 0.62, -s * 0.38],
    [s * 0.62, s * 0.38],
    [s * 0.2, s * 0.9],
    [-s * 0.7, s * 0.85],
  ]);
  finish(ctx, pal.body, lw, pal.edge);
  // Pauldrons
  plate(ctx, -s * 0.5, -s * 1.02, s * 0.5, s * 0.34, s * 0.12, STEEL, lw, STEEL_LIT);
  plate(ctx, -s * 0.5, s * 0.68, s * 0.5, s * 0.34, s * 0.12, STEEL, lw, STEEL_LIT);
  // Forearm wrapping the rifle
  plate(ctx, s * 0.2, s * 0.15, s * 0.45, s * 0.35, s * 0.1, STEEL, lw);
  // Helmet
  ctx.beginPath();
  ctx.arc(-s * 0.05, -s * 0.05, s * 0.3, 0, Math.PI * 2);
  finish(ctx, STEEL, lw, STEEL_LIT);
  // Visor
  ctx.fillStyle = BRASS_LIT;
  ctx.fillRect(s * 0.08, -s * 0.22, s * 0.14, s * 0.34);
}

function bulk(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Scorcher: squat walker with twin brass fuel tanks and a wide nozzle.
  // Feet
  plate(ctx, -s * 0.35, -s * 1.0, s * 0.8, s * 0.32, s * 0.1, STEEL_DARK, lw);
  plate(ctx, -s * 0.35, s * 0.68, s * 0.8, s * 0.32, s * 0.1, STEEL_DARK, lw);
  // Nozzle
  polyPath(ctx, [
    [s * 0.4, -s * 0.18],
    [s * 1.05, -s * 0.32],
    [s * 1.05, s * 0.32],
    [s * 0.4, s * 0.18],
  ]);
  finish(ctx, STEEL_DARK, lw);
  ctx.fillStyle = pal.glow;
  ctx.fillRect(s * 0.98, -s * 0.24, s * 0.12, s * 0.48);
  ctx.fillStyle = '#ffb54a';
  ctx.fillRect(s * 1.06, -s * 0.12, s * 0.1, s * 0.24);
  // Body
  plate(ctx, -s * 0.55, -s * 0.78, s * 1.15, s * 1.56, s * 0.35, pal.body, lw, pal.edge);
  // Hazard band on the front lip
  hazard(ctx, s * 0.3, -s * 0.45, s * 0.18, s * 0.9);
  // Fuel tanks on the back
  for (const ty of [-0.42, 0.42]) {
    ctx.beginPath();
    ctx.ellipse(-s * 0.62, s * ty, s * 0.42, s * 0.3, 0, 0, Math.PI * 2);
    finish(ctx, BRASS, lw, BRASS_LIT);
  }
  // Cockpit hatch
  ctx.beginPath();
  ctx.arc(s * 0.02, 0, s * 0.27, 0, Math.PI * 2);
  finish(ctx, STEEL, lw, STEEL_LIT);
  dot(ctx, s * 0.1, 0, s * 0.09, pal.glow);
}

function mortar(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Warden: tracked siege gun with a very long barrel.
  track(ctx, -s * 0.95, -s * 0.85, s * 1.55, s * 0.38, lw);
  track(ctx, -s * 0.95, s * 0.47, s * 1.55, s * 0.38, lw);
  // Hull
  plate(ctx, -s * 0.9, -s * 0.55, s * 1.4, s * 1.1, s * 0.2, STEEL, lw, STEEL_LIT);
  // Rear stabiliser spade
  plate(ctx, -s * 1.15, -s * 0.35, s * 0.3, s * 0.7, s * 0.08, STEEL_DARK, lw);
  hazard(ctx, -s * 1.12, -s * 0.3, s * 0.14, s * 0.6);
  // Barrel
  barrel(ctx, s * 0.0, s * 1.6, 0, s * 0.24, lw);
  plate(ctx, s * 1.42, -s * 0.2, s * 0.24, s * 0.4, s * 0.06, STEEL_DARK, lw * 0.8);
  // Turret (team colour)
  plate(ctx, -s * 0.7, -s * 0.48, s * 0.95, s * 0.96, s * 0.28, pal.body, lw, pal.edge);
  // Brass recoil collar
  plate(ctx, s * 0.18, -s * 0.2, s * 0.24, s * 0.4, s * 0.06, BRASS, lw * 0.8, BRASS_LIT);
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 0.5, -s * 0.14, s * 0.4, s * 0.28);
}

function medic(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Medic: boxy wheeled ambulance rover with a big cross on the roof.
  for (const wx of [-0.55, 0.55]) {
    wheel(ctx, s * wx, -s * 0.78, s * 0.5, s * 0.3, lw);
    wheel(ctx, s * wx, s * 0.78, s * 0.5, s * 0.3, lw);
  }
  // Body
  plate(ctx, -s * 0.95, -s * 0.72, s * 1.55, s * 1.44, s * 0.22, pal.body, lw, pal.edge);
  // Steel cab
  plate(ctx, s * 0.45, -s * 0.58, s * 0.55, s * 1.16, s * 0.22, STEEL, lw, STEEL_LIT);
  ctx.fillStyle = BRASS_LIT;
  ctx.fillRect(s * 0.7, -s * 0.38, s * 0.16, s * 0.76);
  // Roof cross
  ctx.fillStyle = '#f2f0e8';
  ctx.fillRect(-s * 0.48, -s * 0.15, s * 0.7, s * 0.3);
  ctx.fillRect(-s * 0.28, -s * 0.38, s * 0.3, s * 0.76);
  // Beacon
  dot(ctx, -s * 0.78, 0, s * 0.12, pal.glow);
}

function raider(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Raider: long low dune buggy, big exposed wheels, roll cage, nose gun.
  wheel(ctx, -s * 0.7, -s * 0.72, s * 0.6, s * 0.36, lw);
  wheel(ctx, -s * 0.7, s * 0.72, s * 0.6, s * 0.36, lw);
  wheel(ctx, s * 0.6, -s * 0.62, s * 0.5, s * 0.3, lw);
  wheel(ctx, s * 0.6, s * 0.62, s * 0.5, s * 0.3, lw);
  // Axles
  ctx.strokeStyle = STEEL_DARK;
  ctx.lineWidth = s * 0.12;
  ctx.beginPath();
  ctx.moveTo(-s * 0.7, -s * 0.6);
  ctx.lineTo(-s * 0.7, s * 0.6);
  ctx.moveTo(s * 0.6, -s * 0.5);
  ctx.lineTo(s * 0.6, s * 0.5);
  ctx.stroke();
  // Hull: pointed nose
  polyPath(ctx, [
    [-s * 1.1, -s * 0.42],
    [s * 0.35, -s * 0.4],
    [s * 1.2, -s * 0.12],
    [s * 1.2, s * 0.12],
    [s * 0.35, s * 0.4],
    [-s * 1.1, s * 0.42],
  ]);
  finish(ctx, pal.body, lw, pal.edge);
  // Roll cage
  plate(ctx, -s * 0.55, -s * 0.32, s * 0.6, s * 0.64, s * 0.12, STEEL, lw, STEEL_LIT);
  ctx.fillStyle = STEEL_DEEP;
  ctx.fillRect(-s * 0.4, -s * 0.18, s * 0.3, s * 0.36);
  // Brass exhaust and hood stripe
  ctx.fillStyle = BRASS;
  ctx.fillRect(-s * 1.15, -s * 0.3, s * 0.18, s * 0.18);
  ctx.fillRect(-s * 1.15, s * 0.12, s * 0.18, s * 0.18);
  ctx.fillStyle = pal.dim;
  ctx.fillRect(s * 0.15, -s * 0.07, s * 0.85, s * 0.14);
  dot(ctx, s * 1.05, 0, s * 0.1, pal.glow);
}

function wedge(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Juggernaut: wide, heavy tank with broad tracks and twin cannons.
  track(ctx, -s * 1.0, -s * 1.0, s * 1.95, s * 0.48, lw);
  track(ctx, -s * 1.0, s * 0.52, s * 1.95, s * 0.48, lw);
  // Hull with a sloped glacis
  polyPath(ctx, [
    [-s * 0.95, -s * 0.62],
    [s * 0.62, -s * 0.62],
    [s * 0.95, -s * 0.35],
    [s * 0.95, s * 0.35],
    [s * 0.62, s * 0.62],
    [-s * 0.95, s * 0.62],
  ]);
  finish(ctx, pal.body, lw, pal.edge);
  hazard(ctx, s * 0.66, -s * 0.3, s * 0.16, s * 0.6);
  // Engine deck grille
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 0.88, -s * 0.4, s * 0.22, s * 0.8);
  // Twin cannons
  barrel(ctx, s * 0.2, s * 1.35, -s * 0.15, s * 0.17, lw);
  barrel(ctx, s * 0.2, s * 1.35, s * 0.15, s * 0.17, lw);
  // Turret
  plate(ctx, -s * 0.55, -s * 0.45, s * 0.95, s * 0.9, s * 0.25, STEEL, lw, STEEL_LIT);
  ctx.fillStyle = BRASS;
  ctx.fillRect(-s * 0.35, -s * 0.12, s * 0.38, s * 0.24);
  dot(ctx, -s * 0.38, -s * 0.28, s * 0.08, pal.glow);
}

function kestrel(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Kestrel: twin-fan gunship. Shadow offset below to read as airborne.
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = '#000';
  // Offset the shadow down-right in world space, whatever the heading.
  const m = ctx.getTransform();
  const ang = Math.atan2(m.b, m.a);
  const wx = s * 0.45;
  const wy = s * 0.75;
  const ox = wx * Math.cos(-ang) - wy * Math.sin(-ang);
  const oy = wx * Math.sin(-ang) + wy * Math.cos(-ang);
  ctx.beginPath();
  ctx.ellipse(ox - s * 0.2, oy, s * 0.85, s * 0.85, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Wings (team colour)
  polyPath(ctx, [
    [s * 0.35, -s * 0.18],
    [-s * 0.35, -s * 1.1],
    [-s * 0.75, -s * 1.1],
    [-s * 0.6, -s * 0.15],
    [-s * 0.6, s * 0.15],
    [-s * 0.75, s * 1.1],
    [-s * 0.35, s * 1.1],
    [s * 0.35, s * 0.18],
  ]);
  finish(ctx, pal.body, lw, pal.edge);
  // Ducted fans at the wing tips
  for (const fy of [-0.85, 0.85]) {
    ctx.beginPath();
    ctx.arc(-s * 0.5, s * fy, s * 0.33, 0, Math.PI * 2);
    finish(ctx, STEEL, lw, STEEL_LIT);
    dot(ctx, -s * 0.5, s * fy, s * 0.22, STEEL_DEEP);
    ctx.strokeStyle = pal.glow;
    ctx.lineWidth = Math.max(0.5, lw * 0.8);
    ctx.beginPath();
    ctx.moveTo(-s * 0.68, s * fy);
    ctx.lineTo(-s * 0.32, s * fy);
    ctx.stroke();
  }
  // Fuselage
  polyPath(ctx, [
    [-s * 1.05, -s * 0.18],
    [s * 0.6, -s * 0.28],
    [s * 1.15, 0],
    [s * 0.6, s * 0.28],
    [-s * 1.05, s * 0.18],
  ]);
  finish(ctx, STEEL, lw, STEEL_LIT);
  // Chin gun
  ctx.fillStyle = BRASS;
  ctx.fillRect(s * 0.95, -s * 0.06, s * 0.35, s * 0.12);
  // Canopy
  ctx.fillStyle = pal.glow;
  ctx.beginPath();
  ctx.ellipse(s * 0.45, 0, s * 0.25, s * 0.13, 0, 0, Math.PI * 2);
  ctx.fill();
  // Tail fin
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 1.05, -s * 0.06, s * 0.45, s * 0.12);
}

/**
 * Paints one Concord unit facing +x, centred on the origin. Returns false for
 * shapes this faction does not own, so the caller can fall back.
 */
export function paintConcordUnit(
  ctx: CanvasRenderingContext2D,
  shape: ShapeId,
  size: number,
  pal: PlayerPalette,
): boolean {
  const s = size;
  const lw = Math.max(0.6, s * 0.08);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  let ok = true;
  switch (shape) {
    case 'drone':
      drone(ctx, s, pal, lw);
      break;
    case 'chevron':
      chevron(ctx, s, pal, lw);
      break;
    case 'bulk':
      bulk(ctx, s, pal, lw);
      break;
    case 'mortar':
      mortar(ctx, s, pal, lw);
      break;
    case 'medic':
      medic(ctx, s, pal, lw);
      break;
    case 'raider':
      raider(ctx, s, pal, lw);
      break;
    case 'wedge':
      wedge(ctx, s, pal, lw);
      break;
    case 'kestrel':
      kestrel(ctx, s, pal, lw);
      break;
    default:
      ok = false;
  }
  ctx.restore();
  return ok;
}
