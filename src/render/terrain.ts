import { Grid, TILE, Terrain } from '../engine/grid';
import { Rng } from '../engine/math';
import { MAP_TYPES, createMatch } from '../sim/mapgen';
import type { MapType } from '../sim/mapgen';
import type { World } from '../sim/world';

/** Time a frame may spend painting terrain chunks before using placeholders. */
/**
 * Terrain painting is sliced into row bands so no single frame pays for a
 * whole chunk (70-90 ms, far more on a slow laptop). Each frame spends at
 * most this much on chunks the camera needs; idle time does the rest.
 */
const FRAME_PAINT_BUDGET_MS = 4;
/** For the first moments of a match, the view fills in faster. */
const STARTUP_PAINT_BUDGET_MS = 40;
const STARTUP_MS = 1500;

/**
 * Procedural terrain, rasterised once per match into fixed-size chunk canvases.
 *
 * The tile grid is turned into smooth scalar fields (smoothstep-interpolated
 * tile indicators, nudged by value noise) so rock and rough ground get rounded,
 * organic outlines instead of stair-steps. The 0.5 contour of each field runs
 * along the tile edges, so what you see still matches what blocks movement.
 *
 * Rock reads as a raised mesa in three-quarter view: a lit, bevelled top face,
 * a shaded cliff wall along its southern footprint, and a soft cast shadow on
 * the ground to the south-east. A per-pixel pass paints the materials; a
 * vector pass then scatters cracks, drifts, stones and rubble on top.
 */

/** Side of one cached chunk, in world units. */
export const CHUNK = 256;
/** Overlap, in px, painted around each chunk. */
const GUTTER = 1;
/** Ground blast marks allowed per chunk over a match. */
const MAX_BLASTS_PER_CHUNK = 28;
/** Height of the cliff wall drawn along the south edge of rock, in px. */
const CLIFF = 12;
/** Lattice spacing and padding (in cells) of the cached terrain fields. */
const FSTEP = 3;
const FPAD = 8;
/** Half-width, in field units, of the anti-aliasing band at thresholds. */
const AA = 0.04;

type RGB = [number, number, number];

interface TerrainPalette {
  groundA: RGB;
  groundB: RGB;
  drift: RGB;
  grit: number;
  rough: RGB;
  roughB: RGB;
  roughStyle: 'rubble' | 'water' | 'ice';
  stone: RGB;
  rockTop: RGB;
  rockHi: RGB;
  rockLo: RGB;
  wall: RGB;
  wallDark: RGB;
  strata: number;
  crack: string;
  paving: boolean;
  craters: number;
  /** Minimap / fog tint for unexplored ground. */
  void: string;
  /** Scorch decal colour. */
  scorch: string;
  /** Broad mineral stains that break up open ground (rust, ochre, moss). */
  tint?: RGB;
  /** Share of 7 px cells holding a lit pebble. */
  pebbles?: number;
}

/** Stains and pebbles per map; unlisted maps get a neutral default. */
const GROUND_EXTRA: Record<string, { tint: RGB; pebbles: number }> = {
  ashfall: { tint: [98, 72, 52], pebbles: 0.07 },
  canyon: { tint: [112, 74, 48], pebbles: 0.06 },
  archipelago: { tint: [74, 82, 54], pebbles: 0.05 },
  fortress: { tint: [70, 64, 58], pebbles: 0.04 },
  crater: { tint: [100, 64, 44], pebbles: 0.08 },
  glacier: { tint: [118, 126, 138], pebbles: 0.02 },
  highlands: { tint: [80, 86, 52], pebbles: 0.06 },
};

export const TERRAIN_PALETTES: Record<MapType, TerrainPalette> = {
  // Grey-brown volcanic ash, dark basalt mesas.
  ashfall: {
    groundA: [70, 67, 63],
    groundB: [54, 53, 56],
    drift: [104, 100, 94],
    grit: 9,
    rough: [58, 51, 44],
    roughB: [44, 39, 35],
    roughStyle: 'rubble',
    stone: [112, 104, 94],
    rockTop: [76, 74, 79],
    rockHi: [124, 122, 128],
    rockLo: [36, 36, 42],
    wall: [40, 37, 39],
    wallDark: [17, 16, 19],
    strata: 0.25,
    crack: 'rgba(14,12,12,0.55)',
    paving: false,
    craters: 0.006,
    void: '#07080b',
    scorch: '12,10,9',
  },
  // Dusty red sandstone gorge with banded cliff walls.
  canyon: {
    groundA: [82, 60, 44],
    groundB: [64, 49, 39],
    drift: [132, 100, 72],
    grit: 10,
    rough: [76, 55, 40],
    roughB: [58, 42, 32],
    roughStyle: 'rubble',
    stone: [140, 104, 76],
    rockTop: [122, 76, 52],
    rockHi: [184, 128, 88],
    rockLo: [70, 40, 30],
    wall: [92, 52, 36],
    wallDark: [40, 22, 17],
    strata: 1,
    crack: 'rgba(30,14,8,0.5)',
    paving: false,
    craters: 0.001,
    void: '#0b0706',
    scorch: '20,10,6',
  },
  // Lichen-grey islands in shallow, murky water.
  archipelago: {
    groundA: [60, 66, 56],
    groundB: [47, 53, 49],
    drift: [96, 104, 86],
    grit: 8,
    rough: [26, 56, 64],
    roughB: [9, 24, 34],
    roughStyle: 'water',
    stone: [108, 112, 100],
    rockTop: [92, 98, 100],
    rockHi: [150, 158, 160],
    rockLo: [34, 40, 44],
    wall: [36, 42, 44],
    wallDark: [14, 18, 20],
    strata: 0.3,
    crack: 'rgba(10,16,14,0.45)',
    paving: false,
    craters: 0.002,
    void: '#05080a',
    scorch: '10,12,10',
  },
  // Cold slate, cracked paving slabs and concrete rubble.
  fortress: {
    groundA: [56, 59, 65],
    groundB: [44, 47, 53],
    drift: [92, 96, 104],
    grit: 8,
    rough: [62, 60, 58],
    roughB: [44, 43, 44],
    roughStyle: 'rubble',
    stone: [118, 120, 124],
    rockTop: [94, 98, 108],
    rockHi: [150, 156, 170],
    rockLo: [38, 40, 48],
    wall: [40, 42, 50],
    wallDark: [16, 17, 22],
    strata: 0.5,
    crack: 'rgba(8,10,14,0.55)',
    paving: true,
    craters: 0.003,
    void: '#06070a',
    scorch: '10,10,12',
  },
  // Charred basalt around an old impact, ash slopes and rust-red cracks.
  crater: {
    groundA: [58, 52, 49],
    groundB: [44, 40, 40],
    drift: [98, 86, 76],
    grit: 9,
    rough: [70, 52, 41],
    roughB: [50, 38, 32],
    roughStyle: 'rubble',
    stone: [104, 90, 80],
    rockTop: [52, 47, 51],
    rockHi: [108, 96, 100],
    rockLo: [24, 21, 25],
    wall: [36, 28, 27],
    wallDark: [13, 10, 11],
    strata: 0.6,
    crack: 'rgba(70,24,10,0.5)',
    paving: false,
    craters: 0.009,
    void: '#080606',
    scorch: '14,8,6',
  },
  // Twilight snowfield, blue ice and dark frozen crags.
  glacier: {
    groundA: [96, 104, 114],
    groundB: [80, 88, 100],
    drift: [156, 166, 178],
    grit: 7,
    rough: [104, 136, 158],
    roughB: [58, 88, 116],
    roughStyle: 'ice',
    stone: [140, 150, 162],
    rockTop: [72, 82, 98],
    rockHi: [162, 176, 196],
    rockLo: [30, 36, 50],
    wall: [44, 52, 68],
    wallDark: [18, 22, 32],
    strata: 0.35,
    crack: 'rgba(20,30,46,0.45)',
    paving: false,
    craters: 0.001,
    void: '#06080c',
    scorch: '16,18,22',
  },
  // Moss-green uplands, weathered sandstone mesas and loose scree.
  highlands: {
    groundA: [62, 70, 52],
    groundB: [50, 58, 44],
    drift: [98, 108, 78],
    grit: 9,
    rough: [76, 74, 63],
    roughB: [57, 57, 49],
    roughStyle: 'rubble',
    stone: [122, 118, 104],
    rockTop: [96, 90, 76],
    rockHi: [152, 144, 122],
    rockLo: [42, 40, 34],
    wall: [58, 50, 40],
    wallDark: [24, 21, 17],
    strata: 0.8,
    crack: 'rgba(18,18,12,0.5)',
    paving: false,
    craters: 0.002,
    void: '#060805',
    scorch: '12,12,8',
  },
};

// ---------------------------------------------------------------------------
// Noise
// ---------------------------------------------------------------------------

const NT = 256;
const NT_MASK = NT - 1;

/** A tileable fBm value-noise texture, sampled at several scales. */
function buildNoiseTexture(rng: Rng): Float32Array {
  const out = new Float32Array(NT * NT);
  let amp = 1;
  let total = 0;
  for (const period of [8, 16, 32, 64]) {
    const lat = new Float32Array(period * period);
    for (let i = 0; i < lat.length; i++) lat[i] = rng.next();
    const cell = NT / period;
    for (let y = 0; y < NT; y++) {
      const fy = y / cell;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % period) * period;
      const r1 = ((y0 + 1) % period) * period;
      for (let x = 0; x < NT; x++) {
        const fx = x / cell;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const c0 = x0 % period;
        const c1 = (x0 + 1) % period;
        const a = lat[r0 + c0] + (lat[r0 + c1] - lat[r0 + c0]) * sx;
        const b = lat[r1 + c0] + (lat[r1 + c1] - lat[r1 + c0]) * sx;
        out[y * NT + x] += (a + (b - a) * sy) * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  // Stretch to roughly 0..1.
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < out.length; i++) {
    out[i] /= total;
    if (out[i] < lo) lo = out[i];
    if (out[i] > hi) hi = out[i];
  }
  const span = hi - lo || 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / span;
  // Summed octaves bunch up around the middle; equalise the histogram so the
  // texture spans the full range evenly and amplitudes mean what they say.
  const order = new Uint32Array(out.length);
  for (let i = 0; i < order.length; i++) order[i] = i;
  const sorted = Array.from(order).sort((p, q) => out[p] - out[q]);
  const eq = new Float32Array(out.length);
  for (let r = 0; r < sorted.length; r++) eq[sorted[r]] = r / (sorted.length - 1);
  return eq;
}

function sampler(tex: Float32Array): (x: number, y: number) => number {
  return (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const xa = x0 & NT_MASK;
    const xb = (x0 + 1) & NT_MASK;
    const ya = (y0 & NT_MASK) * NT;
    const yb = ((y0 + 1) & NT_MASK) * NT;
    const a = tex[ya + xa];
    const b = tex[ya + xb];
    const c = tex[yb + xa];
    const d = tex[yb + xb];
    const top = a + (b - a) * fx;
    return top + (c + (d - c) * fx - top) * fy;
  };
}

/** Cheap per-pixel hash in [0, 1) for grain. */
function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** One separable [1 2 1] / 4 blur pass, in place. */
function blur121(a: Float32Array, w: number, h: number): void {
  const t = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = a[y * w + (x > 0 ? x - 1 : 0)];
      const r = a[y * w + (x < w - 1 ? x + 1 : w - 1)];
      t[y * w + x] = (l + 2 * a[y * w + x] + r) * 0.25;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = t[(y > 0 ? y - 1 : 0) * w + x];
      const d = t[(y < h - 1 ? y + 1 : h - 1) * w + x];
      a[y * w + x] = (u + 2 * t[y * w + x] + d) * 0.25;
    }
  }
}

function smooth01(e0: number, e1: number, v: number): number {
  const t = v <= e0 ? 0 : v >= e1 ? 1 : (v - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Map-type detection (fallback when the caller does not say)
// ---------------------------------------------------------------------------

/**
 * Re-runs map generation for each type with the same seed and roster and picks
 * the one whose terrain matches. Only used when the caller did not pass the
 * map type; costs a few milliseconds once per match.
 */
export function detectMapType(world: World, seed: number): MapType {
  const players = world.playerIds.map((id) => {
    const p = world.players[id];
    return { id, faction: p.faction, team: p.team, isAI: true };
  });
  const target = world.grid.terrain;
  let best: MapType = 'ashfall';
  let bestScore = -1;
  for (const mt of MAP_TYPES) {
    try {
      const probe = createMatch({ seed, players, mapType: mt }).grid.terrain;
      if (probe.length !== target.length) continue;
      let same = 0;
      for (let i = 0; i < target.length; i++) if (probe[i] === target[i]) same++;
      if (same > bestScore) {
        bestScore = same;
        best = mt;
      }
    } catch {
      // A roster the generator rejects just cannot be this type.
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Terrain layer
// ---------------------------------------------------------------------------

const cache = new WeakMap<Grid, TerrainLayer>();

/** One shared terrain raster per grid, so the minimap can reuse it. */
export function terrainFor(grid: Grid, seed: number, mapType: MapType): TerrainLayer {
  let layer = cache.get(grid);
  if (!layer || layer.mapType !== mapType) {
    layer = new TerrainLayer(grid, seed, mapType);
    cache.set(grid, layer);
  }
  return layer;
}

export function cachedTerrain(grid: Grid): TerrainLayer | undefined {
  return cache.get(grid);
}

export class TerrainLayer {
  readonly cols: number;
  readonly rows: number;
  /** Chunk canvases, painted on first use (or in idle time); null until then. */
  readonly chunks: Array<HTMLCanvasElement | null> = [];
  readonly pal: TerrainPalette;
  /** Milliseconds spent on setup, and on painting chunks so far. */
  readonly buildMs: number;
  paintMs = 0;
  private built = 0;
  private idleQueued = false;
  /** Chunks part-way through painting, a band at a time, by index. */
  private partials = new Map<number, { index: number; canvas: HTMLCanvasElement; img: ImageData; row: number }>();
  /** Unpainted chunks the camera wanted this frame, painted before the rest. */
  private wanted: number[] = [];
  private readonly bornAt = performance.now();
  /** Vector details, bucketed by the chunks they overlap. */
  private details: Array<Array<(ctx: CanvasRenderingContext2D) => void>> = [];
  /** Decals stamped before their chunk was painted. */
  private blastCount = new Map<number, number>();
  private pendingStamps: Array<Array<(ctx: CanvasRenderingContext2D) => void>> = [];

  private rockInd: Float32Array;
  /** Blurred, re-contrasted rock indicator: smooth diagonals, same straight edges. */
  private rockSoft: Float32Array;
  private roughInd: Float32Array;
  private noise: (x: number, y: number) => number;
  private gw: number;
  private gh: number;

  constructor(
    private grid: Grid,
    seed: number,
    readonly mapType: MapType,
  ) {
    const t0 = performance.now();
    this.pal = TERRAIN_PALETTES[mapType] ?? TERRAIN_PALETTES.ashfall;
    const extra = GROUND_EXTRA[mapType] ?? { tint: this.pal.drift, pebbles: 0.08 };
    this.pal = { ...this.pal, tint: this.pal.tint ?? extra.tint, pebbles: this.pal.pebbles ?? extra.pebbles };
    this.gw = grid.w;
    this.gh = grid.h;
    this.cols = Math.ceil(grid.worldW / CHUNK);
    this.rows = Math.ceil(grid.worldH / CHUNK);

    const rng = new Rng((seed ^ 0x2c1b3c6d) >>> 0);
    this.noise = sampler(buildNoiseTexture(rng));

    this.rockInd = new Float32Array(grid.w * grid.h);
    this.roughInd = new Float32Array(grid.w * grid.h);
    for (let i = 0; i < grid.terrain.length; i++) {
      this.rockInd[i] = grid.terrain[i] === Terrain.Rock ? 1 : 0;
      this.roughInd[i] = grid.terrain[i] === Terrain.Rough ? 1 : 0;
    }

    // Rough ground is soft at the edges anyway: blur its indicator once so
    // diagonal staircases of tiles read as smooth shorelines and slopes.
    // (Rock stays exact, since its outline is what blocks movement.)
    blur121(this.roughInd, grid.w, grid.h);
    // Diagonal runs of rock tiles are staircases in the grid. Mixing the
    // exact indicator with a blurred, re-sharpened copy halves the zigzag
    // while leaving straight edges (and so the walkable outline) in place.
    this.rockSoft = Float32Array.from(this.rockInd);
    blur121(this.rockSoft, grid.w, grid.h);
    for (let i = 0; i < this.rockSoft.length; i++) this.rockSoft[i] = smooth01(0.12, 0.88, this.rockSoft[i]);
    this.buildFields();
    for (let i = 0; i < this.cols * this.rows; i++) {
      this.chunks.push(null);
      this.details.push([]);
      this.pendingStamps.push([]);
    }
    this.collectDetails(new Rng((seed ^ 0x51ed270b) >>> 0));
    this.buildMs = performance.now() - t0;
  }

  /** Paints one chunk (pixels, then details, then any queued decals). */
  /** Paints a chunk to completion right now (tooling, and stamps). */
  private ensure(index: number): HTMLCanvasElement {
    const have = this.chunks[index];
    if (have) return have;
    const job = this.partials.get(index) ?? this.beginChunk(index);
    this.paintJob(job, Infinity);
    return this.chunks[index]!;
  }

  private beginChunk(index: number): { index: number; canvas: HTMLCanvasElement; img: ImageData; row: number } {
    const cx = index % this.cols;
    const cy = (index / this.cols) | 0;
    const c = document.createElement('canvas');
    // A one-pixel gutter on every side lets neighbouring chunks overlap, so
    // fractional zoom never opens a hairline seam between them.
    c.width = Math.min(CHUNK, this.grid.worldW - cx * CHUNK) + GUTTER * 2;
    c.height = Math.min(CHUNK, this.grid.worldH - cy * CHUNK) + GUTTER * 2;
    const ctx = c.getContext('2d');
    const img = ctx ? ctx.createImageData(c.width, c.height) : new ImageData(c.width, c.height);
    const job = { index, canvas: c, img, row: 0 };
    this.partials.set(index, job);
    return job;
  }

  /**
   * Paints for up to `budgetMs`: camera-wanted chunks first, then any chunk
   * already started, then the rest of the map. Returns false when there is
   * nothing left to paint.
   */
  private paintSlice(budgetMs: number): boolean {
    const t0 = performance.now();
    for (;;) {
      const index = this.pick();
      if (index < 0) return false;
      const job = this.partials.get(index) ?? this.beginChunk(index);
      this.paintJob(job, budgetMs - (performance.now() - t0));
      if (performance.now() - t0 >= budgetMs) {
        this.paintMs += performance.now() - t0;
        return true;
      }
    }
  }

  private pick(): number {
    for (const i of this.wanted) if (!this.chunks[i]) return i;
    for (const i of this.partials.keys()) return i;
    return this.chunks.indexOf(null);
  }

  /** Paints bands of one chunk until it is done or the budget runs out. */
  private paintJob(job: { index: number; canvas: HTMLCanvasElement; img: ImageData; row: number }, budgetMs: number): void {
    const t0 = performance.now();
    const ox = (job.index % this.cols) * CHUNK - GUTTER;
    const oy = ((job.index / this.cols) | 0) * CHUNK - GUTTER;
    const H = job.canvas.height;
    // Rows cost roughly a third of a millisecond each; check the clock every
    // few so a slice ends close to its budget.
    while (job.row < H) {
      const end = Math.min(H, job.row + 4);
      this.paintRows(job.img, ox, oy, job.row, end);
      job.row = end;
      if (performance.now() - t0 >= budgetMs) break;
    }
    if (job.row >= H) this.finishChunk(job);
  }

  private finishChunk(job: { index: number; canvas: HTMLCanvasElement; img: ImageData }): void {
    const index = job.index;
    const cx = index % this.cols;
    const cy = (index / this.cols) | 0;
    const ctx = job.canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(job.img, 0, 0);
      ctx.save();
      ctx.translate(GUTTER - cx * CHUNK, GUTTER - cy * CHUNK);
      for (const d of this.details[index]) d(ctx);
      for (const d of this.pendingStamps[index]) d(ctx);
      ctx.restore();
    }
    this.details[index] = [];
    this.pendingStamps[index] = [];
    this.chunks[index] = job.canvas;
    this.built++;
    this.partials.delete(index);
  }

  get complete(): boolean {
    return this.built >= this.chunks.length;
  }

  /** Paints every chunk now (used by tooling; gameplay paints lazily). */
  ensureAll(): void {
    for (let i = 0; i < this.chunks.length; i++) this.ensure(i);
  }

  /**
   * Paints the rest of the map in browser idle time, a chunk at a time, so
   * panning never meets an unpainted chunk and the match starts instantly.
   */
  private queueIdle(): void {
    if (this.idleQueued || this.complete) return;
    this.idleQueued = true;
    const ric = (globalThis as { requestIdleCallback?: (cb: (d: { timeRemaining(): number }) => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const run = (deadline: { timeRemaining(): number } | null) => {
      this.idleQueued = false;
      // Use what idle time there is; when the page is never idle (the
      // timeout fired) paint one small slice so the fill still creeps on.
      const left = deadline ? deadline.timeRemaining() - 1 : 0;
      this.paintSlice(Math.max(3, left));
      this.queueIdle();
    };
    // Slices are small, so a short timeout keeps the fill moving on a busy
    // page without ever costing a visible hitch.
    if (ric) ric(run, { timeout: 250 });
    else setTimeout(() => run(null), 30);
  }

  // --- fields --------------------------------------------------------------

  /**
   * The rock and rough fields are expensive (warp + noise + interpolation), so
   * they are evaluated once on a coarse lattice and bilinearly sampled per
   * pixel. Both are smooth at this scale, so nothing visible is lost.
   */
  private rg = new Float32Array(0);
  private qg = new Float32Array(0);
  private fw = 0;
  private fh = 0;

  private buildFields(): void {
    const fw = Math.ceil(this.grid.worldW / FSTEP) + FPAD * 2 + 2;
    const fh = Math.ceil(this.grid.worldH / FSTEP) + FPAD * 2 + 2;
    this.fw = fw;
    this.fh = fh;
    this.rg = new Float32Array(fw * fh);
    this.qg = new Float32Array(fw * fh);
    for (let j = 0; j < fh; j++) {
      const wy = (j - FPAD) * FSTEP;
      for (let i = 0; i < fw; i++) {
        const wx = (i - FPAD) * FSTEP;
        this.rg[j * fw + i] = this.rock(wx, wy);
        this.qg[j * fw + i] = this.rough(wx, wy);
      }
    }
  }

  private sampleField(arr: Float32Array, wx: number, wy: number): number {
    const fw = this.fw;
    let fx = wx / FSTEP + FPAD;
    let fy = wy / FSTEP + FPAD;
    if (fx < 0) fx = 0;
    if (fy < 0) fy = 0;
    let i = fx | 0;
    let j = fy | 0;
    if (i > fw - 2) i = fw - 2;
    if (j > this.fh - 2) j = this.fh - 2;
    const tx = fx - i;
    const ty = fy - j;
    const o = j * fw + i;
    const a = arr[o];
    const b = arr[o + 1];
    const top = a + (b - a) * tx;
    const c = arr[o + fw];
    const bot = c + (arr[o + fw + 1] - c) * tx;
    return top + (bot - top) * ty;
  }

  /** Rock field at a world point; > 0.5 is rock. */
  private R(wx: number, wy: number): number {
    return this.sampleField(this.rg, wx, wy);
  }

  /** Rough field at a world point; > 0.5 is rough. */
  private Q(wx: number, wy: number): number {
    return this.sampleField(this.qg, wx, wy);
  }

  /** Smoothstep-bilinear sample of a tile indicator at world position. */
  private field(ind: Float32Array, wx: number, wy: number): number {
    const u = wx / TILE - 0.5;
    const v = wy / TILE - 0.5;
    let i = Math.floor(u);
    let j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const gw = this.gw;
    const gh = this.gh;
    const i1 = i + 1 >= gw ? gw - 1 : i + 1;
    const j1 = j + 1 >= gh ? gh - 1 : j + 1;
    if (i < 0) i = 0;
    if (j < 0) j = 0;
    const a = ind[j * gw + i];
    const b = ind[j * gw + i1];
    const c = ind[j1 * gw + i];
    const d = ind[j1 * gw + i1];
    const su = fu * fu * (3 - 2 * fu);
    const sv = fv * fv * (3 - 2 * fv);
    const top = a + (b - a) * su;
    const bot = c + (d - c) * su;
    return top + (bot - top) * sv;
  }

  /** Rock field with edge wobble; > 0.5 is rock. */
  private rock(wx: number, wy: number): number {
    const n = this.noise;
    // Domain warp first, so straight tile edges wander like eroded stone.
    const ux = wx + (n(wx * 0.05 + 300, wy * 0.05) - 0.5) * 16;
    const uy = wy + (n(wx * 0.05, wy * 0.05 + 300) - 0.5) * 16;
    return (
      this.field(this.rockInd, ux, uy) * 0.3 +
      this.field(this.rockSoft, ux, uy) * 0.7 +
      (n(wx * 0.11, wy * 0.11) - 0.5) * 0.34 +
      (n(wx * 0.28 + 91, wy * 0.28 + 37) - 0.5) * 0.12
    );
  }

  private rough(wx: number, wy: number): number {
    const n = this.noise;
    const ux = wx + (n(wx * 0.035 + 500, wy * 0.035) - 0.5) * 40;
    const uy = wy + (n(wx * 0.035, wy * 0.035 + 500) - 0.5) * 40;
    return this.field(this.roughInd, ux, uy) + (n(wx * 0.1 + 13, wy * 0.1 + 71) - 0.5) * 0.4;
  }

  // --- pixel pass ----------------------------------------------------------

  /** Fills rows [rowStart, rowEnd) of a chunk image whose top-left is (ox, oy). */
  private paintRows(img: ImageData, ox: number, oy: number, rowStart: number, rowEnd: number): void {
    const W = img.width;
    const data = img.data;
    const p = this.pal;
    const col = this.col;
    for (let py = rowStart; py < rowEnd; py++) {
      const wy = oy + py + 0.5;
      for (let px = 0; px < W; px++) {
        const wx = ox + px + 0.5;
        const grain = (hash2(wx, wy) - 0.5) * p.grit;
        const rk = this.R(wx, wy);
        let r: number;
        let g: number;
        let b: number;
        // Pixels within a hair of a threshold blend both materials, so rock
        // outlines and cliff lips are anti-aliased rather than jagged.
        if (rk >= 0.5 + AA) {
          this.rockPx(wx, wy, rk, grain);
          r = col[0];
          g = col[1];
          b = col[2];
        } else if (rk <= 0.5 - AA) {
          this.groundPx(wx, wy, rk, grain);
          r = col[0];
          g = col[1];
          b = col[2];
        } else {
          this.rockPx(wx, wy, rk, grain);
          const r1 = col[0];
          const g1 = col[1];
          const b1 = col[2];
          this.groundPx(wx, wy, rk, grain);
          const c = (rk - (0.5 - AA)) / (2 * AA);
          r = col[0] + (r1 - col[0]) * c;
          g = col[1] + (g1 - col[1]) * c;
          b = col[2] + (b1 - col[2]) * c;
        }
        const o = (py * W + px) * 4;
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
        data[o + 3] = 255;
      }
    }
  }

  /** Scratch colour written by the per-pixel material helpers. */
  private col = new Float32Array(3);

  /** Rock: top face or cliff wall, blended across the wall's top edge. */
  private rockPx(wx: number, wy: number, rk: number, grain: number): void {
    const gx = (this.R(wx + 2, wy) - this.R(wx - 2, wy)) * (TILE / 4);
    const gy = (this.R(wx, wy + 2) - this.R(wx, wy - 2)) * (TILE / 4);
    const up = this.R(wx, wy + CLIFF);
    if (up >= 0.5 + AA) {
      this.topPx(wx, wy, rk, gx, gy, grain);
    } else if (up <= 0.5 - AA) {
      this.wallPx(wx, wy, gx, grain);
    } else {
      this.topPx(wx, wy, rk, gx, gy, grain);
      const r = this.col[0];
      const g = this.col[1];
      const b = this.col[2];
      this.wallPx(wx, wy, gx, grain);
      const c = (up - (0.5 - AA)) / (2 * AA);
      this.col[0] += (r - this.col[0]) * c;
      this.col[1] += (g - this.col[1]) * c;
      this.col[2] += (b - this.col[2]) * c;
    }
  }

  private topPx(wx: number, wy: number, rk: number, gx: number, gy: number, grain: number): void {
    const p = this.pal;
    const n = this.noise;
    let r: number;
    let g: number;
    let b: number;
    // --- rock top: bevelled, lit from the north-west ---
    const bevel = 1 - smooth01(0.5, 0.8, rk);
    const lit = (0.55 * gx + 0.85 * gy) * bevel * 1.1;
    const broad = n(wx * 0.07 + 40, wy * 0.07 + 10);
    const facet = n(wx * 0.32 + 17, wy * 0.32 + 29);
    const vein = Math.abs(n(wx * 0.6 + 7, wy * 0.6 + 3) - 0.5);
    let t = 0.35 + (broad - 0.5) * 0.5 + (facet - 0.5) * 0.45;
    r = p.rockTop[0];
    g = p.rockTop[1];
    b = p.rockTop[2];
    if (lit > 0) {
      const k = Math.min(1, lit);
      r += (p.rockHi[0] - r) * k;
      g += (p.rockHi[1] - g) * k;
      b += (p.rockHi[2] - b) * k;
    } else {
      const k = Math.min(1, -lit * 1.2);
      r += (p.rockLo[0] - r) * k;
      g += (p.rockLo[1] - g) * k;
      b += (p.rockLo[2] - b) * k;
    }
    t = 0.8 + t * 0.4;
    if (vein < 0.03) t *= 0.62 + vein * 10;
    r = r * t + grain * 1.6;
    g = g * t + grain * 1.6;
    b = b * t + grain * 1.6;
    this.col[0] = r;
    this.col[1] = g;
    this.col[2] = b;
  }

  private wallPx(wx: number, wy: number, gx: number, grain: number): void {
    const p = this.pal;
    const n = this.noise;
    let r: number;
    let g: number;
    let b: number;
    // --- cliff wall: darker toward the base, lip at the top ---
    // Soft steps (not booleans), so the shading bands stay anti-aliased.
    const lipK = smooth01(0.5 - AA, 0.5 + AA, this.R(wx, wy + CLIFF - 2));
    const m =
      smooth01(0.5 - AA, 0.5 + AA, this.R(wx, wy + 3)) +
      smooth01(0.5 - AA, 0.5 + AA, this.R(wx, wy + CLIFF * 0.5)) +
      lipK;
    const k = m / 3;
    r = p.wallDark[0] + (p.wall[0] - p.wallDark[0]) * k;
    g = p.wallDark[1] + (p.wall[1] - p.wallDark[1]) * k;
    b = p.wallDark[2] + (p.wall[2] - p.wallDark[2]) * k;
    // Vertical weathering streaks and horizontal strata.
    const streak = n(wx * 0.5 + 3, wy * 0.04 + 11) - 0.5;
    const band = Math.sin(wy * 0.95 + n(wx * 0.05, wy * 0.05) * 6) * p.strata;
    const s = 1 + streak * 0.35 + band * 0.1;
    r *= s;
    g *= s;
    b *= s;
    // East/west facing sides of the wall pick up the light a little.
    const side = gx * 0.25;
    r += side * 14;
    g += side * 14;
    b += side * 14;
    // Bright lip right under the top face's edge.
    const lipHi = lipK * (1 - smooth01(0.5 - AA, 0.5 + AA, this.R(wx, wy + CLIFF - 0.8)));
    r += 26 * lipHi;
    g += 26 * lipHi;
    b += 26 * lipHi;
    r += grain * 0.6;
    g += grain * 0.6;
    b += grain * 0.6;
    this.col[0] = r;
    this.col[1] = g;
    this.col[2] = b;
  }

  private groundPx(wx: number, wy: number, rk: number, grain: number): void {
    const p = this.pal;
    const n = this.noise;
    const water = p.roughStyle === 'water';
    const ice = p.roughStyle === 'ice';
    const [gAr, gAg, gAb] = p.groundA;
    const [gBr, gBg, gBb] = p.groundB;
    let r: number;
    let g: number;
    let b: number;
    // --- open ground ---
    const broad = n(wx * 0.045, wy * 0.045);
    const mid = n(wx * 0.19 + 50, wy * 0.19 + 20);
    const mix = smooth01(0.3, 0.7, broad);
    r = gAr + (gBr - gAr) * mix;
    g = gAg + (gBg - gAg) * mix;
    b = gAb + (gBb - gAb) * mix;
    let lum = 0.92 + (mid - 0.5) * 0.22;

    // Wind-blown ash drifts: stretched noise along a diagonal.
    const du = wx * 0.8 + wy * 0.6;
    const dv = wy * 0.8 - wx * 0.6;
    const dn = n(du * 0.16 + 11, dv * 0.55 + 23);
    const patch = smooth01(0.5, 0.78, n(wx * 0.025 + 7, wy * 0.025 + 3));
    const drift = smooth01(0.7, 0.96, dn) * patch * 0.16;

    if (p.paving) {
      // Old slabs: a faint seam every two tiles and a per-slab tone.
      const sx = Math.floor(wx / 48);
      const sy = Math.floor(wy / 48);
      lum += (hash2(sx * 7 + 3, sy * 13 + 5) - 0.5) * 0.09;
      const ex = wx - sx * 48;
      const ey = wy - sy * 48;
      if ((ex < 1.2 || ey < 1.2) && n(wx * 0.3, wy * 0.3) > 0.42) lum *= 0.8;
      else if ((ex < 2.4 || ey < 2.4) && n(wx * 0.3, wy * 0.3) > 0.42) lum *= 1.05;
    }

    // Broad mineral stains: slow noise, so they read as patches of colour
    // across a base rather than as grain.
    if (p.tint) {
      const st = smooth01(0.45, 0.8, n(wx * 0.011 + 91, wy * 0.011 + 37)) * 0.62;
      r += (p.tint[0] - r) * st;
      g += (p.tint[1] - g) * st;
      b += (p.tint[2] - b) * st;
    }

    r = r * lum;
    g = g * lum;
    b = b * lum;
    r += (p.drift[0] - r) * drift;
    g += (p.drift[1] - g) * drift;
    b += (p.drift[2] - b) * drift;

    // Rough ground blends in on its own soft field.
    const rf = this.Q(wx, wy);
    if (rf > 0.38) {
      const m = smooth01(0.42, 0.58, rf);
      let qr: number;
      let qg: number;
      let qb: number;
      if (water) {
        const depth = smooth01(0.5, 1.05, rf);
        qr = p.rough[0] + (p.roughB[0] - p.rough[0]) * depth;
        qg = p.rough[1] + (p.roughB[1] - p.rough[1]) * depth;
        qb = p.rough[2] + (p.roughB[2] - p.rough[2]) * depth;
        const ripple = n(wx * 0.06 + 200, wy * 0.6 + 100);
        const wav = Math.abs(ripple - 0.5) < 0.035 ? 1 : 0;
        const sheen = (n(wx * 0.12 + 30, wy * 0.12 + 60) - 0.5) * 0.3;
        qr = qr * (1 + sheen) + wav * 14;
        qg = qg * (1 + sheen) + wav * 18;
        qb = qb * (1 + sheen) + wav * 18;
        // Pale shoreline where water meets land.
        const shore = 1 - Math.min(1, Math.abs(rf - 0.52) / 0.06);
        if (shore > 0) {
          qr += (120 - qr) * shore * 0.35;
          qg += (132 - qg) * shore * 0.35;
          qb += (124 - qb) * shore * 0.35;
        }
      } else if (ice) {
        // Clearer toward the middle, milky near the edge.
        const depth = smooth01(0.5, 1.1, rf) * 0.8;
        qr = p.rough[0] + (p.roughB[0] - p.rough[0]) * depth;
        qg = p.rough[1] + (p.roughB[1] - p.rough[1]) * depth;
        qb = p.rough[2] + (p.roughB[2] - p.rough[2]) * depth;
        // Long wind-polished streaks, and thin white pressure cracks.
        const streak = (n(wx * 0.015 + wy * 0.04 + 300, wy * 0.015 - wx * 0.008 + 50) - 0.5) * 0.34;
        const ck = n(wx * 0.08 + 400, wy * 0.08 + 500);
        const crack = Math.abs(ck - 0.5) < 0.01 ? 1 : 0;
        const fleck = hash2(wx * 7 + 3, wy * 7 + 9) > 0.985 ? 1 : 0;
        qr = qr * (1 + streak) + crack * 46 + fleck * 30;
        qg = qg * (1 + streak) + crack * 50 + fleck * 30;
        qb = qb * (1 + streak) + crack * 52 + fleck * 30;
        // Snow banked up where the ice meets land.
        const shore = 1 - Math.min(1, Math.abs(rf - 0.5) / 0.08);
        if (shore > 0) {
          qr += (178 - qr) * shore * 0.55;
          qg += (188 - qg) * shore * 0.55;
          qb += (198 - qb) * shore * 0.55;
        }
      } else {
        const blot = n(wx * 0.9 + 70, wy * 0.9 + 90);
        const t = smooth01(0.35, 0.65, blot);
        qr = p.rough[0] + (p.roughB[0] - p.rough[0]) * t;
        qg = p.rough[1] + (p.roughB[1] - p.rough[1]) * t;
        qb = p.rough[2] + (p.roughB[2] - p.rough[2]) * t;
        const g2 = (hash2(wx * 3 + 1, wy * 5 + 2) - 0.5) * 22;
        qr += g2;
        qg += g2;
        qb += g2;
      }
      r += (qr - r) * m;
      g += (qg - g) * m;
      b += (qb - b) * m;
    }

    // Pebbles: one small stone in some 7 px cells, lit from the north-west
    // like the rock, with a soft shadow to the south-east. Not on water/ice.
    const peb = p.pebbles ?? 0;
    if (peb > 0 && (rf < 0.45 || !(water || ice))) {
      const cs = 7;
      const cx = Math.floor(wx / cs);
      const cy = Math.floor(wy / cs);
      if (hash2(cx * 17 + 5, cy * 31 + 7) < peb) {
        const px0 = (cx + 0.3 + hash2(cx + 9, cy + 3) * 0.4) * cs;
        const py0 = (cy + 0.3 + hash2(cx + 4, cy + 11) * 0.4) * cs;
        const rad = 0.9 + hash2(cx + 2, cy + 8) * 1.5;
        const dx = wx - px0;
        const dy = wy - py0;
        const d = Math.sqrt(dx * dx + dy * dy);
        const sd = Math.sqrt((dx - 0.9) * (dx - 0.9) + (dy - 1.1) * (dy - 1.1));
        const shadow = Math.max(0, Math.min(1, (rad + 0.6 - sd) * 0.9));
        const k = 1 - shadow * 0.38;
        r *= k;
        g *= k;
        b *= k;
        const cover = Math.max(0, Math.min(1, (rad - d) * 1.6));
        if (cover > 0) {
          const light = -(dx * 0.55 + dy * 0.85) / rad; // -1 .. 1
          const tone = 1.0 + hash2(cx + 7, cy + 1) * 0.18;
          // Same stone as the ground around it, just lit: it should read as
          // texture, not as a speck of snow.
          const lk = tone + light * 0.28;
          const pr = r * lk + light * 6;
          const pg = g * lk + light * 6;
          const pb = b * lk + light * 5;
          r += (pr - r) * cover;
          g += (pg - g) * cover;
          b += (pb - b) * cover;
        }
      }
    }

    // Ambient occlusion at the foot of rock, then the cast shadow.
    const ao = smooth01(0.12, 0.5, rk);
    const sh = smooth01(0.3, 0.62, this.R(wx - 8, wy - 11));
    const dark = 1 - ao * 0.3 - sh * 0.5;
    r = r * dark + grain;
    g = g * dark + grain;
    b = b * dark + grain;
    this.col[0] = r;
    this.col[1] = g;
    this.col[2] = b;
  }

  // --- vector pass ---------------------------------------------------------

  private kindAt(tx: number, ty: number): number {
    if (tx < 0 || ty < 0 || tx >= this.gw || ty >= this.gh) return Terrain.Rock;
    return this.grid.terrain[ty * this.gw + tx];
  }

  /** True when the tile and all eight neighbours are of `kind`. */
  private solid(tx: number, ty: number, kind: number): boolean {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (this.kindAt(tx + dx, ty + dy) !== kind) return false;
      }
    }
    return true;
  }

  private collectDetails(rng: Rng): void {
    type Item = { x0: number; y0: number; x1: number; y1: number; draw: (ctx: CanvasRenderingContext2D) => void };
    const items: Item[] = [];
    const p = this.pal;
    const rgb = (c: RGB, k = 1, a = 1) =>
      `rgba(${Math.min(255, c[0] * k) | 0},${Math.min(255, c[1] * k) | 0},${Math.min(255, c[2] * k) | 0},${a})`;

    const addStone = (x: number, y: number, rad: number, base: RGB) => {
      const pts: number[] = [];
      const sides = 5 + ((rng.next() * 3) | 0);
      const rot = rng.next() * Math.PI * 2;
      for (let i = 0; i < sides; i++) {
        const a = rot + (i / sides) * Math.PI * 2;
        const rr = rad * (0.7 + rng.next() * 0.45);
        pts.push(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.8);
      }
      const k = 0.75 + rng.next() * 0.5;
      const body = rgb(base, k * 0.8);
      const top = rgb(base, k * 1.15);
      items.push({
        x0: x - rad - 2, y0: y - rad - 2, x1: x + rad + 3, y1: y + rad + 3,
        draw: (ctx) => {
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.beginPath();
          ctx.ellipse(x + rad * 0.35, y + rad * 0.45, rad * 1.05, rad * 0.75, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = body;
          ctx.beginPath();
          ctx.moveTo(pts[0], pts[1]);
          for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
          ctx.closePath();
          ctx.fill();
          if (rad > 1.4) {
            ctx.fillStyle = top;
            ctx.beginPath();
            ctx.ellipse(x - rad * 0.2, y - rad * 0.25, rad * 0.55, rad * 0.38, -0.5, 0, Math.PI * 2);
            ctx.fill();
          }
        },
      });
    };

    const addCrack = (x: number, y: number, len: number, width: number) => {
      const pts: number[] = [x, y];
      let a = rng.next() * Math.PI * 2;
      let cx = x;
      let cy = y;
      let x0 = x;
      let y0 = y;
      let x1 = x;
      let y1 = y;
      const steps = Math.max(3, Math.round(len / 5));
      const branches: number[][] = [];
      for (let i = 0; i < steps; i++) {
        a += (rng.next() - 0.5) * 1.1;
        cx += Math.cos(a) * 5;
        cy += Math.sin(a) * 5;
        pts.push(cx, cy);
        x0 = Math.min(x0, cx); y0 = Math.min(y0, cy);
        x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
        if (rng.chance(0.18)) {
          const ba = a + (rng.chance(0.5) ? 1 : -1) * (0.6 + rng.next() * 0.6);
          const bl = 4 + rng.next() * 9;
          const bx = cx + Math.cos(ba) * bl;
          const by = cy + Math.sin(ba) * bl;
          branches.push([cx, cy, bx, by]);
          x0 = Math.min(x0, bx); y0 = Math.min(y0, by);
          x1 = Math.max(x1, bx); y1 = Math.max(y1, by);
        }
      }
      items.push({
        x0: x0 - 3, y0: y0 - 3, x1: x1 + 3, y1: y1 + 3,
        draw: (ctx) => {
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          // Pale lower lip catches the light, dark fissure above it.
          ctx.strokeStyle = 'rgba(255,255,255,0.05)';
          ctx.lineWidth = width + 0.6;
          ctx.beginPath();
          ctx.moveTo(pts[0] + 0.6, pts[1] + 0.9);
          for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] + 0.6, pts[i + 1] + 0.9);
          ctx.stroke();
          ctx.strokeStyle = p.crack;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(pts[0], pts[1]);
          for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
          for (const br of branches) {
            ctx.moveTo(br[0], br[1]);
            ctx.lineTo(br[2], br[3]);
          }
          ctx.stroke();
        },
      });
    };

    const addCrater = (x: number, y: number, rad: number) => {
      items.push({
        x0: x - rad - 3, y0: y - rad - 3, x1: x + rad + 3, y1: y + rad + 3,
        draw: (ctx) => {
          // Lit far rim (south-east), shadowed near wall (north-west).
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.beginPath();
          ctx.ellipse(x + 1, y + 1.2, rad * 1.15, rad * 0.95, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(0,0,0,0.32)';
          ctx.beginPath();
          ctx.ellipse(x, y, rad, rad * 0.8, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(0,0,0,0.25)';
          ctx.beginPath();
          ctx.ellipse(x - rad * 0.25, y - rad * 0.2, rad * 0.6, rad * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
        },
      });
    };

    const addScrapBit = (x: number, y: number) => {
      const len = 2.5 + rng.next() * 4;
      const a = rng.next() * Math.PI;
      const rust = rng.chance(0.6);
      const col = rust ? `rgba(${110 + rng.int(0, 30)},${62 + rng.int(0, 16)},${38},0.8)` : 'rgba(140,146,150,0.75)';
      items.push({
        x0: x - len - 2, y0: y - len - 2, x1: x + len + 2, y1: y + len + 2,
        draw: (ctx) => {
          ctx.lineCap = 'butt';
          ctx.strokeStyle = 'rgba(0,0,0,0.35)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(x - Math.cos(a) * len + 0.8, y - Math.sin(a) * len + 1);
          ctx.lineTo(x + Math.cos(a) * len + 0.8, y + Math.sin(a) * len + 1);
          ctx.stroke();
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(x - Math.cos(a) * len, y - Math.sin(a) * len);
          ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
          ctx.stroke();
        },
      });
    };

    const liquid = p.roughStyle !== 'rubble';
    // Placement follows the smooth fields rather than whole tiles, so
    // scatter hugs the same organic outlines the pixels do and never lines up
    // into tile-sized squares.
    const open = (sx: number, sy: number) => this.R(sx, sy) < 0.3 && this.Q(sx, sy) < 0.4;
    const rubble = (sx: number, sy: number) => {
      const q = this.Q(sx, sy);
      return this.R(sx, sy) < 0.33 && q > 0.52 && rng.next() < smooth01(0.52, 0.95, q);
    };
    const onTop = (sx: number, sy: number) => this.R(sx, sy) > 0.72 && this.R(sx, sy + CLIFF + 3) > 0.72;
    const at = (base: number, pad: number) => base + pad + rng.next() * (TILE - pad * 2);
    for (let ty = 0; ty < this.gh; ty++) {
      for (let tx = 0; tx < this.gw; tx++) {
        const kind = this.kindAt(tx, ty);
        const x = tx * TILE;
        const y = ty * TILE;
        if (kind === Terrain.Plain) {
          let sx = at(x, 0);
          let sy = at(y, 0);
          if (rng.chance(0.045) && open(sx, sy)) addCrack(sx, sy, 15 + rng.next() * 30, 0.8 + rng.next() * 0.5);
          sx = at(x, 2);
          sy = at(y, 2);
          if (rng.chance(0.1) && open(sx, sy)) addStone(sx, sy, 0.9 + rng.next() * 1.6, p.stone);
          sx = at(x, 4);
          sy = at(y, 4);
          if (rng.chance(0.04) && open(sx, sy)) addStone(sx, sy, 2.6 + rng.next() * 2, p.stone);
          sx = at(x, 3);
          sy = at(y, 3);
          if (!liquid && rng.chance(0.035) && open(sx, sy)) addScrapBit(sx, sy);
          if (rng.chance(p.craters) && open(x + TILE / 2, y + TILE / 2) && this.solid(tx, ty, Terrain.Plain)) {
            addCrater(x + TILE / 2, y + TILE / 2, 6 + rng.next() * 9);
          }
        } else if (kind === Terrain.Rough && !liquid) {
          const count = 7 + ((rng.next() * 5) | 0);
          for (let i = 0; i < count; i++) {
            const sx = x - 6 + rng.next() * (TILE + 12);
            const sy = y - 6 + rng.next() * (TILE + 12);
            if (rubble(sx, sy)) addStone(sx, sy, 1 + rng.next() * 2.2, p.stone);
          }
          const bx = at(x, 3);
          const by = at(y, 3);
          if (rng.chance(0.35) && rubble(bx, by)) addStone(bx, by, 3 + rng.next() * 2.5, p.stone);
          if (p.paving && rng.chance(0.25) && rubble(bx + 4, by - 3)) addScrapBit(bx + 4, by - 3);
        } else if (kind === Terrain.Rough && liquid) {
          const sx = at(x, 4);
          const sy = at(y, 4);
          if (rng.chance(0.05) && this.Q(sx, sy) > 0.8 && this.R(sx, sy) < 0.3) addStone(sx, sy, 1.5 + rng.next() * 2, p.rockTop);
        } else if (kind === Terrain.Rock) {
          const sx = at(x, 0);
          const sy = at(y, 0);
          if (rng.chance(0.12) && onTop(sx, sy)) addCrack(sx, sy, 8 + rng.next() * 14, 0.9);
        }
      }
    }

    // Bucket each item into every chunk it overlaps; chunks paint them later.
    for (const it of items) {
      const c0 = Math.max(0, Math.floor((it.x0 - GUTTER) / CHUNK));
      const r0 = Math.max(0, Math.floor((it.y0 - GUTTER) / CHUNK));
      const c1 = Math.min(this.cols - 1, Math.floor((it.x1 + GUTTER) / CHUNK));
      const r1 = Math.min(this.rows - 1, Math.floor((it.y1 + GUTTER) / CHUNK));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) this.details[r * this.cols + c].push(it.draw);
      }
    }
  }

  // --- runtime -------------------------------------------------------------

  /** Blits the chunks overlapping a world-space rectangle (ctx in world space). */
  draw(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
    const c0 = Math.max(0, Math.floor(x0 / CHUNK));
    const r0 = Math.max(0, Math.floor(y0 / CHUNK));
    const c1 = Math.min(this.cols - 1, Math.floor(x1 / CHUNK));
    const r1 = Math.min(this.rows - 1, Math.floor(y1 / CHUNK));
    // Unpainted chunks show a quick tile-coloured placeholder and jump the
    // paint queue; a few milliseconds a frame (more at match start) fill
    // them in a band at a time, so the camera never waits on a whole chunk.
    this.wanted.length = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (!this.chunks[r * this.cols + c]) this.wanted.push(r * this.cols + c);
      }
    }
    if (this.wanted.length > 0) {
      const startup = performance.now() - this.bornAt < STARTUP_MS;
      this.paintSlice(startup ? STARTUP_PAINT_BUDGET_MS : FRAME_PAINT_BUDGET_MS);
    }
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const index = r * this.cols + c;
        const canvas = this.chunks[index];
        if (!canvas) {
          this.drawPlaceholder(ctx, c, r);
          continue;
        }
        const ox = c * CHUNK - GUTTER;
        const oy = r * CHUNK - GUTTER;
        // Clip the source to the view so the compositor skips hidden pixels.
        const sx = Math.max(0, Math.floor(x0 - ox));
        const sy = Math.max(0, Math.floor(y0 - oy));
        const ex = Math.min(canvas.width, Math.ceil(x1 - ox));
        const ey = Math.min(canvas.height, Math.ceil(y1 - oy));
        if (ex <= sx || ey <= sy) continue;
        ctx.drawImage(canvas, sx, sy, ex - sx, ey - sy, ox + sx, oy + sy, ex - sx, ey - sy);
      }
    }
    this.queueIdle();
  }

  /** Flat ground and rock colours for a chunk that is not painted yet. */
  private drawPlaceholder(ctx: CanvasRenderingContext2D, c: number, r: number): void {
    const p = this.pal;
    const rgb = (v: number[]) => `rgb(${v[0]},${v[1]},${v[2]})`;
    const x0 = c * CHUNK;
    const y0 = r * CHUNK;
    const w = Math.min(CHUNK, this.grid.worldW - x0);
    const h = Math.min(CHUNK, this.grid.worldH - y0);
    ctx.fillStyle = rgb(p.groundA);
    ctx.fillRect(x0, y0, w, h);
    const tx0 = Math.floor(x0 / TILE);
    const ty0 = Math.floor(y0 / TILE);
    const tx1 = Math.min(this.grid.w - 1, Math.floor((x0 + w - 1) / TILE));
    const ty1 = Math.min(this.grid.h - 1, Math.floor((y0 + h - 1) / TILE));
    ctx.fillStyle = rgb(p.rockTop);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        if (this.grid.terrain[this.grid.idx(tx, ty)] === Terrain.Rock) {
          ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
        }
      }
    }
  }

  /**
   * Burns a permanent scorch mark into the cached chunks — a dead building
   * leaves its footprint on the ground for the rest of the match, at no
   * per-frame cost.
   */
  stampScorch(x: number, y: number, radius: number, seed: number): void {
    const rng = new Rng(seed >>> 0);
    const blobs: number[] = [];
    for (let i = 0; i < 7; i++) {
      const a = rng.next() * Math.PI * 2;
      const d = rng.next() * radius * 0.55;
      blobs.push(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.85, radius * (0.35 + rng.next() * 0.35));
    }
    const streaks: number[] = [];
    for (let i = 0; i < 10; i++) {
      const a = rng.next() * Math.PI * 2;
      streaks.push(a, radius * (0.9 + rng.next() * 0.7));
    }
    const frags: number[] = [];
    for (let i = 0; i < 9; i++) {
      const a = rng.next() * Math.PI * 2;
      const d = radius * (0.3 + rng.next() * 0.9);
      const s = 1 + rng.next() * 2.4;
      frags.push(x + Math.cos(a) * d, y + Math.sin(a) * d, s);
    }
    const R = radius * 1.8;
    this.forChunksIn(x - R, y - R, x + R, y + R, (ctx) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius * 1.25);
      g.addColorStop(0, `rgba(${this.pal.scorch},0.7)`);
      g.addColorStop(0.6, `rgba(${this.pal.scorch},0.42)`);
      g.addColorStop(1, `rgba(${this.pal.scorch},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, radius * 1.25, 0, Math.PI * 2);
      ctx.fill();
      // Blast streaks radiating outward.
      ctx.strokeStyle = `rgba(${this.pal.scorch},0.32)`;
      ctx.lineCap = 'round';
      for (let i = 0; i < streaks.length; i += 2) {
        const a = streaks[i];
        const l = streaks[i + 1];
        ctx.lineWidth = 2 + (i % 3);
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * radius * 0.5, y + Math.sin(a) * radius * 0.5);
        ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(${this.pal.scorch},0.28)`;
      for (let i = 0; i < blobs.length; i += 3) {
        ctx.beginPath();
        ctx.arc(blobs[i], blobs[i + 1], blobs[i + 2], 0, Math.PI * 2);
        ctx.fill();
      }
      // A few charred fragments.
      ctx.fillStyle = 'rgba(70,64,58,0.8)';
      for (let i = 0; i < frags.length; i += 3) {
        ctx.fillRect(frags[i], frags[i + 1], frags[i + 2], frags[i + 2] * 0.7);
      }
    });
  }

  /** Small dark crater for heavy-weapon impacts on the ground. */
  stampBlast(x: number, y: number, radius: number): void {
    // Cap marks per chunk so a long siege browns the ground instead of
    // burying it under an ever-darkening blot.
    const ci = Math.min(this.cols - 1, Math.max(0, Math.floor(x / CHUNK)));
    const ri = Math.min(this.rows - 1, Math.max(0, Math.floor(y / CHUNK)));
    const key = ri * this.cols + ci;
    const used = this.blastCount.get(key) ?? 0;
    if (used >= MAX_BLASTS_PER_CHUNK) return;
    this.blastCount.set(key, used + 1);
    const R = radius * 1.3;
    this.forChunksIn(x - R, y - R, x + R, y + R, (ctx) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, `rgba(${this.pal.scorch},0.26)`);
      g.addColorStop(1, `rgba(${this.pal.scorch},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  private forChunksIn(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    fn: (ctx: CanvasRenderingContext2D) => void,
  ): void {
    const c0 = Math.max(0, Math.floor((x0 - GUTTER) / CHUNK));
    const r0 = Math.max(0, Math.floor((y0 - GUTTER) / CHUNK));
    const c1 = Math.min(this.cols - 1, Math.floor((x1 + GUTTER) / CHUNK));
    const r1 = Math.min(this.rows - 1, Math.floor((y1 + GUTTER) / CHUNK));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const index = r * this.cols + c;
        const chunk = this.chunks[index];
        if (!chunk) {
          // Not painted yet: replay the decal when it is.
          this.pendingStamps[index].push(fn);
          continue;
        }
        const ctx = chunk.getContext('2d');
        if (!ctx) continue;
        ctx.save();
        ctx.translate(GUTTER - c * CHUNK, GUTTER - r * CHUNK);
        fn(ctx);
        ctx.restore();
      }
    }
  }

  /**
   * Minimap-scale picture straight from the cached fields, so the minimap
   * does not force every chunk to be painted at match start.
   */
  paintMini(ctx: CanvasRenderingContext2D, size: number, scale: number): void {
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const p = this.pal;
    const n = this.noise;
    const W = this.grid.worldW;
    const H = this.grid.worldH;
    for (let py = 0; py < size; py++) {
      const wy = (py + 0.5) / scale;
      for (let px = 0; px < size; px++) {
        const wx = (px + 0.5) / scale;
        const o = (py * size + px) * 4;
        d[o + 3] = 255;
        if (wx >= W || wy >= H) continue;
        let r: number;
        let g: number;
        let b: number;
        const rk = this.R(wx, wy);
        if (rk > 0.5) {
          const top = this.R(wx, wy + CLIFF) > 0.5;
          const c = top ? p.rockTop : p.wallDark;
          const k = top ? 1.25 : 1;
          r = c[0] * k;
          g = c[1] * k;
          b = c[2] * k;
        } else {
          const mix = smooth01(0.3, 0.7, n(wx * 0.045, wy * 0.045));
          r = p.groundA[0] + (p.groundB[0] - p.groundA[0]) * mix;
          g = p.groundA[1] + (p.groundB[1] - p.groundA[1]) * mix;
          b = p.groundA[2] + (p.groundB[2] - p.groundA[2]) * mix;
          const m = smooth01(0.42, 0.58, this.Q(wx, wy));
          r += (p.rough[0] - r) * m;
          g += (p.rough[1] - g) * m;
          b += (p.rough[2] - b) * m;
          const dark = 1 - smooth01(0.3, 0.62, this.R(wx - 7, wy - 9)) * 0.4;
          r *= dark;
          g *= dark;
          b *= dark;
        }
        d[o] = r;
        d[o + 1] = g;
        d[o + 2] = b;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /** Draws the whole terrain scaled into a minimap-sized context. */
  drawScaled(ctx: CanvasRenderingContext2D, scale: number): void {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const canvas = this.ensure(r * this.cols + c);
        ctx.drawImage(
          canvas,
          (c * CHUNK - GUTTER) * scale,
          (r * CHUNK - GUTTER) * scale,
          canvas.width * scale + 0.5,
          canvas.height * scale + 0.5,
        );
      }
    }
    ctx.restore();
  }
}
