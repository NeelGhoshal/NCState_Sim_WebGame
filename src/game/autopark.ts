// Auto-park: pick a marked space and the car is there, parked, with you beside it, at no cost in
// time. A route is still planned over the drivable tiles (streets preferred to lots, away from the
// kerb) so that a space you could not drive to cannot be chosen.
// Pure TypeScript (no Phaser), so it is tested in Node. Positions are in tiles.
import { findRoute, type TileCost } from '../engine/grid';
import type { GameMap, ParkingSpot, Pt } from '../engine/types';
import { drivable } from './motion';


const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const clearCache = new WeakMap<GameMap, Uint8Array>();
/** Tiles from each tile to the nearest undrivable one (8-way steps), per map. */
function clearance(map: GameMap): Uint8Array {
  const hit = clearCache.get(map);
  if (hit) return hit;
  const W = map.w, H = map.h, free = drivable(map);
  const c = new Uint8Array(W * H).fill(255);
  const q: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!free(x, y)) { c[y * W + x] = 0; q.push(y * W + x); }
  for (let i = 0; i < q.length; i++) {
    const cur = q[i], x = cur % W, y = (cur - x) / W, d = c[cur] + 1;
    if (d > 4) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const k = ny * W + nx;
      if (c[k] > d) { c[k] = d; q.push(k); }
    }
  }
  clearCache.set(map, c);
  return c;
}

/** Driving costs: streets are cheapest, lots cost a little more, and hugging the kerb costs more. */
export function driveCost(map: GameMap): TileCost {
  const free = drivable(map), clear = clearance(map), W = map.w;
  return (x, y) => {
    if (!free(x, y)) return Infinity;
    const i = y * W + x, c = clear[i];
    return (map.ground[i] === 'parking' ? 1.5 : 1) + (c <= 1 ? 3 : c === 2 ? 0.6 : 0);
  };
}

/** Whether a car fits all along a straight line from a to b. */
function corridor(free: (x: number, y: number) => boolean, a: Pt, b: Pt): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return true;
  const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len, n = Math.ceil(len / 0.25);
  for (let k = 0; k <= n; k++) {
    const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
    for (const o of [0, 0.32, -0.32]) if (!free(Math.floor(x + nx * o), Math.floor(y + ny * o))) return false;
  }
  return true;
}

/**
 * How the car lines up before pulling in: two points straight out from the space (far, then near),
 * and which way the car ends up facing. A stall's angle points out to the aisle, so the car comes
 * in nose first from the aisle side; a kerbside bay's angle is the way traffic runs, so the car
 * comes up behind it in the lane and pulls forward.
 */
export function spotApproach(spot: ParkingSpot): { line: Pt[]; heading: number } {
  const fx = Math.cos(spot.angle), fy = Math.sin(spot.angle);
  const at = (d: number) => ({ x: spot.x + fx * d, y: spot.y + fy * d });
  return spot.kind === 'lot'
    ? { line: [at(3.2), at(1.6)], heading: wrap(spot.angle + Math.PI) }
    : { line: [at(-3.6), at(-1.8)], heading: spot.angle };
}

/**
 * Waypoints from the car to a parking space: the car's position first, the space's centre last.
 * Null when there is no way there.
 */
export function planDrive(map: GameMap, car: { x: number; y: number }, spot: ParkingSpot): Pt[] | null {
  const free = drivable(map), cost = driveCost(map);
  // The straight run-in: as much of it as the ground allows, counted back from the space
  const line = spotApproach(spot).line;
  let first = line.length;
  while (first > 0 && corridor(free, line[first - 1], first < line.length ? line[first] : spot)) first--;
  const runIn = line.slice(first);
  const goal = runIn[0] ?? spot;
  const from = { x: Math.floor(car.x), y: Math.floor(car.y) };
  if (!free(from.x, from.y)) return null;
  const path = findRoute(map, from, { x: Math.floor(goal.x), y: Math.floor(goal.y) }, cost);
  if (!path) return null;
  const raw: Pt[] = [{ x: car.x, y: car.y }, ...path.map((p) => ({ x: p.x + 0.5, y: p.y + 0.5 }))];
  // The last tile centre becomes the exact first point of the run-in
  if (raw.length > 1) raw[raw.length - 1] = { x: goal.x, y: goal.y };
  else raw.push({ x: goal.x, y: goal.y });
  // Straighten: skip ahead to the furthest waypoint the car can reach in a straight line
  const pts: Pt[] = [raw[0]];
  for (let i = 0; i < raw.length - 1;) {
    let j = Math.min(raw.length - 1, i + 24);
    while (j > i + 1 && !corridor(free, raw[i], raw[j])) j--;
    pts.push(raw[j]);
    i = j;
  }
  pts.push(...runIn.slice(1), { x: spot.x, y: spot.y });
  return pts;
}
