// Background music data: Auto follows the time of day, tracks are well formed, melodies are stable.
import { describe, expect, it } from 'vitest';
import { TRACKS, autoTrack, melodyBar, midiToHz, trackFor } from '../src/audio/tracks';

describe('music', () => {
  it('Auto changes with the time of day, and Off is silent', () => {
    expect(autoTrack(8 * 60)).toBe('morning');
    expect(autoTrack(13 * 60)).toBe('lofi');
    expect(autoTrack(19 * 60)).toBe('evening');
    expect(autoTrack(23 * 60)).toBe('night');
    expect(autoTrack(25 * 60)).toBe('night'); // 1 AM (the game counts past midnight)
    expect(trackFor('off', 600)).toBeNull();
    expect(trackFor('night', 600)).toBe('night');
    expect(trackFor('no-such-track', 600)).toBe('morning');
  });

  it('every track is well formed', () => {
    for (const t of TRACKS) {
      expect(t.bars.length).toBeGreaterThan(0);
      for (const p of [t.drums.kick, t.drums.snare, t.drums.hat]) expect(p === '' || /^[x.]{16}$/.test(p)).toBe(true);
      for (const b of t.bars) for (const n of [...b.chord, b.bass]) expect(n).toBeGreaterThan(20);
      expect([0, 4, 8, 16]).toContain(t.arp);
    }
    expect(midiToHz(69)).toBe(440);
  });

  it('melodies stay in key and in the bar, and repeat the same way', () => {
    for (const t of TRACKS) {
      for (let bar = 0; bar < 16; bar++) {
        const m = melodyBar(t, bar);
        expect(m).toEqual(melodyBar(t, bar));
        for (const [step, note] of m) {
          expect(step).toBeGreaterThanOrEqual(0);
          expect(step).toBeLessThan(16);
          expect(t.melody.scale).toContain(note);
        }
      }
    }
  });
});
