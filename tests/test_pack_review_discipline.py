"""The pack review declares ADR-018's rule for every list it returns (P5, CP5C).

Ungated and database-free. `tests/test_withheld_discipline.py` already walks every public
function that takes `clearance` and requires its container to carry *some* withheld
count. That is container-level: a review with four lists and one count would pass it.
This file holds the per-list declaration to the dataclass, so adding a list without
deciding between count and erase fails here.
"""

from __future__ import annotations

import dataclasses
import typing

from meridian import pack_review


def _list_fields() -> list[str]:
    hints = typing.get_type_hints(pack_review.PackReview)
    return [f.name for f in dataclasses.fields(pack_review.PackReview) if typing.get_origin(hints[f.name]) is list]


def test_every_list_has_a_declared_discipline_and_nothing_else_does():
    declared = set(pack_review.LIST_DISCIPLINE)
    assert declared == set(_list_fields()), (
        "LIST_DISCIPLINE must name exactly the list fields of PackReview: "
        f"declared {sorted(declared)}, lists {sorted(_list_fields())}"
    )


def test_a_count_declaration_points_at_a_real_integer_field():
    hints = typing.get_type_hints(pack_review.PackReview)
    for name, rule in pack_review.LIST_DISCIPLINE.items():
        assert rule in {"erase", "none"} or rule.startswith("count:"), f"{name}: unknown rule {rule!r}"
        if rule.startswith("count:"):
            field = rule.removeprefix("count:")
            assert "withheld" in field, f"{name}: a count field must say so in its name"
            assert hints.get(field) is int, f"{name} declares count:{field}, which is not an int field"


def test_no_list_row_carries_a_position_or_a_sensitivity():
    """A row for a readable document has no business echoing where it sat or how
    sensitive it is, and a field with either name is how a hidden one would arrive."""
    for cls in (pack_review.StaleItem, pack_review.UnpackedDocument):
        names = {f.name for f in dataclasses.fields(cls)}
        assert not names & {"position", "sensitivity"}, f"{cls.__name__} has {names}"


def test_commitment_rows_name_the_decision_and_never_a_resolution():
    """#237: a commitment bridged from a resolution has `resolution_id = NULL`, so a
    source shown here would be inferred rather than recorded."""
    names = {f.name for f in dataclasses.fields(pack_review.UnresolvedCommitment)}
    assert "decision_id" in names
    assert "resolution_id" not in names
