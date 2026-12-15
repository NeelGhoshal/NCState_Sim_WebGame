// Client side of the agent layer. Builds a snapshot of what each call needs, sends it to
// the Python AI service (ai/), re-checks the result, and falls back to scripts on any
// failure. Never applies state itself: callers pass results to the engine.
import { AGENT_BY_ID, AGENTS, ALL_INVITES } from '../data/agents';
import { factForPrompt } from '../engine/rumors';
import { FAVOR_BY_ID, draftKey } from '../engine/favors';
import { openRequest } from '../engine/persuade';
import { record as recordEntry } from '../engine/session';
import { VOTE_BY_ID, optionLabel, setVoteReasons, voterName } from '../engine/votes';
import { MAPS } from '../maps/index';
import { recallMemories } from '../engine/memory';
import { N } from '../data/names';
import { type AgentTurn, type Reflection, allowedActions, agentHere, fmtTime, upcoming } from '../engine/engine';
import type { GameState } from '../engine/state';
import { post, type CallUsage } from './gateway';
import { clockTimes, groundTurn, topUpReplies, validatePasserby, validateTextReply, validateTurn, validateTexts, validateVoteReasons, type Grounding, type TextPurpose } from './schema';
import { CLASSES, DAY_NAMES } from '../data/classes';
import { INVITE_OWNER } from '../data/agents';
import { fallbackOpener, fallbackPasserby, fallbackTextReply, fallbackTurn, fallbackReflection, fallbackRecap, fallbackEpilogue } from './fallback';
import type { Passerby } from '../engine/passerby';
import { zoneAt } from '../engine/types';
import type { Approach } from '../engine/approach';
import { receiveReply, textPlans, textTimes, thread as textThread } from '../engine/textchat';
import { agentWhere } from '../engine/schedule';
import type { TextMsg } from '../engine/state';
import { blocked, proposesOuting } from './filter';
import { OUTING_BY_ID } from '../data/outings';
import { travelMinutes } from '../engine/outings';

export type Source = 'llm' | 'fallback';
export interface Line { who: 'player' | 'agent'; text: string }

type Reply<T> = ({ ok: true } & T | { ok: false; reason: string }) & { usage?: CallUsage };

function record(s: GameState, u: CallUsage | undefined) {
  if (!u || !u.calls) return;
  s.usage.calls += u.calls;
  const t = s.usage[u.tier];
  t.calls += u.calls;
  t.promptTokens += u.promptTokens;
  t.completionTokens += u.completionTokens;
}

/** Sends a request; returns the reply only when ok, recording usage either way. */
async function ask<T>(s: GameState, path: string, body: unknown): Promise<T | null> {
  const r = await post<Reply<T>>(path, body);
  if (!r) return null;
  record(s, r.usage);
  if (!r.ok) { console.info('[ai] fallback:', r.reason); return null; }
  return r as T;
}

const player = (s: GameState) => ({ name: s.setup.name, pronouns: s.setup.pronouns });

/** The request this turn has to answer, as the prompt sees it. The engine has already decided whether yes is possible. */
function requestForPrompt(s: GameState, id: string) {
  const rid = openRequest(s, id);
  if (!rid) return null;
  const r = s.requests[rid];
  return { id: rid, kind: r.kind, label: r.label, ask: r.ask, canAgree: r.canAgree };
}

/**
 * One turn of a conversation. With `opening`, the character walked up to the player and speaks
 * first (src/engine/approach.ts): there is no player line, and the engine's reason goes to the prompt.
 */
export async function dialogueTurn(s: GameState, id: string, history: Line[], playerText: string, exchange: number, opening?: Approach, shown: string[] = []): Promise<{ turn: AgentTurn; source: Source; warnings: string[] }> {
  const def = AGENT_BY_ID[id];
  const a = s.agents[id];
  const allowed = allowedActions(s, id);
  // What the player has said in this conversation: reply chips never repeat it
  const said = [playerText, ...history.filter((l) => l.who === 'player').map((l) => l.text)].filter(Boolean);
  const norm = (x: string) => x.toLowerCase().replace(/\W+/g, ' ').trim();
  const saidBefore = (r: string) => said.some((x) => norm(x) === norm(r));
  // More chips as the conversation goes on (3, then 4, then 5), drawn from it
  const count = exchange >= 2 ? 5 : exchange === 1 ? 4 : 3;
  const topUp = { count, shown, earlier: history.map((l) => l.text), skip: [AGENT_BY_ID[id].name.split(' ')[0], s.setup.name] };
  const fallback = () => {
    s.usage.fallbacks++;
    const turn = opening ? fallbackOpener(s, id, opening, allowed) : fallbackTurn(s, id, allowed, exchange, playerText);
    turn.replies = topUpReplies(safeReplies(s, id, turn.replies).filter((r) => !saidBefore(r)), turn.say, said, topUp);
    return { turn, source: 'fallback' as Source, warnings: [] };
  };
  if (!opening && blocked(playerText)) {
    return { turn: { say: "Let's talk about something else.", action: 'none', action_arg: '', relationship_delta: -1, replies: def.replies, memory: '' }, source: 'fallback', warnings: ['player input filtered'] };
  }
  const here = agentHere(s, id);
  const r = await ask<{ turn: AgentTurn; warnings: string[] }>(s, '/api/agent/turn', {
    university: N.university,
    day: s.day, minute: s.minute,
    player: player(s),
    agent: {
      id, name: def.name, pronouns: def.pronouns, role: def.role, persona: def.persona, speech: def.speech,
      values: def.values, semesterGoal: def.semesterGoal, goal: a.goal, rel: a.rel, note: a.note,
      activity: here?.activity ?? 'around', minutesLeft: here ? here.endsAt - s.minute : 0,
      memories: recallMemories(a.memories, opening ? opening.about : `${playerText} ${history.slice(-2).map((l) => l.text).join(' ')}`, s, 8),
      topics: def.topics,
    },
    allowed,
    invites: (allowed.argsFor.invite ?? []).map((iid) => {
      const inv = ALL_INVITES.find((i) => i.id === iid)!;
      return { id: iid, label: inv.label, day: inv.day, start: inv.from };
    }),
    facts: (allowed.argsFor.share_info ?? []).map((fid) => ({ id: fid, text: factForPrompt(s, id, fid) })),
    gift: def.gift && allowed.argsFor.give ? { id: def.gift.id, label: def.gift.label } : null,
    favors: (allowed.argsFor.ask_favor ?? []).map((fid) => {
      const f = FAVOR_BY_ID[fid];
      return { id: fid, label: f.label, ask: f.ask, by: f.to };
    }),
    outings: (allowed.argsFor.go_together ?? []).map((oid) => {
      const o = OUTING_BY_ID[oid];
      return { id: oid, label: o.label, minutes: travelMinutes(s, o) + o.minutes };
    }),
    request: requestForPrompt(s, id),
    context: turnContext(s, id),
    courses: CLASSES.map((c) => c.code),
    replyCount: count, shown: shown.slice(0, 8),
    history: history.slice(-12),
    playerText: opening ? '' : playerText,
    opening: opening ? { reason: opening.reason, about: opening.about } : null,
  });
  if (!r) return fallback();
  // Second guard: the service validated already, but the client never trusts the network.
  const checked = validateTurn(JSON.stringify(r.turn), allowed);
  if (!checked.ok) return fallback();
  const grounded = groundTurn(checked.value, { ...grounding(s, id, allowed, history, playerText), shown, count });
  if (!grounded.ok) return fallback();
  const turn = grounded.value;
  turn.replies = topUpReplies(safeReplies(s, id, turn.replies), turn.say, said, topUp);
  return { turn, source: 'llm', warnings: [...r.warnings, ...checked.warnings, ...grounded.warnings] };
}

/**
 * True facts for this turn, from the engine: the day, time and place; the player's classes and
 * tests; plans with this character; where the character goes next. The prompt tells the character
 * to use these and invent nothing else, and groundTurn rejects a line naming any other clock time.
 */
export function turnContext(s: GameState, id: string): string[] {
  const def = AGENT_BY_ID[id];
  const out: string[] = [];
  const here = MAPS[s.mapId];
  out.push(`It is ${DAY_NAMES[s.day] ?? `day ${s.day}`} (day ${s.day} of 3), ${fmtTime(s.minute)}, at ${here.name}.`);
  const st = s.setup;
  out.push(`The player, ${st.name}, is a first-year${st.major ? ` studying ${st.major}` : ''}${st.college ? ` in the ${st.college}` : ''}${st.housing ? `, living in ${st.housing}` : ''}. Their only classes are the ones listed here.`);
  // The player's classes (the character may know them if they share a class or ask)
  for (const c of CLASSES) {
    const days = c.days.map((d) => DAY_NAMES[d]?.slice(0, 3) ?? d).join('/');
    const test = c.test ? `; ${c.test.label} on ${DAY_NAMES[c.test.day] ?? `day ${c.test.day}`} (day ${c.test.day}), in class` : '';
    const done = s.classAttended[`${c.id}:${s.day}`] ? ' (the player went today)' : '';
    out.push(`The player's class ${c.code} ${c.title}: ${days} ${fmtTime(c.from)} to ${fmtTime(c.to)} in ${c.building}${test}${done}.`);
  }
  // Plans with this character
  for (const inv of ALL_INVITES) {
    if (INVITE_OWNER[inv.id] !== id) continue;
    const st = s.invites[inv.id].status;
    if (st === 'accepted' || st === 'pending') out.push(`Plan with the player (${st === 'accepted' ? 'they said yes' : 'not answered yet'}): ${inv.label}, ${DAY_NAMES[inv.day] ?? `day ${inv.day}`} at ${fmtTime(inv.from)}.`);
  }
  // Invitations this character could extend right now, with their real day and time
  for (const iid of allowedActions(s, id).argsFor.invite ?? []) {
    const inv = ALL_INVITES.find((i) => i.id === iid)!;
    out.push(`An invitation you may offer: ${inv.label}, ${DAY_NAMES[inv.day] ?? `day ${inv.day}`} (day ${inv.day}) at ${fmtTime(inv.from)}.`);
  }
  // Where the character is headed next
  const now = agentWhere(def, s.day, s.minute);
  if (now) {
    const next = agentWhere(def, s.day, now.endsAt);
    out.push(next ? `At ${fmtTime(now.endsAt)} you will be ${next.entry.activity}.` : `You leave at ${fmtTime(now.endsAt)}.`);
  }
  if (s.energy < 30) out.push('The player looks tired.');
  if (s.hunger > 70) out.push('The player looks hungry.');
  return out.slice(0, 14);
}

/** What the turn is checked against: the offers' wording, the times it may name, what the player said. */
function grounding(s: GameState, id: string, allowed: ReturnType<typeof allowedActions>, history: Line[], playerText: string): Grounding {
  const def = AGENT_BY_ID[id];
  const labels: Grounding['labels'] = {
    invite: Object.fromEntries((allowed.argsFor.invite ?? []).map((iid) => [iid, ALL_INVITES.find((i) => i.id === iid)!.label])),
    share_info: Object.fromEntries((allowed.argsFor.share_info ?? []).map((fid) => [fid, factForPrompt(s, id, fid)])),
    ask_favor: Object.fromEntries((allowed.argsFor.ask_favor ?? []).map((fid) => [fid, `${FAVOR_BY_ID[fid].label} ${FAVOR_BY_ID[fid].ask}`])),
    go_together: Object.fromEntries((allowed.argsFor.go_together ?? []).map((oid) => [oid, OUTING_BY_ID[oid].label])),
  };
  if (def.gift && allowed.argsFor.give) labels.give = { [def.gift.id]: def.gift.label };
  const req = requestForPrompt(s, id);
  const text = [...turnContext(s, id), playerText, ...history.map((l) => l.text), req ? `${req.label} ${req.ask}` : ''].join(' ');
  const times = [...clockTimes(text),
    ...(allowed.argsFor.invite ?? []).map((iid) => ALL_INVITES.find((i) => i.id === iid)!.from),
    ...(allowed.argsFor.ask_favor ?? []).map((fid) => FAVOR_BY_ID[fid].to)];
  return {
    labels, times, said: [playerText, ...history.filter((l) => l.who === 'player').map((l) => l.text)],
    first: def.name.split(' ')[0], player: s.setup.name, playerText,
    courses: CLASSES.map((c) => c.code.replace(/\s+/g, ' ').toUpperCase()),
    dayText: text,
  };
}

/**
 * Reply chips the player may click. When going somewhere together is not possible right now
 * (src/engine/outings.ts), chips that propose it are dropped, so the conversation never offers it.
 */
export function safeReplies(s: GameState, id: string, replies: string[]): string[] {
  if (allowedActions(s, id).actions.includes('go_together')) return replies;
  const kept = replies.filter((r) => !proposesOuting(r));
  return kept.length ? kept : ['Tell me more.', 'How is your day going?', 'I should get going.'];
}

export async function reflect(s: GameState, id: string): Promise<{ r: Reflection; source: Source }> {
  const def = AGENT_BY_ID[id];
  const today = s.agents[id].memories.filter((m) => m.day === s.day);
  const done = (r: Reflection, source: Source) => {
    recordEntry(s.session, { kind: 'reflect', agent: id, day: s.day, source, reflection: { ...r } });
    return { r, source };
  };
  if (!today.length || def.tier !== 'core') return done(fallbackReflection(s, id), 'fallback');
  const res = await ask<{ reflection: Reflection }>(s, '/api/agent/reflect', {
    day: s.day, agentId: id, topics: def.topics,
    player: player(s), agentName: def.name, persona: def.persona, semesterGoal: def.semesterGoal,
    rel: s.agents[id].rel, memoriesToday: today,
    tomorrowPlans: def.invites.filter((i) => i.day === s.day + 1).map((i) => `${i.label} at ${fmtTime(i.from)}`),
  });
  if (!res) { s.usage.fallbacks++; return done(fallbackReflection(s, id), 'fallback'); }
  return done(res.reflection, 'llm');
}

/** Runs after sleep() has advanced the day. Recaps yesterday and teases today. */
export async function directorRecap(s: GameState): Promise<{ recap: string; hook: string; source: Source }> {
  const res = await ask<{ recap: string; hook: string }>(s, '/api/director/recap', {
    day: s.day, player: player(s),
    yesterday: s.log.filter((l) => l.day === s.day - 1).map((l) => `${fmtTime(l.minute)} ${l.text}`),
    relationships: AGENTS.filter((a) => a.tier === 'core').map((a) => `${a.name}: ${s.agents[a.id].rel}/100`),
    today: upcoming(s).map((u) => `${fmtTime(u.minute)} ${u.label}${u.status ? ` (${u.status})` : ''}`),
  });
  if (!res) { s.usage.fallbacks++; return { ...fallbackRecap(s), source: 'fallback' }; }
  return { recap: res.recap, hook: res.hook, source: 'llm' };
}

export async function directorEpilogue(s: GameState): Promise<{ closing: string; characters: Record<string, string>; source: Source }> {
  const core = AGENTS.filter((a) => a.tier === 'core');
  const res = await ask<{ closing: string; characters: Record<string, string> }>(s, '/api/director/epilogue', {
    player: player(s), quizScore: s.quizScore,
    log: s.log.map((l) => `day ${l.day} ${fmtTime(l.minute)} ${l.text}`).slice(-40),
    characters: core.map((a) => ({ id: a.id, name: a.name, rel: s.agents[a.id].rel, note: s.agents[a.id].note })),
  });
  if (!res) { s.usage.fallbacks++; return { ...fallbackEpilogue(s), source: 'fallback' }; }
  return { closing: res.closing, characters: res.characters, source: 'llm' };
}

/** Texts a character is scheduled to send later today that have no draft yet. */
function textsToDraft(s: GameState, id: string): TextPurpose[] {
  const def = AGENT_BY_ID[id];
  const out: TextPurpose[] = [];
  for (const inv of def.invites) {
    if (inv.day !== s.day || inv.textAt === undefined || inv.textAt <= s.minute) continue;
    if (s.invites[inv.id].status !== 'unoffered' || (inv.requires && s.invites[inv.requires].status !== 'attended')) continue;
    out.push({
      key: draftKey({ kind: 'invite', id: inv.id }), kind: 'invite', sendAt: inv.textAt, times: [inv.from, inv.to], scripted: inv.textBody,
      about: `Inviting the player to ${inv.label}, today from ${fmtTime(inv.from)} to ${fmtTime(inv.to)}, at ${MAPS[inv.mapId].name}.`,
    });
  }
  for (const f of def.favors ?? []) {
    if (f.day !== s.day || f.textAt === undefined || f.textAt <= s.minute || s.favors[f.id].status !== 'unoffered') continue;
    out.push({
      key: draftKey({ kind: 'favor', id: f.id }), kind: 'favor', sendAt: f.textAt, times: [f.to], scripted: f.textBody,
      about: `Asking the player a favor: ${f.label}. ${f.ask} Needed by ${fmtTime(f.to)}.`,
    });
  }
  return out.filter((t) => !s.drafts[t.key]);
}

/**
 * Has the model word today's scheduled texts, one call per character, in the background. The
 * engine sends each text at its own time and uses a draft only if one arrived and passed both
 * checks; otherwise it sends the scripted body. Run at the start of each day and after loading.
 */
export async function draftTexts(s: GameState): Promise<number> {
  const jobs = AGENTS.map((def) => ({ def, texts: textsToDraft(s, def.id) })).filter((j) => j.texts.length);
  const done = await Promise.all(jobs.map(async ({ def, texts }) => {
    const a = s.agents[def.id];
    const res = await ask<{ texts: Record<string, string>; warnings: string[] }>(s, '/api/agent/texts', {
      university: N.university, day: s.day, player: player(s),
      agent: {
        id: def.id, name: def.name, pronouns: def.pronouns, persona: def.persona, speech: def.speech, rel: a.rel, note: a.note,
        memories: recallMemories(a.memories, texts.map((t) => t.about).join(' '), s, 5),
      },
      texts,
    });
    const checked = res ? validateTexts(res.texts, texts) : null;
    const kept: Record<string, string> = {};
    if (checked?.ok) {
      for (const [k, body] of Object.entries(checked.value)) if (!blocked(body)) { s.drafts[k] = body; kept[k] = body; }
    } else {
      s.usage.fallbacks++;
    }
    recordEntry(s.session, { kind: 'texts', agent: def.id, day: s.day, minute: s.minute, source: checked?.ok ? 'llm' : 'fallback', purposes: texts, drafts: kept });
    return Object.keys(kept).length;
  }));
  return done.reduce((x, y) => x + y, 0);
}

/**
 * Asks the model for each voter's one-line reason after a vote has been settled. Words only: the
 * engine already fixed every ballot and the result. Scripted reasons stay if the call fails.
 */
export async function voteReasons(s: GameState, voteId: string): Promise<Source> {
  const st = s.votes[voteId];
  const def = VOTE_BY_ID[voteId];
  if (!def || st?.status !== 'settled' || !st.ballots || st.reasonsAsked) return 'fallback';
  st.reasonsAsked = true;
  const voters = def.voters.filter((v) => st.ballots![v]).map((v) => {
    const agent = AGENT_BY_ID[v];
    const member = def.members.find((m) => m.id === v);
    return {
      id: v, name: voterName(def, v), persona: agent?.persona ?? member?.persona ?? '', speech: agent?.speech ?? '',
      choice: st.ballots![v], choiceLabel: optionLabel(def, st.ballots![v]),
      lobbied: st.lobbied[v] ? optionLabel(def, st.lobbied[v]) : '',
    };
  });
  const res = await ask<{ reasons: Record<string, string>; warnings: string[] }>(s, '/api/agent/vote_reasons', {
    university: N.university, question: def.question,
    options: def.options.map((o) => ({ id: o.id, label: o.label })),
    result: st.result, voters,
  });
  const checked = res ? validateVoteReasons(res.reasons, def.options, st.ballots) : null;
  const ok = !!checked?.ok;
  if (ok) {
    const clean = Object.fromEntries(Object.entries(checked!.value).filter(([, line]) => !blocked(line)));
    setVoteReasons(s, voteId, clean, 'llm');
  } else {
    s.usage.fallbacks++;
  }
  return ok ? 'llm' : 'fallback';
}

/**
 * The player texted a character: asks the model for their answer and hands it to the engine, which
 * queues it to arrive a few minutes later and applies its capped effect. Scripted answer on any
 * failure. Call after sendPlayerText has accepted the player's text.
 */
export async function textReply(s: GameState, id: string, playerText: string): Promise<{ msg: TextMsg; source: Source }> {
  const def = AGENT_BY_ID[id];
  const a = s.agents[id];
  const times = textTimes(s, id);
  const where = agentWhere(def, s.day, s.minute);
  // The thread before the text just sent
  const earlier = textThread(s, id).slice(0, -1).slice(-10).map((t) => ({ who: t.mine ? 'player' : 'agent', text: t.body }));
  let reply: { say: string; relationship_delta: number; memory: string } | null = null;
  let warnings: string[] = [];
  if (!blocked(playerText)) {
    const res = await ask<{ reply: unknown; warnings: string[] }>(s, '/api/agent/text_reply', {
      university: N.university, day: s.day, minute: s.minute, player: player(s),
      agent: {
        id, name: def.name, pronouns: def.pronouns, persona: def.persona, speech: def.speech, values: def.values,
        rel: a.rel, note: a.note, activity: where?.entry.activity ?? '',
        memories: recallMemories(a.memories, playerText, s, 6),
      },
      thread: earlier, playerText, plans: textPlans(s, id), times,
    });
    // Second guard: the service checked already, but the client never trusts the network.
    const checked = res ? validateTextReply(res.reply, times) : null;
    if (checked?.ok && !blocked(checked.value.say)) { reply = checked.value; warnings = res!.warnings ?? []; }
  }
  const source: Source = reply ? 'llm' : 'fallback';
  if (!reply) { s.usage.fallbacks++; reply = fallbackTextReply(s, id, playerText); }
  const msg = receiveReply(s, id, playerText, reply);
  recordEntry(s.session, { kind: 'textReply', agent: id, day: s.day, minute: s.minute, source, playerText, reply: { ...reply }, arrives: msg.minute, ...(warnings.length ? { warnings } : {}) });
  return { msg, source };
}

/**
 * A passerby's next line in a quick chat (src/ui/passerby.ts). Words only: the engine has already
 * charged the time and decided whether this is their last line. Scripted line on any failure.
 */
export async function passerbyTurn(s: GameState, p: Passerby, history: Line[], playerText: string, exchange: number, leaving: boolean): Promise<{ say: string; replies: string[]; source: Source }> {
  const fallback = () => { s.usage.fallbacks++; return { ...fallbackPasserby(s, p, exchange, leaving), source: 'fallback' as Source }; };
  if (playerText && blocked(playerText)) return { say: 'Uh, okay. I should go.', replies: [], source: 'fallback' };
  const r = await ask<{ line: unknown }>(s, '/api/agent/passerby', {
    university: N.university, day: s.day, minute: s.minute,
    place: zoneAt(MAPS[s.mapId], s.x, s.y),
    player: player(s),
    passerby: { name: p.name, pronouns: p.pronouns, year: p.year, major: p.major, doing: p.doing, vibe: p.vibe },
    history: history.slice(-12), playerText, leaving,
  });
  // Second guard: the service checked already, but the client never trusts the network.
  const checked = r ? validatePasserby(r.line) : null;
  if (!checked?.ok || blocked(checked.value.say)) return fallback();
  return { ...checked.value, source: 'llm' };
}
