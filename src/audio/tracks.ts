// Background music: original pieces composed here as data (chords, bass, drum patterns, a scale
// for the melody) and synthesized live by src/audio/music.ts. No recordings, samples or borrowed
// melodies, so there is nothing under anyone else's copyright. Pure TypeScript: tested in Node.

/** One bar's harmony: chord tones (MIDI note numbers) and the bass root. */
export interface Bar { chord: number[]; bass: number }

export interface Track {
  id: string;
  name: string;
  mood: string;
  bpm: number;
  /** 0 = straight sixteenths; up to about 0.3 for a lazy, behind-the-beat feel. */
  swing: number;
  bars: Bar[];
  /** Sixteen steps per bar: x = hit, . = rest. Empty string = no drums. */
  drums: { kick: string; snare: string; hat: string };
  /** What plays the chords. */
  keys: 'epiano' | 'pad' | 'pluck';
  /** Notes the melody may use, and how busy it is (0..1, chance of a note on a melody step). */
  melody: { scale: number[]; density: number; voice: 'epiano' | 'pluck' | 'bell' };
  /** Chord arpeggio: notes per bar (0 = sustained chords). */
  arp: number;
  /** Soft record crackle under the track (lo-fi). */
  crackle: boolean;
}

export const TRACKS: Track[] = [
  {
    id: 'morning', name: 'Morning Walk', mood: 'bright and easy, for getting to class', bpm: 104, swing: 0.08,
    bars: [
      { chord: [55, 59, 62, 67], bass: 43 },  // G
      { chord: [54, 57, 62, 66], bass: 38 },  // D/F#
      { chord: [52, 55, 59, 64], bass: 40 },  // Em
      { chord: [52, 55, 60, 64], bass: 36 },  // C
      { chord: [55, 59, 62, 67], bass: 43 },  // G
      { chord: [52, 55, 60, 64], bass: 36 },  // C
      { chord: [50, 54, 57, 62], bass: 38 },  // D
      { chord: [50, 54, 57, 60], bass: 38 },  // D7
    ],
    drums: { kick: 'x.......x.x.....', snare: '....x.......x...', hat: '..x...x...x...x.' },
    keys: 'pluck',
    melody: { scale: [67, 69, 71, 74, 76, 79, 81], density: 0.42, voice: 'bell' },
    arp: 8, crackle: false,
  },
  {
    id: 'lofi', name: 'Brickyard Lo-fi', mood: 'warm and laid-back, for the middle of the day', bpm: 78, swing: 0.22,
    bars: [
      { chord: [53, 57, 60, 64], bass: 41 },  // Fmaj7
      { chord: [50, 53, 57, 60], bass: 38 },  // Dm7
      { chord: [55, 58, 62, 65], bass: 43 },  // Gm7
      { chord: [48, 52, 55, 58], bass: 36 },  // C7
    ],
    drums: { kick: 'x.....x...x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.xx' },
    keys: 'epiano',
    melody: { scale: [65, 67, 69, 72, 74, 76, 77], density: 0.28, voice: 'epiano' },
    arp: 0, crackle: true,
  },
  {
    id: 'evening', name: 'Talley After Dark', mood: 'mellow, for evenings in the student union', bpm: 88, swing: 0.15,
    bars: [
      { chord: [50, 53, 57, 60], bass: 38 },  // Dm7
      { chord: [55, 59, 62, 65], bass: 43 },  // G7
      { chord: [48, 52, 55, 59], bass: 36 },  // Cmaj7
      { chord: [45, 48, 52, 55], bass: 33 },  // Am7
      { chord: [50, 53, 57, 60], bass: 38 },  // Dm7
      { chord: [55, 59, 62, 65], bass: 43 },  // G7
      { chord: [52, 55, 59, 62], bass: 40 },  // Em7
      { chord: [45, 49, 52, 55], bass: 33 },  // A7
    ],
    drums: { kick: 'x.......x.......', snare: '....x.......x...', hat: 'x...x...x...x...' },
    keys: 'epiano',
    melody: { scale: [62, 64, 65, 67, 69, 71, 72, 74], density: 0.22, voice: 'epiano' },
    arp: 0, crackle: false,
  },
  {
    id: 'night', name: 'Night Study', mood: 'quiet and spacious, for late nights', bpm: 62, swing: 0,
    bars: [
      { chord: [57, 60, 64, 67, 71], bass: 33 },  // Am9
      { chord: [53, 57, 60, 64], bass: 29 },      // Fmaj7
      { chord: [48, 52, 55, 59, 64], bass: 36 },  // Cmaj9
      { chord: [55, 59, 62, 64], bass: 31 },      // G6
    ],
    drums: { kick: '', snare: '', hat: '' },
    keys: 'pad',
    melody: { scale: [69, 71, 72, 76, 79, 81], density: 0.16, voice: 'bell' },
    arp: 4, crackle: false,
  },
];

export const TRACK_BY_ID: Record<string, Track> = Object.fromEntries(TRACKS.map((t) => [t.id, t]));

/** What the player picked in the phone: a track, Auto (follows the time of day), or Off. */
export type MusicChoice = 'auto' | 'off' | string;

/** The track Auto plays at this time of day (minutes since midnight; past midnight counts as night). */
export function autoTrack(minute: number): string {
  const h = (minute / 60) % 24;
  if (h >= 6 && h < 11) return 'morning';
  if (h >= 11 && h < 17) return 'lofi';
  if (h >= 17 && h < 22) return 'evening';
  return 'night';
}

/** The track to play for a choice, or null for silence. */
export function trackFor(choice: MusicChoice, minute: number): string | null {
  if (choice === 'off') return null;
  if (choice === 'auto') return autoTrack(minute);
  return TRACK_BY_ID[choice] ? choice : autoTrack(minute);
}

export const midiToHz = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** A small seeded random generator, so a track's melody varies bar to bar but replays the same way. */
export function seeded(seed: number): () => number {
  let x = (seed | 0) || 1;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}

/**
 * The melody notes for one bar: [step 0..15, MIDI note] pairs. Walks the track's scale mostly
 * by step, leans toward chord tones on strong beats, and leaves room (density) so it breathes.
 */
export function melodyBar(t: Track, barIndex: number): [number, number][] {
  const rnd = seeded(barIndex * 7919 + t.id.length * 104729 + t.bpm);
  const out: [number, number][] = [];
  const sc = t.melody.scale;
  const chord = t.bars[barIndex % t.bars.length].chord.map((n) => n % 12);
  let i = Math.floor(rnd() * sc.length);
  // Every fourth bar rests, so the melody comes and goes
  if (barIndex % 4 === 3) return out;
  for (let step = 0; step < 16; step += 2) {
    const strong = step % 8 === 0;
    if (rnd() > t.melody.density * (strong ? 1.4 : 1)) continue;
    const move = rnd() < 0.7 ? (rnd() < 0.5 ? -1 : 1) : Math.floor(rnd() * 5) - 2;
    i = Math.max(0, Math.min(sc.length - 1, i + move));
    if (strong && !chord.includes(sc[i] % 12)) {
      // Nudge onto the nearest chord tone on a strong beat
      const near = sc.map((n, k) => ({ n, k })).filter((o) => chord.includes(o.n % 12)).sort((a, b) => Math.abs(a.k - i) - Math.abs(b.k - i))[0];
      if (near) i = near.k;
    }
    out.push([step, sc[i]]);
  }
  return out;
}
