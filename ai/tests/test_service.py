import json

import pytest
from fastapi.testclient import TestClient

from app.config import pick_provider
from app.gateway import ChatResult
from app.main import create_app
from app.models import Allowed
from app.validate import Invalid, extract_json, validate_reflection, validate_turn

ALLOWED = Allowed(actions=["none", "end_conversation", "invite", "share_info"], argsFor={"invite": ["jordan_meeting"], "share_info": ["a", "b"]})


# ------------------------------------------------------------------ validation

def test_accepts_well_formed_turn():
    t, w = validate_turn('{"say":"Hey!","action":"invite","action_arg":"jordan_meeting","relationship_delta":2,"replies":["a","b","c"],"memory":"met"}', ALLOWED)
    assert t.action == "invite" and t.action_arg == "jordan_meeting" and not w


def test_strips_fences_and_think_blocks():
    assert extract_json('<think>hmm</think>```json\n{"say":"x"}\n```') == {"say": "x"}


def test_downgrades_disallowed_action():
    t, w = validate_turn('{"say":"Take my money","action":"give_money","relationship_delta":1}', ALLOWED)
    assert t.action == "none" and len(w) == 1


def test_args_downgraded_or_filled():
    t, _ = validate_turn('{"say":"x","action":"share_info","action_arg":"zzz"}', ALLOWED)
    assert t.action == "none"
    t, _ = validate_turn('{"say":"x","action":"invite","action_arg":"party"}', ALLOWED)
    assert t.action_arg == "jordan_meeting"


def test_clamps_relationship_delta():
    t, _ = validate_turn('{"say":"x","relationship_delta":40}', ALLOWED)
    assert t.relationship_delta == 3


def test_rejects_missing_say_and_prose():
    with pytest.raises(Invalid):
        validate_turn('{"action":"none"}', ALLOWED)
    with pytest.raises(Invalid):
        validate_turn("sure! here you go", ALLOWED)


def test_reflection_importance_clamped():
    assert validate_reflection('{"summary":"Good day.","importance":"12"}')["importance"] == 10


# ------------------------------------------------------------------ provider selection

def test_provider_selection_order():
    assert pick_provider({}) is None
    assert pick_provider({"GROQ_API_KEY": "k"}).name == "groq"
    assert pick_provider({"OPENROUTER_API_KEY": "k"}).name == "openrouter"
    assert pick_provider({"LLM_PROVIDER": "ollama"}).name == "ollama"
    assert pick_provider({"LLM_PROVIDER": "groq"}) is None  # no key
    assert pick_provider({"GROQ_API_KEY": "k", "LLM_MODEL_SMALL": "m"}).models["small"] == "m"


# ------------------------------------------------------------------ endpoints

TURN_REQ = {
    "university": "Test U", "day": 1, "minute": 730,
    "player": {"name": "Alex", "pronouns": "they/them"},
    "agent": {"id": "maya", "name": "Maya Okafor", "pronouns": "she/her", "role": "roommate", "persona": "p", "speech": "s",
              "values": "v", "semesterGoal": "g", "goal": "g", "rel": 50, "note": "n", "activity": "eating", "minutesLeft": 60, "memories": []},
    "allowed": {"actions": ["none", "end_conversation"], "argsFor": {}},
    "history": [], "playerText": "hi",
}
INFO = {"configured": True, "provider": "fake", "models": {"small": "s", "large": "l"}}


def client_with(reply: str | None):
    async def chat(messages, tier, max_tokens=500, temperature=0.8):
        return None if reply is None else ChatResult(reply, "fake", 100, 20)
    return TestClient(create_app(chat=chat, provider_info=INFO))


def test_status():
    assert client_with("{}").get("/api/llm/status").json()["provider"] == "fake"


def test_turn_ok_and_usage():
    r = client_with(json.dumps({"say": "Hey!", "action": "invite", "relationship_delta": 9})).post("/api/agent/turn", json=TURN_REQ).json()
    assert r["ok"] and r["turn"]["action"] == "none" and r["turn"]["relationship_delta"] == 3
    assert r["usage"] == {"tier": "small", "calls": 1, "promptTokens": 100, "completionTokens": 20}


def test_turn_invalid_output_reports_failure():
    r = client_with("I am not JSON").post("/api/agent/turn", json=TURN_REQ).json()
    assert r["ok"] is False and r["usage"]["calls"] == 1


def test_turn_model_down():
    r = client_with(None).post("/api/agent/turn", json=TURN_REQ).json()
    assert r["ok"] is False and r["usage"]["calls"] == 0


def test_turn_filters_player_input():
    r = client_with('{"say":"x"}').post("/api/agent/turn", json={**TURN_REQ, "playerText": "kys"}).json()
    assert r["ok"] and r.get("filtered")


def test_unconfigured_service_never_calls_model():
    async def chat(*a, **k):
        raise AssertionError("should not be called")
    c = TestClient(create_app(chat=chat, provider_info={"configured": False, "provider": None, "models": None}))
    assert c.post("/api/agent/turn", json=TURN_REQ).json()["ok"] is False


def test_recap_and_epilogue():
    c = client_with('{"recap":"Previously, things.","hook":"Today."}')
    r = c.post("/api/director/recap", json={"day": 2, "player": TURN_REQ["player"], "yesterday": [], "relationships": [], "today": []}).json()
    assert r["ok"] and r["recap"].startswith("Previously")
    c = client_with('{"closing":"The end.","characters":{"maya":"Friends.","ghost":"x"}}')
    r = c.post("/api/director/epilogue", json={"player": TURN_REQ["player"], "quizScore": 80, "log": [],
                                              "characters": [{"id": "maya", "name": "Maya", "rel": 60, "note": "n"}]}).json()
    assert r["ok"] and r["characters"] == {"maya": "Friends."}


# ------------------------------------------------------------------ favors and drafted texts

TEXTS_REQ = {
    "university": "Test U", "day": 1, "player": {"name": "Alex", "pronouns": "they/them"},
    "agent": {"id": "jordan", "name": "Jordan Ellis", "pronouns": "they/them", "persona": "p", "speech": "s",
              "rel": 40, "note": "n", "memories": []},
    "texts": [
        {"key": "invite:jordan_meeting", "kind": "invite", "about": "Interest meeting today from 6:00 PM to 7:00 PM.",
         "sendAt": 780, "times": [1080, 1140], "scripted": "meeting tonight 6pm"},
        {"key": "favor:x", "kind": "favor", "about": "Help with a printer. Needed by 10:00 PM.",
         "sendAt": 840, "times": [1320], "scripted": "help?"},
    ],
}


def test_texts_keeps_valid_drafts_only():
    reply = json.dumps({"texts": {"invite:jordan_meeting": "meeting at 6pm, free pizza", "favor:x": "help me at 3am",
                                  "invite:ghost": "party"}})
    r = client_with(reply).post("/api/agent/texts", json=TEXTS_REQ).json()
    assert r["ok"] and r["texts"] == {"invite:jordan_meeting": "meeting at 6pm, free pizza"}
    assert any("favor:x" in w for w in r["warnings"])
    assert r["usage"]["tier"] == "small"


def test_texts_all_invalid_or_filtered_falls_back():
    r = client_with('{"texts": {"invite:jordan_meeting": "meet at 9pm"}}').post("/api/agent/texts", json=TEXTS_REQ).json()
    assert r["ok"] is False
    r = client_with('{"texts": {"invite:jordan_meeting": "kys"}}').post("/api/agent/texts", json=TEXTS_REQ).json()
    assert r["ok"] is False
    r = client_with(None).post("/api/agent/texts", json=TEXTS_REQ).json()
    assert r["ok"] is False and r["usage"]["calls"] == 0


def test_texts_rejects_too_many():
    many = {**TEXTS_REQ, "texts": TEXTS_REQ["texts"] * 3}
    assert client_with("{}").post("/api/agent/texts", json=many).status_code == 422


def test_clock_times():
    from app.validate import clock_times
    assert clock_times("6pm, 6:30 or 7 am") == {360, 390, 420}
    assert clock_times("20 min on the 3rd floor") == set()


def test_turn_offers_favors_in_prompt():
    from app.models import TurnRequest
    from app import prompts
    req = TurnRequest(**{**TURN_REQ, "allowed": {"actions": ["none", "ask_favor"], "argsFor": {"ask_favor": ["maya_notebook"]}},
                         "favors": [{"id": "maya_notebook", "label": "Bring Maya a notebook", "ask": "Hers is full.", "by": 1320}]})
    system = prompts.turn_messages(req)[0]["content"]
    assert '"maya_notebook"' in system and "10:00 PM" in system and "ask_favor" in system
    t, _ = validate_turn('{"say":"Could you grab me a notebook?","action":"ask_favor","action_arg":"maya_notebook"}', req.allowed)
    assert t.action == "ask_favor" and t.action_arg == "maya_notebook"


# ------------------------------------------------------------------ persuasion and votes

def test_request_in_prompt_and_answer_validated():
    from app.models import TurnRequest
    from app import prompts
    rid = "extension:maya_notebook"
    base = {**TURN_REQ, "allowed": {"actions": ["agree_request", "refuse_request"],
                                    "argsFor": {"agree_request": [rid], "refuse_request": [rid]}},
            "request": {"id": rid, "kind": "extension", "label": "More time: Bring Maya a notebook",
                        "ask": "Until 11:00 PM instead of 10:00 PM.", "canAgree": True}}
    system = prompts.turn_messages(TurnRequest(**base))[0]["content"]
    assert "agree_request" in system and rid in system and "11:00 PM" in system
    # When the engine rules out a yes, the prompt says so and a yes is downgraded by validation.
    no = {**base, "allowed": {"actions": ["refuse_request"], "argsFor": {"refuse_request": [rid]}},
          "request": {**base["request"], "canAgree": False}}
    system = prompts.turn_messages(TurnRequest(**no))[0]["content"]
    assert "not willing" in system
    t, w = validate_turn(f'{{"say":"Sure!","action":"agree_request","action_arg":"{rid}"}}', TurnRequest(**no).allowed)
    assert t.action == "none" and w
    r = client_with(json.dumps({"say": "No, sorry.", "action": "refuse_request", "action_arg": "x"})).post("/api/agent/turn", json=no).json()
    assert r["ok"] and r["turn"]["action"] == "refuse_request" and r["turn"]["action_arg"] == rid


VOTE_REQ = {
    "university": "Test U", "question": "What should the club build?",
    "options": [{"id": "plant", "label": "the plant that tweets"}, {"id": "arm", "label": "a robot arm"}],
    "result": "arm",
    "voters": [
        {"id": "jordan", "name": "Jordan Ellis", "persona": "p", "speech": "fast", "choice": "arm", "choiceLabel": "a robot arm"},
        {"id": "priya", "name": "Priya Nair", "persona": "p", "choice": "arm", "choiceLabel": "a robot arm", "lobbied": ""},
        {"id": "lena", "name": "Lena Fischer", "persona": "p", "choice": "plant", "choiceLabel": "the plant that tweets"},
    ],
}


def test_vote_reasons_keep_only_consistent_lines():
    reply = json.dumps({"reasons": {
        "jordan": "Real engineering, real learning.",
        "priya": "Honestly the plant that tweets was cuter.",   # names an option she did not vote for
        "lena": "It is already half built, at 9pm we would be done.",  # mentions a time
        "ghost": "I was never here.",
    }})
    r = client_with(reply).post("/api/agent/vote_reasons", json=VOTE_REQ).json()
    assert r["ok"] and r["reasons"] == {"jordan": "Real engineering, real learning."}
    assert len(r["warnings"]) == 2 and r["usage"]["tier"] == "small"


def test_vote_reasons_fall_back():
    assert client_with('{"reasons": {}}').post("/api/agent/vote_reasons", json=VOTE_REQ).json()["ok"] is False
    assert client_with(None).post("/api/agent/vote_reasons", json=VOTE_REQ).json()["ok"] is False
    assert client_with('{"reasons": {"jordan": "kys"}}').post("/api/agent/vote_reasons", json=VOTE_REQ).json()["ok"] is False
    too_many = {**VOTE_REQ, "voters": VOTE_REQ["voters"] * 4}
    assert client_with("{}").post("/api/agent/vote_reasons", json=too_many).status_code == 422


# ------------------------------------------------------------------ characters who come over, and text replies

def test_opening_turn_prompts_character_to_speak_first():
    seen = {}

    async def chat(messages, tier, max_tokens=500, temperature=0.8):
        seen["messages"] = messages
        return ChatResult('{"say":"Hey! Got a sec? Come to our interest meeting.","action":"invite","action_arg":"jordan_meeting","relationship_delta":1}', "fake", 100, 20)

    c = TestClient(create_app(chat=chat, provider_info=INFO))
    req = {**TURN_REQ, "playerText": "", "allowed": {"actions": ["none", "invite"], "argsFor": {"invite": ["jordan_meeting"]}},
           "invites": [{"id": "jordan_meeting", "label": "Interest meeting", "day": 1, "start": 1080}],
           "opening": {"reason": "invite", "about": "You want to invite the player to the interest meeting."}}
    r = c.post("/api/agent/turn", json=req).json()
    assert r["ok"] and r["turn"]["action"] == "invite"
    system, user = seen["messages"][0]["content"], seen["messages"][1]["content"]
    assert "walked over to start this conversation" in system and "interest meeting" in system
    assert "Speak first" in user and "says:" not in user


def test_opening_is_optional_and_checked():
    r = client_with('{"say":"hi"}').post("/api/agent/turn", json={**TURN_REQ, "opening": {"reason": "x" * 30, "about": "a"}})
    assert r.status_code == 422


TEXT_REPLY_REQ = {
    "university": "Test U", "day": 2, "minute": 700, "player": {"name": "Alex", "pronouns": "they/them"},
    "agent": {"id": "maya", "name": "Maya Okafor", "pronouns": "she/her", "persona": "p", "speech": "s", "rel": 55, "note": "n",
              "memories": [{"day": 1, "minute": 600, "text": "The player brought me a notebook.", "importance": 6}],
              "activity": "eating lunch", "values": "v"},
    "thread": [{"who": "agent", "text": "dinner tonight? 6pm"}],
    "playerText": "yes! see you then",
    "plans": ["Dinner at Tuffy's: invited for 6:00 PM, the player's answer: accepted"],
    "times": [1080, 1140],
}


def test_text_reply_ok_and_clamped():
    seen = {}

    async def chat(messages, tier, max_tokens=500, temperature=0.8):
        seen["messages"] = messages
        return ChatResult('{"say":"yay. 6 sharp, don\'t be late","relationship_delta":5,"memory":"They said yes to dinner."}', "fake", 80, 15)

    r = TestClient(create_app(chat=chat, provider_info=INFO)).post("/api/agent/text_reply", json=TEXT_REPLY_REQ).json()
    assert r["ok"] and r["reply"]["relationship_delta"] == 1 and r["reply"]["memory"]
    assert r["usage"]["tier"] == "small"
    prompt = seen["messages"][1]["content"]
    assert "notebook" in prompt and "yes! see you then" in prompt and "Tuffy's" in prompt


def test_text_reply_rejects_invented_times_and_bad_output():
    c = client_with('{"say":"come over at 9pm"}')
    assert c.post("/api/agent/text_reply", json=TEXT_REPLY_REQ).json()["ok"] is False
    assert client_with("lol ok").post("/api/agent/text_reply", json=TEXT_REPLY_REQ).json()["ok"] is False
    assert client_with(None).post("/api/agent/text_reply", json=TEXT_REPLY_REQ).json()["ok"] is False


def test_text_reply_filters_player_input():
    r = client_with('{"say":"x"}').post("/api/agent/text_reply", json={**TEXT_REPLY_REQ, "playerText": "kys"}).json()
    assert r["ok"] and r.get("filtered")


def test_validate_text_reply():
    from app.validate import validate_text_reply
    v, _ = validate_text_reply('{"say":"see you at 6","relationship_delta":-4}', [1080])
    assert v["say"] == "see you at 6" and v["relationship_delta"] == -1
    with pytest.raises(Invalid):
        validate_text_reply('{"say":"see you at 7:30"}', [1080])
    with pytest.raises(Invalid):
        validate_text_reply('{"say":""}', [])


PASSERBY_REQ = {
    "university": "Test U", "day": 1, "minute": 610, "place": "the Brickyard",
    "player": {"name": "Alex", "pronouns": "they/them"},
    "passerby": {"name": "Priya", "pronouns": "she/her", "year": "sophomore", "major": "statistics",
                 "doing": "heading to lunch", "vibe": "dry sense of humor"},
    "history": [{"who": "agent", "text": "Oh, hey."}],
    "playerText": "what are you studying?",
}


def test_passerby_ok():
    seen = {}

    async def chat(messages, tier, max_tokens=500, temperature=0.8):
        seen["messages"] = messages
        return ChatResult('{"say":"Stats. Mostly I study the vending machine.","replies":["ha","same","what year?","extra"]}', "fake", 60, 12)

    r = TestClient(create_app(chat=chat, provider_info=INFO)).post("/api/agent/passerby", json=PASSERBY_REQ).json()
    assert r["ok"] and r["line"]["say"].startswith("Stats") and len(r["line"]["replies"]) == 3
    assert r["usage"]["tier"] == "small"
    prompt = seen["messages"][1]["content"]
    assert "heading to lunch" in prompt and "what are you studying?" in prompt and "the Brickyard" in prompt
    assert "Priya" in seen["messages"][0]["content"] and "statistics" in seen["messages"][0]["content"]


def test_passerby_greets_and_says_goodbye():
    seen = {}

    async def chat(messages, tier, max_tokens=500, temperature=0.8):
        seen.setdefault("prompts", []).append(messages[1]["content"])
        return ChatResult('{"say":"Hi!","replies":[]}', "fake", 10, 5)

    c = TestClient(create_app(chat=chat, provider_info=INFO))
    assert c.post("/api/agent/passerby", json={**PASSERBY_REQ, "playerText": "", "history": []}).json()["ok"]
    assert c.post("/api/agent/passerby", json={**PASSERBY_REQ, "leaving": True}).json()["ok"]
    assert "walked up to you" in seen["prompts"][0] and "last line" in seen["prompts"][1]


def test_passerby_rejects_times_and_bad_output():
    assert client_with('{"say":"meet me at 7pm"}').post("/api/agent/passerby", json=PASSERBY_REQ).json()["ok"] is False
    assert client_with('{"replies":["a"]}').post("/api/agent/passerby", json=PASSERBY_REQ).json()["ok"] is False
    assert client_with("not json").post("/api/agent/passerby", json=PASSERBY_REQ).json()["ok"] is False
    assert client_with(None).post("/api/agent/passerby", json=PASSERBY_REQ).json()["ok"] is False


def test_passerby_filters_player_input():
    r = client_with('{"say":"x"}').post("/api/agent/passerby", json={**PASSERBY_REQ, "playerText": "kys"}).json()
    assert r["ok"] and r["filtered"] and r["line"]["say"]


def _turn_prompt(req: dict) -> str:
    seen = {}

    async def chat(messages, tier, max_tokens=500, temperature=0.8):
        seen["system"] = messages[0]["content"]
        return ChatResult('{"say":"Sure, let\'s grab coffee.","action":"go_together","action_arg":"pcj_coffee"}', "fake", 50, 10)

    seen["r"] = TestClient(create_app(chat=chat, provider_info=INFO)).post("/api/agent/turn", json=req).json()
    return seen


def test_turn_offers_only_possible_outings():
    req = {**TURN_REQ, "allowed": {"actions": ["none", "go_together"], "argsFor": {"go_together": ["pcj_coffee"]}},
           "outings": [{"id": "pcj_coffee", "label": "Grab coffee at Port City Java", "minutes": 30}]}
    seen = _turn_prompt(req)
    assert '"pcj_coffee": Grab coffee at Port City Java' in seen["system"]
    assert seen["r"]["turn"]["action"] == "go_together" and seen["r"]["turn"]["action_arg"] == "pcj_coffee"


def test_turn_without_outings_says_not_to_suggest_them():
    seen = _turn_prompt(TURN_REQ)
    assert "cannot go anywhere or do anything together" in seen["system"]
    # Not allowed, so the validator drops the action
    assert seen["r"]["turn"]["action"] == "none"


def _ground(reply: dict, **extra):
    req = {**TURN_REQ, **extra}
    seen = {}

    async def chat(messages, tier, max_tokens=500, temperature=0.8):
        seen["system"], seen["temperature"] = messages[0]["content"], temperature
        return ChatResult(json.dumps(reply), "fake", 50, 10)

    seen["r"] = TestClient(create_app(chat=chat, provider_info=INFO)).post("/api/agent/turn", json=req).json()
    return seen


def test_turn_uses_the_engine_facts_and_runs_cooler():
    seen = _ground({"say": "CH 101 is at 10:15, in Dabney Hall."}, context=["CH 101 Chemistry: 10:15 AM to 11:05 AM in Dabney Hall"])
    assert "Facts about right now" in seen["system"] and "Dabney Hall" in seen["system"]
    assert seen["r"]["ok"] and seen["temperature"] < 0.8


def test_turn_rejects_a_time_the_game_did_not_give():
    assert _ground({"say": "The quiz is at 2pm on Friday."}, context=["CH 101: 10:15 AM in Dabney Hall"])["r"]["ok"] is False
    # A time the player said themselves may be repeated
    assert _ground({"say": "6pm works?"}, playerText="dinner at 6pm?")["r"]["ok"] is True


def test_turn_drops_actions_the_words_do_not_carry_out():
    # Ending without a goodbye
    r = _ground({"say": "Morning. You in CH 101?", "action": "end_conversation"})["r"]
    assert r["turn"]["action"] == "none"
    r = _ground({"say": "Gotta run, see you in class!", "action": "end_conversation"})["r"]
    assert r["turn"]["action"] == "end_conversation"
    # Sharing a fact without saying it
    facts = {"allowed": {"actions": ["none", "share_info"], "argsFor": {"share_info": ["f1"]}},
             "facts": [{"id": "f1", "text": "Tuffy's milkshakes are the best stress cure in Talley."}]}
    assert _ground({"say": "What's your mood today?", "action": "share_info", "action_arg": "f1"}, **facts)["r"]["turn"]["action"] == "none"
    assert _ground({"say": "Honestly? Tuffy's milkshakes cure any stress.", "action": "share_info", "action_arg": "f1"}, **facts)["r"]["turn"]["action"] == "share_info"


def test_turn_cleans_suggested_replies():
    r = _ground({"say": "Rough day?", "replies": ["hi", "Yeah, chem was hard.", "yeah, chem was hard", "Maya: I know", "See you at 9pm"]})["r"]
    assert r["turn"]["replies"] == ["Yeah, chem was hard."]


def test_turn_drops_replies_naming_courses_that_do_not_exist():
    r = _ground({"say": "You in my classes?", "replies": ["Yeah, I'm in your ENG 101.", "Just CH 101.", "Not sure."]}, courses=["CH 101"])["r"]
    assert r["turn"]["replies"] == ["Just CH 101.", "Not sure."]


def test_turn_rejects_a_weekday_the_game_did_not_give():
    ctx = {"context": ["It is Monday. An invitation you may offer: Interest meeting, Monday at 6:00 PM."]}
    assert _ground({"say": "We meet every Thursday at 6 PM."}, **ctx)["r"]["ok"] is False
    assert _ground({"say": "We meet Monday at 6 PM."}, **ctx)["r"]["ok"] is True
    r = _ground({"say": "Come by!", "replies": ["See you Friday!", "See you tonight!"]}, **ctx)["r"]
    assert r["turn"]["replies"] == ["See you tonight!"]


def test_turn_asks_for_more_replies_later_and_skips_the_last_ones():
    seen = _ground({"say": "Rough day?", "replies": ["a", "b", "c", "d", "e", "f"]}, replyCount=5, shown=["b"])
    assert 'exactly 5 different things' in seen["system"] and "picks up something said earlier" in seen["system"]
    assert '"b"' in seen["system"]
    assert seen["r"]["turn"]["replies"] == ["a", "c", "d", "e", "f"]
    first = _ground({"say": "Hi."})
    assert "exactly 3 different things" in first["system"] and "picks up something said earlier" not in first["system"]

