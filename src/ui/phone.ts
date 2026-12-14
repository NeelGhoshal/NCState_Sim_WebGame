import { ctx, bus, save } from '../core';
import { AGENT_BY_ID, AGENTS, ALL_INVITES, FACTS, FAVOR_OWNER, INVITE_OWNER } from '../data/agents';
import { fmtTime, fmtMoney, upcoming, nextEventMinute, advance, respondInvite, agentHere } from '../engine/engine';
import { BUCKET, DAY_END, type GameState, type TextMsg } from '../engine/state';
import { FAVOR_BY_ID, favorDeadline, openFavors, respondFavor } from '../engine/favors';
import { summarize } from '../engine/session';
import { VOTE_BY_ID, castVote, isMember, optionLabel, voteOpen, voterName } from '../engine/votes';
import { VOTES } from '../data/votes';
import { textReply, voteReasons } from '../agents/runtime';
import { TEXTING, sendPlayerText, sentToday, textBlocker, thread } from '../engine/textchat';
import { MAPS } from '../maps/index';
import { llmStatus } from '../agents/gateway';
import { el, esc, root, setModal, toast } from './dom';
import { handleEvents } from './actions';
import { TRACKS } from '../audio/tracks';
import { musicPrefs, nowPlaying, setMusicChoice, setMusicVolume } from '../audio/music';

type Tab = 'today' | 'texts' | 'feed' | 'bank' | 'bucket' | 'notes' | 'music' | 'system';
let tab: Tab = 'today';
let open = false;
/** The conversation open in the Texts tab, or null for the list of people. */
let threadWith: string | null = null;
/** Characters whose answer the model is still writing. */
const writing = new Set<string>();
/** Answers queued for later; a toast shows when each one arrives. */
let pendingReplies: TextMsg[] = [];

bus.on('music', () => { if (open && tab === 'music') render(); });

export function togglePhone() { if (open) closePhone(); else openPhone(); }

export function openPhone(t?: Tab) {
  if (!ctx.state) return;
  if (t) tab = t;
  open = true;
  setModal('phone', true);
  render();
}

export function closePhone() {
  if (!open) return;
  open = false;
  document.getElementById('phone')?.remove();
  setModal('phone', false);
}

export function unreadCount() {
  return ctx.state ? ctx.state.texts.filter((t) => !t.read && (t.day < ctx.state!.day || (t.day === ctx.state!.day && t.minute <= ctx.state!.minute))).length : 0;
}

function skip(minutes: number) {
  const s = ctx.state!;
  const n = Math.min(minutes, DAY_END - s.minute);
  if (n <= 0) return;
  handleEvents(advance(s, n));
  save();
  bus.emit('state');
  if (open) render();
}

function inviteButtons(id: string): string {
  const st = ctx.state!.invites[id].status;
  return st === 'pending' ? `<span class="inv-actions" data-inv="${id}"><button class="yes">Accept</button><button class="no">Decline</button></span>` : `<span class="status ${st}">${st}</span>`;
}

function favorButtons(id: string): string {
  const st = ctx.state!.favors[id]?.status ?? 'expired';
  return st === 'pending' ? `<span class="inv-actions" data-fav="${id}"><button class="yes">Accept</button><button class="no">Decline</button></span>` : `<span class="status ${st}">${st}</span>`;
}

/** What a text is about, from the engine, so a model-worded text can never misstate the time. */
function textDetails(t: TextMsg): string {
  // Saves from before texts carried a ref: match the scripted body instead
  const ref = t.ref ?? (() => {
    const inv = ALL_INVITES.find((i) => i.textBody === t.body && INVITE_OWNER[i.id] === t.from);
    return inv ? { kind: 'invite' as const, id: inv.id } : undefined;
  })();
  if (ref?.kind === 'invite') {
    const inv = ALL_INVITES.find((i) => i.id === ref.id);
    return inv ? `<br><span class="muted">📅 ${esc(inv.label)} · ${fmtTime(inv.from)} to ${fmtTime(inv.to)} · ${esc(MAPS[inv.mapId].name)}</span><br>${inviteButtons(inv.id)}` : '';
  }
  if (ref?.kind === 'favor') {
    const f = FAVOR_BY_ID[ref.id];
    if (!f) return '';
    const cost = f.need.kind === 'item' ? f.need.item : `${f.need.minutes} minutes, in person`;
    return `<br><span class="muted">🤝 ${esc(f.label)} · by ${fmtTime(favorDeadline(ctx.state!, f))} · ${esc(cost)}</span><br>${favorButtons(f.id)}`;
  }
  return '';
}

function body(): string {
  const s = ctx.state!;
  switch (tab) {
    case 'today': {
      const items = upcoming(s);
      const ups = items.length ? items.map((u) => {
        const inv = ALL_INVITES.find((i) => i.label === u.label);
        return `<li><b>${fmtTime(u.minute)}</b> ${esc(u.label)}<br><span class="muted">${esc(u.where)}</span> ${inv ? inviteButtons(inv.id) : u.status ? `<span class="status ${u.status}">${u.status}</span>` : ''}</li>`;
      }).join('') : '<li class="muted">Nothing scheduled.</li>';
      const people = AGENTS.filter((a) => s.agents[a.id].met).map((a) => {
        const here = agentHere(s, a.id);
        const where = here ? `${esc(here.activity)} <span class="muted">(${esc(MAPS[s.mapId].name)})</span>` : '<span class="muted">not around you</span>';
        return `<li><b>${esc(a.name)}</b> <span class="muted">${s.agents[a.id].rel}/100</span><br>${where}</li>`;
      }).join('') || '<li class="muted">You have not met anyone yet. Talley is a good place to start.</li>';
      const owed = openFavors(s).map((f) => {
        const who = AGENT_BY_ID[FAVOR_OWNER[f.id]].name.split(' ')[0];
        const cost = f.need.kind === 'item' ? `give ${who} ${f.need.item}` : `${f.need.minutes} min with ${who}`;
        return `<li><b>by ${fmtTime(favorDeadline(s, f))}</b> ${esc(f.label)}<br><span class="muted">${esc(cost)}</span> ${favorButtons(f.id)}</li>`;
      }).join('');
      return `<h3>Schedule · Day ${s.day}</h3><ul>${ups}</ul>${owed ? `<h3>Favors</h3><ul>${owed}</ul>` : ''}${votesHtml(s)}<h3>People you know</h3><ul>${people}</ul>`;
    }
    case 'texts':
      return threadWith ? threadHtml(s, threadWith) : threadsHtml(s);
    case 'feed': {
      const list = s.feed.slice(-30).reverse().map((f) => `<li><span class="muted">day ${f.day}, ${fmtTime(f.minute)}</span><br>${esc(f.text)}</li>`).join('');
      return `<h3>Feed</h3><p class="muted">What people posted while you were busy.</p><ul>${list || '<li class="muted">Quiet so far.</li>'}</ul>`;
    }
    case 'bank': {
      const list = s.txns.slice(-20).reverse().map((t) => `<li><span class="amt">${fmtMoney(t.amount)}</span> ${esc(t.label)} <span class="muted">day ${t.day}, ${fmtTime(t.minute)}</span></li>`).join('');
      return `<h3>Bank</h3><p class="big">${fmtMoney(s.money)}</p><p>${s.swipes} meal swipes left</p><ul>${list || '<li class="muted">No spending yet.</li>'}</ul>`;
    }
    case 'bucket':
      return `<h3>Bucket list</h3><ul class="bucket">${BUCKET.map((b) => `<li class="${s.bucket[b.id] ? 'done' : ''}">${s.bucket[b.id] ? '☑' : '☐'} ${esc(b.text)}</li>`).join('')}</ul>`;
    case 'notes':
      return `<h3>Notes</h3><ul>${s.notes.map((n) => `<li>${esc(n)}</li>`).join('') || '<li class="muted">Things people tell you end up here.</li>'}</ul>${toldList(s)}`;
    case 'music': {
      const p = musicPrefs();
      const playing = nowPlaying();
      const opt = (id: string, name: string, sub: string) => `<li class="music-opt ${p.choice === id ? 'on' : ''}" data-music="${id}" role="button" tabindex="0">
        <b>${p.choice === id ? '▶ ' : ''}${esc(name)}</b><br><span class="muted">${esc(sub)}</span></li>`;
      return `<h3>Music</h3><p>${playing ? `Now playing: <b>${esc(playing.name)}</b>` : p.choice === 'off' ? 'Music is off.' : 'Click anywhere in the game to start the music.'}</p>
        <label class="music-vol">Volume <input type="range" id="music-vol" min="0" max="100" value="${Math.round(p.volume * 100)}" /> <span id="music-vol-n">${Math.round(p.volume * 100)}</span></label>
        <ul>${opt('auto', 'Auto', 'changes with the time of day')}
        ${TRACKS.map((t) => opt(t.id, t.name, t.mood)).join('')}
        ${opt('off', 'Off', 'no music')}</ul>
        <p class="muted">Original music, composed for this game and played live by your browser.</p>`;
    }
    case 'system': {
      const st = llmStatus();
      const u = s.usage;
      const tok = (t: typeof u.small) => `${t.calls} calls · ${t.promptTokens.toLocaleString()} in / ${t.completionTokens.toLocaleString()} out`;
      return `<h3>Model</h3><p>${st.configured ? `Provider: <b>${esc(st.provider!)}</b><br>small: ${esc(st.models!.small)}<br>large: ${esc(st.models!.large)}` : st.server ? 'Scripted mode. The Python AI service is running but has no key: add one to <code>.env.local</code> and restart <code>npm run dev</code>.' : 'Scripted mode. The Python AI service (<code>ai/</code>) is not running. Start it with <code>npm run dev</code>.'}</p>
        <h3>Usage this episode</h3><ul><li>Dialogue (small): ${tok(u.small)}</li><li>Reflection and director (large): ${tok(u.large)}</li><li>Fallbacks to scripts: ${u.fallbacks}</li>
        <li>Total tokens: <b>${(u.small.promptTokens + u.small.completionTokens + u.large.promptTokens + u.large.completionTokens).toLocaleString()}</b></li></ul>
        ${sessionHtml(s)}
        <h3>Controls</h3><p class="muted">WASD or arrows to walk · click to walk there · E to talk or use · T talk to the nearest person · O go to · P phone · M map overview · K auto-park (driving) · mouse wheel to zoom · Esc to close</p>`;
    }
  }
}

function render() {
  if (!open) return;
  const s = ctx.state!;
  document.getElementById('phone')?.remove();
  const unread = unreadCount();
  const tabs: [Tab, string][] = [['today', 'Today'], ['texts', `Texts${unread ? ` (${unread})` : ''}`], ['feed', 'Feed'], ['bank', 'Bank'], ['bucket', 'Bucket'], ['notes', 'Notes'], ['music', '🎵 Music'], ['system', 'System']];
  const next = nextEventMinute(s);
  const panel = el(`<div id="phone" class="phone">
    <div class="ph-top"><b>${fmtTime(s.minute)}</b><span>Day ${s.day}</span><button class="x" aria-label="Close phone">×</button></div>
    <nav>${tabs.map(([id, label]) => `<button data-tab="${id}" class="${tab === id ? 'on' : ''}">${label}</button>`).join('')}</nav>
    <div class="ph-body">${body()}</div>
    <div class="ph-skip"><span class="muted">Scroll to pass time</span>
      <button data-skip="15">+15 min</button><button data-skip="60">+1 hr</button>
      <button data-skip="next" ${next === null ? 'disabled' : ''}>${next === null ? 'No events' : `To ${fmtTime(next)}`}</button></div>
  </div>`);
  panel.querySelectorAll<HTMLButtonElement>('nav button').forEach((b) => (b.onclick = () => { tab = b.dataset.tab as Tab; render(); bus.emit('state'); }));
  panel.querySelectorAll<HTMLElement>('[data-music]').forEach((li) => {
    const pick = () => { setMusicChoice(li.dataset.music!); render(); };
    li.onclick = pick;
    li.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  });
  const vol = panel.querySelector<HTMLInputElement>('#music-vol');
  if (vol) vol.oninput = () => { setMusicVolume(Number(vol.value) / 100); panel.querySelector('#music-vol-n')!.textContent = vol.value; };
  panel.querySelectorAll<HTMLButtonElement>('[data-skip]').forEach((b) => (b.onclick = () => {
    const v = b.dataset.skip!;
    if (v === 'next') { const n = nextEventMinute(s); if (n !== null) skip(n - s.minute); } else skip(Number(v));
  }));
  panel.querySelectorAll<HTMLElement>('[data-inv]').forEach((box) => {
    const id = box.dataset.inv!;
    box.querySelector<HTMLButtonElement>('.yes')!.onclick = () => { respondInvite(s, id, true); save(); render(); bus.emit('state'); };
    box.querySelector<HTMLButtonElement>('.no')!.onclick = () => { respondInvite(s, id, false); save(); render(); bus.emit('state'); };
  });
  panel.querySelectorAll<HTMLElement>('[data-fav]').forEach((box) => {
    const id = box.dataset.fav!;
    box.querySelector<HTMLButtonElement>('.yes')!.onclick = () => { respondFavor(s, id, true); save(); render(); bus.emit('state'); };
    box.querySelector<HTMLButtonElement>('.no')!.onclick = () => { respondFavor(s, id, false); save(); render(); bus.emit('state'); };
  });
  panel.querySelectorAll<HTMLButtonElement>('[data-vote]').forEach((b) => (b.onclick = () => {
    castVote(s, b.dataset.vote!, b.dataset.opt!); save(); render(); bus.emit('state');
  }));
  panel.querySelector<HTMLButtonElement>('[data-export]')?.addEventListener('click', () => exportSession(s));
  panel.querySelectorAll<HTMLElement>('[data-thread]').forEach((b) => (b.onclick = () => { threadWith = b.dataset.thread!; render(); bus.emit('state'); }));
  panel.querySelector<HTMLButtonElement>('[data-threads]')?.addEventListener('click', () => { threadWith = null; render(); });
  const form = panel.querySelector<HTMLFormElement>('form.text-send');
  if (form) {
    const input = form.querySelector('input')!;
    form.onsubmit = (e) => { e.preventDefault(); void sendTo(form.dataset.to!, input.value); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePhone(); e.stopPropagation(); });
  }
  panel.querySelector<HTMLButtonElement>('.x')!.onclick = closePhone;
  root().appendChild(panel);
  const conv = panel.querySelector('.thread');
  if (conv) conv.scrollTop = conv.scrollHeight;
  if (form && !form.querySelector('input')!.disabled) setTimeout(() => form.querySelector('input')?.focus(), 50);
}

/** People you can text, with the last message in each thread. */
function threadsHtml(s: GameState): string {
  const people = AGENTS.filter((a) => s.agents[a.id].met || s.texts.some((t) => t.from === a.id && visibleTo(s, t)));
  const rows = people.map((a) => {
    const msgs = thread(s, a.id);
    const last = msgs[msgs.length - 1];
    const unread = msgs.filter((t) => !t.read).length;
    const preview = last ? `${last.mine ? 'You: ' : ''}${last.body}` : 'No texts yet. Say hi.';
    return { a, last, html: `<li class="text thread-row" data-thread="${a.id}"><b>${esc(a.name)}</b>${unread ? ` <span class="badge">${unread}</span>` : ''}
      <span class="muted">${last ? `day ${last.day}, ${fmtTime(last.minute)}` : ''}</span><br><span class="${last ? '' : 'muted'}">${esc(preview.slice(0, 80))}</span></li>` };
  }).sort((p, q) => (q.last ? q.last.day * 1440 + q.last.minute : -1) - (p.last ? p.last.day * 1440 + p.last.minute : -1));
  return `<h3>Texts</h3><ul>${rows.map((r) => r.html).join('') || '<li class="muted">No texts yet. Meet people to get their numbers.</li>'}</ul>`;
}

const visibleTo = (s: GameState, t: TextMsg) => t.day < s.day || (t.day === s.day && t.minute <= s.minute);

/** One conversation, and a box to text back. The engine limits how often; the model writes their answer. */
function threadHtml(s: GameState, id: string): string {
  const def = AGENT_BY_ID[id];
  const first = def.name.split(' ')[0];
  const msgs = thread(s, id);
  msgs.forEach((t) => (t.read = true));
  const lines = msgs.map((t) => `<li class="text ${t.mine ? 'mine' : ''}"><span class="muted">${t.mine ? 'You' : esc(first)} · day ${t.day}, ${fmtTime(t.minute)}</span><br>${esc(t.body)}${t.mine ? '' : textDetails(t)}</li>`).join('');
  const all = s.texts.filter((t) => t.from === id);
  const lastMine = all.length && all[all.length - 1].mine;
  const status = writing.has(id) ? `<li class="muted typing">${esc(first)} is typing…</li>` : lastMine ? '<li class="muted">Delivered</li>' : '';
  const why = writing.has(id) ? `Wait for ${first} to answer.` : textBlocker(s, id);
  const left = TEXTING.perDay - sentToday(s, id);
  return `<h3><button class="back" data-threads aria-label="All texts">‹</button> ${esc(def.name)}</h3>
    <ul class="thread">${lines || '<li class="muted">No texts yet.</li>'}${status}</ul>
    <form class="text-send" data-to="${id}"><input maxlength="${TEXTING.maxLength}" placeholder="${esc(why ?? `Text ${first}…`)}" ${why ? 'disabled' : ''}/>
    <button ${why ? 'disabled' : ''}>Send</button></form>
    <p class="muted">${why ? esc(why) : `${left} text${left === 1 ? '' : 's'} left today · ${TEXTING.cost} min each. Texts are words only: make plans in person.`}</p>`;
}

/** Sends the player's text, then has the model write the answer, which arrives a few minutes later. */
async function sendTo(id: string, body: string) {
  const s = ctx.state!;
  if (writing.has(id)) return;
  const r = sendPlayerText(s, id, body);
  if (!r.ok) { toast(r.msg, 'warn'); return; }
  handleEvents(r.events);
  writing.add(id);
  save(); render(); bus.emit('state');
  const { msg } = await textReply(s, id, body.trim());
  writing.delete(id);
  if (ctx.state !== s) return;
  pendingReplies.push(msg);
  save();
  if (open) render();
  bus.emit('state');
}

// Answers arrive on their own time: tell the player when one lands
bus.on('state', () => {
  const s = ctx.state;
  if (!s || !pendingReplies.length) return;
  const arrived = pendingReplies.filter((t) => visibleTo(s, t));
  if (!arrived.length) return;
  pendingReplies = pendingReplies.filter((t) => !arrived.includes(t));
  for (const t of arrived) if (!(open && tab === 'texts' && threadWith === t.from)) toast(`💬 ${AGENT_BY_ID[t.from].name.split(' ')[0]}: ${t.body}`, 'text');
  if (open) render();
});

bus.on('phone', () => { if (!ctx.modal || open) togglePhone(); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) closePhone(); });

/** Who the player has passed things on to, so spreading a secret is a visible choice. */
function toldList(s: GameState): string {
  const told = s.rumors.filter((r) => r.from === 'player' && r.kind === 'told');
  if (!told.length) return '';
  return `<h3>You passed on</h3><ul>${told.map((r) => {
    const f = FACTS[r.fact];
    return `<li>${esc(f?.text ?? r.fact)} <span class="muted">to ${esc(AGENT_BY_ID[r.to]?.name ?? r.to)}, day ${r.day} ${fmtTime(r.minute)}</span></li>`;
  }).join('')}</ul>`;
}

/** Club votes: open ones you can vote in (if you joined), and results with each voter's reason. */
function votesHtml(s: GameState): string {
  const items = VOTES.filter((v) => (s.day === v.day && s.minute >= v.opens) || (s.votes[v.id]?.status === 'settled' && s.day <= v.day + 1)).map((v) => {
    const st = s.votes[v.id];
    const lead = AGENT_BY_ID[v.lead].name.split(' ')[0];
    if (st.status === 'settled' && st.result) {
      const tally = v.options.map((o) => `${esc(o.label)}: ${st.tally?.[o.id] ?? 0}`).join(' · ');
      const reasons = v.voters.filter((id) => st.ballots?.[id]).map((id) =>
        `<li><b>${esc(voterName(v, id))}</b> <span class="muted">${esc(optionLabel(v, st.ballots![id]))}</span>${st.reasons?.[id] ? `<br>${esc(st.reasons[id])}` : ''}</li>`).join('');
      const you = st.ballots?.player ? `<br><span class="muted">Your vote: ${esc(optionLabel(v, st.ballots.player))}</span>` : '';
      const effect = v.options.find((o) => o.id === st.result)!.effectText;
      return `<li><b>${esc(v.question)}</b><br>Result: <b>${esc(optionLabel(v, st.result))}</b> <span class="muted">(${effect})</span><br><span class="muted">${tally}</span>${you}<ul class="reasons">${reasons}</ul></li>`;
    }
    if (!voteOpen(s, v)) return '';
    const argued = Object.entries(st.lobbied).map(([id, o]) => `${esc(voterName(v, id).split(' ')[0])}: ${esc(optionLabel(v, o))}`).join(', ');
    const ballot = isMember(s, v)
      ? `<br>${v.options.map((o) => `<button data-vote="${v.id}" data-opt="${o.id}" ${st.ballot === o.id ? 'disabled' : ''}>${st.ballot === o.id ? 'Your vote: ' : 'Vote: '}${esc(o.label)}</button>`).join(' ')}`
      : `<br><span class="muted">Members vote. Talk to ${esc(lead)} or another member to argue for a project.</span>`;
    return `<li><b>${esc(v.question)}</b> <span class="muted">${esc(lead)} counts the votes at ${fmtTime(v.closes)}</span>${argued ? `<br><span class="muted">You argued: ${argued}</span>` : ''}${ballot}</li>`;
  }).filter(Boolean).join('');
  return items ? `<h3>Club votes</h3><ul>${items}</ul>` : '';
}

function sessionHtml(s: GameState): string {
  const n = summarize(s.session);
  return `<h3>Session record</h3><p class="muted">Every character turn, reflection, text draft and vote this episode, for replay tests (<code>tests/sessions/</code>).</p>
    <ul><li>Dialogue turns: ${n.turns} (${n.llm} model, ${n.fallback} scripted)</li><li>Reflections: ${n.reflections} · text drafts: ${n.texts} · text replies: ${n.textReplies} · votes: ${n.votes}</li>
    ${s.session.dropped ? `<li class="muted">${s.session.dropped} oldest entries dropped to save space</li>` : ''}</ul>
    <button data-export>Export session (JSON)</button>`;
}

/** Downloads the session record as a JSON file. */
function exportSession(s: GameState) {
  const data = { ...s.session, exported: new Date().toISOString(), summary: summarize(s.session), usage: s.usage, model: llmStatus().provider };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `session-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}-day${s.day}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Once a vote is settled, ask the model for each voter's reason in the background (words only).
bus.on('state', () => {
  const s = ctx.state;
  if (!s) return;
  for (const id of Object.keys(s.votes)) {
    const st = s.votes[id];
    if (st.status === 'settled' && !st.reasonsAsked && VOTE_BY_ID[id]) {
      void voteReasons(s, id).then(() => { if (ctx.state === s) { save(); if (open) render(); } });
    }
  }
});
