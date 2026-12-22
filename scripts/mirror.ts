import { createMatch } from '../src/sim/mapgen';
import { stepWorld } from '../src/sim/step';
import { AiController } from '../src/sim/ai';
for (const f of ['concord', 'tessellate', 'wayfarer'] as const) {
  const wins = { 1: 0, 2: 0, 0: 0 } as Record<number, number>;
  for (let seed = 1; seed <= 8; seed++) {
    const w = createMatch({ seed: 500 + seed, players: [
      { id: 1, faction: f, team: 1, isAI: true }, { id: 2, faction: f, team: 2, isAI: true }] });
    const ais = [new AiController(1, 'veteran'), new AiController(2, 'veteran')];
    while (!w.winner && w.tick < 30 * 60 * 20) stepWorld(w, ais);
    wins[w.winner]++;
  }
  console.log(f, 'mirror P1 wins', wins[1], 'P2 wins', wins[2], 'timeouts', wins[0]);
}
