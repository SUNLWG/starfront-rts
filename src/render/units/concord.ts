import type { ShapeId } from '../../sim/defs';
import type { PlayerPalette } from '../../sim/colors';
import { BUSY, LX, LY, PX, RECOIL, MOVING, T, SEED, airShadow, bevel, stride, wave } from './kit';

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
  if (lit) bevel(ctx, lw, lit, '#000', 0.75, 0.38);
}

/** Size of the unit being painted, so small parts can skip the bevel. */
let unitS = 10;

/**
 * A chamfered plate: dark outline plus a world-lit bevel. The bevel costs a
 * clip, so plates too small to show it get a single lit lip line instead.
 */
function plate(ctx: Ctx, x: number, y: number, w: number, h: number, c: number, fill: string, lw: number, lit?: string): void {
  rr(ctx, x, y, w, h, c);
  if (lit && w * h < unitS * unitS * 0.5) {
    finish(ctx, fill, lw);
    // Cheap lip on the lit long edge.
    ctx.strokeStyle = lit;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = lw * 0.8;
    ctx.beginPath();
    if (Math.abs(LY) >= Math.abs(LX)) {
      const yy = LY < 0 ? y + lw * 0.9 : y + h - lw * 0.9;
      ctx.moveTo(x + c, yy);
      ctx.lineTo(x + w - c, yy);
    } else {
      const xx = LX < 0 ? x + lw * 0.9 : x + w - lw * 0.9;
      ctx.moveTo(xx, y + c);
      ctx.lineTo(xx, y + h - c);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }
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
  // Tread bars scroll backward while the hull drives forward.
  const n = Math.max(3, Math.round(w / (h * 0.7)));
  const step = w / n;
  const off = (((-stride(9) * step) % step) + step) % step;
  ctx.strokeStyle = STEEL;
  ctx.lineWidth = Math.max(0.5, step * 0.32);
  ctx.beginPath();
  const x0 = x + h * 0.3;
  const x1 = x + w - h * 0.3;
  for (let i = -1; i <= n; i++) {
    const tx = x + i * step + off;
    if (tx < x0 || tx > x1) continue;
    ctx.moveTo(tx, y + h * 0.12);
    ctx.lineTo(tx, y + h * 0.88);
  }
  ctx.stroke();
  // Lit rail on whichever long side faces the light.
  ctx.strokeStyle = STEEL_LIT;
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = Math.max(0.4, lw * 0.6);
  const ry = LY < 0 ? y + lw * 0.7 : y + h - lw * 0.7;
  ctx.beginPath();
  ctx.moveTo(x + h * 0.3, ry);
  ctx.lineTo(x + w - h * 0.3, ry);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Puff colours by fade step, built once instead of per puff per frame. */
const fades = (rgb: string): string[] =>
  Array.from({ length: 11 }, (_, i) => `rgba(${rgb}, ${(i * 0.038).toFixed(3)})`);
const SMOKE = fades('120, 116, 108');
const DUST = fades('150, 128, 96');

/** Exhaust smoke or dust puffs trailing behind a moving vehicle. */
function exhaust(ctx: Ctx, x: number, y: number, s: number, col = SMOKE): void {
  if (!MOVING) return;
  for (let i = 0; i < 3; i++) {
    const k = (T * 2.2 + SEED + i / 3) % 1;
    ctx.fillStyle = col[Math.round((1 - k) * 10)];
    ctx.beginPath();
    ctx.arc(x - k * s * 0.9, y + Math.sin(i * 2.1 + SEED) * k * s * 0.25, s * (0.1 + k * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Idle turret traverse in radians: a slow look-around, zero when busy. */
function scan(): number {
  if (MOVING || BUSY) return 0;
  const w = Math.sin(T * 0.45 + SEED);
  // Hold at each end of the sweep, so it reads as deliberate, not wobbly.
  return Math.sign(w) * Math.min(1, Math.abs(w) * 1.6) * 0.22;
}

/** Muzzle flash at (x, y), facing +x, scaled by the recoil cue. */
function flash(ctx: Ctx, x: number, y: number, r: number, pal: PlayerPalette): void {
  if (RECOIL < 0.45) return;
  const k = (RECOIL - 0.45) / 0.55;
  ctx.save();
  ctx.globalAlpha = 0.55 + 0.45 * k;
  ctx.fillStyle = pal.glow;
  polyPath(ctx, [[x, y - r * 0.7], [x + r * 2.2 * k + r, y], [x, y + r * 0.7], [x + r * 0.5, y]]);
  ctx.fill();
  ctx.fillStyle = '#fff6d8';
  ctx.beginPath();
  ctx.arc(x + r * 0.35, y, r * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function wheel(ctx: Ctx, x: number, y: number, w: number, h: number, lw: number): void {
  rr(ctx, x - w / 2, y - h / 2, w, h, h * 0.4);
  ctx.fillStyle = STEEL_DEEP;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  // Tyre lugs roll past while driving.
  ctx.strokeStyle = STEEL;
  ctx.lineWidth = Math.max(0.4, w * 0.09);
  const step = w / 3;
  const off = (((-stride(10) * step) % step) + step) % step;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const tx = x - w / 2 + i * step + off;
    if (tx < x - w / 2 + lw || tx > x + w / 2 - lw) continue;
    ctx.moveTo(tx, y - h * 0.32);
    ctx.lineTo(tx, y + h * 0.32);
  }
  ctx.stroke();
  ctx.fillStyle = STEEL_LIT;
  ctx.fillRect(x - w * 0.12, y - h * 0.18, w * 0.24, h * 0.36);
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
  const kick = RECOIL * RECOIL * t * 1.4;
  x0 -= kick * 0.4;
  x1 -= kick;
  plate(ctx, x0, y - t / 2, x1 - x0, t, t * 0.2, STEEL_DARK, lw * 0.8);
  ctx.fillStyle = STEEL_LIT;
  ctx.fillRect(x0, y - t / 2 + lw * 0.6, x1 - x0, Math.max(0.4, t * 0.22));
}

/** Panel seam: a dark groove with a lit lip on the light side. */
function seam(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, lw: number): void {
  ctx.lineWidth = Math.max(0.4, lw * 0.55);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.beginPath();
  ctx.moveTo(x1 - LX * lw * 0.5, y1 - LY * lw * 0.5);
  ctx.lineTo(x2 - LX * lw * 0.5, y2 - LY * lw * 0.5);
  ctx.stroke();
}

function rivets(ctx: Ctx, pts: number[][], r: number): void {
  ctx.fillStyle = STEEL_LIT;
  ctx.beginPath();
  for (const p of pts) {
    ctx.moveTo(p[0] + r, p[1]);
    ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
  }
  ctx.fill();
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
  // Cab light, breathing slowly; hopper rim catches the light.
  ctx.globalAlpha = 0.3 + 0.2 * wave(3);
  dot(ctx, s * 0.38, 0, s * 0.3, pal.glow);
  ctx.globalAlpha = 1;
  dot(ctx, s * 0.38, 0, s * 0.17, pal.glow);
  dot(ctx, s * 0.38 + LX * s * 0.06, LY * s * 0.06, s * 0.07, '#ffffff');
  exhaust(ctx, -s * 0.9, 0, s);
}

function chevron(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Lancer: armoured trooper. Team-coloured carapace, steel pauldrons,
  // brass-visored helm and a long rifle held forward.
  // Boots stride forward and back under the carapace while walking.
  // The leading boot pokes out ahead of the carapace, left then right.
  const g = Math.sin(stride(11)) * (MOVING ? s * 0.5 : 0);
  plate(ctx, -s * 0.05 + g, -s * 0.6, s * 0.46, s * 0.3, s * 0.1, STEEL_DEEP, lw);
  plate(ctx, -s * 0.05 - g, s * 0.3, s * 0.46, s * 0.3, s * 0.1, STEEL_DEEP, lw);
  // Backpack
  plate(ctx, -s * 0.95, -s * 0.42, s * 0.45, s * 0.84, s * 0.12, STEEL_DARK, lw, STEEL_LIT);
  ctx.fillStyle = pal.glow;
  ctx.fillRect(-s * 0.86, -s * 0.2, s * 0.1, s * 0.4);
  // Rifle (under the arm on the right side)
  barrel(ctx, -s * 0.1, s * 1.4, s * 0.34, s * 0.24, lw);
  flash(ctx, s * 1.4, s * 0.34, s * 0.22, pal);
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
  seam(ctx, -s * 0.62, -s * 0.55, s * 0.3, -s * 0.6, lw);
  seam(ctx, -s * 0.62, s * 0.55, s * 0.3, s * 0.6, lw);
  // Pauldrons
  plate(ctx, -s * 0.5, -s * 1.02, s * 0.5, s * 0.34, s * 0.12, STEEL, lw, STEEL_LIT);
  plate(ctx, -s * 0.5, s * 0.68, s * 0.5, s * 0.34, s * 0.12, STEEL, lw, STEEL_LIT);
  // Forearm wrapping the rifle
  plate(ctx, s * 0.2, s * 0.15, s * 0.45, s * 0.35, s * 0.1, STEEL, lw);
  // Helmet
  ctx.beginPath();
  ctx.arc(-s * 0.05, -s * 0.05, s * 0.3, 0, Math.PI * 2);
  finish(ctx, STEEL, lw);
  dot(ctx, -s * 0.05 + LX * s * 0.12, -s * 0.05 + LY * s * 0.12, s * 0.1, STEEL_LIT);
  // Visor
  ctx.fillStyle = BRASS_LIT;
  ctx.fillRect(s * 0.08, -s * 0.22, s * 0.14, s * 0.34);
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillRect(s * 0.1, -s * 0.2, s * 0.05, s * 0.12);
}

function bulk(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Scorcher: squat walker with twin brass fuel tanks and a wide nozzle.
  // Feet plod alternately while walking.
  const g = Math.sin(stride(7)) * (MOVING ? s * 0.28 : 0);
  plate(ctx, -s * 0.35 + g, -s * 1.0, s * 0.8, s * 0.32, s * 0.1, STEEL_DARK, lw, STEEL_LIT);
  plate(ctx, -s * 0.35 - g, s * 0.68, s * 0.8, s * 0.32, s * 0.1, STEEL_DARK, lw, STEEL_LIT);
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
  // Pilot light flickers; it roars out when the weapon fires.
  const fl = s * (0.1 + 0.05 * wave(23) + RECOIL * 0.9);
  ctx.fillStyle = '#ffb54a';
  polyPath(ctx, [[s * 1.06, -s * 0.14 - RECOIL * s * 0.2], [s * 1.06 + fl, 0], [s * 1.06, s * 0.14 + RECOIL * s * 0.2]]);
  ctx.fill();
  if (RECOIL > 0.2) {
    ctx.fillStyle = '#fff1c0';
    polyPath(ctx, [[s * 1.06, -s * 0.07], [s * 1.06 + fl * 0.6, 0], [s * 1.06, s * 0.07]]);
    ctx.fill();
  }
  // Body
  plate(ctx, -s * 0.55, -s * 0.78, s * 1.15, s * 1.56, s * 0.35, pal.body, lw, pal.edge);
  // Hazard band on the front lip
  hazard(ctx, s * 0.3, -s * 0.45, s * 0.18, s * 0.9);
  // Fuel tanks on the back
  for (const ty of [-0.42, 0.42]) {
    ctx.beginPath();
    ctx.ellipse(-s * 0.62, s * ty, s * 0.42, s * 0.3, 0, 0, Math.PI * 2);
    finish(ctx, BRASS, lw);
    ctx.fillStyle = BRASS_LIT;
    ctx.beginPath();
    ctx.ellipse(-s * 0.62 + LX * s * 0.16, s * ty + LY * s * 0.11, s * 0.17, s * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Cockpit hatch
  ctx.beginPath();
  ctx.arc(s * 0.02, 0, s * 0.27, 0, Math.PI * 2);
  finish(ctx, STEEL, lw);
  dot(ctx, s * 0.02 + LX * s * 0.1, LY * s * 0.1, s * 0.09, STEEL_LIT);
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
  ctx.save();
  ctx.rotate(scan() * 0.6);
  // Barrel
  barrel(ctx, s * 0.0, s * 1.6, 0, s * 0.24, lw);
  const kick = RECOIL * RECOIL * s * 0.34;
  plate(ctx, s * 1.42 - kick, -s * 0.2, s * 0.24, s * 0.4, s * 0.06, STEEL_DARK, lw * 0.8);
  flash(ctx, s * 1.66 - kick, 0, s * 0.3, pal);
  exhaust(ctx, -s * 1.2, s * 0.25, s);
  // Turret (team colour)
  plate(ctx, -s * 0.7, -s * 0.48, s * 0.95, s * 0.96, s * 0.28, pal.body, lw, pal.edge);
  // Brass recoil collar
  plate(ctx, s * 0.18, -s * 0.2, s * 0.24, s * 0.4, s * 0.06, BRASS, lw * 0.8, BRASS_LIT);
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 0.5, -s * 0.14, s * 0.4, s * 0.28);
  ctx.restore();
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
  // Rotating beacon: two lamps trading a flash.
  const on = Math.sin(T * 7 + SEED) > 0;
  ctx.globalAlpha = 0.35;
  dot(ctx, -s * 0.78, on ? -s * 0.3 : s * 0.3, s * 0.26, on ? '#ff5a4a' : pal.glow);
  ctx.globalAlpha = 1;
  dot(ctx, -s * 0.78, -s * 0.3, s * 0.11, on ? '#ff7a6a' : '#5a2420');
  dot(ctx, -s * 0.78, s * 0.3, s * 0.11, on ? STEEL_DARK : pal.glow);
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
  seam(ctx, s * 0.35, -s * 0.38, s * 0.35, s * 0.38, lw);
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
  flash(ctx, s * 1.2, 0, s * 0.2, pal);
  exhaust(ctx, -s * 1.15, -s * 0.6, s, DUST);
  exhaust(ctx, -s * 1.15, s * 0.6, s, DUST);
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
  seam(ctx, -s * 0.6, -s * 0.6, -s * 0.6, s * 0.6, lw);
  seam(ctx, s * 0.5, -s * 0.6, s * 0.5, s * 0.6, lw);
  rivets(ctx, [[-s * 0.85, -s * 0.52], [-s * 0.85, s * 0.52], [s * 0.6, -s * 0.52], [s * 0.6, s * 0.52]], s * 0.045);
  // Engine deck grille
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 0.88, -s * 0.4, s * 0.22, s * 0.8);
  // Turret traverses slowly while idle, scanning for targets.
  ctx.save();
  ctx.rotate(scan());
  // Twin cannons
  barrel(ctx, s * 0.2, s * 1.35, -s * 0.15, s * 0.17, lw);
  barrel(ctx, s * 0.2, s * 1.35, s * 0.15, s * 0.17, lw);
  flash(ctx, s * 1.35, -s * 0.15, s * 0.2, pal);
  flash(ctx, s * 1.35, s * 0.15, s * 0.2, pal);
  exhaust(ctx, -s * 1.0, -s * 0.25, s * 1.2);
  // Turret
  plate(ctx, -s * 0.55, -s * 0.45, s * 0.95, s * 0.9, s * 0.25, STEEL, lw, STEEL_LIT);
  ctx.fillStyle = BRASS;
  ctx.fillRect(-s * 0.35, -s * 0.12, s * 0.38, s * 0.24);
  ctx.fillStyle = BRASS_LIT;
  ctx.fillRect(-s * 0.35, -s * 0.12, s * 0.38, s * 0.07);
  // Commander hatch with a team stripe so the owner reads on the turret too.
  ctx.fillStyle = pal.body;
  ctx.fillRect(-s * 0.55 + lw, -s * 0.06, s * 0.16, s * 0.12);
  dot(ctx, -s * 0.38, -s * 0.28, s * 0.08, pal.glow);
  ctx.restore();
}

function kestrel(ctx: Ctx, s: number, pal: PlayerPalette, lw: number): void {
  // Kestrel: twin-fan gunship. Bobs on its fans; the shadow below breathes
  // with the altitude so it reads as airborne.
  const bob = wave(2.6);
  airShadow(ctx, s * 0.85, s * 0.7, s * (0.95 + bob * 0.1));
  ctx.save();
  const hs = 1 + bob * 0.025;
  ctx.scale(hs, hs);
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
    finish(ctx, STEEL, lw);
    dot(ctx, -s * 0.5, s * fy, s * 0.24, STEEL_DEEP);
    // Spinning rotor: a faint disc plus two blades.
    ctx.globalAlpha = 0.25;
    dot(ctx, -s * 0.5, s * fy, s * 0.24, pal.glow);
    ctx.globalAlpha = 0.9;
    const ra = T * 28 * (fy > 0 ? 1 : -1) + SEED;
    const rc = Math.cos(ra) * s * 0.22;
    const rs = Math.sin(ra) * s * 0.22;
    ctx.strokeStyle = '#c9ccd1';
    ctx.lineWidth = Math.max(0.5, lw * 0.9);
    ctx.beginPath();
    ctx.moveTo(-s * 0.5 - rc, s * fy - rs);
    ctx.lineTo(-s * 0.5 + rc, s * fy + rs);
    ctx.stroke();
    ctx.globalAlpha = 1;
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
  ctx.fillRect(s * 0.95 - RECOIL * s * 0.12, -s * 0.06, s * 0.35, s * 0.12);
  // Canopy
  ctx.fillStyle = pal.glow;
  ctx.beginPath();
  ctx.ellipse(s * 0.45, 0, s * 0.25, s * 0.13, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.ellipse(s * 0.45 + LX * s * 0.08, LY * s * 0.05, s * 0.1, s * 0.05, 0, 0, Math.PI * 2);
  ctx.fill();
  // Tail fin
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-s * 1.05, -s * 0.06, s * 0.45, s * 0.12);
  flash(ctx, s * 1.3, 0, s * 0.16, pal);
  ctx.restore();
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
  unitS = s;
  // Never thinner than ~0.9 screen px, so silhouettes hold when zoomed out.
  const lw = Math.max(0.6, s * 0.08, PX * 0.9);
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
