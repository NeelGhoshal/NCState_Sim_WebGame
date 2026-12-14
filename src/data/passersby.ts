// The people around campus who are not main characters: what a passerby can be. Every one is
// fictional, picked from these lists by a stable hash (src/engine/passerby.ts), so the same person
// is the same person if you talk to them again. Names are common first names only.

export const PASSERBY_NAMES: { name: string; pronouns: string }[] = [
  { name: 'Aiden', pronouns: 'he/him' }, { name: 'Bri', pronouns: 'she/her' }, { name: 'Carlos', pronouns: 'he/him' },
  { name: 'Dana', pronouns: 'they/them' }, { name: 'Elena', pronouns: 'she/her' }, { name: 'Femi', pronouns: 'he/him' },
  { name: 'Grace', pronouns: 'she/her' }, { name: 'Hiro', pronouns: 'he/him' }, { name: 'Imani', pronouns: 'she/her' },
  { name: 'Jess', pronouns: 'she/her' }, { name: 'Kai', pronouns: 'they/them' }, { name: 'Leo', pronouns: 'he/him' },
  { name: 'Mina', pronouns: 'she/her' }, { name: 'Nate', pronouns: 'he/him' }, { name: 'Olu', pronouns: 'he/him' },
  { name: 'Priya', pronouns: 'she/her' }, { name: 'Quinn', pronouns: 'they/them' }, { name: 'Rosa', pronouns: 'she/her' },
  { name: 'Sid', pronouns: 'he/him' }, { name: 'Tessa', pronouns: 'she/her' }, { name: 'Uriel', pronouns: 'he/him' },
  { name: 'Val', pronouns: 'they/them' }, { name: 'Wes', pronouns: 'he/him' }, { name: 'Xi', pronouns: 'she/her' },
  { name: 'Yara', pronouns: 'she/her' }, { name: 'Zeke', pronouns: 'he/him' }, { name: 'Ana', pronouns: 'she/her' },
  { name: 'Ben', pronouns: 'he/him' }, { name: 'Cam', pronouns: 'they/them' }, { name: 'Deja', pronouns: 'she/her' },
];

export const PASSERBY_YEARS = ['first-year', 'first-year', 'sophomore', 'junior', 'senior', 'grad student'];

export const PASSERBY_MAJORS = [
  'mechanical engineering', 'computer science', 'biology', 'business administration', 'psychology',
  'textile engineering', 'animal science', 'statistics', 'English', 'civil engineering', 'chemistry',
  'graphic design', 'agricultural business', 'communication', 'nuclear engineering', 'history',
  'environmental science', 'industrial design', 'sport management', 'math',
];

/** What they are up to, by where you meet them. */
export const PASSERBY_DOING: Record<'outdoor' | 'indoor', string[]> = {
  outdoor: [
    'walking to class, a little late', 'heading back to their dorm', 'cutting across campus with earbuds in',
    'on the way to the library', 'waiting for a friend', 'heading to lunch', 'walking off a rough exam',
    'carrying a huge poster tube', 'out for a walk between classes', 'looking for a lost water bottle',
  ],
  indoor: [
    'waiting in line for food', 'studying with a highlighter', 'killing time before a meeting',
    'charging their phone at an outlet', 'eating a quick lunch', 'working on a group project',
    'looking for an empty table', 'reading a flyer on the wall', 'finishing homework due tonight', 'people-watching',
  ],
};

/** How they come across: shapes the words, never the numbers. */
export const PASSERBY_VIBES = [
  'friendly and chatty', 'polite but in a hurry', 'shy at first', 'dry sense of humor', 'stressed about midterms',
  'enthusiastic about their major', 'laid-back', 'a little sarcastic', 'curious about new people', 'tired but kind',
];

/** Scripted lines for when the AI service is off or fails. */
export const PASSERBY_LINES = {
  open: [
    'Oh, hey. What\'s up?', 'Hi! Do I know you from somewhere?', 'Hey. You need something?', 'Oh! Hi there.',
  ],
  reply: [
    'Ha, yeah, I hear that.', 'Honestly same.', 'That\'s fair.', 'Oh, nice.', 'Wait, really?', 'Yeah, this week has been a lot.',
    'I feel like everyone\'s running on coffee right now.', 'Talley is always packed around now.',
  ],
  leave: ['Anyway, I gotta run. See you around!', 'I should get going. Nice talking to you!', 'Oh, I\'m late. Catch you later!'],
};
