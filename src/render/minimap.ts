import { TILE, Terrain } from '../engine/grid';
import { LUMEN_COLOR, SCRAP_COLOR, paletteFor } from '../sim/colors';
import { FOG_UNSEEN, FOG_VISIBLE } from '../sim/fog';
import { EKind } from '../sim/types';
import type { PlayerId } from '../sim/types';
import type { World } from '../sim/world';
import type { Camera } from './camera';

/**
 * The minimap draws static terrain once, then overlays entities and fog each
 * frame. Clicking it jumps the camera; dragging scrubs.
 */
export class Minimap {
  private base: HTMLCanvasElement;
  readonly size: number;
  private scale: number;

  constructor(private world: World, size: number) {
    this.size = size;
    this.scale = size / Math.max(world.grid.worldW, world.grid.worldH);
    this.base = document.createElement('canvas');
    this.base.width = size;
    this.base.height = size;
    this.paintBase();
  }

  private paintBase(): void {
    const ctx = this.base.getContext('2d');
    if (!ctx) return;
    const g = this.world.grid;
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, this.size, this.size);

    const px = (TILE * this.scale);
    for (let ty = 0; ty < g.h; ty++) {
      for (let tx = 0; tx < g.w; tx++) {
        const kind = g.terrain[g.idx(tx, ty)];
        ctx.fillStyle =
          kind === Terrain.Rock ? '#11151e' : kind === Terrain.Rough ? '#332e22' : '#242b37';
        ctx.fillRect(tx * px, ty * px, px + 0.6, px + 0.6);
      }
    }
  }

  render(ctx: CanvasRenderingContext2D, cam: Camera, pid: PlayerId): void {
    const w = this.world;
    const s = this.scale;
    ctx.clearRect(0, 0, this.size, this.size);
    ctx.drawImage(this.base, 0, 0);

    const fog = w.players[pid].fog;
    const gw = w.grid.w;
    const px = TILE * s;

    // Shade anything not currently lit.
    ctx.save();
    for (let ty = 0; ty < w.grid.h; ty++) {
      for (let tx = 0; tx < gw; tx++) {
        const v = fog[ty * gw + tx];
        if (v === FOG_VISIBLE) continue;
        ctx.fillStyle = v === FOG_UNSEEN ? 'rgba(4,6,10,0.95)' : 'rgba(4,6,10,0.5)';
        ctx.fillRect(tx * px, ty * px, px + 0.6, px + 0.6);
      }
    }
    ctx.restore();

    for (const e of w.entities) {
      if (!e.alive) continue;
      const tx = Math.floor(e.x / TILE);
      const ty = Math.floor(e.y / TILE);
      const vis = fog[ty * gw + tx];
      if (e.owner !== pid) {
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
