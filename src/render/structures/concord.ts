import { poly } from './common';
import type { Ctx, StructureArgs } from './common';

/*
 * Vanguard Concord: industrial salvagers. Weathered gunmetal hulls, riveted
 * seams, hazard stripes and brass fittings; team colour only as bands,
 * banners and lights. Light comes from the top-left.
 */

const STEEL = '#4c5158';
const STEEL_LIT = '#6d737b';
const STEEL_DARK = '#30343a';
const STEEL_DEEP = '#24272c';
const STEEL_MID = '#3c4148';
const BRASS = '#b08a4a';
const BRASS_LIT = '#d8b373';
const SODIUM = '#ffb54a';
const HAZARD = '#d9a520';
const RIVET = '#8a9098';

/** A chamfered plate with a lit top/left edge and a shadowed bottom/right edge. */
function plate(ctx: Ctx, x: number, y: number, w: number, h: number, c: number, lw: number, fill = STEEL): void {
  const pts = [
    [x + c, y],
    [x + w - c, y],
    [x + w, y + c],
    [x + w, y + h - c],
    [x + w - c, y + h],
    [x + c, y + h],
    [x, y + h - c],
    [x, y + c],
  ];
  ctx.fillStyle = fill;
  poly(ctx, pts);
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  // Shadow edge: bottom/right.
  ctx.strokeStyle = STEEL_DARK;
  ctx.beginPath();
  ctx.moveTo(x + w - c, y + lw * 0.5);
  ctx.lineTo(x + w - lw * 0.5, y + c);
  ctx.lineTo(x + w - lw * 0.5, y + h - c);
  ctx.lineTo(x + w - c, y + h - lw * 0.5);
  ctx.lineTo(x + c, y + h - lw * 0.5);
  ctx.stroke();
  // Lit edge: top/left.
  ctx.strokeStyle = STEEL_LIT;
  ctx.beginPath();
  ctx.moveTo(x + lw * 0.5, y + h - c);
  ctx.lineTo(x + lw * 0.5, y + c);
  ctx.lineTo(x + c, y + lw * 0.5);
  ctx.lineTo(x + w - c, y + lw * 0.5);
  ctx.stroke();
  // Dark outline so the hull reads against the floor.
  ctx.strokeStyle = 'rgba(10, 12, 15, 0.7)';
  ctx.lineWidth = Math.max(0.75, lw * 0.6);
  poly(ctx, pts);
  ctx.stroke();
}

function rivet(ctx: Ctx, x: number, y: number, r: number): void {
  ctx.fillStyle = STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(x + r * 0.35, y + r * 0.35, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = RIVET;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** A recessed seam line: dark groove with a lit lip below/right of it. */
function seam(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, lw: number): void {
  ctx.lineWidth = lw;
  ctx.strokeStyle = STEEL_DARK;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(140, 148, 158, 0.35)';
  ctx.beginPath();
  ctx.moveTo(x1 + lw, y1 + lw);
  ctx.lineTo(x2 + lw, y2 + lw);
  ctx.stroke();
}

/** Yellow/black diagonal hazard stripes filling a rect. */
function hazard(ctx: Ctx, x: number, y: number, w: number, h: number, step: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = HAZARD;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#1d1e20';
  const span = w + h;
  for (let i = -h; i < span; i += step * 2) {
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

/** Small glowing light with a soft halo. */
function lamp(ctx: Ctx, x: number, y: number, r: number, color: string, alpha = 1): void {
  ctx.save();
  ctx.globalAlpha = 0.35 * alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r * 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function paintConcord(ctx: Ctx, a: StructureArgs): void {
  ctx.save();
  ctx.lineJoin = 'round';
  switch (a.look) {
    case 'hq':
      paintDepot(ctx, a);
      break;
    case 'supply':
      paintHabitat(ctx, a);
      break;
    case 'military':
      paintForge(ctx, a);
      break;
    case 'tech':
      paintArsenal(ctx, a);
      break;
    case 'defence':
      paintBulwark(ctx, a);
      break;
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ Depot */

function paintDepot(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const hw = a.w / 2;
  const hh = a.h / 2;
  const lw = Math.max(1, s * 0.022);
  const pal = a.pal;

  // Main command block.
  plate(ctx, -hw, -hh, a.w, a.h, s * 0.1, lw * 1.6);
  // Raised inner roof deck.
  const dx = -hw + s * 0.07;
  const dy = -hh + s * 0.07;
  const dw = a.w * 0.72;
  const dh = a.h * 0.7;
  plate(ctx, dx, dy, dw, dh, s * 0.06, lw * 1.3, '#555a62');

  // Team stripe bands along the top and left roof edges.
  ctx.fillStyle = pal.body;
  ctx.fillRect(-hw + s * 0.14, -hh + s * 0.02, a.w * 0.6, s * 0.042);
  ctx.fillRect(-hw + s * 0.02, -hh + s * 0.14, s * 0.042, a.h * 0.46);
  ctx.fillStyle = pal.dim;
  ctx.fillRect(-hw + s * 0.14, -hh + s * 0.062, a.w * 0.6, s * 0.01);

  // Panel seams on the deck.
  seam(ctx, dx + dw * 0.5, dy + s * 0.03, dx + dw * 0.5, dy + dh * 0.13, lw * 0.8);
  seam(ctx, dx + s * 0.03, dy + dh * 0.5, dx + dw * 0.12, dy + dh * 0.5, lw * 0.8);

  // Landing pad: raised disc in the middle of the deck.
  const px = dx + dw * 0.5;
  const py = dy + dh * 0.5;
  const pr = s * 0.24;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
  ctx.beginPath();
  ctx.arc(px + s * 0.025, py + s * 0.03, pr, 0, Math.PI * 2);
  ctx.fill();
  const g = ctx.createRadialGradient(px - pr * 0.4, py - pr * 0.4, pr * 0.1, px, py, pr);
  g.addColorStop(0, '#4a4f56');
  g.addColorStop(1, '#33373d');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(px, py, pr, 0, Math.PI * 2);
  ctx.fill();
  // Brass rim + lit arc.
  ctx.lineWidth = lw * 1.4;
  ctx.strokeStyle = BRASS;
  ctx.stroke();
  ctx.strokeStyle = BRASS_LIT;
  ctx.beginPath();
  ctx.arc(px, py, pr, Math.PI * 0.95, Math.PI * 1.55);
  ctx.stroke();
  // Inner marking ring.
  ctx.lineWidth = lw;
  ctx.strokeStyle = 'rgba(230, 215, 170, 0.55)';
  ctx.beginPath();
  ctx.arc(px, py, pr * 0.74, 0, Math.PI * 2);
  ctx.stroke();
  // H marking.
  ctx.fillStyle = '#e6d6a8';
  const hs = pr * 0.42;
  const bar = pr * 0.13;
  ctx.fillRect(px - hs, py - hs, bar, hs * 2);
  ctx.fillRect(px + hs - bar, py - hs, bar, hs * 2);
  ctx.fillRect(px - hs, py - bar * 0.5, hs * 2, bar);
  // Team landing lights around the rim.
  for (let i = 0; i < 4; i++) {
    const ang = Math.PI * 0.25 + (i * Math.PI) / 2;
    const on = 0.55 + 0.45 * Math.max(0, Math.sin(a.phase * 3 - i * 1.4));
    lamp(ctx, px + Math.cos(ang) * pr * 0.87, py + Math.sin(ang) * pr * 0.87, s * 0.018, pal.glow, on);
  }

  // Sodium window slits along the left of the deck.
  ctx.fillStyle = SODIUM;
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(dx + s * 0.05, dy + dh * 0.62 + i * s * 0.05, s * 0.08, s * 0.022);
  }

  // Crane rail along the right side.
  const rx = hw - s * 0.12;
  ctx.fillStyle = STEEL_DARK;
  ctx.fillRect(rx - s * 0.06, -hh + s * 0.08, s * 0.12, a.h - s * 0.16);
  ctx.strokeStyle = '#7b8088';
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.moveTo(rx - s * 0.045, -hh + s * 0.09);
  ctx.lineTo(rx - s * 0.045, hh - s * 0.09);
  ctx.moveTo(rx + s * 0.045, -hh + s * 0.09);
  ctx.lineTo(rx + s * 0.045, hh - s * 0.09);
  ctx.stroke();

  // Crane: tower on the rail, boom swinging over the deck.
  const cx = rx;
  const cy = hh - s * 0.36;
  const boomLen = s * 0.5;
  const boomAng = -Math.PI * 0.5 - 0.1 + Math.sin(a.phase * 0.4) * 0.04;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(boomAng);
  // Boom shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillRect(s * 0.02, -s * 0.03 + s * 0.035, boomLen, s * 0.06);
  // Truss boom in hazard paint.
  hazard(ctx, 0, -s * 0.03, boomLen, s * 0.06, s * 0.035);
  ctx.strokeStyle = '#1d1e20';
  ctx.lineWidth = Math.max(0.75, lw * 0.7);
  ctx.strokeRect(0, -s * 0.03, boomLen, s * 0.06);
  // Hook block.
  ctx.fillStyle = STEEL_DEEP;
  ctx.fillRect(boomLen - s * 0.05, -s * 0.045, s * 0.06, s * 0.09);
  ctx.restore();
  // Crane cab / turntable.
  ctx.fillStyle = STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(cx + s * 0.015, cy + s * 0.02, s * 0.075, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BRASS_LIT;
  ctx.beginPath();
  ctx.arc(cx - s * 0.015, cy - s * 0.015, s * 0.035, 0, Math.PI * 2);
  ctx.fill();
  // Counterweight block with team banner.
  ctx.fillStyle = STEEL_MID;
  ctx.fillRect(cx - s * 0.06, cy + s * 0.07, s * 0.12, s * 0.07);
  ctx.fillStyle = pal.body;
  ctx.fillRect(cx - s * 0.06, cy + s * 0.09, s * 0.12, s * 0.025);

  // Loading bay doors on the bottom edge.
  const by = hh - s * 0.2;
  for (let i = 0; i < 2; i++) {
    const bx = -hw + s * 0.14 + i * s * 0.3;
    const bw = s * 0.24;
    const bh = s * 0.16;
    ctx.fillStyle = STEEL_DEEP;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = '#3a3e45';
    ctx.fillRect(bx + lw, by + lw, bw - lw * 2, bh * 0.7);
    ctx.strokeStyle = '#555a62';
    ctx.lineWidth = Math.max(0.75, lw * 0.6);
    ctx.beginPath();
    for (let k = 1; k < 4; k++) {
      const yy = by + lw + (bh * 0.7 * k) / 4;
      ctx.moveTo(bx + lw * 1.5, yy);
      ctx.lineTo(bx + bw - lw * 1.5, yy);
    }
    ctx.stroke();
    hazard(ctx, bx, by + bh * 0.76, bw, bh * 0.2, s * 0.025);
    lamp(ctx, bx + bw * 0.5, by - s * 0.02, s * 0.014, SODIUM, 0.9);
  }

  // Rivets at the hull corners.
  const rr = Math.max(0.8, s * 0.014);
  rivet(ctx, -hw + s * 0.06, hh - s * 0.06, rr);
  rivet(ctx, hw - s * 0.24, hh - s * 0.06, rr);
  rivet(ctx, hw - s * 0.24, -hh + s * 0.06, rr);
}

/* ---------------------------------------------------------------- Habitat */

function tank(ctx: Ctx, x: number, y: number, r: number, lw: number, a: StructureArgs, lit: number): void {
  // Contact shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.arc(x + r * 0.12, y + r * 0.16, r, 0, Math.PI * 2);
  ctx.fill();
  // Shaded drum.
  const g = ctx.createRadialGradient(x - r * 0.45, y - r * 0.45, r * 0.1, x, y, r * 1.05);
  g.addColorStop(0, '#7d838b');
  g.addColorStop(0.55, STEEL);
  g.addColorStop(1, '#2b2f34');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = Math.max(0.75, lw * 0.6);
  ctx.strokeStyle = 'rgba(10, 12, 15, 0.75)';
  ctx.stroke();
  // Team band around the shoulder.
  ctx.lineWidth = r * 0.17;
  ctx.strokeStyle = a.pal.body;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.6, r * 0.05);
  ctx.strokeStyle = a.pal.edge;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.8, Math.PI * 1.0, Math.PI * 1.5);
  ctx.stroke();
  // Top cap: recessed disc with a lit lower-right rim (it's a dish, lit inside).
  ctx.fillStyle = STEEL_MID;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = Math.max(0.75, lw * 0.8);
  ctx.strokeStyle = STEEL_DARK;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.55, Math.PI * 0.9, Math.PI * 1.6);
  ctx.stroke();
  ctx.strokeStyle = STEEL_LIT;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.55, -Math.PI * 0.1, Math.PI * 0.6);
  ctx.stroke();
  // Brass hatch.
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(x - r * 0.05, y - r * 0.05, r * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BRASS_LIT;
  ctx.beginPath();
  ctx.arc(x - r * 0.1, y - r * 0.1, r * 0.08, 0, Math.PI * 2);
  ctx.fill();
  // Status light.
  lamp(ctx, x + r * 0.3, y + r * 0.3, Math.max(0.8, r * 0.07), a.pal.glow, lit);
}

function paintHabitat(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const lw = Math.max(1, s * 0.04);
  const A = [-0.22 * s, -0.19 * s, 0.25 * s];
  const B = [0.25 * s, -0.15 * s, 0.21 * s];
  const C = [0.05 * s, 0.25 * s, 0.22 * s];

  // Skid plate the tanks sit on (small, so the silhouette stays round).
  ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
  poly(ctx, [
    [A[0], A[1]],
    [B[0], B[1]],
    [C[0], C[1]],
  ]);
  ctx.fill();

  // Pipes between the tanks.
  const pipe = (p: number[], q: number[]) => {
    ctx.lineCap = 'butt';
    ctx.lineWidth = s * 0.11;
    ctx.strokeStyle = STEEL_DARK;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(q[0], q[1]);
    ctx.stroke();
    ctx.lineWidth = s * 0.07;
    ctx.strokeStyle = '#5f656d';
    ctx.stroke();
    ctx.lineWidth = Math.max(0.6, s * 0.02);
    ctx.strokeStyle = '#8b9198';
    ctx.beginPath();
    ctx.moveTo(p[0] - s * 0.015, p[1] - s * 0.015);
    ctx.lineTo(q[0] - s * 0.015, q[1] - s * 0.015);
    ctx.stroke();
  };
  pipe(A, B);
  pipe(A, C);
  pipe(B, C);
  // Brass valve hub in the middle.
  const hx = (A[0] + B[0] + C[0]) / 3;
  const hy = (A[1] + B[1] + C[1]) / 3;
  ctx.fillStyle = STEEL_DEEP;
  ctx.fillRect(hx - s * 0.07, hy - s * 0.07, s * 0.14, s * 0.14);
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(hx, hy, s * 0.05, 0, Math.PI * 2);
  ctx.fill();

  const pulse = (i: number) => 0.6 + 0.4 * Math.max(0, Math.sin(a.phase * 2 + i * 2.1));
  tank(ctx, A[0], A[1], A[2], lw, a, pulse(0));
  tank(ctx, B[0], B[1], B[2], lw, a, pulse(1));
  tank(ctx, C[0], C[1], C[2], lw, a, pulse(2));
}

/* ------------------------------------------------------------------ Forge */

function paintForge(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const hw = a.w / 2;
  const hh = a.h / 2;
  const lw = Math.max(1, s * 0.025);
  const pal = a.pal;

  // Annex on the right that carries the smokestack.
  const ax = hw - s * 0.3;
  plate(ctx, ax, -hh + s * 0.04, s * 0.3, s * 0.62, s * 0.05, lw);
  // Front apron along the bottom edge.
  plate(ctx, -hw + s * 0.03, -hh + s * 0.56, s * 0.68, a.h - s * 0.57, s * 0.05, lw, STEEL_MID);
  // Salvage crates stacked by the annex, one wearing a team banner.
  plate(ctx, ax + s * 0.04, hh - s * 0.27, s * 0.14, s * 0.14, s * 0.02, lw * 0.8, '#5b5446');
  plate(ctx, ax + s * 0.13, hh - s * 0.17, s * 0.14, s * 0.14, s * 0.02, lw * 0.8, '#5b5446');
  ctx.fillStyle = pal.body;
  ctx.fillRect(ax + s * 0.13 + lw, hh - s * 0.12, s * 0.14 - lw * 2, s * 0.035);
  ctx.strokeStyle = 'rgba(20, 18, 14, 0.6)';
  ctx.lineWidth = Math.max(0.6, lw * 0.5);
  ctx.beginPath();
  ctx.moveTo(ax + s * 0.05, hh - s * 0.26);
  ctx.lineTo(ax + s * 0.17, hh - s * 0.14);
  ctx.stroke();

  // Hangar hull with the arched roof: barrel vault running left-right.
  const rx = -hw;
  const ry = -hh + s * 0.08;
  const rw = s * 0.74;
  const rh = s * 0.56;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillRect(rx + s * 0.03, ry + s * 0.04, rw, rh);
  const vg = ctx.createLinearGradient(0, ry, 0, ry + rh);
  vg.addColorStop(0, '#5a6068');
  vg.addColorStop(0.28, '#8a9098');
  vg.addColorStop(0.5, '#646a72');
  vg.addColorStop(1, '#2c3035');
  ctx.fillStyle = vg;
  ctx.fillRect(rx, ry, rw, rh);
  // Ribs across the vault.
  const ribs = 7;
  for (let i = 1; i < ribs; i++) {
    const x = rx + (rw * i) / ribs;
    ctx.fillStyle = 'rgba(20, 22, 26, 0.55)';
    ctx.fillRect(x - lw * 0.5, ry, lw, rh);
    ctx.fillStyle = 'rgba(190, 198, 208, 0.35)';
    ctx.fillRect(x - lw * 1.4, ry, lw * 0.8, rh * 0.5);
  }
  // Ridge line.
  ctx.fillStyle = 'rgba(220, 228, 236, 0.35)';
  ctx.fillRect(rx, ry + rh * 0.27, rw, Math.max(0.75, lw * 0.6));
  // Team-colour end caps of the vault.
  ctx.fillStyle = pal.body;
  ctx.fillRect(rx, ry, s * 0.06, rh);
  ctx.fillRect(rx + rw - s * 0.05, ry, s * 0.05, rh);
  ctx.fillStyle = pal.dim;
  ctx.fillRect(rx + s * 0.06 - Math.max(0.75, lw * 0.5), ry, Math.max(0.75, lw * 0.5), rh);
  ctx.strokeStyle = 'rgba(10, 12, 15, 0.75)';
  ctx.lineWidth = Math.max(0.75, lw * 0.6);
  ctx.strokeRect(rx, ry, rw, rh);

  // Big roll-up door in the apron, facing the bottom edge.
  const dx = -hw + s * 0.17;
  const dw = s * 0.44;
  const dy = hh - s * 0.24;
  const dh = s * 0.2;
  ctx.fillStyle = STEEL_DEEP;
  ctx.fillRect(dx, dy, dw, dh);
  ctx.fillStyle = '#41464d';
  ctx.fillRect(dx + lw, dy + lw * 0.5, dw - lw * 2, dh * 0.72);
  ctx.strokeStyle = '#262a2f';
  ctx.lineWidth = Math.max(0.6, lw * 0.5);
  ctx.beginPath();
  for (let k = 1; k < 5; k++) {
    const yy = dy + (dh * 0.72 * k) / 5;
    ctx.moveTo(dx + lw, yy);
    ctx.lineTo(dx + dw - lw, yy);
  }
  ctx.stroke();
  // Warm glow spilling from under the door.
  ctx.fillStyle = SODIUM;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(dx + lw, dy + dh * 0.72, dw - lw * 2, dh * 0.08);
  ctx.globalAlpha = 1;
  hazard(ctx, dx - s * 0.03, dy + dh * 0.82, dw + s * 0.06, dh * 0.18, s * 0.03);
  lamp(ctx, dx - s * 0.035, dy + dh * 0.3, s * 0.018, pal.glow);
  lamp(ctx, dx + dw + s * 0.035, dy + dh * 0.3, s * 0.018, pal.glow);

  // Annex details: vent grille and rivets.
  ctx.strokeStyle = STEEL_DARK;
  ctx.lineWidth = Math.max(0.75, lw * 0.6);
  ctx.beginPath();
  for (let k = 0; k < 3; k++) {
    const yy = hh - s * 0.48 + k * s * 0.04;
    ctx.moveTo(ax + s * 0.06, yy);
    ctx.lineTo(ax + s * 0.24, yy);
  }
  ctx.stroke();
  rivet(ctx, ax + s * 0.05, hh - s * 0.39, Math.max(0.8, s * 0.016));
  rivet(ctx, ax + s * 0.25, hh - s * 0.39, Math.max(0.8, s * 0.016));

  // Smokestack.
  const sx = ax + s * 0.15;
  const sy = -hh + s * 0.2;
  const sr = s * 0.1;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.arc(sx + s * 0.04, sy + s * 0.05, sr, 0, Math.PI * 2);
  ctx.fill();
  const sg = ctx.createRadialGradient(sx - sr * 0.5, sy - sr * 0.5, sr * 0.1, sx, sy, sr);
  sg.addColorStop(0, '#8a9098');
  sg.addColorStop(1, '#3a3e44');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(sx, sy, sr, 0, Math.PI * 2);
  ctx.fill();
  // Brass collar + team band.
  ctx.lineWidth = sr * 0.22;
  ctx.strokeStyle = pal.body;
  ctx.beginPath();
  ctx.arc(sx, sy, sr * 0.8, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#101113';
  ctx.beginPath();
  ctx.arc(sx, sy, sr * 0.55, 0, Math.PI * 2);
  ctx.fill();
  // Ember glow deep in the flue.
  ctx.fillStyle = '#ff7a2a';
  ctx.globalAlpha = 0.35 + 0.15 * Math.sin(a.phase * 4);
  ctx.beginPath();
  ctx.arc(sx, sy, sr * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Faint smoke puffs drifting up-right.
  ctx.fillStyle = '#9aa0a8';
  for (let i = 0; i < 3; i++) {
    const t = (a.phase * 0.35 + i / 3) % 1;
    ctx.globalAlpha = 0.22 * (1 - t);
    ctx.beginPath();
    ctx.arc(sx + t * s * 0.12, sy - t * s * 0.14, sr * (0.5 + t * 0.7), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/* ---------------------------------------------------------------- Arsenal */

function paintArsenal(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const hw = a.w / 2;
  const hh = a.h / 2;
  const lw = Math.max(1, s * 0.025);
  const pal = a.pal;

  // Heavily chamfered armoured block.
  plate(ctx, -hw + s * 0.02, -hh + s * 0.02, a.w - s * 0.04, a.h - s * 0.04, s * 0.2, lw * 1.4);
  // Raised armour slab, offset left.
  plate(ctx, -hw + s * 0.12, -hh + s * 0.12, s * 0.5, s * 0.76, s * 0.08, lw, '#565b63');
  seam(ctx, -hw + s * 0.14, -hh + s * 0.5, -hw + s * 0.6, -hh + s * 0.5, lw * 0.7);

  // Glowing data panels down the slab.
  const flick = (i: number) => 0.7 + 0.3 * Math.sin(a.phase * 2.5 + i * 1.7);
  for (let i = 0; i < 3; i++) {
    const py = -hh + s * 0.2 + i * s * 0.1;
    ctx.fillStyle = pal.dim;
    ctx.fillRect(-hw + s * 0.18, py, s * 0.36, s * 0.065);
    ctx.globalAlpha = flick(i);
    ctx.fillStyle = pal.glow;
    ctx.fillRect(-hw + s * 0.2, py + s * 0.015, s * (0.12 + 0.08 * ((i * 7) % 3)), s * 0.035);
    ctx.globalAlpha = 1;
  }
  // Sodium windows on the lower half.
  ctx.fillStyle = SODIUM;
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(-hw + s * 0.2 + i * s * 0.12, -hh + s * 0.58, s * 0.07, s * 0.03);
  }
  // Hazard strip on the bottom edge of the slab.
  hazard(ctx, -hw + s * 0.18, -hh + s * 0.75, s * 0.38, s * 0.06, s * 0.03);

  // Antenna mast: footing with guy wires, lower-right.
  const mx = hw - s * 0.2;
  const my = hh - s * 0.2;
  ctx.strokeStyle = 'rgba(160, 168, 176, 0.7)';
  ctx.lineWidth = Math.max(0.6, lw * 0.4);
  ctx.beginPath();
  for (let k = 0; k < 3; k++) {
    const ang = -Math.PI / 2 + (k * Math.PI * 2) / 3 + 0.4;
    ctx.moveTo(mx, my);
    ctx.lineTo(mx + Math.cos(ang) * s * 0.11, my + Math.sin(ang) * s * 0.11);
  }
  ctx.stroke();
  // Mast seen from above leaning slightly: a short shaft toward top-left.
  ctx.strokeStyle = STEEL_DEEP;
  ctx.lineWidth = lw * 1.2;
  ctx.beginPath();
  ctx.moveTo(mx + s * 0.02, my + s * 0.02);
  ctx.lineTo(mx - s * 0.03, my - s * 0.04);
  ctx.stroke();
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(mx, my, s * 0.03, 0, Math.PI * 2);
  ctx.fill();
  const blink = Math.sin(a.phase * 3) > 0 ? 1 : 0.35;
  lamp(ctx, mx - s * 0.03, my - s * 0.04, s * 0.02, pal.glow, blink);

  // Radar turret: round base on the right side.
  const rx = hw - s * 0.24;
  const ry = -hh + s * 0.3;
  const br = s * 0.15;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.arc(rx + s * 0.03, ry + s * 0.04, br, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = STEEL_MID;
  ctx.beginPath();
  ctx.arc(rx, ry, br, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = pal.body;
  ctx.beginPath();
  ctx.arc(rx, ry, br * 0.82, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(10, 12, 15, 0.75)';
  ctx.lineWidth = Math.max(0.75, lw * 0.6);
  ctx.beginPath();
  ctx.arc(rx, ry, br, 0, Math.PI * 2);
  ctx.stroke();

  // Rotating dish.
  ctx.save();
  ctx.translate(rx, ry);
  ctx.rotate(a.phase * 0.9);
  const dr = s * 0.21;
  // Shadow under the dish.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  ctx.ellipse(s * 0.03, s * 0.03, dr * 0.42, dr, 0, 0, Math.PI * 2);
  ctx.fill();
  // Dish face (a shallow elliptical bowl).
  ctx.fillStyle = '#b9bec5';
  ctx.beginPath();
  ctx.ellipse(0, 0, dr * 0.42, dr, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#80868e';
  ctx.beginPath();
  ctx.ellipse(dr * 0.08, 0, dr * 0.28, dr * 0.82, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2a2d32';
  ctx.lineWidth = Math.max(0.75, lw * 0.6);
  ctx.beginPath();
  ctx.ellipse(0, 0, dr * 0.42, dr, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Feed horn on a strut.
  ctx.strokeStyle = STEEL_DEEP;
  ctx.lineWidth = Math.max(0.75, lw * 0.7);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(dr * 0.6, 0);
  ctx.stroke();
  ctx.fillStyle = BRASS_LIT;
  ctx.beginPath();
  ctx.arc(dr * 0.6, 0, s * 0.025, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Corner rivets.
  const rr = Math.max(0.8, s * 0.016);
  rivet(ctx, -hw + s * 0.1, hh - s * 0.1, rr);
  rivet(ctx, hw - s * 0.45, hh - s * 0.08, rr);
}

/* ---------------------------------------------------------------- Bulwark */

function paintBulwark(ctx: Ctx, a: StructureArgs): void {
  const s = Math.min(a.w, a.h);
  const lw = Math.max(1, s * 0.04);
  const pal = a.pal;
  const R = s * 0.5;

  // Octagonal armoured base.
  const oct: number[][] = [];
  for (let i = 0; i < 8; i++) {
    const ang = Math.PI / 8 + (i * Math.PI) / 4;
    oct.push([Math.cos(ang) * R, Math.sin(ang) * R]);
  }
  ctx.fillStyle = STEEL;
  poly(ctx, oct);
  ctx.fill();
  // Lit/shadow facets.
  for (let i = 0; i < 8; i++) {
    const p = oct[i];
    const q = oct[(i + 1) % 8];
    const mx = (p[0] + q[0]) / 2;
    const my = (p[1] + q[1]) / 2;
    const facing = -(mx + my); // >0 faces top-left
    ctx.strokeStyle = facing > 0 ? STEEL_LIT : STEEL_DARK;
    ctx.lineWidth = lw * 1.2;
    ctx.beginPath();
    ctx.moveTo(p[0] * 0.95, p[1] * 0.95);
    ctx.lineTo(q[0] * 0.95, q[1] * 0.95);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(10, 12, 15, 0.75)';
  ctx.lineWidth = Math.max(0.75, lw * 0.5);
  poly(ctx, oct);
  ctx.stroke();

  // Sandbag ring: chunky tan bags around the inner wall.
  const bagR = R * 0.74;
  const bags = 12;
  for (let i = 0; i < bags; i++) {
    const ang = (i * Math.PI * 2) / bags;
    const bx = Math.cos(ang) * bagR;
    const by = Math.sin(ang) * bagR;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(ang + Math.PI / 2);
    ctx.fillStyle = '#5a4e38';
    ctx.beginPath();
    ctx.ellipse(s * 0.01, s * 0.012, s * 0.11, s * 0.065, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = i % 2 ? '#9a8a64' : '#8c7c58';
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.1, s * 0.058, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Pit floor.
  ctx.fillStyle = STEEL_DEEP;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.58, 0, Math.PI * 2);
  ctx.fill();

  // Team lights on four facets.
  for (let i = 0; i < 4; i++) {
    const ang = Math.PI / 4 + (i * Math.PI) / 2;
    lamp(ctx, Math.cos(ang) * R * 0.88, Math.sin(ang) * R * 0.88, Math.max(0.9, s * 0.03), pal.body);
  }

  // Turret: the only part that rotates.
  ctx.save();
  ctx.rotate(a.facing);
  const tr = s * 0.24;
  // Shadow.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.beginPath();
  ctx.arc(s * 0.03, s * 0.035, tr, 0, Math.PI * 2);
  ctx.fill();
  // Twin barrels.
  const bl = s * 0.42;
  const bw = s * 0.08;
  for (const off of [-0.08, 0.08]) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.fillRect(tr * 0.5 + s * 0.02, off * s - bw / 2 + s * 0.03, bl, bw);
    ctx.fillStyle = '#4a4f56';
    ctx.fillRect(tr * 0.5, off * s - bw / 2, bl, bw);
    ctx.fillStyle = '#8c939b';
    ctx.fillRect(tr * 0.5, off * s - bw / 2, bl, bw * 0.35);
    ctx.fillStyle = '#16181b';
    ctx.fillRect(tr * 0.5 + bl - s * 0.06, off * s - bw / 2 - s * 0.012, s * 0.06, bw + s * 0.024);
  }
  // Turret housing: armoured block with a sloped front.
  poly(ctx, [
    [-tr, -tr * 0.8],
    [tr * 0.55, -tr * 0.8],
    [tr, -tr * 0.4],
    [tr, tr * 0.4],
    [tr * 0.55, tr * 0.8],
    [-tr, tr * 0.8],
  ]);
  const tg = ctx.createLinearGradient(-tr, -tr, tr, tr);
  tg.addColorStop(0, '#7a8088');
  tg.addColorStop(1, '#3a3e44');
  ctx.fillStyle = tg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(10, 12, 15, 0.8)';
  ctx.lineWidth = Math.max(0.75, lw * 0.5);
  ctx.stroke();
  // Team stripe across the turret roof.
  ctx.fillStyle = pal.body;
  ctx.fillRect(-tr * 0.75, -tr * 0.8, tr * 0.32, tr * 1.6);
  // Brass hatch.
  ctx.fillStyle = BRASS;
  ctx.beginPath();
  ctx.arc(tr * 0.2, 0, tr * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BRASS_LIT;
  ctx.beginPath();
  ctx.arc(tr * 0.12, -tr * 0.08, tr * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
