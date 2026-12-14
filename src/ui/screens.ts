import { ctx, bus, save, loadSave, clearSave } from '../core';
import { AGENT_BY_ID, AGENTS } from '../data/agents';
import { N } from '../data/names';
import { fmtTime, fmtMoney } from '../engine/engine';
import { BUDGETS, BUCKET, DAYS, TRAIT_KEYS, TRAIT_POINTS, newGame, validTraits, type Budget, type GameState, type TraitKey, type Traits } from '../engine/state';
import { llmStatus } from '../agents/gateway';
import { draftTexts } from '../agents/runtime';
import { CLASSES, DAY_NAMES } from '../data/classes';
import { renderPerson, type PersonColors } from '../game/render';
import { el, esc, root, setModal } from './dom';

/** Sprite palettes for the creator. */
const LOOKS: Record<keyof PersonColors, [string, string[]]> = {
  skin: ['Skin', ['#f3d2b3', '#e0ac86', '#c68e63', '#a46b45', '#8d5a3b', '#5e3a24']],
  hair: ['Hair', ['#1d1410', '#2b1d14', '#6b4226', '#b5793c', '#e2c27a', '#8c8c8c', '#b8333a']],
  shirt: ['Shirt', ['#cc0000', '#ffffff', '#2f5fa8', '#2f8f6f', '#e0a020', '#6b3fa0', '#22252e']],
  pants: ['Pants', ['#22252e', '#2b2f45', '#3d5a99', '#6b5a45', '#9a9a9a']],
};

const dayList = (days: number[]) => days.map((d) => DAY_NAMES[d]).join(' and ');
/** The class schedule in one line per class, for the creator and the intro. */
function scheduleHtml(): string {
  return CLASSES.map((c) => `<li><b>${esc(c.code)}</b> ${esc(c.title)} · ${esc(c.building)} · ${dayList(c.days)}, ${fmtTime(c.from)} to ${fmtTime(c.to)}${c.test ? ` · <span class="muted">${esc(c.test.label)} on ${DAY_NAMES[c.test.day]}</span>` : ''}</li>`).join('');
}

/**
 * Has the model word the day's scheduled texts in the background. Never awaited: the earliest
 * text goes out hours of game time later, and until a draft lands the scripted text is used.
 */
export function startDrafting(s: GameState) {
  void draftTexts(s).then((n) => { if (n && ctx.state === s) save(); });
}

const TRAIT_INFO: Record<TraitKey, [string, string]> = {
  athletics: ['Athletics', 'Walking costs less energy'],
  academics: ['Academics', 'More knowledge per hour of study and class'],
  charisma: ['Charisma', 'Good conversations count for more (7+)'],
  creativity: ['Creativity', 'Opens arts storylines (later phases)'],
  discipline: ['Discipline', 'Energy drains more slowly'],
  streetSmarts: ['Street smarts', 'Small discount on everything you buy'],
};

function screen(html: string): HTMLElement {
  document.getElementById('screen')?.remove();
  const s = el(`<div id="screen" class="screen"><div class="screen-card">${html}</div></div>`);
  root().appendChild(s);
  setModal('screen', true);
  return s;
}

export function closeScreen() {
  document.getElementById('screen')?.remove();
  setModal('screen', false);
}

function modelLine(): string {
  const st = llmStatus();
  if (st.configured) return `<span class="chip ok">AI on · ${esc(st.provider!)} · ${esc(st.models!.small)} / ${esc(st.models!.large)}</span>`;
  return st.server
    ? '<span class="chip">Scripted mode · AI service is running but has no key. Add a free Groq key to <code>.env.local</code></span>'
    : '<span class="chip">Scripted mode · AI service not running. Start everything with <code>npm run dev</code></span>';
}

export function showTitle() {
  const saved = loadSave();
  const s = screen(`
    <p class="eyebrow">${esc(N.university)} · Phase 0 prototype</p>
    <h1>Campus Life Sim</h1>
    <p class="lead">Three days at ${esc(N.bldg.talley)} and the campus around it. The people you meet have their own schedules, memories and plans. Every conversation costs time.</p>
    <p>${modelLine()}</p>
    <div class="row">
      <button class="primary" id="new">New game</button>
      ${saved ? `<button id="cont">Continue: ${esc(saved.setup.name)}, day ${Math.min(saved.day, DAYS)}, ${fmtTime(saved.minute)}</button>` : ''}
    </div>
    <p class="fine">A fan prototype. All characters are fictional. Map layouts are schematic. Hillsborough Street businesses are invented.</p>`);
  s.querySelector<HTMLButtonElement>('#new')!.onclick = showCreator;
  const c = s.querySelector<HTMLButtonElement>('#cont');
  if (c && saved) c.onclick = () => {
    ctx.state = saved;
    closeScreen();
    if (!saved.ended) startDrafting(saved);
    bus.emit('map'); bus.emit('state');
    if (saved.ended) showEnd();
  };
}

export function showCreator() {
  const traits = Object.fromEntries(TRAIT_KEYS.map((k) => [k, 1])) as Traits;
  Object.assign(traits, { athletics: 4, academics: 5, charisma: 5, creativity: 3, discipline: 5, streetSmarts: 4 });
  let budget: Budget = 'steady';
  const look: PersonColors = { skin: '#c68e63', hair: '#2b1d14', shirt: '#cc0000', pants: '#22252e' };
  const colleges = Object.keys(N.colleges);
  const s = screen(`
    <h2>Create your student</h2>
    <div class="form">
      <label>Name <input id="name" maxlength="24" value="Alex" /></label>
      <label>Pronouns <select id="pron"><option>they/them</option><option>she/her</option><option>he/him</option></select></label>
    </div>
    <h3>Studies and housing</h3>
    <div class="form">
      <label>College <select id="college">${colleges.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
      <label>Major <select id="major"></select></label>
      <label>Housing <select id="housing">${Object.entries(N.housing).map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join('')}
        <option disabled>Apartments and off-campus housing: a later phase</option></select></label>
    </div>
    <h3>Appearance</h3>
    <div class="looks"><div class="swatches"></div><div class="look-preview"></div></div>
    <h3>Traits <span class="muted" id="pts"></span></h3>
    <div class="traits"></div>
    <h3>Budget for the three days</h3>
    <div class="budgets">${(Object.keys(BUDGETS) as Budget[]).map((b) => `<label><input type="radio" name="budget" value="${b}" ${b === budget ? 'checked' : ''}/> ${esc(BUDGETS[b].label)}</label>`).join('')}</div>
    <h3>Your classes</h3>
    <ul class="small">${scheduleHtml()}</ul>
    <p class="fine">The three days are a Monday, Tuesday and Wednesday. Monday/Wednesday classes run 50 minutes, Tuesday ones 75. Every class is in its building on the map; press O to find it.</p>
    <div class="row"><button id="back">Back</button><button class="primary" id="go">Start day 1</button></div>`);
  const box = s.querySelector('.traits')!;
  const spent = () => TRAIT_KEYS.reduce((a, k) => a + traits[k] - 1, 0);
  const draw = () => {
    box.innerHTML = '';
    for (const k of TRAIT_KEYS) {
      const row = el(`<div class="trait"><span class="tn">${TRAIT_INFO[k][0]}</span>
        <button class="m">−</button><span class="pips">${Array.from({ length: 10 }, (_, i) => `<i class="${i < traits[k] ? 'on' : ''}"></i>`).join('')}</span><button class="p">+</button>
        <span class="muted">${TRAIT_INFO[k][1]}</span></div>`);
      row.querySelector<HTMLButtonElement>('.m')!.onclick = () => { if (traits[k] > 1) { traits[k]--; draw(); } };
      row.querySelector<HTMLButtonElement>('.p')!.onclick = () => { if (traits[k] < 10 && spent() < TRAIT_POINTS) { traits[k]++; draw(); } };
      box.appendChild(row);
    }
    s.querySelector('#pts')!.textContent = `${TRAIT_POINTS - spent()} of ${TRAIT_POINTS} points left`;
  };
  draw();
  const college = s.querySelector<HTMLSelectElement>('#college')!, major = s.querySelector<HTMLSelectElement>('#major')!;
  const majors = () => { major.innerHTML = N.colleges[college.value].map((m) => `<option>${esc(m)}</option>`).join(''); };
  college.onchange = majors;
  majors();
  const sw = s.querySelector('.swatches')!, preview = s.querySelector('.look-preview')!;
  const drawLook = () => {
    sw.innerHTML = '';
    for (const k of Object.keys(LOOKS) as (keyof PersonColors)[]) {
      const row = el(`<div class="swatch-row"><span>${LOOKS[k][0]}</span></div>`);
      for (const col of LOOKS[k][1]) {
        const b = el(`<button class="swatch ${look[k] === col ? 'on' : ''}" style="background:${col}" title="${col}"></button>`) as HTMLButtonElement;
        b.onclick = () => { look[k] = col; drawLook(); };
        row.appendChild(b);
      }
      sw.appendChild(row);
    }
    preview.innerHTML = '';
    preview.appendChild(renderPerson(look));
  };
  drawLook();
  s.querySelectorAll<HTMLInputElement>('input[name=budget]').forEach((r) => (r.onchange = () => { budget = r.value as Budget; }));
  s.querySelector<HTMLButtonElement>('#back')!.onclick = showTitle;
  s.querySelector<HTMLButtonElement>('#go')!.onclick = () => {
    const name = (s.querySelector<HTMLInputElement>('#name')!.value.trim() || 'Alex').slice(0, 24);
    const pronouns = s.querySelector<HTMLSelectElement>('#pron')!.value;
    if (!validTraits(traits)) return;
    clearSave();
    ctx.state = newGame({
      name, pronouns, traits: { ...traits }, budget,
      college: college.value, major: major.value, housing: s.querySelector<HTMLSelectElement>('#housing')!.value, look: { ...look },
    });
    save();
    startDrafting(ctx.state);
    bus.emit('map'); bus.emit('state');
    showIntro();
  };
}

function showIntro() {
  const s = ctx.state!;
  const sc = screen(`
    <p class="eyebrow">Episode 1 · Day 1</p>
    <h2>First week</h2>
    <p class="lead">It is 8:00 AM on Monday, ${esc(s.setup.name)}, and you are in your room in ${esc(N.bldg.tucker)}${s.setup.major ? `, a first-year in ${esc(s.setup.major)}` : ''}. Your roommate Maya has already left. ${esc(N.bldg.talley)} is a short walk away, and everyone seems to end up there eventually.</p>
    <h3>Today</h3>
    <ul class="small">${CLASSES.filter((c) => c.days.includes(1)).map((c) => `<li><b>${fmtTime(c.from)}</b> ${esc(c.code)} in ${esc(c.building)}${c.test?.day === 1 ? ` (${esc(c.test.label)})` : ''}</li>`).join('')}</ul>
    <ul class="tips">
      <li><b>WASD</b> or arrows to walk, or click where you want to go. The clock only moves when you do something.</li>
      <li><b>E</b> to talk to people and use things: anyone in the crowd will chat, and the main characters remember you. <b>T</b> talks to the person nearest you, even beside a counter.</li>
      <li><b>P</b> opens your phone: schedule, texts, and scrolling to skip time.</li>
      <li><b>O</b> opens Go to: classes, dining halls, Talley and your room. Swipe in at the front desk of ${esc(N.bldg.fountain)}, then eat at any station.</li>
      <li>Go home to your bed in ${esc(N.bldg.tucker)} to sleep. If you are still out at 2 AM, you crash.</li>
    </ul>
    <div class="row"><button class="primary" id="go">Start</button></div>`);
  sc.querySelector<HTMLButtonElement>('#go')!.onclick = closeScreen;
}

export function showNight(passedOut: boolean) {
  screen(`
    <p class="eyebrow">Night ${ctx.state!.day}</p>
    <h2>${passedOut ? 'You crash at 2 AM.' : 'The night passes.'}</h2>
    <p class="lead">${AGENTS.filter((a) => a.tier === 'core').map((a) => esc(a.name.split(' ')[0])).join(', ')} are thinking over their day. The director is planning tomorrow.</p>
    <div class="spinner"></div>`);
}

export function showMorning() {
  const s = ctx.state!;
  const recap = s.recaps[s.recaps.length - 1];
  const texts = s.texts.filter((t) => t.day === s.day && !t.read);
  const sc = screen(`
    <p class="eyebrow">Episode 1 · Day ${s.day} of ${DAYS}</p>
    <h2>${fmtTime(s.minute)}, Tucker Hall</h2>
    <p class="lead">${esc(recap?.text ?? '')}</p>
    <p class="muted small">${recap?.source === 'llm' ? 'Recap written by the director model.' : 'Scripted recap.'}</p>
    ${texts.length ? `<h3>New texts</h3><ul>${texts.map((t) => `<li><b>${esc(AGENT_BY_ID[t.from].name)}:</b> ${esc(t.body)}</li>`).join('')}</ul>` : ''}
    <div class="row"><button class="primary" id="go">Get up</button></div>`);
  sc.querySelector<HTMLButtonElement>('#go')!.onclick = closeScreen;
}

export function showEnd() {
  const s = ctx.state!;
  const ep = s.epilogue;
  const u = s.usage;
  const tokens = u.small.promptTokens + u.small.completionTokens + u.large.promptTokens + u.large.completionTokens;
  const core = AGENTS.filter((a) => a.tier === 'core');
  const sc = screen(`
    <p class="eyebrow">End of episode 1</p>
    <h2>Three days in</h2>
    <p class="lead">${esc(ep?.closing ?? '')}</p>
    <ul>${core.map((a) => `<li><b>${esc(a.name)}</b> <span class="muted">${s.agents[a.id].rel}/100</span><br>${esc(ep?.characters[a.id] ?? '')}</li>`).join('')}</ul>
    <div class="stats">
      ${CLASSES.filter((c) => c.test).map((c) => `<div><span class="muted">${esc(c.code)} ${esc(c.test!.label)}</span><b>${s.exams?.[c.id] ?? 'skipped'}</b></div>`).join('')}
      <div><span class="muted">Classes attended</span><b>${Object.values(s.classAttended).filter(Boolean).length}/${CLASSES.reduce((a, c) => a + c.days.length, 0)}</b></div>
      <div><span class="muted">Money left</span><b>${fmtMoney(s.money)}</b></div>
      <div><span class="muted">Bucket list</span><b>${BUCKET.filter((b) => s.bucket[b.id]).length}/${BUCKET.length}</b></div>
      <div><span class="muted">Model calls</span><b>${u.calls}</b></div>
      <div><span class="muted">Tokens</span><b>${tokens.toLocaleString()}</b></div>
      <div><span class="muted">Fallbacks</span><b>${u.fallbacks}</b></div>
    </div>
    <p class="muted small">${ep?.source === 'llm' ? 'Epilogue written by the director model.' : 'Scripted epilogue.'} Gate 0 asks: was that fun? The token count above is the measured cost of one episode.</p>
    <div class="row"><button class="primary" id="again">New game</button></div>`);
  sc.querySelector<HTMLButtonElement>('#again')!.onclick = () => { clearSave(); ctx.state = null; showTitle(); };
}
