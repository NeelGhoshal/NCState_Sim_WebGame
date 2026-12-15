import { ctx, bus } from '../core';
import { fmtTime, fmtMoney, upcoming, type Upcoming } from '../engine/engine';
import { placeOf, isHidden, hideNext } from './places';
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

/** A circular gauge: the ring fills with the value; it turns red when it needs attention. */
function ring(label: string, icon: string, value: number, cls: string, invert = false) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  const warn = invert ? v >= 70 : v <= 25;
  const r = 22, c = 2 * Math.PI * r;
  return `<div class="ring ${cls} ${warn ? 'warn' : ''}" title="${label}: ${v} of 100${warn ? (invert ? ' (eat something soon)' : ' (rest soon)') : ''}">
    <svg viewBox="0 0 56 56" aria-hidden="true">
      <circle class="track" cx="28" cy="28" r="${r}" />
      <circle class="fill" cx="28" cy="28" r="${r}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - v / 100)).toFixed(2)}" />
    </svg>
    <div class="ring-val"><span class="ring-icon">${icon}</span><b>${v}</b></div>
    <span class="ring-label">${label}</span>
  </div>`;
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
  const next = nextActivity();
  const unread = unreadCount();
  hud.innerHTML = `
    <div class="hud-main panel">
      <div class="clock"><b>${fmtTime(s.minute)}</b><span>Day ${Math.min(s.day, 3)} of 3</span></div>
      <div class="where">${esc(zone)}${zone !== map.name ? ` <span class="muted">· ${esc(map.name)}</span>` : ''}</div>
      <div class="rings">${ring('Energy', '⚡', s.energy, 'energy')}${ring('Hunger', '🍔', s.hunger, 'hunger', true)}</div>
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
  if (nextGo && next) nextGo.onclick = () => goToActivity(next);
  const nextHide = hud.querySelector<HTMLButtonElement>('#next-hide');
  if (nextHide && next) nextHide.onclick = () => { hideNext(s.day, next); render(); };
  const park = hud.querySelector<HTMLButtonElement>('#park-btn');
  if (park) park.onclick = () => bus.emit('autopark');
}

/** The next activity still to come today that you have not hidden from the banner. */
export function nextActivity(): Upcoming | undefined {
  const s = ctx.state!;
  return upcoming(s).find((u) => u.minute > s.minute && (!u.status || u.status === 'pending' || u.status === 'accepted') && !isHidden(s.day, u));
}

/** Go: route straight to the activity's exact place (its classroom, its table), not the picker. */
export function goToActivity(u: Upcoming) {
  const p = placeOf(u);
  if (!p) { bus.emit('goto'); return; }
  bus.emit('objective', { label: p.label, where: p.where, mapId: p.mapId, x: p.x, y: p.y, w: p.w, h: p.h });
}

/**
 * The next thing on your schedule, big and centred at the top: what, when, exactly where, and how
 * long until it starts. Amber when it is under half an hour away, red and pulsing under ten minutes.
 * ✕ hides this one (the following activity takes its place); Go walks you to its exact spot.
 */
function nextBanner(now: number, next: Upcoming): string {
  const left = next.minute - now;
  const until = left >= 60 ? `in ${Math.floor(left / 60)} h${left % 60 ? ` ${left % 60} min` : ''}` : `in ${left} min`;
  const urgency = left <= 10 ? 'urgent' : left <= 30 ? 'soon' : '';
  const place = placeOf(next);
  return `<div id="next-banner" class="panel ${urgency}">
    <span class="nb-tag">Next</span>
    <span class="nb-main"><b>${esc(next.label)}</b><span class="nb-sub">${fmtTime(next.minute)} · 📍 ${esc(place?.where ?? next.where)}</span></span>
    <span class="nb-until">${until}</span>
    <button id="next-go" title="${esc(place ? `Walk to ${place.where}` : 'Pick a destination and walk there')}">Go</button>
    <button id="next-hide" class="nb-hide" title="Hide this activity from the banner (bring it back from Go to)" aria-label="Hide this activity">✕</button>
  </div>`;
}
