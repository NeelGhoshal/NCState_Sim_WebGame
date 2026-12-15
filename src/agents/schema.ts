// Model output is untrusted. Everything is parsed and checked here before the engine sees it.
import type { AgentTurn, Allowed, Reflection } from '../engine/engine';

export type Checked<T> = { ok: true; value: T; warnings: string[] } | { ok: false; error: string };

/** Pulls the first JSON object out of a reply, tolerating code fences and stray prose. */
export function extractJson(raw: string): unknown {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object found');
  return JSON.parse(text.slice(start, end + 1));
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function validateTurn(raw: string, allowed: Allowed): Checked<AgentTurn> {
  let obj: Record<string, unknown>;
  try {
    const parsed = extractJson(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'not an object' };
    obj = parsed as Record<string, unknown>;
  } catch (e) {
    return { ok: false, error: `bad JSON: ${(e as Error).message}` };
  }
  const warnings: string[] = [];
  const say = str(obj.say, 600);
  if (!say) return { ok: false, error: 'missing "say"' };

  let action = str(obj.action, 40) || 'none';
  let arg = str(obj.action_arg, 60);
  if (!allowed.actions.includes(action)) {
    warnings.push(`action "${action}" not allowed; using none`);
    action = 'none'; arg = '';
  } else if (allowed.argsFor[action]) {
    const options = allowed.argsFor[action];
    if (!options.includes(arg)) {
      if (options.length === 1) { arg = options[0]; }
      else { warnings.push(`arg "${arg}" not valid for ${action}; using none`); action = 'none'; arg = ''; }
    }
  } else {
    arg = '';
  }

  const rd = Number(obj.relationship_delta);
  const relationship_delta = Number.isFinite(rd) ? Math.max(-3, Math.min(3, Math.round(rd))) : 0;
  const replies = Array.isArray(obj.replies)
    ? obj.replies.map((r) => str(r, 90)).filter(Boolean).slice(0, 8)
    : [];
  return {
    ok: true,
    value: { say, action, action_arg: arg, relationship_delta, replies, memory: str(obj.memory, 200) },
    warnings,
  };
}

export function validateReflection(raw: string): Checked<Reflection> {
  try {
    const o = extractJson(raw) as Record<string, unknown>;
    const summary = str(o.summary, 300);
    if (!summary) return { ok: false, error: 'missing summary' };
    const imp = Number(o.importance);
    return {
      ok: true,
      value: {
        summary,
        importance: Number.isFinite(imp) ? Math.max(1, Math.min(10, Math.round(imp))) : 5,
        note: str(o.relationship_note, 160),
        goal: str(o.tomorrow_goal, 200),
        text: str(o.text_player, 280),
      },
      warnings: [],
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

const CLOCK = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b/gi;

/** Clock times mentioned in text, as minutes into a 12-hour cycle (so "6pm" and "6:00" match). */
export function clockTimes(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(CLOCK)) {
    const h = Number(m[1] ?? m[4]), mm = Number(m[2] ?? m[5] ?? 0);
    if (h >= 1 && h <= 24 && mm < 60) out.add((h % 12) * 60 + mm);
  }
  return out;
}

export interface TextPurpose { key: string; kind: 'invite' | 'favor'; about: string; sendAt: number; times: number[]; scripted: string }

/**
 * Drafted text wording. Keeps only the keys that were asked for, trimmed, that mention no clock
 * time the engine did not give. Mirrors validate_texts in ai/app/validate.py.
 */
export function validateTexts(texts: unknown, purposes: TextPurpose[]): Checked<Record<string, string>> {
  if (!texts || typeof texts !== 'object' || Array.isArray(texts)) return { ok: false, error: 'not an object' };
  const src = texts as Record<string, unknown>;
  const value: Record<string, string> = {};
  const warnings: string[] = [];
  for (const t of purposes) {
    const body = str(src[t.key], 240).replace(/^["'\s]+|["'\s]+$/g, '');
    if (!body) { warnings.push(`${t.key}: missing`); continue; }
    const allowed = new Set([...t.times.map((m) => m % 720), ...clockTimes(t.about)]);
    if ([...clockTimes(body)].some((m) => !allowed.has(m))) { warnings.push(`${t.key}: mentions a time the game did not give`); continue; }
    value[t.key] = body;
  }
  return Object.keys(value).length ? { ok: true, value, warnings } : { ok: false, error: 'no usable texts' };
}

export function validateRecap(raw: string): Checked<{ recap: string; hook: string }> {
  try {
    const o = extractJson(raw) as Record<string, unknown>;
    const recap = str(o.recap, 700);
    if (!recap) return { ok: false, error: 'missing recap' };
    return { ok: true, value: { recap, hook: str(o.hook, 300) }, warnings: [] };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function validateEpilogue(raw: string, ids: string[]): Checked<{ closing: string; characters: Record<string, string> }> {
  try {
    const o = extractJson(raw) as Record<string, unknown>;
    const closing = str(o.closing, 1200);
    if (!closing) return { ok: false, error: 'missing closing' };
    const chars: Record<string, string> = {};
    const src = (o.characters && typeof o.characters === 'object') ? o.characters as Record<string, unknown> : {};
    for (const id of ids) { const line = str(src[id], 300); if (line) chars[id] = line; }
    return { ok: true, value: { closing, characters: chars }, warnings: [] };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * One-line vote reasons. Keeps lines only for voters who have a ballot, trimmed, with no clock
 * times, and never naming an option other than the one that voter chose (the engine fixed the
 * ballots; a line cannot change or contradict them). Mirrors validate_vote_reasons in ai/app/validate.py.
 */
export function validateVoteReasons(reasons: unknown, options: { id: string; label: string }[], ballots: Record<string, string>): Checked<Record<string, string>> {
  if (!reasons || typeof reasons !== 'object' || Array.isArray(reasons)) return { ok: false, error: 'not an object' };
  const src = reasons as Record<string, unknown>;
  const value: Record<string, string> = {};
  const warnings: string[] = [];
  for (const [voter, choice] of Object.entries(ballots)) {
    if (voter === 'player') continue;
    const line = str(src[voter], 140).replace(/^["'\s]+|["'\s]+$/g, '');
    if (!line) continue;
    const lower = line.toLowerCase();
    if (options.some((o) => o.id !== choice && lower.includes(o.label.toLowerCase()))) { warnings.push(`${voter}: names an option they did not vote for`); continue; }
    if (clockTimes(line).size) { warnings.push(`${voter}: mentions a time`); continue; }
    value[voter] = line;
  }
  return Object.keys(value).length ? { ok: true, value, warnings } : { ok: false, error: 'no usable reasons' };
}

/**
 * A character's text answer: the words, a nudge of at most one relationship point, a memory. Rejects
 * an answer naming a clock time the engine did not give (it could promise a plan that does not
 * exist). Mirrors validate_text_reply in ai/app/validate.py.
 */
export function validateTextReply(reply: unknown, times: number[]): Checked<{ say: string; relationship_delta: number; memory: string }> {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return { ok: false, error: 'not an object' };
  const o = reply as Record<string, unknown>;
  const say = str(o.say, 240).replace(/^["'\s]+|["'\s]+$/g, '');
  if (!say) return { ok: false, error: 'missing "say"' };
  const allowed = new Set(times.map((m) => m % 720));
  if ([...clockTimes(say)].some((m) => !allowed.has(m))) return { ok: false, error: 'mentions a time the game did not give' };
  const d = Number(o.relationship_delta);
  return {
    ok: true,
    value: { say, relationship_delta: Number.isFinite(d) ? Math.max(-1, Math.min(1, Math.round(d))) : 0, memory: str(o.memory, 200) },
    warnings: [],
  };
}

/**
 * A passerby's line: words and suggested replies, nothing the game applies. Rejects a line that
 * names a clock time. Mirrors validate_passerby in ai/app/validate.py.
 */
export function validatePasserby(line: unknown): Checked<{ say: string; replies: string[] }> {
  if (!line || typeof line !== 'object' || Array.isArray(line)) return { ok: false, error: 'not an object' };
  const o = line as Record<string, unknown>;
  const say = str(o.say, 300).replace(/^["'\s]+|["'\s]+$/g, '');
  if (!say) return { ok: false, error: 'missing "say"' };
  if (clockTimes(say).size) return { ok: false, error: 'mentions a clock time' };
  const replies = Array.isArray(o.replies) ? o.replies.map((r) => str(r, 90)).filter(Boolean).slice(0, 3) : [];
  return { ok: true, value: { say, replies }, warnings: [] };
}

// ---------------------------------------------------------------- grounding a turn in what is true

const STOP = new Set(['with', 'that', 'this', 'your', 'have', 'about', 'from', 'they', 'them', 'their', 'what', 'when', 'where',
  'will', 'would', 'could', 'should', 'just', 'like', 'into', 'over', 'some', 'more', 'than', 'then', 'there',
  'here', 'been', 'were', 'want', 'need', 'tonight', 'today', 'together', 'says', 'said', 'around', 'really',
  'maybe', 'also', 'only', 'very', 'much', 'each', 'every', 'other', 'after', 'before', 'next', 'near']);
const GOODBYE = /\b(bye|goodbye|see (you|ya)|later|take care|catch you|gotta (go|run)|got to (go|run)|(have|need|got) to (go|run|head|get going)|heading out|i should (go|get going|head))\b/i;

function stems(text: string, skip: Set<string>): string[] {
  const words = text.toLowerCase().replace(/'/g, '').match(/[a-z]+/g) ?? [];
  return [...new Set(words.filter((w) => w.length >= 4 && !STOP.has(w) && !skip.has(w)).map((w) => w.slice(0, 5)))].sort();
}

/** Whether a line actually talks about this invitation, fact, favor, gift or outing. */
export function mentions(say: string, label: string, skip: Set<string>): boolean {
  const st = stems(label, skip);
  if (!st.length) return true;
  const low = say.toLowerCase().replace(/'/g, '').replace(/[^a-z ]/g, '');
  const hits = st.filter((s) => low.includes(s)).length;
  return hits >= (st.length >= 5 ? 2 : 1);
}

export interface Grounding {
  /** What each action and argument is about. */
  labels: Record<string, Record<string, string>>;
  /** Clock times the line may mention (minutes since midnight or any equivalent). */
  times: number[];
  /** What the player has said in this conversation, including just now. */
  said: string[];
  first: string; player: string; playerText: string;
  /** Course codes that exist (the player's classes). A reply naming another is dropped. */
  courses?: string[];  /** Text whose weekday names may be mentioned (the facts, the offers, the conversation). */
  dayText?: string;
  /** Chips shown last turn (not repeated), and how many to offer. */
  shown?: string[];
  count?: number;
}

const WEEKDAY = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/gi;
/** Weekday names mentioned in text, lowercase. */
export const weekdays = (text: string) => [...text.matchAll(WEEKDAY)].map((m) => m[1].toLowerCase());

/** A course code like "CH 101" or "ENG101". */
export const COURSE = /\b[A-Z]{2,4} ?\d{3}\b/g;

/**
 * Makes a turn match what is true and what it says. Mirrors ground_turn in ai/app/validate.py.
 * A line naming a clock time the game did not give is rejected; an action the words do not carry
 * out is dropped; suggested replies lose repeats, invented times and lines in the wrong voice.
 */
export function groundTurn(t: AgentTurn, g: Grounding): Checked<AgentTurn> {
  const warnings: string[] = [];
  const allowed = new Set(g.times.map((m) => m % 720));
  if ([...clockTimes(t.say)].some((m) => !allowed.has(m))) return { ok: false, error: 'mentions a time the game did not give' };
  const days = new Set(weekdays(g.dayText ?? ''));
  const inventsDay = (x: string) => weekdays(x).some((d) => !days.has(d));
  if (g.dayText !== undefined && inventsDay(t.say)) return { ok: false, error: 'mentions a day the game did not give' };
  const skip = new Set([g.first.toLowerCase(), g.player.toLowerCase()]);
  const out: AgentTurn = { ...t, replies: [] };
  if (out.action === 'end_conversation' && !(GOODBYE.test(out.say) || GOODBYE.test(g.playerText))) {
    warnings.push('end_conversation without a goodbye; using none');
    out.action = 'none'; out.action_arg = '';
  } else if (g.labels[out.action]?.[out.action_arg] !== undefined && !mentions(out.say, g.labels[out.action][out.action_arg], skip)) {
    warnings.push(`${out.action} not mentioned in the line; using none`);
    out.action = 'none'; out.action_arg = '';
  }
  const norm = (x: string) => x.toLowerCase().replace(/\W+/g, ' ').trim();
  // Nothing the player already said, and no chip that was just on screen last turn
  const seen = new Set([...g.said, ...(g.shown ?? [])].filter(Boolean).map(norm));
  const voice = new RegExp(`^(${escapeRe(g.first)}|${escapeRe(g.player)})\\s*:`, 'i');
  const known = new Set(g.courses ?? []);
  const inventsCourse = (r: string) => (r.match(COURSE) ?? []).some((c) => !known.has(c.replace(/\s+/g, ' ').toUpperCase()));
  for (const raw of t.replies) {
    const r = raw.trim().replace(/^"|"$/g, '');
    const k = norm(r);
    if (!k || seen.has(k) || [...clockTimes(r)].some((m) => !allowed.has(m)) || voice.test(r) || inventsCourse(r)) continue;
    if (g.dayText !== undefined && inventsDay(r)) continue;
    seen.add(k);
    out.replies.push(r);
  }
  if (out.replies.length < t.replies.length) warnings.push(`dropped ${t.replies.length - out.replies.length} suggested replies`);
  out.replies = out.replies.slice(0, g.count ?? 3);
  return { ok: true, value: out, warnings };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Reply chips: the model's (already cleaned), topped up to `count` with ones drawn from the
 * conversation: a reaction, a callback to something said earlier, a question about them, a way out.
 * Never a repeat of what the player said or of the chips just shown.
 */
export function topUpReplies(replies: string[], say: string, said: string[], opts: { count?: number; earlier?: string[]; skip?: string[]; shown?: string[] } = {}): string[] {
  const count = opts.count ?? 3;
  const norm = (x: string) => x.toLowerCase().replace(/\W+/g, ' ').trim();
  const have = new Set([...replies, ...said, ...(opts.shown ?? [])].map(norm));
  const asked = /\?\s*$/.test(say.trim());
  const topic = earlierTopic(opts.earlier ?? [], say, opts.skip ?? []);
  const extra = [
    asked ? 'Honestly, I am not sure yet.' : 'Oh, really? Tell me more.',
    ...(topic ? [`Wait, back to ${topic}. Tell me more about that.`] : []),
    'What are you up to right now?',
    asked ? 'What about you?' : 'How is your day going?',
    'I should get going.',
  ];
  const out = replies.slice(0, count);
  for (const e of extra) if (out.length < count && !have.has(norm(e))) { out.push(e); have.add(norm(e)); }
  return out;
}

/** Something named earlier in the conversation (not in the latest line): a name, a place, a thing. */
export function earlierTopic(earlier: string[], latest: string, skip: string[]): string | null {
  const low = latest.toLowerCase();
  const bad = new Set(skip.map((x) => x.toLowerCase()));
  for (const line of earlier.slice().reverse()) {
    for (const m of line.matchAll(/\b([A-Z][A-Za-z']+(?: (?:[A-Z][A-Za-z']+|\d{3}))+)\b/g)) {
      if (!low.includes(m[1].toLowerCase()) && !bad.has(m[1].toLowerCase())) return m[1];
    }
    const w = (line.match(/\b[a-z]{7,}\b/g) ?? []).find((x) => !low.includes(x) && !STOP.has(x));
    if (w) return `the ${w}`;
  }
  return null;
}
