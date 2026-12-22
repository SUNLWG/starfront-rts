import groundTexture from './art/quarry-ground.jpg';
import { Grid, TILE, Terrain, worldToTile } from '../engine/grid';
import { Rng } from '../engine/math';
import { FACTIONS, buildingDef, unitDef } from '../sim/defs';
import {
  LUMEN_COLOR,
  LUMEN_EDGE,
  SCRAP_COLOR,
  SCRAP_EDGE,
  paletteFor,
} from '../sim/colors';
import { FOG_EXPLORED, FOG_INTERVAL, FOG_UNSEEN, FOG_VISIBLE } from '../sim/fog';
import { EKind } from '../sim/types';
import type { Effect, Entity, PlayerId } from '../sim/types';
import type { World } from '../sim/world';
import { Camera } from './camera';
import {
  drawBuildingShape,
  drawResourceShape,
  drawUnitShape,
  lookForRole,
} from './shapes';

/** Font per damage tier, pre-built so the strings are never re-concatenated. */
const DMG_FONTS = ['bold 9px monospace', 'bold 11px monospace', 'bold 14px monospace'];

/** How an entity relates to the player whose screen this is. */
type Relation = 'own' | 'ally' | 'enemy';

/** Health bar fill at [healthy, hurt, critical] for each relation. */
const HEALTH_TONES: Record<Relation, [string, string, string]> = {
  own: ['#3ad47c', '#e8c43a', '#e04a4a'],
  ally: ['#e0d44a', '#e8b03a', '#e04a4a'],
  enemy: ['#e05543', '#e08a3a', '#c43030'],
};

export interface ViewState {
  pid: PlayerId;
  selection: Set<number>;
  /** defId of the structure being placed, or null. */
  placing: string | null;
  placeValid: boolean;
  placeTileX: number;
  placeTileY: number;
  /** Screen-space drag rectangle while box-selecting. */
  dragging: boolean;
  dragX0: number;
  dragY0: number;
  dragX1: number;
  dragY1: number;
  hoverId: number;
  /** Fades out the right-click move marker. */
  pingX: number;
  pingY: number;
  pingAge: number;
  pingHostile: boolean;
}

/**
 * Terrain never changes, so it is rasterised once into an offscreen canvas
 * and blitted each frame instead of re-drawing thousands of tiles.
 */
export function buildTerrainCanvas(grid: Grid, seed: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = grid.worldW;
  canvas.height = grid.worldH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const rng = new Rng(seed);
  // Deep quarry floor - muted rust undertone
  ctx.fillStyle = '#12100e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Multiple noise octaves for geological layering without obvious tile repetition
  const broad  = makeNoise(rng, Math.ceil(grid.w / 10) + 2, Math.ceil(grid.h / 10) + 2);
  const medium = makeNoise(rng, Math.ceil(grid.w / 4) + 2, Math.ceil(grid.h / 4) + 2);
  const fine   = makeNoise(rng, Math.ceil(grid.w / 1.5) + 2, Math.ceil(grid.h / 1.5) + 2);
  const micro  = makeNoise(rng, grid.w + 2, grid.h + 2);
  // Diagonal striations for geological bedding planes
  const strata = makeNoise(rng, Math.ceil(grid.w / 6) + 2, Math.ceil(grid.h / 12) + 2);

  const isRock = (tx: number, ty: number) =>
    grid.inBounds(tx, ty) && grid.terrain[grid.idx(tx, ty)] === Terrain.Rock;
  const isRough = (tx: number, ty: number) =>
    grid.inBounds(tx, ty) && grid.terrain[grid.idx(tx, ty)] === Terrain.Rough;

  // --- Base tile colours: stratified quarry palette ---
  for (let ty = 0; ty < grid.h; ty++) {
    for (let tx = 0; tx < grid.w; tx++) {
      const kind = grid.terrain[grid.idx(tx, ty)];
      const x = tx * TILE;
      const y = ty * TILE;
      // Blend noise at different scales for organic variation
      const n = broad(tx / 10, ty / 10) * 0.4 + medium(tx / 4, ty / 4) * 0.3 + fine(tx / 1.5, ty / 1.5) * 0.2 + micro(tx, ty) * 0.1;
      // Diagonal strata influence - creates subtle geological banding
      const strataVal = strata((tx + ty * 0.5) / 6, (ty - tx * 0.3) / 12);
      const lift = (n - 0.5) * 0.14 + (strataVal - 0.5) * 0.04;

      if (kind === Terrain.Rock) {
        // Slate basalt ridges - cool dark grey with subtle blue undertone
        ctx.fillStyle = shade('#181c22', lift * 0.5);
      } else if (kind === Terrain.Rough) {
        // Ochre gravel beds - warm earth tones
        ctx.fillStyle = shade('#2a231a', lift * 1.0);
      } else {
        // Quarry floor - rust-red undertone, visually quiet
        const rustTint = strataVal * 0.03;
        ctx.fillStyle = shade('#1c1816', lift + rustTint);
      }
      ctx.fillRect(x, y, TILE + 0.5, TILE + 0.5);
    }
  }

  // --- Rock internal texture: basalt fracture patterns and mineral veins ---
  for (let ty = 1; ty < grid.h - 1; ty++) {
    for (let tx = 1; tx < grid.w - 1; tx++) {
      if (!isRock(tx, ty)) continue;
      const x = tx * TILE;
      const y = ty * TILE;
      const n = fine(tx / 1.5, ty / 1.5);
      const m = micro(tx, ty);

      // Columnar basalt fracture lines - vertical with slight wobble
      if (n > 0.72) {
        ctx.strokeStyle = `rgba(55,65,80,${(n - 0.72) * 1.2})`;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        const wobble = m * 3;
        ctx.moveTo(x + rng.range(3, TILE - 3) + wobble, y + 1);
        ctx.lineTo(x + rng.range(3, TILE - 3) - wobble, y + TILE - 1);
        ctx.stroke();
      }

      // Occasional mineral vein - lighter streak
      if (m > 0.88 && n > 0.5) {
        ctx.strokeStyle = 'rgba(70,80,95,0.4)';
        ctx.lineWidth = rng.range(0.5, 1.2);
        ctx.beginPath();
        const angle = rng.range(-0.3, 0.3);
        ctx.moveTo(x + 2, y + TILE * 0.5 + angle * TILE);
        ctx.quadraticCurveTo(
          x + TILE * 0.5, y + TILE * 0.5 + rng.range(-3, 3),
          x + TILE - 2, y + TILE * 0.5 - angle * TILE
        );
        ctx.stroke();
      }
    }
  }

  // --- Rough terrain: ochre gravel beds with varied stone sizes ---
  for (let ty = 0; ty < grid.h; ty++) {
    for (let tx = 0; tx < grid.w; tx++) {
      if (!isRough(tx, ty)) continue;
      const x = tx * TILE;
      const y = ty * TILE;
      const localNoise = micro(tx, ty);

      // Fine gravel scatter - ochre/tan tones
      const gravelCount = 4 + Math.floor(localNoise * 3);
      for (let i = 0; i < gravelCount; i++) {
        const gx = x + rng.range(1, TILE - 1);
        const gy = y + rng.range(1, TILE - 1);
        const gs = rng.range(0.6, 1.8);
        // Varied ochre palette
        const tone = rng.next();
        if (tone < 0.33) {
          ctx.fillStyle = 'rgba(115,95,65,0.6)';
        } else if (tone < 0.66) {
          ctx.fillStyle = 'rgba(85,72,50,0.5)';
        } else {
          ctx.fillStyle = 'rgba(100,80,55,0.55)';
        }
        ctx.fillRect(gx, gy, gs, gs);
      }

      // Medium pebbles - irregular shapes
      if (rng.chance(0.25)) {
        const px = x + rng.range(4, TILE - 6);
        const py = y + rng.range(4, TILE - 6);
        ctx.fillStyle = 'rgba(95,82,58,0.5)';
        ctx.beginPath();
        ctx.ellipse(px, py, rng.range(1.5, 2.5), rng.range(1, 1.8), rng.range(0, Math.PI), 0, Math.PI * 2);
        ctx.fill();
        // Slight highlight on top
        ctx.fillStyle = 'rgba(130,115,85,0.25)';
        ctx.beginPath();
        ctx.ellipse(px - 0.5, py - 0.5, rng.range(0.8, 1.2), rng.range(0.5, 0.8), rng.range(0, Math.PI), 0, Math.PI * 2);
        ctx.fill();
      }

      // Occasional larger cobble with shadow
      if (rng.chance(0.12)) {
        const sx = x + rng.range(5, TILE - 7);
        const sy = y + rng.range(5, TILE - 7);
        const sw = rng.range(2.5, 4);
        const sh = rng.range(1.8, 3);
        // Shadow
        ctx.fillStyle = 'rgba(30,25,18,0.35)';
        ctx.beginPath();
        ctx.ellipse(sx + 1, sy + 1.5, sw, sh * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        // Stone body
        ctx.fillStyle = 'rgba(90,78,55,0.6)';
        ctx.beginPath();
        ctx.ellipse(sx, sy, sw, sh, rng.range(0, Math.PI * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // --- Plain ground micro-details: quarry floor texture ---
  for (let ty = 0; ty < grid.h; ty++) {
    for (let tx = 0; tx < grid.w; tx++) {
      const kind = grid.terrain[grid.idx(tx, ty)];
      if (kind !== Terrain.Plain) continue;
      const x = tx * TILE;
      const y = ty * TILE;
      const localN = micro(tx, ty);

      // Fine dust/grit particles - sparse
      if (rng.chance(0.08)) {
        const dx = x + rng.range(2, TILE - 2);
        const dy = y + rng.range(2, TILE - 2);
        ctx.fillStyle = 'rgba(60,50,45,0.3)';
        ctx.fillRect(dx, dy, rng.range(0.5, 1.2), rng.range(0.5, 1.2));
      }

      // Hairline surface cracks - subtle rust-tinted
      if (rng.chance(0.05)) {
        const a = rng.range(0, Math.PI);
        const mx = x + rng.range(4, TILE - 4);
        const my = y + rng.range(4, TILE - 4);
        const len = rng.range(3, 6);
        ctx.strokeStyle = 'rgba(90,70,60,0.12)';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(mx + Math.cos(a) * len, my + Math.sin(a) * len);
        ctx.lineTo(mx - Math.cos(a) * len, my - Math.sin(a) * len);
        ctx.stroke();
      }

      // Occasional small debris - keeps ground from looking sterile
      if (localN > 0.85 && rng.chance(0.15)) {
        const dbx = x + rng.range(3, TILE - 3);
        const dby = y + rng.range(3, TILE - 3);
        ctx.fillStyle = 'rgba(55,48,42,0.4)';
        ctx.fillRect(dbx, dby, rng.range(1, 2), rng.range(1, 2));
      }
    }
  }

  // --- Cliff faces: slate basalt ridges with layered depth ---
  for (let ty = 0; ty < grid.h; ty++) {
    for (let tx = 0; tx < grid.w; tx++) {
      if (!isRock(tx, ty)) continue;
      const x = tx * TILE;
      const y = ty * TILE;
      const edgeNoise = micro(tx, ty);

      // Top edge: slate-grey highlight with slight variation
      if (!isRock(tx, ty - 1)) {
        const topHighlight = 0.35 + edgeNoise * 0.12;
        ctx.fillStyle = `rgba(130,140,160,${topHighlight})`;
        ctx.fillRect(x, y, TILE, 2.5);
        // Secondary softer highlight below
        ctx.fillStyle = 'rgba(100,115,135,0.2)';
        ctx.fillRect(x, y + 2.5, TILE, 1.5);
      }

      // Bottom edge: deep shadow with debris scatter below cliff
      if (!isRock(tx, ty + 1)) {
        // Main shadow gradient - longer spill for depth
        const g = ctx.createLinearGradient(0, y + TILE - 3, 0, y + TILE + 14);
        g.addColorStop(0, 'rgba(8,6,5,0.7)');
        g.addColorStop(0.5, 'rgba(8,6,5,0.35)');
        g.addColorStop(1, 'rgba(8,6,5,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - 1, y + TILE - 3, TILE + 2, 17);

        // Subtle warm reflection from quarry floor
        ctx.fillStyle = 'rgba(60,50,45,0.15)';
        ctx.fillRect(x, y + TILE - 1.5, TILE, 1.5);

        // Fallen rock debris at cliff base
        if (edgeNoise > 0.5) {
          for (let d = 0; d < 2; d++) {
            const dx = x + rng.range(2, TILE - 4);
            const dy = y + TILE + rng.range(2, 6);
            ctx.fillStyle = 'rgba(45,50,58,0.4)';
            ctx.fillRect(dx, dy, rng.range(1.5, 3), rng.range(1, 2));
          }
        }
      }

      // Left edge: cool ambient light
      if (!isRock(tx - 1, ty)) {
        ctx.fillStyle = 'rgba(115,130,155,0.2)';
        ctx.fillRect(x, y, 2, TILE);
      }

      // Right edge: warm shadow
      if (!isRock(tx + 1, ty)) {
        ctx.fillStyle = 'rgba(15,12,10,0.4)';
        ctx.fillRect(x + TILE - 2, y, 2, TILE);
      }

      // Corner highlights where edges meet - brightest point
      if (!isRock(tx, ty - 1) && !isRock(tx - 1, ty)) {
        ctx.fillStyle = 'rgba(145,160,180,0.35)';
        ctx.fillRect(x, y, 3.5, 3.5);
      }
      // Dark inner corner
      if (!isRock(tx, ty + 1) && !isRock(tx + 1, ty)) {
        ctx.fillStyle = 'rgba(10,8,6,0.5)';
        ctx.fillRect(x + TILE - 3, y + TILE - 3, 3, 3);
      }
    }
  }

  // --- Rough terrain border: transitional edge between gravel and quarry floor ---
  for (let ty = 1; ty < grid.h - 1; ty++) {
    for (let tx = 1; tx < grid.w - 1; tx++) {
      if (!isRough(tx, ty)) continue;
      const x = tx * TILE;
      const y = ty * TILE;

      // Top edge - gravel spilling onto plain
      if (!isRough(tx, ty - 1) && !isRock(tx, ty - 1)) {
        ctx.fillStyle = 'rgba(70,58,40,0.45)';
        ctx.fillRect(x, y, TILE, 1.5);
        // Scattered gravel particles above border
        if (rng.chance(0.4)) {
          ctx.fillStyle = 'rgba(90,75,52,0.35)';
          ctx.fillRect(x + rng.range(2, TILE - 2), y - rng.range(1, 3), 1, 1);
        }
      }

      // Left edge
      if (!isRough(tx - 1, ty) && !isRock(tx - 1, ty)) {
        ctx.fillStyle = 'rgba(70,58,40,0.45)';
        ctx.fillRect(x, y, 1.5, TILE);
      }

      // Bottom edge - subtle shadow as gravel dips
      if (!isRough(tx, ty + 1) && !isRock(tx, ty + 1)) {
        ctx.fillStyle = 'rgba(40,32,22,0.35)';
        ctx.fillRect(x, y + TILE - 1, TILE, 1.5);
      }
    }
  }

  // Stamp a continuous dust texture across traversable ground once per match.
  // Use horizontal runs so the grain crosses tile seams without covering cliffs.
  const dust = new Image();
  dust.onload = () => {
    const pattern = ctx.createPattern(dust, 'repeat');
    if (!pattern) return;
    ctx.save();
    ctx.fillStyle = pattern;
    ctx.globalAlpha = 0.46;
    for (let row = 0; row < grid.h; row++) {
      let start = 0;
      for (let col = 0; col <= grid.w; col++) {
        if (col < grid.w && !isRock(col, row)) continue;
        if (col > start) ctx.fillRect(start * TILE, row * TILE, (col - start) * TILE, TILE);
        start = col + 1;
      }
    }
    ctx.restore();
  };
  dust.src = groundTexture;

  return canvas;
}

/**
 * Smooth 2D value noise: a random lattice sampled with smoothstep-weighted
 * bilinear interpolation, so adjacent samples stay correlated.
 */
function makeNoise(rng: Rng, lw: number, lh: number): (x: number, y: number) => number {
  const lattice = new Float32Array(lw * lh);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();

  const at = (x: number, y: number) =>
    lattice[Math.min(lh - 1, Math.max(0, y)) * lw + Math.min(lw - 1, Math.max(0, x))];

  return (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const bot = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return top + (bot - top) * sy;
  };
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amount * 255));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amount * 255));
  const b = Math.max(0, Math.min(255, (n & 255) + amount * 255));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export class Renderer {
  private terrain: HTMLCanvasElement;
  private fogCanvas: HTMLCanvasElement;
  private fogCtx: CanvasRenderingContext2D | null;
  private fogImage: ImageData | null;
  /** Ping-pong buffers for the fog blur, allocated on first use. */
  private fogA: Float32Array | null = null;
  private fogB: Float32Array | null = null;
  /** Screen shake state. */
  private shake = 0;
  private shakeTickSeen = -1;
  /** Fog is re-rasterised only when the simulation recomputes visibility. */
  private fogKey = -1;
  /** Reused per-frame buckets for batched damage text; never reallocated. */
  private dmgBuckets: Effect[][] = [[], [], []];

  constructor(private world: World, seed: number) {
    this.terrain = buildTerrainCanvas(world.grid, seed);
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = world.grid.w;
    this.fogCanvas.height = world.grid.h;
    this.fogCtx = this.fogCanvas.getContext('2d');
    this.fogImage = this.fogCtx
      ? this.fogCtx.createImageData(world.grid.w, world.grid.h)
      : null;
  }

  /**
   * @param alpha fraction of a tick elapsed, for position interpolation.
   */
  render(
    ctx: CanvasRenderingContext2D,
    cam: Camera,
    view: ViewState,
    alpha: number,
    timeMs: number,
  ): void {
    const w = this.world;
    ctx.save();
    // Deep quarry void - warm dark with rust undertone
    ctx.fillStyle = '#0e0c0a';
    ctx.fillRect(0, 0, cam.viewW, cam.viewH);

    // Screen shake — accumulate once per simulation tick.
    if (w.tick !== this.shakeTickSeen) {
      this.shakeTickSeen = w.tick;
      for (const fx of w.effects) {
        if (fx.age > 1) continue;
        if (fx.kind === 'explosion') this.shake = Math.min(14, this.shake + fx.size * 0.26);
        else if (fx.kind === 'collapse') this.shake = Math.min(14, this.shake + fx.size * 0.16);
      }
    }
    this.shake *= 0.76;
    if (this.shake > 0.5) {
      ctx.translate(
        (Math.random() - 0.5) * this.shake * 2,
        (Math.random() - 0.5) * this.shake * 2,
      );
    }

    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    const b = cam.bounds(TILE * 2);

    // Blit only the visible slice of the terrain. On an eight-player map the
    // full canvas is ~3500px square; handing the whole thing over every frame
    // makes the compositor do work that is immediately clipped away.
    const vx0 = Math.max(0, Math.floor(b.x0));
    const vy0 = Math.max(0, Math.floor(b.y0));
    const vx1 = Math.min(w.grid.worldW, Math.ceil(b.x1));
    const vy1 = Math.min(w.grid.worldH, Math.ceil(b.y1));
    const vw = Math.max(1, vx1 - vx0);
    const vh = Math.max(1, vy1 - vy0);
    ctx.drawImage(this.terrain, vx0, vy0, vw, vh, vx0, vy0, vw, vh);

    const fog = w.players[view.pid].fog;
    const gw = w.grid.w;
    const phase = timeMs / 420;

    // --- resource fields (remembered once explored) ---
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Resource) continue;
      if (e.x < b.x0 || e.x > b.x1 || e.y < b.y0 || e.y > b.y1) continue;
      if (fog[worldToTile(e.y) * gw + worldToTile(e.x)] === FOG_UNSEEN) continue;
      ctx.save();
      ctx.translate(e.x, e.y);
      drawResourceShape(
        ctx,
        e.resKind,
        e.radius,
        e.resKind === 'scrap' ? SCRAP_COLOR : LUMEN_COLOR,
        e.resKind === 'scrap' ? SCRAP_EDGE : LUMEN_EDGE,
        e.maxHp > 0 ? e.amount / e.maxHp : 0,
        phase + e.id,
      );
      ctx.restore();
    }

    // --- placement ghost ---
    if (view.placing) {
      const def = buildingDef(view.placing);
      const px = view.placeTileX * TILE;
      const py = view.placeTileY * TILE;
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = view.placeValid ? '#5ef0b0' : '#ff6a5c';
      ctx.fillRect(px, py, def.tilesW * TILE, def.tilesH * TILE);
      ctx.save();
      ctx.translate(px + def.tilesW * TILE / 2, py + def.tilesH * TILE / 2);
      drawBuildingShape(ctx, lookForRole(def.role), def.tilesW * TILE - 3, def.tilesH * TILE - 3,
        paletteFor(view.pid), FACTIONS[def.faction].style, phase);
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = view.placeValid ? '#bdf5e0' : '#ffc9bf';
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, def.tilesW * TILE, def.tilesH * TILE);
      ctx.restore();
    }

    // --- buildings ---
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Building) continue;
      if (e.x < b.x0 || e.x > b.x1 || e.y < b.y0 || e.y > b.y1) continue;
      // Structures are remembered on explored ground; units are not.
      if (e.owner !== view.pid) {
        const lit = fog[worldToTile(e.y) * gw + worldToTile(e.x)];
        const mobile = e.mobility !== 'anchored';
        if (mobile ? lit !== FOG_VISIBLE : lit === FOG_UNSEEN) continue;
      }
      this.drawBuilding(ctx, e, view, phase, alpha);
    }

    // --- units ---
    // Zoomed out, per-unit flourishes cost more than they communicate, so
    // shadows and ground rings drop out below this threshold.
    const detail = cam.zoom > 0.62;
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Unit) continue;
      if (e.x < b.x0 || e.x > b.x1 || e.y < b.y0 || e.y > b.y1) continue;
      if (e.owner !== view.pid) {
        if (fog[worldToTile(e.y) * gw + worldToTile(e.x)] !== FOG_VISIBLE) continue;
      }
      this.drawUnit(ctx, e, view, alpha, detail);
    }

    // --- projectiles (enhanced trail + glowing tip) ---
    for (const p of w.projectiles) {
      if (!p.alive) continue;
      const x = p.px + (p.x - p.px) * alpha;
      const y = p.py + (p.y - p.py) * alpha;
      if (fog[worldToTile(y) * gw + worldToTile(x)] !== FOG_VISIBLE) continue;
      ctx.save();
      ctx.lineCap = 'round';

      // Trail length based on velocity
      const dx = x - p.px;
      const dy = y - p.py;
      const trailLen = Math.hypot(dx, dy);
      const trailFactor = Math.min(1.5, trailLen / 20 + 0.5);

      // Outer glow trail - wide and soft
      ctx.globalAlpha = 0.25;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size * 3.5 * trailFactor;
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(x, y);
      ctx.stroke();

      // Mid glow trail
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size * 1.8;
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(x, y);
      ctx.stroke();

      // Core trail - bright white center
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = p.size * 0.5;
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(x, y);
      ctx.stroke();

      // Bright tip with hot core
      const tipSize = p.size * 2.5;
      const tipGrad = ctx.createRadialGradient(x, y, 0, x, y, tipSize);
      tipGrad.addColorStop(0, '#ffffff');
      tipGrad.addColorStop(0.25, '#ffffffcc');
      tipGrad.addColorStop(0.5, p.color);
      tipGrad.addColorStop(1, 'transparent');
      ctx.globalAlpha = 1;
      ctx.fillStyle = tipGrad;
      ctx.beginPath();
      ctx.arc(x, y, tipSize, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    // --- effects (hits, splashes, collapse rings) ---
    for (const fx of w.effects) {
      const t = fx.age / fx.life;
      if (t >= 1) continue;
      if (fog[worldToTile(fx.y) * gw + worldToTile(fx.x)] === FOG_UNSEEN) continue;
      ctx.save();

      if (fx.kind === 'muzzle') {
        // Brief bright muzzle flash at the weapon barrel tip.
        const mt = 1 - t;
        ctx.globalAlpha = mt * mt;
        const mg = ctx.createRadialGradient(fx.x, fx.y, 0, fx.x, fx.y, fx.size * (1.2 - t * 0.8));
        mg.addColorStop(0, '#ffffff');
        mg.addColorStop(0.3, fx.color);
        mg.addColorStop(1, 'transparent');
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.size * (1.2 - t * 0.8), 0, Math.PI * 2);
        ctx.fill();
      } else if (fx.kind === 'heal') {
        // Floating green cross / plus rising upward.
        const hy = fx.y - t * fx.size * 3;
        ctx.globalAlpha = t < 0.5 ? t * 2 : (1 - t) * 2;
        ctx.fillStyle = fx.color;
        const hs = fx.size * (0.8 + t * 0.4);
        ctx.fillRect(fx.x - hs * 0.22, hy - hs * 0.7, hs * 0.44, hs * 1.4);
        ctx.fillRect(fx.x - hs * 0.7, hy - hs * 0.22, hs * 1.4, hs * 0.44);
      } else if (fx.kind === 'dmg') {
        // Drawn in a batched pass below — setting ctx.font is expensive and
        // these are by far the most numerous effect in a fight.
        ctx.restore();
        continue;
      } else if (fx.kind === 'hit' || fx.kind === 'spark') {
        // Bright core flash + fading halo
        const tEase = 1 - (1 - t) * (1 - t); // ease-out
        ctx.globalAlpha = Math.pow(1 - tEase, 0.6);
        // Core
        const coreGrad = ctx.createRadialGradient(fx.x, fx.y, 0, fx.x, fx.y, fx.size * (0.5 + t * 0.8));
        coreGrad.addColorStop(0, '#ffffffcc');
        coreGrad.addColorStop(0.35, fx.color);
        coreGrad.addColorStop(1, 'transparent');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.size * (0.5 + t * 0.8), 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Expanding ring with glow
        const r = fx.size * (0.3 + t * 1.6);
        const lw = (3.5 - t * 2.5) * (1 - t) + 0.5;
        ctx.globalAlpha = Math.pow(1 - t, 0.7);
        // Outer glow ring
        ctx.strokeStyle = fx.color + '55';
        ctx.lineWidth = lw + 3;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
        ctx.stroke();
        // Core ring
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
        ctx.stroke();
        // Faint fill on large collapses
        if (fx.size > 20 && t < 0.4) {
          ctx.globalAlpha = (0.4 - t) * 0.4;
          ctx.fillStyle = fx.color;
          ctx.beginPath();
          ctx.arc(fx.x, fx.y, r * 0.7, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // --- floating damage numbers (batched) ---
    this.drawDamageNumbers(ctx, fog, gw, b);

    // --- move / attack ping: enhanced feedback ---
    if (view.pingAge < 30) {
      const t = view.pingAge / 30;
      const easeOut = 1 - (1 - t) * (1 - t);
      ctx.save();

      // Outer expanding ring
      ctx.globalAlpha = (1 - t) * 0.7;
      ctx.strokeStyle = view.pingHostile ? '#ff6a58' : '#70e8b8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(view.pingX, view.pingY, 8 + easeOut * 20, 0, Math.PI * 2);
      ctx.stroke();

      // Inner contracting ring
      ctx.globalAlpha = (1 - t) * 0.9;
      ctx.strokeStyle = view.pingHostile ? '#ffb0a0' : '#a0ffd8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(view.pingX, view.pingY, 5 + (1 - easeOut) * 4, 0, Math.PI * 2);
      ctx.stroke();

      // Central dot that fades
      if (t < 0.5) {
        ctx.globalAlpha = 1 - t * 2;
        ctx.fillStyle = view.pingHostile ? '#ff9080' : '#90ffcc';
        ctx.beginPath();
        ctx.arc(view.pingX, view.pingY, 3, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    this.drawFog(ctx, view.pid, b);
    ctx.restore();

    // --- selection rectangle, in screen space: crisp and readable ---
    if (view.dragging) {
      const x = Math.min(view.dragX0, view.dragX1);
      const y = Math.min(view.dragY0, view.dragY1);
      const dw = Math.abs(view.dragX1 - view.dragX0);
      const dh = Math.abs(view.dragY1 - view.dragY0);
      ctx.save();

      // Soft inner fill
      ctx.fillStyle = 'rgba(100, 220, 175, 0.1)';
      ctx.fillRect(x, y, dw, dh);

      // Corner accents for clarity
      const corner = Math.min(8, Math.min(dw, dh) * 0.3);
      ctx.strokeStyle = 'rgba(180, 255, 220, 0.95)';
      ctx.lineWidth = 2;
      // Top-left
      ctx.beginPath();
      ctx.moveTo(x, y + corner);
      ctx.lineTo(x, y);
      ctx.lineTo(x + corner, y);
      ctx.stroke();
      // Top-right
      ctx.beginPath();
      ctx.moveTo(x + dw - corner, y);
      ctx.lineTo(x + dw, y);
      ctx.lineTo(x + dw, y + corner);
      ctx.stroke();
      // Bottom-left
      ctx.beginPath();
      ctx.moveTo(x, y + dh - corner);
      ctx.lineTo(x, y + dh);
      ctx.lineTo(x + corner, y + dh);
      ctx.stroke();
      // Bottom-right
      ctx.beginPath();
      ctx.moveTo(x + dw - corner, y + dh);
      ctx.lineTo(x + dw, y + dh);
      ctx.lineTo(x + dw, y + dh - corner);
      ctx.stroke();

      // Thin connecting border
      ctx.strokeStyle = 'rgba(140, 240, 200, 0.6)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, dw, dh);

      ctx.restore();
    }
  }

  /**
   * Floating damage numbers, grouped by font size so `ctx.font` is assigned a
   * handful of times a frame rather than once per number. Assigning the font
   * forces a text-style reparse, which dominates the cost of drawing these.
   */
  private drawDamageNumbers(
    ctx: CanvasRenderingContext2D,
    fog: Uint8Array,
    gw: number,
    b: { x0: number; y0: number; x1: number; y1: number },
  ): void {
    const w = this.world;
    const buckets = this.dmgBuckets;
    for (const list of buckets) list.length = 0;

    for (const fx of w.effects) {
      if (fx.kind !== 'dmg') continue;
      if (fx.age >= fx.life) continue;
      if (fx.x < b.x0 || fx.x > b.x1 || fx.y < b.y0 || fx.y > b.y1) continue;
      if (fog[worldToTile(fx.y) * gw + worldToTile(fx.x)] !== FOG_VISIBLE) continue;
      // Three size tiers: chip damage, solid hit, heavy hit.
      const tier = fx.size >= 25 ? 2 : fx.size >= 12 ? 1 : 0;
      buckets[tier].push(fx);
    }

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let tier = 0; tier < buckets.length; tier++) {
      const list = buckets[tier];
      if (list.length === 0) continue;
      ctx.font = DMG_FONTS[tier];
      for (const fx of list) {
        const t = fx.age / fx.life;
        ctx.globalAlpha = t < 0.25 ? t / 0.25 : (1 - t) * (1 - t);
        ctx.fillStyle = fx.color;
        ctx.fillText(fx.label ?? String(fx.size), fx.x, fx.y - t * 18);
      }
    }
    ctx.restore();
  }

  private drawBuilding(
    ctx: CanvasRenderingContext2D,
    e: Entity,
    view: ViewState,
    phase: number,
    alpha = 1,
  ): void {
    const def = buildingDef(e.defId);
    const pal = paletteFor(e.owner);
    const style = FACTIONS[def.faction].style;
    const w = def.tilesW * TILE - 3;
    const h = def.tilesH * TILE - 3;
    // A walking structure moves at 30 Hz like a unit, so it needs the same
    // interpolation or it visibly judders against units rendered at 60 fps.
    const moving = e.mobility === 'walking';
    const bx = moving ? e.px + (e.x - e.px) * alpha : e.x;
    const by = moving ? e.py + (e.y - e.py) * alpha : e.y;

    ctx.save();
    ctx.translate(bx, by);

    if (e.underConstruction) {
      // Foundations render as a dashed outline that fills in with progress.
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = pal.edge;
      ctx.lineWidth = 2;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      const fill = h * e.buildProgress;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-w / 2, h / 2 - fill, w, fill);
      ctx.clip();
      drawBuildingShape(ctx, lookForRole(def.role), w, h, pal, style, phase);
      ctx.restore();
    } else {
      if (def.attack) ctx.rotate(e.facing);
      drawBuildingShape(ctx, lookForRole(def.role), w, h, pal, style, phase);
    }
    ctx.restore();

    if (view.selection.has(e.id)) {
      ctx.save();
      ctx.strokeStyle = '#9dffd8';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx - w / 2 - 3, by - h / 2 - 3, w + 6, h + 6);
      ctx.restore();

      // Rally line. Players set these and then have no way to see where they
      // point, which makes a mis-set rally invisible until units start walking
      // somewhere surprising.
      const rallySet = Math.hypot(e.rallyX - e.x, e.rallyY - e.y) > TILE;
      if (def.produces.length > 0 && rallySet && e.owner === view.pid) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = pal.glow;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([7, 6]);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(e.rallyX, e.rallyY);
        ctx.stroke();
        ctx.setLineDash([]);
        // Flag at the far end.
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = pal.glow;
        ctx.beginPath();
        ctx.arc(e.rallyX, e.rallyY, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(e.rallyX, e.rallyY - 3);
        ctx.lineTo(e.rallyX, e.rallyY - 14);
        ctx.lineTo(e.rallyX + 9, e.rallyY - 11);
        ctx.lineTo(e.rallyX, e.rallyY - 8);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    const damaged = e.hp < e.maxHp;
    if (damaged || view.selection.has(e.id)) {
      this.healthBar(
        ctx,
        bx,
        by - h / 2 - 8,
        w * 0.9,
        e.hp / e.maxHp,
        this.relationOf(view.pid, e.owner),
      );
    }
    if (e.underConstruction) {
      this.progressBar(ctx, bx, by + h / 2 + 5, w * 0.9, e.buildProgress);
    } else if (e.mobility === 'packing' || e.mobility === 'unpacking') {
      // Pack and unpack are long, committed actions — show how far along they
      // are so the player can judge whether to cancel.
      const spec = def.mobile;
      if (spec) {
        const total = e.mobility === 'packing' ? spec.packTicks : spec.unpackTicks;
        this.progressBar(ctx, bx, by + h / 2 + 5, w * 0.9, 1 - e.phaseTimer / total);
      }
    }
  }

  private drawUnit(
    ctx: CanvasRenderingContext2D,
    e: Entity,
    view: ViewState,
    alpha: number,
    detail: boolean,
  ): void {
    const def = unitDef(e.defId);
    const pal = paletteFor(e.owner);
    const x = e.px + (e.x - e.px) * alpha;
    const y = e.py + (e.y - e.py) * alpha;

    if (view.selection.has(e.id)) {
      // Attack or heal range circle (semi-transparent) — StarCraft style.
      if (!def.worker && !def.heals && def.range > 0) {
        ctx.save();
        ctx.globalAlpha = 0.045;
        ctx.fillStyle = pal.glow;
        ctx.beginPath();
        ctx.arc(x, y, def.range + def.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.18;
        ctx.strokeStyle = pal.glow;
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.arc(x, y, def.range + def.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else if (def.heals && def.healRange) {
        // Green heal aura circle for medics.
        ctx.save();
        ctx.globalAlpha = 0.06;
        ctx.fillStyle = '#44ff99';
        ctx.beginPath();
        ctx.arc(x, y, def.healRange + def.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.22;
        ctx.strokeStyle = '#44ff99';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(x, y, def.healRange + def.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      // Animated dashed selection ring — rotates at 1 rev/s.
      const rot = (Date.now() / 1000) % (Math.PI * 2);
      const r = def.radius + 4.5;
      ctx.save();
      ctx.strokeStyle = '#a0ffdd';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([r * 0.55, r * 0.3]);
      ctx.lineDashOffset = -rot * r;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // Faint filled highlight under the ring.
      ctx.globalAlpha = 0.07;
      ctx.fillStyle = '#8ff5cc';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (detail) {
      // Soft contact shadow lifts units off the terrain.
      ctx.save();
      ctx.globalAlpha = 0.32;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(x, y + def.radius * 0.52, def.radius, def.radius * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      // Player-colour ground ring. With eight players on one map the silhouette
      // alone is not enough to tell armies apart; a flat colour disc under the
      // unit reads instantly, even in a crowd.
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x, y + def.radius * 0.5, def.radius * 0.82, 0.15, Math.PI - 0.15);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(e.facing);
    drawUnitShape(ctx, def.shape, def.size, pal);
    ctx.restore();

    // Cargo pip on loaded workers.
    if (e.cargo > 0) {
      ctx.save();
      ctx.fillStyle = e.cargoKind === 'lumen' ? LUMEN_EDGE : SCRAP_EDGE;
      ctx.beginPath();
      ctx.arc(x + def.radius * 0.7, y - def.radius * 0.8, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (e.hp < e.maxHp || view.selection.has(e.id)) {
      this.healthBar(
        ctx,
        x,
        y - def.radius - 7,
        def.radius * 2.2,
        e.hp / e.maxHp,
        this.relationOf(view.pid, e.owner),
      );
    }
  }

  /** Own / allied / enemy, the three tints health bars are drawn in. */
  private relationOf(viewer: PlayerId, owner: number): Relation {
    if (owner === viewer) return 'own';
    if (owner !== 0 && this.world.areAllied(viewer, owner as PlayerId)) return 'ally';
    return 'enemy';
  }

  /**
   * Health bars follow the usual RTS reading: your units green, teammates
   * yellow, everyone else red, darkening as they take damage. Drawn with flat
   * fills — a gradient per unit per frame is one of the most expensive things
   * you can do in a crowd, and at this size it is indistinguishable.
   */
  private healthBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    frac: number,
    relation: Relation,
  ): void {
    const bh = 4.5;
    const f = Math.max(0, Math.min(1, frac));
    const bx = x - width / 2;
    ctx.save();
    // Shadow + background track, as plain rects.
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(bx - 1.5, y - 1.5, width + 3, bh + 3);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(bx, y, width, bh);

    if (f > 0) {
      const tones = HEALTH_TONES[relation];
      ctx.fillStyle = f > 0.6 ? tones[0] : f > 0.3 ? tones[1] : tones[2];
      ctx.fillRect(bx, y, width * f, bh);
      // Single flat highlight stripe instead of a gradient.
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(bx, y, width * f, bh * 0.4);
    }
    ctx.restore();
  }

  private progressBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    frac: number,
  ): void {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, 5);
    ctx.fillStyle = '#6fd3ff';
    ctx.fillRect(x - width / 2, y, width * Math.max(0, Math.min(1, frac)), 3);
    ctx.restore();
  }

  /**
   * Fog is rasterised at one pixel per tile and scaled up with smoothing,
   * which gives soft edges for free instead of a blocky checkerboard.
   */
  private drawFog(
    ctx: CanvasRenderingContext2D,
    pid: PlayerId,
    b: { x0: number; y0: number; x1: number; y1: number },
  ): void {
    if (!this.fogCtx || !this.fogImage) return;
    const w = this.world;

    // The simulation only recomputes visibility every FOG_INTERVAL ticks, so
    // rebuilding this texture every frame burns four full-grid blur passes for
    // an identical result. Rasterise once per fog update and blit the rest.
    const key = Math.floor(w.tick / FOG_INTERVAL);
    if (key !== this.fogKey) {
      this.fogKey = key;
      this.rasteriseFog(pid);
    }

    // Upscaling one pixel per tile by 24x is costly over a whole large map, so
    // only the visible slice is stretched. The blur baked into the texture
    // already does the softening; default filtering is enough here.
    const sx = Math.max(0, Math.floor(b.x0 / TILE));
    const sy = Math.max(0, Math.floor(b.y0 / TILE));
    const sx1 = Math.min(w.grid.w, Math.ceil(b.x1 / TILE));
    const sy1 = Math.min(w.grid.h, Math.ceil(b.y1 / TILE));
    const sw = Math.max(1, sx1 - sx);
    const sh = Math.max(1, sy1 - sy);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      this.fogCanvas,
      sx, sy, sw, sh,
      sx * TILE, sy * TILE, sw * TILE, sh * TILE,
    );
    ctx.restore();
  }

  private rasteriseFog(pid: PlayerId): void {
    if (!this.fogCtx || !this.fogImage) return;
    const w = this.world;
    const fog = w.players[pid].fog;
    const data = this.fogImage.data;
    const gw = w.grid.w;
    const gh = w.grid.h;

    if (!this.fogA || !this.fogB) {
      this.fogA = new Float32Array(gw * gh);
      this.fogB = new Float32Array(gw * gh);
    }
    const a = this.fogA;
    const b = this.fogB;

    for (let i = 0; i < fog.length; i++) {
      const v = fog[i];
      a[i] = v === FOG_VISIBLE ? 0 : v === FOG_EXPLORED ? 128 : 242;
    }

    // Two separable 3-tap box passes ≈ a Gaussian. Bilinear upscaling alone
    // leaves hard tile edges because neighbouring tiles share one flat value;
    // blurring the alpha first is what actually makes the fog read as fog.
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < gh; y++) {
        const row = y * gw;
        for (let x = 0; x < gw; x++) {
          const l = a[row + (x > 0 ? x - 1 : 0)];
          const c = a[row + x];
          const r = a[row + (x < gw - 1 ? x + 1 : gw - 1)];
          b[row + x] = (l + c + c + r) * 0.25;
        }
      }
      for (let x = 0; x < gw; x++) {
        for (let y = 0; y < gh; y++) {
          const u = b[(y > 0 ? y - 1 : 0) * gw + x];
          const c = b[y * gw + x];
          const d = b[(y < gh - 1 ? y + 1 : gh - 1) * gw + x];
          a[y * gw + x] = (u + c + c + d) * 0.25;
        }
      }
    }

    for (let i = 0; i < a.length; i++) {
      const o = i * 4;
      // Warm dark fog matching quarry palette
      data[o] = 10;
      data[o + 1] = 8;
      data[o + 2] = 7;
      data[o + 3] = a[i] | 0;
    }
    this.fogCtx.putImageData(this.fogImage, 0, 0);
  }
}

export function factionLabel(world: World, pid: PlayerId): string {
  return FACTIONS[world.players[pid].faction].name;
}
