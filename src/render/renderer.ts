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
import { FOG_EXPLORED, FOG_UNSEEN, FOG_VISIBLE } from '../sim/fog';
import { EKind } from '../sim/types';
import type { Entity, PlayerId } from '../sim/types';
import type { World } from '../sim/world';
import { Camera } from './camera';
import {
  drawBuildingShape,
  drawResourceShape,
  drawUnitShape,
  lookForRole,
} from './shapes';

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
  ctx.fillStyle = '#1b2029';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Two octaves of smooth value noise. Per-tile random jitter reads as a
  // checkerboard because neighbouring tiles are uncorrelated; interpolating
  // from a coarse lattice gives broad patches that look like ground instead.
  const broad = makeNoise(rng, Math.ceil(grid.w / 7) + 2, Math.ceil(grid.h / 7) + 2);
  const fine = makeNoise(rng, Math.ceil(grid.w / 2) + 2, Math.ceil(grid.h / 2) + 2);

  const isRock = (tx: number, ty: number) =>
    grid.inBounds(tx, ty) && grid.terrain[grid.idx(tx, ty)] === Terrain.Rock;

  for (let ty = 0; ty < grid.h; ty++) {
    for (let tx = 0; tx < grid.w; tx++) {
      const kind = grid.terrain[grid.idx(tx, ty)];
      const x = tx * TILE;
      const y = ty * TILE;
      const n = broad(tx / 7, ty / 7) * 0.7 + fine(tx / 2, ty / 2) * 0.3;
      const lift = (n - 0.5) * 0.09;

      if (kind === Terrain.Rock) {
        ctx.fillStyle = shade('#151a25', lift * 0.6);
        ctx.fillRect(x, y, TILE, TILE);
      } else if (kind === Terrain.Rough) {
        ctx.fillStyle = shade('#332e23', lift);
        ctx.fillRect(x, y, TILE, TILE);
      } else {
        ctx.fillStyle = shade('#232936', lift);
        ctx.fillRect(x, y, TILE, TILE);
      }
    }
  }

  // Cliff faces: only edges where rock meets open ground get drawn, so the
  // rock reads as raised mass rather than flat dark tiles.
  for (let ty = 0; ty < grid.h; ty++) {
    for (let tx = 0; tx < grid.w; tx++) {
      if (!isRock(tx, ty)) continue;
      const x = tx * TILE;
      const y = ty * TILE;

      if (!isRock(tx, ty - 1)) {
        ctx.fillStyle = 'rgba(132, 150, 180, 0.30)';
        ctx.fillRect(x, y, TILE, 2.5);
      }
      if (!isRock(tx, ty + 1)) {
        // Drop shadow spilling onto the ground below the cliff.
        const g = ctx.createLinearGradient(0, y + TILE - 5, 0, y + TILE + 7);
        g.addColorStop(0, 'rgba(0,0,0,0.55)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, y + TILE - 5, TILE, 12);
      }
      if (!isRock(tx - 1, ty)) {
        ctx.fillStyle = 'rgba(120, 138, 168, 0.16)';
        ctx.fillRect(x, y, 2, TILE);
      }
      if (!isRock(tx + 1, ty)) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
        ctx.fillRect(x + TILE - 2, y, 2, TILE);
      }
    }
  }

  // Scattered detail, kept sparse so it reads as texture rather than noise.
  for (let ty = 0; ty < grid.h; ty++) {
    for (let tx = 0; tx < grid.w; tx++) {
      const kind = grid.terrain[grid.idx(tx, ty)];
      const x = tx * TILE;
      const y = ty * TILE;
      if (kind === Terrain.Rough) {
        ctx.fillStyle = 'rgba(96, 84, 62, 0.55)';
        for (let i = 0; i < 3; i++) {
          ctx.fillRect(
            x + rng.range(2, TILE - 5),
            y + rng.range(2, TILE - 5),
            rng.range(1.5, 3),
            rng.range(1.5, 3),
          );
        }
      } else if (kind === Terrain.Plain && rng.chance(0.05)) {
        ctx.fillStyle = 'rgba(150, 170, 200, 0.07)';
        ctx.fillRect(x + rng.range(3, 15), y + rng.range(3, 15), rng.range(3, 6), 2);
      }
    }
  }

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
    ctx.fillStyle = '#0c0f15';
    ctx.fillRect(0, 0, cam.viewW, cam.viewH);

    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    const b = cam.bounds(TILE * 2);
    ctx.drawImage(this.terrain, 0, 0);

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
        if (fog[worldToTile(e.y) * gw + worldToTile(e.x)] === FOG_UNSEEN) continue;
      }
      this.drawBuilding(ctx, e, view, phase);
    }

    // --- units ---
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Unit) continue;
      if (e.x < b.x0 || e.x > b.x1 || e.y < b.y0 || e.y > b.y1) continue;
      if (e.owner !== view.pid) {
        if (fog[worldToTile(e.y) * gw + worldToTile(e.x)] !== FOG_VISIBLE) continue;
      }
      this.drawUnit(ctx, e, view, alpha);
    }

    // --- projectiles ---
    for (const p of w.projectiles) {
      if (!p.alive) continue;
      const x = p.px + (p.x - p.px) * alpha;
      const y = p.py + (p.y - p.py) * alpha;
      if (fog[worldToTile(y) * gw + worldToTile(x)] !== FOG_VISIBLE) continue;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size * 0.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // --- effects ---
    for (const fx of w.effects) {
      const t = fx.age / fx.life;
      if (t >= 1) continue;
      if (fog[worldToTile(fx.y) * gw + worldToTile(fx.x)] === FOG_UNSEEN) continue;
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = fx.color;
      ctx.fillStyle = fx.color;
      if (fx.kind === 'hit' || fx.kind === 'spark') {
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.size * (0.6 + t), 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.lineWidth = 2.5 * (1 - t) + 0.5;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.size * (0.4 + t * 1.4), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // --- move / attack ping ---
    if (view.pingAge < 26) {
      const t = view.pingAge / 26;
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = view.pingHostile ? '#ff7a6b' : '#8df3c6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(view.pingX, view.pingY, 6 + t * 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    this.drawFog(ctx, view.pid);
    ctx.restore();

    // --- selection rectangle, in screen space ---
    if (view.dragging) {
      const x = Math.min(view.dragX0, view.dragX1);
      const y = Math.min(view.dragY0, view.dragY1);
      const dw = Math.abs(view.dragX1 - view.dragX0);
      const dh = Math.abs(view.dragY1 - view.dragY0);
      ctx.save();
      ctx.fillStyle = 'rgba(110, 240, 190, 0.12)';
      ctx.strokeStyle = 'rgba(160, 255, 215, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, y, dw, dh);
      ctx.strokeRect(x, y, dw, dh);
      ctx.restore();
    }
  }

  private drawBuilding(
    ctx: CanvasRenderingContext2D,
    e: Entity,
    view: ViewState,
    phase: number,
  ): void {
    const def = buildingDef(e.defId);
    const pal = paletteFor(e.owner);
    const crystal = def.faction === 'tessellate';
    const w = def.tilesW * TILE - 3;
    const h = def.tilesH * TILE - 3;

    ctx.save();
    ctx.translate(e.x, e.y);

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
      drawBuildingShape(ctx, lookForRole(def.role), w, h, pal, crystal, phase);
      ctx.restore();
    } else {
      if (def.attack) ctx.rotate(e.facing);
      drawBuildingShape(ctx, lookForRole(def.role), w, h, pal, crystal, phase);
    }
    ctx.restore();

    if (view.selection.has(e.id)) {
      ctx.save();
      ctx.strokeStyle = '#9dffd8';
      ctx.lineWidth = 2;
      ctx.strokeRect(e.x - w / 2 - 3, e.y - h / 2 - 3, w + 6, h + 6);
      ctx.restore();
    }

    const damaged = e.hp < e.maxHp;
    if (damaged || view.selection.has(e.id)) {
      this.healthBar(ctx, e.x, e.y - h / 2 - 8, w * 0.9, e.hp / e.maxHp, e.owner);
    }
    if (e.underConstruction) {
      this.progressBar(ctx, e.x, e.y + h / 2 + 5, w * 0.9, e.buildProgress);
    }
  }

  private drawUnit(
    ctx: CanvasRenderingContext2D,
    e: Entity,
    view: ViewState,
    alpha: number,
  ): void {
    const def = unitDef(e.defId);
    const pal = paletteFor(e.owner);
    const x = e.px + (e.x - e.px) * alpha;
    const y = e.py + (e.y - e.py) * alpha;

    if (view.selection.has(e.id)) {
      ctx.save();
      ctx.strokeStyle = '#9dffd8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(x, y, def.radius + 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Soft contact shadow lifts units off the terrain.
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(x, y + def.radius * 0.5, def.radius * 0.9, def.radius * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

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
      this.healthBar(ctx, x, y - def.radius - 7, def.radius * 2.2, e.hp / e.maxHp, e.owner);
    }
  }

  private healthBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    frac: number,
    owner: number,
  ): void {
    const h = 3.5;
    const f = Math.max(0, Math.min(1, frac));
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, h + 2);
    // Green/amber/red by remaining health, tinted by ownership.
    ctx.fillStyle = f > 0.6 ? '#57e08a' : f > 0.3 ? '#f2c14e' : '#ef5f52';
    if (owner === 2 && f > 0.6) ctx.fillStyle = '#e8705f';
    ctx.fillRect(x - width / 2, y, width * f, h);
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
  private drawFog(ctx: CanvasRenderingContext2D, pid: PlayerId): void {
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
      data[o] = 4;
      data[o + 1] = 6;
      data[o + 2] = 10;
      data[o + 3] = a[i] | 0;
    }
    this.fogCtx.putImageData(this.fogImage, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.fogCanvas, 0, 0, w.grid.worldW, w.grid.worldH);
    ctx.restore();
  }
}

export function factionLabel(world: World, pid: PlayerId): string {
  return FACTIONS[world.players[pid].faction].name;
}
