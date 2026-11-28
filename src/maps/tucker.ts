// Tucker Hall, the residence hall where you and your roommate Maya live. One floor of a
// traditional corridor-style hall: double rooms along a hallway, a lobby with the front desk, a
// lounge with a kitchen, a study room and a community bathroom. Schematic, not surveyed.
import { MapBuilder } from '../engine/mapBuilder';
import type { GameMap } from '../engine/types';
import { N } from '../data/names';
import { TUCKER_EXIT } from './campus';

const W = 43, H = 26;
/** Your room is the fourth door along the hall. */
const ROOM_X = 18;

function build(): GameMap {
  const b = new MapBuilder('tucker', N.bldg.tucker, W, H, 'carpet', {
    outdoor: false, secPerMinute: 2, crowd: 6, spawn: { x: ROOM_X + 2, y: 3 },
  });
  b.outline(0, 0, W, H, 'wall');

  // ---- Double rooms along the north side. Only yours is open; the rest belong to other students.
  for (let i = 0; i < 7; i++) {
    const x = i * 6;
    b.room(x, 0, 7, 11, 'wood');
    b.set(x + 1, 1, 'bed'); b.set(x + 1, 2, 'bed');
    b.set(x + 5, 1, 'bed'); b.set(x + 5, 2, 'bed');
    b.set(x + 1, 5, 'desk'); b.set(x + 5, 5, 'desk');
    for (let k = 2; k <= 4; k++) b.set(x + k, 0, 'glass');
    if (x !== ROOM_X) b.label(x + 3.5, 11.6, `Room ${101 + i}`, 'note');
  }
  // Yours: two beds, two desks, a fridge with Maya's chore chart, a rug, the door to the hall
  const rx = ROOM_X;
  b.set(rx + 3, 1, 'fridge');
  b.fill(rx + 2, 3, 3, 4, 'rug');
  b.set(rx + 5, 8, 'plant');
  b.set(rx + 3, 10, 'door');
  b.interact('sleep', rx + 1, 1, 1, 2, 'Your bed');
  b.spot('tk.maya.desk', rx + 4, 5);
  b.spot('tk.room', rx + 2, 7);
  b.zone('Your room', rx, 0, 7, 11);
  b.label(rx + 3.5, 11.6, `Room ${101 + rx / 6} · yours`, 'sign');

  // ---- The hallway (the map's base carpet), then the south wing's walls
  b.fill(0, 14, W, 1, 'wall');
  for (const x of [16, 26, 34]) b.fill(x, 14, 1, H - 14, 'wall');
  b.label(W / 2, 12.6, 'Hallway', 'zone');

  // Lounge and kitchen (south-west)
  b.fill(1, 15, 15, 10, 'wood');
  b.fill(9, 14, 2, 1, 'wood');
  b.fill(1, 15, 6, 1, 'kitchen');
  b.fill(1, 16, 6, 1, 'counter');
  b.set(7, 15, 'fridge');
  b.tableSet(3, 20, false);
  b.spot('tk.kitchen', 5, 18);
  b.fill(9, 23, 5, 1, 'sofa');
  b.fill(10, 21, 3, 1, 'table');
  b.fill(9, 19, 5, 1, 'sofa');
  b.spot('tk.lounge', 9, 21);
  b.booth('tk.b1', 14, 16);
  b.set(1, 23, 'plant'); b.set(15, 23, 'plant');
  b.crowdSpots.push({ x: 11, y: 23 }, { x: 12, y: 19 }, { x: 4, y: 19 });
  b.zone('Lounge and kitchen', 1, 15, 15, 10);
  b.label(8, 24.4, 'Lounge', 'zone');
  b.label(3.5, 14.6, 'Kitchen', 'note');

  // Lobby, front desk and mailboxes (south middle), with the doors out to campus
  b.fill(17, 15, 9, 10, 'tile');
  b.fill(19, 14, 5, 1, 'tile');
  b.fill(17, 16, 1, 5, 'shelf');
  b.fill(23, 18, 3, 1, 'counter');
  b.spot('tk.desk.staff', 24, 17);
  b.set(17, 23, 'plant'); b.set(25, 23, 'plant');
  for (const x of [20, 21, 22]) { b.set(x, 25, 'door'); b.portal(x, 25, 'campus', TUCKER_EXIT.x, TUCKER_EXIT.y); }
  b.zone('Lobby', 17, 15, 9, 10);
  b.label(21, 21, 'Lobby', 'zone');
  b.label(19.5, 15.6, 'Mailboxes', 'note');

  // Study room (south-east)
  b.fill(27, 15, 7, 10, 'carpet');
  b.set(30, 14, 'carpet');
  b.booth('tk.s1', 28, 18); b.booth('tk.s2', 31, 18);
  b.booth('tk.s3', 28, 21, false); b.booth('tk.s4', 31, 21);
  b.zone('Study room', 27, 15, 7, 10);
  b.label(30.5, 16, 'Study room', 'zone');

  // Community bathroom (east)
  b.fill(35, 15, 7, 10, 'tile');
  b.set(38, 14, 'tile');
  b.fill(36, 21, 5, 1, 'counter');
  b.zone('Bathroom', 35, 15, 7, 10);
  b.label(38.5, 17, 'Bathroom', 'zone');

  b.crowdSpots.push({ x: 6, y: 12 }, { x: 33, y: 12 }, { x: 20, y: 20 });
  return b.build();
}

export const TUCKER = build();
