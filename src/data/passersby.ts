// The people around campus who are not main characters: what a passerby can be. Every one is
// fictional, picked from these lists by a stable hash (src/engine/passerby.ts), so the same person
// is the same person if you talk to them again. The people around you never share a name.

/** First names, each with the pronouns that person uses. */
export const PASSERBY_NAMES: { name: string; pronouns: string }[] = [
  ...['Aiden', 'Carlos', 'Femi', 'Hiro', 'Leo', 'Nate', 'Olu', 'Sid', 'Uriel', 'Wes', 'Zeke', 'Ben', 'Marcus', 'Theo',
    'Isaac', 'Rafael', 'Kwame', 'Arjun', 'Diego', 'Malik', 'Owen', 'Luis', 'Tariq', 'Gabe', 'Hugo', 'Jamal', 'Eli',
    'Tomas', 'Ravi', 'Connor'].map((name) => ({ name, pronouns: 'he/him' })),
  ...['Bri', 'Elena', 'Grace', 'Imani', 'Jess', 'Mina', 'Priya', 'Rosa', 'Tessa', 'Xi', 'Yara', 'Ana', 'Deja', 'Lena',
    'Sofia', 'Nadia', 'Keisha', 'Hana', 'Chloe', 'Amara', 'Ivy', 'Lucia', 'Meera', 'Zoe', 'Fatima', 'Claire', 'Noor',
    'Ruth', 'Talia', 'Wren'].map((name) => ({ name, pronouns: 'she/her' })),
  ...['Dana', 'Kai', 'Quinn', 'Val', 'Cam', 'Rowan', 'Sage', 'Ash', 'Jules', 'Robin', 'Remy', 'Ari'].map((name) => ({ name, pronouns: 'they/them' })),
];

/** Family names. None is shared with a main character (src/data/agents.ts; checked in tests). */
export const PASSERBY_SURNAMES = [
  'Nguyen', 'Patel', 'Johnson', 'Garcia', 'Kim', 'Thompson', 'Alvarez', 'Chen', 'Williams', 'Mensah', 'Haddad', 'Novak',
  'Fischer', 'Reyes', 'Sato', 'Murphy', 'Adeyemi', 'Lopez', 'Park', 'Silva', 'Walker', 'Ibrahim', 'Costa', 'Hughes',
  'Morales', 'Iyer', 'Kowalski', 'Bennett', 'Tran', 'Osei', 'Dubois', 'Romero', 'Shah', 'Lindqvist', 'Bauer', 'Carter',
  'Yamamoto', 'Ortiz', 'Hassan', 'Price',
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
