"""The scorer behind `scripts/eval_notes.py`, with no model: a wrong scorer would pass a bad model."""

import importlib.util
import pathlib
import re

import pytest

from callosum import ingest, llm
from meridian import notes

_spec = importlib.util.spec_from_file_location(
    "eval_notes", pathlib.Path(__file__).parents[1] / "scripts" / "eval_notes.py")
eval_notes = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(eval_notes)
CASES = eval_notes.load()


def _reply(monkeypatch, *items):
    """A model that lists `items` for whichever part of the notes contains them."""
    def structured(_system, user, output, temperature=None):
        return output(suggestions=[i for i in items if i["quote"] in user])

    monkeypatch.setattr(llm, "structured", structured)


def _item(want, **changes):
    return {"kind": want["kind"], "text": "x", "quote": want["near"][0], "person": want.get("person"),
            "stance": want.get("stance")} | changes


@pytest.mark.parametrize("name", CASES)
def test_every_known_answer_is_in_its_meeting_once_and_apart_from_the_traps(name):
    case = CASES[name]
    wanted = [p for want in case["expect"] for p in want["near"]]
    traps = [n["near"] for n in case["never"]]
    for phrase in wanted + traps:
        assert case["text"].count(phrase) == 1, phrase
    # A quote may be a whole paragraph, so one holding both would be scored as a trap.
    for paragraph in re.split(r"\n\s*\n", case["text"]):
        assert not (any(p in paragraph for p in wanted) and any(p in paragraph for p in traps)), paragraph


def test_the_long_meeting_is_read_in_more_than_one_part():
    assert len(ingest.chunk(CASES["06_long_meeting"]["text"])) > 1


@pytest.mark.parametrize("name", CASES)
def test_perfect_answers_score_perfectly(monkeypatch, name):
    case = CASES[name]
    _reply(monkeypatch, *(_item(w) for w in case["expect"]))
    result = eval_notes.measure(case)
    assert len(result.pop("found")) == len(case["expect"])
    assert not any(result.values()), result


def test_each_kind_of_mistake_is_counted(monkeypatch):
    case = CASES["02_traps"]
    ben, omar, auditors = case["expect"]
    _reply(
        monkeypatch, _item(ben, stance="OPPOSED"), _item(auditors, person="Dana"),
        _item(omar, kind="decision"),
        {"kind": "position", "text": "x", "quote": "I can't say I'm against it", "person": "Lucia", "stance": "SUPPORTED"},
    )
    # An invented quote is in no part of the notes, so `_reply` would never send it.
    real = llm.structured
    monkeypatch.setattr(llm, "structured", lambda s, u, o, temperature=None: o(suggestions=[
        *real(s, u, o).suggestions, notes._Candidate(kind="decision", text="x", quote="Nobody said this")]))
    result = eval_notes.measure(case)
    assert {k: len(v) for k, v in result.items()} == {
        "found": 0, "missed": 3, "never": 1, "reversed": 1, "wrong_person": 1, "extra": 1, "refused": 1, "unread": 0,
    }


def test_anything_suggested_from_an_empty_meeting_is_a_mistake(monkeypatch):
    _reply(monkeypatch, {"kind": "decision", "text": "x", "quote": "Sales were flat in June"})
    assert len(eval_notes.measure(CASES["04_nothing_to_record"])["never"]) == 1


def test_a_part_the_model_could_not_read_is_reported(monkeypatch):
    def down(*_a, **_k):
        raise RuntimeError("provider down")

    monkeypatch.setattr(llm, "structured", down)
    result = eval_notes.measure(CASES["01_clear_board"])
    assert result["unread"] == ["RuntimeError: provider down"] and len(result["missed"]) == 4
