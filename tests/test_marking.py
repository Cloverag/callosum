"""Marking reads two spellings of the same words as the same, and nothing more."""

from callosum.evaluate import GoldItem, _answer_correct, _graph_fact_recall, _plain
from callosum.retrieve import Answer


def _answer(text, facts=()):
    return Answer(text=text, evidence=[], graph_facts=list(facts), withheld=0, latency_ms=0)


def test_odd_spaces_hyphens_and_quotes_do_not_fail_a_right_answer():
    item = GoldItem("M", "lookup", "q", "Raj", ["Raj Malhotra", "usage-based", "Priya's"], [], [])
    assert _answer_correct(_answer("Raj\u202fMalhotra chose usage\u2011based, not Priya\u2019s  plan"), item)


def test_a_forbidden_word_is_still_found_behind_an_odd_spelling():
    item = GoldItem("X", "rbac", "q", "Marcus", [], ["Priya Nair"], [])
    assert not _answer_correct(_answer("It is PRIYA\u00a0NAIR."), item)


def test_digits_signs_and_decimal_points_survive():
    item = GoldItem("N", "lookup", "q", "Raj", ["-4.5"], [], [])
    assert _answer_correct(_answer("The change was \u22124.5 points"), item)
    for wrong in ("4.5 points", "-45 points", "-4,5 points"):
        assert not _answer_correct(_answer(wrong), item)
    assert _plain("$1,850.00 +2%") == "$1,850.00 +2%"


def test_graph_facts_are_compared_the_same_way():
    item = GoldItem("R", "relational", "q", "Raj", [], [],
                    [{"subject": "Marcus Webb", "rel": "OPPOSED", "target": "Usage-Based Pricing"}])
    assert _graph_fact_recall(_answer("", ["Marcus\u202fWebb —OPPOSED→ usage\u2011based pricing"]), item) == 1.0
