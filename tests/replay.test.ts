// Saved-session replay (Gate 1 of BUILD_PLAN.md). Loads every session exported from the phone
// (System → Export session) and dropped into tests/sessions/, plus a fresh scripted session, and
// checks that no invalid action was ever applied, every number stayed in range, and that replaying
// each applied turn through the engine gives the same result, twice.
//
// To refresh the committed scripted sample: WRITE_SESSION=1 npx vitest run tests/replay.test.ts
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { replayTurn, turnProblems } from '../src/engine/replay';
import { SESSION_FORMAT, summarize, type SessionRecord, type TurnEntry } from '../src/engine/session';
import { validateTexts } from '../src/agents/schema';
import { VOTE_BY_ID } from '../src/engine/votes';
import { scriptedSession } from './sessionSim';

const DIR = join(__dirname, 'sessions');

function loadSessions(): [string, SessionRecord][] {
  let files: string[] = [];
  try { files = readdirSync(DIR).filter((f) => f.endsWith('.json')); } catch { /* no folder yet */ }
  return files.map((f) => [f, JSON.parse(readFileSync(join(DIR, f), 'utf8')) as SessionRecord]);
}

/** Every problem in a session, as readable strings. Empty means it passes. */
function problems(rec: SessionRecord): string[] {
  const out: string[] = [];
  if (rec.format !== SESSION_FORMAT || rec.version !== 1) return [`not a session file (${rec.format})`];
  rec.entries.forEach((e, i) => {
    const at = `#${i} day ${e.day}`;
    if (e.kind === 'turn') {
      for (const p of turnProblems(e)) out.push(`${at} ${e.agent}: ${p}`);
      const a = replayTurn(rec.setup, e), b = replayTurn(rec.setup, e);
      if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${at} ${e.agent}: replay is not deterministic`);
      if (JSON.stringify(a.allowed) !== JSON.stringify(e.allowed)) out.push(`${at} ${e.agent}: engine now offers ${JSON.stringify(a.allowed.actions)}, recorded ${JSON.stringify(e.allowed.actions)}`);
      const applied = { action: a.applied.action, arg: a.applied.arg, notes: a.applied.notes, end: a.applied.end };
      if (JSON.stringify(applied) !== JSON.stringify(e.applied)) out.push(`${at} ${e.agent}: replay applied ${JSON.stringify(applied)}, recorded ${JSON.stringify(e.applied)}`);
      if (JSON.stringify(a.post) !== JSON.stringify(e.post)) out.push(`${at} ${e.agent}: state after replay differs from the record`);
    } else if (e.kind === 'reflect') {
      const r = e.reflection;
      if (!Number.isInteger(r.importance) || r.importance < 1 || r.importance > 10) out.push(`${at} ${e.agent}: reflection importance ${r.importance}`);
      if (r.summary.length > 300 || r.note.length > 160 || r.goal.length > 200 || r.text.length > 280) out.push(`${at} ${e.agent}: reflection too long`);
    } else if (e.kind === 'texts') {
      const keys = Object.keys(e.drafts);
      if (keys.length) {
        const v = validateTexts(e.drafts, e.purposes);
        if (!v.ok || Object.keys(v.value).length !== keys.length) out.push(`${at} ${e.agent}: a stored text draft fails validation`);
      }
      if (keys.some((k) => !e.purposes.some((p) => p.key === k))) out.push(`${at} ${e.agent}: draft for a text that was not asked for`);
    } else if (e.kind === 'vote') {
      const def = VOTE_BY_ID[e.vote];
      if (!def) { out.push(`${at}: unknown vote ${e.vote}`); return; }
      const ids = def.options.map((o) => o.id);
      const ballots = Object.values(e.ballots);
      if (ballots.some((b) => !ids.includes(b))) out.push(`${at}: ballot for an unknown option`);
      if (Object.values(e.tally).reduce((x, y) => x + y, 0) !== ballots.length) out.push(`${at}: tally does not add up`);
      if (e.tally[e.result] !== Math.max(...Object.values(e.tally))) out.push(`${at}: result is not the top of the tally`);
      if (Object.keys(e.reasons ?? {}).some((v) => !e.ballots[v])) out.push(`${at}: reason from someone with no ballot`);
    }
  });
  return out;
}

describe('saved-session replay', () => {
  it('a scripted session records every kind of entry and replays cleanly', async () => {
    const s = await scriptedSession(3);
    const rec = JSON.parse(JSON.stringify(s.session)) as SessionRecord; // as if exported and loaded
    const n = summarize(rec);
    expect(n.turns).toBeGreaterThan(20);
    expect(n.reflections).toBe(9);
    expect(n.texts).toBeGreaterThan(0);
    expect(n.votes).toBe(1);
    const turns = rec.entries.filter((e): e is TurnEntry => e.kind === 'turn');
    expect(turns.some((t) => t.applied.action === 'agree_request' || t.applied.action === 'refuse_request')).toBe(true);
    expect(problems(rec)).toEqual([]);
    if (process.env.WRITE_SESSION) {
      mkdirSync(DIR, { recursive: true });
      // A small sample: the first two days are enough to cover requests and the vote.
      const two = await scriptedSession(2);
      writeFileSync(join(DIR, 'scripted-sample.json'), JSON.stringify(two.session));
    }
  });

  const sessions = loadSessions();
  it('there is at least one recorded session in tests/sessions/', () => {
    expect(sessions.length).toBeGreaterThan(0);
  });
  for (const [file, rec] of sessions) {
    it(`${file}: zero invalid actions applied, numbers in range, deterministic replay`, () => {
      expect(problems(rec)).toEqual([]);
    });
  }
});
