"""The checker behind `scripts/eval_support.py`, with no model: a wrong checker would pass a bad answer."""

import importlib.util
import pathlib
import sys

from callosum import llm

_spec = importlib.util.spec_from_file_location(
    "eval_support", pathlib.Path(__file__).parents[1] / "scripts" / "eval_support.py")
tool = sys.modules["eval_support"] = importlib.util.module_from_spec(_spec)  # pydantic looks the module up
_spec.loader.exec_module(tool)


def test_split_keeps_abbreviations_amounts_lists_and_tables():
    answer = (
        "## What was decided\n"
        "Here is what I found:\n"
        "Dr. Rao of Acme Inc. approved $12.0M at 3.5% [1]. It was final. [2]\n"
        "- **Opposed:** Priya [2, 14]\n"
        "| Who | What |\n|---|---|\n| Raj | rejected it [1] |\n"
        "The sources do not say why.\n"
        "The sources do not say why, but Raj agreed."
    )
    assert tool.split(answer) == [
        "Dr. Rao of Acme Inc. approved $12.0M at 3.5% [1].",
        "It was final. [2]",
        "**Opposed:** Priya [2, 14]",
        "Raj | rejected it [1]",
        "The sources do not say why, but Raj agreed.",
    ]


def test_only_a_silent_source_is_an_honest_no():
    """"The minutes show Raj did not approve" says something, and it can be wrong."""
    for claim in (
        "The minutes show Raj did not approve the plan.", "The records show there was no breach.",
        "The documents have no expiry date.", "The minutes make no exception for hospitals.",
        "The records do not name Tobias as a signatory.",
    ):
        assert tool.split(claim) == [claim]
    for honest in (
        "The sources do not say why.", "The provided context does not mention a date.", "The documents contain no figure for that.",
        "The context does not provide a date.", "The sources do not indicate who voted against.", "The minutes do not note any objection.",
        "The sources provide no further detail.", "The sources do not explicitly mention it.", "The sources do not appear to say.",
        "The sources do not have this information.",
    ):
        assert tool.split(honest) == []


def test_every_citation_form():
    assert tool.citations("a [1] b [2, 14] c 【3】 d 【14†L3】") == [1, 2, 14, 3]


def test_numbers_dates_and_names_are_compared_after_making_text_plain():
    source = ["RAJ MALHOTRA: Twenty‑two million on 2026-03-04, $12.0 M, fourteen months, Pricing Model B."]
    assert tool.missing("Raj Malhotra had $22M and $12.0M for 14 months on March 4, 2026 [1].", source) == []
    assert tool.missing("Priya had $23M on 5 March for Model C [1].", source) == [
        "????-03-05", "2.3e+07", "Priya", "Model C"]


def _judge(monkeypatch, *verdicts):
    seen = []

    def structured(system, user, output, temperature=None):
        seen.append((user, temperature))
        return output(verdicts=list(verdicts))

    monkeypatch.setattr(llm, "structured", structured)
    return seen


def test_the_judge_is_believed_only_with_words_from_a_cited_source(monkeypatch):
    item = {"answer": "Raj said no [1]. Raj said yes [1]. Raj left [2]. Raj sang.",
            "passages": ["Raj said no.", "Raj stayed."], "facts": ["unused BEGIN_SOURCE_1"]}
    seen = _judge(
        monkeypatch,
        {"sentence": 1, "verdict": "supported", "proof": [{"source": 1, "words": "raj  said no"}]},
        # made-up words, and real words from a source this sentence does not cite
        {"sentence": 2, "verdict": "supported",
         "proof": [{"source": 1, "words": "Raj said yes"}, {"source": 2, "words": "Raj stayed."}]},
    )
    rows = tool.check(item, ai=True)
    assert [r["verdict"] for r in rows] == ["backed", "not proven", "not judged", "no citation"]
    assert [r["citations_backing"] for r in rows] == [[1], [], [], []]
    assert len(seen) == 1 and seen[0][1] == 0
    assert "BEGIN_SOURCE_1\nRaj said no.\nEND_SOURCE_1" in seen[0][0] and "unused" not in seen[0][0]


def test_a_missing_number_outweighs_the_judge(monkeypatch):
    _judge(monkeypatch, {"sentence": 1, "verdict": "supported", "proof": [{"source": 1, "words": "cost 5"}]})
    row, = tool.check({"answer": "It cost 6 [1].", "passages": ["It cost 5."]}, ai=True)
    assert row["verdict"] == tool.MISSING


def test_figures_and_agreement():
    rows = tool.check({"answer": "Raj paid 5 [1, 2]. Raj paid 6 [1]. Raj left.",
                       "passages": ["Raj paid 5.", "Nothing."]}, ai=False)
    assert tool.figures([rows]) == {
        "answers": 1, "claims": 3, "faithfulness": 0.333, "citation_precision": 0.667,
        "claims_with_a_citation": 0.667, "answers_with_an_unbacked_claim": 1,
    }
    marks = [{"sentence": "a", "label": "backed"}, {"sentence": "b", "label": "partly"}]
    result = tool.agreement(marks, {"b": True})
    assert (result["agreed"], result["not_backed_called_backed"], result["backed_called_not_backed"]) == (0, 1, 1)
    assert tool.figures([])["faithfulness"] is None


def test_a_citation_after_an_odd_space_belongs_to_its_sentence():
    # gpt-oss puts U+202F there. The sentence was counted as having no source.
    assert [tool.citations(c) for c in tool.split("Raj said no.\u202f[2][61] Priya agreed.\u00a0[3]")] == [[2, 61], [3]]
    assert tool.split("He said “It is our model. That's my call.” [2]") == ["He said “It is our model. That's my call.” [2]"]


def test_the_marked_set_matches_what_the_splitter_reads():
    items = tool.load(tool.MARKED)
    marks = [m for item in items for m in item["marks"]]
    assert len(marks) >= 40 and {m["label"] for m in marks} == {"backed", "not backed", "partly", "no claim"}
    for item in items:
        assert tool.split(item["answer"]) == [m["sentence"] for m in item["marks"] if m["label"] != "no claim"]
