// The outing under way (src/engine/outings.ts): watches the state as you move, and when you
// arrive with them it happens; when time runs out it is called off. The HUD's Cancel button
// sends 'outing:cancel'. Either way the route to the place is cleared.
import { ctx, bus, save } from '../core';
import { cancelOuting, outingTick } from '../engine/outings';
import { handleEvents } from './actions';
import { toast } from './dom';

function check() {
  const s = ctx.state;
  if (!s?.outing || s.ended) return;
  const r = outingTick(s);
  if (!r) return;
  toast(r.msg, r.ok ? 'ok' : 'warn');
  bus.emit('objective', null);
  handleEvents(r.events);
  save();
  bus.emit('outing');
  bus.emit('state');
}

bus.on('state', check);
bus.on('map', check);
bus.on('outing:cancel', () => {
  const s = ctx.state;
  if (!s?.outing) return;
  const r = cancelOuting(s, 'player');
  toast(r.msg, 'warn');
  bus.emit('objective', null);
  save();
  bus.emit('outing');
  bus.emit('state');
});
