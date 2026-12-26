import { TILE, Terrain } from '../engine/grid';
import { LUMEN_COLOR, SCRAP_COLOR, paletteFor } from '../sim/colors';
import { FOG_INTERVAL, FOG_UNSEEN, FOG_VISIBLE } from '../sim/fog';
import { EKind } from '../sim/types';
import type { PlayerId } from '../sim/types';
import type { World } from '../sim/world';
import type { Camera } from './camera';
import { cachedTerrain } from './terrain';

/**
 * The minimap draws static terrain once, then overlays entities and fog each
 * frame. Clicking it jumps the camera; dragging scrubs.
 *
 * Fog is rasterised at one pixel per tile into a small offscreen canvas and
 * scaled up, rather than filling a rect per tile every frame — on a large
 * eight-player map that is the difference between ~21,000 draw calls a frame
 * and one.
 */
export class Minimap {
  private base: HTMLCanvasElement;
  readonly size: number;
  private scale: number;

  private fogCanvas: HTMLCanvasElement;
  private fogCtx: CanvasRenderingContext2D | null;
  private fogImage: ImageData | null;
  /** Fog is re-rasterised only when the simulation recomputes visibility. */
  private fogKey = -1;

  constructor(private world: World, size: number) {
    this.size = size;
    this.scale = size / Math.max(world.grid.worldW, world.grid.worldH);
    this.base = document.createElement('canvas');
    this.base.width = size;
    this.base.height = size;
    this.paintBase();

    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = world.grid.w;
    this.fogCanvas.height = world.grid.h;
    this.fogCtx = this.fogCanvas.getContext('2d');
    this.fogImage = this.fogCtx
      ? this.fogCtx.createImageData(world.grid.w, world.grid.h)
      : null;
  }

  private paintBase(): void {
    const ctx = this.base.getContext('2d');
    if (!ctx) return;
    const g = this.world.grid;
    // Share the battlefield's terrain palette when the renderer has built it.
    const layer = cachedTerrain(g);
    if (layer) {
      layer.paintMini(ctx, this.size, this.scale);
      return;
    }
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, this.size, this.size);
    const px = TILE * this.scale;
    for (let ty = 0; ty < g.h; ty++) {
      for (let tx = 0; tx < g.w; tx++) {
        const kind = g.terrain[g.idx(tx, ty)];
        ctx.fillStyle =
          kind === Terrain.Rock ? '#11151e' : kind === Terrain.Rough ? '#332e22' : '#242b37';
        ctx.fillRect(tx * px, ty * px, px + 0.6, px + 0.6);
      }
    }
  }

  /** One pixel per tile: transparent where lit, dim where remembered. */
  private rasteriseFog(pid: PlayerId): void {
    if (!this.fogCtx || !this.fogImage) return;
    const fog = this.world.players[pid].fog;
    const data = this.fogImage.data;
    for (let i = 0; i < fog.length; i++) {
      const v = fog[i];
      const o = i * 4;
      data[o] = 4;
      data[o + 1] = 6;
      data[o + 2] = 10;
      data[o + 3] = v === FOG_VISIBLE ? 0 : v === FOG_UNSEEN ? 242 : 128;
    }
    this.fogCtx.putImageData(this.fogImage, 0, 0);
  }

  render(ctx: CanvasRenderingContext2D, cam: Camera, pid: PlayerId): void {
    const w = this.world;
    const s = this.scale;
    ctx.clearRect(0, 0, this.size, this.size);
    ctx.drawImage(this.base, 0, 0);

    const fog = w.players[pid].fog;
    const gw = w.grid.w;

    // Entities first, so the fog layer dims the ones in remembered ground.
    for (const e of w.entities) {
      if (!e.alive) continue;
      const tx = Math.floor(e.x / TILE);
      const ty = Math.floor(e.y / TILE);
      const vis = fog[ty * gw + tx];
      if (e.owner !== pid && !w.areAllied(pid, e.owner)) {
        if (e.kind === EKind.Unit && vis !== FOG_VISIBLE) continue;
        if (vis === FOG_UNSEEN) continue;
      }

      if (e.kind === EKind.Resource) {
        ctx.fillStyle = e.resKind === 'scrap' ? SCRAP_COLOR : LUMEN_COLOR;
        ctx.fillRect(e.x * s - 1, e.y * s - 1, 2.5, 2.5);
      } else {
        const pal = paletteFor(e.owner);
        ctx.fillStyle = pal.body;
        const size = e.kind === EKind.Building ? Math.max(3.5, e.radius * s * 2) : 2.6;
        ctx.fillRect(e.x * s - size / 2, e.y * s - size / 2, size, size);
      }
    }

    const key = Math.floor(w.tick / FOG_INTERVAL);
    if (key !== this.fogKey) {
      this.fogKey = key;
      this.rasteriseFog(pid);
    }
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fogCanvas, 0, 0, this.size, this.size);
    ctx.restore();

    // Viewport rectangle.
    ctx.strokeStyle = 'rgba(220, 245, 255, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cam.x * s, cam.y * s, cam.spanW * s, cam.spanH * s);
  }

  /** Converts a click inside the minimap to world coordinates. */
  toWorld(mx: number, my: number): { x: number; y: number } {
    return { x: mx / this.scale, y: my / this.scale };
  }
}
