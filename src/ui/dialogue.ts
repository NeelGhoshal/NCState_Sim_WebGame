import { ctx, bus, save } from '../core';
import { AGENT_BY_ID, ALL_INVITES, FACTS, FAVOR_OWNER, INVITE_OWNER } from '../data/agents';
import { favorBlocker, favorDeadline, openFavors, respondFavor } from '../engine/favors';
import { tellable, tellFact } from '../engine/rumors';
import { askRequest, dropOpenRequests, oddsLabel, requestOptions } from '../engine/persuade';
import { lobby, lobbyable, optionLabel } from '../engine/votes';
import { applyRecorded } from '../engine/replay';
import type { Approach } from '../engine/approach';
import {
  talkCheck, startConversation, spendExchange, respondInvite, doFavor, fmtMoney, fmtTime, EXCHANGE_MIN,
} from '../engine/engine';
import { dialogueTurn, safeReplies, type Line, type Source } from '../agents/runtime';
import { OUTING_BY_ID } from '../data/outings';
import { outingTarget, respondOuting, travelMinutes } from '../engine/outings';
import { fallbackGreeting } from '../agents/fallback';
import { llmStatus } from '../agents/gateway';
import { el, esc, root, setModal, toast } from './dom';
import { handleEvents } from './actions';

interface Conv {
  id: string;
  lines: (Line | { who: 'system'; text: string })[];
  exchange: number;
  busy: boolean;
  replies: string[];
  over: boolean;
  lastSource: Source | null;
  telling: boolean;
  asking: boolean;
  /** What you are typing; kept across redraws, and while they are still answering. */
  draft: string;
}

let conv: Conv | null = null;

/**
 * Opens a conversation. With `opening`, the character walked up to you (src/engine/approach.ts)
 * and speaks first: their opening line is a full turn, model-written when the service is up, and
 * may carry an action the engine allows (an invitation, a favor, news).
 */
export function openDialogue(id: string, opening?: Approach) {
  const s = ctx.state!;
  const reason = talkCheck(s, id);
  if (reason) { toast(reason, 'warn'); return; }
  startConversation(s, id);
  const def = AGENT_BY_ID[id];
  conv = {
    id, lines: opening ? [] : [{ who: 'agent', text: fallbackGreeting(s, id) }], exchange: 0, busy: false,
    replies: safeReplies(s, id, def.replies.slice()), over: false, lastSource: null, telling: false, asking: false, draft: '',
  };
  setModal('dialogue', true);
  render();
  bus.emit('state');
  if (opening) void speakFirst(conv, opening);
}

/** The character's opening line when they came over. Costs you no time: they came to you. */
async function speakFirst(c: Conv, ap: Approach) {
  const s = ctx.state!;
  c.busy = true;
  render();
  const { turn, source, warnings } = await dialogueTurn(s, c.id, [], '', 0, ap);
  if (conv !== c) return;
  if (warnings.length) console.info('[agent] warnings', warnings);
  c.exchange = 1;
  c.lastSource = source;
  const applied = applyRecorded(s, c.id, turn, { source, exchange: 0, warnings });
  c.lines.push({ who: 'agent', text: turn.say });
  for (const n of applied.notes) c.lines.push({ who: 'system', text: n });
  c.replies = safeReplies(s, c.id, turn.replies.length ? turn.replies : AGENT_BY_ID[c.id].replies.slice());
  c.busy = false;
  if (applied.end) c.over = true;
  save();
  bus.emit('state');
  render();
}

export function closeDialogue() {
  if (!conv) return;
  // A request left unanswered (they had to leave) lapses, so it can be asked another time.
  if (ctx.state) dropOpenRequests(ctx.state, conv.id);
  // So does an outing they were up for that you never answered
  if (ctx.state?.outingOffer?.agent === conv.id) ctx.state.outingOffer = null;
  conv = null;
  document.getElementById('dialogue')?.remove();
  setModal('dialogue', false);
  save();
  bus.emit('state');
}

function dialogueLines(): Line[] {
  return (conv?.lines ?? []).filter((l): l is Line => l.who !== 'system');
}

/** Pass on something the player learned. The engine records it; the line goes to the model as speech. */
function tell(factId: string) {
  const s = ctx.state!;
  if (!conv || conv.busy || conv.over) return;
  const f = FACTS[factId];
  // If they have to leave, send() ends the conversation and nothing is passed on.
  if (talkCheck(s, conv.id)) { void send(f.text); return; }
  const r = tellFact(s, conv.id, factId);
  conv.telling = false;
  if (!r.ok) { conv.lines.push({ who: 'system', text: r.msg }); render(); return; }
  const said = `Did you hear this? ${f.text}`;
  void send(said, r.msg);
}

/**
 * Ask for something. The engine records the request and has already settled whether a yes is
 * possible; the character's next turn is the answer (agree_request or refuse_request).
 */
function askFor(reqId: string) {
  const s = ctx.state!;
  if (!conv || conv.busy || conv.over) return;
  const o = requestOptions(s, conv.id).find((x) => x.id === reqId);
  if (!o) return;
  conv.asking = false;
  if (talkCheck(s, conv.id)) { void send(o.line); return; }
  askRequest(s, conv.id, reqId);
  void send(o.line, `You ask: ${o.label}.`);
}

/** Argue for an option in an offscreen vote. The engine records it; the line goes to the model as speech. */
function argueFor(voteId: string, optionId: string, label: string) {
  const s = ctx.state!;
  if (!conv || conv.busy || conv.over) return;
  const line = `I think the club should build ${label}.`;
  if (talkCheck(s, conv.id)) { void send(line); return; }
  const note = lobby(s, voteId, conv.id, optionId);
  void send(line, note ?? undefined);
}

async function send(text: string, note?: string) {
  const s = ctx.state!;
  if (!conv || conv.busy || conv.over) return;
  text = text.trim().slice(0, 300);
  if (!text) return;
  const c = conv;
  const def = AGENT_BY_ID[c.id];
  const reason = talkCheck(s, c.id);
  if (reason) {
    c.lines.push({ who: 'agent', text: def.leave[0] }, { who: 'system', text: reason });
    c.over = true; render(); return;
  }
  const history = dialogueLines();
  c.draft = '';
  c.lines.push({ who: 'player', text });
  if (note) c.lines.push({ who: 'system', text: note });
  handleEvents(spendExchange(s, c.id));
  if (conv !== c) return; // the night started (2 AM) and closed the dialogue
  c.busy = true;
  render();

  const { turn, source, warnings } = await dialogueTurn(s, c.id, history, text, c.exchange);
  if (conv !== c) return;
  if (warnings.length) console.info('[agent] warnings', warnings);
  c.exchange++;
  c.lastSource = source;
  // Applied through the engine and kept in the session record (phone, System, Export).
  const applied = applyRecorded(s, c.id, turn, { source, exchange: c.exchange - 1, warnings });
  c.lines.push({ who: 'agent', text: turn.say });
  for (const n of applied.notes) c.lines.push({ who: 'system', text: n });
  c.replies = safeReplies(s, c.id, turn.replies.length ? turn.replies : def.replies.slice());
  c.busy = false;

  const left = talkCheck(s, c.id);
  if (applied.end) {
    c.over = true;
  } else if (left) {
    c.lines.push({ who: 'agent', text: s.agents[c.id].battery <= 0 ? def.tired[0] : def.leave[c.exchange % def.leave.length] });
    c.over = true;
  }
  save();
  bus.emit('state');
  render();
}

function pendingInvites(id: string) {
  const s = ctx.state!;
  return ALL_INVITES.filter((i) => INVITE_OWNER[i.id] === id && s.invites[i.id].status === 'pending');
}

/** Hand over the item or spend the time. The engine checks and applies it; they may have to leave after. */
function favor(id: string) {
  const s = ctx.state!;
  const c = conv;
  if (!c || c.busy || c.over) return;
  const r = doFavor(s, id);
  c.lines.push({ who: 'system', text: r.msg });
  handleEvents(r.events);
  if (conv !== c) return;
  const def = AGENT_BY_ID[c.id];
  if (r.ok && talkCheck(s, c.id)) { c.lines.push({ who: 'agent', text: def.leave[0] }); c.over = true; }
  save();
  bus.emit('state');
  render();
}

function render() {
  const s = ctx.state!;
  if (!conv) return;
  const c = conv;
  const def = AGENT_BY_ID[c.id];
  const a = s.agents[c.id];
  // Were you typing? (checked before the old panel goes)
  const hadFocus = document.activeElement instanceof HTMLInputElement && !!document.activeElement.closest('#dialogue form.say');
  document.getElementById('dialogue')?.remove();
  const mode = llmStatus().configured ? (c.lastSource === 'fallback' ? 'scripted fallback' : `AI · ${llmStatus().provider}`) : 'scripted';
  const battery = Array.from({ length: def.battery }, (_, i) => `<i class="${i < a.battery ? 'on' : ''}"></i>`).join('');
  const panel = el(`<div id="dialogue" class="panel dialogue">
    <div class="d-head">
      <div class="portrait" style="background:${def.colors.shirt}"><span style="background:${def.colors.skin}"></span></div>
      <div class="who"><b>${esc(def.name)}</b> <span class="muted">${esc(def.pronouns)} · ${esc(def.role)}</span>
        <div class="relrow"><span class="muted">Relationship</span><div class="bar rel"><div style="width:${a.rel}%"></div></div><span>${a.rel}</span>
        <span class="muted">Social battery</span><span class="battery">${battery}</span></div></div>
      <div class="d-meta"><span class="chip">${esc(mode)}</span><span class="muted">${fmtTime(s.minute)} · ${EXCHANGE_MIN} min per exchange</span>
        <button class="x" aria-label="Leave">×</button></div>
    </div>
    <div class="transcript"></div>
    <div class="invites"></div>
    <div class="replies"></div>
    <div class="tell"></div>
    <form class="say"><input maxlength="300" placeholder="${c.over ? 'The conversation is over.' : c.busy ? `${esc(def.name.split(' ')[0])} is answering… you can type your reply` : 'Say something…'}" ${c.over ? 'disabled' : ''}/>
      <button ${c.over || c.busy ? 'disabled' : ''}>Say</button><button type="button" class="leave">Leave</button></form>
  </div>`);
  const tr = panel.querySelector('.transcript')!;
  for (const l of c.lines) {
    const who = l.who === 'player' ? s.setup.name : l.who === 'agent' ? def.name.split(' ')[0] : '';
    tr.appendChild(el(`<div class="line ${l.who}">${who ? `<b>${esc(who)}</b> ` : ''}${esc(l.text)}</div>`));
  }
  if (c.busy) tr.appendChild(el(`<div class="line agent typing"><b>${esc(def.name.split(' ')[0])}</b> <span>…</span></div>`));

  const inv = panel.querySelector('.invites')!;
  for (const i of pendingInvites(c.id)) {
    const card = el(`<div class="invite"><span>📅 <b>${esc(i.label)}</b> · ${fmtTime(i.from)} to ${fmtTime(i.to)}</span>
      <span><button class="yes">Accept</button><button class="no">Decline</button></span></div>`);
    card.querySelector<HTMLButtonElement>('.yes')!.onclick = () => { c.lines.push({ who: 'system', text: respondInvite(s, i.id, true) }); save(); render(); bus.emit('state'); };
    card.querySelector<HTMLButtonElement>('.no')!.onclick = () => { c.lines.push({ who: 'system', text: respondInvite(s, i.id, false) }); save(); render(); bus.emit('state'); };
    inv.appendChild(card);
  }

  // Going somewhere together now: accepting starts the walk (src/engine/outings.ts)
  const off = s.outingOffer;
  if (off && off.agent === c.id) {
    const o = OUTING_BY_ID[off.id];
    const card = el(`<div class="invite outing"><span>🚶 <b>${esc(o.label)}</b> · about ${travelMinutes(s, o) + o.minutes} min${o.cost ? ` · ${fmtMoney(o.cost)}` : ''}</span>
      <span><button class="yes" ${c.busy ? 'disabled' : ''}>Let's go</button><button class="no" ${c.busy ? 'disabled' : ''}>Not now</button></span></div>`);
    card.querySelector<HTMLButtonElement>('.yes')!.onclick = () => {
      const r = respondOuting(s, true);
      if (!r.ok) { c.lines.push({ who: 'system', text: r.msg }); save(); render(); return; }
      const t = outingTarget(o)!;
      closeDialogue();
      toast(r.msg, 'ok');
      bus.emit('objective', { label: `${o.place.name} with ${def.name.split(' ')[0]}`, ...t });
      bus.emit('outing');
    };
    card.querySelector<HTMLButtonElement>('.no')!.onclick = () => { c.lines.push({ who: 'system', text: respondOuting(s, false).msg }); save(); render(); bus.emit('state'); };
    inv.appendChild(card);
  }

  for (const f of openFavors(s).filter((f) => FAVOR_OWNER[f.id] === c.id)) {
    const st = s.favors[f.id].status;
    const why = c.over || c.busy ? 'The conversation is over.' : favorBlocker(s, f.id);
    const cost = f.need.kind === 'item' ? `hand over ${f.need.item}` : `${f.need.minutes} min`;
    const card = el(`<div class="invite favor"><span>🤝 <b>${esc(f.label)}</b> · by ${fmtTime(favorDeadline(s, f))}${st === 'accepted' ? ' · you said yes' : ''}</span>
      <span>${st === 'pending' ? '<button class="yes">Accept</button><button class="no">Decline</button>' : ''}
      <button class="do" ${why ? `disabled title="${esc(why)}"` : ''}>Do it now (${esc(cost)})</button></span></div>`);
    card.querySelector<HTMLButtonElement>('.yes')?.addEventListener('click', () => { c.lines.push({ who: 'system', text: respondFavor(s, f.id, true) }); save(); render(); bus.emit('state'); });
    card.querySelector<HTMLButtonElement>('.no')?.addEventListener('click', () => { c.lines.push({ who: 'system', text: respondFavor(s, f.id, false) }); save(); render(); bus.emit('state'); });
    card.querySelector<HTMLButtonElement>('.do')!.onclick = () => favor(f.id);
    if (why && !c.over) card.appendChild(el(`<small class="muted favor-why">${esc(why)}</small>`));
    inv.appendChild(card);
  }

  const rep = panel.querySelector('.replies')!;
  if (!c.over) {
    c.replies.forEach((r) => {
      const b = el<HTMLButtonElement>(`<button class="reply" ${c.busy ? 'disabled' : ''}>${esc(r)}</button>`);
      b.onclick = () => void send(r);
      rep.appendChild(b);
    });
  }
  // Offscreen votes this character has a ballot in
  for (const v of c.over ? [] : lobbyable(s, c.id)) {
    const pushed = s.votes[v.id].lobbied[c.id];
    const card = el(`<div class="invite vote"><span>🗳 <b>${esc(v.question)}</b> · vote at ${fmtTime(v.closes)}${pushed ? ` · you argued for ${esc(optionLabel(v, pushed))}` : ''}</span>
      <span class="vote-opts"></span></div>`);
    const opts = card.querySelector('.vote-opts')!;
    for (const o of v.options) {
      const b = el<HTMLButtonElement>(`<button ${c.busy || pushed === o.id ? 'disabled' : ''} title="${esc(o.effectText)}">Argue for ${esc(o.label)}</button>`);
      b.onclick = () => argueFor(v.id, o.id, o.label);
      opts.appendChild(b);
    }
    inv.appendChild(card);
  }

  // Passing on what you have heard
  const tellBox = panel.querySelector('.tell')!;
  const options = c.over ? [] : tellable(s, c.id);
  if (options.length) {
    const toggle = el<HTMLButtonElement>(`<button class="tell-toggle" ${c.busy ? 'disabled' : ''} aria-expanded="${c.telling}">${c.telling ? 'Never mind' : `Pass something on (${options.length})`}</button>`);
    toggle.onclick = () => { c.telling = !c.telling; render(); };
    tellBox.appendChild(toggle);
    if (c.telling) {
      for (const id of options) {
        const f = FACTS[id];
        const b = el<HTMLButtonElement>(`<button class="tell-fact ${f.secret ? 'secret' : ''}" ${c.busy ? 'disabled' : ''}>
          <span>${esc(f.text)}</span>${f.secret ? `<small>${esc(AGENT_BY_ID[f.owner].name.split(' ')[0])} said this in private</small>` : ''}</button>`);
        b.onclick = () => tell(id);
        tellBox.appendChild(b);
      }
    }
  }

  // Asking for something: the engine lists what is possible and how likely a yes is
  const asks = c.over ? [] : requestOptions(s, c.id);
  if (asks.length) {
    const toggle = el<HTMLButtonElement>(`<button class="tell-toggle" ${c.busy ? 'disabled' : ''} aria-expanded="${c.asking}">${c.asking ? 'Never mind' : `Ask for something (${asks.length})`}</button>`);
    toggle.onclick = () => { c.asking = !c.asking; c.telling = false; render(); };
    tellBox.appendChild(toggle);
    if (c.asking) {
      for (const o of asks) {
        const b = el<HTMLButtonElement>(`<button class="tell-fact ask" ${c.busy ? 'disabled' : ''}><span>${esc(o.label)}</span><small>${esc(oddsLabel(o.odds))} · you can ask once</small></button>`);
        b.onclick = () => askFor(o.id);
        tellBox.appendChild(b);
      }
    }
  }

  const form = panel.querySelector<HTMLFormElement>('form')!;
  const input = form.querySelector('input')!;
  // Typing never waits for them: the draft is kept while they answer, and across redraws
  input.value = c.draft;
  input.addEventListener('input', () => { c.draft = input.value; });
  form.onsubmit = (e) => { e.preventDefault(); if (!c.busy) void send(input.value); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDialogue(); e.stopPropagation(); });
  panel.querySelector<HTMLButtonElement>('.leave')!.onclick = closeDialogue;
  panel.querySelector<HTMLButtonElement>('.x')!.onclick = closeDialogue;
  root().appendChild(panel);
  tr.scrollTop = tr.scrollHeight;
  // Focus after the key that opened the dialogue has finished, so "E" is not typed into the box.
  // A redraw while you were typing keeps the focus and the caret where they were.
  if (!c.over) {
    if (hadFocus) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    else setTimeout(() => { if (conv === c && document.activeElement !== input) input.focus(); }, 120);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && conv && !(document.activeElement instanceof HTMLInputElement)) closeDialogue();
});
