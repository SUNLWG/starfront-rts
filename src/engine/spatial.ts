/**
 * Uniform spatial hash over the map, rebuilt every simulation tick.
 *
 * Separation steering and target acquisition both need "what is near me",
 * and doing that against every entity is quadratic. Bucketing by cell keeps
 * those queries proportional to local crowding instead of army size.
 */
export class SpatialHash {
  private readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly buckets: number[][];

  constructor(worldW: number, worldH: number, cell = 72) {
    this.cell = cell;
    this.cols = Math.max(1, Math.ceil(worldW / cell));
    this.rows = Math.max(1, Math.ceil(worldH / cell));
    this.buckets = new Array(this.cols * this.rows);
    for (let i = 0; i < this.buckets.length; i++) this.buckets[i] = [];
  }

  clear(): void {
    for (let i = 0; i < this.buckets.length; i++) {
      if (this.buckets[i].length > 0) this.buckets[i].length = 0;
    }
  }

  insert(id: number, x: number, y: number): void {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    this.buckets[cy * this.cols + cx].push(id);
  }

  /** Appends every id in cells overlapping the circle into `out`. */
  query(x: number, y: number, radius: number, out: number[]): number[] {
    out.length = 0;
    const minX = Math.max(0, Math.floor((x - radius) / this.cell));
    const maxX = Math.min(this.cols - 1, Math.floor((x + radius) / this.cell));
    const minY = Math.max(0, Math.floor((y - radius) / this.cell));
    const maxY = Math.min(this.rows - 1, Math.floor((y + radius) / this.cell));
    for (let cy = minY; cy <= maxY; cy++) {
      const row = cy * this.cols;
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.buckets[row + cx];
        for (let i = 0; i < bucket.length; i++) out.push(bucket[i]);
      }
    }
    return out;
  }
}
