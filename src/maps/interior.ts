// Building interiors, generated from each building's real OpenStreetMap footprint. What is real:
// the outline (shape and size, at about 2 m per tile), the number of floors (up to three are
// built), and where the entrance is (the side facing the nearest walkway). What is invented: the
// room layout, which OSM does not have for these buildings. It follows the building's type: a
// corridor spine with classrooms, offices and a study lounge; labs with bench islands; a library
// with stacks and study tables; dorm rooms and a lounge; a dining hall; a gym court; a shop.
//
// Interiors are built on first use (src/maps/index.ts), so loading the game stays fast. Each one
// is the same every time: the layout depends only on the building. Pure data: no DOM.
import { MapBuilder, inPoly, polyBounds } from '../engine/mapBuilder';
import type { BuildingStyle, GameMap, Ground, Interactable, LabelMeta, Obj, Pt } from '../engine/types';
import { CLASSES } from '../data/classes';

export type InteriorKind = 'academic' | 'lab' | 'library' | 'residence' | 'dining' | 'athletic' | 'shop' | 'union' | 'service';

export interface InteriorDef {
  /** Slug; floor maps are `in:<id>:<floor>`. */
  id: string;
  name: string;
  kind: InteriorKind;
  /** Footprint, flat [x0,y0,x1,y1,...] in campus tiles. */
  poly: number[];
  /** Floors built (1 to 3), and the building's real number of floors. */
  floors: number;
  levels: number;
  /** The door tile on the building's edge, and the walkable campus tile outside it. */
  door: Pt;
  out: Pt;
  /** A venue served inside (dining halls, some shops). */
  venue?: string;
}

/** Registered by src/maps/campus.ts as it places each building's entrance. */
export const INTERIORS: Record<string, InteriorDef> = {};
export const interiorMapId = (id: string, floor: number) => `in:${id}:${floor}`;

export function interiorKind(name: string, style: BuildingStyle): InteriorKind | null {
  if (style === 'parking' || style === 'closed' || style === 'landmark' || style === 'offcampus') return null;
  if (/library/i.test(name)) return 'library';
  if (style === 'residence') return 'residence';
  if (style === 'dining') return 'dining';
  if (style === 'athletic') return /deck|parking/i.test(name) ? null : 'athletic';
  if (style === 'shop') return 'shop';
  if (style === 'union') return 'union';
  if (style === 'service') return 'service';
  if (/laborator|\blabs?\b|science|engineering|research/i.test(name)) return 'lab';
  return 'academic';
}

// ------------------------------------------------------------ geometry

/**
 * The footprint's own orientation: the rotation (within ±45°) that fits it in the smallest
 * rectangle. Interiors are laid out square to the building, the way floor plans are drawn, so a
 * building set at an angle to the street grid gets straight corridors. Near-square-on buildings
 * are left as they are.
 */
function principalAngle(poly: number[]): number {
  let best = 0, bestArea = Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    const j = (i + 2) % poly.length;
    let a = Math.atan2(poly[j + 1] - poly[i + 1], poly[j] - poly[i]);
    a = ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
    if (a > Math.PI / 4) a -= Math.PI / 2;
    const c = Math.cos(-a), sn = Math.sin(-a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < poly.length; k += 2) {
      const x = poly[k] * c - poly[k + 1] * sn, y = poly[k] * sn + poly[k + 1] * c;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const area = (x1 - x0) * (y1 - y0);
    if (area < bestArea - 1e-6) { bestArea = area; best = a; }
  }
  return Math.abs(best) < 0.14 ? 0 : best;
}

interface Frame { s: number; cos: number; sin: number; rx0: number; ry0: number; w: number; h: number; poly: number[] }

/** Campus tiles to interior tiles: rotate square to the building, then scale to about 2 m a tile. */
function frameOf(poly: number[]): Frame {
  const a = principalAngle(poly), cos = Math.cos(-a), sin = Math.sin(-a);
  const rot: number[] = [];
  for (let k = 0; k < poly.length; k += 2) rot.push(poly[k] * cos - poly[k + 1] * sin, poly[k] * sin + poly[k + 1] * cos);
  const b = polyBounds(rot);
  const big = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const s = Math.min(4, Math.max(2.5 * Math.min(1, 96 / (big * 2.5)), 26 / big));
  const local = rot.map((v, i) => (i % 2 === 0 ? (v - b.x0) * s + 1 : (v - b.y0) * s + 1));
  return { s, cos, sin, rx0: b.x0, ry0: b.y0, w: Math.ceil((b.x1 - b.x0) * s) + 2, h: Math.ceil((b.y1 - b.y0) * s) + 2, poly: local };
}

function toLocal(f: Frame, x: number, y: number) {
  return { x: (x * f.cos - y * f.sin - f.rx0) * f.s + 1, y: (x * f.sin + y * f.cos - f.ry0) * f.s + 1 };
}

const insideOf = (f: Frame, x: number, y: number) => x >= 0 && y >= 0 && x < f.w && y < f.h && inPoly(x + 0.5, y + 0.5, f.poly);

/**
 * Where the entrance is inside: the wall tile nearest the campus door, the nearest tile well
 * inside it (where you arrive), and the tiles between them. Cheap, so campus can place its portal
 * without building the interior.
 */
export function interiorEntrance(def: Pick<InteriorDef, 'poly' | 'door'>): { door: Pt; spawn: Pt; path: Pt[] } {
  const f = frameOf(def.poly);
  const P = toLocal(f, def.door.x + 0.5, def.door.y + 0.5);
  const edge = (x: number, y: number) => {
    if (!insideOf(f, x, y)) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!insideOf(f, x + dx, y + dy)) return true;
    return false;
  };
  const deep = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!insideOf(f, x + dx, y + dy)) return false;
    return true;
  };
  // The wall tile nearest the door, preferring one with a deep tile straight behind it
  let door: Pt | null = null, bd = Infinity;
  const px = Math.floor(P.x), py = Math.floor(P.y);
  for (let r = 0; r <= 10 && !door; r++) {
    for (let y = py - r; y <= py + r; y++) for (let x = px - r; x <= px + r; x++) {
      if (Math.max(Math.abs(x - px), Math.abs(y - py)) !== r || !edge(x, y)) continue;
      const straight = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => deep(x + dx, y + dy));
      const d = Math.hypot(x + 0.5 - P.x, y + 0.5 - P.y) + (straight ? 0 : 2);
      if (d < bd) { bd = d; door = { x, y }; }
    }
  }
  if (!door) {
    // Odd footprint: any wall tile
    for (let y = 0; y < f.h && !door; y++) for (let x = 0; x < f.w; x++) if (edge(x, y)) { door = { x, y }; break; }
  }
  door ??= { x: Math.floor(f.w / 2), y: Math.floor(f.h / 2) };
  // Walk in to the nearest deep tile
  const W = f.w, prev = new Map<number, number>(), start = door.y * W + door.x;
  const q = [start];
  prev.set(start, -1);
  for (let i = 0; i < q.length && i < 4000; i++) {
    const x = q[i] % W, y = (q[i] - x) / W;
    if (q[i] !== start && deep(x, y)) {
      const path: Pt[] = [];
      for (let k = prev.get(q[i])!; k !== start && k >= 0; k = prev.get(k)!) path.unshift({ x: k % W, y: Math.floor(k / W) });
      return { door, spawn: { x, y }, path };
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = ny * W + nx;
      if (!prev.has(k) && insideOf(f, nx, ny)) { prev.set(k, q[i]); q.push(k); }
    }
  }
  const any = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ x: door!.x + dx, y: door!.y + dy })).find((p) => insideOf(f, p.x, p.y)) ?? door;
  return { door, spawn: any, path: [] };
}

// ------------------------------------------------------------ building a floor

type Cell = { g: Ground; o: Obj | null };

const FLOOR: Record<InteriorKind, Ground> = {
  academic: 'tile', lab: 'tile', library: 'carpet', residence: 'carpet', dining: 'tile', athletic: 'wood', shop: 'wood', union: 'tile', service: 'floor',
};

function hash(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

export function buildInterior(mapId: string): GameMap | null {
  const m = /^in:(.+):(\d+)$/.exec(mapId);
  if (!m) return null;
  const def = INTERIORS[m[1]];
  const floor = Number(m[2]);
  if (!def || floor < 0 || floor >= def.floors) return null;
  return new FloorPlan(def, floor).build(mapId);
}

class FloorPlan {
  f: Frame;
  /** Working grid; laid out with the spine along x, transposed at the end for tall buildings. */
  W: number; H: number;
  cells: Cell[];
  inside: Uint8Array;
  corridor: Uint8Array;
  tall: boolean;
  interact: Omit<Interactable, 'id'>[] = [];
  labels: LabelMeta[] = [];
  crowd: Pt[] = [];
  spots: Record<string, Pt> = {};
  portals: { x: number; y: number; toMap: string; tx: number; ty: number }[] = [];
  entrance: { door: Pt; spawn: Pt; path: Pt[] } | null = null;
  /** The ground floor's way in, on every floor, so the stairs keep clear of it. */
  front: Pt;
  /** The hall from the front to the spine: the same on every floor, so the stairs line up. */
  hall: { door: Pt; spawn: Pt; path: Pt[] };
  spine = { y: 0, x0: 0, x1: 0 };
  stairs: { up?: Pt; down?: Pt } = {};
  roomNo = 0;

  constructor(public def: InteriorDef, public floor: number) {
    this.f = frameOf(def.poly);
    this.tall = this.f.h > this.f.w * 1.15;
    this.W = this.tall ? this.f.h : this.f.w;
    this.H = this.tall ? this.f.w : this.f.h;
    this.cells = Array.from({ length: this.W * this.H }, () => ({ g: 'void' as Ground, o: null }));
    this.inside = new Uint8Array(this.W * this.H);
    this.corridor = new Uint8Array(this.W * this.H);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const [fx, fy] = this.tall ? [y, x] : [x, y];
      if (insideOf(this.f, fx, fy)) this.inside[y * this.W + x] = 1;
    }
    const e = interiorEntrance(def);
    this.front = this.local(e.spawn);
    this.hall = { door: this.local(e.door), spawn: this.local(e.spawn), path: e.path.map((p) => this.local(p)) };
    if (floor === 0) this.entrance = this.hall;
  }

  /** Frame coordinates to working coordinates (and back: the same swap). */
  local(p: Pt): Pt { return this.tall ? { x: p.y, y: p.x } : { x: p.x, y: p.y }; }
  in(x: number, y: number) { return x >= 0 && y >= 0 && x < this.W && y < this.H && this.inside[y * this.W + x] === 1; }
  at(x: number, y: number) { return this.cells[y * this.W + x]; }
  set(x: number, y: number, g: Ground, o: Obj | null = null) { const c = this.at(x, y); c.g = g; c.o = o; }
  isWall(x: number, y: number) { return this.in(x, y) && this.at(x, y).g === 'wall'; }
  isFloor(x: number, y: number) { return this.in(x, y) && this.at(x, y).g !== 'wall' && this.at(x, y).g !== 'void'; }

  build(mapId: string): GameMap {
    const d = this.def, kind = d.kind;
    // Shell: floor inside, a wall all round
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (!this.in(x, y)) continue;
      let edge = false;
      for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) if (!this.in(x + dx, y + dy)) { edge = true; break; }
      this.set(x, y, edge ? 'wall' : FLOOR[kind]);
    }
    this.layCorridors();
    this.carveEntrance();
    this.wingCorridors();
    this.placeStairs();
    const open = kind === 'dining' || kind === 'athletic' || kind === 'shop' || kind === 'library';
    if (!open) this.partition();
    this.connect();
    this.furnish(open);
    this.connect();
    this.makeSafe();
    this.ensureStudySpot();
    return this.emit(mapId);
  }

  // ---------------------------------------------------------- corridors

  layCorridors() {
    // The spine: three tiles wide along the long axis, through the middle of the floor
    let sy = 0, n = 0, x0 = this.W, x1 = 0;
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) if (this.isFloor(x, y)) { sy += y; n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    const cy = Math.round(sy / Math.max(1, n));
    this.spine = { y: cy, x0, x1 };
    const mark = (x: number, y: number) => {
      if (!this.isFloor(x, y)) return;
      this.corridor[y * this.W + x] = 1;
      this.set(x, y, this.def.kind === 'athletic' ? 'tile' : 'floor');
    };
    for (let x = x0; x <= x1; x++) for (let y = cy - 1; y <= cy + 1; y++) mark(x, y);
    // Cross corridors every 22 tiles or so, out from the middle, on floors deep enough to need them
    const depth = this.H;
    if (depth >= 22) {
      const mid = Math.round((x0 + x1) / 2);
      for (let k = -3; k <= 3; k++) {
        const cx = mid + k * 22;
        if (cx < x0 + 6 || cx > x1 - 6) continue;
        for (let y = 0; y < this.H; y++) for (let x = cx - 1; x <= cx + 1; x++) mark(x, y);
      }
    }
  }

  /**
   * Halls down the middle of each wing: an L, T or cross-shaped building gets a corridor along
   * every arm, joined to the main one, instead of rooms that open into one another. The middle of
   * a wing is where the distance to its outer walls peaks across it.
   */
  wingCorridors() {
    const W = this.W, H = this.H, n = W * H;
    const bfs = (seed: (i: number) => boolean, pass: (i: number) => boolean) => {
      const d = new Int32Array(n).fill(-1), q: number[] = [];
      for (let i = 0; i < n; i++) if (seed(i)) { d[i] = 0; q.push(i); }
      for (let k = 0; k < q.length; k++) {
        const x = q[k] % W, y = (q[k] - x) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy, j = ny * W + nx;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || d[j] >= 0 || !pass(j)) continue;
          d[j] = d[q[k]] + 1; q.push(j);
        }
      }
      return d;
    };
    const floorAt = (i: number) => this.isFloor(i % W, Math.floor(i / W));
    const wall = bfs((i) => !floorAt(i), () => true);
    const fromHall = bfs((i) => this.corridor[i] === 1, floorAt);
    const dAt = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : wall[y * W + x]);
    const mid: number[] = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x, d = wall[i];
      if (!floorAt(i) || d < 3 || fromHall[i] <= 6) continue;
      const ridgeX = d >= dAt(x - 1, y) && d >= dAt(x + 1, y);
      const ridgeY = d >= dAt(x, y - 1) && d >= dAt(x, y + 1);
      if (ridgeX || ridgeY) mid.push(i);
    }
    if (!mid.length) return;
    // Three tiles wide down a wide wing, one down a narrow one, so rooms still fit either side
    const mark = (i: number) => {
      const x = i % W, y = (i - x) / W, r = wall[i] >= 5 ? 1 : 0;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > r || !this.isFloor(x + dx, y + dy)) continue;
        this.corridor[(y + dy) * W + x + dx] = 1;
        this.set(x + dx, y + dy, this.def.kind === 'athletic' ? 'tile' : 'floor');
      }
    };
    for (const i of mid) mark(i);
    // Join each new stretch to the halls already there, by the shortest way across the floor
    for (let guard = 0; guard < 40; guard++) {
      const linked = bfs((i) => this.corridor[i] === 1 && fromHall[i] === 0, (j) => this.corridor[j] === 1);
      const loose = mid.find((i) => linked[i] < 0);
      if (loose === undefined) return;
      const prev = new Int32Array(n).fill(-1), q = [loose];
      prev[loose] = loose;
      let hit = -1;
      for (let k = 0; k < q.length && hit < 0; k++) {
        const x = q[k] % W, y = (q[k] - x) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy, j = ny * W + nx;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || prev[j] >= 0 || !floorAt(j)) continue;
          prev[j] = q[k];
          if (linked[j] >= 0) { hit = j; break; }
          q.push(j);
        }
      }
      if (hit < 0) return;
      for (let k = hit; k !== loose; k = prev[k]) mark(k);
      // The stretch is joined now; count it as part of the halls
      for (const i of mid) if (this.corridor[i]) fromHall[i] = 0;
      for (let i = 0; i < n; i++) if (this.corridor[i]) fromHall[i] = 0;
    }
  }

  /** A straight hall from the front door to the spine. */
  carveEntrance() {
    const { door, spawn } = this.hall;
    // The front door on the ground floor; a window-side end of the hall above it
    if (this.entrance) this.set(door.x, door.y, 'door');
    // From the door to where you arrive (a short vestibule)
    for (const p of this.hall.path) {
      this.set(p.x, p.y, 'floor');
      this.corridor[p.y * this.W + p.x] = 1;
    }
    let x = spawn.x, y = spawn.y;
    const dy = Math.sign(this.spine.y - y) || 1;
    for (let k = 0; k < this.H && !this.corridor[y * this.W + x]; k++) {
      for (let w = -1; w <= 1; w++) {
        if (this.isFloor(x + w, y) || (this.isWall(x + w, y) && this.in(x + w - 1, y) && this.in(x + w + 1, y) && this.in(x + w, y - 1) && this.in(x + w, y + 1))) {
          this.set(x + w, y, 'floor');
          this.corridor[y * this.W + x + w] = 1;
        }
      }
      if (y === this.spine.y) break;
      y += dy;
      if (!this.in(x, y)) break;
    }
    this.set(spawn.x, spawn.y, 'floor');
    this.corridor[spawn.y * this.W + spawn.x] = 1;
  }

  /**
   * Stairs on the corridor, one flight up and one down, in the same place on every floor (the
   * corridors are the same on every floor). Each flight is two tiles with corridor in front of it.
   */
  placeStairs() {
    if (this.def.floors < 2) return;
    // Corridor first; failing that, any open floor (a hall, a court)
    const open = (x: number, y: number, corridorOnly: boolean) => x >= 0 && y >= 0 && x < this.W && y < this.H && this.isFloor(x, y)
      && (!corridorOnly || this.corridor[y * this.W + x] === 1) && !this.at(x, y).g.startsWith('stairs') && this.at(x, y).g !== 'door';
    const clear = (x: number, y: number, gap: number) => Math.abs(x - this.front.x) + Math.abs(y - this.front.y) > gap;
    // Search outward from the middle of the spine, along its top row first, then anywhere
    const mid = Math.round((this.spine.x0 + this.spine.x1) / 2);
    const cands: Pt[] = [];
    for (let off = 0; off < this.W; off++) for (const x of off ? [mid + off, mid - off] : [mid]) cands.push({ x, y: this.spine.y - 1 });
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) cands.push({ x, y });
    let up: Pt | null = null, down: Pt | null = null;
    for (const [corridorOnly, gap] of [[true, 3], [false, 3], [false, 1]] as const) {
      const fits = (x: number, y: number) => open(x, y, corridorOnly) && open(x + 1, y, corridorOnly) && open(x, y + 1, corridorOnly) && open(x + 1, y + 1, corridorOnly)
        && clear(x, y, gap) && clear(x + 1, y, gap) && clear(x, y + 1, gap) && clear(x + 1, y + 1, gap);
      up = null; down = null;
      for (const c of cands) {
        if (!fits(c.x, c.y)) continue;
        if (!up) { up = c; continue; }
        if (Math.abs(c.y - up.y) > 1 || Math.abs(c.x - up.x) >= 4) { down = c; break; }
      }
      if (up && down) break;
    }
    if (!up || !down) return;
    // Keep the flights and the tile in front of each out of the rooms that get partitioned
    for (const c of [up, down]) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) this.corridor[(c.y + dy) * this.W + c.x + dx] = 1;
    if (this.floor < this.def.floors - 1) { this.stairs.up = up; this.set(up.x, up.y, 'stairsUp'); this.set(up.x + 1, up.y, 'stairsUp'); }
    if (this.floor > 0) { this.stairs.down = down; this.set(down.x, down.y, 'stairsDown'); this.set(down.x + 1, down.y, 'stairsDown'); }
  }

  // ---------------------------------------------------------- rooms

  /** Walls between the halls and the rooms, and between rooms, at a width that fits the building. */
  partition() {
    const kind = this.def.kind;
    const RW = kind === 'residence' ? 6 : kind === 'service' ? 7 : kind === 'lab' ? 12 : 10;
    const RD = kind === 'residence' ? 7 : 11;
    const free = (x: number, y: number) => this.isFloor(x, y) && !this.corridor[y * this.W + x] && this.at(x, y).g !== 'door';
    // Hall walls: any room tile touching a corridor (4-way) becomes wall
    const hallWall: Pt[] = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (!free(x, y)) continue;
      if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => this.corridor[(y + dy) * this.W + x + dx])) hallWall.push({ x, y });
    }
    for (const p of hallWall) this.set(p.x, p.y, 'wall');
    // Between rooms: every RW tiles along the spine, and every RD tiles away from it
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (!free(x, y)) continue;
      const along = (x - this.spine.x0) % RW === 0;
      const away = Math.abs(y - this.spine.y) > 2 && (Math.abs(y - this.spine.y) - 2) % RD === 0;
      if (along || away) this.set(x, y, 'wall');
    }
  }

  /** Every floor tile reachable from the way in: a door through a wall wherever a room is shut off. */
  /** Where you first stand on this floor: the front door, or the foot of the stairs you came up. */
  startTile(): Pt | null {
    return this.entrance?.spawn ?? this.arrival(this.stairs.down) ?? this.arrival(this.stairs.up) ?? this.firstCorridor();
  }

  connect() {
    const start = this.startTile();
    if (!start) return;
    for (let guard = 0; guard < 400; guard++) {
      const reach = this.reach(start);
      // A wall tile with reachable floor on one side and unreachable floor on the other
      let best: Pt | null = null, bestScore = -1;
      for (let y = 1; y < this.H - 1; y++) for (let x = 1; x < this.W - 1; x++) {
        if (!this.isWall(x, y)) continue;
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
          const a = (y - dy) * this.W + (x - dx), b = (y + dy) * this.W + (x + dx);
          const fa = this.isFloor(x - dx, y - dy), fb = this.isFloor(x + dx, y + dy);
          if (!fa || !fb || reach[a] === reach[b]) continue;
          // Prefer doors onto a corridor, near the middle of a wall run
          const score = (this.corridor[a] || this.corridor[b] ? 10 : 0) + hash(this.def.id, this.floor, x, y);
          if (score > bestScore) { bestScore = score; best = { x, y }; }
        }
      }
      if (!best) {
        // Shut off by a thick wall: knock through the shortest way (the outer wall only if nothing else works)
        if (!this.tunnel(reach, false) && !this.tunnel(reach, true)) return;
        continue;
      }
      this.set(best.x, best.y, 'door');
    }
  }

  firstCorridor(): Pt | null {
    for (let i = 0; i < this.corridor.length; i++) if (this.corridor[i] && this.isFloor(i % this.W, Math.floor(i / this.W))) return { x: i % this.W, y: Math.floor(i / this.W) };
    return null;
  }

  reach(start: Pt): Uint8Array {
    const r = new Uint8Array(this.W * this.H);
    const walk = (x: number, y: number) => this.isFloor(x, y) && !solidObj(this.at(x, y).o);
    if (!walk(start.x, start.y)) return r;
    const q = [start.y * this.W + start.x];
    r[q[0]] = 1;
    for (let i = 0; i < q.length; i++) {
      const x = q[i] % this.W, y = (q[i] - x) / this.W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k = (y + dy) * this.W + x + dx;
        if (!r[k] && walk(x + dx, y + dy)) { r[k] = 1; q.push(k); }
      }
    }
    return r;
  }

  /** From an unreachable floor tile, open the shortest path through walls to reachable floor. */
  tunnel(reach: Uint8Array, outer: boolean): boolean {
    let from = -1;
    for (let i = 0; i < reach.length; i++) {
      const x = i % this.W, y = (i - x) / this.W;
      if (!reach[i] && this.isFloor(x, y) && !solidObj(this.at(x, y).o)) { from = i; break; }
    }
    if (from < 0) return false;
    const prev = new Int32Array(this.W * this.H).fill(-1);
    const q = [from];
    prev[from] = from;
    for (let i = 0; i < q.length; i++) {
      const x = q[i] % this.W, y = (q[i] - x) / this.W;
      if (reach[q[i]]) {
        for (let k = q[i]; k !== from; k = prev[k]) { const kx = k % this.W, ky = (k - kx) / this.W; if (this.isWall(kx, ky)) this.set(kx, ky, 'door'); else this.at(kx, ky).o = null; }
        return true;
      }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, k = ny * this.W + nx;
        if (!this.in(nx, ny) || prev[k] >= 0) continue;
        // Never through the outer wall
        if (!outer && this.isWall(nx, ny) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ex, ey]) => !this.in(nx + ex, ny + ey))) continue;
        prev[k] = q[i];
        q.push(k);
      }
    }
    return false;
  }

  // ---------------------------------------------------------- furniture

  /** Rooms: 4-connected floor regions off the corridors. */
  rooms(): Pt[][] {
    const seen = new Uint8Array(this.W * this.H), out: Pt[][] = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const k = y * this.W + x;
      if (seen[k] || this.corridor[k] || !this.isFloor(x, y) || this.at(x, y).g === 'door' || this.at(x, y).g.startsWith('stairs')) continue;
      const room: Pt[] = [], q = [k];
      seen[k] = 1;
      for (let i = 0; i < q.length; i++) {
        const qx = q[i] % this.W, qy = (q[i] - qx) / this.W;
        room.push({ x: qx, y: qy });
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nk = (qy + dy) * this.W + qx + dx;
          if (seen[nk] || this.corridor[nk] || !this.isFloor(qx + dx, qy + dy)) continue;
          const g = this.at(qx + dx, qy + dy).g;
          if (g === 'door' || g.startsWith('stairs')) continue;
          seen[nk] = 1; q.push(nk);
        }
      }
      out.push(room);
    }
    return out;
  }

  furnish(open: boolean) {
    const d = this.def, kind = d.kind;
    const rooms = this.rooms().sort((a, b) => b.length - a.length);
    if (open) {
      for (const r of rooms) {
        if (kind === 'library') this.library(r);
        else if (kind === 'athletic') this.court(r);
        else this.diningRoom(r);
      }
    } else {
      // Pick what each room is: one lounge per floor (the biggest room on the ground floor is by the door)
      const near = (r: Pt[]) => this.entrance ? Math.min(...r.map((p) => Math.abs(p.x - this.entrance!.spawn.x) + Math.abs(p.y - this.entrance!.spawn.y))) : 0;
      const lounge = rooms.filter((r) => r.length >= 24).sort((a, b) => near(a) - near(b) || b.length - a.length)[0];
      let classes = CLASSES.filter((c) => c.building === d.name);
      for (const r of rooms) {
        if (r.length < 6) continue;
        if (r === lounge) { this.lounge(r, kind === 'residence' ? 'Lounge' : 'Study lounge'); continue; }
        if (kind === 'residence') { this.dorm(r); continue; }
        // The player's classes meet on the ground floor, in its biggest rooms, even where those are small
        const cls = this.floor === 0 && classes.length && r.length >= 12 && kind !== 'service' ? classes[0] : null;
        if (cls) { classes = classes.slice(1); this.classroom(r, cls.id, `${cls.code} classroom`); continue; }
        if (kind === 'service' || r.length < 30) { this.office(r); continue; }
        if (kind === 'lab' && hash(d.id, this.floor, r[0].x, r[0].y) < 0.6) { this.lab(r); continue; }
        this.classroom(r);
      }
    }
    // Plants at the ends of the spine
    for (const x of [this.spine.x0 + 1, this.spine.x1 - 1]) for (const y of [this.spine.y - 1, this.spine.y + 1]) {
      if (this.corridor[y * this.W + x] && this.at(x, y).g === 'floor' && !this.nearDoor(x, y)) this.at(x, y).o = 'plant';
    }
  }

  box(r: Pt[]) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of r) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }

  /** Next to a door, stairs, or the way in: keep clear. */
  nearDoor(x: number, y: number) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!this.in(x + dx, y + dy)) continue;
      const g = this.at(x + dx, y + dy).g;
      if (g === 'door' || g.startsWith('stairs')) return true;
    }
    return !!this.entrance && Math.abs(x - this.entrance.spawn.x) + Math.abs(y - this.entrance.spawn.y) <= 1;
  }

  /** A room tile with room tiles on all four sides (not against a wall), clear of doors. */
  inner(set: Set<number>, x: number, y: number) {
    return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => set.has((y + dy) * this.W + x + dx)) && !this.nearDoor(x, y);
  }

  label(r: Pt[], text: string, kind: LabelMeta['kind'] = 'note') {
    const b = this.box(r);
    this.labels.push({ x: b.cx, y: b.y0 + 0.2, text, kind });
  }

  nextRoom() { return `${this.floor + 1}${String(++this.roomNo).padStart(2, '0')}`; }

  classroom(r: Pt[], classId?: string, title?: string) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    for (const p of r) this.set(p.x, p.y, 'floor');
    // Rows of desks with an aisle down the middle; the front row is left clear for the lecturer
    let n = 0;
    for (const p of r) {
      const lx = p.x - b.x0, ly = p.y - b.y0;
      if (ly < 2 || lx % 2 === 0 || ly % 2 === 1 || Math.abs(p.x - Math.round(b.cx)) < 1) continue;
      if (!this.inner(set, p.x, p.y)) continue;
      this.at(p.x, p.y).o = 'desk'; n++;
      if (n % 3 === 0 && set.has((p.y + 1) * this.W + p.x)) this.crowd.push({ x: p.x, y: p.y + 1 });
    }
    const front = r.find((p) => p.y === b.y0 + 1 && p.x === Math.round(b.cx));
    if (front && this.inner(set, front.x, front.y)) this.at(front.x, front.y).o = 'counter';
    const label = title ?? `Classroom ${this.nextRoom()}`;
    this.label(r, label);
    if (classId) this.interact.push({ kind: 'class', x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1, label, ref: classId });
  }

  lab(r: Pt[]) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    for (const p of r) this.set(p.x, p.y, 'tile');
    for (const p of r) {
      const lx = p.x - b.x0, ly = p.y - b.y0;
      if (ly % 3 !== 1 || lx % 5 === 0 || lx % 5 === 4) continue;
      if (this.inner(set, p.x, p.y)) this.at(p.x, p.y).o = 'counter';
    }
    this.label(r, `Lab ${this.nextRoom()}`);
  }

  office(r: Pt[]) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    for (const p of r) this.set(p.x, p.y, 'carpet');
    const spot = r.find((p) => p.y === b.y0 + 1 && Math.abs(p.x - b.cx) < 1) ?? r[0];
    if (this.inner(set, spot.x, spot.y)) this.at(spot.x, spot.y).o = 'desk';
    const corner = r.find((p) => p.y === b.y0 + 1 && p.x === b.x0 + 1);
    if (corner && corner !== spot && this.inner(set, corner.x, corner.y)) this.at(corner.x, corner.y).o = 'plant';
    if (r.length >= 12) this.label(r, `${this.nextRoom()}`);
  }

  dorm(r: Pt[]) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    for (const p of r) this.set(p.x, p.y, 'carpet');
    // A bed in the corner furthest from the hall, a desk in the other
    const far = b.y0 < this.spine.y ? b.y0 + 1 : b.y1 - 1;
    const bed = r.find((p) => p.y === far && p.x === b.x0 + 1), desk = r.find((p) => p.y === far && p.x === b.x1 - 1);
    if (bed && this.inner(set, bed.x, bed.y)) this.at(bed.x, bed.y).o = 'bed';
    if (desk && desk !== bed && this.inner(set, desk.x, desk.y)) this.at(desk.x, desk.y).o = 'desk';
    if (r.length >= 14) this.label(r, `Room ${this.nextRoom()}`);
  }

  /** Tables with chairs either side; every table is a place to study. */
  tables(r: Pt[], ref: 'table' | 'library', label: string) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    for (const p of r) {
      const lx = p.x - b.x0, ly = p.y - b.y0;
      if (lx % 4 !== 1 || ly % 4 !== 2) continue;
      const cells = [[0, 0], [1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
      if (!cells.every(([dx, dy]) => this.inner(set, p.x + dx, p.y + dy))) continue;
      this.at(p.x, p.y).o = 'table'; this.at(p.x + 1, p.y).o = 'table';
      this.at(p.x, p.y - 1).o = 'chair'; this.at(p.x + 1, p.y - 1).o = 'chair';
      this.at(p.x, p.y + 1).o = 'chair'; this.at(p.x + 1, p.y + 1).o = 'chair';
      this.interact.push({ kind: 'study', x: p.x, y: p.y, w: 2, h: 1, label, ref });
      this.crowd.push({ x: p.x, y: p.y - 1 }, { x: p.x + 1, y: p.y + 1 });
    }
  }

  lounge(r: Pt[], name: string) {
    for (const p of r) this.set(p.x, p.y, 'carpet');
    this.tables(r, 'table', 'Study table');
    this.label(r, name, 'zone');
  }

  library(r: Pt[]) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    for (const p of r) this.set(p.x, p.y, 'carpet');
    // Stacks in the half away from the way in; reading tables in the other half
    const stacksLeft = this.entrance ? this.entrance.spawn.x > b.cx : this.floor % 2 === 0;
    const half = r.filter((p) => (p.x < b.cx) === stacksLeft);
    for (const p of half) {
      const lx = p.x - b.x0, ly = p.y - b.y0;
      if (ly % 3 !== 1 || lx % 9 === 0 || Math.abs(p.y - this.spine.y) <= 1) continue;
      if (this.inner(set, p.x, p.y)) this.at(p.x, p.y).o = 'shelf';
    }
    this.tables(r.filter((p) => (p.x < b.cx) !== stacksLeft), 'library', 'Library study table');
    this.labels.push({ x: (stacksLeft ? b.x0 + b.cx : b.cx + b.x1) / 2, y: b.y0 + 0.2, text: 'Stacks', kind: 'note' });
    this.labels.push({ x: (stacksLeft ? b.cx + b.x1 : b.x0 + b.cx) / 2, y: b.y0 + 0.2, text: 'Reading room', kind: 'zone' });
  }

  court(r: Pt[]) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    // Bleachers along the long sides, the court in between
    for (const p of r) {
      const edge = p.y <= b.y0 + 2 || p.y >= b.y1 - 2;
      this.set(p.x, p.y, edge ? 'floor' : 'wood');
      if (edge && (p.y === b.y0 + 1 || p.y === b.y1 - 1) && this.inner(set, p.x, p.y)) this.at(p.x, p.y).o = p.y < b.cy ? 'seatS' : 'seatN';
      if (edge && p.x % 5 === 0 && (p.y === b.y0 + 1 || p.y === b.y1 - 1)) this.crowd.push(p);
    }
    this.label(r, this.def.kind === 'athletic' && /coliseum/i.test(this.def.name) ? 'Arena floor' : 'Court', 'zone');
  }

  diningRoom(r: Pt[]) {
    const set = new Set(r.map((p) => p.y * this.W + p.x)), b = this.box(r);
    for (const p of r) this.set(p.x, p.y, 'tile');
    // A serving counter along the wall furthest from the way in
    const backTop = this.entrance ? this.entrance.spawn.y > b.cy : true;
    const cy = backTop ? b.y0 + 1 : b.y1 - 1;
    const run = r.filter((p) => p.y === cy && this.inner(set, p.x, p.y) && Math.abs(p.x - b.cx) <= Math.min(8, (b.x1 - b.x0) / 3));
    for (const p of run) this.at(p.x, p.y).o = 'counter';
    if (run.length && this.def.venue && this.floor === 0) {
      const x0 = Math.min(...run.map((p) => p.x)), x1 = Math.max(...run.map((p) => p.x));
      this.interact.push({ kind: 'venue', x: x0, y: cy, w: x1 - x0 + 1, h: 1, label: this.def.name, ref: this.def.venue });
    }
    this.tables(r.filter((p) => Math.abs(p.y - cy) > 2), 'table', 'Table');
    this.label(r, this.def.kind === 'shop' ? this.def.name : 'Dining room', 'zone');
  }

  // ---------------------------------------------------------- safety and output

  /** Anything walkable that cannot be reached loses its furniture; interactables need a reachable side. */
  makeSafe() {
    const start = this.startTile();
    if (!start) return;
    let reach = this.reach(start);
    // Furniture is never walked on; it only goes if nothing walkable is beside it (a sealed-off room)
    const besideReach = (x: number, y: number) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (this.in(x + dx, y + dy) && reach[(y + dy) * this.W + x + dx]) return true;
      return false;
    };
    let cleared = false;
    for (let i = 0; i < reach.length; i++) {
      const x = i % this.W, y = (i - x) / this.W;
      if (!reach[i] && this.isFloor(x, y) && solidObj(this.at(x, y).o) && !besideReach(x, y)) { this.at(x, y).o = null; cleared = true; }
    }
    if (cleared) reach = this.reach(start);
    const ok = (it: { x: number; y: number; w: number; h: number }) => {
      for (let y = it.y - 1; y <= it.y + it.h; y++) for (let x = it.x - 1; x <= it.x + it.w; x++) if (this.in(x, y) && reach[y * this.W + x]) return true;
      return false;
    };
    this.interact = this.interact.filter(ok);
    this.crowd = this.crowd.filter((p) => reach[p.y * this.W + p.x]);
    this.reachable = reach;
  }
  reachable: Uint8Array | null = null;

  /** Every floor has somewhere to study: a table if it has one, else a desk at the side of a hall. */
  ensureStudySpot() {
    if (this.interact.some((i) => i.kind === 'study') || !this.reachable) return;
    const reach = this.reachable;
    const libraryish = this.def.kind === 'library' ? 'library' : 'table';
    // A desk or table already there, beside reachable floor
    for (let y = 1; y < this.H - 1; y++) for (let x = 1; x < this.W - 1; x++) {
      const o = this.at(x, y).o;
      if ((o === 'desk' || o === 'table') && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => reach[(y + dy) * this.W + x + dx])) {
        this.interact.push({ kind: 'study', x, y, w: 1, h: 1, label: 'Study desk', ref: libraryish });
        return;
      }
    }
    // Otherwise put one against a wall, where it blocks nothing: a reachable floor tile with a wall on
    // one side and open, reachable floor on the other three
    for (let y = 1; y < this.H - 1; y++) for (let x = 1; x < this.W - 1; x++) {
      if (!reach[y * this.W + x] || this.at(x, y).o || this.nearDoor(x, y) || this.at(x, y).g !== 'floor' && this.at(x, y).g !== 'carpet' && this.at(x, y).g !== 'tile' && this.at(x, y).g !== 'wood') continue;
      const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ wall: this.isWall(x + dx, y + dy), open: reach[(y + dy) * this.W + x + dx] === 1 }));
      if (sides.filter((q) => q.wall).length !== 1 || sides.filter((q) => q.open).length !== 3) continue;
      // The open side opposite the wall must stay connected round the desk
      this.at(x, y).o = 'desk';
      const after = this.reach(this.startTile()!);
      let lost = false;
      for (let i = 0; i < reach.length && !lost; i++) if (reach[i] && !after[i] && i !== y * this.W + x) lost = true;
      if (lost) { this.at(x, y).o = null; continue; }
      this.interact.push({ kind: 'study', x, y, w: 1, h: 1, label: 'Study desk', ref: libraryish });
      this.reachable = after;
      return;
    }
  }

  emit(mapId: string): GameMap {
    const d = this.def;
    // Back to frame orientation
    const T = (p: Pt): Pt => (this.tall ? { x: p.y, y: p.x } : p);
    const W = this.tall ? this.H : this.W, H = this.tall ? this.W : this.H;
    const name = d.floors > 1 ? `${d.name} · Floor ${this.floor + 1}` : d.name;
    const spawnW = this.entrance?.spawn ?? this.arrival(this.stairs.down ?? this.stairs.up) ?? this.firstCorridor()!;
    const spawn = T(spawnW);
    const b = new MapBuilder(mapId, name, W, H, 'void', { outdoor: false, secPerMinute: 2, crowd: 0, spawn });
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const c = this.at(x, y), p = T({ x, y });
      if (c.g !== 'void') b.set(p.x, p.y, c.g);
      if (c.o) b.set(p.x, p.y, c.o);
    }
    for (const it of this.interact) {
      const p = T({ x: it.x, y: it.y });
      const [w, h] = this.tall ? [it.h, it.w] : [it.w, it.h];
      b.interact(it.kind, p.x, p.y, w, h, it.label, it.ref);
    }
    for (const l of this.labels) { const p = this.tall ? { x: l.y, y: l.x } : { x: l.x, y: l.y }; b.label(p.x, p.y, l.text, l.kind); }
    // The way out, and stairs to the floors above and below
    if (this.entrance) {
      const door = T(this.entrance.door);
      b.portal(door.x, door.y, 'campus', d.out.x, d.out.y);
      b.label(door.x, door.y + (door.y > H / 2 ? -1.2 : 1.2), 'Exit', 'sign');
    }
    const flight = (at: Pt | undefined, to: number, text: string) => {
      if (!at) return;
      const target = new FloorPlanProbe(d, to);
      const land = target.landing(to > this.floor ? 'down' : 'up');
      for (const dx of [0, 1]) {
        const p = T({ x: at.x + dx, y: at.y });
        b.portal(p.x, p.y, interiorMapId(d.id, to), land.x, land.y);
      }
      const p = T({ x: at.x + 0.5, y: at.y - 0.9 });
      b.label(p.x, p.y, text, 'note');
    };
    flight(this.stairs.up, this.floor + 1, `Up to floor ${this.floor + 2}`);
    flight(this.stairs.down, this.floor - 1, `Down to floor ${this.floor}`);
    const map = b.build();
    map.crowd = Math.min(this.crowd.length, Math.max(2, Math.round((W * H) / 220)));
    map.crowdSpots = this.crowd.map(T);
    map.zones = [{ name, x: 0, y: 0, w: W, h: H }];
    return map;
  }

  /** The corridor tile just below a flight of stairs, where you arrive from the other floor. */
  arrival(at: Pt | undefined): Pt | null { return at ? { x: at.x, y: at.y + 1 } : null; }
}

/** Finds where the stairs of another floor are without building it: same footprint, same spine. */
class FloorPlanProbe extends FloorPlan {
  landing(which: 'up' | 'down'): Pt {
    const d = this.def;
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (!this.in(x, y)) continue;
      let edge = false;
      for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) if (!this.in(x + dx, y + dy)) { edge = true; break; }
      this.set(x, y, edge ? 'wall' : FLOOR[d.kind]);
    }
    this.layCorridors();
    this.carveEntrance();
    this.wingCorridors();
    this.placeStairs();
    const at = which === 'down' ? this.stairs.down : this.stairs.up;
    const p = at ? { x: at.x, y: at.y + 1 } : this.firstCorridor()!;
    return this.tall ? { x: p.y, y: p.x } : p;
  }
}

function solidObj(o: Obj | null) {
  return o !== null && o !== 'chair' && o !== 'seatN' && o !== 'seatS' && o !== 'sofa' && o !== 'busstop';
}
