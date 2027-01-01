import type { MapType } from '../sim/mapgen';
import type { Camera } from './camera';

/**
 * Falling ash (or snow, on the glacier): a thin screen-space layer of flakes
 * drifting over the battlefield. It is purely cosmetic and costs a few
 * hundred fillRects a frame at most; it thins itself out when frames run
 * slow, and stays off for players who ask for reduced motion.
 *
 * Flakes sit on a wrapping field slightly larger than the screen and move
 * with the camera a touch faster than the ground (parallax), so they read as
 * hanging in the air above the map rather than painted onto it.
 */

interface Flake {
  x: number;
  y: number;
  size: number;
  fall: number;
  sway: number;
  phase: number;
  /** 0..2: which alpha bucket it draws in. */
  shade: number;
  ember: boolean;
}

interface Weather {
  /** Flake colours for the three alpha buckets. */
  colors: [string, string, string];
  ember: string | null;
  /** Share of flakes that are glowing embers. */
  embers: number;
  /** Flakes per 10,000 screen px². */
  density: number;
  fall: [number, number];
  size: [number, number];
}

const ASH: Weather = {
  colors: ['rgba(205,198,188,0.16)', 'rgba(215,208,198,0.28)', 'rgba(228,222,212,0.42)'],
  ember: 'rgba(255,150,60,0.85)',
  embers: 0.05,
  density: 1.1,
  fall: [9, 22],
  size: [0.8, 2.0],
};

const WEATHER: Partial<Record<MapType, Weather>> = {
  glacier: {
    colors: ['rgba(235,242,255,0.22)', 'rgba(240,246,255,0.40)', 'rgba(250,252,255,0.62)'],
    ember: null,
    embers: 0,
    density: 1.5,
    fall: [14, 30],
    size: [1.0, 2.6],
  },
  archipelago: { ...ASH, ember: null, embers: 0, density: 0.6 },
  highlands: { ...ASH, ember: null, embers: 0, density: 0.5, colors: ['rgba(220,226,200,0.14)', 'rgba(226,232,206,0.24)', 'rgba(236,240,216,0.34)'] },
  fortress: { ...ASH, embers: 0.02, density: 0.8 },
  crater: { ...ASH, embers: 0.09, density: 1.3 },
  canyon: { ...ASH, embers: 0.03, density: 0.9, colors: ['rgba(214,180,150,0.15)', 'rgba(222,190,160,0.26)', 'rgba(232,204,176,0.38)'] },
};

const PAD = 24;
const PARALLAX = 1.12;

export class AshLayer {
  private flakes: Flake[] = [];
  private readonly weather: Weather;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private fieldW = 0;
  private fieldH = 0;
  /** 0..1, lowered while frames run slow. */
  private budget = 1;
  private lastMs = 0;
  private seed = 1;

  constructor(mapType: MapType) {
    this.weather = WEATHER[mapType] ?? ASH;
  }

  private rnd(): number {
    // Cosmetic only: a local generator, never the simulation's RNG.
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private layout(viewW: number, viewH: number): void {
    this.fieldW = viewW + PAD * 2;
    this.fieldH = viewH + PAD * 2;
    const want = Math.min(260, Math.round(((viewW * viewH) / 10000) * this.weather.density));
    const w = this.weather;
    while (this.flakes.length < want) {
      const ember = this.rnd() < w.embers;
      this.flakes.push({
        x: this.rnd(),
        y: this.rnd(),
        size: w.size[0] + this.rnd() * (w.size[1] - w.size[0]),
        fall: w.fall[0] + this.rnd() * (w.fall[1] - w.fall[0]),
        sway: 4 + this.rnd() * 10,
        phase: this.rnd() * Math.PI * 2,
        shade: Math.floor(this.rnd() * 3),
        ember,
      });
    }
    this.flakes.length = want;
  }

  /**
   * Draws in screen space (call with an identity transform).
   * @param frameMs the renderer's smoothed frame time, for self-throttling.
   */
  draw(ctx: CanvasRenderingContext2D, cam: Camera, timeMs: number, frameMs: number): void {
    if (this.still) return;
    if (cam.viewW + PAD * 2 !== this.fieldW || cam.viewH + PAD * 2 !== this.fieldH || this.flakes.length === 0) {
      this.layout(cam.viewW, cam.viewH);
    }
    // Back off when the frame is already expensive; recover slowly.
    if (frameMs > 14) this.budget = Math.max(0.25, this.budget - 0.02);
    else if (frameMs < 9) this.budget = Math.min(1, this.budget + 0.005);
    const count = Math.floor(this.flakes.length * this.budget);
    if (count === 0) return;

    const t = timeMs / 1000;
    const dt = this.lastMs ? Math.min(0.1, (timeMs - this.lastMs) / 1000) : 0;
    this.lastMs = timeMs;
    const fw = this.fieldW;
    const fh = this.fieldH;
    const ox = cam.x * cam.zoom * PARALLAX;
    const oy = cam.y * cam.zoom * PARALLAX;
    // Zoomed in, flakes look a little bigger: they are nearer the camera.
    const zs = Math.max(0.8, Math.min(1.6, cam.zoom));

    ctx.save();
    for (let shade = 0; shade < 3; shade++) {
      ctx.fillStyle = this.weather.colors[shade];
      for (let i = 0; i < count; i++) {
        const f = this.flakes[i];
        if (f.ember || f.shade !== shade) continue;
        const p = this.place(f, t, dt, fw, fh, ox, oy);
        const s = f.size * zs;
        ctx.fillRect(p.x, p.y, s, s);
      }
    }
    if (this.weather.ember) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = this.weather.ember;
      for (let i = 0; i < count; i++) {
        const f = this.flakes[i];
        if (!f.ember) continue;
        const p = this.place(f, t, dt, fw, fh, ox, oy);
        // Embers flicker, and drift up as often as down.
        ctx.globalAlpha = 0.45 + 0.55 * Math.abs(Math.sin(t * 3 + f.phase * 5));
        const s = f.size * zs * 1.1;
        ctx.fillRect(p.x, p.y, s, s);
      }
    }
    ctx.restore();
  }

  private pt = { x: 0, y: 0 };

  /** Advances a flake and returns its screen position (shared scratch). */
  private place(f: Flake, t: number, dt: number, fw: number, fh: number, ox: number, oy: number): { x: number; y: number } {
    f.y += ((f.ember ? -0.35 : 1) * f.fall * dt) / fh;
    f.x += (f.fall * 0.35 * dt) / fw; // a steady breeze from the west
    if (f.y > 1) f.y -= 1;
    else if (f.y < 0) f.y += 1;
    if (f.x > 1) f.x -= 1;
    const sx = f.x * fw + Math.sin(t * 0.7 + f.phase) * f.sway - ox;
    const sy = f.y * fh - oy;
    this.pt.x = (((sx % fw) + fw) % fw) - PAD;
    this.pt.y = (((sy % fh) + fh) % fh) - PAD;
    return this.pt;
  }
}
