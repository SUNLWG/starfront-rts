import type { FactionStyle } from '../../sim/defs';
import type { Ctx, StructureArgs, StructurePainter } from './common';
import { paintConcord } from './concord';
import { paintTessellate } from './tessellate';
import { paintWayfarer } from './wayfarer';

export type { StructureArgs } from './common';

const PAINTERS: Record<FactionStyle, StructurePainter> = {
  industrial: paintConcord,
  crystal: paintTessellate,
  nomad: paintWayfarer,
};

/** Foundation and scaffold materials per faction look. */
const SITE: Record<FactionStyle, { pad: string; padLit: string; padDark: string; pole: string; poleLit: string }> = {
  industrial: { pad: '#3b3e43', padLit: '#5a5f66', padDark: '#25282c', pole: '#8a8f96', poleLit: '#c9a24a' },
  crystal: { pad: '#1f2232', padLit: '#3a3f5c', padDark: '#12141d', pole: '#6a7bb0', poleLit: '#a8b8f0' },
  nomad: { pad: '#5b4630', padLit: '#7d6343', padDark: '#3a2b1d', pole: '#86613d', poleLit: '#d9c9a0' },
};

/** Draws one structure centred on the origin, in its faction's look. */
export function drawStructure(ctx: Ctx, style: FactionStyle, a: StructureArgs): void {
  ctx.save();
  if (a.build !== undefined && a.build < 1) {
    drawSite(ctx, style, a, Math.max(0, a.build));
  } else {
    PAINTERS[style](ctx, a);
  }
  ctx.restore();
}

/**
 * A structure under construction: a foundation pad with team-flagged corner
 * stakes, the finished building as a faint blueprint, the solid part rising
 * from the bottom edge behind a bright working line with sparks, and
 * faction scaffolding over the part still to come.
 */
function drawSite(ctx: Ctx, style: FactionStyle, a: StructureArgs, p: number): void {
  const { w, h, pal, phase } = a;
  const m = SITE[style];
  const pad = Math.min(w, h) * 0.06;
  // Foundation pad.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.beginPath();
  ctx.roundRect(-w / 2 + 2, -h / 2 + 3, w, h, pad * 1.5);
  ctx.fill();
  ctx.fillStyle = m.pad;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, pad * 1.5);
  ctx.fill();
  ctx.strokeStyle = m.padDark;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.strokeStyle = m.padLit;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-w / 2 + pad * 1.5, -h / 2 + 1);
  ctx.lineTo(w / 2 - pad * 1.5, -h / 2 + 1);
  ctx.moveTo(-w / 2 + 1, -h / 2 + pad * 1.5);
  ctx.lineTo(-w / 2 + 1, h / 2 - pad * 1.5);
  ctx.stroke();
  // Survey grid on the pad.
  ctx.strokeStyle = m.padDark;
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  const cell = 12;
  for (let x = -w / 2 + cell; x < w / 2 - 2; x += cell) {
    ctx.moveTo(x, -h / 2 + 3);
    ctx.lineTo(x, h / 2 - 3);
  }
  for (let y = -h / 2 + cell; y < h / 2 - 2; y += cell) {
    ctx.moveTo(-w / 2 + 3, y);
    ctx.lineTo(w / 2 - 3, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Blueprint ghost of the finished structure.
  ctx.save();
  ctx.globalAlpha = 0.16 + 0.04 * Math.sin(phase * 2);
  PAINTERS[style](ctx, { ...a, build: undefined });
  ctx.restore();

  // The built part rises from the bottom edge.
  const lineY = h / 2 - h * p;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-w, lineY, w * 2, h * 1.5);
  ctx.clip();
  PAINTERS[style](ctx, { ...a, build: undefined });
  ctx.restore();

  // Scaffolding over the part still to build.
  if (p < 0.97) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(-w / 2 - 2, -h / 2 - 2, w + 4, lineY + h / 2 + 2);
    ctx.clip();
    ctx.lineCap = 'round';
    const step = Math.max(10, Math.min(16, w / 5));
    const cols = Math.max(2, Math.round(w / step));
    const sx = w / cols;
    if (style === 'crystal') {
      // Crystal lattice "grows" instead of scaffold: a triangular net.
      ctx.strokeStyle = pal.glow;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let i = -cols; i <= cols * 2; i++) {
        const x0 = -w / 2 + i * sx;
        ctx.moveTo(x0, h / 2);
        ctx.lineTo(x0 + h * 0.58, -h / 2);
        ctx.moveTo(x0, h / 2);
        ctx.lineTo(x0 - h * 0.58, -h / 2);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else {
      ctx.strokeStyle = m.pole;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i <= cols; i++) {
        const x = -w / 2 + i * sx;
        ctx.moveTo(x, -h / 2);
        ctx.lineTo(x, h / 2);
      }
      for (let y = -h / 2; y <= h / 2; y += sx) {
        ctx.moveTo(-w / 2, y);
        ctx.lineTo(w / 2, y);
      }
      ctx.stroke();
      // Cross braces.
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = m.poleLit;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      let k = 0;
      for (let y = -h / 2; y < h / 2 - 1; y += sx) {
        for (let i = 0; i < cols; i++) {
          const x = -w / 2 + i * sx;
          if ((i + k) % 2 === 0) {
            ctx.moveTo(x, y);
            ctx.lineTo(x + sx, y + sx);
          } else {
            ctx.moveTo(x + sx, y);
            ctx.lineTo(x, y + sx);
          }
        }
        k++;
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // Working line with sparks.
  ctx.strokeStyle = pal.glow;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.moveTo(-w / 2, lineY);
  ctx.lineTo(w / 2, lineY);
  ctx.stroke();
  ctx.globalAlpha = 0.3;
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  const sparkCol = style === 'crystal' ? '#e6f6ff' : '#ffd27a';
  for (let i = 0; i < 6; i++) {
    const t = (phase * 0.9 + i / 6) % 1;
    const hx = Math.sin(i * 12.9898 + Math.floor(phase * 0.9 + i / 6) * 4.1) * 0.5;
    const x = hx * w * 0.9;
    const y = lineY - t * 10 + t * t * 14;
    ctx.globalAlpha = 1 - t;
    ctx.fillStyle = sparkCol;
    ctx.fillRect(x + t * (i % 2 ? 6 : -6), y, 1.6, 1.6);
  }
  ctx.globalAlpha = 1;

  // Corner stakes flying the owner's colour, so a site reads as someone's.
  const sw = Math.sin(phase * 3);
  for (const [cx, cy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = cx * (w / 2 - 2);
    const y = cy * (h / 2 - 2);
    ctx.fillStyle = m.padDark;
    ctx.beginPath();
    ctx.arc(x, y, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.body;
    ctx.beginPath();
    ctx.moveTo(x, y - 1);
    ctx.lineTo(x + 6, y - 3 + sw * 0.8);
    ctx.lineTo(x, y - 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = m.poleLit;
    ctx.fillRect(x - 0.6, y - 6, 1.2, 6);
  }
}
