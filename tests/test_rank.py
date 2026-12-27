"""The order of what retrieval found: the passage that answers comes first, and none is lost."""

import datetime as dt
import uuid

import pytest

from callosum.ingest import HEAD, written_on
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


def test_a_question_about_now_puts_the_newest_document_first_and_no_other_question_does():
    old = _passage("New tags cost 1.90.", near=1, said=2)
    new = _passage("New tags cost 2.35.", near=2, said=3)
    old.written, new.written = dt.date(2024, 4, 2), dt.date(2026, 1, 22)
    undated = _passage("Tags are blue.", near=3)
    assert rerank("What does a tag cost?", [old, new, undated], [])[0] is old
    assert rerank("What does a tag cost these days?", [old, new, undated], [])[0] is new
    # A version that was itself replaced says nothing about now.
    new.replaced = True
    assert rerank("What does a tag cost these days?", [old, new, undated], [])[0] is old


@pytest.mark.parametrize("title, head, day", [
    ("Note", "Where we work\nOwner: Ann\nThis replaces the policy of 7 May 2024\nDate: 8 September 2025", "2025-09-08"),
    ("Note", "Board Meeting 27, 16 October 2025: closed session\nPresent: Ann", "2025-10-16"),
    ("Note", "**Date:** 2026-03-04\n", "2026-03-04"),
    ("Note", "From: Ann\nSent: Tue, Oct. 14th, 2025 09:12", "2025-10-14"),
    ("minutes_2026-03-04", "Present: Ann", "2026-03-04"),
    ("Note", "On 3 May 2019 we opened the first office.", None),  # a sentence about another day
    ("Note", "Date: 03/04/2026", None),  # March or April
    ("Note", "Date: 31 June 2025", None),
    ("Note", "5 Decisions 2025", None),
    ("Note", "Date: 4 Sept 2025", "2025-09-04"),
    ("Plan", "Date: 1 January 2999", None),
    ("Note", "", None),
])
def test_a_document_is_as_old_as_it_says_at_its_head(title, head, day):
    assert str(written_on(title, head)) == str(day)


def test_a_line_cut_off_at_the_end_of_the_head_is_not_taken_for_a_short_one():
    head = ("x" * 80 + ".\n") * 7 + "On 3 May 2019 we opened the first office."
    assert len(head) > HEAD and written_on("Note", head[:HEAD]) is None
