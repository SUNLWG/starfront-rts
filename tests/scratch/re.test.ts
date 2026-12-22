import { describe, expect, it } from 'vitest';
import { Terrain, TILE, worldToTile } from '../../src/engine/grid';
import { createMatch } from '../../src/sim/mapgen';
import { AiController } from '../../src/sim/ai';
import { stepWorld } from '../../src/sim/step';
import { EKind } from '../../src/sim/types';
import { applyCommand } from '../../src/sim/commands';
import { buildingDef } from '../../src/sim/defs';

const wayfarer = (seed = 4242, ai = false) => createMatch({ seed, players: [
  { id: 1, faction: 'wayfarer', team: 1, isAI: ai },
  { id: 2, faction: 'concord', team: 2, isAI: false }] });
const caravanOf = (w: any) => w.entities.find((e: any) => e.owner === 1 && e.defId === 'caravan')!;
function packAndWalk(w: any, hq: any) {
  w.players[1].lumen = 500;
  applyCommand(w, 1, { k: 'pack', bid: hq.id });
  for (let i = 0; i < buildingDef('caravan').mobile!.packTicks + 2; i++) stepWorld(w, []);
  expect(hq.mobility).toBe('walking');
}

describe('RE-A: eject into rock (should now be fixed)', () => {
  it('check', () => {
    const w = wayfarer(); const hq = caravanOf(w); packAndWalk(w, hq);
    const tx = hq.tileX, ty = hq.tileY;
    for (let y = ty - 4; y < ty + hq.tileH + 4; y++)
      for (let x = tx + hq.tileW; x < tx + hq.tileW + 3; x++)
        if (w.grid.inBounds(x, y)) w.grid.terrain[w.grid.idx(x, y)] = Terrain.Rock;
    const v = w.entities.find((e: any) => e.owner === 1 && e.kind === EKind.Unit)!;
    v.x = (tx + hq.tileW) * TILE - 4; v.y = (ty + 2) * TILE;
    applyCommand(w, 1, { k: 'anchor', bid: hq.id });
    const vt = [worldToTile(v.x), worldToTile(v.y)];
    console.log('victim tile', vt, 'passable', w.grid.passable(vt[0], vt[1]));
  });
});

describe('RE-B: foundation under a walking Caravan', () => {
  it('check', () => {
    const w = wayfarer(); const hq = caravanOf(w); packAndWalk(w, hq);
    const ctx = worldToTile(hq.x), cty = worldToTile(hq.y);
    const r = applyCommand(w, 1, { k: 'place', defId: 'bivouac', tx: ctx, ty: cty,
      builder: w.entities.find((e: any) => e.owner === 1 && e.kind === EKind.Unit)!.id });
    console.log('place under walking HQ =>', JSON.stringify(r));
    const before = { x: hq.x, y: hq.y };
    applyCommand(w, 1, { k: 'relocate', bid: hq.id, x: hq.x - TILE * 10, y: hq.y });
    for (let i = 0; i < 600; i++) stepWorld(w, []);
    console.log('walk delta', hq.x - before.x, hq.y - before.y, 'mobility', hq.mobility);
    const a = applyCommand(w, 1, { k: 'anchor', bid: hq.id });
    console.log('anchor =>', JSON.stringify(a), 'teleport tiles',
      Math.hypot(hq.x - before.x, hq.y - before.y) / TILE);
  });
});

describe('RE-C: AI relocation deadlock', () => {
  it('check', () => {
    const w = wayfarer(4242, true); const hq = caravanOf(w); packAndWalk(w, hq);
    for (const e of w.entities) if (e.kind === EKind.Resource) e.alive = false;
    const ctx = worldToTile(hq.x), cty = worldToTile(hq.y);
    for (let y = cty - 12; y <= cty + 12; y++)
      for (let x = ctx - 12; x <= ctx + 12; x++) {
        if (!w.grid.inBounds(x, y)) continue;
        if (Math.abs(x - ctx) <= 1 && Math.abs(y - cty) <= 1) continue;
        w.grid.terrain[w.grid.idx(x, y)] = Terrain.Rock;
      }
    const ai = new AiController(1, 'veteran');
    for (let i = 0; i < 900; i++) stepWorld(w, [ai]);
    let noRoom = 0; for (const n of w.notices) if (n.text === 'No room to anchor') noRoom++;
    console.log('mobility', hq.mobility, 'order', hq.order.kind,
      'notice ring', w.notices.length, 'of which no-room', noRoom,
      'supplyCap', w.players[1].supplyCap);
    expect(hq.mobility).toBe('walking');
  });
});

describe('RE-D: 4x4 body through a 3-tile gap', () => {
  it('check', () => {
    const w = wayfarer(); const hq = caravanOf(w); packAndWalk(w, hq);
    const ctx = worldToTile(hq.x), cty = worldToTile(hq.y);
    for (let y = cty - 8; y <= cty + 8; y++)
      for (let x = ctx - 14; x <= ctx + 14; x++)
        if (w.grid.inBounds(x,y)) w.grid.terrain[w.grid.idx(x,y)] = Terrain.Plain;
    for (let y = cty - 8; y <= cty + 8; y++) {
      const x = ctx - 7;
      if (y >= cty - 1 && y <= cty + 1) continue;
      if (w.grid.inBounds(x, y)) w.grid.terrain[w.grid.idx(x,y)] = Terrain.Rock;
    }
    applyCommand(w, 1, { k: 'relocate', bid: hq.id, x: hq.x - TILE * 12, y: hq.y });
    let clipped = false;
    for (let i = 0; i < 900 && hq.mobility === 'walking'; i++) {
      stepWorld(w, []);
      // Does any tile of the 4x4 body overlap rock right now?
      const bx = worldToTile(hq.x) - 2, by = worldToTile(hq.y) - 2;
      for (let y = by; y < by + 4 && !clipped; y++)
        for (let x = bx; x < bx + 4; x++)
          if (w.grid.inBounds(x,y) && w.grid.terrain[w.grid.idx(x,y)] === Terrain.Rock) { clipped = true; break; }
    }
    console.log('body overlapped rock mid-walk:', clipped,
      '| ended at tile', worldToTile(hq.x), '(wall column', ctx - 7, ') mobility', hq.mobility);
  });
});
