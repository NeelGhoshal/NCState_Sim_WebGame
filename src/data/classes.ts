// The player's class schedule as data rows. Meeting times follow the registrar's two block
// shapes: 50-minute meetings on Monday/Wednesday/Friday and 75-minute meetings on Tuesday/Thursday.
// The three-day loop is Monday (day 1), Tuesday (day 2) and Wednesday (day 3), so a MWF class
// meets on days 1 and 3 and a TTh class on day 2. Course codes and buildings are real; the exact
// slots, and what each assessment is worth, are balancing placeholders.
import { N } from './names';

export type Block = 'MWF' | 'TTh';

export interface ClassDef {
  id: string;
  /** Short code shown everywhere ("CH 101"). */
  code: string;
  title: string;
  /** Building name as it appears on the campus map (see src/maps/campus.ts). */
  building: string;
  block: Block;
  /** Game days it meets. */
  days: number[];
  from: number;
  to: number;
  /** A graded assessment at the end of one meeting. */
  test?: { day: number; kind: 'quiz' | 'exam'; label: string };
}

const h = (hh: number, mm = 0) => hh * 60 + mm;

/** Weekday names for the loop's days, for the creator and the phone. */
export const DAY_NAMES: Record<number, string> = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday' };
export const BLOCK_DAYS: Record<Block, number[]> = { MWF: [1, 3], TTh: [2] };
export const BLOCK_MINUTES: Record<Block, number> = { MWF: 50, TTh: 75 };

const cls = (c: Omit<ClassDef, 'days' | 'to'>): ClassDef => ({ ...c, days: BLOCK_DAYS[c.block], to: c.from + BLOCK_MINUTES[c.block] });

export const CLASSES: ClassDef[] = [
  cls({ id: 'eng101', code: 'ENG 101', title: 'Academic Writing and Research', building: N.bldg.tompkins, block: 'MWF', from: h(13, 55),
    test: { day: 1, kind: 'quiz', label: 'reading quiz' } }),
  cls({ id: 'ch101', code: 'CH 101', title: 'Chemistry: A Molecular Science', building: N.bldg.dabney, block: 'MWF', from: h(10, 15),
    test: { day: 3, kind: 'quiz', label: 'quiz' } }),
  cls({ id: 'ma141', code: 'MA 141', title: 'Calculus I', building: N.bldg.sas, block: 'TTh', from: h(10, 15),
    test: { day: 2, kind: 'exam', label: 'Test 1' } }),
];

export const CLASS_BY_ID: Record<string, ClassDef> = Object.fromEntries(CLASSES.map((c) => [c.id, c]));
