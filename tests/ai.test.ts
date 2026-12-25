import { describe, expect, it } from 'vitest';
import { TILE } from '../src/engine/grid';
import { createMatch } from '../src/sim/mapgen';
import { AiController } from '../src/sim/ai';
import { stepWorld } from '../src/sim/step';
import { EKind } from '../src/sim/types';
import type { Entity, FactionId, PlayerId } from '../src/sim/types';
import { FACTIONS, buildingDef, unitDef } from '../src/sim/defs';
import type { World } from '../src/sim/world';

/** Player 1 is the AI under test; player 2 is passive unless also given an AI. */
const duel = (seed: number, a: FactionId = 'concord', b: FactionId = 'concord') =>
  createMatch({
    seed,
    players: [
      { id: 1, faction: a, team: 1, isAI: true },
      { id: 2, faction: b, team: 2, isAI: false },
    ],
  });

/** Internals the tests poke at; the controller keeps them private. */
type Inside = {
  state: string;
  stateTick: number;
  stageX: number;
  stageY: number;
  group: Set<number>;
  nextPushSupply: number;
  rallyX: number;
  rallyY: number;
  persona: {
    firstPushTick: number;
    expandTick: number;
    upgradeTick: number;
    nerve: number;
    doctrine: string;
    firstPushSupply: number;
  };
};
const inside = (ai: AiController) => ai as unknown as Inside;

/** Steps until the AI has rolled its personality (its first update). */
const warmUp = (w: World, ais: AiController[]) => {
  while (ais.some((a) => a.personality === null)) stepWorld(w, ais);
};

const reindex = (w: World) => {
  w.spatial.clear();
  for (const e of w.entities) if (e.alive) w.spatial.insert(e.id, e.x, e.y);
};

const army = (w: World, pid: PlayerId) =>
  w.entities.filter((e) => e.alive && e.owner === pid && e.kind === EKind.Unit && !unitDef(e.defId).worker);

describe('AI personality', () => {
  it('rolls the same preferences for the same match', () => {
    const roll = () => {
      const w = duel(31337);
      const ai = new AiController(1, 'veteran');
      warmUp(w, [ai]);
      return ai.personality;
    };
    expect(roll()).toEqual(roll());
  });

  it('gives the two seats of a mirror match different preferences', () => {
    let differing = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const w = createMatch({
        seed,
        players: [
          { id: 1, faction: 'tessellate', team: 1, isAI: true },
          { id: 2, faction: 'tessellate', team: 2, isAI: true },
        ],
      });
      const ais = [new AiController(1, 'veteran'), new AiController(2, 'veteran')];
      warmUp(w, ais);
      const [a, b] = ais.map((x) => x.personality!);
      if (a.doctrine !== b.doctrine || a.firstPushTick !== b.firstPushTick) differing++;
    }
    expect(differing).toBeGreaterThanOrEqual(7);
  });

  it('varies between matches within one difficulty', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const w = duel(seed);
      const ai = new AiController(1, 'veteran');
      warmUp(w, [ai]);
      seen.add(ai.personality!.doctrine);
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });
});

describe('AI economy', () => {
  it('staffs every abandoned foundation, one worker each', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'veteran');
    warmUp(w, [ai]);
    const info = FACTIONS.concord;
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === info.hq)!;
    const a = w.spawnBuilding(info.supplyBuilding, 1, hq.tileX - 6, hq.tileY, false);
    const b = w.spawnBuilding(info.supplyBuilding, 1, hq.tileX + 7, hq.tileY, false);
    // Run to the next once-a-second check.
    while (w.tick % 30 !== 0) stepWorld(w, [ai]);
    stepWorld(w, [ai]);
    const builders = (site: Entity) =>
      w.entities.filter((e) => e.alive && e.owner === 1 && e.order.kind === 'build' && e.order.targetId === site.id);
    expect(builders(a).length).toBeGreaterThanOrEqual(1);
    expect(builders(b).length).toBeGreaterThanOrEqual(1);
    expect(builders(a)[0].id).not.toBe(builders(b)[0].id);
  });

  it('researches an upgrade once it can afford one and has an army', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'veteran');
    warmUp(w, [ai]);
    const info = FACTIONS.concord;
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === info.hq)!;
    w.spawnBuilding(info.militaryBuilding, 1, hq.tileX - 8, hq.tileY - 6, true);
    const tech = w.spawnBuilding(info.techBuilding, 1, hq.tileX + 8, hq.tileY - 6, true);
    for (let i = 0; i < 10; i++) w.spawnUnit('lancer', 1, hq.x + TILE * 5, hq.y + TILE * (i % 3));
    w.spawnBuilding(info.supplyBuilding, 1, hq.tileX - 8, hq.tileY + 6, true);
    w.spawnBuilding(info.supplyBuilding, 1, hq.tileX + 8, hq.tileY + 6, true);
    inside(ai).persona.upgradeTick = 0;
    w.players[1].scrap = 600;
    w.players[1].lumen = 300;
    let researched = false;
    for (let i = 0; i < 120 && !researched; i++) {
      stepWorld(w, [ai]);
      researched = tech.queue.some((q) => unitDef(q.defId).isUpgrade === true);
    }
    expect(researched, 'AI sat on 600 scrap without researching').toBe(true);
  });

  it('expands once its expansion time has come', () => {
    const w = duel(909);
    const ai = new AiController(1, 'veteran');
    warmUp(w, [ai]);
    const info = FACTIONS.concord;
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === info.hq)!;
    w.spawnBuilding(info.militaryBuilding, 1, hq.tileX - 8, hq.tileY - 6, true);
    w.spawnBuilding(info.techBuilding, 1, hq.tileX + 8, hq.tileY - 6, true);
    w.spawnBuilding(info.supplyBuilding, 1, hq.tileX - 8, hq.tileY + 6, true);
    w.spawnBuilding(info.supplyBuilding, 1, hq.tileX + 8, hq.tileY + 6, true);
    w.spawnBuilding(info.defenceBuilding, 1, hq.tileX, hq.tileY + 8, true);
    w.spawnBuilding(info.defenceBuilding, 1, hq.tileX, hq.tileY - 8, true);
    for (let i = 0; i < 8; i++) w.spawnUnit('lancer', 1, hq.x + TILE * 5, hq.y + TILE * (i % 3));
    inside(ai).persona.expandTick = 0;
    inside(ai).persona.firstPushTick = 1e9;
    w.players[1].scrap = 900;
    let placed = false;
    for (let i = 0; i < 300 && !placed; i++) {
      stepWorld(w, [ai]);
      placed = w.countOwned(1, info.hq) > 1;
    }
    expect(placed, 'AI never laid down a second base').toBe(true);
  });
});

describe('AI army handling', () => {
  it('gathers at a staging point before advancing', () => {
    const w = createMatch({
      seed: 777,
      players: [
        { id: 1, faction: 'wayfarer', team: 1, isAI: true },
        { id: 2, faction: 'concord', team: 2, isAI: true },
      ],
    });
    const ais = [new AiController(1, 'veteran'), new AiController(2, 'veteran')];
    let checked = 0;
    const last = ['home', 'home'];
    for (let t = 0; t < 30 * 60 * 7 && w.winner === 0; t++) {
      const before = ais.map((a) => ({ state: inside(a).state, since: inside(a).stateTick }));
      stepWorld(w, ais);
      ais.forEach((a, i) => {
        const s = inside(a).state;
        if (s === 'advance' && last[i] !== 'advance') {
          // An advance only ever starts out of a gather...
          expect(before[i].state).toBe('gather');
          // ...with most of the force at the staging point, or after the wait ran out.
          let near = 0;
          let total = 0;
          for (const id of inside(a).group) {
            const u = w.get(id)!;
            const sup = unitDef(u.defId).supply;
            total += sup;
            if (Math.hypot(u.x - inside(a).stageX, u.y - inside(a).stageY) < TILE * 7) near += sup;
          }
          const waited = w.tick - before[i].since;
          expect(near >= total * 0.75 || waited >= 25 * 30 - 15).toBe(true);
          checked++;
        }
        last[i] = s;
      });
    }
    expect(checked, 'no push happened in seven minutes').toBeGreaterThan(0);
  });

  it('pulls a beaten push back home instead of fighting to the last unit', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'veteran');
    warmUp(w, [ai]);
    const me = w.players[1];
    const foe = w.players[2];
    for (let i = 0; i < 8; i++) w.spawnUnit('lancer', 1, me.startX + TILE * (4 + (i % 4)), me.startY + TILE * (4 + (i >> 2)));
    // A much bigger army parked halfway across the map.
    const midX = (me.startX + foe.startX) / 2;
    const midY = (me.startY + foe.startY) / 2;
    for (let i = 0; i < 30; i++) w.spawnUnit('lancer', 2, midX + TILE * ((i % 6) - 3), midY + TILE * (Math.floor(i / 6) - 2));
    reindex(w);
    const st = inside(ai);
    st.persona.firstPushTick = 0;
    st.persona.nerve = 0;
    st.nextPushSupply = 10;

    let retreated = false;
    for (let i = 0; i < 30 * 90 && !retreated; i++) {
      stepWorld(w, [ai]);
      retreated = st.state === 'retreat';
    }
    expect(retreated, 'the push never turned back').toBe(true);
    expect(army(w, 1).length, 'retreat came too late to save anyone').toBeGreaterThan(0);
  });

  it('calls defenders back instead of chasing across the map', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'veteran');
    warmUp(w, [ai]);
    const me = w.players[1];
    const foe = w.players[2];
    const stray = w.spawnUnit('lancer', 1, (me.startX + foe.startX * 3) / 4, (me.startY + foe.startY * 3) / 4);
    reindex(w);
    inside(ai).persona.firstPushTick = 1e9;
    for (let i = 0; i < 16; i++) stepWorld(w, [ai]);
    expect(stray.order.kind).toBe('move');
    expect(Math.hypot(stray.order.tx - inside(ai).rallyX, stray.order.ty - inside(ai).rallyY)).toBeLessThan(TILE * 3);
  });

  it('keeps AI-vs-AI deterministic', () => {
    const run = () => {
      const w = createMatch({
        seed: 2024,
        mapType: 'canyon',
        players: [
          { id: 1, faction: 'tessellate', team: 1, isAI: true },
          { id: 2, faction: 'tessellate', team: 2, isAI: true },
        ],
      });
      const ais = [new AiController(1, 'warlord'), new AiController(2, 'veteran')];
      for (let i = 0; i < 30 * 60 * 4; i++) stepWorld(w, ais);
      return w.playerIds.map((p) => {
        const pl = w.players[p];
        return `${pl.scrap}:${pl.lumen}:${pl.unitsBuilt}:${pl.unitsLost}:${inside(ais[p - 1]).state}`;
      });
    };
    expect(run()).toEqual(run());
  });
});

describe('AI defence floor', () => {
  it('holds a standing army that grows with the clock', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'warlord');
    warmUp(w, [ai]);
    const floor = (tick: number) => {
      w.tick = tick;
      return (ai as unknown as { guardSupply(w: World): number }).guardSupply(w);
    };
    expect(floor(30 * 60 * 2)).toBeGreaterThanOrEqual(12);
    expect(floor(30 * 60 * 6)).toBeGreaterThan(floor(30 * 60 * 2));
    // Cheap sanity on the defs the AI leans on.
    expect(buildingDef(FACTIONS.concord.techBuilding).produces.some((id) => unitDef(id).isUpgrade)).toBe(true);
  });
});
