// Parking spaces on campus and the auto-park driver: every space is drivable and reachable, you may
// leave the car in it, and the car can drive itself from its starting lot into spaces across campus.
import { describe, expect, it } from 'vitest';
import { MAPS } from '../src/maps/index';
import { CAR_START } from '../src/maps/campus';
import { isSolid } from '../src/engine/types';
import { CAR, canPark, carPoints, drivable, spotUnder, spotsNear, stepCar, type CarBody } from '../src/game/motion';
import { Autopilot, planDrive } from '../src/game/autopilot';

const m = MAPS.campus;
const free = drivable(m);
const road = (x: number, y: number) => m.ground[y * m.w + x] === 'road';
const spots = m.parking!;

/** Drives the autopilot with no traffic until it arrives; returns the car and the seconds taken. */
function autoDrive(car: CarBody, spot: (typeof spots)[number], limit = 240) {
  const pts = planDrive(m, car, spot);
  expect(pts, `route to ${spot.label}`).not.toBeNull();
  const ap = new Autopilot(pts!, spot);
  let t = 0, assisted = 0;
  for (; t < limit; t += 1 / 60) {
    const d = ap.control(car, 1 / 60, Infinity, free, road);
    if (d.arrived) return { car, t, assisted };
    if (d.place) { Object.assign(car, d.place); assisted += 1 / 60; continue; }
    stepCar(car, d.throttle, d.steer, 1 / 60, free, undefined, (x, y) => isSolid(m, x, y));
    // Driving itself, no part of the car is ever inside anything solid
    for (const p of carPoints(car.x, car.y, car.angle)) expect(isSolid(m, Math.floor(p.x), Math.floor(p.y))).toBe(false);
  }
  return { car, t, assisted };
}

describe('parking spaces', () => {
  it('there are plenty, in lots and along the kerb', () => {
    expect(spots.filter((s) => s.kind === 'lot').length).toBeGreaterThan(300);
    expect(spots.filter((s) => s.kind === 'curb').length).toBeGreaterThan(100);
  });

  it('every space is on drivable ground, and you may park in it', () => {
    for (const s of spots) {
      for (const p of carPoints(s.x, s.y, s.angle)) expect(free(Math.floor(p.x), Math.floor(p.y))).toBe(true);
      expect(canPark(m, s)).toBe(true);
      expect(spotUnder(m, s)?.id).toBe(s.id);
    }
  });

  it('spaces do not overlap', () => {
    for (const s of spots) {
      const near = spotsNear(m, s.x, s.y, 0.7);
      expect(near.length).toBe(1);
    }
  });

  it('kerbside bays keep clear of the through streets', () => {
    for (const s of spots.filter((q) => q.kind === 'curb')) {
      for (const e of m.roads!.edges) {
        for (let i = 0; i + 1 < e.p.length; i += 2) expect(Math.hypot(e.p[i] - s.x, e.p[i + 1] - s.y)).toBeGreaterThan(e.half + 1);
      }
    }
  });
});

describe('auto-park', () => {
  // A spread of spaces: near and far, lot and kerb
  const start = { x: CAR_START.x, y: CAR_START.y };
  const byDist = spots.slice().sort((a, b) => Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y));
  const lots = byDist.filter((s) => s.kind === 'lot'), curbs = byDist.filter((s) => s.kind === 'curb');
  const picks = [lots[20], lots[Math.floor(lots.length / 2)], lots[lots.length - 1], curbs[0], curbs[Math.floor(curbs.length / 2)], curbs[curbs.length - 1]];

  for (const spot of picks) {
    it(`drives itself into ${spot.kind} space ${spot.id} (${spot.label})`, () => {
      const car: CarBody = { ...CAR_START, v: 0, steer: 0 };
      const { t, assisted } = autoDrive(car, spot);
      expect(t).toBeLessThan(240);
      // It drives itself nearly all the way; the parking assist only eases it past a tight spot
      expect(assisted).toBeLessThan(t * 0.15);
      expect(Math.hypot(car.x - spot.x, car.y - spot.y)).toBeLessThan(0.5);
      expect(Math.abs(car.v)).toBeLessThan(1.5);
    }, 30000);
  }

  it('stops for something in the way', () => {
    const spot = lots[20];
    const car: CarBody = { ...CAR_START, v: 0, steer: 0 };
    const ap = new Autopilot(planDrive(m, car, spot)!, spot);
    // Under way, then something appears just ahead
    let i = 0;
    for (; i < 1200 && car.v < 2; i++) {
      const d = ap.control(car, 1 / 60, Infinity, free, road);
      if (d.place) Object.assign(car, d.place); else stepCar(car, d.throttle, d.steer, 1 / 60, free);
    }
    expect(car.v).toBeGreaterThanOrEqual(2);
    const x0 = car.x, y0 = car.y;
    for (let k = 0; k < 120; k++) {
      const d = ap.control(car, 1 / 60, Math.max(0, 1.2 - Math.hypot(car.x - x0, car.y - y0)), free, road);
      if (d.place) Object.assign(car, d.place); else stepCar(car, d.throttle, d.steer, 1 / 60, free);
    }
    expect(Math.abs(car.v)).toBeLessThan(0.05);
    expect(Math.hypot(car.x - x0, car.y - y0)).toBeLessThan(1.2);
  });
});

describe('driving feel', () => {
  it('turns no faster than grip allows at speed', () => {
    const car: CarBody = { x: 0, y: 0, angle: 0, v: CAR.maxV, steer: 1 };
    const a0 = car.angle;
    stepCar(car, 1, 1, 0.1, () => true);
    expect(Math.abs(car.angle - a0)).toBeLessThanOrEqual((CAR.grip / CAR.maxV) * 0.1 + 1e-9);
  });

  it('grazing a kerb slides along it instead of stopping dead', () => {
    // A street along y = 10..11 (two tiles wide), the car angled slightly into its edge
    const free2 = (x: number, y: number) => y >= 10 && y <= 11;
    const car: CarBody = { x: 5, y: 11.25, angle: 0.15, v: 6, steer: 0 };
    let bumps = 0;
    for (let i = 0; i < 60; i++) if (stepCar(car, 1, 0, 1 / 60, free2) === 'bump') bumps++;
    expect(bumps).toBe(0);
    expect(car.x).toBeGreaterThan(9);
  });
});
