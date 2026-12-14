// Passersby: stable invented people you can chat with. Only time changes; the words are validated.
import { describe, expect, it } from 'vitest';
import { newGame, type GameState } from '../src/engine/state';
import { PASSERBY_MIN, passerbyCheck, passerbyExchange, passerbyFor, passerbyName } from '../src/engine/passerby';
import { AGENTS } from '../src/data/agents';
import { PASSERBY_SURNAMES } from '../src/data/passersby';
import { MAPS } from '../src/maps/index';
import { validatePasserby } from '../src/agents/schema';
import { fallbackPasserby } from '../src/agents/fallback';

const traits = { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 };
const fresh = (): GameState => newGame({ name: 'Test', pronouns: 'they/them', traits: { ...traits }, budget: 'steady' });

describe('passersby', () => {
  it('the same crowd member is always the same person, and different ones differ', () => {
    expect(passerbyFor('campus', 1234, true)).toEqual(passerbyFor('campus', 1234, true));
    const people = new Set(Array.from({ length: 40 }, (_, i) => JSON.stringify(passerbyFor('campus', i * 977, true))));
    expect(people.size).toBeGreaterThan(30);
    for (let i = 0; i < 40; i++) {
      const p = passerbyFor('talley1', i, false);
      expect(p.patience).toBeGreaterThanOrEqual(4);
      expect(p.patience).toBeLessThanOrEqual(7);
      expect(p.name && p.major && p.doing && p.vibe).toBeTruthy();
    }
  });

  it('a chat only costs time, and the first exchange goes in the log', () => {
    const s = fresh();
    const p = passerbyFor('campus', 42, true);
    const before = { minute: s.minute, money: s.money, energy: s.energy, rels: JSON.stringify(Object.values(s.agents).map((a) => a.rel)) };
    passerbyExchange(s, p, 0);
    passerbyExchange(s, p, 1);
    expect(s.minute).toBe(before.minute + 2 * PASSERBY_MIN);
    expect(s.money).toBe(before.money);
    expect(JSON.stringify(Object.values(s.agents).map((a) => a.rel))).toBe(before.rels);
    expect(s.log.filter((l) => l.text.includes(p.name)).length).toBe(1);
  });

  it('you cannot chat when exhausted', () => {
    const s = fresh();
    expect(passerbyCheck(s)).toBeNull();
    s.energy = 2;
    expect(passerbyCheck(s)).toMatch(/exhausted/);
  });

  it('validates the model line like the service does', () => {
    expect(validatePasserby({ say: 'Hey! Stats major, you?', replies: ['a', 'b', 'c', 'd'] })).toMatchObject({ ok: true, value: { replies: ['a', 'b', 'c'] } });
    expect(validatePasserby({ say: 'meet me at 7pm' }).ok).toBe(false);
    expect(validatePasserby({ replies: [] }).ok).toBe(false);
    expect(validatePasserby('hi').ok).toBe(false);
  });

  it('has scripted lines for a greeting, small talk and goodbye', () => {
    const s = fresh(), p = passerbyFor('campus', 7, true);
    expect(fallbackPasserby(s, p, 0, false).say).toBeTruthy();
    expect(fallbackPasserby(s, p, 0, false).replies.length).toBeGreaterThan(0);
    expect(fallbackPasserby(s, p, 2, false).say).toBeTruthy();
    expect(fallbackPasserby(s, p, 3, true).replies).toEqual([]);
  });

  it('everyone in a full crowd has their own name, and none shares a name with a main character', () => {
    const m = MAPS.campus;
    const taken = new Set<string>();
    const firsts = new Set(AGENTS.map((a) => a.name.split(' ')[0]));
    const lasts = new Set(AGENTS.map((a) => a.name.split(' ').slice(1).join(' ')));
    for (const spot of m.crowdSpots.slice(0, m.crowd)) {
      const who = passerbyName('campus', spot.y * m.w + spot.x, taken);
      expect(taken.has(who.name)).toBe(false);
      taken.add(who.name);
      const [first, last] = who.name.split(' ');
      expect(firsts.has(first)).toBe(false);
      expect(lasts.has(last)).toBe(false);
    }
    expect(taken.size).toBe(Math.min(m.crowd, m.crowdSpots.length));
    for (const l of PASSERBY_SURNAMES) expect(lasts.has(l)).toBe(false);
    // A room's worth of people all have different first names
    const room = new Set<string>();
    for (let i = 0; i < 26; i++) room.add(passerbyName('talley2', i * 31, new Set([...room].map((f) => `${f} X`))).name.split(' ')[0]);
    expect(room.size).toBe(26);
    // The same person keeps their name when you talk to them
    const p = passerbyFor('campus', 99, true, { name: 'Priya Shah', pronouns: 'she/her' });
    expect(p.name).toBe('Priya Shah');
  });
});
