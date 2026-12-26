import { Grid, TILE, Terrain } from '../engine/grid';
import { Rng } from '../engine/math';
import { FACTIONS, STARTING_WORKERS, buildingDef } from './defs';
import { EKind } from './types';
import type { FactionId, PlayerId } from './types';
import { World } from './world';
import type { PlayerSetup } from './world';

/** Default size, used for a two-player match. Larger counts scale up. */
export const MAP_W = 84;
export const MAP_H = 84;

export type MapType = 'ashfall' | 'canyon' | 'archipelago' | 'fortress' | 'crater' | 'glacier' | 'highlands';

/** Every battlefield, in the order the menu lists them. */
export const MAP_TYPES: MapType[] = ['ashfall', 'canyon', 'archipelago', 'fortress', 'crater', 'glacier', 'highlands'];

export interface MatchSetup {
  seed: number;
  players: PlayerSetup[];
  mapType?: MapType;
}

/**
 * Map side length in tiles for a given player count. Every player needs room
 * for a base, a natural expansion and a march toward the middle, so the side
 * grows with the ring circumference rather than the area.
 */
export function mapSizeFor(playerCount: number): number {
  if (playerCount <= 2) return 84;
  if (playerCount <= 4) return 108;
  if (playerCount <= 6) return 128;
  return 146;
}

/** All N rotations of a point about the map centre. */
type SymFn = (tx: number, ty: number) => Array<[number, number]>;

function makeSym(n: number, c: number): SymFn {
  // Fewer than 3 players still reads best as a straight point reflection.
  const folds = Math.max(2, n);
  return (tx, ty) => {
    const dx = tx - c;
    const dy = ty - c;
    const out: Array<[number, number]> = [];
    for (let k = 0; k < folds; k++) {
      const a = (k / folds) * Math.PI * 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      out.push([Math.round(c + dx * cos - dy * sin), Math.round(c + dx * sin + dy * cos)]);
    }
    return out;
  };
}

interface BaseSite {
  tx: number;
  ty: number;
}

/**
 * Start positions evenly spaced on a ring, first slot at the top. The HQ is
 * 4x4, so the returned tile is offset to centre the footprint on the ring.
 */
export function baseSites(n: number, size: number): BaseSite[] {
  const c = size / 2;
  const r = size * 0.355;
  const out: BaseSite[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    out.push({
      tx: Math.round(c + Math.cos(a) * r) - 2,
      ty: Math.round(c + Math.sin(a) * r) - 2,
    });
  }
  return out;
}

/**
 * Builds a radially symmetric map for 2–8 players. Every start position is a
 * rotation of every other, so no slot has a terrain advantage.
 */
export function createMatch(setup: MatchSetup): World {
  const players = [...setup.players].sort((a, b) => a.id - b.id);
  const n = players.length;
  const size = mapSizeFor(n);
  const rng = new Rng(setup.seed);
  const grid = new Grid(size, size);
  const mapType = setup.mapType ?? 'ashfall';
  const sym = makeSym(n, size / 2);
  const sites = baseSites(n, size);
  // Two players: make the second start the exact point reflection of the first.
  if (n === 2) sites[1] = { tx: size - 4 - sites[0].tx, ty: size - 4 - sites[0].ty };

  switch (mapType) {
    case 'canyon':      carveCanyon(grid, rng, sym, n, size);      break;
    case 'archipelago': carveArchipelago(grid, rng, sym, n, size); break;
    case 'fortress':    carveFortress(grid, rng, sym, n, size);    break;
    case 'crater':      carveCrater(grid, rng, sym, n, size);      break;
    case 'glacier':     carveGlacier(grid, rng, sym, n, size);     break;
    case 'highlands':   carveHighlands(grid, rng, sym, n, size);   break;
    default:            carveAshfall(grid, rng, sym, n, size);     break;
  }

  // Every start position gets a guaranteed clear build area.
  for (const s of sites) clearArea(grid, s.tx - 7, s.ty - 7, 18, 18);
  borderWalls(grid, size);

  const world = new World({
    grid,
    seed: setup.seed ^ 0x5bf03635,
    players,
  });

  for (let i = 0; i < n; i++) {
    placeBase(world, players[i].id, players[i].faction, sites[i].tx, sites[i].ty);
  }

  placeExpansions(world, grid, rng, n, size);
  if (mapType === 'glacier') refreezeLake(world, grid, n, size);
  if (n === 2) mirrorHalves(world, size);
  for (const p of players) assignStartingWorkers(world, p.id);

  world.recomputeSupply();
  return world;
}

/**
 * Two contested rings plus a centre cluster. The outer ring sits between
 * adjacent start positions (each one a natural for two neighbours to fight
 * over); the inner ring and the centre are open to everyone.
 */
function placeExpansions(
  world: World,
  grid: Grid,
  rng: Rng,
  n: number,
  size: number,
): void {
  const c = size / 2;

  // Outer ring — halfway between each adjacent pair of starts.
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2 - Math.PI / 2;
    const tx = Math.round(c + Math.cos(a) * size * 0.34);
    const ty = Math.round(c + Math.sin(a) * size * 0.34);
    clearArea(grid, tx - 4, ty - 4, 9, 9);
    scatterField(world, grid, rng, tx, ty, 4, 1);
  }

  // Inner ring — one per start, pulled toward the middle.
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const tx = Math.round(c + Math.cos(a) * size * 0.17);
    const ty = Math.round(c + Math.sin(a) * size * 0.17);
    clearArea(grid, tx - 3, ty - 3, 7, 7);
    scatterField(world, grid, rng, tx, ty, 3, 1);
  }

  // Centre — the richest and most exposed ground on the map.
  clearArea(grid, Math.round(c) - 5, Math.round(c) - 5, 11, 11);
  scatterField(world, grid, rng, Math.round(c), Math.round(c), 5, 3);
}

// ---------------------------------------------------------------------------
// Map generators — each paints one wedge, replicated by the symmetry function
// ---------------------------------------------------------------------------

/**
 * Ashfall — scattered rock blobs and a ring of chokepoint walls between the
 * start positions. Classic open map with moderate terrain interruption.
 */
function carveAshfall(grid: Grid, rng: Rng, sym: SymFn, n: number, size: number): void {
  const c = size / 2;

  for (let i = 0; i < Math.round(size * 0.3); i++) {
    const cx = rng.int(4, size - 5);
    const cy = rng.int(4, size - 5);
    const rad = rng.int(2, 5);
    const kind = rng.chance(0.55) ? Terrain.Rock : Terrain.Rough;
    paintBlobSym(grid, rng, sym, cx, cy, rad, kind);
  }

  // A short wall on each spoke between neighbours, leaving a gap at each end.
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2 - Math.PI / 2;
    for (let d = Math.round(size * 0.14); d < Math.round(size * 0.3); d++) {
      const x = Math.round(c + Math.cos(a) * d);
      const y = Math.round(c + Math.sin(a) * d);
      paintBlob(grid, rng, x, y, 1, Terrain.Rock);
    }
  }

  // Keep a ring road open so armies can always path around the middle.
  carveRing(grid, size, size * 0.24, 2, Terrain.Rough);
}

/**
 * Canyon — thick rock spokes radiate from the centre, separating each start
 * from its neighbours. A ramp through each spoke defines the battle lanes,
 * and the hub in the middle is open ground.
 */
function carveCanyon(grid: Grid, rng: Rng, sym: SymFn, n: number, size: number): void {
  const c = size / 2;
  const outer = size * 0.46;

  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2 - Math.PI / 2;
    // Walk the spoke outward, laying a thick wall.
    for (let d = Math.round(size * 0.1); d < outer; d++) {
      const x = Math.round(c + Math.cos(a) * d);
      const y = Math.round(c + Math.sin(a) * d);
      paintBlob(grid, rng, x, y, 3, Terrain.Rock);
    }
    // Ramp through the spoke, roughly two thirds of the way out.
    const gd = size * 0.3;
    const gx = Math.round(c + Math.cos(a) * gd);
    const gy = Math.round(c + Math.sin(a) * gd);
    carveGap(grid, gx, gy, 4, size);
  }

  // Rough lining so the walls read as a gorge rather than a stripe.
  for (let i = 0; i < Math.round(size * 0.18); i++) {
    const cx = rng.int(4, size - 4);
    const cy = rng.int(4, size - 4);
    if (grid.terrain[grid.idx(cx, cy)] === Terrain.Plain) {
      paintBlobSym(grid, rng, sym, cx, cy, rng.int(1, 3), Terrain.Rough);
    }
  }

  // Open hub in the middle.
  carveGap(grid, Math.round(c), Math.round(c), Math.round(size * 0.1), size);
}

/**
 * Archipelago — each start sits on an island in a sea of rough ground.
 * Narrow land bridges run inward to a shared central island.
 */
function carveArchipelago(grid: Grid, rng: Rng, sym: SymFn, n: number, size: number): void {
  const c = size / 2;

  // Flood everything with rough "sea".
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      grid.terrain[grid.idx(x, y)] = Terrain.Rough;
    }
  }

  const sites = baseSites(n, size);
  const islandR = Math.max(11, size * 0.14);

  // One island per start.
  for (const s of sites) {
    const icx = s.tx + 2;
    const icy = s.ty + 2;
    for (let y = Math.floor(icy - islandR - 3); y <= Math.ceil(icy + islandR + 3); y++) {
      for (let x = Math.floor(icx - islandR - 3); x <= Math.ceil(icx + islandR + 3); x++) {
        if (!grid.inBounds(x, y)) continue;
        const d = Math.hypot(x - icx, y - icy);
        const jitter = (Math.sin(x * 1.7 + y * 2.3) + 1) * 2.2;
        if (d < islandR + jitter) grid.terrain[grid.idx(x, y)] = Terrain.Plain;
      }
    }
  }

  // Central island.
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const d = Math.hypot(x - c, y - c);
      if (d < size * 0.12) grid.terrain[grid.idx(x, y)] = Terrain.Plain;
    }
  }

  // Land bridges: each start inward to the centre, plus neighbour links.
  for (const s of sites) {
    carveWideCorridor(grid, s.tx + 2, s.ty + 2, Math.round(c), Math.round(c), 2, size);
  }
  for (let i = 0; i < n; i++) {
    const a = sites[i];
    const b = sites[(i + 1) % n];
    if (n > 2) carveWideCorridor(grid, a.tx + 2, a.ty + 2, b.tx + 2, b.ty + 2, 2, size);
  }

  // Rocky outcrops in the sea for cover and pathing interest.
  for (let i = 0; i < Math.round(size * 0.16); i++) {
    const cx = rng.int(5, size - 5);
    const cy = rng.int(5, size - 5);
    if (grid.terrain[grid.idx(cx, cy)] === Terrain.Rough) {
      paintBlobSym(grid, rng, sym, cx, cy, rng.int(1, 3), Terrain.Rock);
    }
  }
}

/**
 * Fortress — every start is walled in by a thick rock ring with a main gate
 * facing the centre and a back door behind. Very defensible; the middle is a
 * rich, open killing field.
 */
function carveFortress(grid: Grid, rng: Rng, sym: SymFn, n: number, size: number): void {
  const c = size / 2;
  const sites = baseSites(n, size);
  const ringR = Math.max(13, size * 0.155);

  for (const s of sites) {
    const fcx = s.tx + 2;
    const fcy = s.ty + 2;
    for (let y = Math.floor(fcy - ringR - 5); y <= Math.ceil(fcy + ringR + 5); y++) {
      for (let x = Math.floor(fcx - ringR - 5); x <= Math.ceil(fcx + ringR + 5); x++) {
        if (!grid.inBounds(x, y)) continue;
        if (x === 0 || y === 0 || x === size - 1 || y === size - 1) continue;
        const d = Math.hypot(x - fcx, y - fcy);
        if (d >= ringR && d <= ringR + 3) grid.terrain[grid.idx(x, y)] = Terrain.Rock;
      }
    }

    // Main gate faces the map centre.
    const toC = Math.atan2(c - fcy, c - fcx);
    carveGap(
      grid,
      Math.round(fcx + Math.cos(toC) * (ringR + 1)),
      Math.round(fcy + Math.sin(toC) * (ringR + 1)),
      4,
      size,
    );
    // Back door faces outward.
    carveGap(
      grid,
      Math.round(fcx - Math.cos(toC) * (ringR + 1)),
      Math.round(fcy - Math.sin(toC) * (ringR + 1)),
      3,
      size,
    );
  }

  // Broken rough ground across the contested middle.
  for (let i = 0; i < Math.round(size * 0.2); i++) {
    const cx = rng.int(Math.round(size * 0.3), Math.round(size * 0.7));
    const cy = rng.int(Math.round(size * 0.3), Math.round(size * 0.7));
    paintBlobSym(grid, rng, sym, cx, cy, rng.int(2, 4), Terrain.Rough);
  }
}

/**
 * Crater — an old impact bowl fills the middle of the map. Its cliff rim has
 * one breach facing each start, so every player has a front door to the rich
 * crater floor, and the rim itself is the line armies fight over.
 */
function carveCrater(grid: Grid, rng: Rng, sym: SymFn, n: number, size: number): void {
  const c = size / 2;
  const rimR = size * 0.25;

  // The rim: a thick, slightly lumpy ring of rock.
  const steps = Math.round(rimR * 10);
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wob = Math.sin(a * 5) * 0.8 + Math.sin(a * 11) * 0.5;
    const x = Math.round(c + Math.cos(a) * (rimR + wob));
    const y = Math.round(c + Math.sin(a) * (rimR + wob));
    paintBlob(grid, rng, x, y, 2, Terrain.Rock);
  }
  // Ash slopes inside the rim.
  carveRing(grid, size, rimR - 3.5, 1, Terrain.Rough);

  // One breach per start, facing it.
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    const gx = Math.round(c + Math.cos(a) * rimR);
    const gy = Math.round(c + Math.sin(a) * rimR);
    carveGap(grid, gx, gy, 3, size);
  }

  // Ejecta: small boulders thrown out past the rim.
  for (let i = 0; i < Math.round(size * 0.12); i++) {
    const a = rng.next() * Math.PI * 2;
    const d = size * rng.range(0.29, 0.44);
    const x = Math.round(c + Math.cos(a) * d);
    const y = Math.round(c + Math.sin(a) * d);
    paintBlobSym(grid, rng, sym, x, y, rng.int(1, 2), rng.chance(0.6) ? Terrain.Rock : Terrain.Rough);
  }
}

/**
 * Glacier — a frozen lake covers the middle, slowing every army that crosses
 * it, with the richest ground on a solid island at its heart. Frozen streams
 * run out between the starts, and icy crags break up the shore.
 */
function carveGlacier(grid: Grid, rng: Rng, sym: SymFn, n: number, size: number): void {
  const c = size / 2;
  const lakeR = size * 0.21;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      if (inGlacierLake(x, y, n, size)) grid.terrain[grid.idx(x, y)] = Terrain.Rough;
    }
  }

  // Frozen streams between neighbouring starts, out to the map edge.
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2 - Math.PI / 2;
    for (let d = Math.round(lakeR); d < size * 0.5; d++) {
      const bend = Math.sin(d * 0.35) * 1.4;
      const x = Math.round(c + Math.cos(a) * d - Math.sin(a) * bend);
      const y = Math.round(c + Math.sin(a) * d + Math.cos(a) * bend);
      paintBlob(grid, rng, x, y, 1, Terrain.Rough);
    }
  }

  // Crags along the shore and out on the snowfields.
  for (let i = 0; i < Math.round(size * 0.14); i++) {
    const a = rng.next() * Math.PI * 2;
    const d = size * rng.range(0.22, 0.46);
    const x = Math.round(c + Math.cos(a) * d);
    const y = Math.round(c + Math.sin(a) * d);
    paintBlobSym(grid, rng, sym, x, y, rng.int(1, 3), Terrain.Rock);
  }
}

function inGlacierLake(x: number, y: number, n: number, size: number): boolean {
  const c = size / 2;
  const a = Math.atan2(y - c, x - c);
  const edge = size * 0.21 + Math.sin(a * n) * 1.5 + Math.sin(a * (n * 2 + 1)) * 0.8;
  return Math.hypot(x - c, y - c) < edge;
}

/**
 * Expansion sites are cleared as squares, which cut boxy holes in the lake.
 * Freeze it over again, keeping only round patches of solid ground around
 * each resource and a round island in the middle.
 */
function refreezeLake(world: World, grid: Grid, n: number, size: number): void {
  const c = size / 2;
  const nodes: Array<[number, number]> = [];
  for (const e of world.entities) {
    if (e.kind === EKind.Resource) nodes.push([e.x / TILE, e.y / TILE]);
  }
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = grid.idx(x, y);
      if (grid.terrain[i] !== Terrain.Plain || !inGlacierLake(x, y, n, size)) continue;
      const px = x + 0.5;
      const py = y + 0.5;
      if (Math.hypot(px - c, py - c) < 5.5) continue;
      let near = false;
      for (const [rx, ry] of nodes) {
        if ((px - rx) * (px - rx) + (py - ry) * (py - ry) < 2.6 * 2.6) {
          near = true;
          break;
        }
      }
      if (!near) grid.terrain[i] = Terrain.Rough;
    }
  }
}

/**
 * Highlands — broad mesas stand in a fixed pattern around the middle, ringed
 * by scree. They split the map into lanes: every route to an enemy runs
 * between two plateaus, so flanks and chokepoints matter more than anywhere.
 */
function carveHighlands(grid: Grid, rng: Rng, sym: SymFn, n: number, size: number): void {
  const c = size / 2;
  const wedge = (Math.PI * 2) / n;
  const mesas: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const base = (i / n) * Math.PI * 2 - Math.PI / 2;
    // Two mesas flank the road from each start to the middle. With many
    // players the wedges narrow, so the mesas shrink to keep the road open.
    const roadGap = 2 * size * 0.22 * Math.sin(wedge * 0.24);
    const roadR = Math.max(2, Math.min(size * 0.05, roadGap * 0.3));
    for (const side of [-1, 1]) {
      const a = base + side * wedge * 0.24;
      mesas.push([c + Math.cos(a) * size * 0.22, c + Math.sin(a) * size * 0.22, roadR]);
    }
    // ...and a bigger one sits between neighbours, inside the contested
    // expansion so it shields that base from the middle without walling it in.
    const between = base + wedge * 0.5;
    const span = 2 * size * 0.27 * Math.sin(wedge * 0.5);
    mesas.push([c + Math.cos(between) * size * 0.26, c + Math.sin(between) * size * 0.26, Math.max(3, Math.min(size * 0.06, span * 0.22))]);
  }
  for (const [mx, my, r] of mesas) {
    const cx = Math.round(mx);
    const cy = Math.round(my);
    // Scree apron first, then the plateau on top of it.
    paintBlob(grid, rng, cx, cy, Math.round(r + 2), Terrain.Rough);
    paintBlob(grid, rng, cx, cy, Math.round(r), Terrain.Rock);
  }

  // A scatter of loose boulders on the open ground.
  for (let i = 0; i < Math.round(size * 0.08); i++) {
    const cx = rng.int(5, size - 6);
    const cy = rng.int(5, size - 6);
    if (grid.terrain[grid.idx(cx, cy)] === Terrain.Plain) paintBlobSym(grid, rng, sym, cx, cy, 1, Terrain.Rock);
  }
  // The middle stays open so all the lanes meet somewhere.
  carveGap(grid, Math.round(c), Math.round(c), Math.round(size * 0.08), size);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

  // Resources ring the HQ so no start position is better oriented than another.
  const cx = tx + 2;
  const cy = ty + 2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.22;
    const fx = Math.round(cx + Math.cos(a) * 5.5);
    const fy = Math.round(cy + Math.sin(a) * 5.5);
    if (world.grid.openTerrain(fx, fy) && !world.grid.blocked[world.grid.idx(fx, fy)]) {
      world.spawnResource('scrap', fx, fy);
    }
  }
  for (let i = 0; i < 2; i++) {
    const a = (i / 2) * Math.PI * 2 + 0.9;
    const fx = Math.round(cx + Math.cos(a) * 7.5);
    const fy = Math.round(cy + Math.sin(a) * 7.5);
    if (world.grid.openTerrain(fx, fy) && !world.grid.blocked[world.grid.idx(fx, fy)]) {
      world.spawnResource('lumen', fx, fy);
    }
  }

  // Workers fan out on the side facing the map centre, so every start is a
  // rotation of every other.
  const mid = (world.grid.w * TILE) / 2;
  const facing = Math.atan2(hq.y - mid, hq.x - mid) + Math.PI / 2;
  for (let i = 0; i < STARTING_WORKERS; i++) {
    const angle = (i / STARTING_WORKERS) * Math.PI * 0.9 + Math.PI * 0.25 + facing;
    const r = hqDef.tilesW * TILE * 0.72;
    const unit = world.spawnUnit(
      info.worker,
      pid,
      hq.x + Math.cos(angle) * r,
      hq.y + Math.sin(angle) * r,
    );
    unit.depotId = hq.id;
  }

}

/**
 * Sends each starting worker to a nearby field. Fields are ordered by
 * distance, then by bearing relative to the direction of the map centre, so
 * mirrored starts make mirrored assignments.
 */
function assignStartingWorkers(world: World, pid: PlayerId): void {
  const player = world.players[pid];
  const hx = player.startX;
  const hy = player.startY;
  const mid = (world.grid.w * TILE) / 2;
  const facing = Math.atan2(mid - hy, mid - hx);
  const bearing = (e: { x: number; y: number }): number => {
    let a = Math.atan2(e.y - hy, e.x - hx) - facing;
    while (a < 0) a += Math.PI * 2;
    while (a >= Math.PI * 2) a -= Math.PI * 2;
    return a;
  };
  const fields = world.entities
    .filter((e) => e.alive && e.kind === EKind.Resource && Math.hypot(e.x - hx, e.y - hy) < TILE * 12)
    .map((e) => ({ e, d: Math.round(Math.hypot(e.x - hx, e.y - hy)), b: Math.round(bearing(e) * 1000) }))
    .sort((a, b) => a.d - b.d || a.b - b.b)
    .map((r) => r.e);
  const workers = world.entities.filter((e) => e.alive && e.kind === EKind.Unit && e.owner === pid);
  workers.forEach((worker, i) => {
    if (fields.length === 0) return;
    const field = fields[i % fields.length];
    worker.order.kind = 'harvest';
    worker.order.targetId = field.id;
    worker.nodeId = field.id;
  });
}

/**
 * Two-player maps: copy the first half of the map (terrain and resource
 * fields) onto the second as an exact point reflection. The carvers use
 * per-copy randomness and rounding, which otherwise leaves one start with
 * better ground than the other.
 */
function mirrorHalves(world: World, size: number): void {
  const grid = world.grid;
  const last = size * size - 1;
  for (let i = 0; i <= last; i++) {
    const m = last - i;
    if (i > m) grid.terrain[i] = grid.terrain[m];
  }
  const fields = world.entities.filter((e) => e.kind === EKind.Resource);
  const keep = fields.filter((e) => grid.idx(e.tileX, e.tileY) < last - grid.idx(e.tileX, e.tileY));
  const rest = world.entities.filter((e) => e.kind !== EKind.Resource);
  world.entities.length = 0;
  world.entities.push(...rest);
  for (const e of fields) world.byId.delete(e.id);
  const taken = new Set<number>();
  for (const e of keep) {
    const kind = e.resKind ?? 'scrap';
    for (const [x, y] of [[e.tileX, e.tileY], [size - 1 - e.tileX, size - 1 - e.tileY]]) {
      const k = grid.idx(x, y);
      if (taken.has(k)) continue;
      taken.add(k);
      world.spawnResource(kind, x, y);
    }
  }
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
  if (!world.grid.inBounds(tx, ty)) return true;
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

function borderWalls(grid: Grid, size: number): void {
  for (let x = 0; x < size; x++) {
    grid.terrain[grid.idx(x, 0)] = Terrain.Rock;
    grid.terrain[grid.idx(x, size - 1)] = Terrain.Rock;
  }
  for (let y = 0; y < size; y++) {
    grid.terrain[grid.idx(0, y)] = Terrain.Rock;
    grid.terrain[grid.idx(size - 1, y)] = Terrain.Rock;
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

/** Paints the same blob at every rotational copy of the point. */
function paintBlobSym(
  grid: Grid,
  rng: Rng,
  sym: SymFn,
  cx: number,
  cy: number,
  rad: number,
  kind: Terrain,
): void {
  for (const [x, y] of sym(cx, cy)) paintBlob(grid, rng, x, y, rad, kind);
}

/** An annulus of walkable ground, so armies can always circle the middle. */
function carveRing(
  grid: Grid,
  size: number,
  radius: number,
  halfW: number,
  kind: Terrain,
): void {
  const c = size / 2;
  const steps = Math.max(64, Math.round(radius * 8));
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const x = Math.round(c + Math.cos(a) * radius);
    const y = Math.round(c + Math.sin(a) * radius);
    for (let dy = -halfW; dy <= halfW; dy++) {
      for (let dx = -halfW; dx <= halfW; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!grid.inBounds(nx, ny)) continue;
        if (nx === 0 || ny === 0 || nx === size - 1 || ny === size - 1) continue;
        if (grid.terrain[grid.idx(nx, ny)] === Terrain.Rock) {
          grid.terrain[grid.idx(nx, ny)] = kind;
        }
      }
    }
  }
}

function carveWideCorridor(
  grid: Grid,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfW: number,
  size: number,
): void {
  let x = ax;
  let y = ay;
  let guard = 0;
  while ((x !== bx || y !== by) && guard++ < 6000) {
    for (let dy = -halfW; dy <= halfW; dy++) {
      for (let dx = -halfW; dx <= halfW; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!grid.inBounds(nx, ny)) continue;
        if (nx === 0 || ny === 0 || nx === size - 1 || ny === size - 1) continue;
        grid.terrain[grid.idx(nx, ny)] = Terrain.Plain;
      }
    }
    if (x < bx) x++;
    else if (x > bx) x--;
    if (y < by) y++;
    else if (y > by) y--;
  }
}

function carveGap(grid: Grid, cx: number, cy: number, r: number, size: number): void {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (!grid.inBounds(x, y)) continue;
      if (x === 0 || y === 0 || x === size - 1 || y === size - 1) continue;
      grid.terrain[grid.idx(x, y)] = Terrain.Plain;
    }
  }
}
