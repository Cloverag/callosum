"""Puts what retrieval found in order, so that the passage that answers comes first.

This joins three orders: nearness in meaning and words shared with the question, both as the database
found them over every readable passage, and the approved facts a passage proves. A question about what
is true now adds a fourth: the newest document first. They are joined by place and not by score (reciprocal rank fusion), because their scores cannot be compared.

It only orders. Every passage that came in goes out, already permission-filtered, and no model is asked.
"""

from __future__ import annotations

import re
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
#: A question about how things stand now.
#: shortcut: English only, like the word index; add the other language to both.
_NOW = re.compile(
    r"\b(?:now|nowadays|today|current|currently|latest|newest|still|yet|so far|these days|any ?more|any longer"
    r"|at the moment|at present|from here on|up to date)\b", re.IGNORECASE)
_QUOTE = re.compile(r'\(evidence: "(.*)"\)$', re.DOTALL)


def _words(text: str) -> list[str]:
    """Lower case, without the words of every question, and "rejected" as "reject"."""
    return [
        re.sub(r"(?:ing|ed|es|s|e)$", "", w) if len(w) > 4 else w
        for w in re.findall(r"[^\W_]+", text.lower())
        if w not in _STOP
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

    # A document that a newer version replaced does not say how things stand now, whatever its date.
    now = _NOW.search(question)
    written = [e.written.toordinal() if now and e.written and not e.replaced else 0 for e in evidence]

    # Newness counts twice, as much as meaning and words together: an old version often matches a little better.
    scores = [
        sum(1 / (_K + place) for place in (e.near, e.said, proof, new, new) if place is not None)
        for e, proof, new in zip(evidence, _places(proves), _places(written), strict=True)
    ]
    return [evidence[i] for i in sorted(range(len(evidence)), key=lambda i: -scores[i])]
