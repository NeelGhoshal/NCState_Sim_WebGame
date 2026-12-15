// Conversation accuracy: a turn must match what is true (the engine's facts) and what it says.
// Mirrors ground_turn in ai/app/validate.py (tested in ai/tests/test_service.py).
import { describe, expect, it } from 'vitest';
import { earlierTopic, groundTurn, mentions, topUpReplies, type Grounding } from '../src/agents/schema';
import { turnContext } from '../src/agents/runtime';
import { newGame } from '../src/engine/state';
import type { AgentTurn } from '../src/engine/engine';

const turn = (t: Partial<AgentTurn>): AgentTurn => ({ say: 'Hi.', action: 'none', action_arg: '', relationship_delta: 0, replies: [], memory: '', ...t });
const g = (x: Partial<Grounding> = {}): Grounding => ({
  labels: { share_info: { f1: "Tuffy's milkshakes are the best stress cure in Talley." }, go_together: { pcj: 'Grab coffee at Port City Java' } },
  times: [10 * 60 + 15], said: ['how was your day?'], first: 'Maya', player: 'Alex', playerText: 'how was your day?', ...x,
});

describe('grounding a turn', () => {
  it('rejects a clock time the game did not give, allows the ones it did', () => {
    expect(groundTurn(turn({ say: 'Class is at 2pm.' }), g()).ok).toBe(false);
    expect(groundTurn(turn({ say: 'Class is at 10:15.' }), g()).ok).toBe(true);
  });

  it('drops an action the words do not carry out', () => {
    const end = groundTurn(turn({ say: 'Morning. You in CH 101?', action: 'end_conversation' }), g());
    expect(end.ok && end.value.action).toBe('none');
    const bye = groundTurn(turn({ say: 'Gotta run, see you in class!', action: 'end_conversation' }), g());
    expect(bye.ok && bye.value.action).toBe('end_conversation');
    const silent = groundTurn(turn({ say: "What's your mood today?", action: 'share_info', action_arg: 'f1' }), g());
    expect(silent.ok && silent.value.action).toBe('none');
    const shared = groundTurn(turn({ say: "Honestly? Tuffy's milkshakes cure any stress.", action: 'share_info', action_arg: 'f1' }), g());
    expect(shared.ok && shared.value.action).toBe('share_info');
    const coffee = groundTurn(turn({ say: 'Want to grab a coffee?', action: 'go_together', action_arg: 'pcj' }), g());
    expect(coffee.ok && coffee.value.action).toBe('go_together');
    expect(mentions('Want to study?', 'Grab coffee at Port City Java', new Set())).toBe(false);
  });

  it('cleans the suggested replies the same way as the service', () => {
    const r = groundTurn(turn({ say: 'Rough day?', replies: ['How was your day?', 'Yeah, chem was hard.', 'yeah, chem was hard', 'Maya: I know', 'See you at 9pm'] }), g());
    expect(r.ok && r.value.replies).toEqual(['Yeah, chem was hard.']);
  });

  it('rejects a weekday the game did not give, allows the ones it did', () => {
    const facts = { dayText: 'It is Monday. Interest meeting, Monday at 6:00 PM.', times: [18 * 60] };
    expect(groundTurn(turn({ say: 'We meet every Thursday at 6 PM.' }), g(facts)).ok).toBe(false);
    expect(groundTurn(turn({ say: 'We meet Monday at 6 PM.' }), g(facts)).ok).toBe(true);
    const r = groundTurn(turn({ say: 'Come by!', replies: ['See you Friday!', 'See you tonight!'] }), g(facts));
    expect(r.ok && r.value.replies).toEqual(['See you tonight!']);
  });

  it('drops a reply that names a course the player is not taking', () => {
    const r = groundTurn(turn({ say: 'You in my classes?', replies: ["Yeah, I'm in your ENG 101.", 'Just CH 101.', 'Not sure.'] }), g({ courses: ['CH 101'] }));
    expect(r.ok && r.value.replies).toEqual(['Just CH 101.', 'Not sure.']);
  });

  it('always offers three reply chips that fit, never repeating the player', () => {
    expect(topUpReplies(['Yeah, chem was hard.'], 'Rough day?', ['hi'])).toHaveLength(3);
    expect(topUpReplies([], 'Rough day?', ['What about you?'])).not.toContain('What about you?');
    expect(topUpReplies(['a', 'b', 'c', 'd'], 'Hi.', [])).toEqual(['a', 'b', 'c']);
  });

  it('gives the character true facts: time and place, the player\'s classes and tests, where they go next', () => {
    const s = newGame({ name: 'Alex', pronouns: 'they/them', traits: { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 }, budget: 'steady' });
    s.minute = 8 * 60 + 10; s.mapId = 'talley1';
    const c = turnContext(s, 'dev');
    expect(c[0]).toMatch(/Monday \(day 1 of 3\), 8:10 AM/);
    expect(c[1]).toMatch(/^The player, Alex, is a first-year/);
    expect(c.some((l) => /CH 101/.test(l) && /10:15 AM/.test(l))).toBe(true);
    expect(c.some((l) => /quiz/i.test(l))).toBe(true);
    expect(c.some((l) => /^At 9:30 AM you will be/.test(l))).toBe(true);
  });

  it('offers more chips as the conversation goes on, drawn from it, never repeating the last ones', () => {
    const earlier = ['what is this table for?', 'This is Pack Makers, the campus makers club. We build robots.'];
    const five = topUpReplies(['Can I see one?'], 'We meet tonight in Talley.', ['what is this table for?'], { count: 5, earlier, skip: ['Jordan', 'Alex'] });
    expect(five).toHaveLength(5);
    expect(five.some((r) => r.includes('Pack Makers'))).toBe(true);
    const shown = ['Oh, really? Tell me more.'];
    expect(topUpReplies([], 'Nice.', [], { count: 4, shown })).not.toContain('Oh, really? Tell me more.');
    // The model's chips are kept up to the count; ones just shown are dropped
    const r = groundTurn(turn({ say: 'Rough day?', replies: ['a', 'b', 'c', 'd', 'e'] }), g({ count: 4, shown: ['b'] }));
    expect(r.ok && r.value.replies).toEqual(['a', 'c', 'd', 'e']);
  });

  it('finds something named earlier, not in the latest line or a name', () => {
    expect(earlierTopic(['I love Port City Java.'], 'Want coffee?', [])).toBe('Port City Java');
    expect(earlierTopic(['I love Port City Java.'], 'Port City Java is great.', [])).toBe(null);
    expect(earlierTopic(['We fixed the printer yesterday.'], 'Cool.', [])).toBe('the printer');
  });
});

