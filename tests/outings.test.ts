// Outings: going somewhere with a character as a small mission. Only what the engine allows is
// offered; arriving makes it happen; it can be called off; and when it is impossible the
// conversation never offers it (no action, no reply chips).
import { describe, expect, it } from 'vitest';
import { newGame, type GameState } from '../src/engine/state';
import { agentHere, allowedActions, applyAgentTurn, type AgentTurn } from '../src/engine/engine';
import {
  atOuting, cancelOuting, finishOuting, outingBlocker, outingOptions, outingTarget, outingTick, respondOuting, startOuting,
} from '../src/engine/outings';
import { OUTINGS, OUTING_BY_ID } from '../src/data/outings';
import { MAPS } from '../src/maps/index';
import { fallbackTurn } from '../src/agents/fallback';
import { safeReplies } from '../src/agents/runtime';

const traits = { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 };
/** Day 1, 7:30 PM, next to Maya in Talley's first-floor lounge: she is free until 10. */
function withMaya(): GameState {
  const s = newGame({ name: 'Test', pronouns: 'they/them', traits: { ...traits }, budget: 'steady' });
  s.day = 1; s.minute = 19 * 60 + 30;
  const spot = MAPS.talley1.spots['f1.lounge.sofa'];
  s.mapId = 'talley1'; s.x = spot.x + 1; s.y = spot.y;
  s.agents.maya.rel = 50;
  return s;
}
const turn = (action: string, arg: string): AgentTurn => ({ say: 'ok', action, action_arg: arg, relationship_delta: 0, replies: [], memory: '' });

describe('outings', () => {
  it('every outing has a real place on the map', () => {
    for (const o of OUTINGS) expect(outingTarget(o), o.id).not.toBeNull();
  });

  it('offers only what fits the character and the moment', () => {
    const s = withMaya();
    const opts = outingOptions(s, 'maya');
    expect(opts.length).toBeGreaterThan(0);
    for (const id of opts) expect(OUTING_BY_ID[id].with).toContain('maya');
    expect(allowedActions(s, 'maya').argsFor.go_together).toEqual(opts);
    // A study session of an hour does not fit before she leaves at 10? It does at 7:30; at 9:15 it does not
    s.minute = 21 * 60 + 15;
    expect(outingOptions(s, 'maya')).not.toContain('library_study');
  });

  it('nothing is possible with someone working, a stranger, when broke, or before your class', () => {
    const s = withMaya();
    // Sam behind the counter at 10 AM
    s.minute = 10 * 60; s.mapId = 'talley1';
    expect(outingOptions(s, 'sam')).toEqual([]);
    const t = withMaya();
    t.agents.maya.rel = 10;
    expect(outingOptions(t, 'maya')).toEqual([]);
    const u = withMaya();
    u.money = 0;
    expect(outingOptions(u, 'maya').every((id) => OUTING_BY_ID[id].cost === 0)).toBe(true);
    // Day 1 at 9:50 AM, CH 101 at 10:15: nothing that would make you late
    const v = withMaya();
    v.minute = 9 * 60 + 50; v.mapId = 'campus';
    for (const id of ['jordan', 'maya', 'dev']) {
      for (const oid of outingOptions(v, id)) expect(OUTING_BY_ID[oid].minutes).toBeLessThan(25);
    }
  });

  it('when nothing is possible, the conversation never offers it', () => {
    const s = withMaya();
    s.agents.maya.rel = 10;
    expect(allowedActions(s, 'maya').actions).not.toContain('go_together');
    expect(safeReplies(s, 'maya', ['Want to grab food later?', 'How was lab?', 'Want to study together?'])).toEqual(['How was lab?']);
    // A model that picks it anyway changes nothing
    expect(applyAgentTurn(s, 'maya', turn('go_together', 'tuffys_shake')).action).toBe('none');
    expect(s.outingOffer).toBeNull();
    // The scripted fallback says not right now
    const ft = fallbackTurn(s, 'maya', allowedActions(s, 'maya'), 1, 'want to hang out together?');
    expect(ft.action).toBe('none');
    expect(ft.say).toMatch(/not right now/i);
  });

  it('a suggestion becomes an offer; accepting starts the walk and they come with you', () => {
    const s = withMaya();
    const id = outingOptions(s, 'maya')[0];
    const applied = applyAgentTurn(s, 'maya', turn('go_together', id));
    expect(applied.action).toBe('go_together');
    expect(s.outingOffer).toEqual({ agent: 'maya', id });
    // Offered once at a time
    expect(allowedActions(s, 'maya').actions).not.toContain('go_together');
    expect(respondOuting(s, true).ok).toBe(true);
    expect(s.outing?.agent).toBe('maya');
    s.x += 5;
    expect(agentHere(s, 'maya')!.pos).toEqual({ x: s.x, y: s.y });
    // Nobody else's outing while this one is on
    expect(outingBlocker(s, 'dev', OUTING_BY_ID.pcj_coffee)).toMatch(/already out/);
  });

  it('arriving makes it happen: time, cost, effects, a memory, once a day', () => {
    const s = withMaya();
    expect(startOuting(s, 'maya', 'pcj_coffee').ok).toBe(true);
    const t = outingTarget(OUTING_BY_ID.pcj_coffee)!;
    s.mapId = t.mapId; s.x = t.x; s.y = t.y + t.h;
    expect(atOuting(s)).toBe(true);
    const before = { minute: s.minute, money: s.money, rel: s.agents.maya.rel, stress: s.stress };
    const r = outingTick(s)!;
    expect(r.ok).toBe(true);
    expect(s.minute).toBe(before.minute + OUTING_BY_ID.pcj_coffee.minutes);
    expect(s.money).toBeCloseTo(before.money - OUTING_BY_ID.pcj_coffee.cost, 2);
    expect(s.agents.maya.rel).toBe(before.rel + OUTING_BY_ID.pcj_coffee.effects.rel);
    expect(s.stress).toBeLessThan(before.stress + 1);
    expect(s.agents.maya.memories.some((m) => m.text.includes('grabbed coffee'))).toBe(true);
    expect(s.outing).toBeNull();
    expect(outingOptions(s, 'maya')).toEqual([]);
    expect(finishOuting(s).ok).toBe(false);
  });

  it('can be called off, and is called off if you never get there', () => {
    const s = withMaya();
    startOuting(s, 'maya', 'tuffys_shake');
    const rel = s.agents.maya.rel;
    expect(cancelOuting(s, 'player').msg).toMatch(/call it off/);
    expect(s.agents.maya.rel).toBe(rel - 2);
    expect(s.outing).toBeNull();
    const t = withMaya();
    startOuting(t, 'maya', 'tuffys_shake');
    t.minute = t.outing!.deadline % 1440 + 1;
    expect(outingTick(t)!.msg).toMatch(/never made it/);
    expect(t.outing).toBeNull();
  });

  it('the scripted fallback picks the outing you asked for', () => {
    const s = withMaya();
    const ft = fallbackTurn(s, 'maya', allowedActions(s, 'maya'), 1, 'want to split a milkshake at tuffys?');
    expect(ft.action).toBe('go_together');
    expect(ft.action_arg).toBe('tuffys_shake');
  });
});
