"""Puts what retrieval found in order, so that the passage that answers comes first.

Vector search orders by nearness in meaning alone, and a passage the graph led to came last of all.
This joins three orders: nearness in meaning, words shared with the question (BM25), and the approved
facts a passage proves. They are joined by place and not by score (reciprocal rank fusion), because
their scores cannot be compared.

It only orders. Every passage that came in goes out, already permission-filtered, and no model is asked.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Sequence
from typing import TYPE_CHECKING

from .ingest import locate

if TYPE_CHECKING:
    from .retrieve import Evidence

#: The usual constant of reciprocal rank fusion. 10 and 60 gave the same order on the gold questions.
_K = 60

_STOP = frozenset(
    "a an and are as at be by did do does for from had has have how in is it its of on or that the their this "
    "to was we were what when where which who whose why will with".split()
)
_QUOTE = re.compile(r'\(evidence: "(.*)"\)$', re.DOTALL)


def _words(text: str) -> list[str]:
    """Lower case, without the words of every question, and "rejected" as "reject"."""
    return [
        re.sub(r"(?:ing|ed|es|s|e)$", "", w) if len(w) > 4 else w
        for w in re.findall(r"[^\W_]+", text.lower())
        if w not in _STOP
    ]


def _bm25(asked: set[str], texts: Sequence[str]) -> list[float]:
    docs = [Counter(_words(t)) for t in texts]
    average = sum(d.total() for d in docs) / len(docs) or 1
    holding = {w: sum(w in d for d in docs) for w in asked}
    return [
        sum(
            math.log(1 + (len(docs) - holding[w] + 0.5) / (holding[w] + 0.5))
            * d[w] * 2.2 / (d[w] + 1.2 * (0.25 + 0.75 * d.total() / average))
            for w in asked if d[w]
        )
        for d in docs
    ]


def _places(scores: Sequence[float]) -> list[int | None]:
    """1 for the best. Equal scores share a place, and a score of nothing has none."""
    order = sorted({s for s in scores if s > 0}, reverse=True)
    return [order.index(s) + 1 if s > 0 else None for s in scores]


def rerank(question: str, evidence: list[Evidence], graph_facts: Sequence[str]) -> list[Evidence]:
    if len(evidence) < 2:
        return evidence
    asked = set(_words(question))

    proves = [0.0] * len(evidence)
    for fact in graph_facts:
        quote = _QUOTE.search(fact)
        shared = len(asked & set(_words(fact)))
        if quote and shared:
            for i, e in enumerate(evidence):
                if shared > proves[i] and locate(quote[1], e.text):
                    proves[i] = shared

    near = [i + 1 if e.source == "vector" else None for i, e in enumerate(evidence)]
    said = _places(_bm25(asked, [f"{e.document_title} {e.text}" for e in evidence]))
    scores = [
        sum(1 / (_K + place) for place in places if place is not None)
        for places in zip(near, said, _places(proves), strict=True)
    ]
    return [evidence[i] for i in sorted(range(len(evidence)), key=lambda i: -scores[i])]
