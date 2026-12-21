import { clamp } from '../engine/math';

export class Camera {
  /** World-space position of the viewport's top-left corner. */
  x = 0;
  y = 0;
  zoom = 1;
  viewW = 800;
  viewH = 600;

  readonly worldW: number;
  readonly worldH: number;

  readonly minZoom = 0.45;
  readonly maxZoom = 2.2;

  constructor(worldW: number, worldH: number) {
    this.worldW = worldW;
    this.worldH = worldH;
  }

  resize(w: number, h: number): void {
    this.viewW = w;
    this.viewH = h;
    this.clampToWorld();
  }

  /** Width/height of the visible world region at the current zoom. */
  get spanW(): number {
    return this.viewW / this.zoom;
  }

  get spanH(): number {
    return this.viewH / this.zoom;
  }

  pan(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.clampToWorld();
  }

  centerOn(wx: number, wy: number): void {
    this.x = wx - this.spanW / 2;
    this.y = wy - this.spanH / 2;
    this.clampToWorld();
  }

  /** Zooms toward a screen point so the world under the cursor stays put. */
  zoomAt(screenX: number, screenY: number, factor: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.zoom = clamp(this.zoom * factor, this.minZoom, this.maxZoom);
    const after = this.screenToWorld(screenX, screenY);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clampToWorld();
  }

  clampToWorld(): void {
    const spanW = this.spanW;
    const spanH = this.spanH;
    if (spanW >= this.worldW) {
      this.x = (this.worldW - spanW) / 2;
    } else {
      this.x = clamp(this.x, 0, this.worldW - spanW);
    }
    if (spanH >= this.worldH) {
      this.y = (this.worldH - spanH) / 2;
    } else {
      this.y = clamp(this.y, 0, this.worldH - spanH);
    }
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: (wx - this.x) * this.zoom, y: (wy - this.y) * this.zoom };
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: sx / this.zoom + this.x, y: sy / this.zoom + this.y };
  }

  /** Generous viewport bounds in world space, for culling. */
  bounds(pad = 64): { x0: number; y0: number; x1: number; y1: number } {
    return {
      x0: this.x - pad,
      y0: this.y - pad,
      x1: this.x + this.spanW + pad,
      y1: this.y + this.spanH + pad,
    };
  }
}
