// Passersby: the people around campus who are not main characters. Each is a stable invented
// person (picked by hash from src/data/passersby.ts), so talking to the same one twice finds the
// same person. A chat with them only costs time; the model writes their words and nothing else.
import {
  PASSERBY_DOING, PASSERBY_MAJORS, PASSERBY_NAMES, PASSERBY_SURNAMES, PASSERBY_VIBES, PASSERBY_YEARS,
} from '../data/passersby';
import { AGENTS } from '../data/agents';
import { advance } from './engine';
import type { GameState } from './state';
import { chance, logEvent, type Ev } from './util';

export interface Passerby {
  /** Stable identity: the map and the crowd member's seed. */
  key: string;
  name: string; pronouns: string;
  year: string; major: string;
  /** What they are doing when you meet them. */
  doing: string;
  /** How they come across. */
  vibe: string;
  /** How many exchanges they have time for before they move on. */
  patience: number;
}

/** Game minutes per exchange with a passerby: a quick chat, cheaper than a real conversation. */
export const PASSERBY_MIN = 2;

const pick = <T>(list: T[], key: string, what: string): T => list[Math.floor(chance(key, what) * list.length)];

export interface PasserbyName { name: string; pronouns: string }

/** First names of the main characters: no passerby shares one, so nobody is mistaken for them. */
const RESERVED = new Set(AGENTS.map((a) => a.name.split(' ')[0]));
const FIRSTS = PASSERBY_NAMES.filter((n) => !RESERVED.has(n.name));
const COMBOS = FIRSTS.length * PASSERBY_SURNAMES.length;

/**
 * A full name for a passerby, different from every name in `taken` (the people already around).
 * Prefers a first name nobody around has yet, so a room of people never has two of the same
 * first name; in a crowd bigger than the list of first names, full names still never repeat.
 * Starts from a hash of their key and steps on to the next free name, so it is stable for the same crowd.
 */
export function passerbyName(mapId: string, seed: number, taken: Set<string> = new Set()): PasserbyName {
  const start = Math.floor(chance(`${mapId}:${seed}`, 'name') * COMBOS);
  const firstsTaken = new Set([...taken].map((n) => n.split(' ')[0]));
  for (const fresh of [true, false]) {
    for (let k = 0; k < COMBOS; k++) {
      // Step through first names fastest, so neighbours in the crowd differ at a glance
      const i = (start + k * 7919) % COMBOS;
      const first = FIRSTS[i % FIRSTS.length], last = PASSERBY_SURNAMES[Math.floor(i / FIRSTS.length)];
      if (fresh && firstsTaken.has(first.name)) continue;
      const name = `${first.name} ${last}`;
      if (!taken.has(name)) return { name, pronouns: first.pronouns };
    }
  }
  return { name: FIRSTS[start % FIRSTS.length].name, pronouns: FIRSTS[start % FIRSTS.length].pronouns };
}

/**
 * The person behind a crowd member. Same map and seed, same person. `who` is the name the scene
 * gave them when the crowd appeared (unique among it); without it, the name comes from the seed.
 */
export function passerbyFor(mapId: string, seed: number, outdoor: boolean, who: PasserbyName = passerbyName(mapId, seed)): Passerby {
  const key = `${mapId}:${seed}`;
  return {
    key, name: who.name, pronouns: who.pronouns,
    year: pick(PASSERBY_YEARS, key, 'year'), major: pick(PASSERBY_MAJORS, key, 'major'),
    doing: pick(PASSERBY_DOING[outdoor ? 'outdoor' : 'indoor'], key, 'doing'),
    vibe: pick(PASSERBY_VIBES, key, 'vibe'),
    patience: 4 + Math.floor(chance(key, 'patience') * 4),
  };
}

/** Why you cannot chat right now, or null. */
export function passerbyCheck(s: GameState): string | null {
  return s.energy < 5 ? 'You are too exhausted to hold a conversation.' : null;
}

/** One exchange: the clock moves on. The first one goes in the day's log. */
export function passerbyExchange(s: GameState, p: Passerby, exchange: number): Ev[] {
  if (exchange === 0) logEvent(s, `Chatted with ${p.name}, a ${p.year} in ${p.major}`);
  return advance(s, PASSERBY_MIN);
}
