// Group decisions settled offscreen: a club vote. Pure TypeScript.
//
// Each voter's ballot comes from engine rules: how much they like each option (data), a small
// stable roll (`chance`), and the player's lobbying. Lobbying a character in conversation pulls
// their vote toward the player's pick by an amount set by the relationship (it backfires below
// 30). Characters who were won over carry the pick to the members the player never meets: the
// club lead counts most. A player who joined the club casts their own ballot. The engine tallies
// at the closing time, posts the result to the feed, and the winning option changes the
// follow-up event. A model may write each voter's one-line reason afterwards; it never changes
// a ballot.
import { AGENT_BY_ID } from '../data/agents';
import { VOTES, type VoteDef } from '../data/votes';
import type { GameState } from './state';
import { type VoteEntry, record } from './session';
import { type Ev, addMemory, chance, changeRel, clamp, logEvent } from './util';

export interface VoteState {
  status: 'open' | 'settled';
  /** Which option the player argued for with each character voter. */
  lobbied: Record<string, string>;
  /** The player's own ballot, if they are a member. */
  ballot?: string;
  ballots?: Record<string, string>;
  tally?: Record<string, number>;
  result?: string;
  bonusDone?: boolean;
  /** One line per voter on why, model-written or scripted. Words only. */
  reasons?: Record<string, string>;
  reasonsSource?: 'llm' | 'fallback';
  reasonsAsked?: boolean;
}

export const VOTE_BY_ID: Record<string, VoteDef> = Object.fromEntries(VOTES.map((v) => [v.id, v]));
export const NOISE = 0.3;
export const LEAD_PULL = 0.25;
export const MEMBER_PULL = 0.15;

export function newVotes(): Record<string, VoteState> {
  return Object.fromEntries(VOTES.map((v) => [v.id, { status: 'open' as const, lobbied: {} }]));
}

export const voterName = (def: VoteDef, id: string) => AGENT_BY_ID[id]?.name ?? def.members.find((m) => m.id === id)?.name ?? id;
const first = (def: VoteDef, id: string) => voterName(def, id).split(' ')[0];
export const optionLabel = (def: VoteDef, id: string) => def.options.find((o) => o.id === id)?.label ?? id;

export function voteOpen(s: GameState, def: VoteDef): boolean {
  return s.votes[def.id]?.status === 'open' && s.day === def.day && s.minute >= def.opens && s.minute < def.closes;
}

export const isMember = (s: GameState, def: VoteDef) => !def.memberIf || s.invites[def.memberIf]?.status === 'attended';

/** Open votes this character has a ballot in, so the player can argue for an option. */
export function lobbyable(s: GameState, agentId: string): VoteDef[] {
  return VOTES.filter((v) => v.voters.includes(agentId) && voteOpen(s, v));
}

/** The player argues for an option with a voter. Happens inside an exchange the caller already paid for. */
export function lobby(s: GameState, voteId: string, agentId: string, optionId: string): string | null {
  const def = VOTE_BY_ID[voteId];
  if (!def || !voteOpen(s, def) || !def.voters.includes(agentId) || !def.options.some((o) => o.id === optionId)) return null;
  s.votes[voteId].lobbied[agentId] = optionId;
  addMemory(s, agentId, `The player argued that the club should build ${optionLabel(def, optionId)}.`, 4);
  logEvent(s, `Argued for ${optionLabel(def, optionId)} with ${voterName(def, agentId)}`);
  return `You make the case for ${optionLabel(def, optionId)}. ${first(def, agentId)} will vote at ${fmt(def.closes)}.`;
}

/** Members cast their own ballot, any time before it closes. */
export function castVote(s: GameState, voteId: string, optionId: string): string | null {
  const def = VOTE_BY_ID[voteId];
  if (!def || !voteOpen(s, def) || !isMember(s, def) || !def.options.some((o) => o.id === optionId)) return null;
  s.votes[voteId].ballot = optionId;
  return `Your vote: ${optionLabel(def, optionId)}.`;
}

const fmt = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440, hh = Math.floor(m / 60);
  return `${hh % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`;
};

/** Every ballot, from the rules above. Same state in, same ballots out. */
export function ballots(s: GameState, def: VoteDef): Record<string, string> {
  const st = s.votes[def.id];
  const chars = def.voters.filter((v) => AGENT_BY_ID[v]);
  const members = def.voters.filter((v) => !AGENT_BY_ID[v]);
  const pick = (voter: string, bonus: (o: string) => number) => {
    let best = def.options[0].id, top = -Infinity;
    for (const o of def.options) {
      const score = (def.prefs[voter]?.[o.id] ?? 0.5) + chance('vote', def.id, voter, o.id) * NOISE + bonus(o.id);
      if (score > top) { top = score; best = o.id; }
    }
    return best;
  };
  const out: Record<string, string> = {};
  for (const v of chars) {
    const pushed = st.lobbied[v];
    const pull = (clamp(s.agents[v]?.rel ?? 50, 0, 100) - 30) / 60;
    out[v] = pick(v, (o) => (o === pushed ? pull : 0));
  }
  // Characters the player won over pass the pick on to the members.
  const carried: Record<string, number> = {};
  for (const v of chars) {
    if (st.lobbied[v] && out[v] === st.lobbied[v]) carried[out[v]] = (carried[out[v]] ?? 0) + (v === def.lead ? LEAD_PULL : MEMBER_PULL);
  }
  for (const m of members) out[m] = pick(m, (o) => carried[o] ?? 0);
  if (isMember(s, def) && st.ballot) out.player = st.ballot;
  return out;
}

/** Most votes wins; a tie goes to the lead's ballot, then to the first option listed. */
export function tallyVotes(def: VoteDef, b: Record<string, string>): { tally: Record<string, number>; result: string } {
  const tally: Record<string, number> = Object.fromEntries(def.options.map((o) => [o.id, 0]));
  for (const o of Object.values(b)) tally[o]++;
  const top = Math.max(...Object.values(tally));
  const tied = def.options.map((o) => o.id).filter((o) => tally[o] === top);
  const result = tied.length === 1 ? tied[0] : tied.includes(b[def.lead]) ? b[def.lead] : tied[0];
  return { tally, result };
}

/** Scripted reasons, used until (or instead of) a model-written line. */
export function scriptedReasons(def: VoteDef, b: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of def.voters) {
    const o = def.options.find((x) => x.id === b[v]);
    if (o) out[v] = o.pitch;
  }
  return out;
}

export function settleVote(s: GameState, def: VoteDef, evs: Ev[]) {
  const st = s.votes[def.id];
  if (st.status !== 'open') return;
  const b = ballots(s, def);
  const { tally, result } = tallyVotes(def, b);
  Object.assign(st, { status: 'settled', ballots: b, tally, result, reasons: scriptedReasons(def, b), reasonsSource: 'fallback' });
  const counts = def.options.map((o) => tally[o.id]).sort((x, y) => y - x);
  const text = `${first(def, def.lead)}: The vote is in, ${counts[0]} to ${counts.slice(1).join(' to ')}. We are building ${optionLabel(def, result)}.`;
  s.feed.push({ day: s.day, minute: s.minute, text });
  evs.push({ kind: 'feed', text });
  logEvent(s, `${def.question} The club picked ${optionLabel(def, result)}`);
  record(s.session, {
    kind: 'vote', vote: def.id, day: s.day, minute: s.minute, lobbied: { ...st.lobbied }, ballots: { ...b }, tally: { ...tally },
    result, reasons: { ...st.reasons }, reasonsSource: 'fallback',
  });
  // Characters remember whether the player's side won.
  for (const [v, o] of Object.entries(st.lobbied)) {
    if (!AGENT_BY_ID[v]) continue;
    const won = o === result;
    if (won && b[v] === o) changeRel(s, v, 1);
    addMemory(s, v, won ? `The player pushed for ${optionLabel(def, o)} and it won the vote.` : `The player pushed for ${optionLabel(def, o)}, but the club went with ${optionLabel(def, result)}.`, 4);
  }
}

/** Runs every game minute: settles at closing time (or the next morning, if the player slept first) and pays the follow-up bonus. */
export function voteTick(s: GameState, evs: Ev[]) {
  for (const def of VOTES) {
    const st = s.votes[def.id];
    if (!st) continue;
    if (st.status === 'open' && ((s.day === def.day && s.minute >= def.closes) || s.day > def.day)) settleVote(s, def, evs);
    if (st.status === 'settled' && !st.bonusDone && def.event && s.invites[def.event]?.status === 'attended') {
      st.bonusDone = true;
      const o = def.options.find((x) => x.id === st.result)!;
      if (o.effect.knowledge) s.knowledge = clamp(s.knowledge + o.effect.knowledge, 0, 100);
      if (o.effect.stress) s.stress = clamp(s.stress + o.effect.stress, 0, 100);
      if (o.effect.rel) changeRel(s, def.lead, o.effect.rel);
      evs.push({ kind: 'toast', text: `You built ${o.label}: ${o.effectText}.` });
      logEvent(s, `Built ${o.label} with the club`);
    }
  }
}

/** Stores reasons that passed validation. Words only: ballots and the result are already fixed. */
export function setVoteReasons(s: GameState, voteId: string, reasons: Record<string, string>, source: 'llm' | 'fallback') {
  const st = s.votes[voteId];
  if (!st || st.status !== 'settled') return;
  const def = VOTE_BY_ID[voteId];
  const keep = Object.fromEntries(Object.entries(reasons).filter(([v, line]) => def.voters.includes(v) && line));
  st.reasons = { ...st.reasons, ...keep };
  st.reasonsSource = source;
  // Keep the session record in step with the words shown.
  const e = s.session.entries.find((x): x is VoteEntry => x.kind === 'vote' && x.vote === voteId);
  if (e) { e.reasons = { ...st.reasons }; e.reasonsSource = source; }
}
