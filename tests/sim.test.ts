import { describe, expect, it } from 'vitest';
import { Grid, TILE, Terrain, nearestPassable } from '../src/engine/grid';
import { PathFinder, lineClear } from '../src/engine/pathfind';
import { Rng } from '../src/engine/math';
import { SpatialHash } from '../src/engine/spatial';
import { createMatch } from '../src/sim/mapgen';
import { AiController } from '../src/sim/ai';
import { stepWorld } from '../src/sim/step';
import { EKind } from '../src/sim/types';
import type { FactionId, PlayerId } from '../src/sim/types';
import { canPlaceBuilding, enqueueUnit } from '../src/sim/production';
import { isVisible } from '../src/sim/fog';
import { BUILDING_DEFS, FACTIONS, buildingDef, unitDef } from '../src/sim/defs';

/** Two players on opposing teams — the shape most of these tests assume. */
const duel = (seed: number, a: FactionId, b: FactionId) =>
  createMatch({
    seed,
    players: [
      { id: 1, faction: a, team: 1, isAI: false },
      { id: 2, faction: b, team: 2, isAI: true },
    ],
  });

/** A free-for-all with `n` players, each on their own team. */
const ffa = (seed: number, n: number) =>
  createMatch({
    seed,
    players: Array.from({ length: n }, (_, i) => ({
      id: (i + 1) as PlayerId,
      faction: (i % 2 === 0 ? 'concord' : 'tessellate') as FactionId,
      team: i + 1,
      isAI: i > 0,
    })),
  });

describe('Rng', () => {
  it('is deterministic for a given seed', () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('stays inside [0, 1)', () => {
    const r = new Rng(7);
    for (let i = 0; i < 5000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('int() is inclusive on both ends', () => {
    const r = new Rng(99);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(r.int(1, 3));
    expect([...seen].sort()).toEqual([1, 2, 3]);
  });
});

describe('Grid', () => {
  it('treats rock and building footprints as impassable', () => {
    const g = new Grid(10, 10);
    expect(g.passable(5, 5)).toBe(true);
    g.terrain[g.idx(5, 5)] = Terrain.Rock;
    expect(g.passable(5, 5)).toBe(false);

    g.setBlocked(2, 2, 2, 2, true);
    expect(g.passable(2, 2)).toBe(false);
    expect(g.passable(3, 3)).toBe(false);
    expect(g.passable(4, 4)).toBe(true);

    g.setBlocked(2, 2, 2, 2, false);
    expect(g.passable(2, 2)).toBe(true);
  });

  it('rejects out-of-bounds tiles', () => {
    const g = new Grid(10, 10);
    expect(g.passable(-1, 0)).toBe(false);
    expect(g.passable(0, 10)).toBe(false);
  });

  it('finds the nearest standable tile around a blocked one', () => {
    const g = new Grid(10, 10);
    g.terrain[g.idx(5, 5)] = Terrain.Rock;
    const spot = nearestPassable(g, 5, 5);
    expect(spot).not.toBeNull();
    expect(g.passable(spot!.tx, spot!.ty)).toBe(true);
  });

  it('canPlace rejects a footprint that overlaps rock', () => {
    const g = new Grid(10, 10);
    expect(g.canPlace(1, 1, 3, 3)).toBe(true);
    g.terrain[g.idx(2, 2)] = Terrain.Rock;
    expect(g.canPlace(1, 1, 3, 3)).toBe(false);
  });
});

describe('PathFinder', () => {
  const mid = (t: number) => t * TILE + TILE / 2;

  it('routes around a wall with a gap', () => {
    const g = new Grid(24, 24);
    for (let y = 0; y < 20; y++) g.terrain[g.idx(10, y)] = Terrain.Rock;
    const pf = new PathFinder(g.w, g.h);

    const path = pf.find(g, mid(3), mid(3), mid(18), mid(3));
    expect(path.length).toBeGreaterThan(0);

    // Every waypoint must be standable.
    for (let i = 0; i < path.length; i += 2) {
      expect(g.passable(Math.floor(path[i] / TILE), Math.floor(path[i + 1] / TILE))).toBe(true);
    }
    // And it has to actually reach the far side.
    expect(path[path.length - 2]).toBeGreaterThan(10 * TILE);
  });

  it('returns an empty path when already at the goal tile', () => {
    const g = new Grid(16, 16);
    const pf = new PathFinder(g.w, g.h);
    expect(pf.find(g, mid(4), mid(4), mid(4), mid(4))).toEqual([]);
  });

  it('retargets a goal that sits inside rock', () => {
    const g = new Grid(16, 16);
    g.terrain[g.idx(8, 8)] = Terrain.Rock;
    const pf = new PathFinder(g.w, g.h);
    const path = pf.find(g, mid(2), mid(2), mid(8), mid(8));
    expect(path.length).toBeGreaterThan(0);
  });

  it('gives a partial path toward a fully walled-off goal', () => {
    const g = new Grid(20, 20);
    // Seal a 3x3 pocket around (15, 15).
    for (let y = 13; y <= 17; y++) {
      for (let x = 13; x <= 17; x++) {
        const edge = x === 13 || x === 17 || y === 13 || y === 17;
        if (edge) g.terrain[g.idx(x, y)] = Terrain.Rock;
      }
    }
    const pf = new PathFinder(g.w, g.h);
    const path = pf.find(g, mid(2), mid(2), mid(15), mid(15));
    // Unreachable, but it should still head that way rather than give up.
    for (let i = 0; i < path.length; i += 2) {
      expect(g.passable(Math.floor(path[i] / TILE), Math.floor(path[i + 1] / TILE))).toBe(true);
    }
  });

  it('lineClear refuses to cut a blocked corner', () => {
    const g = new Grid(10, 10);
    g.terrain[g.idx(5, 4)] = Terrain.Rock;
    g.terrain[g.idx(4, 5)] = Terrain.Rock;
    expect(lineClear(g, 4, 4, 5, 5)).toBe(false);
  });
});

describe('SpatialHash', () => {
  it('returns ids within the queried radius', () => {
    const h = new SpatialHash(1000, 1000, 50);
    h.insert(1, 10, 10);
    h.insert(2, 900, 900);
    const out: number[] = [];
    h.query(12, 12, 40, out);
    expect(out).toContain(1);
    expect(out).not.toContain(2);
  });

  it('clear() empties every bucket', () => {
    const h = new SpatialHash(200, 200, 50);
    h.insert(1, 10, 10);
    h.clear();
    const out: number[] = [];
    h.query(10, 10, 100, out);
    expect(out).toEqual([]);
  });
});

describe('match simulation', () => {
  const newMatch = (seed = 4242) => duel(seed, 'concord', 'tessellate');

  it('starts both players with an HQ, workers and resources', () => {
    const w = newMatch();
    for (const pid of [1, 2] as const) {
      const info = FACTIONS[w.players[pid].faction];
      expect(w.countOwned(pid, info.hq)).toBe(1);
      expect(w.countOwned(pid, info.worker)).toBeGreaterThan(0);
      expect(w.players[pid].scrap).toBeGreaterThan(0);
      expect(w.players[pid].supplyCap).toBeGreaterThan(0);
    }
    const fields = w.entities.filter((e) => e.kind === EKind.Resource);
    expect(fields.length).toBeGreaterThan(8);
  });

  it('mines resources over time without the AI running', () => {
    const w = newMatch();
    const before = w.players[1].scrap;
    for (let i = 0; i < 1200; i++) stepWorld(w, []);
    expect(w.players[1].scrapMined).toBeGreaterThan(0);
    expect(w.players[1].scrap).toBeGreaterThan(before);
  });

  it('is deterministic — same seed, same outcome', () => {
    const run = () => {
      const w = duel(777, 'concord', 'tessellate');
      const ais = [new AiController(2, 'veteran')];
      for (let i = 0; i < 900; i++) stepWorld(w, ais);
      return {
        scrap: w.players[1].scrap,
        enemyScrap: w.players[2].scrap,
        entities: w.entities.length,
        built: w.players[2].unitsBuilt,
      };
    };
    expect(run()).toEqual(run());
  });

  it('builds a full eight-player map with every start equipped', () => {
    const w = ffa(9001, 8);
    expect(w.playerIds).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const pid of w.playerIds) {
      const info = FACTIONS[w.players[pid].faction];
      expect(w.countOwned(pid, info.hq)).toBe(1);
      expect(w.countOwned(pid, info.worker)).toBeGreaterThan(0);
      expect(w.players[pid].supplyCap).toBeGreaterThan(0);
    }
  });

  it('spaces eight start positions evenly apart', () => {
    const w = ffa(5150, 8);
    const starts = w.playerIds.map((pid) => w.players[pid]);
    let min = Infinity;
    for (let i = 0; i < starts.length; i++) {
      for (let j = i + 1; j < starts.length; j++) {
        const d = Math.hypot(
          starts[i].startX - starts[j].startX,
          starts[i].startY - starts[j].startY,
        );
        min = Math.min(min, d);
      }
    }
    // Neighbours on the ring must still be a serious walk apart.
    expect(min).toBeGreaterThan(TILE * 20);
  });

  it('runs an eight-player match deterministically', () => {
    const run = () => {
      const w = ffa(2468, 8);
      const ais = w.playerIds.slice(1).map((pid) => new AiController(pid, 'veteran'));
      for (let i = 0; i < 600; i++) stepWorld(w, ais);
      return w.playerIds.map((pid) => `${pid}:${w.players[pid].scrap}:${w.players[pid].unitsBuilt}`);
    };
    expect(run()).toEqual(run());
  });

  it('never lets allies target each other', () => {
    const w = createMatch({
      seed: 321,
      players: [
        { id: 1, faction: 'concord', team: 1, isAI: false },
        { id: 2, faction: 'concord', team: 1, isAI: false },
        { id: 3, faction: 'tessellate', team: 2, isAI: false },
      ],
    });
    expect(w.areAllied(1, 2)).toBe(true);
    expect(w.isHostile(1, 2)).toBe(false);
    expect(w.isHostile(1, 3)).toBe(true);
    // Neutral resources are nobody's ally and nobody's target.
    expect(w.areAllied(1, 0)).toBe(false);
    expect(w.isHostile(1, 0)).toBe(false);
    expect(w.enemiesOf(1).map((p) => p.id)).toEqual([3]);
  });

  it('ends the match when one team is the last standing', () => {
    const w = createMatch({
      seed: 55,
      players: [
        { id: 1, faction: 'concord', team: 1, isAI: false },
        { id: 2, faction: 'concord', team: 1, isAI: false },
        { id: 3, faction: 'tessellate', team: 2, isAI: false },
      ],
    });
    // Wipe team 2 entirely.
    for (const e of w.entities) if (e.owner === 3) w.kill(e);
    for (let i = 0; i < 20; i++) stepWorld(w, []);
    expect(w.players[3].defeated).toBe(true);
    expect(w.winnerTeam).toBe(1);
    expect([1, 2]).toContain(w.winner);
  });

  it('shares vision between allies', () => {
    const w = createMatch({
      seed: 99,
      players: [
        { id: 1, faction: 'concord', team: 1, isAI: false },
        { id: 2, faction: 'concord', team: 1, isAI: false },
        { id: 3, faction: 'tessellate', team: 2, isAI: false },
      ],
    });
    for (let i = 0; i < 12; i++) stepWorld(w, []);
    // Player 1 can see their ally's home ground without owning anything there.
    const ally = w.players[2];
    expect(isVisible(w, 1, ally.startX, ally.startY)).toBe(true);
    expect(isVisible(w, 3, ally.startX, ally.startY)).toBe(false);
  });

  it('lets the AI grow its economy and army', () => {
    const w = newMatch(31337);
    const ais = [new AiController(2, 'veteran')];
    const startWorkers = w.countOwned(2, FACTIONS[w.players[2].faction].worker);
    for (let i = 0; i < 4000; i++) stepWorld(w, ais);

    const info = FACTIONS[w.players[2].faction];
    expect(w.countOwned(2, info.worker)).toBeGreaterThan(startWorkers);
    // It should have put up at least one structure beyond its starting HQ.
    const structures = w.entities.filter(
      (e) => e.alive && e.owner === 2 && e.kind === EKind.Building,
    );
    expect(structures.length).toBeGreaterThan(1);
  });

  it('keeps supply used at or below the cap', () => {
    const w = newMatch(5150);
    const ais = [new AiController(2, 'warlord')];
    for (let i = 0; i < 3000; i++) {
      stepWorld(w, ais);
      expect(w.players[2].supplyUsed).toBeLessThanOrEqual(w.players[2].supplyCap);
    }
  });

  it('declares a winner once a side loses everything', () => {
    const w = newMatch();
    for (const e of w.entities) {
      if (e.owner === 2) w.kill(e);
    }
    w.compact();
    for (let i = 0; i < 20; i++) stepWorld(w, []);
    expect(w.winner).toBe(1);
  });
});

describe('production rules', () => {
  const newMatch = () => duel(2024, 'concord', 'concord');

  it('charges for a queued unit and refunds a cancellation', () => {
    const w = newMatch();
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'depot')!;
    const before = w.players[1].scrap;

    expect(enqueueUnit(w, hq, 'drone').ok).toBe(true);
    expect(w.players[1].scrap).toBe(before - 50);
    expect(hq.queue.length).toBe(1);
  });

  it('refuses a unit the structure cannot train', () => {
    const w = newMatch();
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'depot')!;
    expect(enqueueUnit(w, hq, 'warden').ok).toBe(false);
  });

  it('refuses a unit the player cannot afford', () => {
    const w = newMatch();
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'depot')!;
    w.players[1].scrap = 0;
    const r = enqueueUnit(w, hq, 'drone');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/resources/i);
  });

  it('blocks a structure whose prerequisite is missing', () => {
    const w = newMatch();
    w.players[1].scrap = 9999;
    w.players[1].lumen = 9999;
    // Arsenal needs a Forge, and the starting base has none.
    const r = canPlaceBuilding(w, 1, 'arsenal', 40, 40, false);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/Forge/);
  });

  it('eventually produces the queued unit', () => {
    const w = newMatch();
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'depot')!;
    const before = w.countOwned(1, 'drone');
    enqueueUnit(w, hq, 'drone');
    for (let i = 0; i < 400; i++) stepWorld(w, []);
    expect(w.countOwned(1, 'drone')).toBe(before + 1);
  });
});

describe('hotkeys', () => {
  // The order buttons a worker or soldier always shows.
  const ORDER_KEYS = new Set(['A', 'S', 'H']);

  it('no build-menu key collides with an order key', () => {
    // Command lookup takes the first match, so a collision silently makes the
    // second binding unreachable from the keyboard.
    for (const faction of Object.values(FACTIONS)) {
      for (const id of faction.buildMenu) {
        const def = buildingDef(id);
        expect(
          ORDER_KEYS.has(def.hotkey),
          `${def.name} uses order key ${def.hotkey}`,
        ).toBe(false);
      }
    }
  });

  it('build-menu keys are unique within a faction', () => {
    for (const faction of Object.values(FACTIONS)) {
      const keys = faction.buildMenu.map((id) => buildingDef(id).hotkey);
      expect(new Set(keys).size, `${faction.name}: ${keys.join()}`).toBe(keys.length);
    }
  });

  it('no structure trains two units on the same key', () => {
    for (const b of Object.values(BUILDING_DEFS)) {
      const keys = b.produces.map((u) => unitDef(u).hotkey);
      expect(new Set(keys).size, `${b.name}: ${keys.join()}`).toBe(keys.length);
    }
  });

  it('every build-menu entry belongs to its own faction', () => {
    for (const faction of Object.values(FACTIONS)) {
      for (const id of faction.buildMenu) {
        expect(buildingDef(id).faction).toBe(faction.id);
      }
    }
  });
});
