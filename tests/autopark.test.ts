// Parking spaces on campus and auto-park: every space is drivable and reachable, you may leave the
// car in it, and auto-park only offers spaces you could drive to.
import { describe, expect, it } from 'vitest';
import { MAPS } from '../src/maps/index';
import { CAR_START } from '../src/maps/campus';
import { CAR, canPark, carPoints, drivable, spotUnder, spotsNear, stepCar, type CarBody } from '../src/game/motion';
import { planDrive, spotApproach } from '../src/game/autopark';

const m = MAPS.campus;
const free = drivable(m);
const spots = m.parking!;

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
  const start = { x: CAR_START.x, y: CAR_START.y };
  const byDist = spots.slice().sort((a, b) => Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y));

  it('can reach spaces all over campus from the starting lot', () => {
    const sample = byDist.filter((_, i) => i % 25 === 0);
    for (const spot of sample) {
      const pts = planDrive(m, start, spot);
      expect(pts, `route to ${spot.label}`).not.toBeNull();
      expect(pts![pts!.length - 1]).toEqual({ x: spot.x, y: spot.y });
    }
  }, 60000);

  it('the car lands in the space lined up, and you may leave it there', () => {
    for (const spot of byDist.filter((_, i) => i % 50 === 0)) {
      const car = { x: spot.x, y: spot.y, angle: spotApproach(spot).heading };
      expect(canPark(m, car)).toBe(true);
      expect(spotUnder(m, car)?.id).toBe(spot.id);
    }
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
