// Outings: things you can go and do with a character right now, as a small mission. They come up
// in conversation (the character suggests one, or agrees when you ask); you walk there together
// and it happens when you arrive (src/engine/outings.ts). Durations, prices and effects are
// balancing placeholders, not measured figures.
import { N } from './names';

const T = N.talley;

/** Where an outing happens: a venue or other interactable by ref, or a named spot. */
export interface OutingPlace { mapId: string; ref?: string; kind?: string; spot?: string; name: string }

export interface OutingDef {
  id: string;
  /** "Grab coffee at Port City Java": shown on the card and offered to the model. */
  label: string;
  /** "grabbed coffee": for the summary and the character's memory. */
  did: string;
  place: OutingPlace;
  /** Minutes spent there once you arrive. */
  minutes: number;
  /** What it costs you (each pays their own). */
  cost: number;
  /** Venue hours it depends on (minutes since midnight), if any. */
  open?: [number, number];
  effects: { rel: number; stress: number; energy: number; hunger: number; knowledge: number };
  /** Characters this fits. A character never suggests or agrees to anything else. */
  with: string[];
}

const h = (hr: number, m = 0) => hr * 60 + m;

export const OUTINGS: OutingDef[] = [
  {
    id: 'pcj_coffee', label: `Grab coffee at ${T.pcj}`, did: `grabbed coffee at ${T.pcj}`,
    place: { mapId: 'talley1', ref: 'pcj', name: T.pcj }, minutes: 25, cost: 3.37, open: [h(7), h(20)],
    effects: { rel: 4, stress: -6, energy: 6, hunger: 0, knowledge: 0 }, with: ['maya', 'dev'],
  },
  {
    id: 'tuffys_shake', label: `Split a milkshake at ${T.tuffys}`, did: `split a milkshake at ${T.tuffys}`,
    place: { mapId: 'talley2', ref: 'tuffys', name: T.tuffys }, minutes: 30, cost: 5.5, open: [h(10, 30), h(21)],
    effects: { rel: 5, stress: -8, energy: 2, hunger: -15, knowledge: 0 }, with: ['maya'],
  },
  {
    id: 'howlingcow', label: `Get ice cream at ${T.howlingCow}`, did: `got ice cream at ${T.howlingCow}`,
    place: { mapId: 'talley1', ref: 'howlingcow', name: T.howlingCow }, minutes: 20, cost: 4.25, open: [h(11), h(21)],
    effects: { rel: 4, stress: -6, energy: 2, hunger: -8, knowledge: 0 }, with: ['maya', 'jordan'],
  },
  {
    id: 'brickyard_walk', label: `Walk over to ${N.place.brickyard}`, did: `walked over to ${N.place.brickyard} together`,
    place: { mapId: 'campus', spot: 'c.brickyard', name: N.place.brickyard }, minutes: 15, cost: 0,
    effects: { rel: 3, stress: -5, energy: -2, hunger: 0, knowledge: 0 }, with: ['maya', 'jordan', 'dev'],
  },
  {
    id: 'library_study', label: `Study together at ${N.bldg.dhhill}`, did: `studied together at ${N.bldg.dhhill}`,
    place: { mapId: 'campus', kind: 'study', ref: 'library', name: N.bldg.dhhill }, minutes: 60, cost: 0,
    effects: { rel: 4, stress: -2, energy: -6, hunger: 5, knowledge: 4 }, with: ['maya', 'dev'],
  },
  {
    id: 'wolfears', label: 'Try the Wolf Ears together', did: 'tried the Wolf Ears together',
    place: { mapId: 'campus', kind: 'wolfears', name: 'the Wolf Ears' }, minutes: 15, cost: 0,
    effects: { rel: 4, stress: -4, energy: -1, hunger: 0, knowledge: 0 }, with: ['jordan'],
  },
  {
    id: 'tunnel_walk', label: `Check out the paintings in the ${N.place.freeExpression}`, did: `looked at the paintings in the ${N.place.freeExpression}`,
    place: { mapId: 'campus', kind: 'tunnel', ref: 'paint', name: N.place.freeExpression }, minutes: 15, cost: 0,
    effects: { rel: 3, stress: -4, energy: -1, hunger: 0, knowledge: 0 }, with: ['jordan'],
  },
  {
    id: 'rec_workout', label: `Work out at ${N.bldg.carmichael}`, did: `worked out at ${N.bldg.carmichael}`,
    place: { mapId: 'campus', spot: 'c.rec', name: N.bldg.carmichael }, minutes: 45, cost: 0,
    effects: { rel: 3, stress: -10, energy: -12, hunger: 8, knowledge: 0 }, with: ['jordan'],
  },
];

export const OUTING_BY_ID: Record<string, OutingDef> = Object.fromEntries(OUTINGS.map((o) => [o.id, o]));
