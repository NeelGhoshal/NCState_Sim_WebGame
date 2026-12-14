# Build plan

Phased plan for the NC State Campus Life Sim. Each phase ends in a gate: a question that
must be answered "yes" before the next phase starts. The source design is the game
blueprint (Nov 14, 2026); this file is the working version of its "Build plan" section.

Status key: `[x]` done, `[~]` partly done, `[ ]` not started.

## Phase 0 — Playable slice (this prototype)

The blueprint's first step is "Talley, three agents and a three-day loop". The prototype
does that, but with a simple drawn map instead of plain text, because the map of Talley
and the road plan were asked for up front.

- [x] Project scaffold: Vite, TypeScript, Phaser 3, Vitest
- [x] Deterministic rules engine: clock, energy, hunger, stress, money, knowledge
- [x] Talley Student Union, three floors, with venues, booths, lounges, ballrooms and offices
- [x] Schematic road plan of Main Campus: streets, railroad, the three tunnels, building footprints
- [x] Three core agents (roommate, club president, rival) and two supporting agents (barista, info desk)
- [x] Agent parts: persona card, schedule, goals, memory, relationship, knowledge boundary
- [x] Fixed action list, JSON output checked against a schema, scripted fallback
- [x] LLM gateway in the OpenAI chat format: Groq, OpenRouter or local Ollama
- [x] AI side moved to a Python FastAPI service (`ai/`): prompts, validation, model calls, keys
- [x] Vite proxies `/api` to the AI service, so API keys never reach browser code
- [x] Conversations that cost 5 minutes per exchange, with social battery and schedule limits
- [x] Invitations: agents invite, the engine tracks attended and missed
- [x] Phone: schedule, texts, feed, bank, bucket list, time skip
- [x] Three-day loop with nightly agent reflection and a director recap
- [x] Minimal character creation: name, pronouns, six traits, budget preset
- [x] Local save in browser storage
- [x] Token and call counter, to replace the blueprint's 125,000-tokens-per-episode estimate with a measurement

Verified so far: 47 TypeScript tests (map reachability, engine rules, output validation), 15 Python
tests (validation, provider selection, endpoints with a fake model), and a
headless-browser smoke run covering walking, the Talley doors and stairs, a model-written
conversation through local Ollama, the phone and the overnight flow.

**Gate 0:** Is a three-day loop in Talley fun with real model output? Play it five times
with a key set. Write down the measured calls and tokens per episode (phone → System, and
the end screen).

## Phase 1 — Make the agents worth talking to

- [x] Rumor network: facts spread between characters who share a place (`src/engine/rumors.ts`); the player can pass on what they learned, and a spread secret that gets back to its owner costs trust
- [x] Persuasion with history (`src/engine/persuade.ts`): ask for more time on a favor, a rain check on an invitation, or a classmate's notes for a missed class. The engine lists what is possible, sets capped odds from the relationship, favors done and failed, invitations kept and missed, earlier yeses and charisma, and rolls once (stable) whether a yes is on the table; the model only answers with `agree_request` or `refuse_request`. Shift swaps wait for a campus job
- [x] Group decisions offscreen (`src/engine/votes.ts`, `src/data/votes.ts`): the makers club votes on its build-night project. Ballots come from engine rules (preferences, a stable roll, lobbying weighted by the relationship, won-over characters swaying offscreen members); club members vote themselves; the result posts to the feed and changes build night. The model writes each voter's one-line reason afterwards (`/api/agent/vote_reasons`), checked so it cannot contradict a ballot
- [x] Agent-written texts and agent-initiated favors: one favor per core character (`src/engine/favors.ts`), asked in person (action `ask_favor`) or by text; the day's invitation and favor texts are worded by the model each morning (`/api/agent/texts`), checked for clock times the engine did not give, with the scripted text as fallback
- [x] Campus knowledge retrieval: sourced cards, per-character topics, daily NC State events and news (`ai/app/rag/`)
- [x] Importance-scored memory retrieval instead of "last eight memories" (`src/engine/memory.ts`)
- [x] Saved-session replay as a regression test for agent behavior: every dialogue turn (allowed actions, the validated turn, llm or fallback, what the engine applied, a state snapshot), reflection, text draft and vote is recorded (`src/engine/session.ts`, `replay.ts`); phone → System → Export session downloads it as JSON. `tests/replay.test.ts` replays every file in `tests/sessions/` (a scripted sample is committed) and a fresh scripted session: zero invalid actions applied, numbers in range, deterministic replay. Still to do for Gate 1: record 20 real sessions with a key set and drop them in `tests/sessions/`
- [x] Characters who come to you (`src/engine/approach.ts`, `src/ui/approach.ts`): a core character close by with a reason (an invitation to offer, a favor to ask, a favor you said yes to that is due soon, a plan you missed, news, or simply liking you) may walk over and speak first. The engine picks who, when and why, with cooldowns (once per character per day, 45 minutes between approaches, 90 minutes after talking) and a stable roll per half hour; the opening line is a normal turn (`opening` on `/api/agent/turn`) that may take one allowed action, with a scripted opener as fallback
- [x] Texting characters back (`src/engine/textchat.ts`, phone → Texts): one thread per person you have met, three texts per character a day, a minute each. The model writes the answer (`/api/agent/text_reply`), checked twice and rejected if it names a clock time the engine did not give; the engine queues it a few minutes later (longer when they are in class), caps its effect at one relationship point and stores a memory that later conversations recall. Texts cannot invite or ask favors; plans are made in person
- [ ] Content filter beyond the current word list; decide the age rating first

**Gate 1:** Do characters surprise you without breaking state? Zero invalid actions
applied across 20 recorded sessions.

## Phase 2 — Real map and Central Campus

- [x] Replace the schematic campus with footprints generated from OpenStreetMap (credit OSM, publish the data file)
- [ ] Tiled editor pipeline for interiors; move Talley from code to Tiled maps
- [ ] Correct Talley against the real floor plans (the current layout is from memory)
- [x] Residence hall interior with the roommate; one dining hall with meal swipes: Tucker Hall (`src/maps/tucker.ts`: your room and bed, lounge and kitchen, lobby, study room; you wake up there) and Fountain Dining Hall (`src/maps/fountain.ts`: swipe in at the front desk, one swipe per meal period covers every station)
- [ ] Wolfline routes 30, 40 and 60 on their real intervals
- [ ] Sprite art: layered character parts, tile set, decide tile size and art style
- [~] Full character creator: appearance colors (used for the player sprite), college and major, housing (only Tucker Hall so far); home not yet
- [x] Classes on the registrar's 50- and 75-minute blocks, with exams: three classes in `src/data/classes.ts` (days 1-3 are Monday to Wednesday, so MWF classes meet on days 1 and 3 and TTh on day 2), each held in its campus building, one quiz or exam each

**Gate 2:** Does walking the map make the time budget feel real? A new player can find
Talley, a class and their room without help.

## Phase 3 — One semester with a director

- [ ] Director agent with a story bible: character state, open threads, promises, themes
- [ ] Episode shape: recap, hook, free play, closing beat, reflection
- [ ] Fall season: 8 to 10 episodes hung on Convocation, Packapalooza, first home game, midterms, Red and White Week, finals
- [ ] Core cast of 8 to 12, about 40 supporting agents, crowd on schedules
- [ ] D.H. Hill, Hunt Library, the recreation center, three classroom halls as full interiors
- [ ] Clubs, a campus job, rec sports, game days
- [ ] The living Free Expression Tunnel
- [ ] Serverless proxy and static hosting; player-supplied keys

**Gate 3:** Does the story stay coherent over a semester? Replay tests find no
contradictions in the story bible.

## Phase 4 — Release decisions and the rest of college

- [ ] Ask NC State's Office of Strategic Brand Management, or ship under a fictional university name
- [ ] Greek life, student media, career fair, Centennial Campus, game-day venues
- [ ] Seasons two through eight and the graduation epilogue
- [ ] In-browser model option through WebLLM
- [ ] Cloud save

## Open decisions

These come from the blueprint and are still open. The prototype's current choice is noted.

| Decision | Prototype's choice |
| --- | --- |
| Private project or public release | Private; real names kept in one file |
| Free typing or suggested replies | Both |
| Home countries | Not in the prototype |
| Age rating, romance | Not decided; no romance, no parties |
| Art style and tile size | Drawn in code, 32 px tiles, placeholder |
| One semester or a freshman year first | Three days |
