import { describe, expect, it } from 'vitest';
import { LockstepNet } from '../src/net/lockstep';

describe('commands issued during a stall', () => {
  it('are not silently dropped', () => {
    const net = new LockstepNet(1, [1, 2], 4);
    const mine: unknown[] = [];

    /** One pass of the real game loop: seal, then advance if allowed. */
    const pump = (t: number): boolean => {
      net.commit(t);
      if (!net.canAdvance(t)) return false;
      for (const f of net.drain(t)) if (f.pid === 1) mine.push(...f.cmds);
      return true;
    };

    let tick = 0;
    for (; tick < 4; tick++) expect(pump(tick)).toBe(true);

    // Tick 4: player 2 has not reported, so this client stalls.
    expect(pump(4), 'should be waiting on player 2').toBe(false);

    // While stalled, the player clicks something — and the loop keeps
    // retrying the same tick every animation frame.
    net.submit({ k: 'stop', ids: [42] });
    for (let retry = 0; retry < 30; retry++) expect(pump(4)).toBe(false);

    // Player 2 catches up and the match resumes.
    for (let t = 4; t <= 20; t++) net.receive({ tick: t, pid: 2, cmds: [] });
    for (tick = 4; tick <= 16; tick++) pump(tick);

    expect(mine, 'the click made during the stall vanished').toContainEqual({
      k: 'stop',
      ids: [42],
    });
  });

  it('does not re-send a tick it already sealed', () => {
    const net = new LockstepNet(1, [1, 2], 4);
    expect(net.commit(0)).not.toBeNull();
    expect(net.commit(0), 'a retried tick must not produce a second frame').toBeNull();
    expect(net.commit(1)).not.toBeNull();
  });
});

describe('frame bookkeeping', () => {
  it('does not accumulate frames over a long match', () => {
    const net = new LockstepNet(1, [1, 2], 4);
    for (let t = 0; t < 5000; t++) {
      net.commit(t);
      net.receive({ tick: t, pid: 2, cmds: [] });
      if (net.canAdvance(t)) net.drain(t);
    }
    // Only the in-flight buffer should ever be held. A leak here would grow
    // without bound across a long match.
    expect(net.bufferedTicks).toBeLessThanOrEqual(4 + 2);
  });

  it('discards a frame for a tick that has already been simulated', () => {
    const net = new LockstepNet(1, [1, 2], 0);
    net.commit(0);
    net.receive({ tick: 0, pid: 2, cmds: [] });
    expect(net.canAdvance(0)).toBe(true);
    net.drain(0);

    // A late duplicate for tick 0 arrives after it was simulated. It must be
    // discarded: the tick is gone, and keeping it would leak a map entry for
    // every late or duplicated frame for the rest of the match.
    net.receive({ tick: 0, pid: 2, cmds: [{ k: 'stop', ids: [1] }] });
    expect(net.drain(0), 'a late frame resurrected a simulated tick').toEqual([]);
    expect(net.bufferedTicks, 'late frame leaked a map entry').toBe(0);
  });
});
