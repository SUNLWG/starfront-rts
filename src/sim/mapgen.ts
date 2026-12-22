import { Grid, TILE, Terrain } from '../engine/grid';
import { Rng } from '../engine/math';
import { FACTIONS, STARTING_WORKERS, buildingDef } from './defs';
import type { FactionId, PlayerId } from './types';
import { World } from './world';

export const MAP_W = 84;
export const MAP_H = 84;

export type MapType = 'ashfall' | 'canyon' | 'archipelago' | 'fortress';

export interface MatchSetup {
  seed: number;
  playerFaction: FactionId;
  enemyFaction: FactionId;
  mapType?: MapType;
}

interface BaseSite {
  tx: number;
  ty: number;
}

/**
 * Builds a point-symmetric two-player map. Whatever is placed for player 1 is
 * mirrored through the centre for player 2.
 */
export function createMatch(setup: MatchSetup): World {
  const rng = new Rng(setup.seed);
  const grid = new Grid(MAP_W, MAP_H);
  const mapType = setup.mapType ?? 'ashfall';

  const mirror = (tx: number, ty: number): BaseSite => ({
    tx: MAP_W - 1 - tx,
    ty: MAP_H - 1 - ty,
  });

  switch (mapType) {
    case 'canyon':    carveCanyon(grid, rng, mirror);    break;
    case 'archipelago': carveArchipelago(grid, rng, mirror); break;
    case 'fortress':  carveFortress(grid, rng, mirror);  break;
    default:          carveAshfall(grid, rng, mirror);   break;
  }

  const base1: BaseSite = { tx: 10, ty: 10 };
  const base2 = mirror(base1.tx + 3, base1.ty + 3);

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

  // Contested expansion fields — layout varies by map type.
  if (mapType === 'canyon') {
    placeExpansion(world, grid, rng, mirror, 42, 10);
    placeExpansion(world, grid, rng, mirror, 10, 42);
    placeExpansion(world, grid, rng, mirror, 42, 42);
  } else if (mapType === 'archipelago') {
    placeExpansion(world, grid, rng, mirror, 42, 15);
    placeExpansion(world, grid, rng, mirror, 15, 42);
  } else if (mapType === 'fortress') {
    placeExpansion(world, grid, rng, mirror, 40, 10);
    placeExpansion(world, grid, rng, mirror, 40, 30);
  } else {
    // Ashfall — along the centre diagonal.
    placeExpansion(world, grid, rng, mirror, 40, 14);
    placeExpansion(world, grid, rng, mirror, 14, 46);
  }

  world.recomputeSupply();
  return world;
}

// ---------------------------------------------------------------------------
// Map generators
// ---------------------------------------------------------------------------

/**
 * Ashfall — scattered rock blobs, rough diagonal ridge, three chokepoint walls.
 * Classic open map with moderate terrain interruption.
 */
function carveAshfall(
  grid: Grid,
  rng: Rng,
  mirror: (tx: number, ty: number) => BaseSite,
): void {
  for (let i = 0; i < 26; i++) {
    const cx = rng.int(4, MAP_W - 5);
    const cy = rng.int(4, MAP_H - 5);
    const rad = rng.int(2, 5);
    const kind = rng.chance(0.55) ? Terrain.Rock : Terrain.Rough;
    paintBlob(grid, rng, cx, cy, rad, kind);
    const m = mirror(cx, cy);
    paintBlob(grid, rng, m.tx, m.ty, rad, kind);
  }

  for (let i = 0; i < 18; i++) {
    const t = i / 17;
    const x = Math.round(8 + t * (MAP_W - 16));
    const y = Math.round(MAP_H - 8 - t * (MAP_H - 16) + Math.sin(t * 6) * 5);
    paintBlob(grid, rng, x, y, rng.int(2, 4), Terrain.Rough);
  }

  const walls: Array<[number, number, number, number]> = [
    [30, 30, 1, 0],
    [52, 20, 0, 1],
    [20, 52, 0, 1],
  ];
  for (const [wx, wy, dx, dy] of walls) {
    for (let i = -7; i <= 7; i++) {
      if (Math.abs(i) <= 2) continue;
      const x = wx + dx * i;
      const y = wy + dy * i;
      if (grid.inBounds(x, y)) grid.terrain[grid.idx(x, y)] = Terrain.Rock;
      const m = mirror(x, y);
      if (grid.inBounds(m.tx, m.ty)) grid.terrain[grid.idx(m.tx, m.ty)] = Terrain.Rock;
    }
  }

  borderWalls(grid);
  carveCorridor(grid, 12, 12, MAP_W - 13, MAP_H - 13);
}

/**
 * Canyon — a wide rocky gorge runs top-to-bottom across the middle.
 * Two chokepoint gaps in the canyon walls define the battle lanes.
 * Each base sits in a broad valley; several natural ramps lead to the ridge.
 */
function carveCanyon(
  grid: Grid,
  rng: Rng,
  mirror: (tx: number, ty: number) => BaseSite,
): void {
  // Fill the central column with rock (canyon walls), 10 tiles wide.
  const CANYON_L = MAP_W / 2 - 5;
  const CANYON_R = MAP_W / 2 + 5;
  for (let y = 2; y < MAP_H - 2; y++) {
    for (let x = CANYON_L; x <= CANYON_R; x++) {
      grid.terrain[grid.idx(x, y)] = Terrain.Rock;
    }
  }

  // Carve two chokepoints (ramps through the canyon).
  const gaps = [22, 60];
  for (const gy of gaps) {
    for (let y = gy - 3; y <= gy + 3; y++) {
      for (let x = CANYON_L; x <= CANYON_R; x++) {
        grid.terrain[grid.idx(x, y)] = Terrain.Rough;
      }
    }
  }

  // Rough terrain lining the canyon interior for natural chokepoint look.
  for (let y = 2; y < MAP_H - 2; y++) {
    for (const x of [CANYON_L - 1, CANYON_L - 2, CANYON_R + 1, CANYON_R + 2]) {
      if (grid.inBounds(x, y)) {
        grid.terrain[grid.idx(x, y)] = Terrain.Rough;
      }
    }
  }

  // Random terrain blobs on each side.
  for (let i = 0; i < 20; i++) {
    const side = i % 2 === 0;
    const cx = side ? rng.int(4, CANYON_L - 4) : rng.int(CANYON_R + 4, MAP_W - 4);
    const cy = rng.int(4, MAP_H - 4);
    const rad = rng.int(2, 4);
    const kind = rng.chance(0.4) ? Terrain.Rock : Terrain.Rough;
    paintBlob(grid, rng, cx, cy, rad, kind);
    const m = mirror(cx, cy);
    if (grid.inBounds(m.tx, m.ty)) paintBlob(grid, rng, m.tx, m.ty, rad, kind);
  }

  borderWalls(grid);
}

/**
 * Archipelago — the two bases occupy rocky islands; three narrow land bridges
 * cross a sea of rough terrain. Control the bridges, control the map.
 */
function carveArchipelago(
  grid: Grid,
  rng: Rng,
  mirror: (tx: number, ty: number) => BaseSite,
): void {
  // Flood the whole map with rough terrain ("sea"), then carve islands.
  for (let y = 1; y < MAP_H - 1; y++) {
    for (let x = 1; x < MAP_W - 1; x++) {
      grid.terrain[grid.idx(x, y)] = Terrain.Rough;
    }
  }

  // Player 1 island: top-left quadrant, irregular shape.
  const island1Tiles: Array<[number, number]> = [];
  const islandCX = 18;
  const islandCY = 18;
  for (let y = 2; y < 32; y++) {
    for (let x = 2; x < 32; x++) {
      const d = Math.hypot(x - islandCX, y - islandCY);
      const jitter = (Math.sin(x * 1.7 + y * 2.3) + 1) * 2.5;
      if (d < 14 + jitter) {
        grid.terrain[grid.idx(x, y)] = Terrain.Plain;
        island1Tiles.push([x, y]);
      }
    }
  }

  // Mirror to create player 2 island.
  for (const [x, y] of island1Tiles) {
    const m = mirror(x, y);
    if (grid.inBounds(m.tx, m.ty)) grid.terrain[grid.idx(m.tx, m.ty)] = Terrain.Plain;
  }

  // Three land bridges (narrow corridors through the rough).
  const bridges: Array<[number, number, number, number]> = [
    [29, 29, MAP_W - 30, MAP_H - 30], // diagonal centre
    [42, 10, 42, MAP_H - 11],          // vertical near right
    [10, 42, MAP_W - 11, 42],          // horizontal near bottom
  ];
  for (const [ax, ay, bx, by] of bridges) {
    carveWideCorridor(grid, ax, ay, bx, by, 3);
  }

  // Rocky outcrops within the rough for variety.
  for (let i = 0; i < 12; i++) {
    const cx = rng.int(5, MAP_W - 5);
    const cy = rng.int(5, MAP_H - 5);
    if (grid.terrain[grid.idx(cx, cy)] === Terrain.Rough) {
      paintBlob(grid, rng, cx, cy, rng.int(1, 3), Terrain.Rock);
    }
  }

  borderWalls(grid);
}

/**
 * Fortress — each base is enclosed by a thick rock ring with one main
 * entrance and one back exit. Very defensible; walls create a mid-map neutral
 * zone rich in resources.
 */
function carveFortress(
  grid: Grid,
  rng: Rng,
  mirror: (tx: number, ty: number) => BaseSite,
): void {
  // Player 1 fortress ring: centred around (22, 22), outer radius 18, wall 3 tiles thick.
  const fCX = 22;
  const fCY = 22;
  for (let y = 1; y < MAP_H - 1; y++) {
    for (let x = 1; x < MAP_W - 1; x++) {
      const d = Math.hypot(x - fCX, y - fCY);
      if (d >= 14 && d <= 18) {
        grid.terrain[grid.idx(x, y)] = Terrain.Rock;
        // Mirror
        const m = mirror(x, y);
        if (grid.inBounds(m.tx, m.ty)) grid.terrain[grid.idx(m.tx, m.ty)] = Terrain.Rock;
      }
    }
  }

  // Main entrance: gap at the south-east face (toward centre of map).
  carveGap(grid, fCX + 11, fCY + 11, 4);
  const m1 = mirror(fCX + 11, fCY + 11);
  carveGap(grid, m1.tx - 4, m1.ty - 4, 4);

  // Secondary exit: gap at the north face.
  carveGap(grid, fCX - 1, fCY - 15, 3);
  const m2 = mirror(fCX - 1, fCY - 15);
  carveGap(grid, m2.tx, m2.ty + 1, 3);

  // Mid-map neutral rough terrain with extra resources (placed in createMatch).
  for (let i = 0; i < 15; i++) {
    const cx = rng.int(28, MAP_W - 28);
    const cy = rng.int(28, MAP_H - 28);
    paintBlob(grid, rng, cx, cy, rng.int(2, 4), Terrain.Rough);
  }

  borderWalls(grid);
  carveCorridor(grid, 12, 12, MAP_W - 13, MAP_H - 13);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function placeExpansion(
  world: World,
  grid: Grid,
  rng: Rng,
  mirror: (tx: number, ty: number) => BaseSite,
  tx: number,
  ty: number,
): void {
  const m = mirror(tx, ty);
  clearArea(grid, tx - 3, ty - 3, 9, 9);
  clearArea(grid, m.tx - 5, m.ty - 5, 9, 9);
  scatterField(world, grid, rng, tx, ty, 4, 1);
  scatterField(world, grid, rng, m.tx, m.ty, 4, 1);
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

  const fieldOffsets: Array<[number, number]> = [
    [-4, 0], [-4, 2], [-3, -3], [0, -4],
    [2, -4], [6, 1], [6, 3], [1, 6],
  ];
  for (const [dx, dy] of fieldOffsets) {
    const fx = tx + dx;
    const fy = ty + dy;
    if (world.grid.openTerrain(fx, fy) && !world.grid.blocked[world.grid.idx(fx, fy)]) {
      world.spawnResource('scrap', fx, fy);
    }
  }
  const ventSpots: Array<[number, number]> = [[6, 6], [-4, 6]];
  for (const [dx, dy] of ventSpots) {
    const fx = tx + dx;
    const fy = ty + dy;
    if (world.grid.openTerrain(fx, fy) && !world.grid.blocked[world.grid.idx(fx, fy)]) {
      world.spawnResource('lumen', fx, fy);
    }
  }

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

function borderWalls(grid: Grid): void {
  for (let x = 0; x < MAP_W; x++) {
    grid.terrain[grid.idx(x, 0)] = Terrain.Rock;
    grid.terrain[grid.idx(x, MAP_H - 1)] = Terrain.Rock;
  }
  for (let y = 0; y < MAP_H; y++) {
    grid.terrain[grid.idx(0, y)] = Terrain.Rock;
    grid.terrain[grid.idx(MAP_W - 1, y)] = Terrain.Rock;
  }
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
      if (d > rad - 1 && rng.chance(0.45)) continue;
      grid.terrain[grid.idx(x, y)] = kind;
    }
  }
}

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

function carveWideCorridor(
  grid: Grid,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfW: number,
): void {
  let x = ax;
  let y = ay;
  let guard = 0;
  while ((x !== bx || y !== by) && guard++ < 4000) {
    for (let dy = -halfW; dy <= halfW; dy++) {
      for (let dx = -halfW; dx <= halfW; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!grid.inBounds(nx, ny)) continue;
        if (nx === 0 || ny === 0 || nx === MAP_W - 1 || ny === MAP_H - 1) continue;
        grid.terrain[grid.idx(nx, ny)] = Terrain.Plain;
      }
    }
    if (x < bx) x++;
    else if (x > bx) x--;
    if (y < by) y++;
    else if (y > by) y--;
  }
}

function carveGap(grid: Grid, cx: number, cy: number, r: number): void {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (!grid.inBounds(x, y)) continue;
      if (x === 0 || y === 0 || x === MAP_W - 1 || y === MAP_H - 1) continue;
      grid.terrain[grid.idx(x, y)] = Terrain.Plain;
    }
  }
}
