// A quick chat with a passerby: the same chat box as the main characters, without the cards
// (invitations, favors, votes), since a passerby has no history with you and no power in the game.
// The engine charges the time (src/engine/passerby.ts); the model writes their words.
import { ctx, bus, save } from '../core';
import { fmtTime } from '../engine/engine';
import { PASSERBY_MIN, passerbyCheck, passerbyExchange, type Passerby } from '../engine/passerby';
import { passerbyTurn, type Line, type Source } from '../agents/runtime';
import { llmStatus } from '../agents/gateway';
import { el, esc, root, setModal, toast } from './dom';
import { handleEvents } from './actions';

interface Chat {
  p: Passerby;
  lines: Line[];
  exchange: number;
  busy: boolean;
  over: boolean;
  replies: string[];
  draft: string;
  source: Source | null;
}

let chat: Chat | null = null;
/** Everyone you have chatted with today, and how many exchanges are used, so they do not reset. */
const spent = new Map<string, number>();
let spentDay = -1;

/** Opens a chat; they speak first. */
export function openPasserby(p: Passerby) {
  const s = ctx.state!;
  const why = passerbyCheck(s);
  if (why) { toast(why, 'warn'); return; }
  if (spentDay !== s.day) { spent.clear(); spentDay = s.day; }
  const used = spent.get(p.key) ?? 0;
  if (used >= p.patience) { toast(`${p.name} waves but keeps walking.`); return; }
  chat = { p, lines: [], exchange: used, busy: false, over: false, replies: [], draft: '', source: null };
  setModal('passerby', true);
  render();
  void turn(chat, '');
}

export function closePasserby() {
  if (!chat) return;
  chat = null;
  document.getElementById('passerby')?.remove();
  setModal('passerby', false);
  save();
  bus.emit('state');
}

/** Your line (empty for their greeting), then theirs. */
async function turn(c: Chat, text: string) {
  const s = ctx.state!;
  if (c.busy || c.over) return;
  text = text.trim().slice(0, 300);
  const opening = !c.lines.length;
  if (!opening && !text) return;
  const history = c.lines.slice();
  if (text) { c.lines.push({ who: 'player', text }); c.draft = ''; }
  handleEvents(passerbyExchange(s, c.p, c.exchange));
  if (chat !== c) return; // the night started and closed everything
  c.busy = true;
  render();
  const leaving = c.exchange + 1 >= c.p.patience;
  const r = await passerbyTurn(s, c.p, history, opening ? '' : text, c.exchange, leaving);
  if (chat !== c) return;
  c.exchange++;
  spent.set(c.p.key, c.exchange);
  c.source = r.source;
  c.lines.push({ who: 'agent', text: r.say });
  c.replies = r.replies;
  c.busy = false;
  if (leaving) c.over = true;
  save();
  bus.emit('state');
  render();
}

function render() {
  const s = ctx.state!;
  const c = chat;
  if (!c) return;
  const first = c.p.name.split(' ')[0];
  const hadFocus = document.activeElement instanceof HTMLInputElement && !!document.activeElement.closest('#passerby form.say');
  document.getElementById('passerby')?.remove();
  const mode = llmStatus().configured ? (c.source === 'fallback' ? 'scripted fallback' : `AI · ${llmStatus().provider}`) : 'scripted';
  const panel = el(`<div id="passerby" class="panel dialogue">
    <div class="d-head">
      <div class="portrait" style="background:#6b7280"><span style="background:#c9a27e"></span></div>
      <div class="who"><b>${esc(c.p.name)}</b> <span class="muted">${esc(c.p.pronouns)} · ${esc(c.p.year)}, ${esc(c.p.major)}</span>
        <div class="relrow"><span class="muted">${esc(c.p.doing)}</span></div></div>
      <div class="d-meta"><span class="chip">${esc(mode)}</span><span class="muted">${fmtTime(s.minute)} · ${PASSERBY_MIN} min per exchange</span>
        <button class="x" aria-label="Leave">×</button></div>
    </div>
    <div class="transcript"></div>
    <div class="replies"></div>
    <form class="say"><input maxlength="300" placeholder="${c.over ? `${esc(first)} has to go.` : c.busy ? `${esc(first)} is answering… you can type your reply` : 'Say something…'}" ${c.over ? 'disabled' : ''}/>
      <button ${c.over || c.busy ? 'disabled' : ''}>Say</button><button type="button" class="leave">Leave</button></form>
  </div>`);
  const tr = panel.querySelector('.transcript')!;
  for (const l of c.lines) {
    const who = l.who === 'player' ? s.setup.name : first;
    tr.appendChild(el(`<div class="line ${l.who}"><b>${esc(who)}</b> ${esc(l.text)}</div>`));
  }
  if (c.busy) tr.appendChild(el(`<div class="line agent typing"><b>${esc(first)}</b> <span>…</span></div>`));
  const rep = panel.querySelector('.replies')!;
  if (!c.over) for (const r of c.replies) {
    const b = el<HTMLButtonElement>(`<button class="reply" ${c.busy ? 'disabled' : ''}>${esc(r)}</button>`);
    b.onclick = () => void turn(c, r);
    rep.appendChild(b);
  }
  const form = panel.querySelector<HTMLFormElement>('form')!;
  const input = form.querySelector('input')!;
  input.value = c.draft;
  input.addEventListener('input', () => { c.draft = input.value; });
  form.onsubmit = (e) => { e.preventDefault(); if (!c.busy) void turn(c, input.value); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePasserby(); e.stopPropagation(); });
  panel.querySelector<HTMLButtonElement>('.leave')!.onclick = closePasserby;
  panel.querySelector<HTMLButtonElement>('.x')!.onclick = closePasserby;
  root().appendChild(panel);
  tr.scrollTop = tr.scrollHeight;
  if (!c.over) {
    if (hadFocus) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    else setTimeout(() => { if (chat === c && document.activeElement !== input) input.focus(); }, 120);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && chat && !(document.activeElement instanceof HTMLInputElement)) closePasserby();
});
