import type { Effect } from '../sim/types';

/**
 * Cosmetic particles layered over the simulation's own effect records: sparks,
 * debris, smoke, embers and dust. Nothing here feeds back into the sim, so it
 * is free to use Math.random and wall-clock time.
 *
 * Particles live in a fixed-capacity pool (oldest overwritten first) and are
 * drawn from pre-rendered soft sprites, so a large fight costs a bounded
 * number of drawImage calls rather than a fresh gradient per puff.
 */

const enum P {
  Spark,
  Debris,
  Smoke,
  Ember,
  Dust,
  Flash,
  Ring,
}

interface Particle {
  kind: P;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Age and lifetime in ms. */
  age: number;
  life: number;
  size: number;
  grow: number;
  rot: number;
  spin: number;
  color: string;
  alpha: number;
}

const MAX_PARTICLES = 1400;

function softSprite(size: number, stops: Array<[number, string]>): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [o, col] of stops) g.addColorStop(o, col);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return c;
}

/** A lumpy smoke puff: several overlapping soft blobs, not a perfect disc. */
function smokeSprite(size: number, shade: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const h = size / 2;
    const blobs = [
      [0, 0, 0.62], [-0.22, -0.12, 0.42], [0.24, -0.08, 0.4], [0.05, 0.22, 0.38], [-0.12, 0.16, 0.34],
    ];
    for (const [bx, by, br] of blobs) {
      const x = h + bx * size;
      const y = h + by * size;
      const r = br * h;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${shade},${shade},${shade},0.55)`);
      g.addColorStop(0.6, `rgba(${shade},${shade},${shade},0.22)`);
      g.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return c;
}

export class Effects {
  private pool: Particle[] = [];
  private next = 0;
  private live = 0;
  private seen = new WeakSet<Effect>();
  private glowCache = new Map<string, HTMLCanvasElement>();
  private smoke: HTMLCanvasElement;
  private smokeMid: HTMLCanvasElement;
  private smokeLight: HTMLCanvasElement;
  private dust: HTMLCanvasElement;
  private white: HTMLCanvasElement;
  private lastMs = -1;

  constructor(dustColor: [number, number, number]) {
    this.smoke = smokeSprite(64, 52);
    this.smokeMid = smokeSprite(64, 96);
    this.smokeLight = smokeSprite(64, 140);
    const [r, g, b] = dustColor;
    this.dust = softSprite(32, [
      [0, `rgba(${r},${g},${b},0.5)`],
      [0.6, `rgba(${r},${g},${b},0.18)`],
      [1, `rgba(${r},${g},${b},0)`],
    ]);
    this.white = softSprite(64, [
      [0, 'rgba(255,255,255,1)'],
      [0.25, 'rgba(255,255,255,0.65)'],
      [1, 'rgba(255,255,255,0)'],
    ]);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool.push({
        kind: P.Spark, x: 0, y: 0, vx: 0, vy: 0, age: 1, life: 0, size: 1, grow: 0,
        rot: 0, spin: 0, color: '#fff', alpha: 1,
      });
    }
  }

  /** Coloured additive glow: white core, tinted halo. Cached per colour. */
  glow(color: string): HTMLCanvasElement {
    let c = this.glowCache.get(color);
    if (!c) {
      c = softSprite(64, [
        [0, 'rgba(255,255,255,1)'],
        [0.18, color],
        [0.5, hexA(color, 0.35)],
        [1, hexA(color, 0)],
      ]);
      if (this.glowCache.size < 48) this.glowCache.set(color, c);
    }
    return c;
  }

  get count(): number {
    return this.live;
  }

  private spawn(kind: P, x: number, y: number, vx: number, vy: number, life: number, size: number, color = '#fff'): Particle {
    // Prefer a dead slot; when the pool is full the oldest-allocated slot is
    // recycled, which in practice is almost always a nearly-faded puff.
    let p = this.pool[this.next];
    for (let tries = 0; tries < 8 && p.age < p.life; tries++) {
      this.next = (this.next + 1) % MAX_PARTICLES;
      p = this.pool[this.next];
    }
    this.next = (this.next + 1) % MAX_PARTICLES;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.age = 0;
    p.life = life;
    p.size = size;
    p.grow = 0;
    p.rot = Math.random() * Math.PI * 2;
    p.spin = 0;
    p.color = color;
    p.alpha = 1;
    return p;
  }

  // --- emitters --------------------------------------------------------------

  /**
   * Turns freshly created simulation effects into particles. `visible` says
   * whether the local player can currently see a point.
   */
  ingest(effects: readonly Effect[], visible: (x: number, y: number) => boolean, onScorch: (fx: Effect, building: boolean) => void): void {
    for (const fx of effects) {
      // A slow frame can see an effect a few ticks late; still tell it then.
      if (fx.age > 6 || fx.age >= fx.life || this.seen.has(fx)) continue;
      this.seen.add(fx);
      if (fx.kind !== 'hit' && fx.kind !== 'spark' && fx.kind !== 'explosion' && fx.kind !== 'collapse') continue;
      if (!visible(fx.x, fx.y)) continue;
      switch (fx.kind) {
        case 'hit':
          this.sparks(fx.x, fx.y, 3 + ((Math.random() * 3) | 0), lighten(fx.color), 0.09, 170);
          if (Math.random() < 0.25) this.puff(fx.x, fx.y, 4, 600, false);
          break;
        case 'spark':
          this.sparks(fx.x, fx.y, 2, lighten(fx.color), 0.06, 130);
          this.spawnDust(fx.x, fx.y, 5, 500);
          break;
        case 'explosion':
          this.explosion(fx.x, fx.y, fx.size, fx.color);
          if (fx.size >= 12) onScorch(fx, false);
          break;
        case 'collapse':
          if (fx.color === '#ffb067' && fx.size >= 14) {
            this.buildingDeath(fx.x, fx.y, fx.size);
            onScorch(fx, true);
          } else {
            // A resource field running dry: a puff of dust and glints.
            for (let i = 0; i < 6; i++) this.spawnDust(fx.x + rnd(-8, 8), fx.y + rnd(-8, 8), 9, 900);
            this.sparks(fx.x, fx.y, 5, lighten(fx.color), 0.05, 260);
          }
          break;
      }
    }
  }

  sparks(x: number, y: number, n: number, color: string, speed: number, life: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random());
      this.spawn(P.Spark, x, y, Math.cos(a) * s, Math.sin(a) * s, life * (0.6 + Math.random() * 0.7), 1, color);
    }
  }

  puff(x: number, y: number, size: number, life: number, light: boolean): void {
    const p = this.spawn(P.Smoke, x, y, rnd(-0.004, 0.004), -0.008 - Math.random() * 0.008, life, size, light ? 'l' : 'm');
    p.grow = size * 1.6;
    p.alpha = 0.6;
    p.spin = rnd(-0.0006, 0.0006);
  }

  private spawnDust(x: number, y: number, size: number, life: number): void {
    const p = this.spawn(P.Dust, x, y, rnd(-0.006, 0.006), rnd(-0.008, 0.002), life, size);
    p.grow = size * 1.3;
    p.alpha = 0.7;
  }

  explosion(x: number, y: number, size: number, color: string): void {
    const s = Math.max(6, size);
    const f = this.spawn(P.Flash, x, y, 0, 0, 170 + s * 3, s * 1.5, color);
    f.alpha = 1;
    const ring = this.spawn(P.Ring, x, y, 0, 0, 320, s * 0.25, color);
    ring.grow = s * 1.4;
    this.sparks(x, y, Math.min(16, 5 + (s / 3) | 0), lighten(color), 0.12 + s * 0.002, 380);
    const debris = Math.min(8, 2 + (s / 6) | 0);
    for (let i = 0; i < debris; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.03 + Math.random() * 0.05;
      const d = this.spawn(P.Debris, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 700 + Math.random() * 500, 1 + Math.random() * 1.8, '#2a2622');
      d.spin = rnd(-0.02, 0.02);
    }
    const puffs = Math.min(6, 2 + (s / 8) | 0);
    for (let i = 0; i < puffs; i++) {
      this.puff(x + rnd(-s, s) * 0.4, y + rnd(-s, s) * 0.4, s * 0.45, 900 + Math.random() * 700, i % 2 === 0);
    }
    for (let i = 0; i < Math.min(5, (s / 5) | 0); i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.01 + Math.random() * 0.03;
      this.spawn(P.Ember, x, y, Math.cos(a) * sp, Math.sin(a) * sp - 0.01, 500 + Math.random() * 500, 1.2 + Math.random(), '#ffb05a');
    }
  }

  buildingDeath(x: number, y: number, size: number): void {
    const s = size;
    const f = this.spawn(P.Flash, x, y, 0, 0, 420, s * 2.4, '#ffb067');
    f.alpha = 1;
    for (let k = 0; k < 3; k++) {
      const fx = this.spawn(P.Flash, x + rnd(-s, s) * 0.6, y + rnd(-s, s) * 0.6, 0, 0, 300 + k * 120, s * 1.1, '#ff8a3a');
      fx.age = -k * 90; // staggered secondary blasts
    }
    const ring = this.spawn(P.Ring, x, y, 0, 0, 520, s * 0.4, '#ffd29a');
    ring.grow = s * 2.2;
    this.sparks(x, y, 22, '#ffe2b0', 0.2, 520);
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.03 + Math.random() * 0.09;
      const d = this.spawn(P.Debris, x + rnd(-s, s) * 0.3, y + rnd(-s, s) * 0.3, Math.cos(a) * sp, Math.sin(a) * sp, 1100 + Math.random() * 900, 1.5 + Math.random() * 2.8, Math.random() < 0.5 ? '#2a2622' : '#4a4540');
      d.spin = rnd(-0.02, 0.02);
    }
    for (let i = 0; i < 12; i++) {
      const p = this.spawn(P.Smoke, x + rnd(-s, s) * 0.7, y + rnd(-s, s) * 0.7, rnd(-0.006, 0.006), -0.01 - Math.random() * 0.012, 2200 + Math.random() * 2000, s * 0.55, i % 3 === 0 ? 'd' : 'm');
      p.grow = s * 1.2;
      p.alpha = 0.75;
      p.age = -Math.random() * 600;
      p.spin = rnd(-0.0005, 0.0005);
    }
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.01 + Math.random() * 0.04;
      this.spawn(P.Ember, x + rnd(-s, s) * 0.5, y + rnd(-s, s) * 0.5, Math.cos(a) * sp, Math.sin(a) * sp - 0.015, 900 + Math.random() * 1200, 1.4 + Math.random() * 1.2, '#ffa040');
    }
  }

  /** A faint kicked-up dust puff behind a moving ground unit. */
  trail(x: number, y: number, size: number): void {
    const p = this.spawn(P.Dust, x + rnd(-2, 2), y + rnd(-2, 2), rnd(-0.003, 0.003), rnd(-0.004, 0.001), 650 + Math.random() * 300, size);
    p.grow = size * 1.2;
    p.alpha = 0.42;
  }

  /** Smoke (and embers when critical) rising from a badly hurt building. */
  damageSmoke(x: number, y: number, w: number, h: number, frac: number): void {
    const px = x + rnd(-w, w) * 0.3;
    const py = y + rnd(-h, h) * 0.3;
    const p = this.spawn(P.Smoke, px, py, rnd(-0.003, 0.003) + 0.004, -0.016 - Math.random() * 0.01, 1800 + Math.random() * 1400, 5 + w * 0.07, frac < 0.25 ? 'd' : 'm');
    p.grow = 12 + w * 0.16;
    p.alpha = frac < 0.25 ? 0.8 : 0.6;
    p.spin = rnd(-0.0005, 0.0005);
    if (frac < 0.25 && Math.random() < 0.5) {
      this.spawn(P.Ember, px, py, rnd(-0.01, 0.01), -0.02 - Math.random() * 0.02, 600 + Math.random() * 500, 1.1 + Math.random(), '#ffb050');
    }
  }

  // --- simulation & drawing -----------------------------------------------

  update(timeMs: number): void {
    let dt = this.lastMs < 0 ? 16 : timeMs - this.lastMs;
    this.lastMs = timeMs;
    if (dt > 60) dt = 60;
    if (dt <= 0) return;
    let live = 0;
    for (const p of this.pool) {
      if (p.age >= p.life) continue;
      p.age += dt;
      if (p.age < 0) {
        live++;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      switch (p.kind) {
        case P.Spark:
          p.vx *= 0.985;
          p.vy *= 0.985;
          break;
        case P.Debris:
          p.vx *= 0.94;
          p.vy *= 0.94;
          p.rot += p.spin * dt;
          p.spin *= 0.95;
          break;
        case P.Smoke:
          p.vx *= 0.995;
          p.rot += p.spin * dt;
          break;
        default:
          p.vx *= 0.97;
          p.vy *= 0.97;
      }
      if (p.age < p.life) live++;
    }
    this.live = live;
  }

  /** Ground-hugging particles, drawn beneath units: dust and debris. */
  drawGround(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
    if (this.live === 0) return;
    ctx.save();
    for (const p of this.pool) {
      if (p.age >= p.life || p.age < 0) continue;
      if (p.kind !== P.Dust && p.kind !== P.Debris) continue;
      if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
      const t = p.age / p.life;
      if (p.kind === P.Dust) {
        const s = p.size + p.grow * t;
        ctx.globalAlpha = p.alpha * (1 - t) * Math.min(1, t * 6);
        ctx.drawImage(this.dust, p.x - s, p.y - s, s * 2, s * 2);
      } else {
        ctx.globalAlpha = t > 0.75 ? (1 - t) * 4 : 1;
        ctx.fillStyle = p.color;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size, -p.size * 0.6, p.size * 2, p.size * 1.2);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  /** Airborne particles, drawn above units: smoke, flashes, sparks, embers. */
  drawAir(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
    if (this.live === 0) return;
    ctx.save();
    // Smoke first, normal blending.
    for (const p of this.pool) {
      if (p.kind !== P.Smoke || p.age >= p.life || p.age < 0) continue;
      if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
      const t = p.age / p.life;
      const s = p.size + p.grow * t;
      const a = p.alpha;
      ctx.globalAlpha = a * (t < 0.12 ? t / 0.12 : (1 - t) * (1 - t) * 1.25);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.drawImage(p.color === 'l' ? this.smokeLight : p.color === 'm' ? this.smokeMid : this.smoke, -s, -s, s * 2, s * 2);
      ctx.restore();
    }
    // Light: additive.
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const p of this.pool) {
      if (p.age >= p.life || p.age < 0) continue;
      if (p.kind === P.Smoke || p.kind === P.Dust || p.kind === P.Debris) continue;
      if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
      const t = p.age / p.life;
      if (p.kind === P.Spark) {
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 45, p.y - p.vy * 45);
        ctx.stroke();
      } else if (p.kind === P.Ember) {
        const flick = 0.7 + 0.3 * Math.sin(p.age * 0.03 + p.rot * 5);
        ctx.globalAlpha = (1 - t) * flick;
        const s = p.size * 3;
        ctx.drawImage(this.glow(p.color), p.x - s, p.y - s, s * 2, s * 2);
      } else if (p.kind === P.Flash) {
        const e = 1 - t;
        ctx.globalAlpha = e * e;
        const s = p.size * (0.6 + t * 0.6);
        ctx.drawImage(this.glow(p.color), p.x - s, p.y - s, s * 2, s * 2);
        ctx.globalAlpha = e * e * e * 0.9;
        const c = s * 0.45;
        ctx.drawImage(this.white, p.x - c, p.y - c, c * 2, c * 2);
      } else if (p.kind === P.Ring) {
        const r = p.size + p.grow * (1 - (1 - t) * (1 - t));
        ctx.globalAlpha = (1 - t) * 0.55;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.5 * (1 - t) + 0.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function rnd(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}

/** '#rrggbb' → 'rgba(r,g,b,a)'. Falls back to the input for other formats. */
function hexA(color: string, a: number): string {
  if (color.length !== 7 || color[0] !== '#') return color;
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Push a hex colour halfway to white, for hot spark cores. */
function lighten(color: string): string {
  if (color.length !== 7 || color[0] !== '#') return color;
  const n = parseInt(color.slice(1), 16);
  const r = ((n >> 16) & 255) + 255 >> 1;
  const g = ((n >> 8) & 255) + 255 >> 1;
  const b = (n & 255) + 255 >> 1;
  return `rgb(${r},${g},${b})`;
}
