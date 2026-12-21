/** World units per map tile. */
export const TILE = 24;

export enum Terrain {
  /** Open ground. */
  Plain = 0,
  /** Passable, but units move slower across it. */
  Rough = 1,
  /** Impassable rock. */
  Rock = 2,
}

export const ROUGH_SPEED_MUL = 0.72;

/**
 * The static map. `terrain` never changes after generation; `blocked` tracks
 * building footprints and is updated as structures are placed and destroyed.
 */
export class Grid {
  readonly w: number;
  readonly h: number;
  readonly terrain: Uint8Array;
  readonly blocked: Uint8Array;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.terrain = new Uint8Array(w * h);
    this.blocked = new Uint8Array(w * h);
  }

  idx(tx: number, ty: number): number {
    return ty * this.w + tx;
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.w && ty < this.h;
  }

  /** Can a ground unit stand on this tile? */
  passable(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return false;
    const i = ty * this.w + tx;
    return this.terrain[i] !== Terrain.Rock && this.blocked[i] === 0;
  }

  /** Terrain-only passability, ignoring buildings (used for map generation). */
  openTerrain(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return false;
    return this.terrain[ty * this.w + tx] !== Terrain.Rock;
  }

  speedMul(tx: number, ty: number): number {
    if (!this.inBounds(tx, ty)) return 1;
    return this.terrain[ty * this.w + tx] === Terrain.Rough ? ROUGH_SPEED_MUL : 1;
  }

  /** Is every tile of this footprint free and buildable? */
  canPlace(tx: number, ty: number, w: number, h: number): boolean {
    for (let y = ty; y < ty + h; y++) {
      for (let x = tx; x < tx + w; x++) {
        if (!this.passable(x, y)) return false;
      }
    }
    return true;
  }

  setBlocked(tx: number, ty: number, w: number, h: number, value: boolean): void {
    const v = value ? 1 : 0;
    for (let y = ty; y < ty + h; y++) {
      if (y < 0 || y >= this.h) continue;
      for (let x = tx; x < tx + w; x++) {
        if (x < 0 || x >= this.w) continue;
        this.blocked[y * this.w + x] = v;
      }
    }
  }

  get worldW(): number {
    return this.w * TILE;
  }

  get worldH(): number {
    return this.h * TILE;
  }
}

export function worldToTile(v: number): number {
  return Math.floor(v / TILE);
}

export function tileCenter(t: number): number {
  return t * TILE + TILE / 2;
}

/**
 * Breadth-first search outward from a tile for the closest standable tile.
 * Used when an order targets a spot inside a rock or under a building.
 */
export function nearestPassable(
  grid: Grid,
  tx: number,
  ty: number,
  maxRadius = 16,
): { tx: number; ty: number } | null {
  if (grid.passable(tx, ty)) return { tx, ty };
  for (let r = 1; r <= maxRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        // Only walk the ring, not the filled square.
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (grid.passable(nx, ny)) return { tx: nx, ty: ny };
      }
    }
  }
  return null;
}
