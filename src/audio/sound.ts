/**
 * Procedural audio. Every sound is synthesised at runtime from noise and
 * oscillators — the game ships no audio files, so this stays in keeping with
 * the rest of the project (no assets, everything generated).
 *
 * Browsers refuse to start an AudioContext before a user gesture, so
 * `unlock()` is called from the first click or keypress.
 *
 * Music: faction ambient loops are scheduled via a 100 ms interval that
 * always looks 300 ms ahead. Concord = industrial percussion + bass drone.
 * Tessellate = crystalline pads + arpeggiated overtones.
 */

import type { FactionId } from '../sim/types';

export type SoundId =
  | 'shoot'
  | 'shootHeavy'
  | 'melee'
  | 'explode'
  | 'explodeBig'
  | 'collapse'
  | 'buildDone'
  | 'unitDone'
  | 'select'
  | 'place'
  | 'denied'
  | 'alert';

interface Voice {
  /** Minimum ticks between two plays, so 40 rifles don't stack into mush. */
  minGapMs: number;
  gain: number;
}

const VOICES: Record<SoundId, Voice> = {
  shoot: { minGapMs: 45, gain: 0.1 },
  shootHeavy: { minGapMs: 90, gain: 0.17 },
  melee: { minGapMs: 70, gain: 0.12 },
  explode: { minGapMs: 70, gain: 0.2 },
  explodeBig: { minGapMs: 120, gain: 0.3 },
  collapse: { minGapMs: 160, gain: 0.32 },
  buildDone: { minGapMs: 120, gain: 0.26 },
  unitDone: { minGapMs: 90, gain: 0.16 },
  select: { minGapMs: 40, gain: 0.12 },
  place: { minGapMs: 80, gain: 0.2 },
  denied: { minGapMs: 160, gain: 0.16 },
  alert: { minGapMs: 2500, gain: 0.3 },
};

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastPlayed = new Map<SoundId, number>();
  private muted = false;

  // Music state
  private musicGain: GainNode | null = null;
  private musicInterval: ReturnType<typeof setInterval> | null = null;
  private musicBeat = 0;
  private musicFaction: FactionId | null = null;
  /** Nodes kept alive for cleanup. */
  private musicOscillators: Array<OscillatorNode | AudioBufferSourceNode> = [];

  get isMuted(): boolean {
    return this.muted;
  }

  /** Must be called from inside a user-gesture handler. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    type WithWebkit = typeof globalThis & { webkitAudioContext?: typeof AudioContext };
    const Ctor = window.AudioContext ?? (globalThis as WithWebkit).webkitAudioContext;
    if (!Ctor) return;

    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }

    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(this.ctx.destination);
    this.noise = this.makeNoiseBuffer(this.ctx);
    // If startMusic was called before unlock, start it now.
    this.tryStartMusic();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    const ctx = this.ctx;
    if (this.master && ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.85, ctx.currentTime, 0.02);
    }
    if (this.musicGain && ctx) {
      this.musicGain.gain.setTargetAtTime(muted ? 0 : 0.55, ctx.currentTime, 0.05);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** One second of white noise, reused as the source for every percussive hit. */
  private makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Deterministic fill so the texture is identical every run.
    let s = 0x2f6e2b1;
    for (let i = 0; i < len; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      data[i] = (s / 2147483648 - 1) * 0.6;
    }
    return buf;
  }

  play(id: SoundId): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.muted) return;
    if (ctx.state === 'suspended') return;

    const voice = VOICES[id];
    const now = performance.now();
    const last = this.lastPlayed.get(id) ?? -Infinity;
    if (now - last < voice.minGapMs) return;
    this.lastPlayed.set(id, now);

    const t = ctx.currentTime;
    switch (id) {
      case 'shoot':
        this.burst(t, { dur: 0.08, freq: 1900, q: 1.4, gain: voice.gain, type: 'bandpass' });
        break;
      case 'shootHeavy':
        this.burst(t, { dur: 0.16, freq: 820, q: 1.0, gain: voice.gain, type: 'bandpass' });
        this.tone(t, { from: 260, to: 90, dur: 0.14, gain: voice.gain * 0.5, type: 'square' });
        break;
      case 'melee':
        this.burst(t, { dur: 0.1, freq: 420, q: 0.8, gain: voice.gain, type: 'lowpass' });
        break;
      case 'explode':
        this.burst(t, { dur: 0.34, freq: 760, q: 0.6, gain: voice.gain, type: 'lowpass', sweepTo: 120 });
        break;
      case 'explodeBig':
        this.burst(t, { dur: 0.6, freq: 620, q: 0.5, gain: voice.gain, type: 'lowpass', sweepTo: 70 });
        this.tone(t, { from: 120, to: 38, dur: 0.5, gain: voice.gain * 0.5, type: 'sine' });
        break;
      case 'collapse':
        this.burst(t, { dur: 0.85, freq: 420, q: 0.4, gain: voice.gain, type: 'lowpass', sweepTo: 55 });
        this.tone(t, { from: 90, to: 30, dur: 0.75, gain: voice.gain * 0.45, type: 'sine' });
        break;
      case 'buildDone':
        // Rising two-tone chime: something finished and is ready.
        this.tone(t, { from: 520, to: 520, dur: 0.14, gain: voice.gain, type: 'triangle' });
        this.tone(t + 0.12, { from: 784, to: 784, dur: 0.22, gain: voice.gain, type: 'triangle' });
        break;
      case 'unitDone':
        this.tone(t, { from: 660, to: 880, dur: 0.1, gain: voice.gain, type: 'triangle' });
        break;
      case 'select':
        this.tone(t, { from: 1100, to: 1400, dur: 0.05, gain: voice.gain, type: 'sine' });
        break;
      case 'place':
        this.burst(t, { dur: 0.14, freq: 300, q: 0.7, gain: voice.gain, type: 'lowpass' });
        this.tone(t, { from: 420, to: 240, dur: 0.12, gain: voice.gain * 0.5, type: 'triangle' });
        break;
      case 'denied':
        this.tone(t, { from: 200, to: 150, dur: 0.16, gain: voice.gain, type: 'square' });
        break;
      case 'alert':
        // Falling two-tone klaxon, deliberately distinct from everything else.
        this.tone(t, { from: 880, to: 880, dur: 0.18, gain: voice.gain, type: 'sawtooth' });
        this.tone(t + 0.2, { from: 620, to: 620, dur: 0.28, gain: voice.gain, type: 'sawtooth' });
        break;
    }
  }

  /** Filtered noise burst with an exponential decay. */
  private burst(
    when: number,
    o: { dur: number; freq: number; q: number; gain: number; type: BiquadFilterType; sweepTo?: number },
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || !this.noise) return;

    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 1;
    // Start at a varying offset so repeats don't sound like a loop.
    const offset = (when * 7.3) % 0.9;

    const filter = ctx.createBiquadFilter();
    filter.type = o.type;
    filter.frequency.setValueAtTime(o.freq, when);
    filter.Q.value = o.q;
    if (o.sweepTo !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(30, o.sweepTo), when + o.dur);
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(o.gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + o.dur);

    src.connect(filter).connect(g).connect(master);
    src.start(when, offset, o.dur + 0.02);
    src.stop(when + o.dur + 0.03);
  }

  /** Simple oscillator blip, optionally gliding between two pitches. */
  private tone(
    when: number,
    o: { from: number; to: number; dur: number; gain: number; type: OscillatorType },
  ): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.from, when);
    if (o.to !== o.from) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), when + o.dur);
    }

    const g = ctx.createGain();
    // Tiny attack avoids the click a hard gate produces.
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(o.gain, when + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, when + o.dur);

    osc.connect(g).connect(master);
    osc.start(when);
    osc.stop(when + o.dur + 0.03);
  }

  // -------------------------------------------------------------------------
  // Faction ambient music
  // -------------------------------------------------------------------------

  /**
   * Start the faction ambient loop. Safe to call before `unlock()` — it
   * queues and starts as soon as the context is live.
   */
  startMusic(faction: FactionId): void {
    this.musicFaction = faction;
    this.tryStartMusic();
  }

  private tryStartMusic(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.musicInterval !== null || !this.musicFaction) return;

    // Bus with a slow fade-in.
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(0, ctx.currentTime);
    mg.gain.linearRampToValueAtTime(this.muted ? 0 : 0.55, ctx.currentTime + 4);
    mg.connect(master);
    this.musicGain = mg;

    // Kick off the first batch immediately.
    this.musicBeat = 0;
    this.scheduleMusicBeats(ctx.currentTime);

    // Keep scheduling 100 ms ahead.
    this.musicInterval = setInterval(() => {
      const c = this.ctx;
      if (c) this.scheduleMusicBeats(c.currentTime);
    }, 100);
  }

  stopMusic(fadeSec = 2): void {
    if (this.musicInterval !== null) {
      clearInterval(this.musicInterval);
      this.musicInterval = null;
    }
    const ctx = this.ctx;
    const mg = this.musicGain;
    if (ctx && mg) {
      mg.gain.setTargetAtTime(0, ctx.currentTime, fadeSec * 0.4);
    }
    // Stop drone oscillators gracefully after fade.
    setTimeout(() => {
      for (const n of this.musicOscillators) {
        try { n.stop(); } catch { /* already stopped */ }
      }
      this.musicOscillators = [];
      this.musicGain = null;
    }, (fadeSec + 0.5) * 1000);
    this.musicFaction = null;
  }

  /**
   * Schedules all beats that fall within the next 300 ms of `now`.
   * Called every 100 ms so there is always at least 200 ms of lookahead.
   */
  private scheduleMusicBeats(now: number): void {
    const lookahead = now + 0.3;
    switch (this.musicFaction) {
      case 'concord':
        this.scheduleConcord(now, lookahead);
        break;
      case 'wayfarer':
        this.scheduleWayfarer(now, lookahead);
        break;
      default:
        this.scheduleTessellate(now, lookahead);
        break;
    }
  }

  // ---- Concord: industrial percussion + bass drone -------------------------
  // 115 BPM — beat = 0.5217 s. Pattern repeats every 2 beats.

  private concordNextBeat = 0;

  private scheduleConcord(now: number, lookahead: number): void {
    const ctx = this.ctx;
    const mg = this.musicGain;
    if (!ctx || !mg) return;

    const BPM = 115;
    const BEAT = 60 / BPM;
    const EIGHTH = BEAT / 2;

    if (this.concordNextBeat < now) this.concordNextBeat = now;

    while (this.concordNextBeat < lookahead) {
      const t = this.concordNextBeat;
      const beat = this.musicBeat % 8; // 8 eighth-notes per bar

      // Bass drone (sustained, restart every bar)
      if (beat === 0) {
        this.droneNote(ctx, mg, t, 55, 'sawtooth', BEAT * 8 * 0.98, 0.09, 220);
      }

      // Kick on 8th-notes 0 and 4 (beats 1 and 3)
      if (beat === 0 || beat === 4) {
        this.drumHit(ctx, mg, t, 95, 0.0001, 0.38, 'lowpass', 0.21);
      }

      // Snare on 8th-notes 2 and 6 (beats 2 and 4)
      if (beat === 2 || beat === 6) {
        this.drumHit(ctx, mg, t, 1800, 220, 0.18, 'bandpass', 0.14);
      }

      // Hi-hat every eighth note (subtle)
      this.drumHit(ctx, mg, t, 6000, 5000, 0.07, 'highpass', 0.055);

      // Metallic accent on the off-beat (8th 1, 3, 5, 7) occasionally
      if ((beat === 1 || beat === 5) && this.musicBeat % 16 < 4) {
        this.drumHit(ctx, mg, t, 3400, 2800, 0.09, 'bandpass', 0.09);
      }

      this.concordNextBeat += EIGHTH;
      this.musicBeat++;
    }
  }

  // ---- Tessellate: crystalline pads + arpeggiated overtones ----------------
  // 72 BPM — beat = 0.833 s. Arp runs at 16th notes (0.208 s each).

  private tessNextStep = 0;
  // D-minor pentatonic-ish: D3 F3 A3 C4 D4 F4 A4 C5
  private readonly TESS_ARP = [147, 175, 220, 262, 294, 349, 440, 523];

  private scheduleTessellate(now: number, lookahead: number): void {
    const ctx = this.ctx;
    const mg = this.musicGain;
    if (!ctx || !mg) return;

    const BPM = 72;
    const SIXTEENTH = 60 / BPM / 4;

    if (this.tessNextStep < now) this.tessNextStep = now;

    while (this.tessNextStep < lookahead) {
      const t = this.tessNextStep;
      const step = this.musicBeat % 32;

      // Pad chord every 8 steps (2 beats)
      if (step === 0) {
        // Three pure sines: D3 + A3 + D4 (open fifth + octave)
        for (const hz of [147, 220, 294]) {
          this.padNote(ctx, mg, t, hz, SIXTEENTH * 8 * 0.95, 0.045);
        }
      }

      // Arpeggio note every step
      const arpHz = this.TESS_ARP[step % this.TESS_ARP.length];
      this.arpNote(ctx, mg, t, arpHz, SIXTEENTH * 0.75, 0.065);

      // Sub-bass pulse every 8 steps
      if (step % 8 === 0) {
        this.droneNote(ctx, mg, t, 73.4, 'sine', SIXTEENTH * 7, 0.07, 150);
      }

      this.tessNextStep += SIXTEENTH;
      this.musicBeat++;
    }
  }

  // ---- Wayfarers: loping 6/8 caravan, hand drums + modal pluck -------------
  // 94 BPM in compound time — 12 eighths per bar, grouped 3+3+3+3. The swung
  // triple feel is what keeps it from reading as either Concord's square 4/4
  // march or Tessellate's floating ambient wash.

  private wayNextStep = 0;
  /** D Dorian, the mode that gives the caravan its wandering, unresolved feel. */
  private readonly WAY_PLUCK = [147, 165, 196, 220, 247, 294, 247, 196];

  private scheduleWayfarer(now: number, lookahead: number): void {
    const ctx = this.ctx;
    const mg = this.musicGain;
    if (!ctx || !mg) return;

    const BPM = 94;
    const EIGHTH = 60 / BPM / 2;

    if (this.wayNextStep < now) this.wayNextStep = now;

    while (this.wayNextStep < lookahead) {
      const t = this.wayNextStep;
      const step = this.musicBeat % 12;

      // Low drum on the downbeat of each group of three.
      if (step === 0 || step === 6) {
        this.drumHit(ctx, mg, t, 190, 60, 0.2, 'lowpass', 0.14);
      }
      // Lighter hand taps on the offbeats — the loping gait.
      if (step === 2 || step === 4 || step === 8 || step === 10) {
        this.drumHit(ctx, mg, t, 1400, 700, 0.055, 'bandpass', 0.045);
      }
      // Rim accent that shifts every other bar, so the loop does not lock up.
      if (step === 9 && this.musicBeat % 24 >= 12) {
        this.drumHit(ctx, mg, t, 2600, 1500, 0.04, 'highpass', 0.035);
      }

      // Plucked melody on the group downbeats.
      if (step % 3 === 0) {
        const hz = this.WAY_PLUCK[Math.floor(this.musicBeat / 3) % this.WAY_PLUCK.length];
        this.arpNote(ctx, mg, t, hz, EIGHTH * 2.2, 0.05);
      }

      // Sustained open fifth under the whole bar.
      if (step === 0) {
        this.droneNote(ctx, mg, t, 73.4, 'triangle', EIGHTH * 12 * 0.98, 0.065, 180);
        this.padNote(ctx, mg, t, 110, EIGHTH * 12 * 0.9, 0.03);
      }

      this.wayNextStep += EIGHTH;
      this.musicBeat++;
    }
  }

  // ---- Music primitives ----------------------------------------------------

  private drumHit(
    ctx: AudioContext,
    dest: AudioNode,
    when: number,
    freqStart: number,
    freqEnd: number,
    dur: number,
    type: BiquadFilterType,
    gain: number,
  ): void {
    if (!this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freqStart, when);
    if (freqEnd > 0.1) f.frequency.exponentialRampToValueAtTime(freqEnd, when + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(f).connect(g).connect(dest);
    const offset = (when * 3.1) % 0.9;
    src.start(when, offset, dur + 0.02);
    src.stop(when + dur + 0.03);
    this.musicOscillators.push(src);
  }

  private droneNote(
    ctx: AudioContext,
    dest: AudioNode,
    when: number,
    hz: number,
    type: OscillatorType,
    dur: number,
    gain: number,
    lpFreq: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = hz;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lpFreq;
    lp.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(gain, when + 0.08);
    g.gain.setValueAtTime(gain, when + dur - 0.1);
    g.gain.linearRampToValueAtTime(0.0001, when + dur);
    osc.connect(lp).connect(g).connect(dest);
    osc.start(when);
    osc.stop(when + dur + 0.05);
    this.musicOscillators.push(osc);
  }

  private padNote(
    ctx: AudioContext,
    dest: AudioNode,
    when: number,
    hz: number,
    dur: number,
    gain: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = hz;
    // Slow tremolo via LFO
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.4;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = hz * 0.004;
    lfo.connect(lfoGain).connect(osc.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(gain, when + 0.5);
    g.gain.setValueAtTime(gain, when + dur - 0.5);
    g.gain.linearRampToValueAtTime(0.0001, when + dur);
    osc.connect(g).connect(dest);
    osc.start(when);
    osc.stop(when + dur + 0.05);
    lfo.start(when);
    lfo.stop(when + dur + 0.05);
    this.musicOscillators.push(osc, lfo);
  }

  private arpNote(
    ctx: AudioContext,
    dest: AudioNode,
    when: number,
    hz: number,
    dur: number,
    gain: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = hz * 2; // play an octave up for sparkle
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(gain, when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(g).connect(dest);
    osc.start(when);
    osc.stop(when + dur + 0.03);
    this.musicOscillators.push(osc);
  }

}
