// Characters walking up to you. Watches the state as you move; when the engine says someone
// comes over (src/engine/approach.ts), opens the conversation with them speaking first. Never
// while a menu is open, at the wheel, or on the bus.
import { ctx, bus } from '../core';
import { AGENT_BY_ID } from '../data/agents';
import { markApproach, nextApproach } from '../engine/approach';
import { openDialogue } from './dialogue';
import { toast } from './dom';

let driving = false;
let riding = false;
let checkedAt = '';

bus.on('driving', (on: boolean) => { driving = on; });
bus.on('riding', (on: boolean) => { riding = on; });

function check() {
  const s = ctx.state;
  if (!s || ctx.modal || driving || riding || s.ended) return;
  // Once per tile and minute is plenty; 'state' fires often
  const key = `${s.mapId}:${s.x}:${s.y}:${s.day}:${s.minute}`;
  if (key === checkedAt) return;
  checkedAt = key;
  const ap = nextApproach(s);
  if (!ap) return;
  markApproach(s, ap);
  toast(`${AGENT_BY_ID[ap.id].name.split(' ')[0]} spots you and comes over.`);
  openDialogue(ap.id, ap);
}

bus.on('state', check);
bus.on('map', check);
