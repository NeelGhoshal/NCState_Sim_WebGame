import { AGENTS, ALL_FAVORS, ALL_INVITES } from '../data/agents';
import type { OutingState } from './outings';
import { START } from '../maps/index';
import type { RequestState } from './persuade';
import { type VoteState, newVotes } from './votes';
import { type SessionRecord, newSession } from './session';

export const DAY_START = 6 * 60;   // 6:00 AM
export const DAY_END = 26 * 60;    // 2:00 AM
export const WAKE = 7 * 60 + 30;   // 7:30 AM
export const START_MINUTE = 8 * 60;
export const DAYS = 3;

export const TRAIT_KEYS = ['athletics', 'academics', 'charisma', 'creativity', 'discipline', 'streetSmarts'] as const;
export type TraitKey = (typeof TRAIT_KEYS)[number];
export type Traits = Record<TraitKey, number>;
export const TRAIT_POINTS = 20; // spent on top of a base of 1 each, max 10

export type Budget = 'tight' | 'steady' | 'comfortable';
export const BUDGETS: Record<Budget, { money: number; swipes: number; label: string }> = {
  tight: { money: 60, swipes: 4, label: 'Tight: $60 and 4 meal swipes' },
  steady: { money: 140, swipes: 7, label: 'Steady: $140 and 7 meal swipes' },
  comfortable: { money: 280, swipes: 10, label: 'Comfortable: $280 and 10 meal swipes' },
};

export const BUCKET = [
  { id: 'howlingcow', text: 'Eat a scoop of Howling Cow ice cream' },
  { id: 'tunnel', text: 'Paint the Free Expression Tunnel' },
  { id: 'wolfears', text: 'Whisper in the Wolf Ears' },
  { id: 'wolfline', text: 'Ride the Wolfline' },
  { id: 'dining', text: 'Eat at every campus dining hall' },
];

export interface PlayerSetup {
  name: string; pronouns: string; traits: Traits; budget: Budget;
  /** From the full creator; optional so older saves and tests still load. Shown only, no rules yet. */
  college?: string; major?: string; housing?: string;
  /** Sprite colors. */
  look?: { skin: string; hair: string; shirt: string; pants: string };
}
export interface Memory { day: number; minute: number; text: string; importance: number }
/** A fact a character heard from someone else. `origin` is 'player' when the player started it on its way. */
export interface Heard { from: string; origin: string; day: number; minute: number }
export interface AgentState {
  rel: number; note: string; battery: number; memories: Memory[]; goal: string;
  /** Facts this character has told the player. */
  shared: string[]; giftDay: number; talkedToday: number; met: boolean;
  /** Facts this character heard from others (fact id -> how). Their own facts are not listed. */
  heard: Record<string, Heard>;
  /** The day this character last walked up to the player to start a conversation (src/engine/approach.ts). */
  approachDay?: number;
  /** When the player and this character last talked, in minutes since day 0 (day * 1440 + minute). */
  lastTalk?: number;
}
/** One step of a fact moving between people. 'exposed' means the owner found out the player spread it. */
export interface Rumor { fact: string; from: string; to: string; day: number; minute: number; kind: 'told' | 'exposed' }
export type InviteStatus = 'unoffered' | 'pending' | 'accepted' | 'declined' | 'attended' | 'missed';
export interface InviteState { status: InviteStatus; presentMin: number }
export type FavorStatus = 'unoffered' | 'pending' | 'accepted' | 'declined' | 'done' | 'failed' | 'expired';
/** `until`: a later deadline the character agreed to when asked for more time (src/engine/persuade.ts). */
export interface FavorState { status: FavorStatus; until?: number }
/** What a text is about, so the phone can show the engine's own details and buttons beside the words. */
export interface TextRef { kind: 'invite' | 'favor'; id: string }
/**
 * A text in the thread with character `from`. `mine` marks one the player sent to them
 * (src/engine/textchat.ts); everything else was sent by the character.
 */
export interface TextMsg { from: string; day: number; minute: number; body: string; read: boolean; ref?: TextRef; mine?: boolean }
export interface Stamped { day: number; minute: number; text: string }
export interface Txn { day: number; minute: number; label: string; amount: number }
export interface TierUsage { calls: number; promptTokens: number; completionTokens: number }
export interface Usage { calls: number; fallbacks: number; small: TierUsage; large: TierUsage }

export interface GameState {
  version: 1;
  setup: PlayerSetup;
  day: number; minute: number; walkFrac: number;
  mapId: string; x: number; y: number;
  /** Where your car is parked on campus (tile coordinates of its centre). */
  car: { x: number; y: number; angle: number };
  energy: number; hunger: number; stress: number; money: number; swipes: number; knowledge: number;
  /** CH 101's quiz score (kept by name: the director prompts read it). Every test is also in `exams`. */
  quizScore: number | null;
  /** Classes attended, keyed "<classId>:<day>" (src/data/classes.ts). */
  classAttended: Record<string, boolean>;
  /** Scores on quizzes and exams, keyed by class id. */
  exams: Record<string, number>;
  agents: Record<string, AgentState>;
  invites: Record<string, InviteState>;
  favors: Record<string, FavorState>;
  texts: TextMsg[];
  /**
   * Model-written wording for today's scheduled texts, keyed "invite:<id>" or "favor:<id>".
   * Validated before it is stored; the engine uses it in place of the scripted body when the text is sent.
   */
  drafts: Record<string, string>;
  feed: Stamped[];
  log: Stamped[];
  txns: Txn[];
  notes: string[];
  /** Fact ids the player has learned, so they can pass them on. */
  knownFacts: string[];
  rumors: Rumor[];
  bucket: Record<string, boolean>;
  flags: Record<string, number>;
  recaps: { day: number; text: string; source: 'llm' | 'fallback' }[];
  /** Things the player asked characters for (src/engine/persuade.ts), keyed by request id. */
  requests: Record<string, RequestState>;
  /** Offscreen group decisions (src/engine/votes.ts), keyed by vote id. */
  votes: Record<string, VoteState>;
  /** When a character last walked up to the player, in minutes since day 0 (src/engine/approach.ts). */
  approachAt?: number;
  /** The outing under way: you and a character walking somewhere together (src/engine/outings.ts). */
  outing: OutingState | null;
  /** An outing a character is up for, waiting on your answer in the conversation. */
  outingOffer: { agent: string; id: string } | null;
  /** The day you last went out with each character (one outing each a day). */
  outingsDone: Record<string, number>;
  /** What the agents did this episode, for export and replay tests (src/engine/session.ts). */
  session: SessionRecord;
  usage: Usage;
  ended: boolean;
  epilogue?: { closing: string; characters: Record<string, string>; source: 'llm' | 'fallback' };
}

const tier = (): TierUsage => ({ calls: 0, promptTokens: 0, completionTokens: 0 });

export function newGame(setup: PlayerSetup): GameState {
  const b = BUDGETS[setup.budget];
  return {
    version: 1,
    setup,
    outing: null, outingOffer: null, outingsDone: {},
    day: 1, minute: START_MINUTE, walkFrac: 0,
    mapId: START.mapId, x: START.x, y: START.y, car: { ...START.car },
    energy: 85, hunger: 30, stress: 20, money: b.money, swipes: b.swipes,
    knowledge: 10 + setup.traits.academics,
    quizScore: null,
    classAttended: {}, exams: {},
    agents: Object.fromEntries(AGENTS.map((a) => [a.id, {
      rel: a.startRel, note: a.startNote, battery: a.battery, memories: [], goal: a.dayGoals[0],
      shared: [], giftDay: 0, talkedToday: 0, met: false, heard: {},
    }])),
    invites: Object.fromEntries(ALL_INVITES.map((i) => [i.id, { status: 'unoffered' as InviteStatus, presentMin: 0 }])),
    favors: Object.fromEntries(ALL_FAVORS.map((f) => [f.id, { status: 'unoffered' as FavorStatus }])),
    drafts: {},
    texts: [], feed: [], log: [], txns: [], notes: [], knownFacts: [], rumors: [],
    bucket: {}, flags: {}, recaps: [],
    requests: {}, votes: newVotes(), session: newSession(setup),
    usage: { calls: 0, fallbacks: 0, small: tier(), large: tier() },
    ended: false,
  };
}

export function validTraits(t: Traits): boolean {
  const vals = TRAIT_KEYS.map((k) => t[k]);
  return vals.every((v) => Number.isInteger(v) && v >= 1 && v <= 10) && vals.reduce((a, b) => a + b, 0) <= TRAIT_KEYS.length + TRAIT_POINTS;
}

/** Fills fields added since a save was written, so old saves keep loading. */
export function migrate(s: GameState): GameState {
  s.knownFacts ??= [];
  s.outing ??= null;
  s.outingOffer ??= null;
  s.outingsDone ??= {};
  s.car ??= { ...START.car };
  s.rumors ??= [];
  s.favors ??= {};
  for (const f of ALL_FAVORS) s.favors[f.id] ??= { status: 'unoffered' };
  s.drafts ??= {};
  s.exams ??= {};
  if (s.quizScore !== null && s.exams.ch101 === undefined) s.exams.ch101 = s.quizScore;
  // Before the class schedule, attendance was keyed by day alone and meant CH 101
  for (const k of Object.keys(s.classAttended ?? {})) {
    if (/^\d+$/.test(k)) { s.classAttended[`ch101:${k}`] = s.classAttended[k]; delete s.classAttended[k]; }
  }
  s.requests ??= {};
  s.votes = { ...newVotes(), ...(s.votes ?? {}) };
  s.session ??= newSession(s.setup);
  for (const a of Object.values(s.agents)) a.heard ??= {};
  for (const def of AGENTS) {
    s.agents[def.id] ??= {
      rel: def.startRel, note: def.startNote, battery: def.battery, memories: [], goal: def.dayGoals[0],
      shared: [], giftDay: 0, talkedToday: 0, met: false, heard: {},
    };
  }
  return s;
}
