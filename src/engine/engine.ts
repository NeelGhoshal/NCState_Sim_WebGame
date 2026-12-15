// The rules engine. Owns time, meters, money, relationships and invitations.
// Pure TypeScript: no DOM, no Phaser, no network. Mutates the GameState it is given.
import { AGENTS, AGENT_BY_ID, ALL_INVITES, FACTS, INVITE_OWNER, type InviteDef } from '../data/agents';
import { VENUES, DINING_HALLS, type MenuItem, type Venue } from '../data/venues';
import { MAPS, HOME } from '../maps/index';
import { N } from '../data/names';
import { BUS_STOPS } from '../maps/campus';
import { agentWhere } from './schedule';
import { type GameState, DAY_END, DAYS, WAKE, BUCKET } from './state';
import { CLASSES, CLASS_BY_ID, type ClassDef } from '../data/classes';
import type { Pt } from './types';
import { type Ev, type Result, addMemory, changeRel, clamp, logEvent } from './util';
import { factsKnownBy, gossipTick, learnFact } from './rumors';
import { FAVOR_BY_ID, askFavor, closeDayFavors, completeFavor, favorBlocker, favorTick, offerableFavors, sendText } from './favors';
import { openRequest, requestActions, settleRequest } from './persuade';
import { voteTick } from './votes';
import { OUTING_BY_ID } from '../data/outings';
import { offerOuting, outingOptions } from './outings';

export { type Ev, type Result, addMemory, changeRel, clamp, logEvent } from './util';


export const EXCHANGE_MIN = 5;
export const TALK_RANGE = 2;
/**
 * Wolfline service hours. The bus itself drives the street network in src/game/traffic.ts.
 * `rideRate`: game minutes that pass per minute of walking-pace clock while riding. The bus is
 * drawn at a speed that reads well on screen, but it covers ground faster than walking, so a ride
 * costs less time than the screen time suggests.
 */
export const BUS = { first: 7 * 60, last: 22 * 60, rideRate: 0.4 };

const fail = (msg: string): Result => ({ ok: false, msg, events: [] });

export function fmtTime(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const hh = Math.floor(m / 60), mm = m % 60;
  return `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`;
}
export const fmtMoney = (v: number) => `$${v.toFixed(2)}`;


function completeBucket(s: GameState, id: string, evs: Ev[]) {
  if (s.bucket[id]) return;
  s.bucket[id] = true;
  const item = BUCKET.find((b) => b.id === id);
  evs.push({ kind: 'bucket', text: `Bucket list: ${item?.text ?? id}` });
  logEvent(s, `Checked off the bucket list: ${item?.text ?? id}`);
}

// ---------------------------------------------------------------- time

export function inviteOfferable(s: GameState, inv: InviteDef): boolean {
  if (s.invites[inv.id].status !== 'unoffered' || inv.day !== s.day || s.minute >= inv.to) return false;
  return !inv.requires || s.invites[inv.requires].status === 'attended';
}

function nearSpot(s: GameState, mapId: string, spot: string, radius: number): boolean {
  if (s.mapId !== mapId) return false;
  const p = MAPS[mapId].spots[spot];
  return !!p && Math.max(Math.abs(p.x - s.x), Math.abs(p.y - s.y)) <= radius;
}

function finishInvite(s: GameState, inv: InviteDef, evs: Ev[]) {
  const st = s.invites[inv.id];
  const owner = INVITE_OWNER[inv.id];
  const name = AGENT_BY_ID[owner].name.split(' ')[0];
  if (st.presentMin >= 15) {
    st.status = 'attended';
    changeRel(s, owner, inv.reward.rel);
    if (inv.reward.knowledge) s.knowledge = clamp(s.knowledge + inv.reward.knowledge, 0, 100);
    if (inv.reward.stress) s.stress = clamp(s.stress + inv.reward.stress, 0, 100);
    addMemory(s, owner, inv.attendedMemory, 7);
    s.agents[owner].met = true;
    logEvent(s, `Went to: ${inv.label}`);
    evs.push({ kind: 'toast', text: `${inv.label}: you were there. ${name} noticed.` });
  } else if (st.status === 'accepted' || st.status === 'pending') {
    const wasAccepted = st.status === 'accepted';
    st.status = 'missed';
    changeRel(s, owner, wasAccepted ? -6 : -2);
    if (wasAccepted) s.stress = clamp(s.stress + 4, 0, 100);
    addMemory(s, owner, inv.missedMemory, wasAccepted ? 8 : 5);
    logEvent(s, `Missed: ${inv.label}${wasAccepted ? ' (after saying yes)' : ''}`);
    evs.push({ kind: 'toast', text: `You missed ${inv.label}.${wasAccepted ? ` ${name} will remember.` : ''}` });
  }
}

function tick(s: GameState, evs: Ev[]) {
  for (const def of AGENTS) {
    for (const e of def.schedule) {
      if (e.feed && e.from === s.minute && (!e.days || e.days.includes(s.day))) {
        const text = `${def.name.split(' ')[0]}: ${e.feed}`;
        s.feed.push({ day: s.day, minute: s.minute, text });
        evs.push({ kind: 'feed', text });
      }
    }
  }
  for (const inv of ALL_INVITES) {
    if (inv.day !== s.day) continue;
    const st = s.invites[inv.id];
    if (inv.textAt === s.minute && inviteOfferable(s, inv)) {
      st.status = 'pending';
      sendText(s, INVITE_OWNER[inv.id], { kind: 'invite', id: inv.id }, inv.textBody, evs);
    }
    if (st.status === 'unoffered' || st.status === 'attended' || st.status === 'missed') continue;
    if (s.minute > inv.from && s.minute <= inv.to && nearSpot(s, inv.mapId, inv.spot, inv.radius)) st.presentMin++;
    if (s.minute === inv.to) finishInvite(s, inv, evs);
  }
  favorTick(s, evs);
  gossipTick(s, evs);
  voteTick(s, evs);
}

/** Moves the clock forward minute by minute, updating meters and the world. */
export function advance(s: GameState, minutes: number): Ev[] {
  const evs: Ev[] = [];
  const n = Math.max(0, Math.round(minutes));
  const drainBase = (4 / 60) * (1.15 - s.setup.traits.discipline * 0.03);
  for (let i = 0; i < n; i++) {
    s.minute++;
    s.hunger = clamp(s.hunger + 5 / 60, 0, 100);
    let drain = drainBase;
    if (s.hunger > 75) { drain *= 1.6; s.stress = clamp(s.stress + 2 / 60, 0, 100); }
    s.energy = clamp(s.energy - drain, 0, 100);
    if (s.energy < 15) s.stress = clamp(s.stress + 2 / 60, 0, 100);
    tick(s, evs);
    if (s.minute >= DAY_END) {
      evs.push({ kind: 'passout', text: 'It is 2:00 AM. You can barely keep your eyes open.' });
      break;
    }
  }
  return evs;
}

/** Walking runs the clock continuously; fractions accumulate until a whole minute passes. */
export function walkTime(s: GameState, minutes: number): Ev[] {
  s.walkFrac += minutes;
  const whole = Math.floor(s.walkFrac);
  if (whole <= 0) return [];
  s.walkFrac -= whole;
  const evs = advance(s, whole);
  s.energy = clamp(s.energy - whole * 0.02 * (1.2 - s.setup.traits.athletics * 0.04), 0, 100);
  return evs;
}

// ---------------------------------------------------------------- food and shopping

export const venueOpen = (v: Venue, minute: number) => minute >= v.open && minute < v.close;

export function itemPrice(s: GameState, item: MenuItem): number {
  const discount = (s.setup.traits.streetSmarts - 1) * 0.012;
  return Math.round(item.price * (1 - discount) * 100) / 100;
}

/** Dining-hall meal periods. A swipe at the door lasts until the period ends. */
export const MEALS = ['breakfast', 'lunch', 'dinner'] as const;
export const mealPeriod = (minute: number) => (minute < 10 * 60 + 30 ? 0 : minute < 16 * 60 + 30 ? 1 : 2);
const mealKey = (s: GameState) => s.day * 10 + mealPeriod(s.minute) + 1;
/** Whether you have swiped in at this dining hall for the current meal. */
export const swipedIn = (s: GameState, venueId: string) => s.flags[`in_${venueId}`] === mealKey(s);

export function buy(s: GameState, venueId: string, itemId: string): Result {
  const v = VENUES[venueId];
  const item = v?.items.find((i) => i.id === itemId);
  if (!v || !item) return fail('That is not on the menu.');
  if (!venueOpen(v, s.minute)) return fail(`${v.name} is closed. Hours: ${fmtTime(v.open)} to ${fmtTime(v.close)}.`);
  if (item.entry && swipedIn(s, venueId)) return fail(`You already swiped in for ${MEALS[mealPeriod(s.minute)]}. Go eat.`);
  if (item.station) {
    // Inside a dining hall: the swipe at the door covers every station until the meal period ends
    if (!swipedIn(s, venueId)) return fail(`Swipe in at the front desk of ${v.name} first.`);
  } else if (item.swipe) {
    if (s.swipes < 1) return fail('You are out of meal swipes.');
    s.swipes--;
  } else {
    const price = itemPrice(s, item);
    if (s.money < price) return fail(`You cannot afford that. You have ${fmtMoney(s.money)}.`);
    s.money = Math.round((s.money - price) * 100) / 100;
    s.txns.push({ day: s.day, minute: s.minute, label: `${v.name}: ${item.name}`, amount: -price });
  }
  const events = advance(s, item.minutes);
  s.hunger = clamp(s.hunger + item.hunger, 0, 100);
  s.energy = clamp(s.energy + item.energy, 0, 100);
  s.stress = clamp(s.stress + item.stress, 0, 100);
  if (item.flag) s.flags[item.flag] = (s.flags[item.flag] ?? 0) + 1;
  if (item.entry) s.flags[`in_${venueId}`] = mealKey(s);
  if (item.bucket) completeBucket(s, item.bucket, events);
  if (DINING_HALLS.includes(venueId)) {
    s.flags[`dining_${venueId}`] = 1;
    if (DINING_HALLS.every((d) => s.flags[`dining_${d}`])) completeBucket(s, 'dining', events);
  }
  logEvent(s, `${item.name} at ${v.name}`);
  return { ok: true, msg: `${item.name} at ${v.name}. ${item.minutes} minutes.`, events };
}

// ---------------------------------------------------------------- study, rest, class

export function study(s: GameState, place: 'booth' | 'library'): Result {
  if (s.energy < 10) return fail('You are too tired to focus. Eat, rest or sleep.');
  const t = s.setup.traits;
  let gain = 2 + t.academics * 0.6;
  if (place === 'library') gain *= 1.3;
  if (s.energy < 30) gain *= 0.6;
  if (s.stress > 70) gain *= 0.7;
  if (s.flags.notebook) gain *= 1.1;
  gain = Math.round(gain * 10) / 10;
  const events = advance(s, 60);
  s.knowledge = clamp(s.knowledge + gain, 0, 100);
  s.energy = clamp(s.energy - 10 * (1.2 - t.discipline * 0.04), 0, 100);
  s.stress = clamp(s.stress + 2, 0, 100);
  logEvent(s, `Studied for an hour (${place === 'library' ? 'library' : 'Talley booth'})`);
  return { ok: true, msg: `Studied for 60 minutes. Knowledge +${gain}.`, events };
}

export function rest(s: GameState): Result {
  const events = advance(s, 30);
  s.energy = clamp(s.energy + 8, 0, 100);
  s.stress = clamp(s.stress - 4, 0, 100);
  return { ok: true, msg: 'You rest for 30 minutes.', events };
}

export function wait(s: GameState, minutes: number): Result {
  return { ok: true, msg: `${minutes} minutes pass.`, events: advance(s, minutes) };
}

const classLabel = (c: ClassDef) => `${c.code} ${c.title}`;

/** The classes that meet today, in time order. */
export function classesToday(s: GameState): ClassDef[] {
  return CLASSES.filter((c) => c.days.includes(s.day)).sort((a, b) => a.from - b.from);
}

/** Today's test in a class, if there is one. */
export const testToday = (s: GameState, c: ClassDef) => (c.test && c.test.day === s.day ? c.test : null);

/**
 * Whether you can walk into a class now. The door is open from 15 minutes before it starts to 20
 * minutes after; after 5 minutes you count as late. With no id, the class whose window is open now
 * (or the next one today) is used.
 */
export function classStatus(s: GameState, id?: string): { canAttend: boolean; msg: string; cls: ClassDef | null } {
  const today = classesToday(s);
  const c = id ? CLASS_BY_ID[id] : today.find((k) => s.minute >= k.from - 15 && s.minute <= k.from + 20) ?? today.find((k) => k.from > s.minute) ?? today[0];
  if (!c) return { canAttend: false, msg: 'No class today.', cls: null };
  if (!c.days.includes(s.day)) return { canAttend: false, msg: `${c.code} does not meet today. It meets ${c.block === 'MWF' ? 'Monday, Wednesday and Friday' : 'Tuesday and Thursday'}.`, cls: c };
  if (s.classAttended[`${c.id}:${s.day}`]) return { canAttend: false, msg: `You already went to ${c.code} today.`, cls: c };
  if (s.minute < c.from - 15) return { canAttend: false, msg: `${c.code} starts at ${fmtTime(c.from)}.`, cls: c };
  if (s.minute > c.from + 20) return { canAttend: false, msg: 'Too late. The lecture is half over.', cls: c };
  const t = testToday(s, c);
  return { canAttend: true, msg: t ? `${t.label[0].toUpperCase()}${t.label.slice(1)} today.` : 'Class is about to start.', cls: c };
}

export function attendClass(s: GameState, id?: string): Result {
  const st = classStatus(s, id);
  if (!st.canAttend || !st.cls) return fail(st.msg);
  const c = st.cls;
  const late = s.minute > c.from + 5;
  const events = advance(s, c.to - s.minute);
  s.classAttended[`${c.id}:${s.day}`] = true;
  // A 75-minute meeting teaches a little more than a 50-minute one
  const gain = Math.round((6 + s.setup.traits.academics * 0.4) * (late ? 0.5 : 1) * ((c.to - c.from) / 50) ** 0.5 * 10) / 10;
  s.knowledge = clamp(s.knowledge + gain, 0, 100);
  s.energy = clamp(s.energy - 6 * ((c.to - c.from) / 50), 0, 100);
  let msg = `${c.code}${late ? ' (late)' : ''}. Knowledge +${gain}.`;
  const t = testToday(s, c);
  if (t) {
    // Earlier meetings of the same class you went to help a little; an exam is harder than a quiz
    const went = c.days.filter((d) => d < s.day && s.classAttended[`${c.id}:${d}`]).length;
    const base = t.kind === 'exam' ? 28 : 35;
    const score = clamp(Math.round(base + s.knowledge * 0.55 + s.setup.traits.academics * 1.5 + went * 3 + (s.energy > 40 ? 5 : -5) - (late ? 5 : 0)), 0, 100);
    s.exams[c.id] = score;
    if (c.id === 'ch101') s.quizScore = score;
    s.stress = clamp(s.stress + (t.kind === 'exam' ? 6 : 3), 0, 100);
    msg += ` ${t.label[0].toUpperCase()}${t.label.slice(1)} score: ${score}/100.`;
    logEvent(s, `Took the ${c.code} ${t.label}: ${score}/100`);
  } else {
    logEvent(s, `Went to ${classLabel(c)}${late ? ', late' : ''}`);
  }
  return { ok: true, msg, events };
}

// ---------------------------------------------------------------- campus actions

export function paintTunnel(s: GameState): Result {
  if (!s.flags.paint) return fail('You need spray paint. Talley Market sells it.');
  s.flags.paint--;
  const events = advance(s, 25);
  s.stress = clamp(s.stress - 10, 0, 100);
  completeBucket(s, 'tunnel', events);
  logEvent(s, 'Painted the Free Expression Tunnel');
  return { ok: true, msg: 'You add your own mark to the tunnel wall.', events };
}

export function whisperEars(s: GameState): Result {
  const events = advance(s, 5);
  s.stress = clamp(s.stress - 4, 0, 100);
  completeBucket(s, 'wolfears', events);
  return { ok: true, msg: 'You whisper into the Wolf Ears. Somewhere across the lawn, someone laughs.', events };
}

export function busRunning(minute: number): boolean {
  const m = ((minute % 1440) + 1440) % 1440;
  return m >= BUS.first && m < BUS.last;
}

/** Time that passes without walking: waiting at a stop, riding the bus. No energy cost. */
export function passTime(s: GameState, minutes: number): Ev[] {
  s.walkFrac += minutes;
  const whole = Math.floor(s.walkFrac);
  if (whole <= 0) return [];
  s.walkFrac -= whole;
  return advance(s, whole);
}

export function boardBus(s: GameState, from: string): Result {
  if (!busRunning(s.minute)) return fail(`No more buses tonight. Service runs ${fmtTime(BUS.first)} to ${fmtTime(BUS.last)}.`);
  const stop = BUS_STOPS[from];
  if (!stop) return fail('That is not a Wolfline stop.');
  logEvent(s, `Caught the Wolfline at ${stop.name}`);
  return { ok: true, msg: `You board the ${N.bus.name}. It's free. Press E at a stop to get off.`, events: [] };
}

export function leaveBus(s: GameState, at: string): Result {
  const stop = BUS_STOPS[at];
  if (!stop) return fail('The bus does not stop here.');
  const events: Ev[] = [];
  s.mapId = 'campus';
  s.x = stop.x; s.y = stop.y;
  completeBucket(s, 'wolfline', events);
  logEvent(s, `Rode the Wolfline to ${stop.name}`);
  return { ok: true, msg: `You step off at ${stop.name}.`, events };
}

/**
 * A car clipped you. `againstSignal` is true when you were crossing on Don't Walk or away from a
 * crosswalk. Costs a few minutes, some energy, and a jolt of stress.
 */
export function struckByCar(s: GameState, againstSignal: boolean): Result {
  const events = advance(s, 4);
  s.energy = clamp(s.energy - 6, 0, 100);
  s.stress = clamp(s.stress + (againstSignal ? 12 : 8), 0, 100);
  logEvent(s, againstSignal ? 'Got clipped by a car crossing against the signal' : 'Got clipped by a car');
  return {
    ok: false,
    msg: againstSignal
      ? 'A car clips you as you step out. You limp back to the curb, shaken. Wait for the walk signal.'
      : 'A car clips you. You limp back to the curb, shaken.',
    events,
  };
}

// ---------------------------------------------------------------- your car

/** Balancing placeholder: a campus parking ticket for running a red light. */
export const RED_LIGHT_FINE = 25;

export function startDriving(s: GameState): Result {
  if (s.mapId !== 'campus') return fail('Your car is on campus.');
  logEvent(s, 'Got in the car');
  return { ok: true, msg: 'You get in your car. W/S to drive and brake, A/D to steer. Park in a lot marked P and press E to get out.', events: [] };
}

/** Leaves the car where it is. Only allowed on a designated lot (the scene checks the ground). */
export function parkCar(s: GameState, car: { x: number; y: number; angle: number }, onLot: boolean): Result {
  if (!onLot) return fail('You can only leave your car in a designated lot (marked P).');
  s.car = { x: car.x, y: car.y, angle: car.angle };
  const events = advance(s, 1);
  logEvent(s, 'Parked the car');
  return { ok: true, msg: 'You park and lock up.', events };
}

export function redLightTicket(s: GameState): Result {
  const fine = Math.min(RED_LIGHT_FINE, Math.max(0, s.money));
  s.money -= fine;
  s.stress = clamp(s.stress + 5, 0, 100);
  s.txns.push({ day: s.day, minute: s.minute, label: 'Campus police: red light ticket', amount: -fine });
  logEvent(s, 'Got a ticket for running a red light');
  return { ok: false, msg: `Flashing lights behind you. Ran a red light: ${fmtMoney(fine)} ticket.`, events: [] };
}

// ---------------------------------------------------------------- conversations

export function agentHere(s: GameState, id: string): { pos: Pt; activity: string; endsAt: number } | null {
  // Out with you: they are wherever you are
  if (s.outing?.agent === id) {
    const o = OUTING_BY_ID[s.outing.id];
    return { pos: { x: s.x, y: s.y }, activity: `walking with you: ${o.label.toLowerCase()}`, endsAt: s.minute + 60 };
  }
  const where = agentWhere(AGENT_BY_ID[id], s.day, s.minute);
  if (!where || where.entry.mapId !== s.mapId || !where.entry.spot) return null;
  const pos = MAPS[s.mapId].spots[where.entry.spot];
  return pos ? { pos, activity: where.entry.activity, endsAt: where.endsAt } : null;
}

export function talkCheck(s: GameState, id: string): string | null {
  const def = AGENT_BY_ID[id];
  const first = def.name.split(' ')[0];
  const here = agentHere(s, id);
  if (!here) return `${first} isn't here.`;
  if (s.agents[id].battery <= 0) return def.tired[0];
  if (s.energy < 5) return 'You are too exhausted to hold a conversation.';
  if (here.endsAt - s.minute < EXCHANGE_MIN) return `${first} is heading out.`;
  return null;
}

export function startConversation(s: GameState, id: string) {
  const a = s.agents[id];
  // For the cooldown on characters coming over to talk (src/engine/approach.ts)
  a.lastTalk = s.day * 1440 + s.minute;
  if (!a.met) { a.met = true; logEvent(s, `Met ${AGENT_BY_ID[id].name}`); }
  else if (a.talkedToday === 0) logEvent(s, `Talked with ${AGENT_BY_ID[id].name}`);
}

/** Each exchange costs five minutes and one point of the agent's social battery. */
export function spendExchange(s: GameState, id: string): Ev[] {
  const evs = advance(s, EXCHANGE_MIN);
  s.agents[id].battery = Math.max(0, s.agents[id].battery - 1);
  s.agents[id].talkedToday++;
  return evs;
}

export interface Allowed { actions: string[]; argsFor: Record<string, string[]> }

export function allowedActions(s: GameState, id: string): Allowed {
  const def = AGENT_BY_ID[id];
  const a = s.agents[id];
  // The player just asked for something: this turn is the answer, and the engine says if yes is possible.
  const req = openRequest(s, id);
  if (req) {
    const acts = requestActions(s, id)!;
    return { actions: acts, argsFor: Object.fromEntries(acts.map((x) => [x, [req]])) };
  }
  const actions = ['none', 'end_conversation'];
  const argsFor: Record<string, string[]> = {};
  const invites = def.invites.filter((inv) => inviteOfferable(s, inv)).map((i) => i.id);
  if (invites.length) { actions.push('invite'); argsFor.invite = invites; }
  // Anything they know, their own or heard, that the player has not learned yet.
  const facts = factsKnownBy(s, id).filter((f) => !a.shared.includes(f) && !s.knownFacts.includes(f));
  if (facts.length) { actions.push('share_info'); argsFor.share_info = facts; }
  if (def.gift && a.giftDay !== s.day) { actions.push('give'); argsFor.give = [def.gift.id]; }
  const favors = offerableFavors(s, id);
  if (favors.length) { actions.push('ask_favor'); argsFor.ask_favor = favors; }
  // Going somewhere together now: only what is possible (src/engine/outings.ts)
  const outings = s.outingOffer ? [] : outingOptions(s, id);
  if (outings.length) { actions.push('go_together'); argsFor.go_together = outings; }
  return { actions, argsFor };
}

export interface AgentTurn {
  say: string;
  action: string;
  action_arg: string;
  relationship_delta: number;
  replies: string[];
  memory: string;
}

/** `action`/`arg`: what the engine actually executed ('none' when it refused the model's choice). */
export interface Applied { notes: string[]; inviteId?: string; favorId?: string; requestId?: string; end: boolean; action: string; arg: string }

/** Applies a validated agent turn. The engine decides what each action is worth. */
export function applyAgentTurn(s: GameState, id: string, turn: AgentTurn): Applied {
  const def = AGENT_BY_ID[id];
  const a = s.agents[id];
  const allowed = allowedActions(s, id);
  const out: Applied = { notes: [], end: turn.action === 'end_conversation', action: 'none', arg: '' };
  let d = clamp(Math.round(turn.relationship_delta), -3, 3);
  if (d > 0 && s.setup.traits.charisma >= 7) d += 1;
  changeRel(s, id, d);
  if (turn.memory) addMemory(s, id, turn.memory, 4);

  const arg = turn.action_arg;
  // An open request is always settled by this turn. Anything but an allowed yes counts as a no.
  const req = openRequest(s, id);
  if (req) {
    const agree = turn.action === 'agree_request' && allowed.actions.includes('agree_request');
    Object.assign(out, { action: agree ? 'agree_request' : 'refuse_request', arg: req, requestId: req, end: false });
    out.notes.push(settleRequest(s, req, agree));
    return out;
  }
  if (!allowed.actions.includes(turn.action) || (allowed.argsFor[turn.action] && !allowed.argsFor[turn.action].includes(arg))) {
    return out;
  }
  out.action = turn.action; out.arg = allowed.argsFor[turn.action] ? arg : '';
  if (turn.action === 'invite') {
    const inv = def.invites.find((i) => i.id === arg)!;
    s.invites[arg].status = 'pending';
    out.inviteId = arg;
    out.notes.push(`${def.name.split(' ')[0]} invited you: ${inv.label}, ${fmtTime(inv.from)}.`);
  } else if (turn.action === 'share_info') {
    const fact = FACTS[arg];
    a.shared.push(arg);
    s.notes.push(`${def.name.split(' ')[0]}: ${fact.text}`);
    learnFact(s, id, arg);
    out.notes.push('Saved to Notes on your phone. You can pass it on in a conversation.');
  } else if (turn.action === 'ask_favor') {
    askFavor(s, arg);
    out.favorId = arg;
    out.notes.push(`${def.name.split(' ')[0]} asked a favor: ${FAVOR_BY_ID[arg].label}, by ${fmtTime(FAVOR_BY_ID[arg].to)}.`);
  } else if (turn.action === 'give' && def.gift) {
    a.giftDay = s.day;
    s.energy = clamp(s.energy + def.gift.energy, 0, 100);
    s.hunger = clamp(s.hunger + def.gift.hunger, 0, 100);
    s.stress = clamp(s.stress + def.gift.stress, 0, 100);
    out.notes.push(`${def.name.split(' ')[0]} gave you ${def.gift.label}.`);
  } else if (turn.action === 'go_together') {
    out.notes.push(offerOuting(s, id, arg));
  }
  return out;
}

export function respondInvite(s: GameState, inviteId: string, accept: boolean): string {
  const st = s.invites[inviteId];
  const inv = ALL_INVITES.find((i) => i.id === inviteId)!;
  const owner = INVITE_OWNER[inviteId];
  if (st.status !== 'pending') return 'That invitation is no longer open.';
  st.status = accept ? 'accepted' : 'declined';
  changeRel(s, owner, accept ? 1 : -1);
  addMemory(s, owner, accept ? `The player said yes to ${inv.label}.` : `The player said no to ${inv.label}.`, accept ? 5 : 4);
  logEvent(s, `${accept ? 'Said yes to' : 'Turned down'}: ${inv.label}`);
  return accept ? `You said yes: ${inv.label} at ${fmtTime(inv.from)}.` : `You turned down ${inv.label}.`;
}

/**
 * Does a favor in person: hands over the item, or spends the time with them. Saying yes first
 * is optional; doing it answers the request.
 */
export function doFavor(s: GameState, id: string): Result {
  const why = favorBlocker(s, id);
  if (why) return fail(why);
  const f = FAVOR_BY_ID[id];
  const events: Ev[] = [];
  if (f.need.kind === 'item') {
    s.flags[f.need.flag]--;
    events.push(...advance(s, 2));
  } else {
    events.push(...advance(s, f.need.minutes));
    s.energy = clamp(s.energy - f.need.minutes * 0.06, 0, 100);
  }
  // A deadline can pass while helping; only finish if the request is still open.
  const st = s.favors[id].status;
  if (st !== 'pending' && st !== 'accepted') return { ok: false, msg: 'You ran out of time.', events };
  completeFavor(s, id, events);
  const cost = f.need.kind === 'item' ? `You hand over ${f.need.item}.` : `${f.need.minutes} minutes.`;
  return { ok: true, msg: `${f.label}. ${cost}`, events };
}

// ---------------------------------------------------------------- night

export interface Reflection { summary: string; importance: number; note: string; goal: string; text: string }

export function applyReflection(s: GameState, id: string, r: Reflection) {
  const a = s.agents[id];
  const today = a.memories.filter((m) => m.day === s.day);
  a.memories = a.memories.filter((m) => m.day !== s.day || m.importance >= 7);
  if (r.summary && today.length) a.memories.push({ day: s.day, minute: DAY_END, text: r.summary.slice(0, 300), importance: clamp(Math.round(r.importance), 1, 10) });
  if (r.note) a.note = r.note.slice(0, 160);
  if (r.goal) a.goal = r.goal.slice(0, 200);
  if (r.text) s.texts.push({ from: id, day: s.day + 1, minute: WAKE, body: r.text.slice(0, 280), read: false });
}

export function hoursOfSleep(s: GameState): number {
  return Math.round(((1440 + WAKE - s.minute) / 60) * 10) / 10;
}

export function sleep(s: GameState, passedOut = false): { hours: number } {
  const hours = hoursOfSleep(s);
  if (hours >= 6) {
    s.energy = clamp(40 + hours * 8, 0, 100);
    s.stress = clamp(s.stress - hours * 2, 0, 100);
  } else {
    s.energy = clamp(30 + hours * 6, 0, 100);
    s.stress = clamp(s.stress + 8, 0, 100);
  }
  if (passedOut) { s.energy = clamp(s.energy - 10, 0, 100); s.stress = clamp(s.stress + 10, 0, 100); }
  s.hunger = clamp(s.hunger + hours * 2, 0, 100);
  closeDayFavors(s);
  s.outing = null;
  s.outingOffer = null;
  logEvent(s, passedOut ? `Crashed at 2 AM (${hours} hours of sleep)` : `Slept ${hours} hours`);
  for (const id of Object.keys(s.agents)) {
    const def = AGENT_BY_ID[id];
    s.agents[id].battery = def.battery;
    s.agents[id].talkedToday = 0;
    if (def.tier === 'supporting') s.agents[id].goal = def.dayGoals[Math.min(s.day, def.dayGoals.length - 1)];
  }
  s.day++;
  s.minute = WAKE;
  s.walkFrac = 0;
  // You wake up in your room
  s.mapId = HOME.mapId;
  s.x = MAPS[HOME.mapId].spawn.x; s.y = MAPS[HOME.mapId].spawn.y;
  if (s.day > DAYS) s.ended = true;
  return { hours };
}

// ---------------------------------------------------------------- phone

export interface Upcoming {
  minute: number; label: string; where: string; status?: string;
  /** What it is, so the UI can find its exact place (a class's room, an invitation's spot). */
  ref?: { kind: 'class' | 'invite'; id: string };
}

export function upcoming(s: GameState): Upcoming[] {
  const out: Upcoming[] = [];
  for (const c of classesToday(s)) {
    const t = testToday(s, c);
    out.push({
      minute: c.from, label: `${classLabel(c)}${t ? ` (${t.label.toUpperCase()})` : ''}`, where: `${c.building}, until ${fmtTime(c.to)}`,
      status: s.classAttended[`${c.id}:${s.day}`] ? 'attended' : s.minute > c.from + 20 ? 'missed' : undefined,
      ref: { kind: 'class', id: c.id },
    });
  }
  for (const inv of ALL_INVITES) {
    const st = s.invites[inv.id].status;
    if (inv.day !== s.day || st === 'unoffered') continue;
    out.push({ minute: inv.from, label: inv.label, where: MAPS[inv.mapId].name, status: st, ref: { kind: 'invite', id: inv.id } });
  }
  return out.sort((a, b) => a.minute - b.minute);
}

export function nextEventMinute(s: GameState): number | null {
  const times = upcoming(s)
    .filter((u) => !u.status || u.status === 'pending' || u.status === 'accepted')
    .map((u) => u.minute - 10)
    .filter((m) => m > s.minute);
  return times.length ? Math.min(...times) : null;
}
