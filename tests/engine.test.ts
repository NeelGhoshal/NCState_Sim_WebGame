import { describe, it, expect } from 'vitest';
import { newGame, migrate, type GameState, WAKE, validTraits } from '../src/engine/state';
import { CLASS_BY_ID, CLASSES } from '../src/data/classes';
import {
  advance, buy, study, sleep, attendClass, spendExchange, talkCheck, applyAgentTurn, respondInvite,
  busRunning, boardBus, leaveBus, passTime, struckByCar, parkCar, redLightTicket, RED_LIGHT_FINE, allowedActions, walkTime,
  upcoming, swipedIn,
} from '../src/engine/engine';
import { MAPS } from '../src/maps/index';
import { BUS_STOPS } from '../src/maps/campus';

const traits = { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 };
const fresh = (): GameState => newGame({ name: 'Test', pronouns: 'they/them', traits: { ...traits }, budget: 'steady' });
const at = (s: GameState, mapId: string, spot: string) => { const p = MAPS[mapId].spots[spot]; s.mapId = mapId; s.x = p.x; s.y = p.y; };

describe('engine', () => {
  it('validates trait budgets', () => {
    expect(validTraits(traits)).toBe(true);
    expect(validTraits({ ...traits, athletics: 10, academics: 10 })).toBe(false);
  });

  it('time raises hunger and drains energy', () => {
    const s = fresh();
    const e0 = s.energy, h0 = s.hunger;
    advance(s, 120);
    expect(s.minute).toBe(8 * 60 + 120);
    expect(s.hunger).toBeGreaterThan(h0);
    expect(s.energy).toBeLessThan(e0);
  });

  it('walking accumulates fractional minutes', () => {
    const s = fresh();
    walkTime(s, 0.4); expect(s.minute).toBe(480);
    walkTime(s, 0.7); expect(s.minute).toBe(481);
  });

  it('buying costs money and time, and respects hours', () => {
    const s = fresh();
    s.minute = 12 * 60;
    const m0 = s.money;
    const r = buy(s, 'tuffys', 'burger');
    expect(r.ok).toBe(true);
    expect(s.money).toBeLessThan(m0);
    expect(s.minute).toBe(12 * 60 + 30);
    s.minute = 22 * 60;
    expect(buy(s, 'tuffys', 'burger').ok).toBe(false);
  });

  it('cannot buy without money', () => {
    const s = fresh();
    s.minute = 12 * 60; s.money = 1;
    expect(buy(s, 'tuffys', 'burger').ok).toBe(false);
    expect(s.money).toBe(1);
  });

  it('dining halls use swipes and complete the bucket item', () => {
    const s = fresh();
    s.minute = 12 * 60;
    expect(buy(s, 'fountain', 'fountain-swipe').ok).toBe(true);
    for (const d of ['clark', 'case']) expect(buy(s, d, `${d}-meal`).ok).toBe(true);
    expect(s.swipes).toBe(4);
    expect(s.bucket.dining).toBe(true);
  });

  it('Fountain: one swipe at the door covers every station until the meal ends', () => {
    const s = fresh();
    s.minute = 12 * 60;
    expect(buy(s, 'fountain', 'fountain-burger').ok).toBe(false); // not swiped in
    expect(buy(s, 'fountain', 'fountain-swipe').ok).toBe(true);
    expect(s.swipes).toBe(6);
    expect(buy(s, 'fountain', 'fountain-swipe').ok).toBe(false); // already in for lunch
    const h0 = s.hunger;
    expect(buy(s, 'fountain', 'fountain-burger').ok).toBe(true);
    expect(buy(s, 'fountain', 'fountain-cookie').ok).toBe(true);
    expect(s.swipes).toBe(6);
    expect(s.hunger).toBeLessThan(h0);
    s.minute = 17 * 60; // dinner: a new meal period needs a new swipe
    expect(swipedIn(s, 'fountain')).toBe(false);
    expect(buy(s, 'fountain', 'fountain-salad').ok).toBe(false);
    s.swipes = 0;
    expect(buy(s, 'fountain', 'fountain-swipe').ok).toBe(false);
  });

  it('study costs an hour and adds knowledge', () => {
    const s = fresh();
    const k0 = s.knowledge;
    expect(study(s, 'library').ok).toBe(true);
    expect(s.knowledge).toBeGreaterThan(k0);
    expect(s.minute).toBe(9 * 60);
  });

  it('class only during its window; CH 101 quiz on day 3', () => {
    const s = fresh();
    const ch = CLASS_BY_ID.ch101;
    expect(attendClass(s, 'ch101').ok).toBe(false);
    s.minute = ch.from - 5;
    expect(attendClass(s, 'ch101').ok).toBe(true);
    expect(s.minute).toBe(ch.to);
    expect(attendClass(s, 'ch101').ok).toBe(false);
    s.day = 2; s.minute = ch.from;
    expect(attendClass(s, 'ch101').ok).toBe(false); // MWF: no CH 101 on Tuesday
    s.day = 3; s.minute = ch.from;
    attendClass(s, 'ch101');
    expect(s.quizScore).not.toBeNull();
    expect(s.exams.ch101).toBe(s.quizScore);
  });

  it('classes sit on 50-minute MWF and 75-minute TTh blocks, each with one test', () => {
    for (const c of CLASSES) {
      expect(c.to - c.from).toBe(c.block === 'MWF' ? 50 : 75);
      expect(c.days).toEqual(c.block === 'MWF' ? [1, 3] : [2]);
      expect(c.test && c.days.includes(c.test.day), c.id).toBe(true);
      expect(MAPS.campus.interactables.some((i) => i.kind === 'class' && i.ref === c.id), c.id).toBe(true);
    }
    const s = fresh();
    for (const day of [1, 2, 3]) {
      s.day = day;
      const today = upcoming(s).filter((u) => CLASSES.some((c) => u.label.startsWith(c.code)));
      expect(today.length).toBe(CLASSES.filter((c) => c.days.includes(day)).length);
    }
    // Calculus meets for 75 minutes on Tuesday, with an exam
    s.day = 2; s.minute = CLASS_BY_ID.ma141.from;
    expect(attendClass(s).ok).toBe(true);
    expect(s.minute).toBe(CLASS_BY_ID.ma141.to);
    expect(s.exams.ma141).toBeGreaterThan(0);
    expect(s.classAttended['ma141:2']).toBe(true);
  });

  it('old saves keep their CH 101 attendance and quiz', () => {
    const s = fresh();
    (s as unknown as { classAttended: Record<number, boolean> }).classAttended = { 1: true };
    s.quizScore = 70;
    delete (s as Partial<GameState>).exams;
    migrate(s);
    expect(s.classAttended['ch101:1']).toBe(true);
    expect(s.exams.ch101).toBe(70);
  });

  it('sleep advances the day and ends the episode after day 3', () => {
    const s = fresh();
    s.minute = 23 * 60;
    sleep(s);
    expect(s.day).toBe(2);
    expect(s.minute).toBe(WAKE);
    expect(s.energy).toBeGreaterThan(80);
    expect(s.mapId).toBe('tucker'); // waking up in your room
    expect(MAPS.tucker.interactables.some((i) => i.kind === 'sleep' && Math.abs(i.x - s.x) <= 1 && Math.abs(i.y - s.y) <= 2)).toBe(true);
    sleep(s); sleep(s);
    expect(s.ended).toBe(true);
  });

  it('conversations cost 5 minutes and social battery', () => {
    const s = fresh();
    s.minute = 12 * 60 + 10;
    at(s, 'talley2', 'f2.oneearth.seat');
    expect(talkCheck(s, 'maya')).toBeNull();
    const b0 = s.agents.maya.battery;
    spendExchange(s, 'maya');
    expect(s.minute).toBe(12 * 60 + 15);
    expect(s.agents.maya.battery).toBe(b0 - 1);
    s.agents.maya.battery = 0;
    expect(talkCheck(s, 'maya')).not.toBeNull();
  });

  it('agents are absent when their schedule says so', () => {
    const s = fresh();
    s.minute = 9 * 60;
    at(s, 'talley2', 'f2.oneearth.seat');
    expect(talkCheck(s, 'maya')).not.toBeNull();
  });

  it('agent turns cannot exceed engine caps or invent actions', () => {
    const s = fresh();
    const r0 = s.agents.dev.rel;
    applyAgentTurn(s, 'dev', { say: 'hi', action: 'give', action_arg: 'gold', relationship_delta: 50, replies: [], memory: '' });
    expect(s.agents.dev.rel - r0).toBeLessThanOrEqual(3);
    expect(s.energy).toBe(85);
  });

  it('invites: offered in person, accepted, attended', () => {
    const s = fresh();
    s.minute = 12 * 60;
    expect(allowedActions(s, 'jordan').argsFor.invite).toEqual(['jordan_meeting']);
    applyAgentTurn(s, 'jordan', { say: 'come!', action: 'invite', action_arg: 'jordan_meeting', relationship_delta: 0, replies: [], memory: '' });
    expect(s.invites.jordan_meeting.status).toBe('pending');
    respondInvite(s, 'jordan_meeting', true);
    const r0 = s.agents.jordan.rel;
    s.minute = 17 * 60 + 55;
    at(s, 'talley3', 'f3.club');
    advance(s, 70);
    expect(s.invites.jordan_meeting.status).toBe('attended');
    expect(s.agents.jordan.rel).toBeGreaterThan(r0);
  });

  it('invites: arrive by text, then missed after accepting', () => {
    const s = fresh();
    advance(s, 13 * 60 - s.minute);
    expect(s.invites.jordan_meeting.status).toBe('pending');
    expect(s.texts.length).toBe(1);
    respondInvite(s, 'jordan_meeting', true);
    const r0 = s.agents.jordan.rel;
    advance(s, 19 * 60 - s.minute);
    expect(s.invites.jordan_meeting.status).toBe('missed');
    expect(s.agents.jordan.rel).toBeLessThan(r0);
    expect(s.agents.jordan.memories.some((m) => m.importance >= 8)).toBe(true);
  });

  it('day 3 build night needs the first meeting attended', () => {
    const s = fresh();
    s.day = 3; s.minute = 12 * 60;
    expect(allowedActions(s, 'jordan').argsFor.invite).toBeUndefined();
    s.invites.jordan_meeting.status = 'attended';
    expect(allowedActions(s, 'jordan').argsFor.invite).toEqual(['jordan_build']);
  });

  it('the bus runs 7 AM to 10 PM; boarding needs service, leaving moves you and checks the bucket', () => {
    expect(busRunning(6 * 60 + 59)).toBe(false);
    expect(busRunning(7 * 60)).toBe(true);
    expect(busRunning(22 * 60)).toBe(false);
    const s = fresh();
    s.minute = 23 * 60;
    expect(boardBus(s, 'talley').ok).toBe(false);
    s.minute = 9 * 60;
    expect(boardBus(s, 'talley').ok).toBe(true);
    const r = leaveBus(s, 'belltower');
    expect(r.ok).toBe(true);
    expect({ x: s.x, y: s.y }).toEqual({ x: BUS_STOPS.belltower.x, y: BUS_STOPS.belltower.y });
    expect(s.bucket.wolfline).toBe(true);
  });

  it('riding passes time without costing energy', () => {
    const s = fresh(), still = fresh(), walked = fresh();
    passTime(s, 2.5);
    advance(still, 2);
    walkTime(walked, 2.5);
    expect(s.minute).toBe(still.minute);
    expect(s.energy).toBe(still.energy);
    expect(walked.energy).toBeLessThan(s.energy);
  });

  it('a car costs time, energy and stress, more stress against the signal', () => {
    const a = fresh(), b = fresh();
    struckByCar(a, true); struckByCar(b, false);
    expect(a.minute).toBe(b.minute);
    expect(a.energy).toBeLessThan(fresh().energy);
    expect(a.stress).toBeGreaterThan(b.stress);
  });

  it('the car can only be left on a lot; parking moves it and takes a minute', () => {
    const s = fresh();
    const m = s.minute;
    expect(parkCar(s, { x: 10, y: 10, angle: 1 }, false).ok).toBe(false);
    expect(s.car).not.toEqual({ x: 10, y: 10, angle: 1 });
    expect(parkCar(s, { x: 10, y: 10, angle: 1 }, true).ok).toBe(true);
    expect(s.car).toEqual({ x: 10, y: 10, angle: 1 });
    expect(s.minute).toBe(m + 1);
  });

  it('a red-light ticket costs money (never below zero) and is on the statement', () => {
    const s = fresh();
    const money = s.money;
    redLightTicket(s);
    expect(s.money).toBe(money - RED_LIGHT_FINE);
    expect(s.txns.at(-1)!.amount).toBe(-RED_LIGHT_FINE);
    s.money = 10;
    redLightTicket(s);
    expect(s.money).toBe(0);
  });

  it('old saves get a car', () => {
    const s = fresh() as Partial<GameState>;
    delete s.car;
    expect(migrate(s as GameState).car).toBeDefined();
  });

  it('staying up to 2 AM triggers a pass-out event', () => {
    const s = fresh();
    s.minute = 25 * 60 + 55;
    expect(advance(s, 10).some((e) => e.kind === 'passout')).toBe(true);
  });
});
