"""The scorer and the checker behind `scripts/eval_golden.py`, on made-up data with no database."""

import importlib.util
import pathlib
import sys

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
    assert (row["found3"], row["found8"], row["right3"], row["of3"], row["best3"]) == (1, 2, 1, 3, 2)


def test_summarize_totals_over_questions():
    hit = golden.score(["May"], ["May"], ["May"]) | {"kind": "lookup", "ms": 10}
    miss = golden.score(["May"], ["June"], ["May"]) | {"kind": "lookup", "ms": 30}
    f = golden.summarize([hit, miss])
    assert (f["first"], f["recall_8"], f["mrr"], f["precision_3"], f["best_precision_3"]) == (0.5, 0.5, 0.5, 0.5, 1.0)
    assert (f["median_ms"], f["slowest_ms"]) == (20, 30)
    assert golden.summarize([]) == {"questions": 0}
    fourth = golden.score(["May"], ["a", "b", "c", "May"], ["May", "a", "b", "c"]) | {"kind": "lookup", "ms": 1}
    f = golden.summarize([fourth])
    assert (f["first"], f["in_first_3"], f["in_first_8"], f["recall_3"], f["recall_8"]) == (0, 0, 1, 0, 1)
    # One right passage and nothing else is a third of what could be shown, not all of it.
    assert golden.summarize([golden.score(["May"], ["May"], ["May", "a", "b"]) | {"kind": "lookup", "ms": 1}])["precision_3"] == 1 / 3


def test_the_real_set_passes_check():
    files = [golden.GOLDEN / name for name in ("corpus.json", "open.jsonl", "hidden.jsonl")]
    if not all(f.exists() for f in files):
        pytest.skip("eval/golden is not written yet")
    try:
        result = golden.check(None)
    except Exception as exc:
        pytest.fail(type(exc).__name__, pytrace=False)  # a traceback would show the hidden question
    assert result == 0


@pytest.fixture
def searched(monkeypatch):
    """`search` on two questions with a made-up store. Call it with what each search finds."""
    from contextlib import contextmanager

    from callosum import retrieve, store

    asked = [question("1"), question("2", "access", "What is the pay?", doc="Pay", quote="The salary band is secret.")]
    chunks = [{"id": i, "text": d["text"], "sensitivity": d["sensitivity"]} for i, d in enumerate(CORPUS)]

    class Conn:
        def execute(self, sql):
            rows = [{"n": 0}] if "count" in sql else [{"title": d["title"]} for d in CORPUS] if "title" in sql else chunks
            return type("R", (), {"fetchall": lambda _s: rows, "fetchone": lambda _s: rows[0]})()

    @contextmanager
    def pg():
        yield Conn()

    monkeypatch.setattr(golden, "read_questions", lambda _name: asked)
    monkeypatch.setattr(golden, "read_corpus", lambda: CORPUS)
    monkeypatch.setattr(store, "pg", pg)
    monkeypatch.setattr(store, "neo", lambda: type("D", (), {"close": lambda _s: None})())

    def run(found, embed=lambda *_a, **_k: [[0.0]], name="open", save=None):
        monkeypatch.setattr(retrieve, "embed", embed)

        def gather(_conn, _driver, words, *_a, **_k):
            try:
                retrieve.embed([words])
            except RuntimeError as exc:
                print(exc, file=sys.stderr)  # as vector_search does, which then goes on by words
            return [], [retrieve.Evidence(0, d["title"], d["text"], "vector") for d in CORPUS if d["title"] in found], 0

        monkeypatch.setattr(retrieve, "gather", gather)
        monkeypatch.setattr(sys, "argv", ["eval_golden.py", "search", name, *(["--save", str(save)] if save else [])])
        return golden.main()

    return run


def test_search_reports_and_a_leak_fails_the_run(searched, capsys):
    assert searched(["Notes"]) == 0
    assert "first 100%" in capsys.readouterr().out
    # The store may call the document public; the corpus says who may read it.
    assert searched(["Notes", "Pay"]) == 1


def test_a_failed_embedding_is_not_a_result(searched, tmp_path, capsys):
    def down(*_a, **_k):
        raise RuntimeError("no model")

    out = tmp_path / "run.json"
    with pytest.raises(SystemExit, match="2 questions could not be embedded"):
        searched(["Notes"], down, save=out)
    assert not out.exists() and capsys.readouterr().out == ""


def test_nothing_of_a_hidden_question_is_printed(searched, capsys):
    def names_it(texts, **_k):
        raise RuntimeError(f"cannot embed {texts}")

    def breaks_on_it(texts, **_k):
        raise ValueError(f"cannot read {texts}")  # nothing in search catches this one

    for fault in (names_it, breaks_on_it):
        with pytest.raises(SystemExit) as stopped:
            searched(["Notes"], fault, "hidden")
        out = capsys.readouterr()
        assert "launch" not in (out.out + out.err + str(stopped.value)).lower() and stopped.value.__cause__ is None


def test_a_check_that_breaks_names_no_question(monkeypatch):
    def broken(*_a, **_k):
        raise AttributeError("SECRET QUESTION")

    monkeypatch.setattr(golden, "check", broken)
    monkeypatch.setattr(sys, "argv", ["eval_golden.py", "check", "open"])
    with pytest.raises(SystemExit, match="^check failed: AttributeError$"):
        golden.main()


def test_a_review_is_saved_at_once_and_goes_on_where_it_stopped(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(golden, "GOLDEN", tmp_path)
    monkeypatch.setattr(golden, "read_corpus", lambda: [d | {"date": "2025-01-01"} for d in CORPUS])
    asked = [question(str(i), kind) | {"answer": "May.", "checked_by": ""} for i, kind in enumerate(["lookup", "lookup", "exact"])]
    path = tmp_path / "open.jsonl"
    path.write_text("".join(golden.json.dumps(q) + "\n" for q in asked), encoding="utf-8")

    replies = iter(["huh", "y", "n", "It is June", "q"])
    monkeypatch.setattr("builtins.input", lambda _prompt: next(replies))
    golden.review("open", "Asha")
    first, second, third = golden.read_questions("open")
    assert first == asked[0] | {"checked_by": "Asha"} and second == asked[1]  # an exact one came before it
    assert third == asked[2] | {"problem": "It is June (Asha)"}
    assert ">>>The launch moved to May.<<<" in capsys.readouterr().out
    assert golden.to_review([first, second, third]) == [second]
    assert "open 2: a person found it wrong: It is June (Asha)" in found(first, second | {"question": "b?"}, third | {"question": "c?"})
