import { describe, expect, it } from 'vitest';
import { TILE } from '../src/engine/grid';
import { createMatch } from '../src/sim/mapgen';
import { AI_DIFFICULTIES, AiController, NIGHTMARE_MINING_BONUS } from '../src/sim/ai';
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

describe('AI on a mined-out base', () => {
  it('walks idle workers to a distant field instead of leaving them standing', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'veteran');
    warmUp(w, [ai]);
    const me = w.players[1];
    // Strip the home patch bare.
    for (const e of w.entities) {
      if (e.kind === EKind.Resource && Math.hypot(e.x - me.startX, e.y - me.startY) < TILE * 32) e.alive = false;
    }
    const workers = w.entities.filter((e) => e.alive && e.owner === 1 && e.kind === EKind.Unit && unitDef(e.defId).worker);
    for (const u of workers) {
      u.order.kind = 'idle';
      u.cargo = 0;
    }
    reindex(w);
    for (let i = 0; i < 30 * 3; i++) stepWorld(w, [ai]);
    const afield = workers.filter((u) => u.alive && (u.order.kind === 'harvest' || u.order.kind === 'build'));
    expect(afield.length, 'workers stood idle beside an empty base').toBeGreaterThanOrEqual(workers.length - 1);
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

describe('AI difficulty ladder', () => {
  it('lists five levels, gentlest first', () => {
    expect(AI_DIFFICULTIES).toEqual(['recruit', 'cadet', 'veteran', 'warlord', 'nightmare']);
  });

  it('keeps a recruit at home for the first six minutes, under its army ceiling', () => {
    const w = duel(5150, 'wayfarer', 'concord');
    const ai = new AiController(1, 'recruit');
    let peak = 0;
    for (let t = 0; t < 30 * 60 * 6; t++) {
      stepWorld(w, [ai]);
      expect(inside(ai).state, `recruit left home at tick ${w.tick}`).toBe('home');
      if (t % 300 === 0) peak = Math.max(peak, army(w, 1).reduce((s, e) => s + unitDef(e.defId).supply, 0));
    }
    expect(peak, 'recruit built no army at all').toBeGreaterThan(0);
    // Ceiling at six minutes: 8 + 1.5 per minute, plus one unit of slack.
    expect(peak).toBeLessThanOrEqual(8 + 1.5 * 6 + 4);
    expect(ai.personality!.firstPushTick).toBeGreaterThanOrEqual(30 * 60 * 7);
    expect(ai.personality!.scoutTick).toBe(Infinity);
  });

  it('pays the nightmare mining bonus to its owner only', () => {
    const w = duel(4242);
    const nightmare = new AiController(1, 'nightmare');
    const veteran = new AiController(2, 'veteran');
    warmUp(w, [nightmare, veteran]);
    const [p1, p2] = [w.players[1], w.players[2]];
    // Broke, so neither AI can spend the bonus before it is counted.
    p1.scrap = p1.lumen = p2.scrap = p2.lumen = 0;
    const before = [0, 0, 0, 0];
    p1.scrapMined += 100;
    p1.lumenMined += 40;
    p2.scrapMined += 100;
    p2.lumenMined += 40;
    nightmare.update(w);
    veteran.update(w);
    expect(p1.scrap - before[0]).toBe(100 * NIGHTMARE_MINING_BONUS);
    expect(p1.lumen - before[1]).toBe(40 * NIGHTMARE_MINING_BONUS);
    // The other side's AI is a veteran: no bonus, and nobody else's mining counts.
    expect(p2.scrap - before[2]).toBe(0);
    expect(p2.lumen - before[3]).toBe(0);
    // Mined totals stay honest for the score screen.
    expect(p1.scrapMined).toBe(p2.scrapMined);
  });

  it('carries fractional bonus forward instead of rounding it away', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'nightmare');
    warmUp(w, [ai]);
    const p = w.players[1];
    p.scrap = p.lumen = 0;
    for (let i = 0; i < 4; i++) {
      p.scrapMined += 1;
      ai.update(w);
    }
    expect(p.scrap).toBe(1);
  });

  it('warns the human it is about to attack, but a warlord does not', () => {
    const run = (diff: 'veteran' | 'warlord') => {
      const w = duel(4242);
      const ai = new AiController(1, diff);
      warmUp(w, [ai]);
      const me = w.players[1];
      for (let i = 0; i < 12; i++) w.spawnUnit('lancer', 1, me.startX + TILE * (4 + (i % 4)), me.startY + TILE * (4 + (i >> 2)));
      reindex(w);
      inside(ai).persona.firstPushTick = 0;
      inside(ai).nextPushSupply = 10;
      for (let i = 0; i < 30 * 60 && inside(ai).state !== 'advance'; i++) stepWorld(w, [ai]);
      expect(inside(ai).state).toBe('advance');
      return w.notices.filter((n) => n.player === 2).map((n) => n.text);
    };
    const heard = run('veteran');
    expect(heard.some((t) => /massing to the (north|south|east|west)/.test(t))).toBe(true);
    expect(heard.some((t) => /incoming from the/.test(t))).toBe(true);
    expect(run('warlord').some((t) => /massing|incoming/.test(t))).toBe(false);
  });

  it('goes to finish an enemy with no army left, whatever wave size it planned', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'veteran');
    warmUp(w, [ai]);
    const me = w.players[1];
    for (let i = 0; i < 12; i++) w.spawnUnit('lancer', 1, me.startX + TILE * (4 + (i % 4)), me.startY + TILE * (4 + (i >> 2)));
    reindex(w);
    inside(ai).persona.firstPushTick = 0;
    inside(ai).nextPushSupply = 999;
    for (let i = 0; i < 30 * 20 && inside(ai).state === 'home'; i++) stepWorld(w, [ai]);
    expect(inside(ai).state).not.toBe('home');
  });

  it('sends only the planned wave at the gentle levels and keeps the rest home', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'cadet');
    warmUp(w, [ai]);
    const me = w.players[1];
    const foe = w.players[2];
    for (let i = 0; i < 20; i++) w.spawnUnit('lancer', 1, me.startX + TILE * (4 + (i % 5)), me.startY + TILE * (4 + Math.floor(i / 5)));
    // Enough enemy army that this is a wave, not a finishing blow.
    for (let i = 0; i < 12; i++) w.spawnUnit('lancer', 2, foe.startX + TILE * (i % 4), foe.startY + TILE * (2 + (i >> 2)));
    reindex(w);
    inside(ai).persona.firstPushTick = 0;
    inside(ai).nextPushSupply = 8;
    for (let i = 0; i < 30 * 20 && inside(ai).state === 'home'; i++) stepWorld(w, [ai]);
    expect(inside(ai).state).toBe('gather');
    const sent = [...inside(ai).group].reduce((s, id) => s + unitDef(w.get(id)!.defId).supply, 0);
    const all = army(w, 1).reduce((s, e) => s + unitDef(e.defId).supply, 0);
    expect(sent).toBeGreaterThanOrEqual(8);
    expect(sent).toBeLessThan(all);
  });

  it('pulls a recruit raid home after its time is up, even when winning', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'recruit');
    warmUp(w, [ai]);
    const me = w.players[1];
    for (let i = 0; i < 8; i++) w.spawnUnit('lancer', 1, me.startX + TILE * (4 + (i % 4)), me.startY + TILE * (4 + (i >> 2)));
    // An enemy headquarters that cannot fall, so the raid has to give up.
    const hq = w.entities.find((e) => e.owner === 2 && e.kind === EKind.Building)!;
    hq.hp = hq.maxHp = 1e7;
    reindex(w);
    inside(ai).persona.firstPushTick = 0;
    inside(ai).nextPushSupply = 6;
    let advancedAt = -1;
    let cameBack = -1;
    for (let i = 0; i < 30 * 60 * 5 && cameBack < 0; i++) {
      stepWorld(w, [ai]);
      const st = inside(ai).state;
      if (st === 'advance' && advancedAt < 0) advancedAt = w.tick;
      if (advancedAt >= 0 && st === 'retreat') cameBack = w.tick;
    }
    expect(advancedAt, 'the raid never set out').toBeGreaterThanOrEqual(0);
    expect(cameBack, 'the raid never turned back').toBeGreaterThan(advancedAt);
    // It is the clock that turned it, not losses: a raid lasts about 80 seconds.
    expect(cameBack - advancedAt).toBeGreaterThanOrEqual(80 * 30 - 15);
    expect(w.players[2].defeated).toBe(false);
  });

  it('keeps recruit-vs-nightmare deterministic', () => {
    const run = () => {
      const w = createMatch({
        seed: 77,
        mapType: 'fortress',
        players: [
          { id: 1, faction: 'wayfarer', team: 1, isAI: true },
          { id: 2, faction: 'concord', team: 2, isAI: true },
        ],
      });
      const ais = [new AiController(1, 'recruit'), new AiController(2, 'nightmare')];
      for (let i = 0; i < 30 * 60 * 4; i++) stepWorld(w, ais);
      return w.playerIds.map((p) => {
        const pl = w.players[p];
        return `${pl.scrap}:${pl.lumen}:${pl.unitsBuilt}:${pl.unitsLost}:${inside(ais[p - 1]).state}`;
      });
    };
    expect(run()).toEqual(run());
  });

  it('falls back to the normal game for an unknown level', () => {
    const w = duel(4242);
    const ai = new AiController(1, 'legendary' as never);
    expect(() => {
      for (let i = 0; i < 60; i++) stepWorld(w, [ai]);
    }).not.toThrow();
  });
});
