"""The order of what retrieval found: the passage that answers comes first, and none is lost."""

import uuid

from callosum.rank import rerank
from callosum.retrieve import Evidence


def _passage(text: str, near: int | None = None, said: int | None = None) -> Evidence:
    source = "vector" if near else "keyword" if said else "graph"
    return Evidence(chunk_id=uuid.uuid4(), document_title="Minutes", text=text, source=source, near=near, said=said)


def test_a_passage_both_searches_found_comes_before_one_that_led_only_one_of_them():
    lunch, pricing, room = _passage("Lunch", near=1), _passage("Pricing", near=3, said=2), _passage("Room", said=1)
    assert rerank("Why did we reject Pricing Model B?", [lunch, pricing, room], [])[0] is pricing


def test_a_passage_that_proves_an_approved_fact_comes_before_one_that_only_sounds_alike():
    alike = _passage("Model B pricing was mentioned.", near=1, said=2)
    proof = _passage("Raj: we're not doing Model B.", near=2, said=3)
    facts = ['Raj —REJECTED→ Pricing Model B  (evidence: "we\'re not doing Model B")']
    other = _passage("The offsite is in June.", near=3)
    assert rerank("Who rejected Pricing Model B?", [alike, proof, other], facts)[0] is proof
    # Without the fact the same passage does not lead, so it is the fact that moved it.
    assert rerank("Who rejected Pricing Model B?", [alike, proof, other], [])[0] is alike


def test_nothing_is_added_or_lost_and_a_tie_keeps_its_order():
    found = [_passage("alpha", near=1), _passage("beta", said=1), _passage("gamma")]
    assert rerank("???", found, ["path: a —ABOUT→ b"]) == found
    assert rerank("anything", [], []) == []
