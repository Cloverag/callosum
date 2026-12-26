"""The order of what retrieval found: the passage that answers comes first, and none is lost."""

import uuid

from callosum.rank import rerank
from callosum.retrieve import Evidence


def _passage(text: str, title: str = "Minutes", source: str = "vector") -> Evidence:
    return Evidence(chunk_id=uuid.uuid4(), document_title=title, text=text, source=source)


def test_words_of_the_question_lift_a_passage_that_was_near_but_not_nearest():
    lunch = _passage("Lunch was served at noon and everyone was pleased.")
    pricing = _passage("Raj rejected Pricing Model B because of the margin.")
    found = rerank("Why did we reject Pricing Model B?", [lunch, _passage("The room was booked."), pricing], [])
    assert found[0] is pricing


def test_a_passage_that_proves_an_approved_fact_comes_before_one_that_only_sounds_alike():
    alike = _passage("Model B pricing was mentioned.")
    proof = _passage("Raj: we're not doing Model B.")
    facts = ['Raj —REJECTED→ Pricing Model B  (evidence: "we\'re not doing Model B")']
    other = _passage("The offsite is in June.")
    assert rerank("Who rejected Pricing Model B?", [alike, proof, other], facts)[0] is proof
    # Without the fact the same passage does not lead, so it is the fact that moved it.
    assert rerank("Who rejected Pricing Model B?", [alike, proof, other], [])[0] is alike


def test_nothing_is_added_or_lost_and_a_tie_keeps_its_order():
    found = [_passage("alpha"), _passage("beta"), _passage("gamma", source="graph")]
    assert rerank("???", found, ["path: a —ABOUT→ b"]) == found
    assert {e.chunk_id for e in rerank("gamma beta", found, [])} == {e.chunk_id for e in found}
    assert rerank("anything", [], []) == []
