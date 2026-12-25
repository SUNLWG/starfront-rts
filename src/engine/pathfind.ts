import { Grid, TILE, tileCenter, worldToTile } from './grid';

const SQRT2 = Math.SQRT2;

/** Octile distance — the exact cost of the cheapest obstacle-free 8-way path. */
function heuristic(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return dx > dy ? dx + (SQRT2 - 1) * dy : dy + (SQRT2 - 1) * dx;
}

/**
 * The open tile to path to when the goal itself is blocked (a building,
 * usually). Picks the open tile whose centre is closest to the exact goal
 * point, in tile units, and among equally close ones the tile nearest the
 * walker. A plain ring scan around the goal tile would favour one side: the
 * centre of an even-sized building sits on a tile corner, so "the tile under
 * the centre" is off-centre, and the scan order adds a top-left bias on top.
 */
function openTileNear(
  grid: Grid,
  fx: number,
  fy: number,
  gx: number,
  gy: number,
  sx: number,
  sy: number,
  maxRadius: number,
): { tx: number; ty: number } | null {
  let best: { tx: number; ty: number } | null = null;
  let bestGoal = Infinity;
  let bestStart = Infinity;
  let foundAt = -1;
  for (let r = 1; r <= maxRadius; r++) {
    // One extra ring after the first hit: the off-centre goal tile can put a
    // closer candidate one ring further out.
    if (foundAt >= 0 && r > foundAt + 1) break;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = gx + dx;
        const ny = gy + dy;
        if (!grid.passable(nx, ny)) continue;
        if (foundAt < 0) foundAt = r;
        const dGoal = Math.round(((nx + 0.5 - fx) ** 2 + (ny + 0.5 - fy) ** 2) * 100);
        const dStart = (nx - sx) ** 2 + (ny - sy) ** 2;
        if (dGoal < bestGoal || (dGoal === bestGoal && dStart < bestStart)) {
          bestGoal = dGoal;
          bestStart = dStart;
          best = { tx: nx, ty: ny };
        }
      }
    }
  }
  return best;
}

/**
 * Grid A* with a binary heap, reusing its scratch arrays between searches.
 *
 * Scores are stamped with a search id rather than cleared, so a search costs
 * time proportional to the nodes it actually expands instead of to map size.
 */
export class PathFinder {
  private readonly w: number;
  private readonly h: number;
  private readonly g: Float64Array;
  private readonly f: Float64Array;
  private readonly cameFrom: Int32Array;
  private readonly stamp: Int32Array;
  private readonly closed: Uint8Array;
  private readonly closedStamp: Int32Array;
  private heap: Int32Array;
  private heapLen = 0;
  private search = 0;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    const n = w * h;
    this.g = new Float64Array(n);
    this.f = new Float64Array(n);
    this.cameFrom = new Int32Array(n);
    this.stamp = new Int32Array(n).fill(-1);
    this.closed = new Uint8Array(n);
    this.closedStamp = new Int32Array(n).fill(-1);
    this.heap = new Int32Array(1024);
  }

  private heapPush(node: number): void {
    if (this.heapLen === this.heap.length) {
      const bigger = new Int32Array(this.heap.length * 2);
      bigger.set(this.heap);
      this.heap = bigger;
    }
    let i = this.heapLen++;
    this.heap[i] = node;
    const f = this.f;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (f[this.heap[parent]] <= f[this.heap[i]]) break;
      const tmp = this.heap[parent];
      this.heap[parent] = this.heap[i];
      this.heap[i] = tmp;
      i = parent;
    }
  }

  private heapPop(): number {
    const top = this.heap[0];
    this.heapLen--;
    if (this.heapLen > 0) {
      this.heap[0] = this.heap[this.heapLen];
      const f = this.f;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let best = i;
        if (l < this.heapLen && f[this.heap[l]] < f[this.heap[best]]) best = l;
        if (r < this.heapLen && f[this.heap[r]] < f[this.heap[best]]) best = r;
        if (best === i) break;
        const tmp = this.heap[best];
        this.heap[best] = this.heap[i];
        this.heap[i] = tmp;
        i = best;
      }
    }
    return top;
  }

  /**
   * Finds a path in tile space and returns it as flattened world coordinates
   * `[x0, y0, x1, y1, ...]`, already smoothed. Returns an empty array when no
   * route exists or the unit is already at the goal.
   *
   * When the goal is unreachable but `partial` is set, the path leads to the
   * reachable tile that came closest — so units shuffle toward a walled-off
   * target instead of refusing to move at all.
   */
  find(
    grid: Grid,
    sxWorld: number,
    syWorld: number,
    gxWorld: number,
    gyWorld: number,
    maxNodes = 7000,
    partial = true,
  ): number[] {
    const sx = worldToTile(sxWorld);
    const sy = worldToTile(syWorld);
    let gx = worldToTile(gxWorld);
    let gy = worldToTile(gyWorld);
    if (!grid.inBounds(sx, sy) || !grid.inBounds(gx, gy)) return [];

    if (!grid.passable(gx, gy)) {
      const alt = openTileNear(grid, gxWorld / TILE, gyWorld / TILE, gx, gy, sx, sy, 14);
      if (!alt) return [];
      gx = alt.tx;
      gy = alt.ty;
    }
    if (sx === gx && sy === gy) return [];

    const w = this.w;
    const id = ++this.search;
    const start = sy * w + sx;
    const goal = gy * w + gx;

    this.heapLen = 0;
    this.stamp[start] = id;
    this.g[start] = 0;
    this.f[start] = heuristic(sx, sy, gx, gy);
    this.cameFrom[start] = -1;
    this.heapPush(start);

    let expanded = 0;
    let bestNode = start;
    let bestH = this.f[start];
    let found = false;

    while (this.heapLen > 0 && expanded < maxNodes) {
      const cur = this.heapPop();
      if (this.closedStamp[cur] === id && this.closed[cur] === 1) continue;
      this.closedStamp[cur] = id;
      this.closed[cur] = 1;
      expanded++;

      if (cur === goal) {
        found = true;
        bestNode = cur;
        break;
      }

      const cx = cur % w;
      const cy = (cur - cx) / w;
      const hCur = heuristic(cx, cy, gx, gy);
      if (hCur < bestH) {
        bestH = hCur;
        bestNode = cur;
      }

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (!grid.passable(nx, ny)) continue;
          // No cutting diagonally through the gap between two blocked tiles.
          if (dx !== 0 && dy !== 0) {
            if (!grid.passable(cx + dx, cy) || !grid.passable(cx, cy + dy)) continue;
          }
          const n = ny * w + nx;
          if (this.closedStamp[n] === id && this.closed[n] === 1) continue;

          const step = dx !== 0 && dy !== 0 ? SQRT2 : 1;
          // Rough ground is passable but expensive, so paths prefer roads.
          const cost = step / grid.speedMul(nx, ny);
          const tentative = this.g[cur] + cost;

          if (this.stamp[n] !== id) {
            this.stamp[n] = id;
            this.closed[n] = 0;
            this.closedStamp[n] = id;
            this.g[n] = tentative;
            this.f[n] = tentative + heuristic(nx, ny, gx, gy);
            this.cameFrom[n] = cur;
            this.heapPush(n);
          } else if (tentative < this.g[n]) {
            this.g[n] = tentative;
            this.f[n] = tentative + heuristic(nx, ny, gx, gy);
            this.cameFrom[n] = cur;
            this.heapPush(n);
          }
        }
      }
    }

    if (!found) {
      if (!partial || bestNode === start) return [];
    }

    // Walk the parent chain back to the start, then reverse.
    const tiles: number[] = [];
    let node = found ? goal : bestNode;
    let guard = 0;
    while (node !== -1 && guard++ < this.w * this.h) {
      tiles.push(node);
      if (node === start) break;
      node = this.cameFrom[node];
      if (this.stamp[node] !== id) break;
    }
    tiles.reverse();
    if (tiles.length <= 1) return [];

    return this.smooth(grid, tiles);
  }

  /**
   * Drops waypoints that a straight line can skip. Grid A* produces staircase
   * paths; without this, units visibly zigzag across open ground.
   */
  private smooth(grid: Grid, tiles: number[]): number[] {
    const w = this.w;
    const out: number[] = [];
    let anchor = 0;

    for (let probe = 2; probe < tiles.length; probe++) {
      const ax = tiles[anchor] % w;
      const ay = (tiles[anchor] - ax) / w;
      const px = tiles[probe] % w;
      const py = (tiles[probe] - px) / w;
      if (!lineClear(grid, ax, ay, px, py)) {
        const kx = tiles[probe - 1] % w;
        const ky = (tiles[probe - 1] - kx) / w;
        out.push(tileCenter(kx), tileCenter(ky));
        anchor = probe - 1;
      }
    }

    const lx = tiles[tiles.length - 1] % w;
    const ly = (tiles[tiles.length - 1] - lx) / w;
    out.push(tileCenter(lx), tileCenter(ly));
    return out;
  }
}

/**
 * Supercover line walk: true when every tile the segment touches is passable.
 */
export function lineClear(
  grid: Grid,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): boolean {
  let x = ax;
  let y = ay;
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx - dy;
  let guard = 0;

  for (;;) {
    if (!grid.passable(x, y)) return false;
    if (x === bx && y === by) return true;
    if (guard++ > (dx + dy) * 2 + 4) return false;

    const e2 = err * 2;
    if (e2 > -dy && e2 < dx) {
      // Diagonal step — both orthogonal neighbours must be open too, or the
      // line clips a corner a unit cannot physically squeeze through.
      if (!grid.passable(x + sx, y) || !grid.passable(x, y + sy)) return false;
      err -= dy;
      err += dx;
      x += sx;
      y += sy;
    } else if (e2 > -dy) {
      err -= dy;
      x += sx;
    } else {
      err += dx;
      y += sy;
    }
  }
}

/** Straight-line passability check in world coordinates. */
export function worldLineClear(
  grid: Grid,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): boolean {
  return lineClear(
    grid,
    worldToTile(ax),
    worldToTile(ay),
    worldToTile(bx),
    worldToTile(by),
  );
}

export { TILE };
