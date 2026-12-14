import { ctx, bus } from '../core';
import { fmtTime, fmtMoney, upcoming } from '../engine/engine';
import { OUTING_BY_ID } from '../data/outings';
import { AGENT_BY_ID } from '../data/agents';
import { zoneAt } from '../engine/types';
import { MAPS } from '../maps/index';
import { llmStatus } from '../agents/gateway';
import { el, esc, root } from './dom';
import { unreadCount } from './phone';

let hud: HTMLElement;
let prompt: HTMLElement;
let routeChip: HTMLElement;
/** At the wheel: the HUD offers auto-park. */
let driving = false;

function bar(label: string, value: number, cls: string, invert = false) {
  const v = Math.round(value);
  const warn = invert ? v >= 70 : v <= 25;
  return `<div class="meter ${warn ? 'warn' : ''}"><span>${label}</span><div class="bar ${cls}"><div style="width:${v}%"></div></div><b>${v}</b></div>`;
}

export function mountHud() {
  hud = el('<div id="hud"></div>');
  prompt = el('<div id="prompt" hidden></div>');
  routeChip = el('<div id="route" hidden></div>');
  root().append(hud, prompt, routeChip);
  bus.on('route', (text: string | null) => {
    routeChip.hidden = !text;
    if (text) routeChip.innerHTML = esc(text).replace(/\[(\w)\]/g, '<kbd>$1</kbd>');
  });
  bus.on('driving', (on: boolean) => { driving = on; render(); });
  bus.on('state', render);
  bus.on('outing', render);
  bus.on('map', render);
  bus.on('prompt', (text: string | null) => {
    prompt.hidden = !text || !!ctx.modal;
    if (text) prompt.innerHTML = `<kbd>E</kbd> ${esc(text).replace(/\[(\w)\]/g, '<kbd>$1</kbd>')}`;
  });
  render();
}

function render() {
  const s = ctx.state;
  if (!s) { hud.innerHTML = ''; prompt.hidden = true; return; }
  if (ctx.modal) prompt.hidden = true;
  const map = MAPS[s.mapId];
  const zone = zoneAt(map, s.x, s.y);
  const next = upcoming(s).find((u) => u.minute > s.minute && (!u.status || u.status === 'pending' || u.status === 'accepted'));
  const unread = unreadCount();
  hud.innerHTML = `
    <div class="hud-main panel">
      <div class="clock"><b>${fmtTime(s.minute)}</b><span>Day ${Math.min(s.day, 3)} of 3</span></div>
      <div class="where">${esc(zone)}${zone !== map.name ? ` <span class="muted">· ${esc(map.name)}</span>` : ''}</div>
      ${bar('Energy', s.energy, 'energy')}
      ${bar('Hunger', s.hunger, 'hunger', true)}
      ${bar('Stress', s.stress, 'stress', true)}
      <div class="money"><span>${fmtMoney(s.money)}</span><span>${s.swipes} swipes</span><span>Knowledge ${Math.round(s.knowledge)}</span></div>
      ${s.outing ? `<div class="outing-row">🚶 With <b>${esc(AGENT_BY_ID[s.outing.agent].name.split(' ')[0])}</b>: ${esc(OUTING_BY_ID[s.outing.id].label)}
        <span class="muted">· go by ${fmtTime(s.outing.deadline % 1440)}</span> <button id="outing-cancel">Cancel</button></div>` : ''}
    </div>
    <div class="hud-right">
      <span class="chip ${llmStatus().configured ? 'ok' : ''}">${llmStatus().configured ? `AI · ${esc(llmStatus().provider!)}` : 'Scripted'}</span>
      ${driving ? '<button id="park-btn" class="panel">🅿️ Auto-park <kbd>K</kbd></button>' : ''}
      <button id="goto-btn" class="panel">🎯 Go to <kbd>O</kbd></button>
      <button id="phone-btn" class="panel">📱 Phone <kbd>P</kbd>${unread ? `<span class="badge">${unread}</span>` : ''}</button>
    </div>
    ${next ? nextBanner(s.minute, next) : ''}
    ${map.credit ? `<a class="map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">${esc(map.credit)}</a>` : ''}`;
  hud.querySelector<HTMLButtonElement>('#phone-btn')!.onclick = () => bus.emit('phone');
  hud.querySelector<HTMLButtonElement>('#goto-btn')!.onclick = () => bus.emit('goto');
  const cancel = hud.querySelector<HTMLButtonElement>('#outing-cancel');
  if (cancel) cancel.onclick = () => bus.emit('outing:cancel');
  const nextGo = hud.querySelector<HTMLButtonElement>('#next-go');
  if (nextGo) nextGo.onclick = () => bus.emit('goto');
  const park = hud.querySelector<HTMLButtonElement>('#park-btn');
  if (park) park.onclick = () => bus.emit('autopark');
}

/**
 * The next thing on your schedule, big and centred at the top: what, when, where, and how long
 * until it starts. Amber when it is under half an hour away, red and pulsing under ten minutes.
 */
function nextBanner(now: number, next: { minute: number; label: string; where: string }): string {
  const left = next.minute - now;
  const until = left >= 60 ? `in ${Math.floor(left / 60)} h${left % 60 ? ` ${left % 60} min` : ''}` : `in ${left} min`;
  const urgency = left <= 10 ? 'urgent' : left <= 30 ? 'soon' : '';
  return `<div id="next-banner" class="panel ${urgency}">
    <span class="nb-tag">Next</span>
    <span class="nb-main"><b>${esc(next.label)}</b><span class="nb-sub">${fmtTime(next.minute)} · ${esc(next.where)}</span></span>
    <span class="nb-until">${until}</span>
    <button id="next-go" title="Pick a destination and walk there">Go <kbd>O</kbd></button>
  </div>`;
}

