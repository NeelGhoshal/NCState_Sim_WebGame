// Plays a scripted session the way the game does (fallback turns through applyRecorded, requests,
// lobbying, reflections and text drafts through the agent runtime with no AI service), so the
// session record has every kind of entry. Used by tests/replay.test.ts. Not a test file itself.
import { AGENTS } from '../src/data/agents';
import { MAPS } from '../src/maps/index';
import { newGame, type GameState } from '../src/engine/state';
import {
  advance, allowedActions, applyReflection, doFavor, respondInvite, sleep, spendExchange, startConversation, talkCheck,
} from '../src/engine/engine';
import { agentWhere } from '../src/engine/schedule';
import { openFavors, respondFavor } from '../src/engine/favors';
import { askRequest, dropOpenRequests, requestOptions } from '../src/engine/persuade';
import { lobby, lobbyable } from '../src/engine/votes';
import { applyRecorded } from '../src/engine/replay';
import { chance } from '../src/engine/util';
import { fallbackTurn } from '../src/agents/fallback';
import { draftTexts, reflect } from '../src/agents/runtime';

const traits = { athletics: 4, academics: 5, charisma: 6, creativity: 3, discipline: 5, streetSmarts: 4 };
const LINES = ['hey, what are you up to?', 'what do you know about campus?', 'want to hang out later?', 'how is your day going?'];

export async function scriptedSession(days = 3): Promise<GameState> {
  const s = newGame({ name: 'Replay', pronouns: 'they/them', traits: { ...traits }, budget: 'steady' });
  for (let day = 1; day <= days; day++) {
    await draftTexts(s);
    while (s.minute < 23 * 60 && s.day === day) {
      for (const a of AGENTS) {
        const w = agentWhere(a, s.day, s.minute);
        if (!w?.entry.mapId || !w.entry.spot) continue;
        const p = MAPS[w.entry.mapId]?.spots[w.entry.spot];
        if (!p) continue;
        s.mapId = w.entry.mapId; s.x = p.x; s.y = p.y;
        if (talkCheck(s, a.id)) continue;
        startConversation(s, a.id);
        for (let ex = 0; ex < 3 && !talkCheck(s, a.id); ex++) {
          spendExchange(s, a.id);
          let text = LINES[(s.minute + ex) % LINES.length];
          const ask = requestOptions(s, a.id)[0];
          const vote = lobbyable(s, a.id)[0];
          if (ex === 1 && ask) { askRequest(s, a.id, ask.id); text = ask.line; }
          else if (ex === 2 && vote && !s.votes[vote.id].lobbied[a.id]) {
            const o = vote.options[Math.floor(chance('sim', a.id, s.day) * vote.options.length)];
            lobby(s, vote.id, a.id, o.id);
            text = `I think the club should build ${o.label}.`;
          }
          const t = fallbackTurn(s, a.id, allowedActions(s, a.id), ex, text);
          applyRecorded(s, a.id, t, { source: 'fallback', exchange: ex });
        }
        dropOpenRequests(s, a.id);
        // Say yes to everything this character offered, and do favors when it is possible.
        for (const [id, st] of Object.entries(s.invites)) if (st.status === 'pending') respondInvite(s, id, true);
        for (const f of openFavors(s)) {
          if (s.favors[f.id].status === 'pending') respondFavor(s, f.id, true);
          if (chance('do', f.id, s.minute) < 0.3) doFavor(s, f.id);
        }
      }
      advance(s, 50);
    }
    const core = AGENTS.filter((a) => a.tier === 'core');
    const rs = await Promise.all(core.map((a) => reflect(s, a.id)));
    rs.forEach((r, i) => applyReflection(s, core[i].id, r.r));
    sleep(s);
  }
  return s;
}
