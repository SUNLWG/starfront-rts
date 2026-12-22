import { describe, expect, it } from 'vitest';
import { TILE, worldToTile } from '../../src/engine/grid';
import { createMatch } from '../../src/sim/mapgen';
import { stepWorld } from '../../src/sim/step';
import { EKind } from '../../src/sim/types';
import { applyCommand } from '../../src/sim/commands';
import { buildingDef, unitDef } from '../../src/sim/defs';

const wayfarer = (seed = 4242) => createMatch({ seed, players: [
  { id: 1, faction: 'wayfarer', team: 1, isAI: false },
  { id: 2, faction: 'concord', team: 2, isAI: false }] });
const caravanOf = (w: any) => w.entities.find((e: any) => e.owner === 1 && e.defId === 'caravan')!;

describe('RE-E: unit straddling the footprint edge is never ejected', () => {
  it('check', () => {
    const w = wayfarer();
    const hq = caravanOf(w);
    w.players[1].lumen = 500;
    applyCommand(w, 1, { k: 'pack', bid: hq.id });
    for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);

    const v = w.entities.find((e: any) => e.owner === 1 && e.kind === EKind.Unit)!;
    const r = v.radius;
    console.log('worker radius', r, '0.7r =', 0.7 * r);
    // Park it 1 unit OUTSIDE the left edge of the footprint-to-be.
    const tx = worldToTile(hq.x) - 2, ty = worldToTile(hq.y) - 2;
    v.x = tx * TILE - 1;
    v.y = (ty + 2) * TILE;
    const before = { x: v.x, y: v.y };

    applyCommand(w, 1, { k: 'anchor', bid: hq.id });
    console.log('ejected?', v.x !== before.x || v.y !== before.y, '-> pos', v.x, v.y);

    // Now give it somewhere to go, far from the HQ.
    v.order.kind = 'move';
    v.order.tx = v.x - TILE * 10;
    v.order.ty = v.y;
    v.path = []; v.pathIdx = 0; v.repathCd = 0; v.stuckTicks = 0;
    const p0 = { x: v.x, y: v.y };
    for (let i = 0; i < 600; i++) stepWorld(w, []);
    console.log('moved by', v.x - p0.x, v.y - p0.y, '| order', v.order.kind, '| alive', v.alive);
  });
});

describe('RE-F: blocked-grid invariant fuzz on current HEAD', () => {
  it('check', () => {
    const w = wayfarer(1007);
    const hq = caravanOf(w);
    w.players[1].lumen = 100000; w.players[1].scrap = 100000;
    let bad: string[] = [];
    const audit = () => {
      const exp = new Uint8Array(w.grid.blocked.length);
      for (const e of w.entities) {
        if (!e.alive || e.kind !== EKind.Building || e.mobility === 'walking') continue;
        for (let y = e.tileY; y < e.tileY + e.tileH; y++)
          for (let x = e.tileX; x < e.tileX + e.tileW; x++)
            if (w.grid.inBounds(x,y)) exp[w.grid.idx(x,y)] = 1;
      }
      const out: string[] = [];
      for (let i = 0; i < exp.length; i++)
        if (exp[i] !== w.grid.blocked[i]) out.push(`${i % w.grid.w},${Math.floor(i/w.grid.w)}:${w.grid.blocked[i]}!=${exp[i]}`);
      return out;
    };
    let s = 12345;
    const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let t = 0; t < 5000 && !bad.length; t++) {
      if (t % 7 === 0 && hq.alive) {
        const r = rnd();
        if (r < 0.22) applyCommand(w, 1, { k: 'pack', bid: hq.id });
        else if (r < 0.44) applyCommand(w, 1, { k: 'anchor', bid: hq.id });
        else if (r < 0.66) applyCommand(w, 1, { k: 'cancelPhase', bid: hq.id });
        else applyCommand(w, 1, { k: 'relocate', bid: hq.id,
          x: rnd() * (w.grid.worldW - TILE*8) + TILE*4, y: rnd() * (w.grid.worldH - TILE*8) + TILE*4 });
      }
      stepWorld(w, []);
      bad = audit();
    }
    console.log('leak during run:', bad.slice(0,4));
    const st = hq.mobility; w.kill(hq); stepWorld(w, []);
    console.log('leak after kill during', st, ':', audit().slice(0,4));
    expect(bad).toEqual([]);
  });
});
