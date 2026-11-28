// Fountain Dining Hall, the walkable all-you-care-to-eat hall. Swipe in at the front desk (one
// meal swipe covers the meal period), then eat at any station. The rules are buy() in
// src/engine/engine.ts; the menu rows are in src/data/venues.ts. Schematic, not surveyed.
import { MapBuilder } from '../engine/mapBuilder';
import type { GameMap } from '../engine/types';
import { N } from '../data/names';
import { FOUNTAIN_STATIONS } from '../data/venues';
import { FOUNTAIN_EXIT, FOUNTAIN_IN } from './campus';

const W = 40, H = 28;

function build(): GameMap {
  const b = new MapBuilder('fountain', N.bldg.fountain, W, H, 'tile', {
    outdoor: false, secPerMinute: 2, crowd: 26, spawn: { ...FOUNTAIN_IN },
  });
  b.outline(0, 0, W, H, 'wall');

  // ---- Entrance: doors to campus, the front desk where you swipe, and the way in
  b.fill(1, 20, W - 2, 1, 'wall');
  b.fill(1, 21, 11, 6, 'wall');
  b.fill(28, 21, 11, 6, 'wall');
  for (const x of [18, 19, 20, 21]) { b.set(x, H - 1, 'door'); b.portal(x, H - 1, 'campus', FOUNTAIN_EXIT.x, FOUNTAIN_EXIT.y); }
  b.fill(18, 20, 4, 1, 'tile');
  b.counter(23, 22, 3, 1, 'fountain/door', 'Front desk: swipe in');
  b.spot('fd.desk.staff', 24, 21);
  b.set(12, 21, 'plant'); b.set(27, 21, 'plant'); b.set(12, 26, 'plant'); b.set(27, 26, 'plant');
  b.zone('Entrance', 12, 21, 16, 6);
  b.label(17, 23.5, 'Swipe in at the desk', 'note');

  // ---- Stations along the north wall: a kitchen line behind each counter
  const ids = Object.keys(FOUNTAIN_STATIONS);
  ids.forEach((id, i) => {
    const x = 2 + i * 7;
    b.fill(x, 1, 6, 2, 'kitchen');
    b.counter(x, 3, 6, 1, `fountain/${id}`, FOUNTAIN_STATIONS[id]);
    b.label(x + 3, 2, FOUNTAIN_STATIONS[id], 'sign');
  });
  b.zone('Serving line', 1, 1, W - 2, 5);

  // ---- Seating
  for (const y of [8, 12, 16]) for (const x of [3, 8, 13, 18, 23, 28, 33]) {
    if (y === 16 && (x === 18)) continue; // keep the way in clear
    b.tableSet(x, y, !(x === 8 && y === 12));
  }
  b.spot('fd.table', 8, 11);
  b.spot('fd.line', 20, 5);
  for (const [x, y] of [[1, 6], [38, 6], [1, 19], [38, 19]]) b.set(x, y, 'plant');
  b.zone('Dining room', 1, 6, W - 2, 14);
  b.label(W / 2, 18.8, 'Dining room', 'zone');
  return b.build();
}

export const FOUNTAIN = build();
