import type { GameMap } from '../engine/types';
import { TALLEY_MAPS } from './talley';
import { CAMPUS, CAR_START } from './campus';
import { TUCKER } from './tucker';
import { FOUNTAIN } from './fountain';
import { INTERIORS, buildInterior, interiorMapId } from './interior';

const built: Record<string, GameMap> = {};
for (const m of [CAMPUS, ...TALLEY_MAPS, TUCKER, FOUNTAIN]) built[m.id] = m;

/**
 * Every map by id. Building interiors (`in:<building>:<floor>`) are generated the first time they
 * are looked up, so the game loads quickly with well over a hundred buildings you can enter.
 */
export const MAPS: Record<string, GameMap> = new Proxy(built, {
  get(t, k) {
    if (typeof k === 'string' && !(k in t) && k.startsWith('in:')) {
      const m = buildInterior(k);
      if (m) t[k] = m;
    }
    return (t as Record<string | symbol, GameMap>)[k];
  },
});

/** Builds every interior now (tests, and anything that needs the full list). */
export function allInteriorIds(): string[] {
  return Object.values(INTERIORS).flatMap((d) => Array.from({ length: d.floors }, (_, f) => interiorMapId(d.id, f)));
}

/** Your room: where a new game starts and where you wake up each morning (beside your bed). */
export const HOME = { mapId: TUCKER.id, x: TUCKER.spawn.x, y: TUCKER.spawn.y };
export const START = { ...HOME, car: CAR_START };
