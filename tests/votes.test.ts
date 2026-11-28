import { describe, it, expect } from 'vitest';
import { newGame, type GameState } from '../src/engine/state';
import { advance, sleep } from '../src/engine/engine';
import { VOTES } from '../src/data/votes';
import { AGENT_BY_ID } from '../src/data/agents';
import { ballots, castVote, lobby, lobbyable, setVoteReasons, tallyVotes } from '../src/engine/votes';
import { validateVoteReasons } from '../src/agents/schema';

const traits = { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 };
const fresh = (): GameState => newGame({ name: 'Test', pronouns: 'they/them', traits: { ...traits }, budget: 'steady' });
const def = VOTES[0];
const day2 = () => { const s = fresh(); s.day = 2; s.minute = 9 * 60; return s; };

describe('club vote', () => {
  it('data is consistent: every voter has preferences for every option, members are not characters', () => {
    for (const v of VOTES) {
      for (const id of v.voters) for (const o of v.options) expect(v.prefs[id]?.[o.id]).toBeTypeOf('number');
      for (const m of v.members) expect(AGENT_BY_ID[m.id]).toBeUndefined();
      expect(v.voters).toContain(v.lead);
    }
  });

  it('ballots are deterministic and the tally picks the top option, ties to the lead', () => {
    expect(ballots(day2(), def)).toEqual(ballots(day2(), def));
    const t = tallyVotes(def, { jordan: 'arm', sam: 'plant', priya: 'arm', marcus: 'plant' });
    expect(t.result).toBe('arm');
    expect(t.tally).toEqual({ plant: 2, arm: 2, lamp: 0 });
  });

  it('lobbying only works with voters, while it is open', () => {
    const s = day2();
    expect(lobbyable(s, 'jordan').map((v) => v.id)).toEqual(['build_project']);
    expect(lobbyable(s, 'maya')).toEqual([]);
    expect(lobby(s, def.id, 'maya', 'arm')).toBeNull();
    s.minute = 21 * 60;
    expect(lobbyable(s, 'jordan')).toEqual([]);
  });

  it('a well-liked player pulls a vote; a disliked one does not', () => {
    for (const o of def.options) {
      const liked = day2(); liked.agents.jordan.rel = 90;
      lobby(liked, def.id, 'jordan', o.id);
      expect(ballots(liked, def).jordan).toBe(o.id);
    }
    // At rel 10 the pull is negative: arguing for Jordan's least favourite never wins them over.
    const s = day2(); s.agents.jordan.rel = 10;
    const worst = def.options.slice().sort((a, b) => def.prefs.jordan[a.id] - def.prefs.jordan[b.id])[0].id;
    lobby(s, def.id, 'jordan', worst);
    expect(ballots(s, def).jordan).not.toBe(worst);
  });

  it('winning over the lead carries the pick to members the player never meets', () => {
    const base = day2();
    const target = 'arm';
    const before = Object.entries(ballots(base, def)).filter(([v, o]) => !AGENT_BY_ID[v] && o === target).length;
    const s = day2(); s.agents.jordan.rel = 90; s.agents.sam.rel = 90;
    lobby(s, def.id, 'jordan', target); lobby(s, def.id, 'sam', target);
    const after = Object.entries(ballots(s, def)).filter(([v, o]) => !AGENT_BY_ID[v] && o === target).length;
    expect(after).toBeGreaterThanOrEqual(before);
    expect(tallyVotes(def, ballots(s, def)).result).toBe(target);
  });

  it('members of the club get their own ballot', () => {
    const s = day2();
    expect(castVote(s, def.id, 'lamp')).toBeNull();
    s.invites.jordan_meeting.status = 'attended';
    expect(castVote(s, def.id, 'lamp')).toMatch(/lamp/);
    expect(ballots(s, def).player).toBe('lamp');
  });

  it('settles at closing time: feed, session record, then the build-night bonus', () => {
    const s = day2();
    s.agents.jordan.rel = 90; s.agents.sam.rel = 90;
    lobby(s, def.id, 'jordan', 'arm'); lobby(s, def.id, 'sam', 'arm');
    advance(s, 21 * 60 - s.minute);
    const st = s.votes[def.id];
    expect(st.status).toBe('settled');
    expect(st.result).toBe('arm');
    expect(s.feed.at(-1)!.text).toMatch(/robot arm/);
    expect(s.session.entries.some((e) => e.kind === 'vote' && e.result === 'arm')).toBe(true);
    expect(Object.keys(st.reasons!).length).toBe(def.voters.length);
    // Build night attended on day 3: the winning project's effect applies once.
    s.day = 3; s.minute = 21 * 60 + 40; s.invites.jordan_build.status = 'attended';
    const k0 = s.knowledge;
    advance(s, 1); advance(s, 1);
    expect(s.knowledge).toBe(k0 + 4);
  });

  it('settles the next morning if the player slept before it closed', () => {
    const s = day2(); s.minute = 20 * 60;
    sleep(s);
    expect(s.votes[def.id].status).toBe('open');
    advance(s, 1);
    expect(s.votes[def.id].status).toBe('settled');
  });

  it('model reasons are words only: inconsistent lines are dropped, ballots never change', () => {
    const s = day2();
    advance(s, 21 * 60 - s.minute);
    const st = s.votes[def.id];
    const b = { ...st.ballots! };
    const other = def.options.find((o) => o.id !== b.jordan)!;
    const r = validateVoteReasons({ jordan: `honestly ${other.label} was better`, priya: 'Real circuits or nothing.', lena: 'done by 9pm' }, def.options, b);
    expect(r.ok && r.value).toEqual({ priya: 'Real circuits or nothing.' });
    if (r.ok) setVoteReasons(s, def.id, r.value, 'llm');
    expect(st.ballots).toEqual(b);
    expect(st.reasons!.priya).toBe('Real circuits or nothing.');
    expect(validateVoteReasons('nope', def.options, b).ok).toBe(false);
  });
});
