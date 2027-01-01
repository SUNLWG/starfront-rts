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

describe('input delay that follows the connection', () => {
  /**
   * Two clients wired back to back, each changing its own delay on its own
   * schedule. Both must simulate the same commands on the same ticks, no tick
   * may deadlock, and no order may be lost.
   */
  it('stays in step when each side grows and shrinks its delay', () => {
    const a = new LockstepNet(1, [1, 2], 4);
    const b = new LockstepNet(2, [1, 2], 4);
    const logA: string[] = [];
    const logB: string[] = [];
    let ta = 0;
    let tb = 0;
    const step = (net: LockstepNet, other: LockstepNet, t: number, log: string[]): boolean => {
      const f = net.commit(t);
      if (f) other.receive(JSON.parse(JSON.stringify(f)));
      if (!net.canAdvance(t)) return false;
      for (const inp of net.drain(t)) for (const c of inp.cmds) log.push(`${t}:${inp.pid}:${JSON.stringify(c)}`);
      return true;
    };
    const delaysA: Record<number, number> = { 10: 9, 40: 3, 60: 12, 61: 5 };
    const delaysB: Record<number, number> = { 20: 7, 30: 2, 70: 15 };
    let issued = 0;
    for (let frame = 0; frame < 400 && (ta < 150 || tb < 150); frame++) {
      if (delaysA[ta] !== undefined) a.setBuffer(delaysA[ta]);
      if (delaysB[tb] !== undefined) b.setBuffer(delaysB[tb]);
      if (frame % 7 === 0) { a.submit({ k: 'stop', ids: [issued++] }); }
      if (frame % 11 === 0) { b.submit({ k: 'stop', ids: [1000 + issued++] }); }
      // B runs a little behind A, as a real remote client would.
      if (step(a, b, ta, logA)) ta++;
      if (frame % 3 !== 0 && step(b, a, tb, logB)) tb++;
    }
    expect(ta, 'A deadlocked').toBeGreaterThanOrEqual(100);
    expect(tb, 'B deadlocked').toBeGreaterThanOrEqual(100);
    const upTo = Math.min(ta, tb);
    const cut = (log: string[]) => log.filter((l) => +l.split(':')[0] < upTo);
    expect(cut(logA)).toEqual(cut(logB));
    expect(cut(logA).length, 'orders went missing').toBeGreaterThan(20);
  });

  it('seals every tick exactly once when the delay jumps', () => {
    const net = new LockstepNet(1, [1], 2);
    const sealed: number[] = [];
    const record = (f: ReturnType<LockstepNet['commit']>) => {
      if (!f) return;
      for (let t = f.from ?? f.tick; t <= f.tick; t++) sealed.push(t);
    };
    record(net.commit(0));
    net.setBuffer(8);
    record(net.commit(1));
    net.setBuffer(3);
    for (let t = 2; t < 12; t++) record(net.commit(t));
    const expected = Array.from({ length: 13 }, (_, i) => i + 2);
    expect(sealed).toEqual(expected);
  });
});
