"""Prompt builders. Each takes a request snapshot and returns chat messages."""
from __future__ import annotations

from .models import (EpilogueRequest, PasserbyRequest, RecapRequest, ReflectRequest, TextReplyRequest, TextsRequest,
                     TurnRequest, VoteReasonsRequest)


def fmt_time(minute: int) -> str:
    m = minute % 1440
    h, mm = divmod(m, 60)
    return f"{h % 12 or 12}:{mm:02d} {'PM' if h >= 12 else 'AM'}"


def campus_block(university: str, happenings: list[str], background: list[str]) -> list[str]:
    """Retrieved cards, framed so the model treats them as hearsay it may use, not a script."""
    out = []
    if happenings:
        out.append(f"Things you have heard are happening around {university} (real campus happenings). "
                   "Bring one up only if it fits the moment or the player asks what is going on. Keep to the details "
                   "written here, and refer to people by their role (a professor, the coach), never by name:\n"
                   + "\n".join(happenings))
    if background:
        out.append("Campus knowledge you can draw on if it is relevant:\n" + "\n".join(background))
    return out


def turn_messages(req: TurnRequest, happenings: list[str] | None = None, background: list[str] | None = None) -> list[dict]:
    a, p = req.agent, req.player
    first = a.name.split(" ")[0]
    memories = "\n".join(f"- (day {m.day}, {fmt_time(m.minute)}) {m.text}" for m in a.memories[-8:]) \
        or "- Nothing yet. You have not met the player before."
    invites = "\n".join(f'  - "{i.id}": {i.label}, day {i.day} at {fmt_time(i.start)}' for i in req.invites)
    facts = "\n".join(f'  - "{f.id}": {f.text}' for f in req.facts)
    favors = "\n".join(f'  - "{f.id}": {f.label}. {f.ask} Needed by {fmt_time(f.by)}.' for f in req.favors)
    parts = [
        f"You are {a.name} ({a.pronouns}), {a.role}, a character in a college life game set at {req.university}. "
        "Stay in character. Never mention being an AI or a game.",
        f"Persona: {a.persona}",
        f"Speech style: {a.speech}",
        f"Values: {a.values}",
        f"Semester goal: {a.semesterGoal}",
        f"Today's goal: {a.goal}",
        f"Right now: day {req.day}, {fmt_time(req.minute)}. You are {a.activity}. You must leave in {a.minutesLeft} minutes.",
        f"You are talking with {p.name} ({p.pronouns}). Relationship: {a.rel}/100. Your note on them: {a.note}",
        f"What you remember. You know nothing about the player beyond this:\n{memories}",
        ("Facts about right now (true; use them when they come up, never contradict them, and never invent other "
         "times, days, places or plans; if asked something not covered here or in your memories, say you are not sure):\n"
         + "\n".join(f"- {c}" for c in req.context)) if req.context else "",
        *campus_block(req.university, happenings or [], background or []),
        f"Actions you may take this turn: {', '.join(req.allowed.actions)}.",
        f"Invitations you may extend (only if it fits naturally):\n{invites}" if invites else "",
        (f"Things you know and may share (action share_info):\n{facts}\n"
         "Some you only heard from someone else. One marked as said in private is gossip: share it only if "
         "that fits who you are and how much you trust the player.") if facts else "",
        f'You may give the player {req.gift.label} (action give, arg "{req.gift.id}").' if req.gift else "",
        (f"Favors you could ask of the player (action ask_favor, only if it fits and you would really ask them):\n{favors}\n"
         "Asking is all you do: the game decides whether it happens and what it is worth.") if favors else "",
        outing_block(req),
        request_block(req),
        "You cannot give money, grades, or anything not listed. Do not invent events that already happened.",
        'Reply ONLY with a JSON object: {"say": string, "action": string, "action_arg": string, '
        '"relationship_delta": integer -3..3, "replies": [3 strings], "memory": string}.',
        '"say" is under 60 words, spoken aloud, and answers what the player just said. Choose the action that matches '
        'your words: only take one if your line actually does it (names the invitation, shares the fact, asks the favor, '
        'suggests the outing, says goodbye); otherwise "none".',
        reply_rules(req),
        '"memory" is one short sentence worth remembering about this exchange, or "".',
    ]
    if req.opening:
        parts.insert(-2, f"You spotted {p.name} nearby and walked over to start this conversation yourself. Why: {req.opening.about} "
                         "Open naturally, the way you would walking up to someone; get to your reason quickly but do not "
                         "recite it. Only take an action if your reason calls for it and it is in the list.")
        user = f"You walk up to {p.name}. Speak first, as {first}, with the JSON object only."
        return [{"role": "system", "content": "\n\n".join(x for x in parts if x)}, {"role": "user", "content": user}]
    transcript = "\n".join(f"{p.name if l.who == 'player' else first}: {l.text}" for l in req.history[-12:])
    user = (f"Conversation so far:\n{transcript}\n\n" if transcript else "") + \
        f'{p.name} says: "{req.playerText}"\n\nRespond as {first} with the JSON object only.'
    return [{"role": "system", "content": "\n\n".join(x for x in parts if x)}, {"role": "user", "content": user}]


def reply_rules(req: TurnRequest) -> str:
    """What the suggested replies should be. More of them as the conversation goes on, drawn from it."""
    p = req.player
    n = req.replyCount
    kinds = ["one that answers or reacts to your line", "one follow-up question about what you just said"]
    if n >= 4:
        kinds.append("one that picks up something said earlier in this conversation (by either of you), by name, "
                     "and takes it further")
    if n >= 5:
        kinds.append("one about you: what you are doing right now, your goal, or something you mentioned")
    kinds.append("one that moves on or wraps up")
    shown = "; ".join(f'"{s}"' for s in req.shown)
    return (f'"replies" are exactly {n} different things {p.name} could say back to your line, in {p.name}\'s own words '
            f"(first person, under 14 words each): {', '.join(kinds)}. Each must follow naturally from this conversation "
            "and your line, refer to what was actually said (names, places, things), and sound like a real student. They "
            "must not repeat what the player already said"
            + (f" or these, which were just offered: {shown}" if shown else "")
            + ", and must not promise anything, mention clock times or days, or claim facts about the player that are not "
            "in this prompt.")


def outing_block(req: TurnRequest) -> str:
    """Going somewhere together right now: only what the game says is possible, or nothing at all."""
    if req.request is not None:
        return ""
    if req.outings:
        options = "\n".join(f'  - "{o.id}": {o.label} (about {o.minutes} min in all)' for o in req.outings)
        return ("Things you and the player could go and do together right now (action go_together, arg the id). "
                "Suggest one only if it fits the moment, or take it when the player asks to do that; the game handles "
                "walking there. Do not suggest or agree to any other outing or activity together now:\n" + options)
    return ("You cannot go anywhere or do anything together with the player right now: no time, or nothing that fits. "
            "Do not suggest or agree to walking somewhere together, getting food or coffee together, studying together, "
            "or any other activity together now, and none of your suggested replies may propose one. If the player asks, "
            "say not right now, with a reason that fits who you are.")


def request_block(req: TurnRequest) -> str:
    """The player just asked for something. The game has decided whether a yes is possible."""
    r = req.request
    if r is None:
        return ""
    if r.canAgree:
        choice = (f'You may agree (action agree_request, arg "{r.id}") or refuse (action refuse_request, arg "{r.id}"). '
                  "Decide as your character would, given your history with the player. Say only what the game will do: "
                  "do not add conditions or promise anything else.")
    else:
        choice = (f'You are not willing to do this. Refuse (action refuse_request, arg "{r.id}"), in character: '
                  "kindly or bluntly as fits how you feel about the player. Do not say yes or maybe.")
    return f"The player is asking you for something: {r.label}. {r.ask}\n{choice}"


def reflect_messages(req: ReflectRequest, upcoming: list[str] | None = None) -> list[dict]:
    lines = "\n".join(f"- [{m.importance}] {m.text}" for m in req.memoriesToday)
    parts = [
        f"Character: {req.agentName}. {req.persona}",
        f"Semester goal: {req.semesterGoal}",
        f"Relationship with the player ({req.player.name}): {req.rel}/100.",
        f"Today's memories (day {req.day}):\n{lines}",
        f"Plans tomorrow: {'; '.join(req.tomorrowPlans)}" if req.tomorrowPlans else "",
        ("Coming up on campus that this character has heard about (it may shape tomorrow's goal or the text; "
         "refer to people by role, not name):\n" + "\n".join(upcoming)) if upcoming else "",
        'Return {"summary": "1-2 sentences, first person, what today meant", "importance": 1-10, '
        '"relationship_note": "short note about the player", "tomorrow_goal": "one sentence", '
        '"text_player": "a short casual text to send the player tomorrow morning, or empty string"}.',
    ]
    return [
        {"role": "system", "content": "You manage the overnight memory of a character in a college life game. Reply only with JSON."},
        {"role": "user", "content": "\n\n".join(x for x in parts if x)},
    ]


def texts_messages(req: TextsRequest) -> list[dict]:
    a, p = req.agent, req.player
    memories = "\n".join(f"- {m.text}" for m in a.memories[-5:]) or "- Nothing yet."
    items = "\n".join(
        f'- "{t.key}" ({t.kind}, sent at {fmt_time(t.sendAt)}): {t.about}\n  An older draft, for tone only (write a new one, do not copy it): "{t.scripted}"'
        for t in req.texts)
    keys = ", ".join(f'"{t.key}": string' for t in req.texts)
    return [
        {"role": "system", "content": "You write phone text messages for a character in a college life game set at "
            f"{req.university}. Stay in character. Never mention being an AI or a game. Reply only with JSON."},
        {"role": "user", "content": f"Character: {a.name} ({a.pronouns}). {a.persona}\nTexting style: {a.speech}\n"
            f"Texting {p.name} ({p.pronouns}). Relationship: {a.rel}/100. Note on them: {a.note}\n"
            f"What they remember about {p.name}:\n{memories}\n\nWrite these texts (day {req.day}):\n{items}\n\n"
            "Rules: casual texting, mostly lowercase, under 35 words each. Keep every time and place given, and mention "
            "no other clock times. Do not promise anything that is not described. Fit the relationship: warmer if it is "
            "high, cooler if it is low. Draw on what they remember about the player when there is something.\n"
            f'Return {{"texts": {{{keys}}}}}.'},
    ]


def recap_messages(req: RecapRequest) -> list[dict]:
    yesterday = "\n".join(f"- {x}" for x in req.yesterday) or "- Nothing notable."
    today = "\n".join(f"- {x}" for x in req.today) or "- Nothing scheduled."
    return [
        {"role": "system", "content": "You are the director of an episodic college life game. You write short TV-style recaps. "
            "Use only the facts given. Never mention numbers, scores, clock times or hours of sleep; describe feelings and events instead. "
            "Reply only with JSON."},
        {"role": "user", "content": f"Player: {req.player.name} ({req.player.pronouns}).\nYesterday (day {req.day - 1}):\n{yesterday}\n\n"
            f"Relationships: {', '.join(req.relationships)}\n\nScheduled today (day {req.day}):\n{today}\n\n"
            'Return {"recap": "2-3 sentences in second person, starting with Previously", '
            '"hook": "one sentence teaser for today, based only on the schedule"}.'},
    ]


def epilogue_messages(req: EpilogueRequest) -> list[dict]:
    log = "\n".join(f"- {x}" for x in req.log[-40:])
    chars = "; ".join(f"{c.id} = {c.name}, relationship {c.rel}/100, note: {c.note}" for c in req.characters)
    shape = ", ".join(f'"{c.id}": "one sentence on where they stand with the player"' for c in req.characters)
    quiz = req.quizScore if req.quizScore is not None else "did not take it"
    return [
        {"role": "system", "content": "You are the director of an episodic college life game. Write the closing of an episode. "
            "Use only the facts given. Reply only with JSON."},
        {"role": "user", "content": f"Player: {req.player.name} ({req.player.pronouns}). Quiz score: {quiz}.\nLog:\n{log}\n\n"
            f"Characters: {chars}\n\n" + 'Return {"closing": "3-4 sentences in second person", "characters": {' + shape + "}}."},
    ]


def vote_reasons_messages(req: VoteReasonsRequest) -> list[dict]:
    options = "\n".join(f'- "{o.id}": {o.label}' for o in req.options)
    voters = "\n".join(
        f'- "{v.id}": {v.name}. {v.persona} Voted for: {v.choiceLabel}.'
        + (f" The player argued for {v.lobbied} with them." if v.lobbied else "")
        + (f" Speech: {v.speech}" if v.speech else "")
        for v in req.voters)
    keys = ", ".join(f'"{v.id}": string' for v in req.voters)
    winner = next((o.label for o in req.options if o.id == req.result), req.result)
    return [
        {"role": "system", "content": "You write short lines for characters in a college life game set at "
            f"{req.university}. Stay in character. Never mention being an AI or a game. Reply only with JSON."},
        {"role": "user", "content": f"A club vote is over. Question: {req.question}\nOptions:\n{options}\n"
            f"Result: {winner}.\n\nVoters and how each one voted (these are final):\n{voters}\n\n"
            "For each voter, write one sentence, in their voice, on why they voted the way they did. Under 20 words. "
            "Do not name an option they did not vote for, do not mention clock times, do not change any vote.\n"
            f'Return {{"reasons": {{{keys}}}}}.'},
    ]


def text_reply_messages(req: TextReplyRequest) -> list[dict]:
    a, p = req.agent, req.player
    first = a.name.split(" ")[0]
    memories = "\n".join(f"- (day {m.day}, {fmt_time(m.minute)}) {m.text}" for m in a.memories[-6:]) or "- Nothing yet."
    thread = "\n".join(f"{p.name if l.who == 'player' else first}: {l.text}" for l in req.thread[-10:])
    plans = "\n".join(f"- {x}" for x in req.plans) or "- Nothing arranged today."
    return [
        {"role": "system", "content": f"You are {a.name} ({a.pronouns}), a character in a college life game set at {req.university}, "
            "answering a text message. Stay in character. Never mention being an AI or a game. Reply only with JSON."},
        {"role": "user", "content": f"Persona: {a.persona}\nTexting style: {a.speech}\n"
            + (f"Values: {a.values}\n" if a.values else "")
            + f"Right now: day {req.day}, {fmt_time(req.minute)}" + (f", you are {a.activity}" if a.activity else "") + ".\n"
            f"Texting with {p.name} ({p.pronouns}). Relationship: {a.rel}/100. Your note on them: {a.note}\n"
            f"What you remember about {p.name}:\n{memories}\n"
            f"Plans with {p.name} today (the game's record; do not change them):\n{plans}\n\n"
            + (f"Earlier in this thread:\n{thread}\n\n" if thread else "")
            + f'{p.name} just texted: "{req.playerText}"\n\n'
            "Rules: casual texting, mostly lowercase, under 30 words. You cannot invite them anywhere, ask favors, agree to "
            "new plans, or promise anything by text; if they ask, say you will talk in person. Mention no clock time that is "
            "not in the plans above. Fit the relationship: warmer if it is high, cooler or brief if it is low.\n"
            'Return {"say": string, "relationship_delta": -1, 0 or 1, "memory": "one short sentence worth remembering, or empty"}.'},
    ]


def passerby_messages(req: PasserbyRequest) -> list[dict]:
    """A passerby's next line. They have no history with the player and no power in the game."""
    b, p = req.passerby, req.player
    transcript = "\n".join(f"{p.name if l.who == 'player' else b.name}: {l.text}" for l in req.history[-10:])
    if not req.playerText:
        now = f"{p.name} ({p.pronouns}) just walked up to you. Greet them in one short line."
    else:
        now = f'{p.name} just said: "{req.playerText}"'
    end = ("This is your last line: you need to go now. Wrap up warmly and say why you have to leave."
           if req.leaving else "Keep the conversation going: answer them, and ask something back if it fits.")
    return [
        {"role": "system", "content": f"You are {b.name} ({b.pronouns}), a {b.year} studying {b.major} at {req.university}, "
            "a person in a college life game. You are not one of the main characters and have never met the player. "
            "Stay in character. Never mention being an AI or a game. Reply only with JSON."},
        {"role": "user", "content": f"Right now: day {req.day}, {fmt_time(req.minute)}"
            + (f", at {req.place}" if req.place else "") + f". You are {b.doing}. You come across as {b.vibe}.\n\n"
            + (f"The conversation so far:\n{transcript}\n\n" if transcript else "")
            + f"{now}\n{end}\n\n"
            "Rules: talk like a real student, casual, one to three sentences, under 45 words. You cannot invite them "
            "anywhere, suggest going somewhere or doing something together, make plans, give them anything, or mention "
            "a clock time. Refer to real people only by role "
            "(a professor, the coach), never by name.\n"
            'Return {"say": string, "replies": [up to 3 short things the player might say next]}.'},
    ]
