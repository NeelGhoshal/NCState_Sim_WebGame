// Recording dialogue turns as they are applied, and replaying them. Pure TypeScript.
// The record format is in session.ts; this file needs the engine, so it is kept apart from
// state.ts (which only creates the empty record).
import { type AgentTurn, type Applied, type Allowed, allowedActions, applyAgentTurn } from './engine';
import { type GameState, type PlayerSetup, migrate, newGame } from './state';
import { type Src, type TurnDigest, type TurnEntry, type TurnSnap, record } from './session';
import type { RequestState } from './persuade';

const clone = <T>(v: T): T => structuredClone(v);
const r2 = (v: number) => Math.round(v * 1000) / 1000;

export function snapTurn(s: GameState, id: string): TurnSnap {
  const a = s.agents[id];
  return {
    day: s.day, minute: s.minute,
    energy: s.energy, hunger: s.hunger, stress: s.stress, knowledge: s.knowledge,
    agent: { rel: a.rel, shared: [...a.shared], giftDay: a.giftDay, met: a.met, heard: clone(a.heard) },
    knownFacts: [...s.knownFacts],
    invites: Object.fromEntries(Object.entries(s.invites).map(([k, v]) => [k, v.status])),
    favors: Object.fromEntries(Object.entries(s.favors).map(([k, v]) => [k, v.until === undefined ? { status: v.status } : { status: v.status, until: v.until }])),
    // Only this character's requests matter to their turn (open request, earlier yeses); the wording is not needed.
    requests: Object.fromEntries(Object.entries(s.requests).filter(([, r]) => r.agent === id).map(([k, r]) => {
      const { label: _l, ask: _a, ...rest } = r;
      return [k, rest];
    })),
    place: {
      mapId: s.mapId, x: s.x, y: s.y, money: s.money, classAttended: { ...s.classAttended },
      outing: clone(s.outing), outingOffer: clone(s.outingOffer), outingsDone: { ...s.outingsDone },
    },
  };
}

export function digest(s: GameState, id: string): TurnDigest {
  const a = s.agents[id];
  return {
    rel: a.rel, energy: r2(s.energy), hunger: r2(s.hunger), stress: r2(s.stress), knowledge: r2(s.knowledge),
    shared: [...a.shared], knownFacts: [...s.knownFacts], giftDay: a.giftDay,
    invites: Object.fromEntries(Object.entries(s.invites).map(([k, v]) => [k, v.status])),
    favors: Object.fromEntries(Object.entries(s.favors).map(([k, v]) => [k, v.until === undefined ? { status: v.status } : { status: v.status, until: v.until }])),
    requests: Object.fromEntries(Object.entries(s.requests).filter(([, v]) => v.agent === id).map(([k, v]) => [k, v.status])),
  };
}

export interface TurnMeta { source: Src; exchange: number; warnings?: string[] }

/** Applies a validated turn through the engine and records it in the session. Use this instead of applyAgentTurn in the game. */
export function applyRecorded(s: GameState, id: string, turn: AgentTurn, meta: TurnMeta): Applied {
  const pre = snapTurn(s, id);
  const allowed = allowedActions(s, id);
  const applied = applyAgentTurn(s, id, turn);
  const entry: TurnEntry = {
    kind: 'turn', agent: id, day: s.day, minute: s.minute, exchange: meta.exchange, source: meta.source,
    allowed: clone(allowed), turn: clone(turn),
    applied: { action: applied.action, arg: applied.arg, notes: [...applied.notes], end: applied.end },
    pre, post: digest(s, id),
  };
  if (meta.warnings?.length) entry.warnings = meta.warnings.slice(0, 5);
  record(s.session, entry);
  return applied;
}

/** A fresh game with the state a recorded turn saw. */
export function restoreTurn(setup: PlayerSetup, e: TurnEntry): GameState {
  const s = migrate(newGame(clone(setup)));
  const p = e.pre;
  Object.assign(s, { day: p.day, minute: p.minute, energy: p.energy, hunger: p.hunger, stress: p.stress, knowledge: p.knowledge });
  Object.assign(s.agents[e.agent], clone(p.agent));
  s.knownFacts = [...p.knownFacts];
  for (const [k, st] of Object.entries(p.invites)) if (s.invites[k]) s.invites[k].status = st as GameState['invites'][string]['status'];
  for (const [k, v] of Object.entries(p.favors)) if (s.favors[k]) s.favors[k] = clone(v) as GameState['favors'][string];
  s.requests = Object.fromEntries(Object.entries(clone(p.requests) as Record<string, RequestState>).map(([k, r]) => [k, { ...r, label: r.label ?? '', ask: r.ask ?? '' }]));
  if (p.place) {
    const q = clone(p.place);
    Object.assign(s, { mapId: q.mapId, x: q.x, y: q.y, money: q.money, classAttended: q.classAttended,
      outing: q.outing as GameState['outing'], outingOffer: q.outingOffer as GameState['outingOffer'], outingsDone: q.outingsDone });
  } else {
    // Recorded before outings existed: none were possible then
    s.outingsDone = Object.fromEntries(Object.keys(s.agents).map((id) => [id, p.day]));
  }
  return s;
}

export interface Replayed { allowed: Allowed; applied: Applied; post: TurnDigest }

/** Runs a recorded turn through the engine again, from its recorded starting point. */
export function replayTurn(setup: PlayerSetup, e: TurnEntry): Replayed {
  const s = restoreTurn(setup, e);
  const allowed = allowedActions(s, e.agent);
  const applied = applyAgentTurn(s, e.agent, clone(e.turn));
  return { allowed, applied, post: digest(s, e.agent) };
}

/** Problems with one recorded turn: an applied action the engine did not offer, or numbers out of range. */
export function turnProblems(e: TurnEntry): string[] {
  const out: string[] = [];
  const { action, arg } = e.applied;
  if (action !== 'none' && !e.allowed.actions.includes(action)) out.push(`applied "${action}", which was not allowed`);
  const opts = e.allowed.argsFor[action];
  if (opts && !opts.includes(arg)) out.push(`applied ${action} with arg "${arg}", not one of ${opts.join(', ')}`);
  if (!opts && arg) out.push(`applied ${action} with an arg it does not take`);
  const d = e.turn.relationship_delta;
  if (!Number.isInteger(d) || d < -3 || d > 3) out.push(`relationship_delta ${d} out of range`);
  for (const [k, v] of Object.entries({ rel: e.post.rel, preRel: e.pre.agent.rel })) if (v < 0 || v > 100) out.push(`${k} ${v} out of range`);
  for (const k of ['energy', 'hunger', 'stress', 'knowledge'] as const) {
    if (e.post[k] < 0 || e.post[k] > 100 || e.pre[k] < 0 || e.pre[k] > 100) out.push(`${k} out of range`);
  }
  if (!e.turn.say) out.push('empty line');
  return out;
}
