// "Go to…": pick a destination and the scene plans a walking route to it, draws it on the map
// and walks it for you. Pure presentation: choosing an objective changes nothing in GameState.
import { ctx, bus } from '../core';
import { AGENTS } from '../data/agents';
import { agentHere, upcoming, fmtTime } from '../engine/engine';
import { placeOf, hiddenCount, showAllNext } from './places';
import type { GameMap } from '../engine/types';
import { MAPS, HOME } from '../maps/index';
import { N } from '../data/names';
import { menu } from './dom';

export interface Objective {
  label: string;
  /** The full address, when it is somewhere specific inside a building ("ENG 101 classroom · Tompkins Hall, ground floor"). */
  where?: string;
  mapId: string;
  /** The area to reach (tiles). Arriving means standing next to it. */
  x: number; y: number; w: number; h: number;
}

const ROOM_LABEL = `Your room (${N.bldg.tucker})`;

const KINDS: Record<string, number> = { class: 0, study: 1, venue: 2, sleep: 3, bus: 6, tunnel: 7, wolfears: 8 };

/** Destinations on a map: places you can use there, and the people on it now. */
export function objectivesOn(map: GameMap): Objective[] {
  const s = ctx.state!;
  const out: (Objective & { order: number })[] = [];
  for (const it of map.interactables) {
    const order = KINDS[it.kind];
    if (order === undefined && map.outdoor) continue;
    const label = it.kind === 'sleep' ? ROOM_LABEL : it.label;
    out.push({ label, mapId: map.id, x: it.x, y: it.y, w: it.w, h: it.h, order: order ?? 5 });
  }
  if (map.id === 'campus') {
    // Talley: its north door, which leads inside
    const door = map.portals.find((p) => p.toMap.startsWith('talley'));
    if (door) out.push({ label: 'Talley Student Union', mapId: map.id, x: door.x, y: door.y, w: 1, h: 1, order: 4 });
    const fountain = map.portals.find((p) => p.toMap === 'fountain');
    if (fountain) out.push({ label: N.bldg.fountain, mapId: map.id, x: fountain.x, y: fountain.y, w: 1, h: 1, order: 2 });
    // Your bed is inside Tucker Hall; the route walks to the hall's door, then on to the room
    const bed = MAPS[HOME.mapId].interactables.find((i) => i.kind === 'sleep');
    if (bed) out.push({ label: ROOM_LABEL, mapId: HOME.mapId, x: bed.x, y: bed.y, w: bed.w, h: bed.h, order: 3 });
    for (const [spot, label] of [['c.brickyard', 'The Brickyard'], ['c.rec', 'Carmichael (rec)']] as const) {
      const p = map.spots[spot];
      if (p) out.push({ label, mapId: map.id, x: p.x, y: p.y, w: 1, h: 1, order: 8 });
    }
    // First in the list: getting back to the car is the most common trip
    out.push({ label: 'Your car', mapId: map.id, x: Math.floor(s.car.x - 1), y: Math.floor(s.car.y), w: 2, h: 1, order: -1 });
  }
  for (const def of AGENTS) {
    const here = s.mapId === map.id ? agentHere(s, def.id) : null;
    if (here) out.push({ label: `Find ${def.name}`, mapId: map.id, x: here.pos.x, y: here.pos.y, w: 1, h: 1, order: 9 });
  }
  return out.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
}

/** Opens the picker. `current` is the active objective, if any, so it can be cleared. */
export function openObjectives(current: Objective | null) {
  const s = ctx.state;
  if (!s) return;
  const here = MAPS[s.mapId];
  const list = objectivesOn(here);
  // Inside a building, campus places are still reachable: the route leads out first
  if (s.mapId !== 'campus') {
    // Skip campus entries that point back into this building (your room, from inside Tucker)
    const mine = new Set(list.map((o) => o.label));
    const outside = objectivesOn(MAPS.campus).filter((o) => !o.label.startsWith('Find ') && o.mapId !== s.mapId && !mine.has(o.label));
    // The car stays first even indoors; other campus places follow this building's own
    const car = outside.filter((o) => o.label === 'Your car');
    list.unshift(...car);
    list.push(...outside.filter((o) => o.label !== 'Your car'));
  }
  const opts = list.map((o) => ({
    label: o.label,
    detail: o.mapId === s.mapId ? '' : o.mapId === 'campus' ? 'on campus' : MAPS[o.mapId].name,
    onClick: () => bus.emit('objective', o),
  }));
  // Today's activities still to come, first, each at its exact place
  const today = upcoming(s).filter((u) => u.minute > s.minute && (!u.status || u.status === 'pending' || u.status === 'accepted'));
  const acts = today.flatMap((u) => {
    const p = placeOf(u);
    return p ? [{ label: `${fmtTime(u.minute)} · ${u.label}`, detail: `📍 ${p.where}`, onClick: () => bus.emit('objective', { label: p.label, where: p.where, mapId: p.mapId, x: p.x, y: p.y, w: p.w, h: p.h }) }] : [];
  });
  opts.unshift(...acts);
  const hiddenN = hiddenCount();
  if (hiddenN) opts.push({ label: 'Show hidden activities on the Next banner', detail: `${hiddenN} hidden`, onClick: () => { showAllNext(); bus.emit('state'); } });
  if (current) opts.unshift({ label: `Stop going to ${current.label}`, detail: 'clears the route', onClick: () => bus.emit('objective', null) });
  menu('Go to…', 'Pick a destination. A route is drawn on the map and you walk it automatically; press any movement key to take over, G to resume.', opts);
}
