/**
 * Plays every campaign mission headlessly and prints how each went.
 *
 *   npx tsx scripts/playtest.ts                 all missions, all stand-ins
 *   npx tsx scripts/playtest.ts concord         one faction's campaign
 *   npx tsx scripts/playtest.ts some-mission-id one mission
 */
import { CAMPAIGN } from '../src/sim/campaign';
import { playMission } from '../src/sim/playtest';

const filter = process.argv[2];
const missions = CAMPAIGN.filter((m) => !filter || m.faction === filter || m.id === filter);
const standIns = ['idle', 'cadet', 'veteran', 'warlord'] as const;

for (const m of missions) {
  const row = standIns.map((s) => {
    const r = playMission(m, s);
    const mm = `${Math.floor(r.seconds / 60)}:${String(r.seconds % 60).padStart(2, '0')}`;
    return `${s}=${r.result}@${mm}${r.result === 'won' ? '' : ` (${r.progress})`}`;
  });
  console.log(`${m.faction.padEnd(10)} ${m.id.padEnd(22)} ${row.join('  ')}`);
}
