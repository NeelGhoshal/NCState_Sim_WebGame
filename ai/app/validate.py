"""Model output is untrusted. Parse and check it before anything goes back to the game.
Mirrors src/agents/schema.ts, which the client runs again as a second guard."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from .models import Allowed


class Invalid(ValueError):
    pass


def extract_json(raw: str) -> dict[str, Any]:
    text = re.sub(r"<think>[\s\S]*?</think>", "", raw).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise Invalid("no JSON object found")
    try:
        obj = json.loads(text[start : end + 1])
    except json.JSONDecodeError as e:
        raise Invalid(f"bad JSON: {e}") from e
    if not isinstance(obj, dict):
        raise Invalid("not an object")
    return obj


def _str(v: Any, limit: int) -> str:
    return v.strip()[:limit] if isinstance(v, str) else ""


def _int(v: Any, lo: int, hi: int, default: int) -> int:
    try:
        return max(lo, min(hi, round(float(v))))
    except (TypeError, ValueError):
        return default


@dataclass
class Turn:
    say: str
    action: str = "none"
    action_arg: str = ""
    relationship_delta: int = 0
    replies: list[str] = field(default_factory=list)
    memory: str = ""


def validate_turn(raw: str, allowed: Allowed) -> tuple[Turn, list[str]]:
    obj = extract_json(raw)
    warnings: list[str] = []
    say = _str(obj.get("say"), 600)
    if not say:
        raise Invalid('missing "say"')
    action = _str(obj.get("action"), 40) or "none"
    arg = _str(obj.get("action_arg"), 60)
    if action not in allowed.actions:
        warnings.append(f'action "{action}" not allowed; using none')
        action, arg = "none", ""
    elif action in allowed.argsFor:
        options = allowed.argsFor[action]
        if arg not in options:
            if len(options) == 1:
                arg = options[0]
            else:
                warnings.append(f'arg "{arg}" not valid for {action}; using none')
                action, arg = "none", ""
    else:
        arg = ""
    replies_raw = obj.get("replies")
    replies = [r for r in (_str(x, 90) for x in replies_raw) if r][:3] if isinstance(replies_raw, list) else []
    return Turn(
        say=say,
        action=action,
        action_arg=arg,
        relationship_delta=_int(obj.get("relationship_delta"), -3, 3, 0),
        replies=replies,
        memory=_str(obj.get("memory"), 200),
    ), warnings


def validate_reflection(raw: str) -> dict[str, Any]:
    o = extract_json(raw)
    summary = _str(o.get("summary"), 300)
    if not summary:
        raise Invalid("missing summary")
    return {
        "summary": summary,
        "importance": _int(o.get("importance"), 1, 10, 5),
        "note": _str(o.get("relationship_note"), 160),
        "goal": _str(o.get("tomorrow_goal"), 200),
        "text": _str(o.get("text_player"), 280),
    }


_CLOCK = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b", re.I)


def clock_times(text: str) -> set[int]:
    """Clock times mentioned in text, as minutes into a 12-hour cycle (so 6pm and 6:00 match)."""
    out = set()
    for m in _CLOCK.finditer(text):
        h, mm = (m.group(1), m.group(2)) if m.group(1) else (m.group(4), m.group(5))
        h, mm = int(h), int(mm or 0)
        if 1 <= h <= 24 and mm < 60:
            out.add((h % 12) * 60 + mm)
    return out


def validate_texts(raw: str, purposes: list) -> tuple[dict[str, str], list[str]]:
    """Keeps only drafts for the texts that were asked for, of sane length, that mention no
    clock time the engine did not give. A dropped draft falls back to the scripted text."""
    o = extract_json(raw)
    src = o.get("texts") if isinstance(o.get("texts"), dict) else o
    out: dict[str, str] = {}
    warnings: list[str] = []
    for t in purposes:
        body = _str(src.get(t.key), 240).strip("\"' ")
        if not body:
            warnings.append(f"{t.key}: missing")
            continue
        allowed = {m % 720 for m in t.times} | clock_times(t.about)
        if not clock_times(body) <= allowed:
            warnings.append(f"{t.key}: mentions a time the game did not give")
            continue
        out[t.key] = body
    if not out:
        raise Invalid("no usable texts")
    return out, warnings


def validate_recap(raw: str) -> dict[str, str]:
    o = extract_json(raw)
    recap = _str(o.get("recap"), 700)
    if not recap:
        raise Invalid("missing recap")
    return {"recap": recap, "hook": _str(o.get("hook"), 300)}


def validate_epilogue(raw: str, ids: list[str]) -> dict[str, Any]:
    o = extract_json(raw)
    closing = _str(o.get("closing"), 1200)
    if not closing:
        raise Invalid("missing closing")
    src = o.get("characters") if isinstance(o.get("characters"), dict) else {}
    chars = {i: line for i in ids if (line := _str(src.get(i), 300))}
    return {"closing": closing, "characters": chars}


def validate_vote_reasons(raw: str, options: list, voters: list) -> tuple[dict[str, str], list[str]]:
    """One short line per voter. Keeps lines only for voters in the request, with no clock times,
    never naming an option other than the one that voter chose: the engine fixed the ballots, and a
    reason cannot change or contradict them. Mirrors validateVoteReasons in src/agents/schema.ts."""
    o = extract_json(raw)
    src = o.get("reasons") if isinstance(o.get("reasons"), dict) else o
    out: dict[str, str] = {}
    warnings: list[str] = []
    for v in voters:
        line = _str(src.get(v.id), 140).strip("\"' ")
        if not line:
            continue
        lower = line.lower()
        if any(opt.id != v.choice and opt.label.lower() in lower for opt in options):
            warnings.append(f"{v.id}: names an option they did not vote for")
            continue
        if clock_times(line):
            warnings.append(f"{v.id}: mentions a time")
            continue
        out[v.id] = line
    if not out:
        raise Invalid("no usable reasons")
    return out, warnings


def validate_text_reply(raw: str, times: list[int]) -> tuple[dict[str, Any], list[str]]:
    """A character's text answer: words, a nudge of at most one relationship point, a memory.
    Rejects an answer that mentions a clock time the engine did not give (it could promise a plan
    that does not exist). Mirrors validateTextReply in src/agents/schema.ts."""
    o = extract_json(raw)
    say = _str(o.get("say"), 240).strip("\"' ")
    if not say:
        raise Invalid('missing "say"')
    allowed = {m % 720 for m in times}
    if not clock_times(say) <= allowed:
        raise Invalid("mentions a time the game did not give")
    return {
        "say": say,
        "relationship_delta": _int(o.get("relationship_delta"), -1, 1, 0),
        "memory": _str(o.get("memory"), 200),
    }, []


def validate_passerby(raw: str) -> dict[str, Any]:
    """A passerby's line: words and suggested replies, nothing the game applies. Rejects a line that
    names a clock time (it could promise a plan that does not exist). Mirrors validatePasserby in
    src/agents/schema.ts."""
    o = extract_json(raw)
    say = _str(o.get("say"), 300).strip("\"' ")
    if not say:
        raise Invalid('missing "say"')
    if clock_times(say):
        raise Invalid("mentions a clock time")
    raw_replies = o.get("replies")
    replies = [r for r in (_str(x, 90) for x in raw_replies) if r][:3] if isinstance(raw_replies, list) else []
    return {"say": say, "replies": replies}
