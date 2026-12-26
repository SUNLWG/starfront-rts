import { describe, expect, it } from 'vitest';
import { TILE } from '../src/engine/grid';
import {
  CAMPAIGN,
  CAMPAIGNS,
  evaluateObjective,
  isUnlocked,
  missionToConfig,
  prepareMissionWorld,
  transmissionsDue,
} from '../src/sim/campaign';
import type { Mission } from '../src/sim/campaign';
import { BUILDING_DEFS, FACTION_IDS, buildingDef } from '../src/sim/defs';
import { createMatch } from '../src/sim/mapgen';
import { toPlayerSetups } from '../src/sim/match';
import { EKind, TICK_RATE } from '../src/sim/types';

const base: Mission = {
  id: 'test-mission',
  name: 'Test',
  tagline: 't',
  faction: 'wayfarer',
  mapType: 'ashfall',
  seed: 77,
  briefing: ['x'],
  objective: { kind: 'destroyAll', text: 'x' },
  enemies: [{ faction: 'concord', difficulty: 'cadet' }],
};

const worldFor = (m: Mission) => {
  const cfg = missionToConfig(m);
  const w = createMatch({ seed: cfg.seed, players: toPlayerSetups(cfg), mapType: cfg.mapType });
  prepareMissionWorld(w, m, 1);
  return w;
};

describe('campaign engine', () => {
  it('applies the mission head start', () => {
    const w = worldFor({ ...base, startScrap: 987, startLumen: 321 });
    expect(w.players[1].scrap).toBe(987);
    expect(w.players[1].lumen).toBe(321);
  });

  it('puts allies on the player team and each enemy on its own', () => {
    const cfg = missionToConfig({
      ...base,
      allies: [{ faction: 'tessellate', difficulty: 'veteran' }],
      enemies: [
        { faction: 'concord', difficulty: 'cadet' },
        { faction: 'concord', difficulty: 'warlord' },
      ],
    });
    const active = cfg.slots.filter((s) => s.kind !== 'closed');
    expect(active.map((s) => [s.id, s.kind, s.team])).toEqual([
      [1, 'human', 1],
      [2, 'ai', 1],
      [3, 'ai', 2],
      [4, 'ai', 3],
    ]);
  });

  it('delivers each transmission exactly once across uneven check intervals', () => {
    const m = { ...base, transmissions: [{ at: 1, from: 'a', text: '1' }, { at: 2.5, from: 'b', text: '2' }] };
    const seen: string[] = [];
    let prev = 0;
    for (let t = 7; t <= TICK_RATE * 4; t += 7) {
      seen.push(...transmissionsDue(m, prev, t).map((x) => x.text));
      prev = t;
    }
    expect(seen).toEqual(['1', '2']);
  });

  it('only counts a relocation once the HQ is anchored far enough away', () => {
    const m: Mission = { ...base, objective: { kind: 'relocate', text: 'x', tiles: 10 } };
    const w = worldFor(m);
    const hq = w.entities.find((e) => e.owner === 1 && e.defId === 'caravan')!;
    expect(evaluateObjective(w, 1, m.objective, 0).complete).toBe(false);
    hq.x += TILE * 12;
    hq.mobility = 'walking';
    expect(evaluateObjective(w, 1, m.objective, 0).complete, 'still walking').toBe(false);
    hq.mobility = 'anchored';
    expect(evaluateObjective(w, 1, m.objective, 0).complete).toBe(true);
  });

  it('measures army supply without counting workers', () => {
    const m: Mission = { ...base, faction: 'concord', objective: { kind: 'army', text: 'x', supply: 4 } };
    const w = worldFor(m);
    expect(evaluateObjective(w, 1, m.objective, 0).complete).toBe(false);
    w.spawnUnit('lancer', 1, 300, 300);
    w.spawnUnit('lancer', 1, 310, 300);
    w.spawnUnit('juggernaut', 1, 320, 300);
    expect(evaluateObjective(w, 1, m.objective, 0).complete).toBe(true);
  });

  it('completes destroyRole once every enemy structure of that role is gone', () => {
    const m: Mission = { ...base, objective: { kind: 'destroyRole', text: 'x', role: 'Supply' } };
    const w = worldFor(m);
    const mem = {};
    expect(evaluateObjective(w, 1, m.objective, 0, mem).complete, 'nothing built yet is not a win').toBe(false);
    const s = w.spawnBuilding('habitat', 2, 30, 30, true);
    expect(evaluateObjective(w, 1, m.objective, 0, mem).complete).toBe(false);
    w.kill(s);
    expect(evaluateObjective(w, 1, m.objective, 0, mem).complete).toBe(true);
  });

  it('unlocks each faction campaign independently', () => {
    for (const f of FACTION_IDS) {
      expect(isUnlocked(CAMPAIGNS[f][0], new Set()), `${f} opener`).toBe(true);
      if (CAMPAIGNS[f].length > 1) expect(isUnlocked(CAMPAIGNS[f][1], new Set())).toBe(false);
    }
  });
});

describe('campaign content', () => {
  it('gives every faction a five-mission campaign with unique ids and battlefields', () => {
    for (const f of FACTION_IDS) expect(CAMPAIGNS[f].length, f).toBe(5);
    const ids = CAMPAIGN.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    // A seed may repeat on a different map type: the terrain is different.
    const fields = CAMPAIGN.map((m) => `${m.mapType}:${m.seed}`);
    expect(new Set(fields).size).toBe(fields.length);
  });

  it('keeps every mission internally consistent', () => {
    for (const f of FACTION_IDS) {
      for (const m of CAMPAIGNS[f]) {
        expect(m.faction, m.id).toBe(f);
        expect(m.briefing.length, m.id).toBeGreaterThan(0);
        expect(m.enemies.length, m.id).toBeGreaterThan(0);
        expect(1 + (m.allies?.length ?? 0) + m.enemies.length, m.id).toBeLessThanOrEqual(8);
        const o = m.objective;
        if (o.kind === 'build') {
          expect(BUILDING_DEFS[o.defId], `${m.id} builds a real structure`).toBeTruthy();
          expect(buildingDef(o.defId).faction, `${m.id} builds its own faction's structure`).toBe(f);
        }
        if (o.kind === 'relocate') {
          expect(f, `${m.id}: only the Caravan can move`).toBe('wayfarer');
        }
        const times = (m.transmissions ?? []).map((t) => t.at);
        expect(times, `${m.id} transmissions in order`).toEqual([...times].sort((a, b) => a - b));
        for (const t of m.transmissions ?? []) expect(t.text.length, `${m.id} radio line length`).toBeLessThan(220);
      }
    }
  });

  it('starts every mission with a live player HQ', () => {
    for (const m of CAMPAIGN) {
      const w = worldFor(m);
      const hq = w.entities.find((e) => e.alive && e.owner === 1 && e.kind === EKind.Building && buildingDef(e.defId).isHQ);
      expect(hq, m.id).toBeTruthy();
    }
  });
});

describe('mission first-wave timing', () => {
  it('moves only hostile AIs\u2019 first attack to the mission\u2019s time', async () => {
    const { applyMissionTiming, missionToConfig, CAMPAIGN } = await import('../src/sim/campaign');
    const { AiController } = await import('../src/sim/ai');
    const { activeSlots } = await import('../src/sim/match');
    const base = CAMPAIGN.find((m) => m.allies && m.allies.length > 0)!;
    const m = { ...base, firstWaveAt: 100 };
    const cfg = missionToConfig(m);
    const w = createMatch({ seed: cfg.seed, players: toPlayerSetups(cfg), mapType: cfg.mapType });
    const ais = activeSlots(cfg).filter((s) => s.kind === 'ai').map((s) => new AiController(s.id, s.aiDifficulty));
    applyMissionTiming(ais, m, w, 1);
    for (const ai of ais) {
      if (w.isHostile(1, ai.pid)) expect(ai.firstPushAt).toBe(100 * TICK_RATE);
      else expect(ai.firstPushAt).toBeNull();
    }
    expect(ais.some((a) => a.firstPushAt === null)).toBe(true);
  });
});
