// Texting characters back. The player can send a short text to anyone they have met; the
// character answers by text a few minutes later. The engine owns the rules: who can be texted,
// how many texts a day, what it costs, when the answer arrives, and what an answer may change
// (a nudge of at most one relationship point and a memory). The model only writes the words of
// the answer; it cannot invite, ask favors or move any other number by text. Pure TypeScript.
import { AGENT_BY_ID, ALL_INVITES, INVITE_OWNER } from '../data/agents';
import { advance, fmtTime } from './engine';
import { FAVOR_BY_ID, favorDeadline } from './favors';
import { agentWhere } from './schedule';
import { type GameState, type TextMsg, WAKE } from './state';
import { type Ev, addMemory, chance, changeRel, clamp, logEvent } from './util';

export const TEXTING = {
  /** Texts the player can send each character per day. */
  perDay: 3,
  /** Minutes of your time to write one. */
  cost: 1,
  /** Characters answer between `minDelay` and `minDelay + spread` minutes later; later when busy. */
  minDelay: 2, spread: 8, busyDelay: 25,
  /** Nobody answers after this (1 AM). */
  lastReply: 25 * 60,
  maxLength: 200,
};

export interface TextReply { say: string; relationship_delta: number; memory: string }

const visible = (s: GameState, t: TextMsg) => t.day < s.day || (t.day === s.day && t.minute <= s.minute);

/** The texts between the player and one character that have arrived, oldest first. */
export function thread(s: GameState, id: string): TextMsg[] {
  return s.texts.filter((t) => t.from === id && visible(s, t));
}

/** Texts the player has sent this character today. */
export function sentToday(s: GameState, id: string): number {
  return s.texts.filter((t) => t.from === id && t.mine && t.day === s.day).length;
}

/** Why the player cannot text this character now, or null. */
export function textBlocker(s: GameState, id: string): string | null {
  const def = AGENT_BY_ID[id];
  const first = def.name.split(' ')[0];
  if (!s.agents[id].met) return `You do not have ${first}'s number yet. Talk to them first.`;
  if (s.minute < WAKE || s.minute >= TEXTING.lastReply) return `It is late. ${first} is asleep.`;
  if (sentToday(s, id) >= TEXTING.perDay) return `You have texted ${first} enough today. Do not be that person.`;
  // Waiting on an answer: the last text in the thread (arrived or not) is yours
  const all = s.texts.filter((t) => t.from === id);
  if (all.length && all[all.length - 1].mine) return `Wait for ${first} to answer.`;
  return null;
}

/** Sends the player's text. Costs a minute. The answer comes from receiveReply. */
export function sendPlayerText(s: GameState, id: string, body: string): { ok: boolean; msg: string; events: Ev[] } {
  const why = textBlocker(s, id);
  if (why) return { ok: false, msg: why, events: [] };
  const text = body.trim().slice(0, TEXTING.maxLength);
  if (!text) return { ok: false, msg: 'Type something first.', events: [] };
  s.texts.push({ from: id, day: s.day, minute: s.minute, body: text, read: true, mine: true });
  const events = advance(s, TEXTING.cost);
  logEvent(s, `Texted ${AGENT_BY_ID[id].name}`);
  return { ok: true, msg: 'Sent.', events };
}

/** When the answer arrives: a few minutes, longer if they are in class or out, never after 1 AM. */
export function replyMinute(s: GameState, id: string): number {
  let delay = TEXTING.minDelay + Math.floor(chance('textreply', id, s.day, s.minute) * (TEXTING.spread + 1));
  const where = agentWhere(AGENT_BY_ID[id], s.day, s.minute);
  if (!where || where.entry.mapId === null) delay += TEXTING.busyDelay;
  return Math.min(s.minute + delay, TEXTING.lastReply);
}

/**
 * Delivers a validated answer: queued to arrive at replyMinute, at most one point of relationship
 * either way, and a memory of the exchange for later conversations.
 */
export function receiveReply(s: GameState, id: string, playerText: string, reply: TextReply): TextMsg {
  const msg: TextMsg = { from: id, day: s.day, minute: replyMinute(s, id), body: reply.say.slice(0, 280), read: false };
  s.texts.push(msg);
  changeRel(s, id, clamp(Math.round(reply.relationship_delta), -1, 1));
  addMemory(s, id, reply.memory || `The player texted me: "${playerText.slice(0, 80)}"`, 3);
  return msg;
}

/** Clock times a text answer may mention: this character's plans and deadlines with the player today. */
export function textTimes(s: GameState, id: string): number[] {
  const out: number[] = [];
  for (const inv of ALL_INVITES) {
    if (INVITE_OWNER[inv.id] !== id || inv.day !== s.day) continue;
    if (['pending', 'accepted'].includes(s.invites[inv.id].status)) out.push(inv.from, inv.to);
  }
  for (const f of AGENT_BY_ID[id].favors ?? []) {
    if (f.day === s.day && ['pending', 'accepted'].includes(s.favors[f.id].status)) out.push(favorDeadline(s, FAVOR_BY_ID[f.id]));
  }
  return out;
}

/** Plans with the player today, in words, for the prompt. */
export function textPlans(s: GameState, id: string): string[] {
  const out: string[] = [];
  for (const inv of ALL_INVITES) {
    if (INVITE_OWNER[inv.id] !== id || inv.day !== s.day) continue;
    const st = s.invites[inv.id].status;
    if (st !== 'unoffered') out.push(`${inv.label}: invited for ${fmtTime(inv.from)}, the player's answer: ${st}`);
  }
  for (const f of AGENT_BY_ID[id].favors ?? []) {
    const st = s.favors[f.id].status;
    if (f.day === s.day && st !== 'unoffered') out.push(`Favor "${f.label}" due ${fmtTime(favorDeadline(s, FAVOR_BY_ID[f.id]))}: ${st}`);
  }
  return out;
}
