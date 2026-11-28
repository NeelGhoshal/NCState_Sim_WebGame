import { describe, it, expect } from 'vitest';
import { newGame, migrate, type GameState } from '../src/engine/state';
import { advance, allowedActions, applyAgentTurn } from '../src/engine/engine';
import { favorDeadline, FAVOR_BY_ID } from '../src/engine/favors';
import {
  ODDS_MAX, ODDS_MIN, askRequest, dropOpenRequests, extensionUntil, openRequest, requestOdds, requestOptions,
} from '../src/engine/persuade';
import { fallbackTurn } from '../src/agents/fallback';
import { validateTurn } from '../src/agents/schema';

const traits = { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 };
const fresh = (charisma = 5): GameState => newGame({ name: 'Test', pronouns: 'they/them', traits: { ...traits, charisma }, budget: 'steady' });
const turn = (action: string, arg = '') => ({ say: 'x', action, action_arg: arg, relationship_delta: 0, replies: [], memory: '' });

/** Asks, forcing the engine's roll either way, so both branches can be tested. */
function ask(s: GameState, agent: string, id: string, canAgree: boolean) {
  expect(askRequest(s, agent, id)).not.toBeNull();
  s.requests[id].canAgree = canAgree;
}

describe('persuasion', () => {
  it('odds come from history and charisma, and are capped both ways', () => {
    const s = fresh();
    const base = requestOdds(s, 'maya', 'extension');
    s.favors.maya_notebook.status = 'done';
    const helped = requestOdds(s, 'maya', 'extension');
    expect(helped).toBeGreaterThan(base);
    s.favors.maya_notebook.status = 'failed';
    s.invites.maya_dinner.status = 'missed';
    expect(requestOdds(s, 'maya', 'extension')).toBeLessThan(base);
    s.agents.maya.rel = 0;
    expect(requestOdds(s, 'maya', 'extension')).toBe(ODDS_MIN);
    const t = fresh(10);
    t.agents.maya.rel = 100; t.favors.maya_notebook.status = 'done';
    expect(requestOdds(t, 'maya', 'extension')).toBe(ODDS_MAX);
    expect(requestOdds(fresh(9), 'dev', 'notes')).toBeGreaterThan(requestOdds(fresh(1), 'dev', 'notes'));
  });

  it('only offers requests the engine can grant: an extension needs the character around for it', () => {
    const s = fresh();
    s.day = 1; s.minute = 16 * 60;
    expect(requestOptions(s, 'maya')).toEqual([]);
    s.favors.maya_notebook.status = 'accepted';
    expect(requestOptions(s, 'maya').map((o) => o.id)).toEqual(['extension:maya_notebook']);
    expect(extensionUntil(s, 'maya_notebook')).toBe(23 * 60); // Maya is home at Tucker until late
    // Jordan leaves campus at 10 PM on day 2, so there is no later deadline to give.
    s.day = 2; s.minute = 15 * 60; s.agents.jordan.met = true;
    s.favors.jordan_printer_fix.status = 'accepted';
    expect(extensionUntil(s, 'jordan_printer_fix')).toBeNull();
    expect(requestOptions(s, 'jordan')).toEqual([]);
  });

  it('while a request is open the only actions are the answers, and yes only if the roll allows it', () => {
    const s = fresh();
    s.minute = 16 * 60; s.favors.maya_notebook.status = 'accepted';
    ask(s, 'maya', 'extension:maya_notebook', false);
    const allowed = allowedActions(s, 'maya');
    expect(allowed.actions).toEqual(['refuse_request']);
    // A model that says yes anyway is downgraded by validation, and the engine settles it as a no.
    const checked = validateTurn(JSON.stringify(turn('agree_request', 'extension:maya_notebook')), allowed);
    expect(checked.ok && checked.value.action).toBe('none');
    const applied = applyAgentTurn(s, 'maya', turn('agree_request', 'extension:maya_notebook'));
    expect(applied.action).toBe('refuse_request');
    expect(s.requests['extension:maya_notebook'].status).toBe('refused');
    expect(favorDeadline(s, FAVOR_BY_ID.maya_notebook)).toBe(22 * 60);
    // One attempt per request
    expect(requestOptions(s, 'maya')).toEqual([]);
    expect(allowedActions(s, 'maya').actions).toContain('none');
  });

  it('an agreed extension moves the deadline the engine enforces', () => {
    const s = fresh();
    s.minute = 16 * 60; s.favors.maya_notebook.status = 'accepted';
    ask(s, 'maya', 'extension:maya_notebook', true);
    expect(allowedActions(s, 'maya').actions).toEqual(['agree_request', 'refuse_request']);
    const t = fallbackTurn(s, 'maya', allowedActions(s, 'maya'), 1, 'more time?');
    expect(t.action).toBe('agree_request');
    applyAgentTurn(s, 'maya', t);
    expect(s.favors.maya_notebook.until).toBe(23 * 60);
    advance(s, 22 * 60 + 5 - s.minute);
    expect(s.favors.maya_notebook.status).toBe('accepted'); // not failed at the old deadline
    advance(s, 23 * 60 - s.minute);
    expect(s.favors.maya_notebook.status).toBe('failed');
  });

  it('a rain check spares the missed-invitation penalty; a refusal keeps it', () => {
    const play = (agree: boolean) => {
      const s = fresh();
      s.day = 2; s.minute = 12 * 60; s.invites.maya_dinner.status = 'accepted';
      ask(s, 'maya', 'excuse:maya_dinner', agree);
      applyAgentTurn(s, 'maya', fallbackTurn(s, 'maya', allowedActions(s, 'maya'), 1, 'rain check?'));
      const r0 = s.agents.maya.rel;
      advance(s, 19 * 60 - s.minute);
      return { status: s.invites.maya_dinner.status, lost: r0 - s.agents.maya.rel };
    };
    expect(play(true)).toEqual({ status: 'declined', lost: 0 });
    expect(play(false)).toEqual({ status: 'missed', lost: 6 });
  });

  it('notes for a missed class only from a classmate, after class, and they add knowledge', () => {
    const s = fresh();
    s.minute = 10 * 60;
    expect(requestOptions(s, 'dev')).toEqual([]); // class has not happened yet
    s.minute = 14 * 60;
    expect(requestOptions(s, 'maya').some((o) => o.kind === 'notes')).toBe(false);
    const o = requestOptions(s, 'dev').find((x) => x.kind === 'notes')!;
    expect(o.id).toBe('notes:ch101:1');
    ask(s, 'dev', o.id, true);
    const k0 = s.knowledge;
    applyAgentTurn(s, 'dev', turn('agree_request', o.id));
    expect(s.knowledge).toBeGreaterThan(k0);
    s.classAttended['ch101:3'] = true; s.day = 3;
    expect(requestOptions(s, 'dev').some((x) => x.kind === 'notes')).toBe(false);
  });

  it('the roll is stable, and an unanswered request lapses', () => {
    const a = fresh(), b = fresh();
    for (const s of [a, b]) { s.minute = 14 * 60; askRequest(s, 'dev', 'notes:ch101:1'); }
    expect(a.requests['notes:ch101:1'].canAgree).toBe(b.requests['notes:ch101:1'].canAgree);
    expect(openRequest(a, 'dev')).toBe('notes:ch101:1');
    dropOpenRequests(a, 'dev');
    expect(openRequest(a, 'dev')).toBeNull();
    expect(requestOptions(a, 'dev').some((x) => x.id === 'notes:ch101:1')).toBe(true);
    // Left open too long, it no longer blocks the conversation
    advance(b, 20);
    expect(openRequest(b, 'dev')).toBeNull();
  });

  it('old saves gain request, vote and session state', () => {
    const s = fresh() as Partial<GameState>;
    delete s.requests; delete s.votes; delete s.session;
    const m = migrate(s as GameState);
    expect(m.requests).toEqual({});
    expect(m.votes.build_project.status).toBe('open');
    expect(m.session.entries).toEqual([]);
  });
});
