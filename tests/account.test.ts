import { describe, expect, it } from 'vitest';
import { mergeSaves } from '../src/net/account';

const stats = (games: number, wins: number) => ({ games, wins, losses: games - wins, onlineGames: 0, onlineWins: 0 });

describe('account saves', () => {
  it('merges two devices without losing anything', () => {
    const phone = { campaign: ['c1', 'c2'], stats: stats(5, 3) };
    const laptop = { campaign: ['c2', 't1'], stats: stats(8, 2) };
    const m = mergeSaves(phone, laptop);
    expect(m.campaign).toEqual(['c1', 'c2', 't1']);
    expect(m.stats.games).toBe(8);
    expect(m.stats.wins).toBe(3);
  });

  it('is the same whichever side goes first', () => {
    const a = { campaign: ['x'], stats: stats(1, 1) };
    const b = { campaign: ['y'], stats: stats(4, 0) };
    expect(mergeSaves(a, b)).toEqual(mergeSaves(b, a));
  });
});

import { canPlayTogether } from '../src/version';

describe('version check', () => {
  it('lets patch releases play together but not minor ones', () => {
    expect(canPlayTogether('0.3.0', '0.3.1')).toBe(true);
    expect(canPlayTogether('0.2.0', '0.3.1')).toBe(false);
    expect(canPlayTogether(undefined, '0.3.1')).toBe(false);
  });
});
