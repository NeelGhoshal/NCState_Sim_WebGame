// Free movement for the player: walking with a small round body that slides along walls and
// eases round corners, and a car with simple bicycle steering. Pure TypeScript (no Phaser), so it
// is tested in Node. Positions are in tiles; a tile's centre is (x + 0.5, y + 0.5).
import { type GameMap, type ParkingSpot, isSolid } from '../engine/types';

export interface Body { x: number; y: number }

/** Radius of the player's body, in tiles. Fits through a one-tile door. */
export const BODY_R = 0.28;

function blocked(map: GameMap, x: number, y: number, r: number): boolean {
  const x0 = Math.floor(x - r), x1 = Math.floor(x + r), y0 = Math.floor(y - r), y1 = Math.floor(y + r);
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) if (isSolid(map, tx, ty)) return true;
  return false;
}

/**
 * Moves the body by (dx, dy) and returns the distance it actually moved. Each axis moves on its
 * own, so pushing into a wall at an angle slides along it. Pushing straight at a corner that
 * the body only just clips nudges it sideways into the opening, the way top-down games feel fair.
 */
export function moveBody(map: GameMap, b: Body, dx: number, dy: number, r = BODY_R): number {
  const x0 = b.x, y0 = b.y;
  const axis = (along: 'x' | 'y', d: number, pushing: boolean) => {
    if (!d) return;
    const nx = along === 'x' ? b.x + d : b.x, ny = along === 'y' ? b.y + d : b.y;
    if (!blocked(map, nx, ny, r)) { b.x = nx; b.y = ny; return; }
    // Up against the wall: close the gap exactly
    const p = along === 'x' ? b.x : b.y;
    const edge = d > 0 ? Math.floor(p + r + d) - r - 1e-4 : Math.floor(p - r + d) + 1 + r + 1e-4;
    if ((d > 0 && edge > p) || (d < 0 && edge < p)) {
      if (along === 'x') { if (!blocked(map, edge, b.y, r)) b.x = edge; } else if (!blocked(map, b.x, edge, r)) b.y = edge;
    }
    if (!pushing) return;
    // Corner assist: if the way ahead opens up once the body moves a little to one side
    // (it straddles two rows and only one is blocked), slide toward the open one
    const step = Math.abs(d);
    const side = along === 'x' ? 'y' : 'x';
    const q = side === 'x' ? b.x : b.y;
    for (const dir of [-1, 1]) {
      const shift = dir < 0 ? (q + r) - Math.floor(q + r) + 1e-3 : Math.ceil(q - r) - (q - r) + 1e-3;
      if (shift > 0.45 || shift <= 0) continue;
      const ax = along === 'x' ? b.x + d : b.x + (side === 'x' ? dir * shift : 0);
      const ay = along === 'y' ? b.y + d : b.y + (side === 'y' ? dir * shift : 0);
      if (blocked(map, ax, ay, r)) continue;
      const m = Math.min(step, shift);
      const tx = side === 'x' ? b.x + dir * m : b.x, ty = side === 'y' ? b.y + dir * m : b.y;
      if (!blocked(map, tx, ty, r)) { b.x = tx; b.y = ty; }
      return;
    }
  };
  axis('x', dx, dy === 0);
  axis('y', dy, dx === 0);
  return Math.hypot(b.x - x0, b.y - y0);
}

// ---------------------------------------------------------------- footpath assist

/**
 * Keys give eight directions, but campus footpaths and streets run at any angle, and on the tile
 * map a diagonal path is a staircase. Holding the nearest key used to walk you off the path and
 * onto the lawn (or the road), so following a path meant zigzagging. The assist fixes that: when
 * your input points roughly along a nearby footpath or street, you walk along its line instead.
 * On footpaths you are also drawn gently back to the middle; along streets only the direction is
 * matched, so you keep to whichever side you are on and are never pulled into traffic.
 */
interface Seg { ax: number; ay: number; tx: number; ty: number; len: number; reach: number; path: boolean }

/** Kinds of line the assist follows, and how far to either side of the line it reaches (tiles). */
const FOLLOW: Record<string, { reach: number; path: boolean }> = {
  path: { reach: 1.4, path: true }, steps: { reach: 1.4, path: true },
  primary: { reach: 4, path: false }, secondary: { reach: 3.6, path: false }, tertiary: { reach: 3.2, path: false },
  residential: { reach: 3.1, path: false }, service: { reach: 2.4, path: false },
};
/** Input within this angle of a line's direction follows it (a little over 22.5°, so of the eight
 *  key directions the one or two nearest a path's heading follow it, and the others leave it). */
const ALIGN = Math.cos((40 * Math.PI) / 180);
const SEG_CELL = 8;
const segGrids = new WeakMap<GameMap, Map<number, Seg[]>>();

function segmentsOf(map: GameMap): Map<number, Seg[]> {
  let grid = segGrids.get(map);
  if (grid) return grid;
  grid = new Map();
  for (const l of map.vectors?.lines ?? []) {
    const f = FOLLOW[l.k];
    if (!f || l.tunnel) continue;
    for (let i = 0; i + 3 < l.p.length; i += 2) {
      const ax = l.p[i], ay = l.p[i + 1], bx = l.p[i + 2], by = l.p[i + 3], len = Math.hypot(bx - ax, by - ay);
      if (len < 1e-3) continue;
      const s: Seg = { ax, ay, tx: (bx - ax) / len, ty: (by - ay) / len, len, reach: f.reach, path: f.path };
      // File the segment under every cell its reach touches
      const x0 = Math.floor((Math.min(ax, bx) - f.reach) / SEG_CELL), x1 = Math.floor((Math.max(ax, bx) + f.reach) / SEG_CELL);
      const y0 = Math.floor((Math.min(ay, by) - f.reach) / SEG_CELL), y1 = Math.floor((Math.max(ay, by) + f.reach) / SEG_CELL);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const k = cy * 4096 + cx;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push(s);
      }
    }
  }
  segGrids.set(map, grid);
  return grid;
}

/**
 * The direction to walk for an input direction (vx, vy), a unit vector, at `pos`. Returns the input
 * unchanged away from paths and streets, or when it does not point along one. `prev` is the
 * direction walked last frame: at a junction the line you are already on wins, so a crossing path
 * that happens to suit the key better does not pull you off yours.
 */
export function footpathAssist(map: GameMap, pos: Body, vx: number, vy: number, prev?: { vx: number; vy: number }): { vx: number; vy: number } {
  if (!map.vectors || (!vx && !vy)) return { vx, vy };
  const cell = segmentsOf(map).get(Math.floor(pos.y / SEG_CELL) * 4096 + Math.floor(pos.x / SEG_CELL));
  if (!cell) return { vx, vy };
  let best: { s: Seg; dot: number; off: number; score: number } | null = null;
  for (const s of cell) {
    // Distance from the segment, and which side of it
    const u = (pos.x - s.ax) * s.tx + (pos.y - s.ay) * s.ty;
    if (u < -0.5 || u > s.len + 0.5) continue;
    const off = (pos.x - s.ax) * -s.ty + (pos.y - s.ay) * s.tx;
    if (Math.abs(off) > s.reach) continue;
    const dot = vx * s.tx + vy * s.ty;
    if (Math.abs(dot) < ALIGN) continue;
    // Footpaths win over streets; then the line you are on; then the best-aligned, then the nearest
    const keep = prev ? Math.abs(prev.vx * s.tx + prev.vy * s.ty) : 0;
    const score = (s.path ? 4 : 0) + keep * keep * 3 + Math.abs(dot) - Math.abs(off) * 0.3;
    if (!best || score > best.score) best = { s, dot, off, score };
  }
  if (!best) return { vx, vy };
  const { s, dot, off } = best;
  const dir = Math.sign(dot);
  let nx = s.tx * dir, ny = s.ty * dir;
  if (s.path) {
    // Ease back toward the middle of the path: strongest when off to the side, none on the line
    const pull = Math.max(-0.45, Math.min(0.45, -off * 0.6));
    nx += -s.ty * pull; ny += s.tx * pull;
    const l = Math.hypot(nx, ny);
    nx /= l; ny /= l;
  }
  return { vx: nx, vy: ny };
}

// ---------------------------------------------------------------- the car

export interface CarBody { x: number; y: number; angle: number; v: number; steer: number }
/**
 * Vehicle sizes in tiles (5 m each). A real car (about 4.5 x 1.8 m) would be under a tile long and
 * look like a toy next to the one-tile people, so cars are drawn a little larger than life, but small
 * enough to sit in one lane of a two-lane street (a lane is about 1.1 tiles wide).
 */
export const VEHICLE = { car: { len: 1.15, width: 0.58 }, bus: { len: 2.2, width: 0.74 } };
export const CAR = { ...VEHICLE.car, maxV: 8.5, maxReverse: 3, accel: 5, brake: 13, coast: 2.5, wheelbase: 0.78, maxSteer: 0.6, grip: 16 };

/** Four corners and the nose of a car at (x, y, angle). */
export function carPoints(x: number, y: number, angle: number, len = CAR.len, width = CAR.width) {
  const c = Math.cos(angle), s = Math.sin(angle), hl = len / 2, hw = width / 2;
  return [[hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw], [hl, 0]].map(([a, b]) => ({ x: x + a * c - b * s, y: y + a * s + b * c }));
}

/**
 * One frame of driving. `throttle` and `steer` are -1..1. The car only goes where `free` allows
 * (a tile test) and where `obstacle` does not object. Grazing a kerb (the street's edge, which on a
 * tile map is a staircase) lets the car slide along it, turning a little with the kerb and losing
 * some speed, the way a top-down game should feel; only running into something head-on, or into a
 * vehicle or a person, stops it with a small bounce. Returns 'scrape' when it slid, 'bump' on contact.
 */
export function stepCar(
  car: CarBody, throttle: number, steer: number, dt: number,
  free: (x: number, y: number) => boolean, obstacle: (pts: { x: number; y: number }[]) => boolean = () => false,
  solid: (x: number, y: number) => boolean = (x, y) => !free(x, y),
): 'ok' | 'scrape' | 'bump' {
  // Steering eases toward the input; the wheel is stiffer at speed
  const want = steer * (1 - Math.min(0.45, Math.abs(car.v) / CAR.maxV * 0.45));
  car.steer += Math.max(-dt * 5, Math.min(dt * 5, want - car.steer));
  if (throttle > 0) car.v += (car.v < 0 ? CAR.brake : CAR.accel) * throttle * dt;
  else if (throttle < 0) car.v += (car.v > 0 ? CAR.brake : CAR.accel * 0.6) * throttle * dt;
  else car.v -= Math.sign(car.v) * Math.min(Math.abs(car.v), CAR.coast * dt);
  car.v = Math.max(-CAR.maxReverse, Math.min(CAR.maxV, car.v));
  if (Math.abs(car.v) < 1e-3) return 'ok';
  // Turn rate from the bicycle model, capped by grip: at speed the car cannot turn on the spot
  // (full lock at top speed used to spin the car round in a blink)
  let yaw = (car.v / CAR.wheelbase) * Math.tan(car.steer * CAR.maxSteer);
  const cap = CAR.grip / Math.max(1, Math.abs(car.v));
  yaw = Math.max(-cap, Math.min(cap, yaw));
  const angle = car.angle + yaw * dt;
  const step = car.v * dt;
  // The car's spine (nose, middle, tail) must be on the street; the body may overhang the kerb
  // but not into anything solid
  const onGround = (x: number, y: number, a: number) => {
    const body = carPoints(x, y, a);
    const spine = [body[4], { x, y }, { x: 2 * x - body[4].x, y: 2 * y - body[4].y }];
    return !spine.some((p) => !free(Math.floor(p.x), Math.floor(p.y))) && !body.some((p) => solid(Math.floor(p.x), Math.floor(p.y)));
  };
  const x = car.x + Math.cos(angle) * step, y = car.y + Math.sin(angle) * step;
  if (obstacle(carPoints(x, y, angle))) { car.v = -car.v * 0.2; return 'bump'; }
  if (onGround(x, y, angle)) { car.x = x; car.y = y; car.angle = angle; return 'ok'; }
  // Off the edge: turn a little with the kerb, or slide along it on one axis
  for (const d of [0.05, -0.05, 0.1, -0.1, 0.18, -0.18]) {
    const a = angle + d * Math.sign(step);
    const nx = car.x + Math.cos(a) * step * 0.92, ny = car.y + Math.sin(a) * step * 0.92;
    if (onGround(nx, ny, a) && !obstacle(carPoints(nx, ny, a))) {
      car.x = nx; car.y = ny; car.angle = a; car.v *= 1 - Math.min(0.5, 2 * dt);
      return 'scrape';
    }
  }
  for (const [nx, ny] of [[x, car.y], [car.x, y]]) {
    if (Math.hypot(nx - car.x, ny - car.y) < Math.abs(step) * 0.35) continue; // nearly head-on: no slide
    if (onGround(nx, ny, car.angle) && !obstacle(carPoints(nx, ny, car.angle))) {
      car.x = nx; car.y = ny; car.v *= 1 - Math.min(0.6, 4 * dt);
      return 'scrape';
    }
  }
  car.v = -car.v * 0.2;
  return 'bump';
}

/** Ground a car may drive on: streets, parking, and the passages under the tracks. */
export function drivable(map: GameMap) {
  return (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) return false;
    const i = y * map.w + x, g = map.ground[i];
    return (g === 'road' || g === 'parking' || g === 'underpass') && !isSolid(map, x, y);
  };
}

/** True when every corner of the car is on a designated parking lot. */
export function onParkingLot(map: GameMap, car: { x: number; y: number; angle: number }) {
  return carPoints(car.x, car.y, car.angle).every((p) => map.ground[Math.floor(p.y) * map.w + Math.floor(p.x)] === 'parking');
}

// ---------------------------------------------------------------- parking

/** Angle between two headings, ignoring which way round the car points (0..pi/2). */
function axisDiff(a: number, b: number) {
  const d = Math.abs((((a - b) % Math.PI) + Math.PI) % Math.PI);
  return Math.min(d, Math.PI - d);
}

const spotGrids = new WeakMap<GameMap, Map<number, ParkingSpot[]>>();
const CELL = 8;
/** The map's parking spaces within `r` tiles of (x, y), nearest first. */
export function spotsNear(map: GameMap, x: number, y: number, r: number): ParkingSpot[] {
  if (!map.parking?.length) return [];
  let grid = spotGrids.get(map);
  if (!grid) {
    grid = new Map();
    for (const s of map.parking) {
      const k = Math.floor(s.y / CELL) * 4096 + Math.floor(s.x / CELL);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(s);
    }
    spotGrids.set(map, grid);
  }
  const out: { s: ParkingSpot; d: number }[] = [];
  for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++) {
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) {
      for (const s of grid.get(cy * 4096 + cx) ?? []) {
        const d = Math.hypot(s.x - x, s.y - y);
        if (d <= r) out.push({ s, d });
      }
    }
  }
  return out.sort((a, b) => a.d - b.d).map((o) => o.s);
}

/** The marked space the car is sitting in, if any: centre within half a tile, lined up with it. */
export function spotUnder(map: GameMap, car: { x: number; y: number; angle: number }): ParkingSpot | null {
  for (const s of spotsNear(map, car.x, car.y, 0.6)) if (axisDiff(s.angle, car.angle) < 0.4) return s;
  return null;
}

/** Whether you may leave the car here: anywhere wholly on a lot, or in a marked kerbside bay. */
export function canPark(map: GameMap, car: { x: number; y: number; angle: number }): boolean {
  return onParkingLot(map, car) || spotUnder(map, car) !== null;
}
