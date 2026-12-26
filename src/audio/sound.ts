/**
 * Procedural audio. Every sound is synthesised at runtime from noise and
 * oscillators — the game ships no audio files, so this stays in keeping with
 * the rest of the project (no assets, everything generated).
 *
 * Browsers refuse to start an AudioContext before a user gesture, so
 * `unlock()` is called from the first click or keypress.
 *
 * Music lives in music.ts: arranged, humanised faction pieces.
 */

import type { FactionId } from '../sim/types';
import { MusicEngine } from './music';

const MUSIC_LEVEL = 0.5;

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
  private music: MusicEngine | null = null;
  private musicFaction: FactionId | null = null;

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
      this.musicGain.gain.setTargetAtTime(muted ? 0 : MUSIC_LEVEL, ctx.currentTime, 0.05);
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
  // Radio
  // -------------------------------------------------------------------------

  /** Squelch click and a breath of static, as a radio channel opens. */
  radioClick(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.muted || !this.noise) return;
    const t = ctx.currentTime + 0.01;
    // The click: a very short, bright tone dropping in pitch.
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(2200, t);
    o.frequency.exponentialRampToValueAtTime(900, t + 0.03);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.05, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    o.connect(og).connect(master);
    o.start(t);
    o.stop(t + 0.05);
    // Static, band-limited like a narrow radio channel, fading under the voice.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1700;
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    src.connect(bp).connect(g).connect(master);
    src.start(t, 0.2, 0.35);
  }

  /** Lowers the music under dialogue, and brings it back after. */
  duckMusic(on: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain || this.muted) return;
    this.musicGain.gain.cancelScheduledValues(ctx.currentTime);
    this.musicGain.gain.setTargetAtTime(on ? MUSIC_LEVEL * 0.35 : MUSIC_LEVEL, ctx.currentTime, on ? 0.15 : 0.6);
  }

  // -------------------------------------------------------------------------
  // Faction music (see music.ts)
  // -------------------------------------------------------------------------

  /**
   * Start the faction music. Safe to call before `unlock()` — it queues and
   * starts as soon as the context is live.
   */
  startMusic(faction: FactionId): void {
    this.musicFaction = faction;
    this.tryStartMusic();
  }

  private tryStartMusic(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || this.music || !this.musicFaction) return;

    // Bus with a slow fade-in.
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(0, ctx.currentTime);
    mg.gain.linearRampToValueAtTime(this.muted ? 0 : MUSIC_LEVEL, ctx.currentTime + 4);
    mg.connect(master);
    this.musicGain = mg;
    this.music = new MusicEngine(ctx, mg, this.musicFaction);
    this.music.start();
  }

  stopMusic(fadeSec = 2): void {
    this.music?.stop();
    this.music = null;
    this.musicFaction = null;
    const ctx = this.ctx;
    const mg = this.musicGain;
    this.musicGain = null;
    if (!ctx || !mg) return;
    mg.gain.cancelScheduledValues(ctx.currentTime);
    mg.gain.setTargetAtTime(0, ctx.currentTime, fadeSec * 0.4);
    // Notes already scheduled end on their own; cutting the bus silences
    // their tails and lets the whole graph be collected.
    setTimeout(() => mg.disconnect(), (fadeSec + 0.5) * 1000);
  }
}
