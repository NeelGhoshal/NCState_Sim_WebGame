// Favors characters ask of the player, and the texts characters send. Pure TypeScript.
// The engine decides when a favor can be asked, what it costs, its reward and its deadline;
// a model only chooses to ask (action ask_favor) and writes the words. Doing a favor is
// doFavor() in engine.ts, since it spends time through advance().
import { AGENT_BY_ID, ALL_FAVORS, FAVOR_OWNER, type FavorDef } from '../data/agents';
import { agentWhere } from './schedule';
import type { GameState, TextRef } from './state';
import { type Ev, addMemory, changeRel, clamp, logEvent } from './util';

export const FAVOR_BY_ID: Record<string, FavorDef> = Object.fromEntries(ALL_FAVORS.map((f) => [f.id, f]));
/** Relationship cost of letting someone down after saying yes, and of never answering. */
export const FAVOR_FAILED_REL = -5;
export const FAVOR_IGNORED_REL = -1;

const first = (id: string) => AGENT_BY_ID[id].name.split(' ')[0];
export const draftKey = (ref: TextRef) => `${ref.kind}:${ref.id}`;

/** When the favor is due: its own deadline, or a later one the character agreed to (src/engine/persuade.ts). */
export const favorDeadline = (s: GameState, f: FavorDef): number => s.favors[f.id]?.until ?? f.to;

/** Sends a text: the validated model draft if there is one, otherwise the scripted body. */
export function sendText(s: GameState, from: string, ref: TextRef, scripted: string, evs: Ev[]) {
  const body = s.drafts[draftKey(ref)] || scripted;
  s.texts.push({ from, day: s.day, minute: s.minute, body, read: false, ref });
  evs.push({ kind: 'text', text: `${AGENT_BY_ID[from].name}: ${body}` });
}

/** Can this favor be asked right now, in person or by text? */
export function favorOfferable(s: GameState, f: FavorDef): boolean {
  if (s.favors[f.id]?.status !== 'unoffered' || f.day !== s.day) return false;
  if (s.minute < f.from || s.minute >= f.to) return false;
  return !f.requiresMet || s.agents[FAVOR_OWNER[f.id]].met;
}

export function offerableFavors(s: GameState, agentId: string): string[] {
  return (AGENT_BY_ID[agentId].favors ?? []).filter((f) => favorOfferable(s, f)).map((f) => f.id);
}

/** The character asked (in conversation, after the model chose ask_favor). */
export function askFavor(s: GameState, id: string) {
  const f = FAVOR_BY_ID[id];
  s.favors[id].status = 'pending';
  addMemory(s, FAVOR_OWNER[id], `I asked the player for a favor: ${f.label}.`, 5);
}

export function respondFavor(s: GameState, id: string, accept: boolean): string {
  const f = FAVOR_BY_ID[id];
  const st = s.favors[id];
  if (!f || st?.status !== 'pending') return 'That request is no longer open.';
  const owner = FAVOR_OWNER[id];
  st.status = accept ? 'accepted' : 'declined';
  changeRel(s, owner, accept ? 1 : -1);
  addMemory(s, owner, accept ? `The player agreed to help: ${f.label}.` : `The player said no when I asked: ${f.label}.`, accept ? 5 : 4);
  logEvent(s, `${accept ? 'Agreed to' : 'Said no to'}: ${f.label}`);
  return accept ? `You said you would: ${f.label}.` : `You said no: ${f.label}.`;
}

/**
 * Why the player cannot do this favor right now, or null if they can. Favors are done in
 * person, so the character has to be here, with enough time left before they move on.
 */
export function favorBlocker(s: GameState, id: string): string | null {
  const f = FAVOR_BY_ID[id];
  const st = s.favors[id]?.status;
  if (!f || (st !== 'pending' && st !== 'accepted')) return 'That request is no longer open.';
  const due = favorDeadline(s, f);
  if (s.day !== f.day || s.minute >= due) return 'Too late for that now.';
  const owner = FAVOR_OWNER[id];
  const where = agentWhere(AGENT_BY_ID[owner], s.day, s.minute);
  if (!where || where.entry.mapId !== s.mapId) return `${first(owner)} isn't here.`;
  if (f.need.kind === 'item') {
    if (!(s.flags[f.need.flag] > 0)) return `You need ${f.need.item}.`;
  } else if (where.endsAt - s.minute < f.need.minutes || s.minute + f.need.minutes > due) {
    return `${first(owner)} has to leave before you could finish. It takes ${f.need.minutes} minutes.`;
  }
  return null;
}

/** The reward, once the cost has been paid. */
export function completeFavor(s: GameState, id: string, evs: Ev[]) {
  const f = FAVOR_BY_ID[id];
  const owner = FAVOR_OWNER[id];
  s.favors[id].status = 'done';
  changeRel(s, owner, f.reward.rel);
  if (f.reward.knowledge) s.knowledge = clamp(s.knowledge + f.reward.knowledge, 0, 100);
  if (f.reward.stress) s.stress = clamp(s.stress + f.reward.stress, 0, 100);
  addMemory(s, owner, f.doneMemory, 7);
  logEvent(s, `Did a favor: ${f.label}`);
  evs.push({ kind: 'toast', text: `${f.label}: done. ${first(owner)} won't forget it.` });
}

function closeFavor(s: GameState, f: FavorDef, evs: Ev[]) {
  const st = s.favors[f.id];
  const owner = FAVOR_OWNER[f.id];
  if (st.status === 'accepted') {
    st.status = 'failed';
    changeRel(s, owner, FAVOR_FAILED_REL);
    s.stress = clamp(s.stress + 3, 0, 100);
    addMemory(s, owner, f.failedMemory, 7);
    logEvent(s, `Let ${first(owner)} down: ${f.label}`);
    evs.push({ kind: 'toast', text: `You never got to it: ${f.label}. ${first(owner)} noticed.` });
  } else if (st.status === 'pending') {
    st.status = 'expired';
    changeRel(s, owner, FAVOR_IGNORED_REL);
    addMemory(s, owner, `The player never answered when I asked: ${f.label}.`, 4);
  }
}

/** Runs every game minute: favors asked by text, and deadlines. */
export function favorTick(s: GameState, evs: Ev[]) {
  for (const f of ALL_FAVORS) {
    if (f.day !== s.day) continue;
    if (f.textAt === s.minute && favorOfferable(s, f)) {
      s.favors[f.id].status = 'pending';
      sendText(s, FAVOR_OWNER[f.id], { kind: 'favor', id: f.id }, f.textBody, evs);
    }
    if (s.minute === favorDeadline(s, f)) closeFavor(s, f, evs);
  }
}

/** Going to bed settles the day's open favors, even before their deadline. */
export function closeDayFavors(s: GameState) {
  for (const f of ALL_FAVORS) if (f.day === s.day) closeFavor(s, f, []);
}

/** Favors the player still owes someone, for the phone. */
export function openFavors(s: GameState): FavorDef[] {
  return ALL_FAVORS.filter((f) => f.day === s.day && (s.favors[f.id]?.status === 'pending' || s.favors[f.id]?.status === 'accepted'));
}
