// Scripted behavior used when no model is configured, a call fails, or output is invalid.
import { AGENT_BY_ID, ALL_INVITES, FACTS, INVITE_OWNER } from '../data/agents';
import { FAVOR_BY_ID, favorDeadline } from '../engine/favors';
import type { Approach } from '../engine/approach';
import { type AgentTurn, type Allowed, type Reflection, fmtTime } from '../engine/engine';
import type { GameState } from '../engine/state';
import type { Passerby } from '../engine/passerby';
import { OUTING_BY_ID } from '../data/outings';
import { PASSERBY_LINES } from '../data/passersby';

function pick<T>(arr: T[], seed: number): T {
  return arr[Math.abs(seed) % arr.length];
}

function seedOf(s: GameState, extra: string) {
  let h = s.day * 1009 + s.minute;
  for (const c of extra) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}

/** Scripted answers to a request, by kind: [yes lines, no lines]. */
const REQUEST_LINES: Record<string, [string[], string[]]> = {
  extension: [["Fine. A little longer. Don't make me regret it.", 'Okay, take the extra time. Just do not forget.'],
    ['No, I really need it by then. Sorry.', 'I can not push it. It has to be on time.']],
  excuse: [['Okay, rain check. Thanks for telling me ahead of time.', 'Fine, next time then. I appreciate the heads-up.'],
    ['Okay but I am really counting on you for this one.', 'No rain checks. You said you would come.']],
  notes: [['Fine. Copy them fast and do not lose my page order.', 'Here. You owe me.'],
    ['No. Going to class is how you get the notes.', 'I am not your note service.']],
};

export function fallbackTurn(s: GameState, agentId: string, allowed: Allowed, exchange: number, playerText: string): AgentTurn {
  const def = AGENT_BY_ID[agentId];
  const seed = seedOf(s, agentId + playerText);
  const turn: AgentTurn = {
    say: pick(def.lines, seed + exchange), action: 'none', action_arg: '',
    relationship_delta: 1, replies: def.replies.slice(), memory: '',
  };
  const lower = playerText.toLowerCase();
  // Answering something the player asked for: say yes whenever the engine allows it.
  const req = allowed.argsFor.refuse_request?.[0];
  if (req) {
    const yes = allowed.actions.includes('agree_request');
    const kind = s.requests[req]?.kind ?? 'extension';
    turn.say = pick(REQUEST_LINES[kind][yes ? 0 : 1], seed);
    turn.action = yes ? 'agree_request' : 'refuse_request'; turn.action_arg = req; turn.relationship_delta = 0;
    return turn;
  }
  // Asked to go somewhere together: yes to the best match the engine allows, else not right now
  if (/\b(together|grab|coffee|milkshake|ice cream|walk|study|hang out|work ?out|gym|tunnel|brickyard|wolf ears)\b/.test(lower)) {
    const ids = allowed.argsFor.go_together ?? [];
    if (ids.length) {
      const words = lower.split(/\W+/).filter((w) => w.length > 3);
      const score = (oid: string) => words.filter((w) => OUTING_BY_ID[oid].label.toLowerCase().includes(w)).length;
      const best = ids.slice().sort((a, b) => score(b) - score(a))[0];
      turn.say = `Sure, let's go. ${OUTING_BY_ID[best].label}?`;
      turn.action = 'go_together'; turn.action_arg = best;
      return turn;
    }
    if (/\b(together|grab|hang out|walk with|come with)\b/.test(lower)) {
      turn.say = 'Not right now, sorry. Another time?'; turn.relationship_delta = 0;
      return turn;
    }
  }
  if (/\b(bye|later|gotta go|see you)\b/.test(lower)) {
    turn.say = pick(def.leave, seed); turn.action = 'end_conversation'; turn.relationship_delta = 0;
    return turn;
  }
  if (allowed.argsFor.invite && exchange >= 1) {
    const inv = ALL_INVITES.find((i) => i.id === allowed.argsFor.invite[0])!;
    turn.say = `Hey, are you free at ${fmtTime(inv.from)}? ${inv.label}. You should come.`;
    turn.action = 'invite'; turn.action_arg = inv.id;
    turn.memory = `I invited the player to ${inv.label}.`;
  } else if (allowed.argsFor.ask_favor && exchange >= 1) {
    const f = FAVOR_BY_ID[allowed.argsFor.ask_favor[0]];
    turn.say = f.line;
    turn.action = 'ask_favor'; turn.action_arg = f.id;
  } else if (allowed.argsFor.give && exchange >= 1) {
    turn.say = 'Here, on the house. Do not tell my manager.';
    turn.action = 'give'; turn.action_arg = allowed.argsFor.give[0];
  } else if (allowed.argsFor.share_info && (exchange >= 2 || /\b(tip|know|where|how|what)\b/.test(lower))) {
    // Their own facts first; repeat what they heard only if they like to gossip.
    const own = allowed.argsFor.share_info.filter((id) => FACTS[id].owner === agentId);
    const pickId = own[0] ?? (def.gossip >= 0.5 ? allowed.argsFor.share_info[0] : undefined);
    if (!pickId) return withMemory(turn, playerText);
    const fact = FACTS[pickId];
    turn.say = fact.owner === agentId ? `Oh, here is something: ${fact.text}` : `Okay, you did not hear this from me: ${fact.text}`;
    turn.action = 'share_info'; turn.action_arg = fact.id;
  }
  return withMemory(turn, playerText);
}

function withMemory(turn: AgentTurn, playerText: string): AgentTurn {
  if (playerText) turn.memory ||= `The player said: "${playerText.slice(0, 80)}"`;
  return turn;
}

export function fallbackGreeting(s: GameState, agentId: string): string {
  const def = AGENT_BY_ID[agentId];
  const a = s.agents[agentId];
  const missed = Object.entries(s.invites).find(([id, st]) => INVITE_OWNER[id] === agentId && st.status === 'missed');
  if (missed && a.rel < 50) return `Oh. Hey. ${a.rel < 40 ? 'Did not expect to see you.' : 'You around now?'}`;
  return pick(def.greet, seedOf(s, agentId));
}

export function fallbackReflection(s: GameState, agentId: string): Reflection {
  const def = AGENT_BY_ID[agentId];
  const a = s.agents[agentId];
  const today = a.memories.filter((m) => m.day === s.day);
  const top = today.slice().sort((x, y) => y.importance - x.importance)[0];
  return {
    summary: top ? `Day ${s.day}: ${top.text}` : '',
    importance: top ? Math.max(4, top.importance) : 3,
    note: a.rel >= 60 ? 'Someone I am starting to count on.' : a.rel <= 35 ? 'Not sure about them.' : a.note,
    goal: def.dayGoals[Math.min(s.day, def.dayGoals.length - 1)],
    text: def.morningTexts[s.day + 1] ?? '',
  };
}

export function fallbackRecap(s: GameState): { recap: string; hook: string } {
  const prev = s.log.filter((l) => l.day === s.day - 1).map((l) => l.text);
  const highlights = prev.filter((t) => /Went to|Missed|Met|Said yes|Turned down|quiz|Painted|Crashed/i.test(t)).slice(0, 4);
  const recap = highlights.length
    ? `Previously: ${highlights.join('. ')}.`
    : 'Previously: a quiet day. You kept to yourself, and campus kept moving without you.';
  const hooks: Record<number, string> = {
    2: 'Today, someone wants to share a meal, and someone else wants to win.',
    3: 'Today is quiz day. Whatever you studied is what you have.',
  };
  return { recap, hook: hooks[s.day] ?? '' };
}

export function fallbackEpilogue(s: GameState): { closing: string; characters: Record<string, string> } {
  const attended = Object.values(s.invites).filter((i) => i.status === 'attended').length;
  const missed = Object.values(s.invites).filter((i) => i.status === 'missed').length;
  const quiz = s.quizScore === null ? 'skipped the quiz' : `scored ${s.quizScore} on the quiz`;
  const closing = `Three days in. You ${quiz}, showed up for ${attended} invitation${attended === 1 ? '' : 's'} and missed ${missed}. `
    + (attended > missed ? 'People are starting to save you a seat.' : 'Campus is big, and it is easy to drift through it alone.');
  const characters: Record<string, string> = {};
  for (const [id, a] of Object.entries(s.agents)) {
    if (AGENT_BY_ID[id].tier !== 'core') continue;
    const first = AGENT_BY_ID[id].name.split(' ')[0];
    characters[id] = a.rel >= 60 ? `${first} counts you as a friend.` : a.rel >= 45 ? `${first} is still making up their mind about you.` : `${first} has mostly written you off, for now.`;
  }
  return { closing, characters };
}

/** The scripted opening line when a character walks up to the player (src/engine/approach.ts). */
export function fallbackOpener(s: GameState, agentId: string, ap: Approach, allowed: Allowed): AgentTurn {
  const def = AGENT_BY_ID[agentId];
  const seed = seedOf(s, agentId + ap.reason);
  const turn: AgentTurn = { say: pick(def.greet, seed), action: 'none', action_arg: '', relationship_delta: 0, replies: def.replies.slice(), memory: '' };
  const ref = ap.ref ?? '';
  if (ap.reason === 'invite' && allowed.argsFor.invite?.includes(ref)) {
    const inv = ALL_INVITES.find((i) => i.id === ref)!;
    turn.say = `Hey! Got a second? ${inv.label}, ${fmtTime(inv.from)}. You should come.`;
    turn.action = 'invite'; turn.action_arg = ref;
    turn.memory = `I went over and invited the player to ${inv.label}.`;
  } else if (ap.reason === 'favor' && allowed.argsFor.ask_favor?.includes(ref)) {
    turn.say = FAVOR_BY_ID[ref].line;
    turn.action = 'ask_favor'; turn.action_arg = ref;
  } else if (ap.reason === 'reminder' && FAVOR_BY_ID[ref]) {
    const f = FAVOR_BY_ID[ref];
    turn.say = `Hey, just checking. ${f.label}, by ${fmtTime(favorDeadline(s, f))}. Still on?`;
    turn.replies = ['On it.', 'Sorry, I forgot. Still today.', 'Can I have a bit more time?'];
  } else if (ap.reason === 'missed') {
    const inv = ALL_INVITES.find((i) => i.id === ref);
    turn.say = inv ? `Hey. You never made it to ${inv.label}. Everything okay?` : 'Hey. Where were you?';
    turn.replies = ['Sorry, I lost track of time.', 'Something came up. My bad.', 'I just forgot, honestly.'];
  } else if (ap.reason === 'news' && allowed.argsFor.share_info?.includes(ref)) {
    turn.say = `Oh, hey, I have to tell you: ${FACTS[ref].text}`;
    turn.action = 'share_info'; turn.action_arg = ref;
  } else {
    turn.say = `${pick(def.greet, seed)} ${pick(def.lines, seed + 1)}`;
  }
  return turn;
}

/** Scripted answers to a text, when no model answer is available. Short and in each character's voice. */
const TEXT_REPLIES: Record<string, string[]> = {
  maya: ['okay but I am mid-chapter. talk later?', 'lol. noted', 'yes. also did you eat today', 'ha. see you at home'],
  jordan: ['YES. love that', 'okay picture this: I answer properly later. swamped rn', 'ha! noted', 'come find me, easier in person'],
  dev: ['Busy. Later.', 'Noted.', 'If this is about the quiz, study.', 'Hm. Fine.'],
};

export function fallbackTextReply(s: GameState, agentId: string, playerText: string): { say: string; relationship_delta: number; memory: string } {
  const lines = TEXT_REPLIES[agentId] ?? ['ha, got it', 'talk later!', 'sounds good'];
  return { say: pick(lines, seedOf(s, agentId + playerText)), relationship_delta: 0, memory: `The player texted me: "${playerText.slice(0, 80)}"` };
}

/** A passerby's scripted line: a greeting, small talk, or goodbye. */
export function fallbackPasserby(s: GameState, p: Passerby, exchange: number, leaving: boolean): { say: string; replies: string[] } {
  const seed = seedOf(s, p.key + exchange);
  if (exchange === 0) return { say: pick(PASSERBY_LINES.open, seed), replies: [`What are you up to?`, `What's your major?`, 'Just saying hi!'] };
  if (leaving) return { say: pick(PASSERBY_LINES.leave, seed), replies: [] };
  const extra = exchange === 1 ? ` I'm ${p.doing}, honestly.` : exchange === 2 ? ` ${p.major[0].toUpperCase()}${p.major.slice(1)} keeps me busy.` : '';
  return { say: pick(PASSERBY_LINES.reply, seed) + extra, replies: ['Ha, yeah.', 'How is your semester going?', 'Good luck with it!'] };
}
