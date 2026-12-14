// Characters who come to you. When a core character is close by and has a reason to talk (an
// invitation to offer, a favor to ask or to chase, a missed plan to bring up, news, or just liking
// you), they may walk over and start the conversation. The engine decides who, when and why, with
// cooldowns and a stable roll; the model only writes the opening line and may pick one of the
// actions the engine allows, exactly as in any other turn. Pure TypeScript.
import { AGENTS, AGENT_BY_ID, ALL_INVITES, FACTS, FAVOR_OWNER, INVITE_OWNER } from '../data/agents';
import { agentHere, allowedActions, fmtTime, talkCheck } from './engine';
import { favorDeadline, openFavors } from './favors';
import type { GameState } from './state';
import { chance, logEvent } from './util';

export const APPROACH = {
  /** Tiles: how close a character must be to notice you and walk over. */
  range: 4,
  /** Minutes between any two approaches, so the game does not become a queue of people. */
  gap: 45,
  /** Minutes after a conversation with someone before they come over again. */
  afterTalk: 90,
  /** They need this many minutes left where they are, to have time for a chat. */
  minLeft: 15,
  /** How soon a favor you said yes to must be due before they come to remind you (minutes). */
  remindWithin: 120,
};

export type ApproachReason = 'reminder' | 'missed' | 'invite' | 'favor' | 'news' | 'hello';

/** Chance per half hour that a character with this reason walks over. Balancing placeholders. */
const ODDS: Record<ApproachReason, number> = { reminder: 0.9, missed: 0.6, invite: 0.7, favor: 0.6, news: 0.35, hello: 0.3 };

export interface Approach {
  id: string;
  reason: ApproachReason;
  /** Why they came over, in the engine's words. Goes to the prompt; never shown as their speech. */
  about: string;
  /** The invitation, favor or fact the reason is about. */
  ref?: string;
}

const abs = (s: GameState) => s.day * 1440 + s.minute;
const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Why this character would come over right now, or null. Ignores distance and the roll. */
export function approachReason(s: GameState, id: string): Approach | null {
  const def = AGENT_BY_ID[id];
  const a = s.agents[id];
  if (def.tier !== 'core' || talkCheck(s, id)) return null;
  const here = agentHere(s, id)!;
  if (here.endsAt - s.minute < APPROACH.minLeft) return null;
  if (a.approachDay === s.day) return null;
  if (a.lastTalk !== undefined && abs(s) - a.lastTalk < APPROACH.afterTalk) return null;

  // A favor you said yes to, due soon
  const due = openFavors(s).find((f) => FAVOR_OWNER[f.id] === id && s.favors[f.id].status === 'accepted'
    && favorDeadline(s, f) - s.minute <= APPROACH.remindWithin);
  if (due && a.met) return { id, reason: 'reminder', ref: due.id, about: `The player said yes to a favor for you: ${due.label}. It is due by ${fmtTime(favorDeadline(s, due))} and is not done yet. You want to check they still mean it.` };

  // A plan they missed today or yesterday
  const missed = ALL_INVITES.find((i) => INVITE_OWNER[i.id] === id && s.invites[i.id].status === 'missed' && s.day - i.day <= 1);
  if (missed && a.met) return { id, reason: 'missed', ref: missed.id, about: `The player said they would come to ${missed.label} and never showed up. This is the first time you have seen them since.` };

  const allowed = allowedActions(s, id);
  const invite = allowed.argsFor.invite?.[0];
  if (invite) {
    const inv = ALL_INVITES.find((i) => i.id === invite)!;
    return { id, reason: 'invite', ref: invite, about: `You want to invite the player to ${inv.label}, today at ${fmtTime(inv.from)}.` };
  }
  const favor = allowed.argsFor.ask_favor?.[0];
  if (favor && a.met) return { id, reason: 'favor', ref: favor, about: 'You need a favor and the player is right here.' };

  if (!a.met) return null;
  const own = allowed.argsFor.share_info?.find((f) => FACTS[f].owner === id && !FACTS[f].secret);
  if (own && a.rel >= 45) return { id, reason: 'news', ref: own, about: 'You have something on your mind you want to tell the player.' };
  if (a.rel >= 60) return { id, reason: 'hello', about: 'You like the player and spotted them nearby, so you came over to say hi.' };
  return null;
}

/**
 * The character who walks up to the player now, if any: within range on the same map, with a
 * reason, past every cooldown, and lucky on this half hour's stable roll. Nearest first.
 */
export function nextApproach(s: GameState): Approach | null {
  if (s.ended || (s.approachAt !== undefined && abs(s) - s.approachAt < APPROACH.gap)) return null;
  const me = { x: s.x, y: s.y };
  const near = AGENTS
    .map((def) => ({ id: def.id, here: agentHere(s, def.id) }))
    .filter((c) => c.here && c.id !== s.outing?.agent && cheb(c.here.pos, me) <= APPROACH.range)
    .sort((p, q) => cheb(p.here!.pos, me) - cheb(q.here!.pos, me));
  for (const c of near) {
    const ap = approachReason(s, c.id);
    if (ap && chance('approach', c.id, s.day, Math.floor(s.minute / 30), ap.reason) < ODDS[ap.reason]) return ap;
  }
  return null;
}

/** Records that a character came over: no one else comes for a while, and they will not again today. */
export function markApproach(s: GameState, ap: Approach) {
  s.agents[ap.id].approachDay = s.day;
  s.approachAt = abs(s);
  logEvent(s, `${AGENT_BY_ID[ap.id].name} came over to talk`);
}
