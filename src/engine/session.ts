// A compact record of what the agents did in one episode, for export and for replay tests
// (tests/replay.test.ts, which loads recorded files from tests/sessions/). Pure TypeScript.
//
// A dialogue turn is stored with just enough of the state before it (`pre`) to rebuild the
// engine's decision: the clock, the meters, this character's state and the invitation, favor
// and request statuses. Replaying it means building a fresh game, restoring `pre`, and running
// allowedActions and applyAgentTurn again (src/engine/replay.ts); the result must match `post`.
// Memories and the transcript are left out to keep the file small.
import type { Heard, PlayerSetup } from './state';

export const SESSION_FORMAT = 'campus-sim-session';
/** Oldest entries are dropped past this, so a long session cannot fill browser storage. */
export const SESSION_MAX = 600;

export type Src = 'llm' | 'fallback';

export interface TurnSnap {
  day: number; minute: number;
  energy: number; hunger: number; stress: number; knowledge: number;
  agent: { rel: number; shared: string[]; giftDay: number; met: boolean; heard: Record<string, Heard> };
  knownFacts: string[];
  invites: Record<string, string>;
  favors: Record<string, { status: string; until?: number }>;
  /** Requests, including whether the engine allowed a yes (RequestState in persuade.ts). */
  requests: Record<string, unknown>;
  /**
   * What decides whether an outing is possible (src/engine/outings.ts): where you are, your money,
   * classes attended, and any outing under way or offered. Missing in sessions recorded before
   * outings existed; those replay with outings off, as they were played.
   */
  place?: { mapId: string; x: number; y: number; money: number; classAttended: Record<string, boolean>;
    outing: unknown; outingOffer: unknown; outingsDone: Record<string, number> };
}

/** What a turn changed, compared on replay. */
export interface TurnDigest {
  rel: number; energy: number; hunger: number; stress: number; knowledge: number;
  shared: string[]; knownFacts: string[]; giftDay: number;
  invites: Record<string, string>;
  favors: Record<string, { status: string; until?: number }>;
  requests: Record<string, string>;
}

export interface TurnEntry {
  kind: 'turn';
  agent: string; day: number; minute: number; exchange: number;
  source: Src;
  /** Actions the engine offered when it applied the turn. */
  allowed: { actions: string[]; argsFor: Record<string, string[]> };
  /** The validated turn (say, action, arg, delta, replies, memory). */
  turn: { say: string; action: string; action_arg: string; relationship_delta: number; replies: string[]; memory: string };
  /** What the engine actually did: the action it executed ('none' if it refused the model's choice). */
  applied: { action: string; arg: string; notes: string[]; end: boolean };
  pre: TurnSnap;
  post: TurnDigest;
  warnings?: string[];
}

export interface ReflectEntry {
  kind: 'reflect'; agent: string; day: number; source: Src;
  reflection: { summary: string; importance: number; note: string; goal: string; text: string };
}

export interface TextsEntry {
  kind: 'texts'; agent: string; day: number; minute: number; source: Src;
  /** What was asked for: the key, the clock times the text may mention and the engine's description. */
  purposes: { key: string; kind: 'invite' | 'favor'; about: string; sendAt: number; times: number[]; scripted: string }[];
  /** Validated drafts that were stored (empty on fallback). */
  drafts: Record<string, string>;
}

export interface VoteEntry {
  kind: 'vote'; vote: string; day: number; minute: number;
  lobbied: Record<string, string>; ballots: Record<string, string>; tally: Record<string, number>; result: string;
  reasons?: Record<string, string>; reasonsSource?: Src;
}

/** The player texted a character and they answered (src/engine/textchat.ts). */
export interface TextReplyEntry {
  kind: 'textReply'; agent: string; day: number; minute: number; source: Src;
  playerText: string;
  /** The validated answer the engine applied (relationship_delta is capped at one point). */
  reply: { say: string; relationship_delta: number; memory: string };
  /** The minute the answer arrives on the player's phone. */
  arrives: number;
  warnings?: string[];
}

export type SessionEntry = TurnEntry | ReflectEntry | TextsEntry | VoteEntry | TextReplyEntry;

export interface SessionRecord {
  format: typeof SESSION_FORMAT;
  version: 1;
  started: string;
  setup: PlayerSetup;
  /** Entries dropped from the front once SESSION_MAX was reached. */
  dropped: number;
  entries: SessionEntry[];
}

export function newSession(setup: PlayerSetup): SessionRecord {
  return { format: SESSION_FORMAT, version: 1, started: new Date().toISOString(), setup: structuredClone(setup), dropped: 0, entries: [] };
}

export function record(session: SessionRecord, e: SessionEntry) {
  session.entries.push(e);
  if (session.entries.length > SESSION_MAX) {
    const n = session.entries.length - SESSION_MAX;
    session.entries.splice(0, n);
    session.dropped += n;
  }
}

export interface SessionSummary { turns: number; llm: number; fallback: number; reflections: number; texts: number; votes: number; textReplies: number }

export function summarize(session: SessionRecord): SessionSummary {
  const t = session.entries.filter((e): e is TurnEntry => e.kind === 'turn');
  return {
    turns: t.length, llm: t.filter((e) => e.source === 'llm').length, fallback: t.filter((e) => e.source === 'fallback').length,
    reflections: session.entries.filter((e) => e.kind === 'reflect').length,
    texts: session.entries.filter((e) => e.kind === 'texts').length,
    votes: session.entries.filter((e) => e.kind === 'vote').length,
    textReplies: session.entries.filter((e) => e.kind === 'textReply').length,
  };
}
