import { describe, it, expect } from 'vitest';
import { placeOf } from '../src/ui/places';
import { CLASSES } from '../src/data/classes';
import { ALL_INVITES } from '../src/data/agents';
import { MAPS } from '../src/maps/index';

describe('exact places for the Next banner', () => {
  it('every class has its own classroom inside its building', () => {
    for (const c of CLASSES) {
      const p = placeOf({ minute: 0, label: c.code, where: '', ref: { kind: 'class', id: c.id } })!;
      expect(p, c.id).toBeTruthy();
      expect(p.mapId.startsWith('in:'), `${c.id} is inside`).toBe(true);
      expect(p.where).toContain(`${c.code} classroom`);
      expect(p.where).toContain(c.building);
      expect(MAPS[p.mapId].interactables.some((i) => i.kind === 'class' && i.ref === c.id)).toBe(true);
    }
  });

  it('every invitation points at its spot, named by the room it is in', () => {
    for (const inv of ALL_INVITES) {
      const p = placeOf({ minute: 0, label: inv.label, where: '', ref: { kind: 'invite', id: inv.id } })!;
      expect(p, inv.id).toBeTruthy();
      expect(p.mapId).toBe(inv.mapId);
      expect({ x: p.x, y: p.y }).toEqual(MAPS[inv.mapId].spots[inv.spot]);
      expect(p.where).toContain(MAPS[inv.mapId].name);
    }
  });
});
