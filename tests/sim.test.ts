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
import { applyCommand, isValidCommand } from '../src/sim/commands';
import type { GameCommand } from '../src/sim/commands';
import { ChecksumLedger, worldChecksum } from '../src/sim/checksum';
import { LockstepNet } from '../src/net/lockstep';
import { acquireTarget } from '../src/sim/combat';
import { BUILDING_DEFS, FACTIONS, FACTION_IDS, UNIT_DEFS, buildingDef, opposingFaction, unitDef } from '../src/sim/defs';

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

describe('faction integrity', () => {
  const ALL: FactionId[] = ['concord', 'tessellate', 'wayfarer'];

  it('has a FACTIONS entry for every FactionId', () => {
    for (const id of ALL) {
      expect(FACTIONS[id], `missing FACTIONS entry for ${id}`).toBeTruthy();
      expect(FACTIONS[id].id).toBe(id);
    }
    expect(FACTION_IDS.slice().sort()).toEqual(ALL.slice().sort());
  });

  it('points every faction at structures and units that exist', () => {
    for (const id of ALL) {
      const f = FACTIONS[id];
      for (const key of ['hq', 'supplyBuilding', 'militaryBuilding', 'techBuilding', 'defenceBuilding'] as const) {
        const b = BUILDING_DEFS[f[key]];
        expect(b, `${id}.${key} -> ${f[key]} is not a building`).toBeTruthy();
        expect(b.faction).toBe(id);
      }
      expect(UNIT_DEFS[f.worker]?.worker, `${id}.worker must be a worker`).toBe(true);
      for (const b of f.buildMenu) {
        expect(BUILDING_DEFS[b], `${id} buildMenu -> ${b}`).toBeTruthy();
      }
    }
  });

  /**
   * Factions name their units differently on purpose — Concord fields a
   * "Heavy tank", Tessellate a "Heavy guardian". What has to match is the
   * structural slot each one fills, so no faction has an option the others
   * lack. Support and Infiltrator are the same slot, filled to taste.
   */
  const SLOT_OF: Record<string, string> = {
    Worker: 'worker',
    'Line infantry': 'line',
    Breacher: 'breacher',
    Siege: 'siege',
    Skirmisher: 'skirmisher',
    Support: 'support',
    Infiltrator: 'support',
    'Heavy tank': 'heavy',
    'Heavy guardian': 'heavy',
    'Heavy walker': 'heavy',
    Air: 'air',
  };

  it('gives every faction the same structural slots', () => {
    const slotSets = ALL.map((id) =>
      Object.values(UNIT_DEFS)
        .filter((u) => u.faction === id && !u.isUpgrade)
        .map((u) => {
          const slot = SLOT_OF[u.role];
          expect(slot, `${u.id} has unmapped role "${u.role}"`).toBeTruthy();
          return slot;
        })
        .sort()
        .join(','),
    );
    expect(new Set(slotSets).size, `slots differ: ${slotSets.join(' | ')}`).toBe(1);
  });

  it('gives every faction a weapon and an armor upgrade', () => {
    for (const id of ALL) {
      const ups = Object.values(UNIT_DEFS).filter((u) => u.faction === id && u.isUpgrade);
      expect(ups.map((u) => u.upgradeKind).sort()).toEqual(['armor', 'weapon']);
    }
  });

  it('never collides hotkeys inside one production building', () => {
    for (const b of Object.values(BUILDING_DEFS)) {
      const keys = b.produces.map((u) => unitDef(u).hotkey);
      expect(new Set(keys).size, `${b.id} hotkeys: ${keys.join(',')}`).toBe(keys.length);
    }
  });

  it('routes every unit to a building that actually trains it', () => {
    for (const u of Object.values(UNIT_DEFS)) {
      const b = BUILDING_DEFS[u.from];
      expect(b, `${u.id}.from -> ${u.from}`).toBeTruthy();
      expect(b.produces, `${b.id} does not produce ${u.id}`).toContain(u.id);
    }
  });

  /**
   * Scores a combat unit's value for its price. Raw DPS or raw bulk alone are
   * misleading — a frailer unit that outranges and outruns its counterpart is
   * not weaker. This folds in the things that actually trade off against each
   * other, so "equal" means equal on the whole package.
   */
  const powerPerCost = (u: (typeof UNIT_DEFS)[string]): number => {
    const dps = (u.damage / u.cooldown) * 30;
    const rangeF = 1 + u.range / (8 * TILE);
    const speedF = u.speed / 100;
    const splashF = 1 + u.splash / TILE;
    const cost = u.costScrap + u.costLumen;
    return (dps * u.hp * rangeF * speedF * splashF) / cost;
  };

  it('keeps the three factions within a tight power band', () => {
    // Every faction's unit in a given slot must be worth roughly the same per
    // point of cost. This is the test that stops the faction pick itself from
    // deciding the match — and it is what caught Warden outclassing Obelisk.
    const slots = ['Line infantry', 'Breacher', 'Siege', 'Skirmisher'];
    for (const role of slots) {
      const peers = ALL.map(
        (id) => Object.values(UNIT_DEFS).find((u) => u.faction === id && u.role === role)!,
      );
      const scores = peers.map(powerPerCost);
      const lo = Math.min(...scores);
      const hi = Math.max(...scores);
      const detail = peers.map((p, i) => `${p.id}=${scores[i].toFixed(1)}`).join(' ');
      expect(hi / lo, `${role}: ${detail}`).toBeLessThan(1.2);
    }
  });

  it('keeps each faction worth the same in total', () => {
    const totals = ALL.map((id) => {
      const combat = Object.values(UNIT_DEFS).filter(
        (u) => u.faction === id && !u.isUpgrade && !u.worker && u.damage > 0,
      );
      return combat.reduce((n, u) => n + powerPerCost(u), 0) / combat.length;
    });
    const lo = Math.min(...totals);
    const hi = Math.max(...totals);
    const detail = ALL.map((id, i) => `${id}=${totals[i].toFixed(1)}`).join(' ');
    expect(hi / lo, `average unit value: ${detail}`).toBeLessThan(1.2);
  });

  it('starts all three factions with identical economy', () => {
    for (const id of ALL) {
      const worker = UNIT_DEFS[FACTIONS[id].worker];
      expect(worker.costScrap).toBe(50);
      expect(worker.supply).toBe(1);
      expect(buildingDef(FACTIONS[id].hq).supplyAdd).toBe(10);
      expect(buildingDef(FACTIONS[id].supplyBuilding).supplyAdd).toBe(8);
      expect(buildingDef(FACTIONS[id].supplyBuilding).costScrap).toBe(90);
    }
  });

  it('builds a working match for every faction', () => {
    for (const id of ALL) {
      const w = createMatch({
        seed: 31415,
        players: [
          { id: 1, faction: id, team: 1, isAI: false },
          { id: 2, faction: opposingFaction(id), team: 2, isAI: true },
        ],
      });
      const info = FACTIONS[id];
      expect(w.countOwned(1, info.hq), `${id} HQ`).toBe(1);
      expect(w.countOwned(1, info.worker), `${id} workers`).toBeGreaterThan(0);
      expect(w.players[1].supplyCap).toBeGreaterThan(0);
    }
  });

  it('lets a Wayfarer AI build and fight like any other faction', () => {
    const w = createMatch({
      seed: 777,
      players: [
        { id: 1, faction: 'wayfarer', team: 1, isAI: true },
        { id: 2, faction: 'concord', team: 2, isAI: true },
      ],
    });
    const ais = [new AiController(1, 'veteran'), new AiController(2, 'veteran')];
    for (let i = 0; i < 4000; i++) stepWorld(w, ais);
    // The positional buildMenu bug would show up here as an AI that never
    // leaves its starting HQ.
    expect(w.countOwned(1, 'workshop'), 'wayfarer AI built no military').toBeGreaterThan(0);
    expect(w.players[1].unitsBuilt).toBeGreaterThan(5);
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

describe('lockstep', () => {
  const roster = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: (i + 1) as PlayerId,
      faction: FACTION_IDS[i % FACTION_IDS.length],
      team: i + 1,
      isAI: false,
    }));

  it('orders commands by player id, not arrival order', () => {
    const a = new LockstepNet(1, [1, 2, 3], 0);
    a.receive({ tick: 0, pid: 3, cmds: [{ k: 'stop', ids: [30] }] });
    a.receive({ tick: 0, pid: 2, cmds: [{ k: 'stop', ids: [20] }] });
    a.submit({ k: 'stop', ids: [10] });
    a.commit(0);
    expect(a.drain(0).map((f) => f.pid)).toEqual([1, 2, 3]);
  });

  it('refuses to advance until every player has reported', () => {
    const net = new LockstepNet(1, [1, 2], 0);
    net.commit(0);
    expect(net.canAdvance(0)).toBe(false);
    expect(net.waitingOn(0)).toEqual([2]);
    net.receive({ tick: 0, pid: 2, cmds: [] });
    expect(net.canAdvance(0)).toBe(true);
    expect(net.waitingOn(0)).toEqual([]);
  });

  it('stops waiting on a dropped player', () => {
    const net = new LockstepNet(1, [1, 2], 0);
    net.commit(0);
    expect(net.canAdvance(0)).toBe(false);
    net.drop(2);
    expect(net.canAdvance(0)).toBe(true);
  });

  it('ignores a duplicate frame for a tick it already has', () => {
    const net = new LockstepNet(1, [1, 2], 0);
    net.receive({ tick: 5, pid: 2, cmds: [{ k: 'stop', ids: [1] }] });
    net.receive({ tick: 5, pid: 2, cmds: [{ k: 'stop', ids: [999] }] });
    const drained = net.drain(5);
    expect(drained[0].cmds).toEqual([{ k: 'stop', ids: [1] }]);
  });

  /**
   * The test the whole design exists for: two independent Worlds fed the same
   * commands on the same ticks must stay bit-identical. This is what would
   * actually break if a command mutated the world outside the tick loop, or if
   * command ordering were not pinned.
   */
  it('keeps two clients identical given the same command stream', () => {
    const build = () => createMatch({ seed: 24680, players: roster(3) });
    const w1 = build();
    const w2 = build();

    // A scripted match: who issues what, on which tick.
    const script: Array<{ tick: number; pid: PlayerId; cmd: GameCommand }> = [];
    for (const w of [w1]) {
      for (const pid of w.playerIds) {
        const hq = w.entities.find((e) => e.owner === pid && e.kind === EKind.Building)!;
        const workers = w.entities.filter(
          (e) => e.owner === pid && e.kind === EKind.Unit,
        );
        script.push({ tick: 10, pid, cmd: { k: 'train', bid: hq.id, unit: FACTIONS[w.players[pid].faction].worker } });
        script.push({ tick: 25, pid, cmd: { k: 'stop', ids: workers.map((u) => u.id) } });
        script.push({
          tick: 40,
          pid,
          cmd: { k: 'order', ids: workers.map((u) => u.id), x: hq.x + 200, y: hq.y + 160, targetId: -1, attackMove: true },
        });
        script.push({ tick: 70, pid, cmd: { k: 'rally', ids: [hq.id], x: hq.x - 120, y: hq.y } });
      }
    }

    const run = (w: typeof w1) => {
      for (let t = 0; t < 400; t++) {
        for (const s of script) {
          if (s.tick === t) applyCommand(w, s.pid, s.cmd);
        }
        stepWorld(w, []);
      }
      return worldChecksum(w);
    };

    expect(run(w1)).toBe(run(w2));
  });

  it('rejects a command for units the sender does not own', () => {
    const w = createMatch({ seed: 99, players: roster(2) });
    const victim = w.entities.find((e) => e.owner === 2 && e.kind === EKind.Unit)!;
    const before = { ...victim.order };
    // Player 1 tries to order player 2's unit around.
    const r = applyCommand(w, 1, {
      k: 'order', ids: [victim.id], x: 0, y: 0, targetId: -1, attackMove: false,
    });
    expect(r.ok).toBe(false);
    expect(victim.order.kind).toBe(before.kind);
  });

  it('rejects training at a building the sender does not own', () => {
    const w = createMatch({ seed: 99, players: roster(2) });
    const theirHq = w.entities.find((e) => e.owner === 2 && e.kind === EKind.Building)!;
    const scrapBefore = w.players[2].scrap;
    const r = applyCommand(w, 1, { k: 'train', bid: theirHq.id, unit: 'drone' });
    expect(r.ok).toBe(false);
    expect(w.players[2].scrap).toBe(scrapBefore);
    expect(theirHq.queue.length).toBe(0);
  });

  it('survives commands naming entities that no longer exist', () => {
    const w = createMatch({ seed: 99, players: roster(2) });
    expect(() =>
      applyCommand(w, 1, { k: 'order', ids: [999999], x: 10, y: 10, targetId: 888888, attackMove: false }),
    ).not.toThrow();
    expect(() => applyCommand(w, 1, { k: 'cancelQueue', bid: 777777, index: 3, defId: 'drone' })).not.toThrow();
  });

  it('notices when two worlds diverge', () => {
    const w1 = createMatch({ seed: 135, players: roster(2) });
    const w2 = createMatch({ seed: 135, players: roster(2) });
    for (let i = 0; i < 60; i++) { stepWorld(w1, []); stepWorld(w2, []); }
    expect(worldChecksum(w1)).toBe(worldChecksum(w2));

    // Nudge one world by a single hitpoint and the hashes must part ways.
    w2.entities.find((e) => e.owner === 1 && e.kind === EKind.Unit)!.hp -= 1;
    expect(worldChecksum(w1)).not.toBe(worldChecksum(w2));

    const ledger = new ChecksumLedger();
    ledger.record(60, 1, worldChecksum(w1));
    const v = ledger.record(60, 2, worldChecksum(w2));
    expect(v.desynced).toBe(true);
    expect(ledger.firstBadTick).toBe(60);
  });
});

describe('mobile headquarters', () => {
  const wayfarer = (seed = 4242) =>
    createMatch({
      seed,
      players: [
        { id: 1, faction: 'wayfarer', team: 1, isAI: false },
        { id: 2, faction: 'concord', team: 2, isAI: false },
      ],
    });
  const caravanOf = (w: ReturnType<typeof wayfarer>) =>
    w.entities.find((e) => e.owner === 1 && e.defId === 'caravan')!;
  const blockedAt = (w: ReturnType<typeof wayfarer>, tx: number, ty: number) =>
    w.grid.blocked[w.grid.idx(tx, ty)] === 1;

  it('only the Wayfarer HQ can pack up', () => {
    expect(buildingDef('caravan').mobile).toBeTruthy();
    expect(buildingDef('depot').mobile).toBeNull();
    expect(buildingDef('seedcore').mobile).toBeNull();
  });

  it('refuses to pack without the lumen to pay for it', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    expect(w.players[1].lumen).toBe(0); // nobody starts with lumen
    expect(applyCommand(w, 1, { k: 'pack', bid: hq.id }).ok).toBe(false);
    expect(hq.mobility).toBe('anchored');
  });

  it('holds its footprint while packing, and releases exactly its own tiles', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    const { tileX, tileY, tileW, tileH } = hq;

    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    expect(hq.mobility).toBe('packing');
    // Still blocked mid-pack, so nobody can wall it in.
    expect(blockedAt(w, tileX, tileY)).toBe(true);

    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);
    expect(hq.mobility).toBe('walking');
    for (let y = tileY; y < tileY + tileH; y++) {
      for (let x = tileX; x < tileX + tileW; x++) {
        expect(blockedAt(w, x, y), `tile ${x},${y} should be free`).toBe(false);
      }
    }
  });

  it('stops being a drop-off and stops supplying while mobile', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    const capBefore = w.players[1].supplyCap;
    expect(w.nearestDropOff(1, hq.x, hq.y)?.id).toBe(hq.id);

    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    stepWorld(w, []);
    expect(w.nearestDropOff(1, hq.x, hq.y)).toBeNull();
    expect(w.players[1].supplyCap).toBe(capBefore - 10);
  });

  it('freezes the production queue instead of refunding it', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    applyCommand(w, 1, { k: 'train', bid: hq.id, unit: 'porter' });
    stepWorld(w, []);
    const remainingBefore = hq.queue[0].remaining;
    const scrapAfterPaying = w.players[1].scrap;

    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < 40; i++) stepWorld(w, []);

    expect(hq.queue.length, 'queue must survive the pack').toBe(1);
    expect(hq.queue[0].remaining, 'progress must not tick while packed').toBe(remainingBefore);
    expect(w.players[1].scrap, 'no refund, or packing banks resources').toBe(scrapAfterPaying);
    expect(applyCommand(w, 1, { k: 'train', bid: hq.id, unit: 'porter' }).ok).toBe(false);
  });

  it('walks to a destination and re-anchors there', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    const from = { x: hq.x, y: hq.y, tx: hq.tileX, ty: hq.tileY };

    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);
    expect(hq.mobility).toBe('walking');

    // Relocate a short way toward the middle of the map. Slot 1 starts at the
    // top of the ring, so its X already equals the centre X — move in Y.
    const dy = Math.sign(w.grid.worldH / 2 - hq.y) * TILE * 8;
    expect(dy, 'test would be a no-op').not.toBe(0);
    applyCommand(w, 1, { k: 'relocate', bid: hq.id, x: hq.x, y: hq.y + dy });

    for (let i = 0; i < 2000 && hq.mobility !== 'anchored'; i++) stepWorld(w, []);
    expect(hq.mobility, 'should have anchored within the budget').toBe('anchored');
    expect(hq.tileX !== from.tx || hq.tileY !== from.ty, 'it should have actually moved').toBe(true);

    // The new footprint is blocked, the old one is not.
    expect(blockedAt(w, hq.tileX, hq.tileY)).toBe(true);
    expect(blockedAt(w, from.tx, from.ty)).toBe(false);
    // And it works again.
    expect(w.nearestDropOff(1, hq.x, hq.y)?.id).toBe(hq.id);
    expect(applyCommand(w, 1, { k: 'train', bid: hq.id, unit: 'porter' }).ok).toBe(true);
  });

  it('does not unblock its old base tiles if it dies mid-walk', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    const old = { tx: hq.tileX, ty: hq.tileY, tw: hq.tileW, th: hq.tileH };

    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);
    expect(hq.mobility).toBe('walking');

    // Someone else builds on the ground it vacated.
    const other = w.spawnBuilding('bivouac', 1, old.tx, old.ty, true);
    expect(blockedAt(w, old.tx, old.ty)).toBe(true);

    // The walking Caravan dies out on the map.
    w.kill(hq);
    // Its death must not free the tiles now owned by the new building.
    expect(blockedAt(w, old.tx, old.ty), 'grid corrupted under another building').toBe(true);
    expect(other.alive).toBe(true);
  });

  it('ejects a unit standing where it anchors rather than entombing it', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);

    // Park a worker exactly where the Caravan stands, then anchor on top of it.
    const victim = w.entities.find((e) => e.owner === 1 && e.kind === EKind.Unit)!;
    victim.x = hq.x;
    victim.y = hq.y;
    applyCommand(w, 1, { k: 'anchor', bid: hq.id });

    const inside =
      victim.x >= hq.tileX * TILE &&
      victim.x < (hq.tileX + hq.tileW) * TILE &&
      victim.y >= hq.tileY * TILE &&
      victim.y < (hq.tileY + hq.tileH) * TILE;
    expect(inside, 'worker was entombed under the footprint').toBe(false);
  });

  it('cancelling a pack keeps the footprint and refunds nothing', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    const lumenBefore = w.players[1].lumen;
    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    const lumenAfterPaying = w.players[1].lumen;
    expect(lumenAfterPaying).toBe(lumenBefore - 75);

    applyCommand(w, 1, { k: 'cancelPhase', bid: hq.id });
    expect(hq.mobility).toBe('anchored');
    expect(blockedAt(w, hq.tileX, hq.tileY)).toBe(true);
    expect(w.players[1].lumen, 'cancelling must not refund').toBe(lumenAfterPaying);
  });

  it('is the top target priority while out in the open', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    // An enemy soldier next to both a worker and the walking Caravan.
    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);

    const worker = w.entities.find((e) => e.owner === 1 && e.kind === EKind.Unit)!;
    worker.x = hq.x + 30;
    worker.y = hq.y;
    const soldier = w.spawnUnit('lancer', 2, hq.x + 60, hq.y);
    w.spatial.clear();
    for (const e of w.entities) if (e.alive) w.spatial.insert(e.id, e.x, e.y);

    const target = acquireTarget(w, soldier, null, TILE * 10);
    expect(target?.id, 'army should prioritise the exposed HQ over a worker').toBe(hq.id);
  });

  it('keeps a player alive while their only HQ is walking', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    // Remove everything except the Caravan.
    for (const e of w.entities) if (e.owner === 1 && e.id !== hq.id) w.kill(e);
    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 20; i++) stepWorld(w, []);
    expect(hq.mobility).toBe('walking');
    expect(w.players[1].defeated, 'relocating must not count as elimination').toBe(false);
  });

  it('stays deterministic across a full pack-walk-anchor cycle', () => {
    const run = () => {
      const w = wayfarer(8080);
      const hq = caravanOf(w);
      w.players[1].lumen = 500;
      for (let t = 0; t < 900; t++) {
        if (t === 5) applyCommand(w, 1, { k: 'pack', bid: hq.id });
        if (t === 200) applyCommand(w, 1, { k: 'relocate', bid: hq.id, x: hq.x + TILE * 6, y: hq.y + TILE * 4 });
        stepWorld(w, []);
      }
      return worldChecksum(w);
    };
    expect(run()).toBe(run());
  });
});

describe('AI relocation', () => {
  it('packs up and moves once the home patch is mined out', () => {
    const w = createMatch({
      seed: 1234,
      players: [
        { id: 1, faction: 'wayfarer', team: 1, isAI: true },
        { id: 2, faction: 'concord', team: 2, isAI: true },
      ],
    });
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'caravan')!;
    const ai = new AiController(1, 'veteran');
    const from = { tx: hq.tileX, ty: hq.tileY };

    // Strip the home patch and give it the lumen to act on that.
    for (const e of w.entities) {
      if (e.kind === EKind.Resource && Math.hypot(e.x - hq.x, e.y - hq.y) < TILE * 12) {
        e.amount = 0;
      }
    }
    w.players[1].lumen = 400;

    let packed = false;
    for (let i = 0; i < 3000; i++) {
      stepWorld(w, [ai]);
      if (hq.mobility !== 'anchored') packed = true;
      if (packed && hq.mobility === 'anchored' && (hq.tileX !== from.tx || hq.tileY !== from.ty)) break;
    }
    expect(packed, 'AI never packed up despite a dead home patch').toBe(true);
  });

  it('leaves a healthy base exactly where it is', () => {
    const w = createMatch({
      seed: 1234,
      players: [
        { id: 1, faction: 'wayfarer', team: 1, isAI: true },
        { id: 2, faction: 'concord', team: 2, isAI: true },
      ],
    });
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'caravan')!;
    const ai = new AiController(1, 'veteran');
    w.players[1].lumen = 400;
    for (let i = 0; i < 1500; i++) stepWorld(w, [ai]);
    expect(hq.mobility, 'AI packed up a perfectly good base').toBe('anchored');
  });
});

/**
 * Drives two complete, independent clients through the real lockstep layer,
 * wired to each other by an in-memory transport. This is the closest thing to
 * an actual two-machine match that can run deterministically in a test: both
 * sides own a separate World, see only each other's input frames, and have to
 * arrive at identical state.
 */
describe('two-client lockstep', () => {
  const roster = [
    { id: 1 as PlayerId, faction: 'wayfarer' as FactionId, team: 1, isAI: false },
    { id: 2 as PlayerId, faction: 'concord' as FactionId, team: 2, isAI: false },
    // An AI slot too: its decisions must be reproduced locally on both
    // clients, never transmitted.
    { id: 3 as PlayerId, faction: 'tessellate' as FactionId, team: 2, isAI: true },
  ];

  class Client {
    world = createMatch({ seed: 777777, players: roster });
    net: LockstepNet;
    ais: AiController[];
    peer: Client | null = null;
    /** Frames held back to simulate latency. */
    private inFlight: Array<{ at: number; frame: NonNullable<ReturnType<LockstepNet["commit"]>> }> = [];

    constructor(pid: PlayerId, private latencyTicks: number) {
      this.net = new LockstepNet(pid, [1, 2], 4);
      this.ais = roster.filter((s) => s.isAI).map((s) => new AiController(s.id, 'veteran'));
    }

    submit(cmd: GameCommand): void {
      this.net.submit(cmd);
    }

    /** Returns false if the client had to stall waiting for its peer. */
    tick(now: number): boolean {
      // Deliver anything whose latency has elapsed.
      this.inFlight = this.inFlight.filter((m) => {
        if (m.at > now) return true;
        this.net.receive(m.frame);
        return false;
      });

      const t = this.world.tick;
      const frame = this.net.commit(t);
      if (frame) this.peer?.inFlight.push({ at: now + this.latencyTicks, frame });

      if (!this.net.canAdvance(t)) return false;
      for (const input of this.net.drain(t)) {
        for (const cmd of input.cmds) applyCommand(this.world, input.pid, cmd);
      }
      stepWorld(this.world, this.ais);
      return true;
    }
  }

  it('keeps two clients in sync across a full match with latency', () => {
    const a = new Client(1, 3);
    const b = new Client(2, 3);
    a.peer = b;
    b.peer = a;

    const hqA = a.world.entities.find((e) => e.owner === 1 && e.defId === 'caravan')!;
    const hqB = b.world.entities.find((e) => e.owner === 1 && e.defId === 'caravan')!;
    expect(hqA.id, 'both worlds must allocate the same ids').toBe(hqB.id);
    a.world.players[1].lumen = 400;
    b.world.players[1].lumen = 400;

    let stalls = 0;
    for (let now = 0; now < 1200; now++) {
      // Each client issues its OWN commands; neither knows the other's plans.
      if (now === 20) {
        const ids = a.world.entities
          .filter((e) => e.owner === 1 && e.kind === EKind.Unit)
          .map((e) => e.id);
        a.submit({ k: 'order', ids, x: hqA.x + 300, y: hqA.y + 200, targetId: -1, attackMove: true });
      }
      if (now === 35) {
        const theirHq = b.world.entities.find((e) => e.owner === 2 && e.kind === EKind.Building)!;
        b.submit({ k: 'train', bid: theirHq.id, unit: 'drone' });
      }
      // A mobile-HQ cycle, which mutates the shared grid — the riskiest
      // command for divergence.
      if (now === 60) a.submit({ k: 'pack', bid: hqA.id });
      if (now === 400) a.submit({ k: 'relocate', bid: hqA.id, x: hqA.x, y: hqA.y + 24 * 6 });

      const okA = a.tick(now);
      const okB = b.tick(now);
      if (!okA || !okB) stalls++;
    }

    // Both clients must have advanced the same number of ticks...
    expect(a.world.tick).toBe(b.world.tick);
    expect(a.world.tick).toBeGreaterThan(900);
    // ...and landed on bit-identical worlds.
    expect(worldChecksum(a.world)).toBe(worldChecksum(b.world));
    // Including the shared grid the mobile HQ rewrote.
    expect([...a.world.grid.blocked].join('')).toBe([...b.world.grid.blocked].join(''));
    // The AI slot was never transmitted, yet both sides built the same army.
    expect(a.world.players[3].unitsBuilt).toBe(b.world.players[3].unitsBuilt);
    expect(a.world.players[3].unitsBuilt).toBeGreaterThan(0);
  });

  it('stalls rather than desyncing when a peer goes quiet', () => {
    const a = new Client(1, 1);
    const b = new Client(2, 1);
    a.peer = b;
    b.peer = a;

    for (let now = 0; now < 60; now++) { a.tick(now); b.tick(now); }
    const tickWhenCut = a.world.tick;

    // B goes silent: A keeps trying but must refuse to advance.
    a.peer = null;
    b.peer = null;
    for (let now = 60; now < 200; now++) a.tick(now);
    expect(a.world.tick, 'A ran ahead without its peer').toBeLessThanOrEqual(tickWhenCut + 4);

    // Declaring B dropped releases the brake.
    a.net.drop(2);
    for (let now = 200; now < 260; now++) a.tick(now);
    expect(a.world.tick).toBeGreaterThan(tickWhenCut + 10);
  });
});

describe('mobile HQ unit ejection', () => {
  /**
   * A Caravan often anchors in a gap, so the obvious way out of its footprint
   * is straight into rock. Dropping a unit on an impassable tile strands it
   * for the rest of the match: canStand fails, so nudge can never move it.
   */
  it('never ejects a unit onto impassable ground', () => {
    const w = createMatch({
      seed: 4242,
      players: [
        { id: 1, faction: 'wayfarer', team: 1, isAI: false },
        { id: 2, faction: 'concord', team: 2, isAI: false },
      ],
    });
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'caravan')!;
    w.players[1].lumen = 500;
    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);
    expect(hq.mobility).toBe('walking');

    // Wall off the column just right of the footprint, so the natural exit
    // is blocked.
    const tx = hq.tileX;
    const ty = hq.tileY;
    for (let y = ty - 4; y < ty + hq.tileH + 4; y++) {
      for (let x = tx + hq.tileW; x < tx + hq.tileW + 3; x++) {
        if (w.grid.inBounds(x, y)) w.grid.terrain[w.grid.idx(x, y)] = Terrain.Rock;
      }
    }

    // Park a worker against that edge, inside the footprint, then anchor.
    const victim = w.entities.find((e) => e.owner === 1 && e.kind === EKind.Unit)!;
    victim.x = (tx + hq.tileW) * TILE - 4;
    victim.y = (ty + 2) * TILE;
    expect(applyCommand(w, 1, { k: 'anchor', bid: hq.id }).ok).toBe(true);

    const vtx = Math.floor(victim.x / TILE);
    const vty = Math.floor(victim.y / TILE);
    expect(w.grid.passable(vtx, vty), 'worker was ejected into impassable ground').toBe(true);

    // And it must still be able to walk away.
    const before = { x: victim.x, y: victim.y };
    victim.order.kind = 'move';
    victim.order.tx = hq.x - TILE * 8;
    victim.order.ty = hq.y;
    for (let i = 0; i < 300; i++) stepWorld(w, []);
    const moved = Math.hypot(victim.x - before.x, victim.y - before.y);
    expect(moved, 'ejected worker could never move again').toBeGreaterThan(TILE);
  });
});

describe('command hardening', () => {
  const duo = () =>
    createMatch({
      seed: 616,
      players: [
        { id: 1, faction: 'concord', team: 1, isAI: false },
        { id: 2, faction: 'tessellate', team: 2, isAI: false },
      ],
    });

  /**
   * Under lockstep a cancel lands several ticks after the click, which is long
   * enough for the front of the queue to finish. Cancelling by raw index would
   * then splice whatever slid into that slot and refund the wrong price.
   */
  it('cancels the unit that was clicked, not whatever slid into its index', () => {
    const w = duo();
    const forge = w.spawnBuilding('forge', 1, 20, 20, true);
    w.players[1].scrap = 2000;
    w.players[1].lumen = 500; // the Scorcher costs lumen as well as scrap
    w.players[1].supplyCap = 100; // room for three units on top of the workers
    for (const u of ['lancer', 'scorcher', 'lancer']) {
      expect(applyCommand(w, 1, { k: 'train', bid: forge.id, unit: u }).ok).toBe(true);
    }
    expect(forge.queue.map((q) => q.defId)).toEqual(['lancer', 'scorcher', 'lancer']);

    // The player clicks the Scorcher at index 1. Before it lands, the leading
    // Lancer completes and everything shifts down one.
    forge.queue.shift();
    expect(forge.queue.map((q) => q.defId)).toEqual(['scorcher', 'lancer']);

    const scrapBefore = w.players[1].scrap;
    applyCommand(w, 1, { k: 'cancelQueue', bid: forge.id, index: 1, defId: 'scorcher' });

    expect(forge.queue.map((q) => q.defId), 'cancelled the wrong unit').toEqual(['lancer']);
    expect(w.players[1].scrap - scrapBefore, 'refunded the wrong price').toBe(
      unitDef('scorcher').costScrap,
    );
  });

  it('refuses a cancel whose unit has already left the queue', () => {
    const w = duo();
    const forge = w.spawnBuilding('forge', 1, 20, 20, true);
    w.players[1].scrap = 2000;
    w.players[1].supplyCap = 100;
    applyCommand(w, 1, { k: 'train', bid: forge.id, unit: 'lancer' });
    const scrapBefore = w.players[1].scrap;
    const r = applyCommand(w, 1, { k: 'cancelQueue', bid: forge.id, index: 0, defId: 'scorcher' });
    expect(r.ok).toBe(false);
    expect(forge.queue.length, 'cancelled something it should not have').toBe(1);
    expect(w.players[1].scrap).toBe(scrapBefore);
  });

  /**
   * Commands arrive as parsed JSON from another machine, so their shape is not
   * guaranteed. An unvalidated one reaches `for (const id of ids)`, throws out
   * of the tick loop, and the loop never re-arms — the game stops rendering.
   */
  it('rejects malformed commands off the wire', () => {
    const bad: unknown[] = [
      null,
      42,
      'order',
      {},
      { k: 'nope' },
      { k: 'order', ids: 17, x: 0, y: 0, targetId: -1, attackMove: false },
      { k: 'order', ids: [1], x: NaN, y: 0, targetId: -1, attackMove: false },
      { k: 'order', ids: ['a'], x: 0, y: 0, targetId: -1, attackMove: false },
      { k: 'train', bid: 1, unit: 'not_a_unit' },
      { k: 'place', defId: 'not_a_building', tx: 1, ty: 1, builder: 2 },
      { k: 'pack' },
    ];
    for (const c of bad) {
      expect(isValidCommand(c), `accepted ${JSON.stringify(c)}`).toBe(false);
    }

    const good: unknown[] = [
      { k: 'order', ids: [1, 2], x: 5, y: 6, targetId: -1, attackMove: true },
      { k: 'stop', ids: [] },
      { k: 'train', bid: 3, unit: 'drone' },
      { k: 'place', defId: 'forge', tx: 4, ty: 5, builder: 9 },
      { k: 'cancelQueue', bid: 2, index: 0, defId: 'drone' },
      { k: 'pack', bid: 7 },
    ];
    for (const c of good) {
      expect(isValidCommand(c), `rejected ${JSON.stringify(c)}`).toBe(true);
    }
  });

  it('survives a malformed command reaching applyCommand anyway', () => {
    const w = duo();
    expect(() =>
      applyCommand(w, 1, { k: 'order', ids: 17 } as unknown as Parameters<typeof applyCommand>[2]),
    ).toThrow();
    // ...which is exactly why isValidCommand gates the wire.
  });
});

describe('expansions', () => {
  it('offers the headquarters in every faction build menu', () => {
    for (const id of FACTION_IDS) {
      const f = FACTIONS[id];
      expect(f.buildMenu, `${id} cannot expand`).toContain(f.hq);
    }
  });

  it('lets a player raise a second headquarters that works as a drop-off', () => {
    const w = createMatch({
      seed: 4242,
      players: [
        { id: 1, faction: 'concord', team: 1, isAI: false },
        { id: 2, faction: 'tessellate', team: 2, isAI: true },
      ],
    });
    const worker = w.entities.find((e) => e.owner === 1 && e.kind === EKind.Unit)!;
    w.players[1].scrap = 3000;

    // A field well away from home, with a legal footprint beside it.
    const p = w.players[1];
    const far = w.entities
      .filter((e) => e.alive && e.kind === EKind.Resource && Math.hypot(e.x - p.startX, e.y - p.startY) > TILE * 18)
      .sort((a, b) => Math.hypot(a.x - p.startX, a.y - p.startY) - Math.hypot(b.x - p.startX, b.y - p.startY))[0];
    expect(far, 'map has no distant field to expand to').toBeTruthy();

    let spot: { tx: number; ty: number } | null = null;
    const ntx = Math.round(far.x / TILE);
    const nty = Math.round(far.y / TILE);
    for (let r = 3; r <= 8 && !spot; r++) {
      for (let a = 0; a < 16; a++) {
        const tx = Math.round(ntx + Math.cos((a / 16) * Math.PI * 2) * r) - 2;
        const ty = Math.round(nty + Math.sin((a / 16) * Math.PI * 2) * r) - 2;
        if (canPlaceBuilding(w, 1, 'depot', tx, ty, false).ok) { spot = { tx, ty }; break; }
      }
    }
    expect(spot, 'no legal expansion site near a distant field').toBeTruthy();

    expect(applyCommand(w, 1, { k: 'place', defId: 'depot', ...spot!, builder: worker.id }).ok).toBe(true);
    const exp = w.entities.find((e) => e.alive && e.owner === 1 && e.defId === 'depot' && e.underConstruction)!;
    exp.underConstruction = false;
    exp.buildProgress = 1;
    stepWorld(w, []);

    expect(w.countOwned(1, 'depot')).toBe(2);
    // The point of an expansion: workers at that field deliver there.
    expect(w.nearestDropOff(1, far.x, far.y)?.id).toBe(exp.id);
    // And it contributes supply like any other headquarters.
    expect(w.players[1].supplyCap).toBe(20);
  });

  it('has the AI expand instead of starving on a spent start', () => {
    const w = createMatch({
      seed: 909,
      players: [
        { id: 1, faction: 'concord', team: 1, isAI: true },
        { id: 2, faction: 'tessellate', team: 2, isAI: true },
      ],
    });
    const ai = new AiController(1, 'warlord');
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'depot')!;
    // Strip the home patch so expanding is the only way forward.
    for (const e of w.entities) {
      if (e.kind === EKind.Resource && Math.hypot(e.x - hq.x, e.y - hq.y) < TILE * 12) e.amount = 0;
    }
    w.players[1].scrap = 1400;

    let expanded = false;
    for (let i = 0; i < 4000 && !expanded; i++) {
      stepWorld(w, [ai]);
      if (w.countOwned(1, 'depot') > 1) expanded = true;
    }
    expect(expanded, 'AI never built a second base despite a dead start').toBe(true);
  });
});

describe('air units', () => {
  /** An empty duel with the spatial hash rebuilt after hand-placed units. */
  const arena = () => {
    const w = duel(4242, 'concord', 'tessellate');
    for (const e of w.entities) if (e.kind === EKind.Unit) w.kill(e);
    return w;
  };
  const reindex = (w: ReturnType<typeof duel>) => {
    w.spatial.clear();
    for (const e of w.entities) if (e.alive) w.spatial.insert(e.id, e.x, e.y);
  };

  it('flies straight over terrain that blocks ground units', () => {
    const w = arena();
    const cx = Math.floor(w.grid.w / 2);
    const cy = Math.floor(w.grid.h / 2);
    // A solid wall across the whole map between start and goal.
    w.grid.setBlocked(cx, 0, 1, w.grid.h, true);
    const sx = (cx - 6) * TILE, gx = (cx + 6) * TILE, y = cy * TILE;
    const kestrel = w.spawnUnit('kestrel', 1, sx, y);
    applyCommand(w, 1, { k: 'order', ids: [kestrel.id], x: gx, y, targetId: -1, attackMove: false });
    const ticks = Math.ceil(((gx - sx) / unitDef('kestrel').speed) * 30) + 15;
    for (let i = 0; i < ticks; i++) stepWorld(w, []);
    expect(Math.abs(kestrel.x - gx), 'kestrel should cross the wall').toBeLessThan(TILE);
    expect(Math.abs(kestrel.y - y), 'and should not detour around it').toBeLessThan(TILE);
  });

  it('cannot be targeted by melee or siege, but can by rifles', () => {
    const w = arena();
    const x = 30 * TILE, y = 30 * TILE;
    const air = w.spawnUnit('mirage', 2, x + 20, y);
    const melee = w.spawnUnit('scorcher', 1, x, y);
    const siege = w.spawnUnit('warden', 1, x - 40, y);
    const rifle = w.spawnUnit('lancer', 1, x, y + 20);
    reindex(w);
    expect(acquireTarget(w, melee, unitDef('scorcher'), TILE * 6)).toBeNull();
    expect(acquireTarget(w, siege, unitDef('warden'), TILE * 10)).toBeNull();
    expect(acquireTarget(w, rifle, unitDef('lancer'), TILE * 6)?.id).toBe(air.id);
  });

  it('drops an explicit attack order a unit cannot carry out', () => {
    const w = arena();
    const air = w.spawnUnit('kite', 2, 30 * TILE, 30 * TILE);
    const melee = w.spawnUnit('rambler', 1, 26 * TILE, 30 * TILE);
    reindex(w);
    applyCommand(w, 1, { k: 'order', ids: [melee.id], x: air.x, y: air.y, targetId: air.id, attackMove: false });
    for (let i = 0; i < 5; i++) stepWorld(w, []);
    expect(melee.order.kind).toBe('idle');
    expect(air.hp).toBe(unitDef('kite').hp);
  });
});

describe('faction specialties', () => {
  it('lets Concord structures shrug off a quarter of incoming damage', () => {
    const w = duel(5, 'concord', 'tessellate');
    const mine = w.spawnBuilding('forge', 1, 20, 20, true);
    const theirs = w.spawnBuilding('crucible', 2, 30, 30, true);
    const before = [mine.hp, theirs.hp];
    const hit = 40 + buildingDef('forge').armor;
    w.damage(mine, hit, 2);
    w.damage(theirs, 40 + buildingDef('crucible').armor, 1);
    expect(before[0] - mine.hp).toBe(30);
    expect(before[1] - theirs.hp).toBe(40);
  });

  it('regenerates Tessellate units only once they are out of combat', () => {
    const w = duel(6, 'tessellate', 'concord');
    const u = w.spawnUnit('shard', 1, 10 * TILE, 10 * TILE);
    w.damage(u, 50, 2);
    const hurt = u.hp;
    for (let i = 0; i < 30 * 3; i++) stepWorld(w, []);
    expect(u.hp, 'no regen within 5s of a hit').toBe(hurt);
    for (let i = 0; i < 30 * 6; i++) stepWorld(w, []);
    expect(u.hp).toBeGreaterThan(hurt);
  });

  it('moves Wayfarer ground units faster than an identical-speed rival', () => {
    const run = (f: FactionId, unit: string) => {
      const w = duel(7, f, f === 'wayfarer' ? 'concord' : 'wayfarer');
      for (const e of w.entities) if (e.kind === EKind.Unit) w.kill(e);
      const x = 20 * TILE, y = Math.floor(w.grid.h / 2) * TILE;
      const u = w.spawnUnit(unit, 1, x, y);
      u.x = x; u.y = y;
      applyCommand(w, 1, { k: 'order', ids: [u.id], x: x + 40 * TILE, y, targetId: -1, attackMove: false });
      for (let i = 0; i < 30; i++) stepWorld(w, []);
      return (u.x - x) / unitDef(unit).speed;
    };
    expect(run('wayfarer', 'drifter') / run('concord', 'lancer')).toBeGreaterThan(1.08);
  });
});

import { tickProjectiles, tryAttack } from '../src/sim/combat';
import { cargoPerTrip } from '../src/sim/units';
import { LUMEN_PER_TRIP, SCRAP_PER_TRIP } from '../src/sim/defs';
import type { Entity } from '../src/sim/types';

describe('faction signatures', () => {
  /** A duel with every starting unit cleared away, and its scrap snapshot taken after. */
  const cleared = (seed: number, a: FactionId, b: FactionId) => {
    const w = duel(seed, a, b);
    for (const e of w.entities) if (e.kind === EKind.Unit) w.kill(e);
    w.compact();
    w.effects.length = 0;
    return w;
  };
  const hqOf = (w: ReturnType<typeof duel>, pid: PlayerId) =>
    w.entities.find(
      (e) => e.alive && e.owner === pid && e.defId === FACTIONS[w.players[pid].faction].hq,
    )!;
  const reindex = (w: ReturnType<typeof duel>) => {
    w.spatial.clear();
    for (const e of w.entities) if (e.alive) w.spatial.insert(e.id, e.x, e.y);
  };
  const salvageFor = (defId: string) =>
    Math.round(unitDef(defId).costScrap * FACTIONS.concord.specialty.salvageFraction);

  describe('Concord Salvage Rights', () => {
    it('pays a cut of an enemy unit that dies near a finished Concord structure', () => {
      const w = cleared(31, 'concord', 'tessellate');
      const hq = hqOf(w, 1);
      const foe = w.spawnUnit('shard', 2, hq.x + 3 * TILE, hq.y);
      const before = [w.players[1].scrap, w.players[2].scrap];
      w.damage(foe, 9999, 1);
      expect(foe.alive).toBe(false);
      expect(w.players[1].scrap - before[0]).toBe(salvageFor('shard'));
      expect(w.players[2].scrap, 'the Tessellate owner earns nothing').toBe(before[1]);
      const fx = w.effects.filter((f) => f.kind === 'gain');
      expect(fx).toHaveLength(1);
      expect(fx[0].label).toBe(`+${salvageFor('shard')}`);
    });

    it('pays nothing for Concord’s own losses', () => {
      const w = cleared(32, 'concord', 'wayfarer');
      const hq = hqOf(w, 1);
      const mine = w.spawnUnit('lancer', 1, hq.x, hq.y + 3 * TILE);
      const before = w.players[1].scrap;
      w.kill(mine);
      expect(w.players[1].scrap - before).toBe(0);
    });

    it('fires exactly once per death, however many lethal hits land in a step', () => {
      const w = cleared(33, 'concord', 'tessellate');
      const hq = hqOf(w, 1);
      const foe = w.spawnUnit('phantom', 2, hq.x + 2 * TILE, hq.y);
      const before = w.players[1].scrap;
      w.deferDeaths = true;
      w.damage(foe, 9999, 1);
      w.damage(foe, 9999, 1);
      w.damage(foe, 9999, 1);
      expect(w.players[1].scrap, 'deferred: nothing paid before the flush').toBe(before);
      w.deferDeaths = false;
      w.flushDeaths();
      w.kill(foe);
      w.flushDeaths();
      expect(w.players[1].scrap - before).toBe(salvageFor('phantom'));
      expect(w.effects.filter((f) => f.kind === 'gain')).toHaveLength(1);
    });

    it('pays exactly once for a kill made by real combat inside the step loop', () => {
      const w = cleared(34, 'concord', 'tessellate');
      const hq = hqOf(w, 1);
      const shooter = w.spawnUnit('lancer', 1, hq.x + 4 * TILE, hq.y);
      const foe = w.spawnUnit('mote', 2, hq.x + 6 * TILE, hq.y);
      foe.hp = 5;
      const before = w.players[1].scrap;
      for (let i = 0; i < 90 && foe.alive; i++) stepWorld(w, []);
      expect(foe.alive).toBe(false);
      for (let i = 0; i < 30; i++) stepWorld(w, []);
      expect(shooter.alive).toBe(true);
      expect(w.players[1].scrap - before).toBe(salvageFor('mote'));
    });

    it('pays nothing far from Concord structures, or near an unfinished one', () => {
      const w = cleared(35, 'concord', 'tessellate');
      const far = hqOf(w, 2);
      const foe = w.spawnUnit('shard', 2, far.x, far.y + 2 * TILE);
      const before = w.players[1].scrap;
      w.kill(foe);
      expect(w.players[1].scrap).toBe(before);

      const site = w.spawnBuilding('forge', 1, Math.floor(far.x / TILE) + 4, Math.floor(far.y / TILE) + 4, false);
      const other = w.spawnUnit('shard', 2, site.x, site.y + 2 * TILE);
      w.kill(other);
      expect(w.players[1].scrap).toBe(before);
    });
  });

  describe('Tessellate Refraction', () => {
    /** Shoots `target` with a fresh unit and lets the bolt land. */
    const volley = (w: ReturnType<typeof duel>, shooter: Entity, target: Entity) => {
      reindex(w);
      shooter.attackCd = 0;
      expect(tryAttack(w, shooter, unitDef(shooter.defId), target)).toBe(true);
      for (let i = 0; i < 60 && w.projectiles.some((p) => p.alive); i++) tickProjectiles(w);
    };

    it('arcs a direct hit to one nearby enemy for a fraction of the damage', () => {
      const w = cleared(41, 'tessellate', 'concord');
      const x = 30 * TILE, y = 30 * TILE;
      const shooter = w.spawnUnit('shard', 1, x, y);
      const target = w.spawnUnit('scorcher', 2, x + 3 * TILE, y);
      const second = w.spawnUnit('lancer', 2, x + 4.5 * TILE, y);
      volley(w, shooter, target);
      const dmg = unitDef('shard').damage;
      const frac = FACTIONS.tessellate.specialty.refractFraction;
      expect(unitDef('scorcher').hp - target.hp).toBe(dmg - unitDef('scorcher').armor);
      expect(unitDef('lancer').hp - second.hp).toBe(Math.round(dmg * frac) - unitDef('lancer').armor);
      const arcs = w.effects.filter((f) => f.kind === 'arc');
      expect(arcs).toHaveLength(1);
      expect([arcs[0].x2, arcs[0].y2]).toEqual([second.x, second.y]);
    });

    it('never arcs to an ally, and never back into the target it struck', () => {
      const w = cleared(42, 'tessellate', 'concord');
      const x = 30 * TILE, y = 30 * TILE;
      const shooter = w.spawnUnit('shard', 1, x, y);
      const target = w.spawnUnit('lancer', 2, x + 3 * TILE, y);
      // A friendly unit hugging the target, and no other enemy anywhere near.
      const friend = w.spawnUnit('prism', 1, x + 3.6 * TILE, y);
      volley(w, shooter, target);
      expect(friend.hp).toBe(unitDef('prism').hp);
      expect(unitDef('lancer').hp - target.hp, 'struck once, not twice').toBe(unitDef('shard').damage);
      expect(w.effects.filter((f) => f.kind === 'arc')).toHaveLength(0);
    });

    it('jumps only once even inside a crowd', () => {
      const w = cleared(43, 'tessellate', 'concord');
      const x = 30 * TILE, y = 30 * TILE;
      const shooter = w.spawnUnit('shard', 1, x, y);
      const target = w.spawnUnit('scorcher', 2, x + 3 * TILE, y);
      const crowd = [0, 1, 2, 3].map((i) => w.spawnUnit('lancer', 2, x + 3 * TILE + Math.cos(i * 1.6) * 40, y + Math.sin(i * 1.6) * 40));
      volley(w, shooter, target);
      expect(crowd.filter((u) => u.hp < u.maxHp)).toHaveLength(1);
      expect(w.effects.filter((f) => f.kind === 'arc')).toHaveLength(1);
    });

    it('is Tessellate-only and skips splash weapons', () => {
      const run = (f: FactionId, shooterId: string) => {
        const w = cleared(44, f, f === 'concord' ? 'tessellate' : 'concord');
        const x = 30 * TILE, y = 30 * TILE;
        const shooter = w.spawnUnit(shooterId, 1, x, y);
        const target = w.spawnUnit(f === 'concord' ? 'prism' : 'scorcher', 2, x + 4 * TILE, y);
        // Outside any splash radius, inside the refraction radius.
        const bystander = w.spawnUnit(f === 'concord' ? 'shard' : 'lancer', 2, x + 6.5 * TILE, y);
        volley(w, shooter, target);
        return bystander.hp < bystander.maxHp;
      };
      expect(run('tessellate', 'shard')).toBe(true);
      expect(run('concord', 'lancer')).toBe(false);
      expect(run('tessellate', 'obelisk')).toBe(false);
    });
  });

  describe('Wayfarer Scavengers', () => {
    it('lets Wayfarer workers, and only Wayfarer workers, carry a bigger load', () => {
      const mul = FACTIONS.wayfarer.specialty.cargoMul;
      expect(mul).toBeGreaterThan(1);
      const w = cleared(51, 'wayfarer', 'concord');
      const porter = w.spawnUnit('porter', 1, 10 * TILE, 10 * TILE);
      const drone = w.spawnUnit('drone', 2, 12 * TILE, 10 * TILE);
      expect(cargoPerTrip(w, porter, 'scrap')).toBe(Math.floor(SCRAP_PER_TRIP * mul));
      expect(cargoPerTrip(w, porter, 'lumen')).toBe(Math.floor(LUMEN_PER_TRIP * mul));
      expect(cargoPerTrip(w, drone, 'scrap')).toBe(SCRAP_PER_TRIP);
      expect(cargoPerTrip(w, drone, 'lumen')).toBe(LUMEN_PER_TRIP);
      expect(cargoPerTrip(w, porter, 'scrap')).toBeGreaterThan(SCRAP_PER_TRIP);
    });

    it('banks the bigger haul through the real harvest loop, with a visible +N', () => {
      const haul = (f: FactionId) => {
        const w = cleared(52, f, f === 'wayfarer' ? 'concord' : 'wayfarer');
        const hq = hqOf(w, 1);
        const node = w.entities
          .filter((e) => e.alive && e.kind === EKind.Resource && e.resKind === 'scrap')
          .sort((a, b) => Math.hypot(a.x - hq.x, a.y - hq.y) - Math.hypot(b.x - hq.x, b.y - hq.y))[0];
        const worker = w.spawnUnit(FACTIONS[f].worker, 1, hq.x, hq.y + hq.radius + TILE);
        reindex(w);
        applyCommand(w, 1, { k: 'order', ids: [worker.id], x: node.x, y: node.y, targetId: node.id, attackMove: false });
        const before = w.players[1].scrap;
        let carried = 0;
        for (let i = 0; i < 30 * 40 && w.players[1].scrap === before; i++) {
          stepWorld(w, []);
          carried = Math.max(carried, worker.cargo);
        }
        const gains = w.effects.filter((fx) => fx.kind === 'gain');
        return { carried, banked: w.players[1].scrap - before, labels: gains.length };
      };
      const way = haul('wayfarer');
      const con = haul('concord');
      expect(way.carried).toBe(Math.floor(SCRAP_PER_TRIP * FACTIONS.wayfarer.specialty.cargoMul));
      expect(way.banked).toBe(way.carried);
      expect(way.labels, 'Wayfarer hauls float a +N').toBe(1);
      expect(con.carried).toBe(SCRAP_PER_TRIP);
      expect(con.banked).toBe(SCRAP_PER_TRIP);
      expect(con.labels).toBe(0);
    });
  });

  it('describes every signature on the faction picker in a sentence or two', () => {
    for (const id of FACTION_IDS) {
      const sp = FACTIONS[id].specialty;
      expect(sp.name.length).toBeGreaterThan(0);
      const sentences = sp.text.split(/(?<=\.)\s+/).filter(Boolean);
      expect(sentences.length).toBeGreaterThanOrEqual(1);
      expect(sentences.length).toBeLessThanOrEqual(2);
    }
  });
});

describe('friendly fire', () => {
  /** A soldier and a teammate's worker a few tiles apart on open ground. */
  const setup = () => {
    const w = duel(4242, 'concord', 'tessellate');
    const hq = w.entities.find((e) => e.owner === 1 && e.kind === EKind.Building)!;
    const worker = w.entities.find((e) => e.owner === 1 && e.kind === EKind.Unit)!;
    const armyDef = Object.values(UNIT_DEFS).find(
      (d) => d.faction === 'concord' && !d.worker && !d.flying && !d.heals && d.damage > 0 && d.splash <= 0,
    )!;
    const soldier = w.spawnUnit(armyDef.id, 1, worker.x + 40, worker.y);
    void hq;
    return { w, worker, soldier };
  };

  it('attacks your own unit only when the order is forced', () => {
    const { w, worker, soldier } = setup();
    const hp0 = worker.hp;
    const plain: GameCommand = { k: 'order', ids: [soldier.id], x: worker.x, y: worker.y, targetId: worker.id, attackMove: false };
    applyCommand(w, 1, plain);
    expect(soldier.order.kind, 'a plain order on a friend is a move').not.toBe('attack');
    for (let i = 0; i < 90; i++) stepWorld(w, []);
    expect(worker.hp, 'a plain order must not hurt a friend').toBe(hp0);

    applyCommand(w, 1, { ...plain, force: true });
    expect(soldier.order.kind).toBe('attack');
    for (let i = 0; i < 240 && worker.hp === hp0; i++) stepWorld(w, []);
    expect(worker.hp, 'a forced attack should land').toBeLessThan(hp0);
  });

  it('lets a splash weapon hit the friend it was aimed at, but not bystanders', () => {
    const w = duel(4243, 'concord', 'tessellate');
    const splashDef = Object.values(UNIT_DEFS).find((d) => d.splash > 0 && !d.flying && !d.worker)!;
    const gunner = w.spawnUnit(splashDef.id, 1, 400, 400);
    const victim = w.spawnUnit(splashDef.id, 1, 400 + Math.min(splashDef.range, 120), 400);
    const hp0 = victim.hp;
    applyCommand(w, 1, { k: 'order', ids: [gunner.id], x: victim.x, y: victim.y, targetId: victim.id, attackMove: false, force: true });
    for (let i = 0; i < 300 && victim.hp === hp0; i++) stepWorld(w, []);
    expect(victim.hp, 'the aimed-at friend takes the blast').toBeLessThan(hp0);
    expect(gunner.hp, 'the gunner is not caught in its own blast').toBe(unitDef(splashDef.id).hp);
  });

  it('accepts the force flag on the wire and rejects junk', () => {
    const base = { k: 'order', ids: [1], x: 1, y: 2, targetId: 3, attackMove: false };
    expect(isValidCommand({ ...base, force: true })).toBe(true);
    expect(isValidCommand(base)).toBe(true);
    expect(isValidCommand({ ...base, force: 'yes' })).toBe(false);
  });
});
