import { AiController } from './ai';
import type { AiDifficulty } from './ai';
import { applyMissionTiming, evaluateObjective, missionToConfig, prepareMissionWorld } from './campaign';
import type { Mission } from './campaign';
import { createMatch } from './mapgen';
import { activeSlots, toPlayerSetups } from './match';
import { stepWorld } from './step';
import { TICK_RATE } from './types';

export interface PlaytestResult {
  mission: string;
  stand_in: AiDifficulty | 'idle';
  result: 'won' | 'lost' | 'timeout';
  seconds: number;
  progress: string;
}

/**
 * Plays a mission headlessly with an AI standing in for the player, judged by
 * the same rules the live game uses. A stand-in of 'idle' does nothing at all,
 * which is how a mission that wins itself is caught.
 */
export function playMission(
  m: Mission,
  standIn: AiDifficulty | 'idle',
  maxMinutes = 25,
): PlaytestResult {
  const cfg = missionToConfig(m);
  const w = createMatch({ seed: cfg.seed, players: toPlayerSetups(cfg), mapType: cfg.mapType });
  prepareMissionWorld(w, m, 1);
  const ais = activeSlots(cfg)
    .filter((s) => s.kind === 'ai')
    .map((s) => new AiController(s.id, s.aiDifficulty));
  applyMissionTiming(ais, m, w, 1);
  if (standIn !== 'idle') ais.push(new AiController(1, standIn));

  const limit = maxMinutes * 60 * TICK_RATE;
  let progress = '';
  const memory = {};
  while (w.tick < limit) {
    stepWorld(w, ais);
    if (w.tick % 15 !== 0) continue;
    if (w.players[1].defeated) return done('lost');
    const s = evaluateObjective(w, 1, m.objective, w.tick, memory);
    progress = s.progress;
    if (s.complete) return done('won');
  }
  return done('timeout');

  function done(result: PlaytestResult['result']): PlaytestResult {
    return { mission: m.id, stand_in: standIn, result, seconds: Math.round(w.tick / TICK_RATE), progress };
  }
}
