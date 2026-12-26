// Veteran-vs-veteran cross-faction balance sample.
// Usage: npx tsx scripts/balance.ts [shard] [shards] [seeds]
import { createMatch } from '../src/sim/mapgen';
import { stepWorld } from '../src/sim/step';
import { AiController } from '../src/sim/ai';
import type { FactionId } from '../src/sim/types';

const shard = Number(process.argv[2] ?? 0);
const shards = Number(process.argv[3] ?? 1);
const seeds = Number(process.argv[4] ?? 3);
const F: FactionId[] = ['concord', 'tessellate', 'wayfarer'];
const MAPS = ['ashfall', 'canyon', 'archipelago', 'fortress', 'crater', 'glacier', 'highlands'] as const;
const jobs: Array<[FactionId, FactionId, (typeof MAPS)[number], number]> = [];
const only = process.env.ONLY as FactionId | undefined;
for (const a of F) for (const b of F) for (const m of MAPS) for (let s = 0; s < seeds; s++) {
  if (only && (a === b || (a !== only && b !== only))) continue;
  jobs.push([a, b, m, 9100 + s * 37]);
}
jobs.forEach(([a, b, mapType, seed], i) => {
  if (i % shards !== shard) return;
  const w = createMatch({ seed, mapType, players: [
    { id: 1, faction: a, team: 1, isAI: true }, { id: 2, faction: b, team: 2, isAI: true }] } as any);
  const ais = [new AiController(1, 'veteran'), new AiController(2, 'veteran')];
  while (!w.winner && w.tick < 30 * 60 * 20) stepWorld(w, ais);
  console.log(JSON.stringify({ a, b, mapType, seed, winner: w.winner, min: +(w.tick / 1800).toFixed(1) }));
});
