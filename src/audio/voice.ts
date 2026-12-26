/**
 * Spoken campaign dialogue, using the browser's built-in speech synthesis.
 * The voices are the player's own system voices, so nothing ships with the
 * game. Each character gets a stable voice and delivery (pitch and pace), so
 * the cast is recognisable by ear across missions.
 *
 * Browsers without speech synthesis simply stay silent; the subtitles carry
 * the line either way.
 */

type Prefer = 'f' | 'm' | 'any';

interface Delivery {
  prefer: Prefer;
  pitch: number;
  rate: number;
  /** Which of the matching voices to use, so two characters rarely share one. */
  pick: number;
  /** Voices that suit the character, best first (macOS, Windows, Chrome). */
  names?: string[];
}

/** The campaign cast. Anyone not listed gets a stable voice from a name hash. */
const CAST: Record<string, Delivery> = {
  // Concord: clipped, military.
  'Marshal Oduya': { prefer: 'f', pitch: 0.92, rate: 0.95, pick: 0, names: ['Karen', 'Samantha', 'Aria', 'Google UK English Female'] },
  'Sergeant Hale': { prefer: 'm', pitch: 0.8, rate: 1.06, pick: 0, names: ['Daniel', 'Ryan', 'Google UK English Male', 'Guy'] },
  'Quartermaster Bek': { prefer: 'm', pitch: 1.05, rate: 1.1, pick: 1, names: ['Tom', 'Alex', 'David', 'Google US English'] },
  // Tessellate: slow and strange.
  'The Chorus': { prefer: 'f', pitch: 1.45, rate: 0.82, pick: 1, names: ['Tessa', 'Ava', 'Zira'] },
  'Facet Ninth': { prefer: 'any', pitch: 1.25, rate: 0.92, pick: 2, names: ['Allison', 'Susan', 'Jenny'] },
  'Archivist-shard': { prefer: 'm', pitch: 0.62, rate: 0.84, pick: 2, names: ['Rishi', 'Alex', 'Mark'] },
  'The Archivist-shard': { prefer: 'm', pitch: 0.62, rate: 0.84, pick: 2, names: ['Rishi', 'Alex', 'Mark'] },
  // Wayfarers: warm, unhurried.
  Tamsin: { prefer: 'f', pitch: 1.12, rate: 1.06, pick: 2, names: ['Moira', 'Fiona', 'Hazel', 'Sonia'] },
  'Old Marrow': { prefer: 'm', pitch: 0.66, rate: 0.86, pick: 3, names: ['Alex', 'George', 'David'] },
  'The Ferryman': { prefer: 'm', pitch: 0.74, rate: 0.88, pick: 4, names: ['Tom', 'Rishi', 'Guy'] },
  'Unknown signal': { prefer: 'any', pitch: 0.45, rate: 0.78, pick: 5, names: ['Alex', 'David'] },
  Narrator: { prefer: 'any', pitch: 0.95, rate: 0.98, pick: 0, names: ['Samantha', 'Daniel', 'Aria', 'Google UK English Female'] },
};

// Common system voices by name, so characters can be cast by voice type.
const FEMALE =
  /samantha|karen|moira|tessa|fiona|victoria|allison|ava|susan|zoe|serena|kate|veena|nicky|joanna|salli|kimberly|zira|aria|jenny|hazel|libby|sonia|female|woman/i;
const MALE =
  /daniel|alex\b|fred|tom\b|oliver|arthur|aaron|gordon|rishi|lee\b|evan|nathan|david|mark|guy|george|ryan|thomas|male|\bman\b/i;
// Novelty voices on macOS would turn a briefing into a joke.
const NOVELTY =
  /bad news|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|bahh|junior|ralph|kathy|princess|grandma|grandpa|eddy|flo|reed|rocko|sandy|shelley/i;
// The oldest macOS voices are robotic; use them only if nothing else exists.
const ROBOTIC = /^(fred|agnes|vicki|victoria|bruce)$/i;

export class VoiceDirector {
  private voices: SpeechSynthesisVoice[] = [];
  private queue: Array<{ from: string; text: string }> = [];
  private speaking = false;
  private enabled = true;
  /** Called as a line starts and when the last queued line ends. */
  onTalkStart: (() => void) | null = null;
  onTalkEnd: (() => void) | null = null;
  /** Played just before each line, e.g. a radio click. */
  onLineIntro: (() => void) | null = null;

  constructor() {
    const synth = this.synth;
    if (!synth) return;
    const load = () => {
      this.voices = synth.getVoices().filter((v) => /^en(-|_|$)/i.test(v.lang) && !NOVELTY.test(v.name));
    };
    load();
    synth.addEventListener?.('voiceschanged', load);
  }

  private get synth(): SpeechSynthesis | null {
    return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  }

  get supported(): boolean {
    return this.synth !== null;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.stop();
  }

  /** Queues a line in the speaker's voice. */
  say(from: string, text: string): void {
    if (!this.enabled || !this.synth) return;
    // A long backlog means the player has been away; keep only the latest.
    if (this.queue.length >= 3) this.queue.shift();
    this.queue.push({ from, text });
    if (!this.speaking) this.next();
  }

  /** Reads several paragraphs in one voice, one after another. */
  read(from: string, paragraphs: string[]): void {
    for (const p of paragraphs) this.say(from, p);
  }

  stop(): void {
    this.queue.length = 0;
    this.speaking = false;
    this.synth?.cancel();
    this.onTalkEnd?.();
  }

  get busy(): boolean {
    return this.speaking;
  }

  private next(): void {
    const synth = this.synth;
    const line = this.queue.shift();
    if (!synth || !line) {
      if (this.speaking) {
        this.speaking = false;
        this.onTalkEnd?.();
      }
      return;
    }
    this.speaking = true;
    this.onTalkStart?.();
    this.onLineIntro?.();
    const d = CAST[line.from] ?? fallback(line.from);
    const u = new SpeechSynthesisUtterance(speakable(line.text));
    const voice = this.cast(d);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = 'en-GB';
    }
    u.pitch = d.pitch;
    u.rate = d.rate;
    u.volume = 1;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      // A short breath between lines, as on a real radio net.
      setTimeout(() => this.next(), 350);
    };
    u.onend = finish;
    u.onerror = finish;
    // Leave room for the radio click before the voice comes in.
    setTimeout(() => {
      if (this.speaking) synth.speak(u);
    }, 220);
  }

  private cast(d: Delivery): SpeechSynthesisVoice | null {
    if (this.voices.length === 0) return null;
    for (const want of d.names ?? []) {
      const w = want.toLowerCase();
      const hit = this.voices.find((v) => v.name.toLowerCase() === w) ?? this.voices.find((v) => v.name.toLowerCase().includes(w));
      if (hit) return hit;
    }
    const decent = this.voices.filter((v) => !ROBOTIC.test(v.name));
    const all = decent.length > 0 ? decent : this.voices;
    const local = all.filter((v) => v.localService);
    const pool = local.length >= 2 ? local : all;
    const match = d.prefer === 'f' ? pool.filter((v) => FEMALE.test(v.name)) : d.prefer === 'm' ? pool.filter((v) => MALE.test(v.name) && !FEMALE.test(v.name)) : pool;
    const from = match.length > 0 ? match : pool;
    return from[d.pick % from.length];
  }
}

function fallback(name: string): Delivery {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  h >>>= 0;
  return { prefer: 'any', pitch: 0.8 + (h % 40) / 100, rate: 0.92 + ((h >> 8) % 16) / 100, pick: h % 7 };
}

/** Punctuation that reads well but trips some voices. */
function speakable(text: string): string {
  return text
    .replace(/\s*—\s*/g, ', ')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** One director for the whole page, so menu and match never talk over each other. */
export const voices = new VoiceDirector();
