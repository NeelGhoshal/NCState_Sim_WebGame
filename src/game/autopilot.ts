// Auto-park: the car drives itself to a parking space you pick. A route is planned over the
// drivable tiles (streets preferred to lots, away from the kerb), then followed with pure pursuit,
// keeping to the right-hand lane on streets, slowing for bends and for the space, and backing up
// when the way on is behind the car. The scene feeds in where it must stop (a red light, a car or a
// person ahead). Pure TypeScript (no Phaser), so it is tested in Node. Positions are in tiles.
import { findRoute, type TileCost } from '../engine/grid';
import type { GameMap, ParkingSpot, Pt } from '../engine/types';
import { CAR, drivable, type CarBody } from './motion';

/** Autopilot speeds in tiles/s: a little under the speed limit traffic keeps. */
const CRUISE = 6.5;
/** Planned deceleration for bends, the space, and stops (tiles/s²); the car can brake harder. */
const PLAN_BRAKE = 5;
/** How far right of the centreline to drive on a street (tiles). */
const LANE = 0.5;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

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

export interface Drive {
  throttle: number; steer: number; arrived: boolean;
  /** Parking assist: set the car to this pose this frame instead of driving it (see glide). */
  place?: { x: number; y: number; angle: number; v: number };
}

/** Parking-assist speed (tiles/s) when easing the car through a spot it cannot steer through. */
const GLIDE = 1.8;

/** Follows a planned route to a parking space. One instance per attempt. */
export class Autopilot {
  /** Index of the waypoint the car is heading for. */
  private seg = 1;
  private lane = 0;
  /** Backing up as part of a turn in a tight spot, and for how long. */
  private backing = false;
  private backT = 0;
  /** Back-and-forth moves since the last progress. */
  private shuffles = 0;
  /** Parking assist: tiles still to ease the car along the route. */
  private glideLeft = 0;
  /** Progress watchdog: the least distance left so far, and seconds since it last shrank. */
  private best = Infinity;
  private since = 0;
  /** Seconds the car has wanted to go but not moved. */
  stuck = 0;
  /** Where the car is aiming (with the lane offset), for drawing. */
  aim: Pt = { x: 0, y: 0 };
  readonly heading: number;

  constructor(readonly pts: Pt[], readonly spot: ParkingSpot) {
    this.heading = spotApproach(spot).heading;
  }

  /** Index of the next waypoint (the route still to drive is pts[next..]). */
  get next() { return this.seg; }

  /** The nearest point on the route ahead of the car; moves `seg` on past waypoints. */
  private project(c: Pt): { x: number; y: number } {
    const p = this.pts;
    let best = { k: this.seg, x: p[this.seg].x, y: p[this.seg].y, t: 0, d: Infinity };
    for (let k = this.seg; k < Math.min(p.length, this.seg + 4); k++) {
      const a = p[k - 1], b = p[k], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
      const t = clamp(((c.x - a.x) * dx + (c.y - a.y) * dy) / l2, 0, 1);
      const x = a.x + dx * t, y = a.y + dy * t, d = Math.hypot(c.x - x, c.y - y);
      if (d < best.d - 1e-6) best = { k, x, y, t, d };
    }
    this.seg = best.t >= 1 && best.k < p.length - 1 ? best.k + 1 : best.k;
    return { x: best.x, y: best.y };
  }

  /** Distance along the route from `from` (on segment `seg`) to the end. */
  private remaining(from: Pt): number {
    const p = this.pts;
    let d = Math.hypot(p[this.seg].x - from.x, p[this.seg].y - from.y);
    for (let k = this.seg + 1; k < p.length; k++) d += Math.hypot(p[k].x - p[k - 1].x, p[k].y - p[k - 1].y);
    return d;
  }

  /** The point `s` tiles further along the route from `from`, and the route's direction there. */
  private along(from: Pt, s: number): { x: number; y: number; dx: number; dy: number } {
    const p = this.pts;
    let x = from.x, y = from.y;
    for (let k = this.seg; k < p.length; k++) {
      const l = Math.hypot(p[k].x - x, p[k].y - y);
      const dx = l > 1e-6 ? (p[k].x - x) / l : 0, dy = l > 1e-6 ? (p[k].y - y) / l : 0;
      if (s <= l || k === p.length - 1) {
        const m = Math.min(s, l);
        return { x: x + dx * m, y: y + dy * m, dx, dy };
      }
      s -= l; x = p[k].x; y = p[k].y;
    }
    return { x, y, dx: 0, dy: 0 };
  }

  /**
   * Points on the car's line ahead (with the lane offset), every `step` tiles up to `dist`, each with
   * its distance from the car. The scene tests them for red lights and anything in the way.
   */
  ahead(car: CarBody, dist: number, step = 0.5): { x: number; y: number; angle: number; d: number }[] {
    const seg = this.seg, from = this.project(car);
    const out: { x: number; y: number; angle: number; d: number }[] = [];
    for (let d = step; d <= dist; d += step) {
      const q = this.along(from, d);
      if (!q.dx && !q.dy) break;
      out.push({ x: q.x - q.dy * this.lane, y: q.y + q.dx * this.lane, angle: Math.atan2(q.dy, q.dx), d });
    }
    this.seg = seg;
    return out;
  }

  /**
   * One frame's controls. `hold` is how far ahead the car must stop (Infinity when the way is clear);
   * `road` says whether a tile is street (where it keeps right) rather than a lot.
   */
  control(car: CarBody, dt: number, hold: number, free: (x: number, y: number) => boolean, road: (x: number, y: number) => boolean): Drive {
    const from = this.project(car);
    const rem = this.remaining(from);
    const end = this.pts[this.pts.length - 1];
    const off = Math.hypot(end.x - car.x, end.y - car.y);
    if (off < 0.45 && Math.abs(car.v) < 1.5) return { throttle: 0, steer: 0, arrived: true };
    // Progress: the distance left keeps shrinking, or something is wrong
    if (rem < this.best - 0.5) { this.best = rem; this.since = 0; this.shuffles = 0; } else this.since += dt;
    // Parking assist. Rasterized streets have pinches a car this size cannot turn through, and a
    // tight lot can leave it beside the space instead of in it. Rather than give up, ease the car
    // along the route past the trouble: when it is at the end but not in the space, when it is
    // wedged, after too many back-and-forths, or after a long time without progress.
    if (this.glideLeft <= 0 && ((rem < 0.3 && off >= 0.45) || this.stuck > 1.5 || this.shuffles > 6 || this.since > 6)) {
      this.glideLeft = Math.min(rem + off, 3.5);
      this.stuck = 0; this.shuffles = 0; this.since = 0; this.backing = false;
    }
    if (this.glideLeft > 0) return this.glide(car, from, rem, dt, hold);
    const speed = Math.abs(car.v);
    const look = clamp(1.1 + 0.3 * speed, 1.1, 3.2);
    const tg = this.along(from, Math.min(look, rem));
    // Keep right on streets; drift back to the centre in lots and near the end
    const nx = -tg.dy, ny = tg.dx;
    let want = 0;
    if (rem > 4 && road(Math.floor(tg.x + nx * LANE), Math.floor(tg.y + ny * LANE)) && free(Math.floor(tg.x + nx * (LANE + 0.4)), Math.floor(tg.y + ny * (LANE + 0.4)))) want = LANE;
    this.lane += clamp(want - this.lane, -dt * 0.8, dt * 0.8);
    const ax = tg.x + nx * this.lane, ay = tg.y + ny * this.lane;
    this.aim = { x: ax, y: ay };
    const dist = Math.max(0.4, Math.hypot(ax - car.x, ay - car.y));
    const alpha = wrap(Math.atan2(ay - car.y, ax - car.x) - car.angle);
    // The steering that puts the car on an arc through the aim point
    const steerFor = (a: number) => {
      const delta = Math.atan((2 * Math.sin(a) / dist) * CAR.wheelbase);
      const damp = 1 - Math.min(0.45, (speed / CAR.maxV) * 0.45);
      return clamp(delta / CAR.maxSteer / damp, -1, 1);
    };

    // The wheel turns lock to lock in about half a second. At a crawl, wait for it before moving,
    // or a short back-and-forth would be driven on the previous lock and undo itself.
    const settled = (want: number) => Math.abs(car.steer - want) < 0.3;
    const hold0 = { throttle: Math.abs(car.v) > 0.05 ? -Math.sign(car.v) : 0, arrived: false };

    // Turning in a tight spot: when the way on is behind the car, or it is wedged nose-in at an
    // angle, back up on opposite lock (which swings the nose toward the route), then pull forward
    // on full lock, and repeat: a three-point turn.
    if (!this.backing && speed < 0.5 && (Math.abs(alpha) > 2.1 || (this.stuck > 0.5 && Math.abs(alpha) > 0.6))) {
      this.backing = true; this.backT = 0; this.stuck = 0; this.shuffles++;
    }
    if (this.backing) {
      const want = -Math.sign(alpha) || 1;
      if (!settled(want)) return { ...hold0, steer: want };
      this.backT += dt;
      if (Math.abs(alpha) < 1 || this.backT > 1.8 || (this.backT > 0.5 && speed < 0.1)) this.backing = false;
      else return { throttle: car.v > -1.2 ? -0.7 : 0, steer: want, arrived: false };
    }
    const steer = steerFor(alpha);
    if (speed < 1 && !settled(steer)) return { ...hold0, steer };

    // Target speed: cruise, slower for bends ahead (judged by how fast the route turns over each
    // stretch of about a car and a half), for the space, a sharp aim, and anything to stop for
    let vt = CRUISE;
    for (let d = 0; d < 12 && d < rem; d += 0.5) {
      const a = this.along(from, d), b = this.along(from, d + 1.5);
      if ((!a.dx && !a.dy) || (!b.dx && !b.dy)) break;
      const turn = Math.abs(wrap(Math.atan2(b.dy, b.dx) - Math.atan2(a.dy, a.dx)));
      if (turn < 0.05) continue;
      const vBend = clamp(Math.sqrt(4.5 / (turn / 1.5)), 1.3, CRUISE);
      vt = Math.min(vt, Math.sqrt(vBend * vBend + 2 * PLAN_BRAKE * d));
    }
    vt = Math.min(vt, Math.sqrt(2 * PLAN_BRAKE * Math.max(0, rem - 0.25)) + 0.5);
    vt = Math.min(vt, CRUISE * (1 - Math.min(0.8, Math.abs(alpha) / 1.1)));
    if (isFinite(hold)) vt = Math.min(vt, Math.sqrt(2 * 7 * Math.max(0, hold - 0.25)));
    let throttle = clamp((vt - car.v) * 1.2, -1, 1);
    if (vt < 0.05) throttle = car.v > 0.02 ? -1 : 0;
    // Braking only: never slip into reverse here
    if (throttle < 0 && car.v <= 0.05) throttle = 0;
    // Not moving although nothing is in the way: the scene plans again
    if (throttle > 0.3 && speed < 0.15 && hold > 1.5) this.stuck += dt; else this.stuck = 0;
    return { throttle, steer, arrived: false };
  }

  /** One frame of parking assist: the car eases along the route, turning to follow it. */
  private glide(car: CarBody, from: Pt, rem: number, dt: number, hold: number): Drive {
    if (hold < 0.6) return { throttle: 0, steer: 0, arrived: false, place: { x: car.x, y: car.y, angle: car.angle, v: 0 } };
    const end = this.pts[this.pts.length - 1];
    const aim = rem > 0.7 ? this.along(from, 0.7) : end;
    const dx = aim.x - car.x, dy = aim.y - car.y, d = Math.hypot(dx, dy);
    const step = Math.min(d, GLIDE * dt);
    this.glideLeft -= step;
    // Face the way it moves, or the reverse if the car is backing that way; near the end, the space
    let face = d > 1e-3 ? Math.atan2(dy, dx) : car.angle;
    if (Math.abs(wrap(face - car.angle)) > Math.PI / 2) face = wrap(face + Math.PI);
    if (rem < 1.2) face = Math.abs(wrap(this.heading - car.angle)) <= Math.PI / 2 ? this.heading : wrap(this.heading + Math.PI);
    const turn = clamp(wrap(face - car.angle), -2.5 * dt, 2.5 * dt);
    if (d <= 1e-3 || this.glideLeft <= 0) this.glideLeft = 0;
    return {
      throttle: 0, steer: 0, arrived: false,
      place: { x: car.x + (d > 1e-3 ? (dx / d) * step : 0), y: car.y + (d > 1e-3 ? (dy / d) * step : 0), angle: car.angle + turn, v: (step / dt) * (dx * Math.cos(car.angle) + dy * Math.sin(car.angle) >= 0 ? 1 : -1) },
    };
  }
}
