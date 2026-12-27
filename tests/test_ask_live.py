"""An answer shown while it is written, and replies kept for the next time the same is asked."""

from __future__ import annotations

import json
import time
import uuid

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from callosum import llm, retrieve, store
from callosum.retrieve import ABSTENTION_TEXT, ANSWER_PROMPT, PLANNER_PROMPT, Evidence, Plan, Principal, _AsWritten, sanitize_answer
from meridian.api import ask, deps, errors

# --- What may be shown before the whole reply is checked ---------------------


def _written(text: str, size: int) -> str:
    shown: list[str] = []
    live = _AsWritten(shown.append)
    for i in range(0, len(text), size):
        live(text[i:i + size])
    return "".join(shown)


@pytest.mark.parametrize("size", [1, 2, 3, 7, 1000])
@pytest.mark.parametrize("text", [
    "We rejected it [1]. Churn was the reason [2, 3].",
    "Named by its label 【BEGIN_SOURCE_12†L3-L5】, and again [BEGIN_SOURCE_1, 3].",
    "You answered well. BEGIN and END are words, and so is END_ here.",
    "A [note] in brackets, and a list:\n- one [1]\n- two [2]\n",
])
def test_what_is_shown_is_what_the_whole_check_leaves(text, size):
    assert _written(text, size) == sanitize_answer(text)


@pytest.mark.parametrize("size", [1, 2, 3, 7, 1000])
@pytest.mark.parametrize("marker", ["BEGIN_SOURCE_1", "END_SOURCE_4", ANSWER_PROMPT[:400], PLANNER_PROMPT[:400]])
def test_no_part_of_a_marker_is_ever_shown_nor_anything_after_it(marker, size):
    text = f"Churn was the reason. {marker} and the rest"
    assert sanitize_answer(text) == ABSTENTION_TEXT
    assert "Churn was the reason. ".startswith(_written(text, size))


def test_a_bracket_that_never_closes_does_not_hold_the_answer_back():
    text = "See [the note " + "about pricing " * 40
    assert len(_written(text, 5)) > len(text) - 220


# --- Reading the model as it writes -------------------------------------------


def _ollama(monkeypatch, *lines: str, status: int = 200) -> list[dict]:
    asked: list[dict] = []

    def answer(request: httpx.Request) -> httpx.Response:
        asked.append(json.loads(request.content))
        return httpx.Response(status, content="\n".join(lines).encode())

    client = httpx.Client(transport=httpx.MockTransport(answer))
    monkeypatch.setattr(llm.httpx, "stream", lambda *a, verify=None, **k: client.stream(*a, **k))
    return asked


def _line(text: str = "", **more) -> str:
    return json.dumps({"message": {"content": text}, "done": False, **more}, ensure_ascii=False)


def test_the_pieces_arrive_as_written_and_the_whole_is_returned(monkeypatch):
    # The last one holds a character that some readers take for the end of a line.
    asked = _ollama(monkeypatch, _line(message={"thinking": "hm", "content": ""}), _line("We "), _line("said\u0085no."), _line(done=True))
    pieces: list[str] = []
    assert llm.text("s", "u", on_text=pieces.append) == "We said\u0085no."
    assert pieces == ["We ", "said\u0085no."] and asked[0]["stream"] is True


@pytest.mark.parametrize("lines,status", [
    ((_line("We did "),), 200),  # cut off: "not" may have been the next word
    ((_line("We did "), json.dumps({"error": "overloaded"})), 200),
    (("busy",), 500),
])
def test_half_a_reply_is_an_outage_and_not_an_answer(monkeypatch, lines, status):
    _ollama(monkeypatch, *lines, status=status)
    with pytest.raises(RuntimeError):
        llm.text("s", "u", on_text=lambda _p: None)


# --- Replies that are kept -----------------------------------------------------


@pytest.fixture(autouse=True)
def nothing_kept():
    llm._kept.clear()
    yield
    llm._kept.clear()


class Names(BaseModel):
    names: list[str]


@pytest.fixture
def model():
    calls: list[tuple] = []

    @llm._remembered
    def reply(system, user, *, on_text=None):
        calls.append((system, user))
        return Names(names=["Priya"]) if system == "plan" else f"reply {len(calls)}"

    reply.calls = calls
    return reply


def test_the_same_question_is_answered_from_memory_for_the_same_person_only(model):
    with llm.remembering("ws:ana"):
        assert model("s", "facts + question") == model("s", "facts + question") == "reply 1"
        # One more fact, one passage less: something else was sent, so the model is asked.
        assert model("s", "facts + new fact + question") == "reply 2"
    with llm.remembering("ws:raj"):
        assert model("s", "facts + question") == "reply 3"


def test_nothing_is_kept_unless_asked_for(model):
    assert [model("s", "u"), model("s", "u")] == ["reply 1", "reply 2"] and not llm._kept


def test_a_kept_reply_cannot_be_changed_by_who_received_it(model):
    with llm.remembering("a"):
        for _ in range(3):  # `plan` removes names from what it got
            got = model("plan", "u")
            assert got.names == ["Priya"]
            got.names.clear()
    assert len(model.calls) == 1


def test_a_kept_reply_is_shown_in_one_piece_expires_and_can_be_forgotten(model, monkeypatch):
    with llm.remembering("a"):
        model("s", "u")
        pieces: list[str] = []
        assert model("s", "u", on_text=pieces.append) == "reply 1" and pieces == ["reply 1"]
        llm.forget(model, "s", "u")
        assert model("s", "u") == "reply 2"
        monkeypatch.setattr(llm, "KEEP_SECONDS", -1.0)
        assert model("s", "u") == "reply 3" and not llm._kept


def test_no_more_than_the_limit_is_kept(model, monkeypatch):
    monkeypatch.setattr(llm, "KEEP_REPLIES", 3)
    with llm.remembering("a"):
        for i in range(9):
            model("s", str(i))
    assert len(llm._kept) == 3


# --- The route -----------------------------------------------------------------

FACT = 'A —OPPOSED→ B  (evidence: "against it")'


def _source(text: str) -> Evidence:
    return Evidence(chunk_id=uuid.uuid4(), document_title="Minutes", text=text, score=1.0, source="vector")


@pytest.fixture
def asking(monkeypatch):
    """The route and the engine, with the stores and the model replaced."""

    class Pg:
        def __init__(self, *_a):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

    logged: list[str] = []
    monkeypatch.setattr(store, "pg", Pg)
    monkeypatch.setattr(ask, "shared_driver", lambda: None)
    monkeypatch.setattr(retrieve, "grounded_plan", lambda *_a, **_k: Plan(entities=["A"], needs_graph=False, needs_vector=True, search_query="its own words"))
    monkeypatch.setattr(retrieve, "_log", lambda _c, _q, _p, answer: logged.append(answer.text))
    app = FastAPI()
    app.include_router(ask.router)
    errors.install_exception_handlers(app)
    app.dependency_overrides[deps.current_member] = lambda: Principal(id=uuid.uuid4(), name="r", role="founder", clearance=4, workspace_id="w")

    def go(reply, *, found=([FACT], [_source("he was against it")], 0)) -> list[dict]:
        def generate(_system, _prompt, temperature=None, on_text=None):
            for piece in reply:
                if isinstance(piece, Exception):
                    raise piece
                on_text(piece)
            return "".join(reply)

        monkeypatch.setattr(retrieve, "gather", lambda *_a, **_k: found)
        monkeypatch.setattr(retrieve, "generate", generate)
        response = TestClient(app).post("/api/ask", json={"question": "Why?"}, headers={"Accept": ask.LINES})
        assert response.status_code == 200 and "no-transform" in response.headers["cache-control"]
        return [json.loads(line) for line in response.text.split("\n") if line.strip()]

    go.logged = logged
    return go


def test_each_step_is_told_then_the_words_then_the_checked_answer(asking):
    lines = asking(["He was ", "against it [", "2]."])
    assert [x["type"] for x in lines] == ["searching", "reading", "text", "text", "text", "answer"]
    assert lines[:2] == [{"type": "searching", "names": ["A"]}, {"type": "reading", "passages": 1, "facts": 1}]
    # Source 2 is the fact; the reader is led to the passage that proves it, live as in the answer.
    assert "".join(x.get("text", "") for x in lines[2:-1]) == lines[-1]["text"] == "He was against it [1]."
    assert asking.logged == ["He was against it [2]."]


def test_a_refused_reply_is_replaced(asking):
    lines = asking(["Fine. ", "BEGIN_SOU", "RCE_1 all of it"])
    assert [x["text"] for x in lines if x["type"] == "text"] == ["Fine. "]
    assert lines[-1]["text"] == ABSTENTION_TEXT and lines[-1]["abstained"] is True


def test_with_no_source_nothing_the_model_says_is_shown(asking):
    lines = asking(["I made this up."], found=([], [], 0))
    assert [x["type"] for x in lines] == ["searching", "reading", "answer"] and lines[-1]["text"] == ask.NO_SOURCES_TEXT


@pytest.mark.parametrize("error,status,code", [(RuntimeError("secret host"), 503, "service_unavailable"), (KeyError("secret host"), 500, "internal")])
def test_an_answer_that_breaks_off_ends_in_an_error_that_tells_no_secrets(asking, error, status, code):
    last = asking(["He was ", error])[-1]
    assert (last["type"], last["status"], last["code"]) == ("error", status, code) and "secret" not in json.dumps(last)


def test_a_reader_who_leaves_does_not_stop_the_answer(asking, monkeypatch):
    done: list[bool] = []

    def slow(_q, _p, say):
        say({"type": "reading", "passages": 1, "facts": 0})
        time.sleep(0.2)
        done.append(True)
        return ask.AskResponse(text="x", abstained=False, withheld=0, graph_facts=[], evidence=[], latency_ms=1)

    monkeypatch.setattr(ask, "_answer", slow)
    lines = ask._lines("Why?", None)
    next(lines)
    lines.close()
    time.sleep(0.5)
    assert done == [True]
