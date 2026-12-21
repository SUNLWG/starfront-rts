import { Grid, TILE, Terrain } from '../engine/grid';
import { Rng } from '../engine/math';
import { FACTIONS, STARTING_WORKERS, buildingDef } from './defs';
import type { FactionId, PlayerId } from './types';
import { World } from './world';

export const MAP_W = 84;
export const MAP_H = 84;

export interface MatchSetup {
  seed: number;
  playerFaction: FactionId;
  enemyFaction: FactionId;
}

interface BaseSite {
  tx: number;
  ty: number;
}

/**
 * Builds a point-symmetric two-player map: whatever is placed for player 1 is
 * mirrored through the centre for player 2, so neither side has a terrain edge.
 */
export function createMatch(setup: MatchSetup): World {
  const rng = new Rng(setup.seed);
  const grid = new Grid(MAP_W, MAP_H);

  const mirror = (tx: number, ty: number): BaseSite => ({
    tx: MAP_W - 1 - tx,
    ty: MAP_H - 1 - ty,
  });

  carveTerrain(grid, rng, mirror);

  const base1: BaseSite = { tx: 10, ty: 10 };
  const base2 = mirror(base1.tx + 3, base1.ty + 3);

  // Clear flat ground around both bases so neither opens in a rock pocket.
  clearArea(grid, base1.tx - 4, base1.ty - 4, 16, 16);
  clearArea(grid, base2.tx - 11, base2.ty - 11, 16, 16);

  const world = new World({
    grid,
    seed: setup.seed ^ 0x5bf03635,
    factions: { 1: setup.playerFaction, 2: setup.enemyFaction },
    aiPlayers: [2],
  });

  placeBase(world, 1, setup.playerFaction, base1.tx, base1.ty);
  placeBase(world, 2, setup.enemyFaction, base2.tx - 3, base2.ty - 3);

  // Contested expansions along the centre diagonal.
  const expansions: BaseSite[] = [
    { tx: 40, ty: 14 },
    { tx: 14, ty: 46 },
  ];
  for (const ex of expansions) {
    const m = mirror(ex.tx, ex.ty);
    clearArea(grid, ex.tx - 3, ex.ty - 3, 9, 9);
    clearArea(grid, m.tx - 5, m.ty - 5, 9, 9);
    scatterField(world, grid, rng, ex.tx, ex.ty, 4, 1);
    scatterField(world, grid, rng, m.tx, m.ty, 4, 1);
  }

  world.recomputeSupply();
  return world;
}

function placeBase(
  world: World,
  pid: PlayerId,
  faction: FactionId,
  tx: number,
  ty: number,
): void {
  const info = FACTIONS[faction];
  const hqDef = buildingDef(info.hq);
  const hq = world.spawnBuilding(info.hq, pid, tx, ty, true);

  const player = world.players[pid];
  player.startX = hq.x;
  player.startY = hq.y;

  // A ring of scrap plus one lumen vent — the standard opening economy.
  const fieldOffsets: Array<[number, number]> = [
    [-4, 0],
    [-4, 2],
    [-3, -3],
    [0, -4],
    [2, -4],
    [6, 1],
    [6, 3],
    [1, 6],
  ];
  for (const [dx, dy] of fieldOffsets) {
    const fx = tx + dx;
    const fy = ty + dy;
    if (world.grid.openTerrain(fx, fy) && !world.grid.blocked[world.grid.idx(fx, fy)]) {
      world.spawnResource('scrap', fx, fy);
    }
  }
  const ventSpots: Array<[number, number]> = [
    [6, 6],
    [-4, 6],
  ];
  for (const [dx, dy] of ventSpots) {
    const fx = tx + dx;
    const fy = ty + dy;
    if (world.grid.openTerrain(fx, fy) && !world.grid.blocked[world.grid.idx(fx, fy)]) {
      world.spawnResource('lumen', fx, fy);
    }
  }

  // Starting workers, fanned out below the HQ and already mining.
  for (let i = 0; i < STARTING_WORKERS; i++) {
    const angle = (i / STARTING_WORKERS) * Math.PI * 0.9 + Math.PI * 0.25;
    const r = hqDef.tilesW * TILE * 0.72;
    const unit = world.spawnUnit(
      info.worker,
      pid,
      hq.x + Math.cos(angle) * r,
      hq.y + Math.sin(angle) * r,
    );
    unit.depotId = hq.id;
  }

  // Assign each starting worker to the closest field.
  const fields = world.entities.filter(
    (e) => e.alive && e.kind === 2 && Math.hypot(e.x - hq.x, e.y - hq.y) < TILE * 12,
  );
  const workers = world.entities.filter(
    (e) => e.alive && e.kind === 0 && e.owner === pid,
  );
  workers.forEach((worker, i) => {
    if (fields.length === 0) return;
    const field = fields[i % fields.length];
    worker.order.kind = 'harvest';
    worker.order.targetId = field.id;
    worker.nodeId = field.id;
  });
}

/** A small cluster of resource fields around a point. */
function scatterField(
  world: World,
  grid: Grid,
  rng: Rng,
  tx: number,
  ty: number,
  scrapCount: number,
  lumenCount: number,
): void {
  let placed = 0;
  let guard = 0;
  while (placed < scrapCount && guard++ < 200) {
    const fx = tx + rng.int(-3, 3);
    const fy = ty + rng.int(-3, 3);
    if (!grid.openTerrain(fx, fy)) continue;
    if (occupied(world, fx, fy)) continue;
    world.spawnResource('scrap', fx, fy);
    placed++;
  }
  placed = 0;
  guard = 0;
  while (placed < lumenCount && guard++ < 200) {
    const fx = tx + rng.int(-3, 3);
    const fy = ty + rng.int(-3, 3);
    if (!grid.openTerrain(fx, fy)) continue;
    if (occupied(world, fx, fy)) continue;
    world.spawnResource('lumen', fx, fy);
    placed++;
  }
}

function occupied(world: World, tx: number, ty: number): boolean {
  if (world.grid.blocked[world.grid.idx(tx, ty)] === 1) return true;
  for (const e of world.entities) {
    if (e.alive && e.kind === 2 && e.tileX === tx && e.tileY === ty) return true;
  }
  return false;
}

function clearArea(grid: Grid, tx: number, ty: number, w: number, h: number): void {
  for (let y = ty; y < ty + h; y++) {
    for (let x = tx; x < tx + w; x++) {
      if (!grid.inBounds(x, y)) continue;
      grid.terrain[grid.idx(x, y)] = Terrain.Plain;
    }
  }
}

/**
 * Lays down rock clusters and rough patches, mirrored through the centre,
 * then carves a guaranteed corridor so no base can be walled in by terrain.
 */
function carveTerrain(
  grid: Grid,
  rng: Rng,
  mirror: (tx: number, ty: number) => BaseSite,
): void {
  const blobs = 26;
  for (let i = 0; i < blobs; i++) {
    const cx = rng.int(4, MAP_W - 5);
    const cy = rng.int(4, MAP_H - 5);
    const rad = rng.int(2, 5);
    const kind = rng.chance(0.55) ? Terrain.Rock : Terrain.Rough;
    paintBlob(grid, rng, cx, cy, rad, kind);
    const m = mirror(cx, cy);
    paintBlob(grid, rng, m.tx, m.ty, rad, kind);
  }

  // A rough ridge across the middle: crossable, but slow and costly.
  for (let i = 0; i < 18; i++) {
    const t = i / 17;
    const x = Math.round(8 + t * (MAP_W - 16));
    const y = Math.round(MAP_H - 8 - t * (MAP_H - 16) + Math.sin(t * 6) * 5);
    paintBlob(grid, rng, x, y, rng.int(2, 4), Terrain.Rough);
  }

  // Three chokepoint rock walls with gaps, mirrored.
  const walls: Array<[number, number, number, number]> = [
    [30, 30, 1, 0],
    [52, 20, 0, 1],
    [20, 52, 0, 1],
  ];
  for (const [wx, wy, dx, dy] of walls) {
    for (let i = -7; i <= 7; i++) {
      if (Math.abs(i) <= 2) continue; // leave a gap to walk through
      const x = wx + dx * i;
      const y = wy + dy * i;
      if (grid.inBounds(x, y)) grid.terrain[grid.idx(x, y)] = Terrain.Rock;
      const m = mirror(x, y);
      if (grid.inBounds(m.tx, m.ty)) grid.terrain[grid.idx(m.tx, m.ty)] = Terrain.Rock;
    }
  }

  // Hard border of rock so nothing wanders off the edge.
  for (let x = 0; x < MAP_W; x++) {
    grid.terrain[grid.idx(x, 0)] = Terrain.Rock;
    grid.terrain[grid.idx(x, MAP_H - 1)] = Terrain.Rock;
  }
  for (let y = 0; y < MAP_H; y++) {
    grid.terrain[grid.idx(0, y)] = Terrain.Rock;
    grid.terrain[grid.idx(MAP_W - 1, y)] = Terrain.Rock;
  }

  carveCorridor(grid, 12, 12, MAP_W - 13, MAP_H - 13);
}

function paintBlob(
  grid: Grid,
  rng: Rng,
  cx: number,
  cy: number,
  rad: number,
  kind: Terrain,
): void {
  for (let y = cy - rad; y <= cy + rad; y++) {
    for (let x = cx - rad; x <= cx + rad; x++) {
      if (!grid.inBounds(x, y)) continue;
      const d = Math.hypot(x - cx, y - cy);
      if (d > rad) continue;
      // Ragged edges read better than perfect circles.
      if (d > rad - 1 && rng.chance(0.45)) continue;
      grid.terrain[grid.idx(x, y)] = kind;
    }
  }
}

/** Bulldozes a walkable lane between two points. */
function carveCorridor(grid: Grid, ax: number, ay: number, bx: number, by: number): void {
  let x = ax;
  let y = ay;
  let guard = 0;
  while ((x !== bx || y !== by) && guard++ < 4000) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!grid.inBounds(nx, ny)) continue;
        if (nx === 0 || ny === 0 || nx === MAP_W - 1 || ny === MAP_H - 1) continue;
        if (grid.terrain[grid.idx(nx, ny)] === Terrain.Rock) {
          grid.terrain[grid.idx(nx, ny)] = Terrain.Rough;
        }
      }
    }
    if (x < bx) x++;
    else if (x > bx) x--;
    if (y < by) y++;
    else if (y > by) y--;
  }
}
