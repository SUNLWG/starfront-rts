/**
 * Procedural faction music. Still no audio files: every note is synthesised.
 *
 * What keeps it from sounding like a machine loop:
 *  - Chord progressions instead of one static drone.
 *  - Melodies improvised from the faction's mode as a random walk with rests,
 *    so phrases breathe and never repeat exactly.
 *  - Humanised playing: every hit lands a few milliseconds early or late and
 *    at a slightly different strength.
 *  - Song structure: every 8 bars the arrangement thins out or builds up
 *    (intro, groove, full, breather), so parts enter and leave.
 *  - Physical timbres: Karplus-Strong plucked strings, inharmonic glass
 *    bells, pitch-swept kick drums, detuned warm pads.
 *  - One shared room reverb, so everything sits in the same space.
 *
 * Randomness here is Math.random on purpose: music is not part of the
 * lockstep simulation, and it should differ between plays.
 */

import type { FactionId } from '../sim/types';

const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const chance = (p: number): boolean => Math.random() < p;

/** 0 = breather, 1 = sparse, 2 = groove, 3 = full. */
type Level = 0 | 1 | 2 | 3;

interface Chord {
  /** Bass root, MIDI. */
  root: number;
  /** Pad voicing, MIDI. */
  pad: number[];
}

interface Song {
  bpm: number;
  /** Steps per bar (eighths for 4/4 = 8, for 6/8 = 12; sixteenths = 16). */
  steps: number;
  /** Seconds per step. */
  stepSec: number;
  chords: Chord[];
  /** Melody scale, MIDI, low to high. */
  scale: number[];
  play(m: MusicEngine, t: number, step: number, bar: number, chord: Chord, level: Level): void;
}

export class MusicEngine {
  readonly ctx: AudioContext;
  private readonly bus: GainNode;
  private readonly reverbSend: GainNode;
  private readonly echoSend: GainNode;
  private readonly song: Song;
  private nextStep = 0;
  private step = 0;
  private bar = 0;
  private level: Level = 1;
  /** Current position of the improvised melody, an index into song.scale. */
  melodyAt = 4;
  private plucks = new Map<number, AudioBuffer>();
  private noise: AudioBuffer;
  private interval: ReturnType<typeof setInterval> | null = null;

  constructor(ctx: AudioContext, out: AudioNode, faction: FactionId) {
    this.ctx = ctx;
    this.song = SONGS[faction] ?? SONGS.tessellate;
    this.noise = makeNoise(ctx);

    // Dry bus with a gentle top-end roll-off, so nothing sounds digital-harsh.
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 7000;
    tone.Q.value = 0.4;
    tone.connect(out);
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.9;
    this.bus.connect(tone);

    // Room reverb shared by every voice.
    const verb = ctx.createConvolver();
    verb.buffer = makeImpulse(ctx, 3.2);
    const verbOut = ctx.createGain();
    verbOut.gain.value = 0.42;
    verb.connect(verbOut).connect(tone);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 1;
    this.reverbSend.connect(verb);

    // Dotted-eighth echo for bells and plucks, darkened on every repeat.
    const delay = ctx.createDelay(2);
    delay.delayTime.value = (60 / this.song.bpm) * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = 2400;
    delay.connect(dark).connect(fb).connect(delay);
    const echoOut = ctx.createGain();
    echoOut.gain.value = 0.5;
    dark.connect(echoOut);
    echoOut.connect(this.bus);
    echoOut.connect(this.reverbSend);
    this.echoSend = ctx.createGain();
    this.echoSend.connect(delay);
  }

  start(): void {
    if (this.interval !== null) return;
    this.nextStep = this.ctx.currentTime + 0.1;
    this.schedule();
    this.interval = setInterval(() => this.schedule(), 100);
  }

  stop(): void {
    if (this.interval !== null) clearInterval(this.interval);
    this.interval = null;
  }

  private schedule(): void {
    const now = this.ctx.currentTime;
    // A throttled background tab can fall behind; skip ahead, don't burst.
    if (this.nextStep < now) this.nextStep = now + 0.05;
    const song = this.song;
    while (this.nextStep < now + 0.35) {
      const s = this.step % song.steps;
      if (s === 0) this.onBar();
      const chord = song.chords[this.bar % song.chords.length];
      song.play(this, this.nextStep, s, this.bar, chord, this.level);
      this.nextStep += song.stepSec;
      this.step++;
      if (this.step % song.steps === 0) this.bar++;
    }
  }

  /** Every 8 bars the arrangement moves to a new section. */
  private onBar(): void {
    if (this.bar === 0) {
      this.level = 1;
      return;
    }
    if (this.bar % 8 !== 0) return;
    const from = this.level;
    const options: Level[][] = [
      [1, 1, 2], // after a breather: come back in gently
      [2, 2, 3],
      [3, 3, 1, 2],
      [2, 2, 0, 1],
    ];
    const pool = options[from];
    this.level = pool[Math.floor(Math.random() * pool.length)];
  }

  // ---------------------------------------------------------------------------
  // Humanising helpers
  // ---------------------------------------------------------------------------

  /** Timing wobble: a few milliseconds either side of the grid. */
  jit(t: number, ms = 7): number {
    return t + rand(-ms, ms) / 1000;
  }

  /** Next melody note: mostly stepwise, sometimes a leap, pulled to the middle. */
  walk(): number {
    const sc = this.song.scale;
    const r = Math.random();
    let d = r < 0.35 ? -1 : r < 0.7 ? 1 : r < 0.82 ? -2 : r < 0.94 ? 2 : 0;
    const mid = sc.length / 2;
    if (this.melodyAt > mid + 3) d = -Math.abs(d || 1);
    if (this.melodyAt < mid - 3) d = Math.abs(d || 1);
    this.melodyAt = Math.max(0, Math.min(sc.length - 1, this.melodyAt + d));
    return sc[this.melodyAt];
  }

  // ---------------------------------------------------------------------------
  // Instruments
  // ---------------------------------------------------------------------------

  private out(node: AudioNode, verb: number, pan = 0, echo = 0): void {
    let n = node;
    if (pan !== 0) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      node.connect(p);
      n = p;
    }
    n.connect(this.bus);
    if (verb > 0) {
      const s = this.ctx.createGain();
      s.gain.value = verb;
      n.connect(s).connect(this.reverbSend);
    }
    if (echo > 0) {
      const s = this.ctx.createGain();
      s.gain.value = echo;
      n.connect(s).connect(this.echoSend);
    }
  }

  /** Warm pad: two detuned voices per note through a soft filter, slow swell. */
  pad(t: number, notes: number[], dur: number, gain: number, bright = 900): void {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(bright * 0.6, t);
    lp.frequency.linearRampToValueAtTime(bright, t + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(bright * 0.7, t + dur);
    lp.Q.value = 0.3;
    const g = ctx.createGain();
    const atk = Math.min(1.6, dur * 0.3);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + atk);
    g.gain.setValueAtTime(gain, t + dur - atk);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.6);
    lp.connect(g);
    this.out(g, 0.7);
    notes.forEach((m, i) => {
      for (const cents of [-7, 6]) {
        const o = ctx.createOscillator();
        o.type = i === 0 ? 'triangle' : 'sawtooth';
        o.frequency.value = midiHz(m);
        o.detune.value = cents + rand(-2, 2);
        const v = ctx.createGain();
        v.gain.value = i === 0 ? 0.5 : 0.22;
        o.connect(v).connect(lp);
        o.start(t);
        o.stop(t + dur + 0.7);
      }
    });
  }

  /** Round bass: triangle plus a sine an octave down, plucky envelope. */
  bass(t: number, m: number, dur: number, gain: number): void {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.015);
    g.gain.exponentialRampToValueAtTime(gain * 0.5, t + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g);
    this.out(g, 0.12);
    for (const [type, mult, lvl] of [['triangle', 1, 0.7], ['sine', 0.5, 0.6]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = midiHz(m) * mult;
      const v = ctx.createGain();
      v.gain.value = lvl;
      o.connect(v).connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  /** Plucked string (Karplus-Strong), like a muted guitar or oud. */
  pluck(t: number, m: number, gain: number, pan = 0, echo = 0.25): void {
    const ctx = this.ctx;
    const buf = this.pluckBuffer(m);
    const src = ctx.createBufferSource();
    src.buffer = buf.buffer;
    src.playbackRate.value = buf.rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    this.out(g, 0.35, pan, echo);
    src.start(t);
  }

  private pluckBuffer(m: number): { buffer: AudioBuffer; rate: number } {
    const sr = this.ctx.sampleRate;
    const exact = sr / midiHz(m);
    // Averaging y[i-n] and y[i-n-1] gives a loop of n + 0.5 samples.
    const n = Math.max(2, Math.round(exact - 0.5));
    let buffer = this.plucks.get(m);
    if (!buffer) {
      const len = Math.floor(sr * 2.2);
      buffer = this.ctx.createBuffer(1, len, sr);
      const d = buffer.getChannelData(0);
      // Soft excitation: low-passed noise, like a thumb rather than a pick.
      let prev = 0;
      for (let i = 0; i < n; i++) {
        const x = Math.random() * 2 - 1;
        prev = prev * 0.5 + x * 0.5;
        d[i] = prev;
      }
      const decay = m < 55 ? 0.997 : 0.994;
      d[n] = d[0] * decay;
      for (let i = n + 1; i < len; i++) d[i] = decay * 0.5 * (d[i - n] + d[i - n - 1]);
      this.plucks.set(m, buffer);
    }
    return { buffer, rate: (n + 0.5) / exact };
  }

  /** Glass bell: a sine plus an inharmonic partial, long ring. */
  bell(t: number, m: number, gain: number, pan = 0): void {
    const ctx = this.ctx;
    const g = ctx.createGain();
    this.out(g, 0.6, pan, 0.45);
    const f = midiHz(m);
    for (const [mult, lvl, dec] of [[1, 1, 2.4], [2.76, 0.35, 0.9], [5.4, 0.12, 0.35]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * mult;
      const v = ctx.createGain();
      v.gain.setValueAtTime(0.0001, t);
      v.gain.linearRampToValueAtTime(gain * lvl, t + 0.006);
      v.gain.exponentialRampToValueAtTime(0.0001, t + dec);
      o.connect(v).connect(g);
      o.start(t);
      o.stop(t + dec + 0.05);
    }
  }

  /** Kick: a sine whose pitch drops fast, the way a drum head does. */
  kick(t: number, gain: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(115, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    o.connect(g);
    this.out(g, 0.08);
    o.start(t);
    o.stop(t + 0.45);
  }

  /** Snare: a short tonal body plus filtered noise. */
  snare(t: number, gain: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(210, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(gain * 0.6, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(og);
    this.out(og, 0.3);
    o.start(t);
    o.stop(t + 0.12);
    this.noiseHit(t, 'bandpass', 1900, 0.18, gain, 0.35, 0.8);
  }

  /** Hi-hat or shaker. */
  hat(t: number, gain: number, dur = 0.05, pan = 0.25): void {
    this.noiseHit(t, 'highpass', 7000, dur, gain, 0.12, 0.7, pan);
  }

  /** Hand drum: pitched skin with a slap of noise; `high` for the rim. */
  handDrum(t: number, gain: number, high: boolean, pan = 0): void {
    const ctx = this.ctx;
    const f = high ? rand(330, 360) : rand(150, 165);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(f * 1.25, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.03);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (high ? 0.12 : 0.32));
    o.connect(g);
    this.out(g, 0.25, pan);
    o.start(t);
    o.stop(t + 0.35);
    this.noiseHit(t, 'bandpass', high ? 3200 : 1200, 0.03, gain * 0.5, 0.2, 1.2, pan);
  }

  private noiseHit(
    t: number,
    type: BiquadFilterType,
    freq: number,
    dur: number,
    gain: number,
    verb: number,
    q: number,
    pan = 0,
  ): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq * rand(0.94, 1.06);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g);
    this.out(g, verb, pan);
    src.start(t, rand(0, 0.8), dur + 0.02);
  }
}

// -----------------------------------------------------------------------------
// The three songs
// -----------------------------------------------------------------------------

const v = (base: number, spread = 0.2): number => base * rand(1 - spread, 1 + spread * 0.5);

/**
 * Concord: a steady field march in A minor, i–VI–III–VII. Drums carry it; a
 * low pad and walking bass hold the harmony; a plucked line joins when it
 * builds.
 */
const CONCORD: Song = {
  bpm: 100,
  steps: 8,
  stepSec: 60 / 100 / 2,
  chords: [
    { root: 45, pad: [57, 60, 64] }, // Am
    { root: 41, pad: [57, 60, 65] }, // F
    { root: 48, pad: [55, 60, 64] }, // C
    { root: 43, pad: [55, 59, 62] }, // G
  ],
  scale: [57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76],
  play(m, t, s, bar, chord, level) {
    const bar4 = 8 * CONCORD.stepSec;
    if (s === 0) m.pad(t, chord.pad, bar4, level === 0 ? 0.05 : 0.04, level >= 3 ? 1300 : 850);
    if (level === 0) {
      if (s === 0) m.bass(t, chord.root, bar4 * 0.9, 0.12);
      return;
    }
    // Bass: root on 1 and 3, a passing note into the next bar now and then.
    if (s === 0 || s === 4) m.bass(m.jit(t, 4), chord.root, CONCORD.stepSec * 3.5, v(0.2, 0.1));
    if (s === 7 && level >= 2 && chance(0.4)) m.bass(m.jit(t, 4), chord.root + 7, CONCORD.stepSec * 0.9, v(0.12));
    // Drums.
    if (s === 0 || (s === 4 && level >= 2)) m.kick(m.jit(t, 3), v(0.5, 0.1));
    if (s === 3 && level >= 3 && chance(0.3)) m.kick(m.jit(t, 3), v(0.28));
    if ((s === 2 || s === 6) && level >= 2) m.snare(m.jit(t, 5), v(0.22));
    if (level >= 2) {
      const accent = s % 2 === 0 ? 1 : 0.55;
      if (!(s === 7 && chance(0.3))) m.hat(m.jit(t, 6), v(0.05 * accent));
    } else if (s % 2 === 0) {
      m.hat(m.jit(t, 6), v(0.03));
    }
    // A plucked line in the fuller sections, with gaps for phrasing.
    if (level >= 3 && s % 2 === 0 && bar % 4 !== 3 && chance(0.55)) {
      m.pluck(m.jit(t, 8), m.walk(), v(0.28), rand(-0.3, 0.3), 0.2);
    }
  },
};

/**
 * Tessellate: slow, floating, in D minor pentatonic. Long pads drift through
 * Dm–Bb–F–C; glass bells fall like crystals growing, sparse at first and
 * thicker as the section builds. A soft pulse appears only in full sections.
 */
const TESSELLATE: Song = {
  bpm: 66,
  steps: 8,
  stepSec: 60 / 66 / 2,
  chords: [
    { root: 38, pad: [50, 57, 64, 65] }, // Dm(add9)
    { root: 34, pad: [50, 53, 57, 58] }, // Bbmaj7
    { root: 41, pad: [48, 53, 57, 60] }, // F
    { root: 36, pad: [48, 52, 55, 62] }, // Cadd9
  ],
  scale: [62, 65, 67, 69, 72, 74, 77, 79, 81, 84, 86],
  play(m, t, s, _bar, chord, level) {
    const barLen = 8 * TESSELLATE.stepSec;
    if (s === 0) {
      m.pad(t, chord.pad, barLen * 1.05, 0.042, 700 + level * 150);
      if (level >= 1) m.bass(t, chord.root, barLen * 0.95, 0.13);
    }
    const p = [0.12, 0.22, 0.32, 0.42][level];
    if (chance(p)) m.bell(m.jit(t, 12), m.walk(), v(0.07), rand(-0.6, 0.6));
    if (level >= 3) {
      if (s === 0 || s === 4) m.kick(m.jit(t, 3), v(0.22, 0.1));
      if (s % 2 === 1) m.hat(m.jit(t, 8), v(0.022), 0.08, rand(-0.5, 0.5));
    }
  },
};

/**
 * Wayfarers: a loping 6/8 caravan in D Dorian, i–VII–IV–i. Hand drums with
 * ghost notes, an oud-like plucked melody that phrases in two-bar sentences,
 * and an open drone underneath.
 */
const WAYFARER: Song = {
  bpm: 94,
  steps: 12,
  stepSec: 60 / 94 / 2,
  chords: [
    { root: 38, pad: [50, 57, 62] }, // Dm
    { root: 36, pad: [48, 55, 64] }, // C
    { root: 43, pad: [50, 55, 59] }, // G
    { root: 38, pad: [50, 57, 65] }, // Dm
  ],
  scale: [57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74],
  play(m, t, s, bar, chord, level) {
    const barLen = 12 * WAYFARER.stepSec;
    if (s === 0) {
      m.pad(t, chord.pad, barLen, 0.035, 750);
      m.bass(t, chord.root, barLen * 0.6, level === 0 ? 0.1 : 0.16);
    }
    if (level === 0) {
      if (s % 6 === 0 && chance(0.5)) m.pluck(m.jit(t, 10), m.walk(), v(0.22), rand(-0.4, 0.4), 0.35);
      return;
    }
    // Drums: low skins on the dotted beats, rim taps between, ghost notes.
    if (s === 0 || s === 6) m.handDrum(m.jit(t, 5), v(0.32, 0.1), false, -0.15);
    if (s === 9 && level >= 2 && chance(0.6)) m.handDrum(m.jit(t, 5), v(0.18), false, -0.15);
    if ((s === 3 || s === 9) && level >= 1) m.handDrum(m.jit(t, 6), v(0.14), true, 0.2);
    if (level >= 2 && s % 3 !== 0 && chance(0.45)) m.handDrum(m.jit(t, 8), v(0.05, 0.4), true, 0.3);
    if (level >= 3 && s % 2 === 0) m.hat(m.jit(t, 9), v(0.025), 0.07, 0.45);
    // Melody: two-bar sentences, resting at the end of each.
    const resting = bar % 2 === 1 && s >= 6;
    if (!resting && s % 3 === 0 && chance(level >= 2 ? 0.75 : 0.5)) {
      m.pluck(m.jit(t, 9), m.walk(), v(0.3), rand(-0.25, 0.25));
      // A quick grace note before the beat, as a player would ornament.
      if (level >= 3 && chance(0.2)) m.pluck(m.jit(t + WAYFARER.stepSec, 6), m.walk(), v(0.16), 0);
    }
  },
};

const SONGS: Record<string, Song> = {
  concord: CONCORD,
  tessellate: TESSELLATE,
  wayfarer: WAYFARER,
};

function makeNoise(ctx: AudioContext): AudioBuffer {
  const len = ctx.sampleRate;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.6;
  return buf;
}

/** A stereo room tail: decaying noise that also darkens as it fades. */
function makeImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      const x = Math.random() * 2 - 1;
      // The smoothing grows with time, so high frequencies die first.
      const a = 0.15 + k * 0.8;
      lp = lp * a + x * (1 - a);
      d[i] = lp * Math.pow(1 - k, 2.6) * (i < 200 ? i / 200 : 1);
    }
  }
  return buf;
}
