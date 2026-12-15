// Where a scheduled activity happens, exactly: a class's own classroom inside its building, an
// invitation's table or room. Used by the Next banner's Go button. Reads maps only; no DOM.
import type { Upcoming } from '../engine/engine';
import { zoneAt } from '../engine/types';
import { CLASSES } from '../data/classes';
import { ALL_INVITES } from '../data/agents';
import { MAPS } from '../maps/index';
import { INTERIORS, interiorMapId } from '../maps/interior';

export interface Place {
  /** Short name for the route line: "MA 141 classroom". */
  label: string;
  /** The full address: "MA 141 classroom · SAS Hall, ground floor". */
  where: string;
  mapId: string;
  x: number; y: number; w: number; h: number;
}

const FLOOR = ['ground floor', 'second floor', 'third floor'];

/** The exact place of an upcoming activity, or null if it has none on the map. */
export function placeOf(u: Upcoming): Place | null {
  if (!u.ref) return null;
  if (u.ref.kind === 'class') {
    const c = CLASSES.find((k) => k.id === u.ref!.id);
    if (!c) return null;
    // The classroom inside the building, where it was laid out
    const def = Object.values(INTERIORS).find((d) => d.name === c.building);
    if (def) {
      for (let f = 0; f < def.floors; f++) {
        const map = MAPS[interiorMapId(def.id, f)];
        const room = map?.interactables.find((i) => i.kind === 'class' && i.ref === c.id);
        if (room) return { label: room.label, where: `${room.label} · ${c.building}, ${FLOOR[f] ?? `floor ${f + 1}`}`, mapId: map.id, x: room.x, y: room.y, w: room.w, h: room.h };
      }
    }
    // No room inside: the building itself on campus
    const b = MAPS.campus.interactables.find((i) => i.kind === 'class' && i.ref === c.id);
    return b ? { label: c.building, where: c.building, mapId: 'campus', x: b.x, y: b.y, w: b.w, h: b.h } : null;
  }
  const inv = ALL_INVITES.find((i) => i.id === u.ref!.id);
  const map = inv && MAPS[inv.mapId];
  const p = inv && map?.spots[inv.spot];
  if (!inv || !map || !p) return null;
  const zone = zoneAt(map, p.x, p.y);
  const label = zone !== map.name ? zone : inv.label;
  return { label, where: zone !== map.name ? `${zone} · ${map.name}` : map.name, mapId: map.id, x: p.x, y: p.y, w: 1, h: 1 };
}

// ---- Activities hidden from the Next banner (the ✕ on it). Kept per browser; a view choice only.
const HIDE_KEY = 'ncsim.hiddenNext';
let hidden: Set<string> | null = null;
const keyOf = (day: number, u: Upcoming) => `${day}:${u.minute}:${u.label}`;

function load(): Set<string> {
  if (hidden) return hidden;
  try { hidden = new Set(JSON.parse(localStorage.getItem(HIDE_KEY) ?? '[]')); } catch { hidden = new Set(); }
  return hidden;
}
function save() { try { localStorage.setItem(HIDE_KEY, JSON.stringify([...load()])); } catch { /* storage off */ } }

export const isHidden = (day: number, u: Upcoming) => load().has(keyOf(day, u));
export function hideNext(day: number, u: Upcoming) { load().add(keyOf(day, u)); save(); }
export const hiddenCount = () => load().size;
export function showAllNext() { load().clear(); save(); }
