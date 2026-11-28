// Persuasion with history: the player asks a character for something. Pure TypeScript.
//
// The engine decides everything that matters: which requests exist right now, whether the
// character is even able to say yes, the odds (from the relationship, favors done and failed,
// invitations kept and missed, earlier requests and charisma, capped both ways), and what a yes
// or a no does. Whether a yes is on the table is a stable roll (`chance`), so a replay matches
// and asking twice is not a reroll: each request can be asked once. A model only picks
// agree_request or refuse_request from the actions the engine allows, and words the answer.
import { AGENT_BY_ID, ALL_FAVORS, ALL_INVITES, FAVOR_OWNER, INVITE_OWNER } from '../data/agents';
import { CLASS_BY_ID } from '../data/classes';
import { FAVOR_BY_ID, favorDeadline } from './favors';
import { agentWhere } from './schedule';
import type { GameState } from './state';
import { type Ev, addMemory, chance, clamp, logEvent } from './util';

export type RequestKind = 'extension' | 'excuse' | 'notes';
export type RequestStatus = 'asked' | 'agreed' | 'refused';
export interface RequestState {
  kind: RequestKind; agent: string; status: RequestStatus; day: number; minute: number;
  odds: number;
  /** Settled by the roll when asked: whether this character is willing to say yes at all. */
  canAgree: boolean;
  label: string; ask: string;
}

export interface RequestOption {
  id: string;
  kind: RequestKind;
  agent: string;
  /** Short, for the button ("More time: Bring Maya a notebook"). */
  label: string;
  /** What the player is asking, in plain words, for the prompt. */
  ask: string;
  /** What the player says when they ask. */
  line: string;
  odds: number;
}

/** Starting odds by request type, before history. Balancing placeholders. */
export const REQUEST_BASE: Record<RequestKind, number> = { extension: 0.55, excuse: 0.5, notes: 0.3 };
export const ODDS_MIN = 0.05;
export const ODDS_MAX = 0.9;
/** How much later an extension pushes a favor's deadline, at most. */
export const EXTENSION_MIN = 60;
/** An asked request must be answered in the next exchange; after this it lapses and can be asked again. */
const ASK_WINDOW = 15;
/** Classmates who could lend notes, by class id. Dev is in the player's CH 101 section. */
export const CLASSMATES: Record<string, string[]> = { ch101: ['dev'] };

const first = (id: string) => AGENT_BY_ID[id].name.split(' ')[0];

/** What the player has done for and to this character so far. */
export function historyWith(s: GameState, agentId: string) {
  const favors = ALL_FAVORS.filter((f) => FAVOR_OWNER[f.id] === agentId).map((f) => s.favors[f.id]?.status);
  const invites = ALL_INVITES.filter((i) => INVITE_OWNER[i.id] === agentId).map((i) => s.invites[i.id]?.status);
  const granted = Object.values(s.requests).filter((r) => r.agent === agentId && r.status === 'agreed').length;
  return {
    favorsDone: favors.filter((x) => x === 'done').length,
    favorsFailed: favors.filter((x) => x === 'failed').length,
    attended: invites.filter((x) => x === 'attended').length,
    missed: invites.filter((x) => x === 'missed').length,
    granted,
  };
}

/** Chance this character is willing to say yes. */
export function requestOdds(s: GameState, agentId: string, kind: RequestKind): number {
  const h = historyWith(s, agentId);
  const p = REQUEST_BASE[kind]
    + (s.agents[agentId].rel - 50) / 100
    + 0.12 * h.favorsDone - 0.18 * h.favorsFailed
    + 0.08 * h.attended - 0.15 * h.missed
    - 0.1 * h.granted
    + 0.03 * (s.setup.traits.charisma - 5);
  return Math.round(clamp(p, ODDS_MIN, ODDS_MAX) * 100) / 100;
}

export const oddsLabel = (p: number) => (p >= 0.7 ? 'good chance' : p >= 0.45 ? 'could go either way' : p >= 0.25 ? 'a stretch' : 'long shot');

/** Is a request still open to ask (never asked, or asked and left unanswered for too long)? */
function askable(s: GameState, id: string): boolean {
  const r = s.requests[id];
  return !r || (r.status === 'asked' && (r.day !== s.day || s.minute - r.minute > ASK_WINDOW));
}

/** The later deadline an extension would give, or null when the character will not be around for it. */
export function extensionUntil(s: GameState, favorId: string): number | null {
  const f = FAVOR_BY_ID[favorId];
  const due = favorDeadline(s, f);
  const owner = AGENT_BY_ID[FAVOR_OWNER[favorId]];
  // The favor is done in person, so the new deadline has to fall while they are still on the map.
  for (let to = due + EXTENSION_MIN; to >= due + 20; to -= 10) {
    const w = agentWhere(owner, s.day, to - 10);
    if (w?.entry.mapId && w.entry.spot) return to;
  }
  return null;
}

const fmt = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440, hh = Math.floor(m / 60);
  return `${hh % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`;
};

/** Everything the player could ask this character for right now. */
export function requestOptions(s: GameState, agentId: string): RequestOption[] {
  const out: RequestOption[] = [];
  const add = (o: Omit<RequestOption, 'agent' | 'odds'>) => { if (askable(s, o.id)) out.push({ ...o, agent: agentId, odds: requestOdds(s, agentId, o.kind) }); };
  for (const f of ALL_FAVORS) {
    if (FAVOR_OWNER[f.id] !== agentId || f.day !== s.day || s.favors[f.id]?.status !== 'accepted') continue;
    if (s.minute >= favorDeadline(s, f)) continue;
    const until = extensionUntil(s, f.id);
    if (until === null) continue;
    add({
      id: `extension:${f.id}`, kind: 'extension', label: `More time: ${f.label}`,
      ask: `The player said yes to a favor for you (${f.label}) and is asking for more time: until ${fmt(until)} instead of ${fmt(favorDeadline(s, f))}.`,
      line: `About the favor: could I have until ${fmt(until)}? I haven't forgotten.`,
    });
  }
  for (const inv of ALL_INVITES) {
    if (INVITE_OWNER[inv.id] !== agentId || inv.day !== s.day || s.invites[inv.id]?.status !== 'accepted' || s.minute >= inv.from) continue;
    add({
      id: `excuse:${inv.id}`, kind: 'excuse', label: `Rain check: ${inv.label}`,
      ask: `The player said yes to ${inv.label} at ${fmt(inv.from)} and is asking to be let off without it counting against them.`,
      line: `I said I'd come to ${inv.label}, but can I take a rain check? I'm sorry.`,
    });
  }
  for (const [classId, mates] of Object.entries(CLASSMATES)) {
    const c = CLASS_BY_ID[classId];
    if (!c || !mates.includes(agentId) || !c.days.includes(s.day) || s.minute < c.to || s.classAttended[`${classId}:${s.day}`]) continue;
    add({
      id: `notes:${classId}:${s.day}`, kind: 'notes', label: `Borrow ${c.code} notes`,
      ask: `The player missed ${c.code} today and is asking to copy your notes from the lecture.`,
      line: `I missed ${c.code} today. Any chance I could copy your notes?`,
    });
  }
  return out;
}

/**
 * The player asks. Records the request and settles, by a stable roll, whether this character is
 * willing to say yes. The answer comes in their next turn (agree_request or refuse_request).
 */
export function askRequest(s: GameState, agentId: string, id: string): RequestOption | null {
  const o = requestOptions(s, agentId).find((x) => x.id === id);
  if (!o) return null;
  const canAgree = chance('request', id, agentId) < o.odds;
  s.requests[id] = { kind: o.kind, agent: agentId, status: 'asked', day: s.day, minute: s.minute, odds: o.odds, canAgree, label: o.label, ask: o.ask };
  logEvent(s, `Asked ${AGENT_BY_ID[agentId].name}: ${o.label}`);
  return o;
}

/** The request this character has to answer now, if any. */
export function openRequest(s: GameState, agentId: string): string | null {
  for (const [id, r] of Object.entries(s.requests)) {
    if (r.agent === agentId && r.status === 'asked' && r.day === s.day && s.minute - r.minute <= ASK_WINDOW) return id;
  }
  return null;
}

/** The actions a character may take while a request is open: refuse always, agree only if the roll allowed it. */
export function requestActions(s: GameState, agentId: string): string[] | null {
  const id = openRequest(s, agentId);
  if (!id) return null;
  return s.requests[id].canAgree ? ['agree_request', 'refuse_request'] : ['refuse_request'];
}

/** Applies the answer. Returns a note for the conversation. */
export function settleRequest(s: GameState, id: string, agree: boolean, evs: Ev[] = []): string {
  const r = s.requests[id];
  if (!r || r.status !== 'asked') return '';
  const yes = agree && r.canAgree;
  r.status = yes ? 'agreed' : 'refused';
  const who = first(r.agent);
  const [, ref] = id.split(':');
  if (r.kind === 'extension') {
    const f = FAVOR_BY_ID[ref];
    if (yes) {
      const until = extensionUntil(s, ref) ?? favorDeadline(s, f);
      s.favors[ref].until = until;
      addMemory(s, r.agent, `The player asked for more time on ${f.label}. I gave them until ${fmt(until)}.`, 4);
      logEvent(s, `${who} gave you until ${fmt(until)}: ${f.label}`);
      return `${who} agreed. New deadline: ${fmt(until)}.`;
    }
    s.stress = clamp(s.stress + 2, 0, 100);
    addMemory(s, r.agent, `The player asked for more time on ${f.label}. I said no.`, 4);
    return `${who} said no. Still due by ${fmt(favorDeadline(s, f))}.`;
  }
  if (r.kind === 'excuse') {
    const inv = ALL_INVITES.find((i) => i.id === ref)!;
    if (yes) {
      s.invites[ref].status = 'declined';
      addMemory(s, r.agent, `The player asked for a rain check on ${inv.label} ahead of time. Fair enough.`, 4);
      logEvent(s, `${who} let you off: ${inv.label}`);
      evs.push({ kind: 'toast', text: `${who} let you off ${inv.label}.` });
      return `${who} let you off. It won't count as missed.`;
    }
    addMemory(s, r.agent, `The player tried to back out of ${inv.label}. I told them I am counting on them.`, 5);
    return `${who} is still counting on you: ${inv.label} at ${fmt(inv.from)}.`;
  }
  // notes
  const c = CLASS_BY_ID[ref];
  if (yes) {
    const gain = Math.round((3 + s.setup.traits.academics * 0.3) * 10) / 10;
    s.knowledge = clamp(s.knowledge + gain, 0, 100);
    addMemory(s, r.agent, `I let the player copy my ${c?.code ?? 'class'} notes. They owe me.`, 5);
    logEvent(s, `Copied ${who}'s ${c?.code ?? 'class'} notes`);
    return `${who} hands over the notes. Knowledge +${gain}.`;
  }
  addMemory(s, r.agent, `The player missed ${c?.code ?? 'class'} and wanted my notes. I said no.`, 4);
  return `${who} keeps the notes.`;
}

/** Requests left unanswered when a conversation ends lapse, so they can be asked again. */
export function dropOpenRequests(s: GameState, agentId: string) {
  for (const [id, r] of Object.entries(s.requests)) if (r.agent === agentId && r.status === 'asked') delete s.requests[id];
}
