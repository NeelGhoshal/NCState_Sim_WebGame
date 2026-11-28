import type { GameMap } from '../engine/types';
import { TALLEY_MAPS } from './talley';
import { CAMPUS, CAR_START } from './campus';
import { TUCKER } from './tucker';
import { FOUNTAIN } from './fountain';

export const MAPS: Record<string, GameMap> = {};
for (const m of [CAMPUS, ...TALLEY_MAPS, TUCKER, FOUNTAIN]) MAPS[m.id] = m;

/** Your room: where a new game starts and where you wake up each morning (beside your bed). */
export const HOME = { mapId: TUCKER.id, x: TUCKER.spawn.x, y: TUCKER.spawn.y };
export const START = { ...HOME, car: CAR_START };
