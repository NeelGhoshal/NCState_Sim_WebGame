// What happens when the player presses E on something, and the overnight flow.
import { ctx, bus, save } from '../core';
import { AGENTS } from '../data/agents';
import { VENUES } from '../data/venues';
import { BUS_STOPS, BUS_ORDER } from '../maps/campus';
import type { Interactable } from '../engine/types';
import {
  type Ev, type Result, buy, itemPrice, venueOpen, fmtTime, fmtMoney, study, rest, wait, classStatus, attendClass,
  paintTunnel, whisperEars, busRunning, BUS, hoursOfSleep, sleep, applyReflection, agentHere, testToday, swipedIn,
  MEALS, mealPeriod,
} from '../engine/engine';
import { CLASS_BY_ID, DAY_NAMES } from '../data/classes';
import { reflect, directorRecap, directorEpilogue } from '../agents/runtime';
import { menu, toast, closeMenu } from './dom';
import { openDialogue, closeDialogue } from './dialogue';
import { closePhone } from './phone';
import { showNight, showMorning, showEnd, startDrafting } from './screens';
import { openPasserby } from './passerby';
import type { Passerby } from '../engine/passerby';

export type Target = { type: 'agent'; id: string } | { type: 'crowd'; p: Passerby } | { type: 'obj'; it: Interactable };

let nightRunning = false;

export function handleEvents(evs: Ev[]) {
  if (!evs.length) return;
  let passout = false;
  for (const ev of evs) {
    if (ev.kind === 'passout') passout = true;
    else if (ev.kind === 'text') toast(ev.text, 'text');
    else if (ev.kind === 'bucket') toast(ev.text, 'bucket');
    else if (ev.kind === 'toast' || ev.kind === 'invite') toast(ev.text, 'info');
  }
  bus.emit('state');
  if (passout) void startNight(true);
}

export function after(r: Result) {
  toast(r.msg, r.ok ? 'ok' : 'warn');
  handleEvents(r.events);
  save();
  bus.emit('state');
}

export function interact(t: Target) {
  const s = ctx.state!;
  if (t.type === 'agent') return openDialogue(t.id);
  if (t.type === 'crowd') return openPasserby(t.p);
  const it = t.it;
  switch (it.kind) {
    case 'venue': return venueMenu(it.ref!, it.label);
    case 'booth': return menu('Booth', `${fmtTime(s.minute)}. A good place to sit.`, [
      { label: 'Study here', detail: '60 min · knowledge', onClick: () => after(study(s, 'booth')) },
      { label: 'Rest', detail: '30 min · energy, stress', onClick: () => after(rest(s)) },
      { label: 'People-watch', detail: '15 min', onClick: () => after(wait(s, 15)) },
    ]);
    case 'study': return it.ref === 'library'
      ? menu(it.label, 'Quiet floors, good light. Studying here is more effective.', [
        { label: 'Study in the library', detail: '60 min · knowledge ×1.3', onClick: () => after(study(s, 'library')) },
      ])
      : menu(it.label, 'A free table. Spread out your notes.', [
        { label: 'Study at this table', detail: '60 min · knowledge', onClick: () => after(study(s, 'booth')) },
      ]);
    case 'class': {
      const c = CLASS_BY_ID[it.ref!];
      const st = classStatus(s, c.id);
      const t = testToday(s, c);
      const when = `${c.block}, ${fmtTime(c.from)} to ${fmtTime(c.to)} (${c.to - c.from} min)`;
      const test = c.test ? ` ${c.test.label[0].toUpperCase()}${c.test.label.slice(1)} on ${DAY_NAMES[c.test.day]}, day ${c.test.day}.` : '';
      const score = s.exams[c.id] !== undefined ? ` Your ${c.test?.label ?? 'score'}: ${s.exams[c.id]}/100.` : '';
      return menu(`${c.code}: ${c.title}`, `${c.building} · ${when}.${test}${score} ${st.msg}`, [
        { label: t ? `Go to class and take the ${t.label}` : 'Go to class', detail: 'until the end of lecture', disabled: st.canAttend ? false : st.msg, onClick: () => after(attendClass(s, c.id)) },
      ]);
    }
    case 'bus': return busMenu(it.ref!);
    case 'sleep': return sleepMenu();
    case 'tunnel': return menu(it.label, 'Every inch is covered in paint, layered years deep.', [
      { label: 'Paint something', detail: '25 min · uses spray paint', disabled: s.flags.paint ? false : 'You need spray paint from Talley Market', onClick: () => after(paintTunnel(s)) },
    ]);
    case 'wolfears': return menu(it.label, 'Two stone ears, far apart. A whisper into one carries to the other.', [
      { label: 'Whisper something', detail: '5 min', onClick: () => after(whisperEars(s)) },
    ]);
    case 'info': {
      if (agentHere(s, 'walt')) return openDialogue('walt');
      return toast('The information desk is closed.');
    }
    case 'closed': return toast(`${it.label}: fenced off and being demolished.`);
  }
}

/**
 * A venue's counter. `ref` is a venue id, or "venue/part" inside a dining hall: "fountain/door" is
 * the front desk where you swipe in, "fountain/grill" one station.
 */
function venueMenu(ref: string, label = '') {
  const s = ctx.state!;
  const [id, part] = ref.split('/');
  const v = VENUES[id];
  const open = venueOpen(v, s.minute);
  const items = part === 'door' ? v.items.filter((i) => i.entry) : part ? v.items.filter((i) => i.station === part) : v.items;
  const inside = items.some((i) => i.station);
  const meal = MEALS[mealPeriod(s.minute)];
  const status = inside
    ? (swipedIn(s, id) ? `You swiped in for ${meal}: eat as much as you like.` : 'Swipe in at the front desk first.')
    : `You have ${fmtMoney(s.money)}, ${s.swipes} swipes`;
  menu(part && part !== 'door' ? `${v.name}: ${label}` : v.name, `${open ? 'Open' : 'Closed'} · ${fmtTime(v.open)} to ${fmtTime(v.close)} · ${status}`,
    items.map((item) => {
      const price = item.station ? 'included' : item.swipe ? '1 swipe' : fmtMoney(itemPrice(s, item));
      const short = item.station ? (swipedIn(s, id) ? '' : 'Swipe in first')
        : item.entry && swipedIn(s, id) ? `Already in for ${meal}`
        : item.swipe ? (s.swipes < 1 ? 'No swipes left' : '') : (s.money < itemPrice(s, item) ? 'Not enough money' : '');
      return {
        label: item.name, detail: `${price} · ${item.minutes} min`,
        disabled: !open ? 'Closed' : short || false,
        onClick: () => after(buy(s, id, item.id)),
      };
    }));
}

/** Set by the scene: when the next bus reaches a stop, as text ("in about 3 min"). */
let busEta: (stop: string) => string = () => '';
export function setBusEta(fn: (stop: string) => string) { busEta = fn; }

function busMenu(from: string) {
  const s = ctx.state!;
  const route = BUS_ORDER.map((id) => BUS_STOPS[id].name.split(' at ')[1]).join(' → ');
  const running = busRunning(s.minute);
  menu(`Wolfline stop: ${BUS_STOPS[from].name}`,
    `Free. The loop runs ${route}, ${fmtTime(BUS.first)} to ${fmtTime(BUS.last)}. Wait at the sign; when the bus pulls in and opens its doors, press E to board.`,
    [{
      label: 'Wait for the bus', detail: running ? `next bus ${busEta(from) || 'soon'}` : '',
      disabled: running ? false : 'No more buses tonight', onClick: () => {},
    }]);
}

function sleepMenu() {
  const s = ctx.state!;
  const hours = hoursOfSleep(s);
  const early = s.minute < 20 * 60;
  menu('Your bed, Tucker Hall', `${fmtTime(s.minute)}. Sleeping now gives ${hours} hours until 7:30 AM.${hours < 6 ? ' Under 6 hours carries a penalty.' : ''}`, [
    { label: early ? 'Go to bed early' : 'Go to sleep', detail: `ends day ${s.day}`, onClick: () => void startNight(false) },
    { label: 'Nap', detail: '30 min · energy', onClick: () => after(rest(s)) },
  ]);
}

export async function startNight(passedOut: boolean) {
  if (nightRunning || !ctx.state) return;
  nightRunning = true;
  closeMenu(); closeDialogue(); closePhone();
  const s = ctx.state;
  showNight(passedOut);
  try {
    const core = AGENTS.filter((a) => a.tier === 'core');
    const results = await Promise.all(core.map((a) => reflect(s, a.id)));
    results.forEach((res, i) => applyReflection(s, core[i].id, res.r));
    sleep(s, passedOut);
    if (s.ended) {
      const ep = await directorEpilogue(s);
      s.epilogue = ep;
      save();
      showEnd();
    } else {
      const rc = await directorRecap(s);
      s.recaps.push({ day: s.day, text: [rc.recap, rc.hook].filter(Boolean).join(' '), source: rc.source });
      save();
      startDrafting(s);
      bus.emit('map');
      bus.emit('state');
      showMorning();
    }
  } finally {
    nightRunning = false;
  }
}
