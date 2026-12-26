import { Rng } from '../engine/math';

/**
 * Resource fields drawn as things, not icons: scrap heaps are piles of
 * salvage that shrink as they are mined, lumen vents are glowing crystal
 * clusters breathing light out of a cracked crater.
 *
 * Each field's static body is painted once into a small cached sprite (at 2x
 * for crisp zoom) and blitted; only the glints, glow pulse and motes are
 * animated per frame.
 */

const SPRITE_SCALE = 2;
const SPAN = 22; // world units from centre to sprite edge
const SIZE = SPAN * 2 * SPRITE_SCALE;
const VARIANTS = 4;

interface Glint {
  x: number;
  y: number;
  phase: number;
}

const scrapSprites: HTMLCanvasElement[] = [];
const scrapGlints: Glint[][] = [];
const lumenSprites: HTMLCanvasElement[] = [];
const lumenTips: Array<Array<[number, number]>> = [];
let glowSprite: HTMLCanvasElement | null = null;
let glintSprite: HTMLCanvasElement | null = null;

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.translate(SIZE / 2, SIZE / 2);
    ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
  }
  return [c, ctx];
}

const RUST = ['#8a4f2c', '#a8602f', '#b8763c', '#74432a'];
const STEEL = ['#959da4', '#737b82', '#b4bcc2', '#5c6369'];
const BRASS = ['#c49a52', '#dcb978', '#a07c42'];

function buildScrap(variant: number): void {
  const [c, ctx] = canvas();
  const rng = new Rng(0x5c7a9 + variant * 7919);
  const glints: Glint[] = [];
  if (ctx) {
    // Ground stain and contact shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.beginPath();
    ctx.ellipse(1.5, 3, 18, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(40,28,18,0.22)';
    ctx.beginPath();
    ctx.ellipse(0, 1, 18.5, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pieces, back to front, piled toward the centre.
    type Piece = { x: number; y: number; draw: () => void };
    const pieces: Piece[] = [];
    const count = 20;
    for (let i = 0; i < count; i++) {
      const a = rng.next() * Math.PI * 2;
      const d = Math.sqrt(rng.next()) * 12.5;
      const x = Math.cos(a) * d;
      const y = Math.sin(a) * d * 0.7 - (12.5 - d) * 0.4; // taller in the middle
      const rot = rng.next() * Math.PI;
      const kind = rng.next();
      if (kind < 0.42) {
        // Bent plate.
        const w = 5 + rng.next() * 6;
        const h = 3 + rng.next() * 4;
        const col = rng.chance(0.55) ? rng.pick(RUST) : rng.chance(0.6) ? rng.pick(STEEL) : rng.pick(BRASS);
        pieces.push({
          x, y, draw: () => {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(rot);
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(-w / 2 + 0.7, -h / 2 + 0.9, w, h);
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(-w / 2, -h / 2);
            ctx.lineTo(w / 2, -h / 2 + 0.6);
            ctx.lineTo(w / 2 - 0.5, h / 2);
            ctx.lineTo(-w / 2 + 0.4, h / 2 - 0.3);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = 'rgba(255,240,210,0.22)';
            ctx.fillRect(-w / 2, -h / 2, w, 0.8);
            if (rng.chance(0.5)) {
              ctx.fillStyle = 'rgba(0,0,0,0.35)';
              ctx.beginPath();
              ctx.arc(-w * 0.2, 0, 0.6, 0, Math.PI * 2);
              ctx.arc(w * 0.2, 0, 0.6, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          },
        });
      } else if (kind < 0.7) {
        // Pipe or girder.
        const len = 7 + rng.next() * 8;
        const wid = 1.4 + rng.next() * 1.2;
        const col = rng.chance(0.5) ? rng.pick(STEEL) : rng.pick(RUST);
        pieces.push({
          x, y, draw: () => {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(rot);
            ctx.lineCap = 'round';
            ctx.strokeStyle = 'rgba(0,0,0,0.45)';
            ctx.lineWidth = wid + 0.8;
            ctx.beginPath();
            ctx.moveTo(-len / 2 + 0.6, 0.9);
            ctx.lineTo(len / 2 + 0.6, 0.9);
            ctx.stroke();
            ctx.strokeStyle = col;
            ctx.lineWidth = wid;
            ctx.beginPath();
            ctx.moveTo(-len / 2, 0);
            ctx.lineTo(len / 2, 0);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255,245,225,0.35)';
            ctx.lineWidth = 0.5;
            ctx.beginPath();
            ctx.moveTo(-len / 2, -wid * 0.28);
            ctx.lineTo(len / 2, -wid * 0.28);
            ctx.stroke();
            ctx.restore();
          },
        });
      } else if (kind < 0.82) {
        // Gear / wheel.
        const r = 2.2 + rng.next() * 1.8;
        const col = rng.pick(STEEL);
        pieces.push({
          x, y, draw: () => {
            ctx.save();
            ctx.translate(x, y);
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.beginPath();
            ctx.ellipse(0.7, 0.9, r + 0.6, (r + 0.6) * 0.8, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = col;
            ctx.beginPath();
            for (let k = 0; k < 16; k++) {
              const aa = (k / 16) * Math.PI * 2 + rot;
              const rr = k % 2 ? r : r + 0.7;
              ctx.lineTo(Math.cos(aa) * rr, Math.sin(aa) * rr * 0.8);
            }
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#2b2a28';
            ctx.beginPath();
            ctx.ellipse(0, 0, r * 0.38, r * 0.3, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          },
        });
      } else {
        // Dark chunk of slag.
        const r = 1.5 + rng.next() * 2;
        pieces.push({
          x, y, draw: () => {
            ctx.fillStyle = '#2c2723';
            ctx.beginPath();
            ctx.ellipse(x, y, r, r * 0.75, rot, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,230,190,0.12)';
            ctx.beginPath();
            ctx.ellipse(x - r * 0.25, y - r * 0.3, r * 0.5, r * 0.3, rot, 0, Math.PI * 2);
            ctx.fill();
          },
        });
      }
      if (i % 4 === 1) glints.push({ x: x + (rng.next() - 0.5) * 3, y: y - 1, phase: rng.next() * Math.PI * 2 });
    }
    pieces.sort((a, b) => a.y - b.y);
    for (const p of pieces) p.draw();
  }
  scrapSprites[variant] = c;
  scrapGlints[variant] = glints;
}

function buildLumen(variant: number): void {
  const [c, ctx] = canvas();
  const rng = new Rng(0x1a3e5 + variant * 6151);
  const tips: Array<[number, number]> = [];
  if (ctx) {
    // Cracked crater: dark bowl with a raised lit rim.
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.ellipse(1, 2.5, 15, 10.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#25292e';
    ctx.beginPath();
    ctx.ellipse(0, 1, 13.5, 9.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(170,190,200,0.25)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(0, 1, 13.5, 9.5, 0, Math.PI * 0.05, Math.PI * 0.95);
    ctx.stroke();
    ctx.fillStyle = '#121619';
    ctx.beginPath();
    ctx.ellipse(0, 0.5, 9.5, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // Glowing fissures radiating from the bowl.
    ctx.strokeStyle = 'rgba(95,216,239,0.55)';
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 6; i++) {
      const a = rng.next() * Math.PI * 2;
      ctx.beginPath();
      let x = Math.cos(a) * 7;
      let y = Math.sin(a) * 5;
      ctx.moveTo(x, y);
      for (let k = 0; k < 3; k++) {
        x += Math.cos(a + (rng.next() - 0.5)) * 2.6;
        y += Math.sin(a + (rng.next() - 0.5)) * 1.9;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Crystal shards: hexagonal prisms leaning outward, back to front.
    const shards: Array<{ x: number; y: number; a: number; h: number; w: number }> = [];
    const n = 6 + (variant % 2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng.next() * 0.6;
      const d = i === 0 ? 0 : 2 + rng.next() * 4.5;
      shards.push({
        x: Math.cos(a) * d,
        y: Math.sin(a) * d * 0.65 + 1,
        a: i === 0 ? -0.1 : Math.cos(a) * 0.55 + (rng.next() - 0.5) * 0.3,
        h: i === 0 ? 14 : 6 + rng.next() * 6,
        w: i === 0 ? 3.4 : 1.8 + rng.next() * 1.4,
      });
    }
    shards.sort((p, q) => p.y - q.y);
    for (const s of shards) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.a);
      const w = s.w;
      const h = s.h;
      // Left (lit) face, right (shaded) face, bright edge.
      ctx.fillStyle = '#9ff0ff';
      ctx.beginPath();
      ctx.moveTo(-w, 0);
      ctx.lineTo(-w, -h * 0.78);
      ctx.lineTo(0, -h);
      ctx.lineTo(0, 0.6);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#2aa6c8';
      ctx.beginPath();
      ctx.moveTo(0, 0.6);
      ctx.lineTo(0, -h);
      ctx.lineTo(w, -h * 0.78);
      ctx.lineTo(w, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(16,70,96,0.6)';
      ctx.beginPath();
      ctx.moveTo(w * 0.35, -h * 0.1);
      ctx.lineTo(w * 0.35, -h * 0.7);
      ctx.lineTo(w, -h * 0.78);
      ctx.lineTo(w, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(235,252,255,0.85)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, 0.4);
      ctx.lineTo(0, -h);
      ctx.stroke();
      ctx.restore();
      tips.push([s.x + Math.sin(s.a) * s.h, s.y - Math.cos(s.a) * s.h]);
    }
  }
  lumenSprites[variant] = c;
  lumenTips[variant] = tips;
}

function ensureSprites(): void {
  if (glowSprite) return;
  for (let v = 0; v < VARIANTS; v++) {
    buildScrap(v);
    buildLumen(v);
  }
  glowSprite = document.createElement('canvas');
  glowSprite.width = glowSprite.height = 64;
  const g = glowSprite.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(150,240,255,0.9)');
    grad.addColorStop(0.35, 'rgba(95,216,239,0.35)');
    grad.addColorStop(1, 'rgba(95,216,239,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  glintSprite = document.createElement('canvas');
  glintSprite.width = glintSprite.height = 16;
  const s = glintSprite.getContext('2d');
  if (s) {
    const grad = s.createRadialGradient(8, 8, 0, 8, 8, 8);
    grad.addColorStop(0, 'rgba(255,250,230,1)');
    grad.addColorStop(0.3, 'rgba(255,236,190,0.5)');
    grad.addColorStop(1, 'rgba(255,236,190,0)');
    s.fillStyle = grad;
    s.fillRect(0, 0, 16, 16);
    s.fillStyle = 'rgba(255,252,240,0.95)';
    s.fillRect(7.4, 1, 1.2, 14);
    s.fillRect(1, 7.4, 14, 1.2);
  }
}

/**
 * Draws a resource field centred at (x, y) in world space.
 * @param frac remaining amount, 0..1
 * @param timeMs wall-clock, for glints and the glow pulse
 * @param animate false to skip per-frame flourishes (zoomed out / remembered)
 */
export function drawResourceField(
  ctx: CanvasRenderingContext2D,
  kind: 'scrap' | 'lumen' | undefined,
  id: number,
  x: number,
  y: number,
  frac: number,
  timeMs: number,
  animate: boolean,
): void {
  ensureSprites();
  const v = id % VARIANTS;
  const f = Math.max(0, Math.min(1, frac));
  if (kind === 'lumen') {
    const k = 0.62 + 0.38 * Math.sqrt(f);
    const pulse = 0.5 + 0.5 * Math.sin(timeMs / 900 + id * 1.7);
    if (animate && glowSprite) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (0.22 + 0.2 * pulse) * (0.4 + 0.6 * f);
      const r = 26 * k;
      ctx.drawImage(glowSprite, x - r, y - r - 4, r * 2, r * 2);
      ctx.restore();
    }
    const s = SPAN * k;
    ctx.drawImage(lumenSprites[v], x - s, y - s, s * 2, s * 2);
    if (animate && glowSprite) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // Tips flare in turn.
      const tips = lumenTips[v];
      for (let i = 0; i < tips.length; i++) {
        const tp = 0.5 + 0.5 * Math.sin(timeMs / 600 + i * 2.1 + id);
        ctx.globalAlpha = tp * tp * 0.7 * (0.3 + 0.7 * f);
        const r = 4.5;
        ctx.drawImage(glowSprite, x + tips[i][0] * k - r, y + tips[i][1] * k - r, r * 2, r * 2);
      }
      // Motes drifting up out of the vent.
      for (let i = 0; i < 3; i++) {
        const t = ((timeMs / 2600 + i / 3 + id * 0.137) % 1 + 1) % 1;
        const mx = x + Math.sin(t * 6 + i * 2 + id) * 5;
        const my = y - 2 - t * 22;
        ctx.globalAlpha = Math.sin(t * Math.PI) * 0.8 * (0.3 + 0.7 * f);
        ctx.drawImage(glowSprite, mx - 2.5, my - 2.5, 5, 5);
      }
      ctx.restore();
    }
  } else {
    const k = 0.5 + 0.5 * Math.sqrt(f);
    const s = SPAN * k;
    ctx.drawImage(scrapSprites[v], x - s, y - s, s * 2, s * 2);
    if (animate && glintSprite) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const g of scrapGlints[v]) {
        const tw = Math.sin(timeMs / 700 + g.phase + id);
        if (tw < 0.75) continue;
        const a = (tw - 0.75) * 4;
        ctx.globalAlpha = a;
        const r = 3.2 * a + 1;
        ctx.drawImage(glintSprite, x + g.x * k - r, y + g.y * k - r, r * 2, r * 2);
      }
      ctx.restore();
    }
  }
}
