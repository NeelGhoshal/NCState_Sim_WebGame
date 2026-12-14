// Characters who come over to talk, and texting characters back. The engine decides who comes,
// when and why, and what a text answer can change; the model only writes words.
import { describe, it, expect } from 'vitest';
import { AGENTS } from '../src/data/agents';
import { newGame, type GameState } from '../src/engine/state';
import { allowedActions, applyAgentTurn, startConversation } from '../src/engine/engine';
import { APPROACH, approachReason, markApproach, nextApproach } from '../src/engine/approach';
import { TEXTING, receiveReply, replyMinute, sendPlayerText, sentToday, textBlocker, textTimes, thread } from '../src/engine/textchat';
import { fallbackOpener, fallbackTextReply } from '../src/agents/fallback';
import { validateTextReply, validateTurn } from '../src/agents/schema';
import { respondFavor } from '../src/engine/favors';
import { MAPS } from '../src/maps/index';

const traits = { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 };
const fresh = (): GameState => newGame({ name: 'Test', pronouns: 'they/them', traits: { ...traits }, budget: 'steady' });
const at = (s: GameState, mapId: string, spot: string, dx = 0) => { const p = MAPS[mapId].spots[spot]; s.mapId = mapId; s.x = p.x + dx; s.y = p.y; };

describe('characters who come over', () => {
  it('Jordan, tabling in the Brickyard, comes over to recruit you for the meeting', () => {
    const s = fresh();
    s.minute = 10 * 60;
    at(s, 'campus', 'c.brickyard', 2);
    const ap = approachReason(s, 'jordan');
    expect(ap?.reason).toBe('invite');
    expect(ap?.ref).toBe('jordan_meeting');
  });

  it('nobody comes from out of range, and each character comes at most once a day', () => {
    const s = fresh();
    s.minute = 10 * 60;
    at(s, 'campus', 'c.brickyard', APPROACH.range + 3);
    expect(nextApproach(s)).toBeNull();
    at(s, 'campus', 'c.brickyard', 1);
    // Find a half hour whose stable roll lets Jordan come over
    let ap = null;
    for (let m = 9 * 60; m < 11 * 60 && !ap; m += 30) { s.minute = m; ap = nextApproach(s); }
    expect(ap?.id).toBe('jordan');
    markApproach(s, ap!);
    for (let m = s.minute; m < 11 * 60 + 20; m += 5) { s.minute = m; expect(nextApproach(s)).toBeNull(); }
  });

  it('waits after any approach, and after a conversation with that character', () => {
    const s = fresh();
    s.minute = 9 * 60 + 30;
    at(s, 'campus', 'c.brickyard', 1);
    markApproach(s, { id: 'maya', reason: 'hello', about: '' });
    expect(nextApproach(s)).toBeNull(); // the global gap
    s.approachAt = undefined;
    startConversation(s, 'jordan');
    s.minute += APPROACH.afterTalk - 5;
    expect(approachReason(s, 'jordan')).toBeNull();
    s.minute += 10;
    expect(approachReason(s, 'jordan')).not.toBeNull();
  });

  it('someone you have not met only comes over to invite you', () => {
    const s = fresh();
    s.minute = 12 * 60 + 10;
    at(s, 'talley2', 'f2.oneearth.seat', 1);
    s.agents.maya.met = false;
    // Maya has a favor to ask at lunch, but she does not ask strangers for favors this way
    expect(approachReason(s, 'maya')).toBeNull();
    s.agents.maya.met = true;
    expect(approachReason(s, 'maya')?.reason).toBe('favor');
  });

  it('comes to remind you of a favor you said yes to that is due soon', () => {
    const s = fresh();
    s.minute = 12 * 60 + 10;
    s.agents.maya.met = true;
    applyAgentTurn(s, 'maya', { say: 'x', action: 'ask_favor', action_arg: 'maya_notebook', relationship_delta: 0, replies: [], memory: '' });
    respondFavor(s, 'maya_notebook', true);
    s.minute = 20 * 60 + 30; // due at 10 PM; Maya is in the first-floor lounge
    at(s, 'talley1', 'f1.lounge.sofa', 1);
    expect(approachReason(s, 'maya')?.reason).toBe('reminder');
  });

  it('supporting characters never come over', () => {
    const s = fresh();
    for (const def of AGENTS.filter((a) => a.tier === 'supporting')) expect(approachReason(s, def.id)).toBeNull();
  });

  it('a scripted opener only ever takes an action the engine allows, and passes the client check', () => {
    const s = fresh();
    s.minute = 10 * 60;
    at(s, 'campus', 'c.brickyard', 1);
    const ap = approachReason(s, 'jordan')!;
    const allowed = allowedActions(s, 'jordan');
    const t = fallbackOpener(s, 'jordan', ap, allowed);
    expect(t.action).toBe('invite');
    const checked = validateTurn(JSON.stringify(t), allowed);
    expect(checked.ok && checked.value.action).toBe('invite');
    const applied = applyAgentTurn(s, 'jordan', t);
    expect(applied.inviteId).toBe('jordan_meeting');
    expect(s.invites.jordan_meeting.status).toBe('pending');
    for (const reason of ['reminder', 'missed', 'news', 'hello'] as const) {
      const o = fallbackOpener(s, 'jordan', { id: 'jordan', reason, about: '' }, allowedActions(s, 'jordan'));
      expect(o.say.length).toBeGreaterThan(0);
      expect(o.action === 'none' || allowedActions(s, 'jordan').actions.includes(o.action)).toBe(true);
    }
  });
});

describe('texting characters back', () => {
  it('needs their number, a sane hour, and stops after a few texts a day', () => {
    const s = fresh();
    s.minute = 11 * 60;
    expect(textBlocker(s, 'maya')).toMatch(/number/);
    s.agents.maya.met = true;
    expect(textBlocker(s, 'maya')).toBeNull();
    for (let i = 0; i < TEXTING.perDay; i++) {
      expect(sendPlayerText(s, 'maya', `hi ${i}`).ok).toBe(true);
      if (i < TEXTING.perDay - 1) expect(textBlocker(s, 'maya')).toMatch(/Wait/); // one at a time
      receiveReply(s, 'maya', `hi ${i}`, { say: 'hey', relationship_delta: 0, memory: '' });
    }
    expect(sentToday(s, 'maya')).toBe(TEXTING.perDay);
    expect(textBlocker(s, 'maya')).toMatch(/enough/);
    s.day = 2; s.minute = 6 * 60 + 30; // before the 7:30 wake-up
    expect(textBlocker(s, 'maya')).toMatch(/asleep/);
  });

  it('costs a minute; the answer arrives later and moves the relationship at most one point', () => {
    const s = fresh();
    s.minute = 11 * 60;
    s.agents.maya.met = true;
    const rel = s.agents.maya.rel;
    sendPlayerText(s, 'maya', 'how was lab?');
    expect(s.minute).toBe(11 * 60 + TEXTING.cost);
    const msg = receiveReply(s, 'maya', 'how was lab?', { say: 'pipettes. never again', relationship_delta: 3, memory: 'They asked about lab.' });
    expect(s.agents.maya.rel).toBe(rel + 1);
    expect(msg.minute).toBeGreaterThan(s.minute);
    // Not on the phone until it arrives
    expect(thread(s, 'maya').some((t) => t.body === 'pipettes. never again')).toBe(false);
    s.minute = msg.minute;
    expect(thread(s, 'maya').map((t) => t.body)).toEqual(['how was lab?', 'pipettes. never again']);
    expect(s.agents.maya.memories.some((m) => m.text === 'They asked about lab.')).toBe(true);
  });

  it('answers take longer when they are in class, and the delay is stable', () => {
    const s = fresh();
    s.minute = 9 * 60; // Maya is in biology lecture (offscreen)
    const busy = replyMinute(s, 'maya') - s.minute;
    expect(busy).toBeGreaterThanOrEqual(TEXTING.busyDelay);
    expect(replyMinute(s, 'maya')).toBe(replyMinute(s, 'maya'));
    s.minute = 12 * 60 + 30; // at lunch
    expect(replyMinute(s, 'maya') - s.minute).toBeLessThan(TEXTING.busyDelay);
  });

  it('an answer may only mention the times of plans the engine has with the player', () => {
    const s = fresh();
    s.day = 2; s.minute = 12 * 60;
    expect(textTimes(s, 'maya')).toEqual([]);
    s.invites.maya_dinner.status = 'accepted';
    const times = textTimes(s, 'maya');
    expect(times).toContain(18 * 60);
    expect(validateTextReply({ say: "see you at 6pm. tuffy's", relationship_delta: 1 }, times).ok).toBe(true);
    expect(validateTextReply({ say: 'come at 9pm instead' }, times).ok).toBe(false);
    expect(validateTextReply({ say: '' }, times).ok).toBe(false);
    const big = validateTextReply({ say: 'ok', relationship_delta: -7 }, times);
    expect(big.ok && big.value.relationship_delta).toBe(-1);
  });

  it('the scripted answer is in character and harmless', () => {
    const s = fresh();
    s.minute = 11 * 60;
    for (const id of ['maya', 'jordan', 'dev']) {
      const r = fallbackTextReply(s, id, 'hey');
      expect(r.say.length).toBeGreaterThan(0);
      expect(r.relationship_delta).toBe(0);
      expect(validateTextReply(r, []).ok).toBe(true);
    }
  });
});
