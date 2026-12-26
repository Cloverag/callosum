"""The scorer and the checker behind `scripts/eval_golden.py`, on made-up data with no database."""

import importlib.util
import pathlib

import pytest

_spec = importlib.util.spec_from_file_location(
    "eval_golden", pathlib.Path(__file__).parents[1] / "scripts" / "eval_golden.py")
golden = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(golden)

CORPUS = [
    {"title": "Notes", "sensitivity": 1, "text": "The launch moved to May.\n\nAsha owns the rollout."},
    {"title": "Pay", "sensitivity": 3, "text": "The salary band is secret."},
]


def question(qid, kind="lookup", text="When is the launch?", level=1, doc="Notes", quote="The launch moved to May."):
    evidence = [] if kind == "no_answer" else [{"doc": doc, "quote": quote}]
    return {"id": qid, "kind": kind, "question": text, "as": level, "expect": [], "evidence": evidence}


def found(*questions, hidden=(), report=("open",)):
    """Problems other than the per-kind minimums, which a tiny set can never meet."""
    out = golden.problems({"open": list(questions), "hidden": list(hidden)}, CORPUS, report)
    return [p for p in out if "needs" not in p]


def test_good_questions_have_no_problems():
    assert found(
        question("1"),
        question("2", "access", "What is the pay?", doc="Pay", quote="The salary band is secret."),
        question("3", "no_answer", "Who is the auditor?"),
    ) == []


def test_bad_evidence_and_access_are_reported():
    assert found(question("1", quote="The launch moved to June.")) == ["open 1: evidence 1: quote not found in its document"]
    assert found(question("1", doc="Pay", quote="salary band")) == ["open 1: evidence 1: the asker may not read this document"]
    assert found(question("1", "access")) == ["open 1: evidence 1: the asker may read this document"]
    assert found(question("1") | {"kind": "no_answer"}) == ["open 1: no_answer must have empty evidence and expect"]


def test_a_quote_split_between_chunks_is_reported(monkeypatch):
    monkeypatch.setattr(golden.ingest, "chunk", lambda text: [])
    assert found(question("1")) == ["open 1: evidence 1: quote is not inside any one chunk"]


def test_repeats_are_found_across_the_sets_and_hidden_text_is_never_shown():
    hidden = [question("1", text="when is the  LAUNCH?", quote="Zebra sentence.")]
    out = found(question("1"), hidden=hidden, report=("hidden",))
    assert out == [
        "hidden 1: id used twice", "hidden 1: same question as open 1",
        "hidden 1: evidence 1: quote not found in its document",
    ]
    assert not any("launch" in p.lower() or "zebra" in p.lower() for p in out)


def test_each_kind_needs_its_minimum():
    enough = [question(f"{k}{i}", k, f"{k} {i}") for k in golden.KINDS for i in range(6)]
    short = golden.problems({"hidden": enough[1:]}, CORPUS, ("hidden",))
    assert "hidden: kind lookup has 5 questions, needs 6" in short
    assert not any("kind exact has" in p for p in short)


def test_score_ranks_recall_and_best_share():
    quotes = ["The launch moved to May.", "Asha owns the rollout."]
    readable = [quotes[0], quotes[1], "Nothing here."]
    row = golden.score(quotes, ["Nothing here.", quotes[0], "other", quotes[1]], readable)
    assert (row["first"], row["in3"], row["in8"], row["rr"]) == (False, True, True, 0.5)
    assert (row["found3"], row["found8"], row["right3"], row["shown3"], row["best3"]) == (1, 2, 1, 3, 2)


def test_summarize_totals_over_questions():
    hit = golden.score(["May"], ["May"], ["May"]) | {"kind": "lookup", "ms": 10}
    miss = golden.score(["May"], ["June"], ["May"]) | {"kind": "lookup", "ms": 30}
    f = golden.summarize([hit, miss])
    assert (f["first"], f["recall_8"], f["mrr"], f["precision_3"], f["best_precision_3"]) == (0.5, 0.5, 0.5, 0.5, 1.0)
    assert (f["median_ms"], f["slowest_ms"]) == (20, 30)
    assert golden.summarize([]) == {"questions": 0}


def test_the_real_set_passes_check():
    files = [golden.GOLDEN / name for name in ("corpus.json", "open.jsonl", "hidden.jsonl")]
    if not all(f.exists() for f in files):
        pytest.skip("eval/golden is not written yet")
    assert golden.check(None) == 0
