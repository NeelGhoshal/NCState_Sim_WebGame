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
