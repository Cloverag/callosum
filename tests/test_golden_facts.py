"""The hand-written graph of the golden corpus is sound. No database."""

import json
import pathlib
from collections import defaultdict

from callosum import ingest
from callosum.ontology import EntityType, RelationType

GOLDEN = pathlib.Path(__file__).resolve().parents[1] / "eval" / "golden"
FACTS = json.loads((GOLDEN / "facts.json").read_text(encoding="utf-8"))
DOCS = {
    d["title"]: ingest.load(GOLDEN / "corpus" / d["file"])
    for d in json.loads((GOLDEN / "corpus.json").read_text(encoding="utf-8-sig"))
}


def test_every_quote_is_inside_one_passage_of_its_document():
    passages = {title: [c.text for c in ingest.chunk(text)] for title, text in DOCS.items()}
    lost = [
        (f["doc"], f["quote"]) for f in FACTS
        if not any(ingest.locate(f["quote"], p) for p in passages.get(f["doc"], []))
    ]
    assert not lost


def test_types_and_relations_are_in_the_ontology():
    for f in FACTS:
        EntityType(f["source_type"])
        EntityType(f["target_type"])
        RelationType(f["rel"])


def test_no_fact_twice_and_none_points_at_itself():
    triples = [(f["source"], f["rel"], f["target"]) for f in FACTS]
    assert len(triples) == len(set(triples))
    assert not [t for t in triples if t[0] == t[2]]


def test_every_document_has_a_fact():
    assert {f["doc"] for f in FACTS} == set(DOCS)


def test_each_name_has_one_type():
    types = defaultdict(set)
    for f in FACTS:
        types[f["source"].casefold()].add((f["source"], f["source_type"]))
        types[f["target"].casefold()].add((f["target"], f["target_type"]))
    assert not {name: found for name, found in types.items() if len(found) > 1}
