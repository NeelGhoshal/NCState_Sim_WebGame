"""Request bodies sent by the TypeScript client. The client owns game state; these are
snapshots of what one call needs. Field names match src/agents/runtime.ts."""
from __future__ import annotations

from pydantic import BaseModel, Field


class Memory(BaseModel):
    day: int
    minute: int
    text: str
    importance: int = 5


class Person(BaseModel):
    name: str = Field(max_length=40)
    pronouns: str = Field(max_length=20)


class AgentCard(BaseModel):
    id: str
    name: str
    pronouns: str
    role: str
    persona: str
    speech: str
    values: str
    semesterGoal: str
    goal: str
    rel: int
    note: str
    activity: str
    minutesLeft: int
    memories: list[Memory] = []
    # What this character follows. Decides which campus happenings they have heard about
    # (ai/app/rag/topics.py). From AgentDef.topics in src/data/agents.ts.
    topics: list[str] = []


class Allowed(BaseModel):
    actions: list[str]
    argsFor: dict[str, list[str]] = {}


class InviteOption(BaseModel):
    id: str
    label: str
    day: int
    start: int


class FactOption(BaseModel):
    id: str
    text: str


class FavorOption(BaseModel):
    id: str
    label: str
    ask: str
    by: int  # deadline, minutes after midnight


class RequestOption(BaseModel):
    """Something the player just asked this character for. The engine has already decided
    whether a yes is possible (canAgree); the model only words the answer."""
    id: str = Field(max_length=80)
    kind: str  # "extension" | "excuse" | "notes"
    label: str = Field(max_length=160)
    ask: str = Field(max_length=400)
    canAgree: bool


class GiftOption(BaseModel):
    id: str
    label: str


class Line(BaseModel):
    who: str  # "player" | "agent"
    text: str = Field(max_length=700)


class Opening(BaseModel):
    """The character walked up to the player and speaks first. The engine chose who, when and why
    (src/engine/approach.ts); `about` is its reason, in its own words."""
    reason: str = Field(max_length=20)  # "reminder" | "missed" | "invite" | "favor" | "news" | "hello"
    about: str = Field(max_length=400)


class OutingOption(BaseModel):
    """Something the engine says the character and the player could go and do together right now."""
    id: str = Field(max_length=40)
    label: str = Field(max_length=120)
    minutes: int = 0  # walk there and back, plus the time there


class TurnRequest(BaseModel):
    university: str
    day: int
    minute: int
    player: Person
    agent: AgentCard
    allowed: Allowed
    invites: list[InviteOption] = []
    facts: list[FactOption] = []
    gift: GiftOption | None = None
    favors: list[FavorOption] = []
    outings: list[OutingOption] = Field(default=[], max_length=10)
    request: RequestOption | None = None
    # True facts from the engine (time and place, the player's classes and plans, where the character
    # goes next). The character may use them and must not contradict them or invent other times.
    context: list[str] = Field(default=[], max_length=14)
    courses: list[str] = Field(default=[], max_length=12)  # course codes that exist (the player's classes)
    # How many reply chips to suggest (more as the conversation goes on), and the ones shown last
    # turn, which are not repeated.
    replyCount: int = Field(default=3, ge=3, le=5)
    shown: list[str] = Field(default=[], max_length=8)
    history: list[Line] = []
    playerText: str = Field(max_length=300)
    opening: Opening | None = None


class ReflectRequest(BaseModel):
    day: int
    agentId: str = ""
    topics: list[str] = []
    player: Person
    agentName: str
    persona: str
    semesterGoal: str
    rel: int
    memoriesToday: list[Memory]
    tomorrowPlans: list[str] = []


class RecapRequest(BaseModel):
    day: int
    player: Person
    yesterday: list[str]
    relationships: list[str]
    today: list[str]


class TextAgent(BaseModel):
    id: str
    name: str
    pronouns: str
    persona: str
    speech: str
    rel: int
    note: str
    memories: list[Memory] = []


class TextPurpose(BaseModel):
    key: str = Field(max_length=80)  # "invite:<id>" or "favor:<id>"
    kind: str                        # "invite" | "favor"
    about: str = Field(max_length=400)  # what the text is for, written by the engine
    sendAt: int
    times: list[int] = []            # the only clock times the text may mention
    scripted: str = Field(max_length=300)  # the scripted text, as a tone example


class TextsRequest(BaseModel):
    university: str
    day: int
    player: Person
    agent: TextAgent
    texts: list[TextPurpose] = Field(max_length=4)


class EpilogueCharacter(BaseModel):
    id: str
    name: str
    rel: int
    note: str


class EpilogueRequest(BaseModel):
    player: Person
    quizScore: int | None
    log: list[str]
    characters: list[EpilogueCharacter]


class VoteChoice(BaseModel):
    id: str = Field(max_length=40)
    label: str = Field(max_length=160)


class Voter(BaseModel):
    id: str = Field(max_length=40)
    name: str = Field(max_length=60)
    persona: str = Field(max_length=600)
    speech: str = Field(default="", max_length=300)
    choice: str = Field(max_length=40)        # the ballot the engine decided
    choiceLabel: str = Field(max_length=160)
    lobbied: str = Field(default="", max_length=160)  # what the player argued for with them, if anything


class VoteReasonsRequest(BaseModel):
    """A club vote the engine has already settled. The model writes one line per voter on why."""
    university: str
    question: str = Field(max_length=200)
    options: list[VoteChoice] = Field(max_length=6)
    result: str = Field(max_length=40)
    voters: list[Voter] = Field(max_length=10)


class TextLine(BaseModel):
    who: str  # "player" | "agent"
    text: str = Field(max_length=300)


class TextReplyAgent(TextAgent):
    activity: str = Field(default="", max_length=160)  # where they are right now, from their schedule
    values: str = Field(default="", max_length=400)


class TextReplyRequest(BaseModel):
    """The player texted a character. The model writes the character's answer; the engine decides
    when it arrives and caps what it can change (src/engine/textchat.ts)."""
    university: str
    day: int
    minute: int
    player: Person
    agent: TextReplyAgent
    thread: list[TextLine] = Field(default=[], max_length=12)
    playerText: str = Field(max_length=200)
    plans: list[str] = Field(default=[], max_length=6)  # what is arranged with the player today, from the engine
    times: list[int] = Field(default=[], max_length=8)   # the only clock times the answer may mention


class Passerby(BaseModel):
    """Someone around campus who is not a main character. Invented by the game from fixed lists."""
    name: str = Field(max_length=40)
    pronouns: str = Field(max_length=20)
    year: str = Field(max_length=40)
    major: str = Field(max_length=60)
    doing: str = Field(max_length=120)  # what they are up to when the player walks up
    vibe: str = Field(max_length=80)    # how they come across


class PasserbyRequest(BaseModel):
    """A quick chat with a passerby. Words only: the engine charges the time and decides when they leave."""
    university: str
    day: int
    minute: int
    place: str = Field(default="", max_length=120)
    player: Person
    passerby: Passerby
    history: list[TextLine] = Field(default=[], max_length=12)
    playerText: str = Field(default="", max_length=300)  # empty: they greet the player
    leaving: bool = False  # the engine says this is their last line
