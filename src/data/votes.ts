// Offscreen group decisions as data rows. The engine (src/engine/votes.ts) tallies them.
// Every member is fictional. Preferences and effects are balancing placeholders.
import { N } from './names';

export interface VoteOption {
  id: string;
  label: string;
  /** Scripted reason a voter gives, used when no model line is available. */
  pitch: string;
  /** Applied once if the player attends the follow-up event and this option won. */
  effect: { knowledge?: number; stress?: number; rel?: number };
  /** What the player gets from it, shown on the phone. */
  effectText: string;
}

/** A voter who is not a full character: no schedule, never on screen. */
export interface Member { id: string; name: string; persona: string }

export interface VoteDef {
  id: string;
  /** Who runs it; the result is posted under their name. */
  lead: string;
  question: string;
  day: number;
  /** Lobbying is open from `opens` until `closes`, when the engine settles it. */
  opens: number;
  closes: number;
  options: VoteOption[];
  /** Voters: character ids (from src/data/agents.ts) and member ids. */
  voters: string[];
  members: Member[];
  /** How much each voter likes each option before anyone lobbies them, 0..1. */
  prefs: Record<string, Record<string, number>>;
  /** The player gets a ballot only after attending this invitation. */
  memberIf?: string;
  /** The invitation the result shapes. */
  event?: string;
}

const h = (hh: number, mm = 0) => hh * 60 + mm;

export const VOTES: VoteDef[] = [
  {
    id: 'build_project',
    lead: 'jordan',
    question: `What should ${N.club} build at build night?`,
    day: 2, opens: h(8), closes: h(21),
    options: [
      { id: 'plant', label: 'the plant that tweets when it is thirsty', pitch: 'It is half done and people love it.',
        effect: { stress: -4 }, effectText: 'an easy, funny build: less stress' },
      { id: 'arm', label: 'a robot arm that sorts candy', pitch: 'It is a real engineering problem. We would learn the most.',
        effect: { knowledge: 4 }, effectText: 'a hard build: more knowledge' },
      { id: 'lamp', label: 'a lamp that follows you around the room', pitch: 'Beginners can do every part of it.',
        effect: { rel: 3 }, effectText: 'a beginner build: you work with Jordan, who notices' },
    ],
    voters: ['jordan', 'sam', 'priya', 'marcus', 'lena'],
    members: [
      { id: 'priya', name: 'Priya Nair', persona: 'A second-year electrical engineering student who does the club soldering and wants a project with real circuits.' },
      { id: 'marcus', name: 'Marcus Hale', persona: 'A first-year who joined two weeks ago and wants something he can finish in one night.' },
      { id: 'lena', name: 'Lena Fischer', persona: 'A fourth-year industrial design student who cares how things look more than how they work.' },
    ],
    prefs: {
      jordan: { plant: 0.55, arm: 0.6, lamp: 0.5 },
      sam: { plant: 0.7, arm: 0.3, lamp: 0.5 },
      priya: { plant: 0.3, arm: 0.8, lamp: 0.45 },
      marcus: { plant: 0.5, arm: 0.35, lamp: 0.7 },
      lena: { plant: 0.6, arm: 0.3, lamp: 0.65 },
    },
    memberIf: 'jordan_meeting',
    event: 'jordan_build',
  },
];
