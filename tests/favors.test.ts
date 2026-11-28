import { describe, it, expect } from 'vitest';
import { ALL_FAVORS, AGENT_BY_ID } from '../src/data/agents';
import { newGame, migrate, type GameState } from '../src/engine/state';
import { advance, allowedActions, applyAgentTurn, doFavor, sleep } from '../src/engine/engine';
import { FAVOR_FAILED_REL, favorBlocker, respondFavor } from '../src/engine/favors';
import { validateTexts, clockTimes, type TextPurpose } from '../src/agents/schema';
import { MAPS } from '../src/maps/index';

const traits = { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 };
const fresh = (): GameState => newGame({ name: 'Test', pronouns: 'they/them', traits: { ...traits }, budget: 'steady' });
const turn = (action: string, arg = '') => ({ say: 'x', action, action_arg: arg, relationship_delta: 0, replies: [], memory: '' });
const at = (s: GameState, mapId: string, spot: string) => { const p = MAPS[mapId].spots[spot]; s.mapId = mapId; s.x = p.x; s.y = p.y; };

describe('favors', () => {
  it('every favor has a sane window and its text arrives inside it', () => {
    for (const f of ALL_FAVORS) {
      expect(f.from).toBeLessThan(f.to);
      if (f.textAt !== undefined) expect(f.textAt >= f.from && f.textAt < f.to).toBe(true);
      expect(f.reward.rel).toBeGreaterThan(0);
    }
  });

  it('can be asked only in its window, and only of people you have met when it says so', () => {
    const s = fresh();
    s.minute = 11 * 60;
    expect(allowedActions(s, 'maya').argsFor.ask_favor).toBeUndefined();
    s.minute = 12 * 60;
    expect(allowedActions(s, 'maya').argsFor.ask_favor).toEqual(['maya_notebook']);
    s.minute = 15 * 60;
    expect(allowedActions(s, 'dev').argsFor.ask_favor).toBeUndefined(); // not met yet
    s.agents.dev.met = true;
    expect(allowedActions(s, 'dev').argsFor.ask_favor).toEqual(['dev_flashcards']);
  });

  it('item favor: asked in person, accepted, the item is handed over for the reward', () => {
    const s = fresh();
    s.minute = 12 * 60 + 10;
    at(s, 'talley2', 'f2.oneearth.seat');
    const applied = applyAgentTurn(s, 'maya', turn('ask_favor', 'maya_notebook'));
    expect(applied.favorId).toBe('maya_notebook');
    expect(s.favors.maya_notebook.status).toBe('pending');
    expect(favorBlocker(s, 'maya_notebook')).toMatch(/notebook/);
    expect(doFavor(s, 'maya_notebook').ok).toBe(false);
    respondFavor(s, 'maya_notebook', true);
    s.flags.notebook = 1;
    const r0 = s.agents.maya.rel;
    const r = doFavor(s, 'maya_notebook');
    expect(r.ok).toBe(true);
    expect(s.flags.notebook).toBe(0);
    expect(s.favors.maya_notebook.status).toBe('done');
    expect(s.agents.maya.rel).toBe(r0 + AGENT_BY_ID.maya.favors![0].reward.rel);
    expect(allowedActions(s, 'maya').argsFor.ask_favor).toBeUndefined();
  });

  it('time favor costs its minutes and needs the character to stay long enough', () => {
    const s = fresh();
    s.agents.dev.met = true;
    s.favors.dev_flashcards.status = 'pending';
    s.minute = 22 * 60 + 50; // Dev leaves the lounge at 11 PM
    at(s, 'talley3', 'f3.e2.a');
    expect(favorBlocker(s, 'dev_flashcards')).toMatch(/leave/);
    s.minute = 20 * 60;
    const k0 = s.knowledge;
    expect(doFavor(s, 'dev_flashcards').ok).toBe(true);
    expect(s.minute).toBe(20 * 60 + 20);
    expect(s.knowledge).toBeGreaterThan(k0);
  });

  it('arrives by text at its time, uses a stored draft, and costs trust if accepted and not done', () => {
    const s = fresh();
    s.drafts['favor:maya_notebook'] = 'notebook emergency. graph paper. please';
    advance(s, 15 * 60 + 30 - s.minute);
    expect(s.favors.maya_notebook.status).toBe('pending');
    const text = s.texts.find((t) => t.ref?.id === 'maya_notebook')!;
    expect(text.body).toBe('notebook emergency. graph paper. please');
    expect(text.ref).toEqual({ kind: 'favor', id: 'maya_notebook' });
    respondFavor(s, 'maya_notebook', true);
    const r0 = s.agents.maya.rel;
    advance(s, 22 * 60 - s.minute);
    expect(s.favors.maya_notebook.status).toBe('failed');
    expect(s.agents.maya.rel).toBe(r0 + FAVOR_FAILED_REL);
  });

  it('invitation texts use the scripted body when there is no draft, and carry a ref', () => {
    const s = fresh();
    advance(s, 13 * 60 - s.minute);
    const text = s.texts.find((t) => t.ref?.kind === 'invite')!;
    expect(text.ref!.id).toBe('jordan_meeting');
    expect(text.body).toBe(AGENT_BY_ID.jordan.invites[0].textBody);
  });

  it('going to bed settles favors that are still open', () => {
    const s = fresh();
    s.favors.maya_notebook.status = 'accepted';
    s.minute = 21 * 60;
    sleep(s);
    expect(s.favors.maya_notebook.status).toBe('failed');
  });

  it('old saves gain favor and draft state', () => {
    const s = fresh() as Partial<GameState>;
    delete s.favors; delete s.drafts;
    const m = migrate(s as GameState);
    expect(m.favors.maya_notebook.status).toBe('unoffered');
    expect(m.drafts).toEqual({});
  });
});

describe('drafted text validation', () => {
  const purposes: TextPurpose[] = [
    { key: 'invite:jordan_meeting', kind: 'invite', about: 'meeting today from 6:00 PM to 7:00 PM', sendAt: 780, times: [1080, 1140], scripted: 'x' },
    { key: 'favor:maya_notebook', kind: 'favor', about: 'notebook, store closes at 7 PM', sendAt: 930, times: [1320], scripted: 'x' },
  ];

  it('reads clock times in the usual spellings', () => {
    expect([...clockTimes('meet at 6pm or 6:30, not 7 am')].sort((a, b) => a - b)).toEqual([360, 390, 420]);
    expect(clockTimes('20 min, 3rd floor').size).toBe(0);
  });

  it('keeps drafts that use only the given times, drops others and unknown keys', () => {
    const r = validateTexts({
      'invite:jordan_meeting': 'meeting at 6pm!! free pizza',
      'favor:maya_notebook': 'grab me a notebook by 9pm?',
      'invite:made_up': 'party at 11',
    }, purposes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({ 'invite:jordan_meeting': 'meeting at 6pm!! free pizza' });
    expect(r.warnings.some((w) => w.includes('maya_notebook'))).toBe(true);
  });

  it('allows times mentioned in the engine description', () => {
    const r = validateTexts({ 'favor:maya_notebook': '"outfitters closes at 7pm, pls hurry"' }, purposes);
    expect(r.ok && r.value['favor:maya_notebook']).toBe('outfitters closes at 7pm, pls hurry');
  });

  it('fails when nothing usable came back', () => {
    expect(validateTexts({}, purposes).ok).toBe(false);
    expect(validateTexts('nope', purposes).ok).toBe(false);
  });
});
