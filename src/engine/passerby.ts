// Passersby: the people around campus who are not main characters. Each is a stable invented
// person (picked by hash from src/data/passersby.ts), so talking to the same one twice finds the
// same person. A chat with them only costs time; the model writes their words and nothing else.
import {
  PASSERBY_DOING, PASSERBY_MAJORS, PASSERBY_NAMES, PASSERBY_VIBES, PASSERBY_YEARS,
} from '../data/passersby';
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

/** The person behind a crowd member. Same map and seed, same person. */
export function passerbyFor(mapId: string, seed: number, outdoor: boolean): Passerby {
  const key = `${mapId}:${seed}`;
  const who = pick(PASSERBY_NAMES, key, 'name');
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
