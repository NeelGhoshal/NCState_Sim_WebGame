// Outings: going somewhere with a character as a small mission. A character may suggest one in
// conversation, or agree when you ask, but only from what this module says is possible right now:
// it fits them, they are free long enough, you have nothing on, the place is open, you can pay.
// When nothing is possible, the conversation is told so and never brings it up.
//
// Accepting starts the mission: they walk with you (agentHere reports them beside you), a route
// is drawn, and arriving makes it happen: time passes, costs and effects apply, they remember it.
// You can cancel at any point; running out of time cancels it too.
import { AGENT_BY_ID } from '../data/agents';
import { OUTING_BY_ID, OUTINGS, type OutingDef } from '../data/outings';
import { MAPS } from '../maps/index';
import { advance, fmtMoney, fmtTime, upcoming } from './engine';
import { agentWhere } from './schedule';
import type { GameState } from './state';
import { type Ev, type Result, addMemory, changeRel, clamp, logEvent } from './util';

export interface OutingState {
  agent: string;
  id: string;
  /** Minutes since day 0 when you set off, and when they give up on it. */
  startedAt: number;
  deadline: number;
}

/** Below this relationship a character will not go anywhere with you. */
export const OUTING_MIN_REL = 25;
/** Extra minutes, on top of the walk, before they give up waiting. */
const SLACK = 15;

const now = (s: GameState) => s.day * 1440 + s.minute;
const firstName = (id: string) => AGENT_BY_ID[id].name.split(' ')[0];

/** Where an outing happens, as an area on a map (tiles), or null if the map has no such place. */
export function outingTarget(o: OutingDef): { mapId: string; x: number; y: number; w: number; h: number } | null {
  const m = MAPS[o.place.mapId];
  if (!m) return null;
  if (o.place.spot) {
    const p = m.spots[o.place.spot];
    return p ? { mapId: m.id, x: p.x, y: p.y, w: 1, h: 1 } : null;
  }
  const it = m.interactables.find((i) => (!o.place.ref || i.ref === o.place.ref) && (!o.place.kind || i.kind === o.place.kind) && (o.place.kind || o.place.ref));
  return it ? { mapId: m.id, x: it.x, y: it.y, w: it.w, h: it.h } : null;
}

/**
 * Game minutes to walk there from where you are: distance at the clock's walking pace on the
 * same map, and a fixed allowance for going in or out of a building or between floors.
 */
export function travelMinutes(s: GameState, o: OutingDef): number {
  const t = outingTarget(o);
  if (!t) return 99;
  const here = MAPS[s.mapId];
  if (t.mapId === s.mapId) {
    const d = Math.hypot(t.x - s.x, t.y - s.y);
    return Math.max(1, Math.ceil(d / (here.outdoor ? 15 : 10)));
  }
  const talley = (id: string) => id.startsWith('talley');
  if (talley(t.mapId) && talley(s.mapId)) return 3;
  return t.mapId === 'campus' || s.mapId === 'campus' ? 10 : 14;
}

/** Why you cannot go on this outing with this character right now, or null when you can. */
export function outingBlocker(s: GameState, agentId: string, o: OutingDef): string | null {
  const who = firstName(agentId);
  if (!o.with.includes(agentId)) return `${who} is not into that.`;
  if (s.outing) return `You are already out with ${firstName(s.outing.agent)}.`;
  if (s.outingsDone[agentId] === s.day) return `You already went out with ${who} today.`;
  if (!outingTarget(o)) return 'There is no such place here.';
  const where = agentWhere(AGENT_BY_ID[agentId], s.day, s.minute);
  if (!where || where.entry.mapId !== s.mapId) return `${who} is not here.`;
  if (where.entry.fixed) return `${who} cannot leave right now.`;
  if (s.agents[agentId].rel < OUTING_MIN_REL) return `You do not know ${who} well enough yet.`;
  const travel = travelMinutes(s, o);
  const need = travel + o.minutes;
  if (where.endsAt - s.minute < need + 5) return `${who} has to be somewhere soon.`;
  if (s.minute + need > 23 * 60) return 'It is too late for that.';
  if (o.open && (s.minute + travel < o.open[0] || s.minute + need > o.open[1])) return `${o.place.name} is not open then.`;
  if (s.money < o.cost) return `You cannot afford it (${fmtMoney(o.cost)}).`;
  if (s.energy < 10) return 'You are too tired.';
  const clash = upcoming(s).find((u) => (!u.status || u.status === 'pending' || u.status === 'accepted') && u.minute > s.minute && u.minute < s.minute + need + 10);
  if (clash) return `You have ${clash.label} at ${fmtTime(clash.minute)}.`;
  return null;
}

/** Outing ids possible with this character right now. Empty means: do not bring it up. */
export function outingOptions(s: GameState, agentId: string): string[] {
  return OUTINGS.filter((o) => !outingBlocker(s, agentId, o)).map((o) => o.id);
}

/** The character suggested one (or agreed to the player's idea): it waits on the player's answer. */
export function offerOuting(s: GameState, agentId: string, id: string): string {
  s.outingOffer = { agent: agentId, id };
  return `${firstName(agentId)} is up for it: ${OUTING_BY_ID[id].label}.`;
}

/** Accept or decline the offer. Accepting starts the walk. */
export function respondOuting(s: GameState, accept: boolean): Result {
  const off = s.outingOffer;
  if (!off) return { ok: false, msg: 'That offer is no longer open.', events: [] };
  s.outingOffer = null;
  const o = OUTING_BY_ID[off.id];
  if (!accept) {
    addMemory(s, off.agent, `The player passed on the idea to ${o.label.toLowerCase()}.`, 3);
    return { ok: true, msg: 'Maybe another time.', events: [] };
  }
  return startOuting(s, off.agent, off.id);
}

export function startOuting(s: GameState, agentId: string, id: string): Result {
  const o = OUTING_BY_ID[id];
  const why = o ? outingBlocker(s, agentId, o) : 'No such outing.';
  if (why) return { ok: false, msg: why, events: [] };
  const travel = travelMinutes(s, o);
  s.outing = { agent: agentId, id, startedAt: now(s), deadline: now(s) + travel * 2 + SLACK };
  logEvent(s, `Set off with ${AGENT_BY_ID[agentId].name}: ${o.label}`);
  return { ok: true, msg: `${firstName(agentId)} walks with you. Lead the way to ${o.place.name} (about ${travel} min).`, events: [] };
}

/** Whether you have reached the place, with them in tow. */
export function atOuting(s: GameState): boolean {
  const out = s.outing;
  if (!out) return false;
  const t = outingTarget(OUTING_BY_ID[out.id]);
  if (!t || t.mapId !== s.mapId) return false;
  const dx = Math.max(t.x - s.x, 0, s.x - (t.x + t.w - 1)), dy = Math.max(t.y - s.y, 0, s.y - (t.y + t.h - 1));
  return Math.max(dx, dy) <= 2;
}

/** You arrived: it happens. Time passes, you pay, the effects apply, and they remember it. */
export function finishOuting(s: GameState): Result {
  const out = s.outing;
  if (!out) return { ok: false, msg: '', events: [] };
  const o = OUTING_BY_ID[out.id];
  const who = firstName(out.agent);
  s.outing = null;
  s.outingsDone[out.agent] = s.day;
  const events: Ev[] = advance(s, o.minutes);
  if (o.cost) {
    s.money = Math.round((s.money - o.cost) * 100) / 100;
    s.txns.push({ day: s.day, minute: s.minute, label: o.place.name, amount: -o.cost });
  }
  const e = o.effects;
  s.stress = clamp(s.stress + e.stress, 0, 100);
  s.energy = clamp(s.energy + e.energy, 0, 100);
  s.hunger = clamp(s.hunger + e.hunger, 0, 100);
  s.knowledge += e.knowledge;
  changeRel(s, out.agent, e.rel);
  const a = s.agents[out.agent];
  a.battery = Math.min(AGENT_BY_ID[out.agent].battery, a.battery + 1);
  addMemory(s, out.agent, `The player and I ${o.did}.`, 7);
  logEvent(s, `${o.did[0].toUpperCase()}${o.did.slice(1)} with ${AGENT_BY_ID[out.agent].name}`);
  return { ok: true, msg: `You and ${who} ${o.did}.${o.cost ? ` (${fmtMoney(o.cost)})` : ''}`, events };
}

/** Called off: by you (they are a little let down), or because it took too long. */
export function cancelOuting(s: GameState, why: 'player' | 'late'): Result {
  const out = s.outing;
  if (!out) return { ok: false, msg: 'You are not out with anyone.', events: [] };
  const o = OUTING_BY_ID[out.id];
  const who = firstName(out.agent);
  s.outing = null;
  changeRel(s, out.agent, why === 'player' ? -2 : -1);
  addMemory(s, out.agent, why === 'player'
    ? `The player called off our plan to ${o.label.toLowerCase()} on the way.`
    : `We set off to ${o.label.toLowerCase()} but never got there.`, 4);
  logEvent(s, `Called off: ${o.label} with ${AGENT_BY_ID[out.agent].name}`);
  return {
    ok: false,
    msg: why === 'player' ? `You call it off. ${who} heads back.` : `${who} had to go: you never made it to ${o.place.name}.`,
    events: [],
  };
}

/** Each tick: arrived, or out of time. Null when nothing happened. */
export function outingTick(s: GameState): Result | null {
  if (!s.outing) return null;
  if (atOuting(s)) return finishOuting(s);
  if (now(s) > s.outing.deadline) return cancelOuting(s, 'late');
  return null;
}
