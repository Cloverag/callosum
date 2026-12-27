"""Search by words: it finds what nearness misses, and shows nobody more than they may read.

Run the integration part deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest tests/test_keyword_search.py``.
"""

from __future__ import annotations

import uuid

import psycopg
import pytest

from callosum import retrieve, store
from callosum.config import settings
from callosum.retrieve import Plan, Principal

pytestmark = pytest.mark.integration

ASKED = [1.0] + [0.0] * 1023
NEAR = [1.0, 0.1] + [0.0] * 1022
FAR = [0.0] * 1023 + [1.0]


def _admin(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


class Workspace:
    def __init__(self) -> None:
        self.id = str(uuid.uuid4())
        _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (self.id, f"kw-{self.id[:6]}", self.id))

    def add(self, text: str, *, title: str = "Minutes", sensitivity: int = 1, vector: list[float] = FAR) -> uuid.UUID:
        doc, part = uuid.uuid4(), uuid.uuid4()
        _admin(
            "INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity)"
            " VALUES (%s, %s, %s, 'memo', %s, %s, %s)", (doc, self.id, title, text, str(doc), sensitivity))
        _admin(
            "INSERT INTO chunk (id, workspace_id, document_id, ordinal, text, start_char, end_char, sensitivity, embedding)"
            " VALUES (%s, %s, %s, 0, %s, 0, %s, %s, %s::vector)",
            (part, self.id, doc, text, len(text), sensitivity, str(vector)))
        return part

    def ask(self, question: str, clearance: int = 1) -> tuple[list[retrieve.Evidence], int]:
        plan = Plan(entities=[], needs_graph=False, needs_vector=True, search_query="put another way")
        reader = Principal(id=None, name="r", role="r", clearance=clearance, workspace_id=self.id)
        with store.pg(self.id) as conn:
            _, evidence, withheld = retrieve.gather(conn, None, question, plan, reader)
        return evidence, withheld

    def remove(self) -> None:
        for table in ("chunk", "document"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (self.id,))
        _admin("DELETE FROM workspace WHERE id = %s", (self.id,))


@pytest.fixture
def workspace(monkeypatch):
    monkeypatch.setattr(retrieve, "embed", lambda *_a, **_k: [ASKED])
    made: list[Workspace] = []

    def make() -> Workspace:
        made.append(Workspace())
        return made[-1]

    try:
        yield make
    finally:
        for one in made:
            one.remove()


@pytest.mark.parametrize("asked", ["MSA-2041", "msa 2041", "MSA/2041"])
def test_a_contract_number_that_nearness_misses_comes_first(workspace, asked):
    ws = workspace()
    for i in range(30):  # more than the search by meaning offers, and all nearer than the contract
        ws.add(f"The board talked about the contract, part {i}.", vector=NEAR)
    contract = ws.add("Signed under MSA-2041 with Northwind.")

    evidence, withheld = ws.ask(f"What does the contract {asked} say?")
    assert len(evidence) == retrieve.SHOWN and withheld == 0
    found = next(e for e in evidence if e.chunk_id == contract)
    assert (found.near, found.said, found.source) == (None, 1, "keyword")
    # Joined by place: first by words ties with first by meaning, so it stands in the first three.
    assert evidence.index(found) < 3


def test_a_rare_word_counts_for_more_than_a_common_one_said_often(workspace):
    ws = workspace()
    for _ in range(25):
        ws.add("Board board board board, and the board again.")
    rare = ws.add("Northwind wrote to the board.")
    assert next(e for e in ws.ask("What did Northwind tell the board?")[0] if e.said == 1).chunk_id == rare


def test_guessing_a_word_of_a_hidden_passage_changes_nothing_not_even_the_count(workspace):
    """Else a reader could try names and words, and watch the number to see which are in there."""
    ws = workspace()
    # Further than the reader's own ten, so only its words can bring the hidden passage in.
    for i in range(12):
        ws.add(f"Open minutes, part {i}.", vector=NEAR)
    before = ws.ask("What is the ZZQX severance?")
    assert before[1] == 0
    secret = ws.add("ZZQX severance terms.", title="ZZQX severance", sensitivity=3)

    assert ws.ask("What is the ZZQX severance?") == before
    cleared, hidden_from_cleared = ws.ask("What is the ZZQX severance?", clearance=3)
    assert secret in {e.chunk_id for e in cleared} and hidden_from_cleared == 0


def test_a_hidden_passage_that_is_near_is_still_counted(workspace):
    ws = workspace()
    ws.add("Open minutes.", vector=NEAR)
    ws.add("ZZQX severance terms.", sensitivity=3, vector=ASKED)
    evidence, withheld = ws.ask("What is the ZZQX severance?")
    assert [e.text for e in evidence] == ["Open minutes."] and withheld == 1


def test_the_order_of_what_is_readable_does_not_depend_on_what_is_hidden(workspace):
    """How rare a word is must be counted among readable passages, or the order would tell."""
    ws = workspace()
    # Shaped so that counting the hidden ones, among the holders or among all, changes the order.
    ws.add("Alpha stands here now.")
    for _ in range(4):
        ws.add("Beta gamma stands now.")
    for _ in range(3):
        ws.add("Nothing.")
    before = [(e.chunk_id, e.near, e.said) for e in ws.ask("alpha beta gamma")[0]]
    for hidden in (["Unrelated."] * 60, ["Alpha."] * 40):
        for text in hidden:
            ws.add(text, sensitivity=3)
        assert [(e.chunk_id, e.near, e.said) for e in ws.ask("alpha beta gamma")[0]] == before


def test_many_passages_that_tie_on_words_leave_room_for_the_nearest(workspace):
    ws = workspace()
    near = [ws.add(f"Cash, part {i}.", vector=[1.0, 0.01 * i] + [0.0] * 1022) for i in range(20)]
    for i in range(40):
        ws.add("Weekly update: nothing special happened.")
    evidence, _ = ws.ask("Which weekly update said we were short?")
    assert len([e for e in evidence if e.chunk_id in near[:5]]) == 5
    reader = Principal(id=None, name="r", role="r", clearance=1, workspace_id=ws.id)
    with store.pg(ws.id) as conn:
        hits, _ = retrieve.vector_search(conn, "q", reader, k=20, words="weekly update")
    assert len([e for e in hits if e.said]) == 20


def test_the_nearer_of_two_passages_with_the_same_words_comes_first(workspace):
    ws = workspace()
    for _ in range(5):
        ws.add("Weekly update.")
    near = ws.add("Weekly update.", vector=NEAR)
    assert next(e for e in ws.ask("weekly update")[0] if e.said == 1).chunk_id == near


def test_only_the_first_and_last_words_of_a_very_long_question_are_looked_up(workspace):
    ws = workspace()
    first, middle, last = (ws.add(f"{name} signed.") for name in ("Northwind", "Harbor", "Zephyr"))
    filler = " ".join(f"zz{i}" for i in range(100))
    said = {e.chunk_id: e.said for e in ws.ask(f"Northwind {filler} Harbor {filler.replace('zz', 'yy')} Zephyr")[0]}
    assert said[first] and said[last] and said[middle] is None


def test_another_workspace_is_never_searched_or_counted(workspace):
    ours, theirs = workspace(), workspace()
    ours.add("Open minutes.")
    theirs.add("Signed under MSA-2041.", vector=ASKED)
    theirs.add("Secret MSA-2041 terms.", sensitivity=3, vector=ASKED)
    evidence, withheld = ours.ask("MSA-2041", clearance=1)
    assert [e.text for e in evidence] == ["Open minutes."] and withheld == 0


@pytest.mark.parametrize("odd", [
    "'; & | ! ( ) :*", "the of and", "", " ", "\0minutes", "minutes'::tsquery) --", "\\", "%s %(k)s", "é 会议 🙂",
    "minutes " * 60_000, "x" * 400_000,
], ids=["syntax", "stop-words", "empty", "space", "nul", "injection", "backslash", "percent", "unicode", "long", "one-long-word"])
def test_odd_questions_do_not_break_the_search(workspace, odd):
    ws = workspace()
    ws.add("Open minutes.", vector=NEAR)
    evidence, withheld = ws.ask(odd)
    assert [e.text for e in evidence] == ["Open minutes."] and withheld == 0


def test_words_still_find_a_passage_when_the_embedding_fails(workspace, monkeypatch, capsys):
    def down(*_a, **_k):
        raise RuntimeError("no model")

    ws = workspace()
    ws.add("Open minutes.")
    ws.add("Signed under MSA-2041.")
    monkeypatch.setattr(retrieve, "embed", down)
    evidence, withheld = ws.ask("MSA-2041")
    # Nobody counted what is above the reader's clearance, and 0 would say that nothing is.
    assert [e.text for e in evidence] == ["Signed under MSA-2041."] and withheld is None
    assert "embedding failed" in capsys.readouterr().err


def test_a_passage_behind_a_graph_fact_survives_the_cut(workspace, monkeypatch):
    ws = workspace()
    for i in range(15):
        ws.add(f"Pricing, part {i}.", vector=NEAR)
    proof = ws.add("Agreed.")
    monkeypatch.setattr(retrieve, "graph_search", lambda *_a: (['Raj —APPROVED→ Plan  (evidence: "Agreed.")'], [proof]))
    plan = Plan(entities=["Raj"], needs_graph=True, needs_vector=True, search_query="pricing")
    reader = Principal(id=None, name="r", role="r", clearance=1, workspace_id=ws.id)
    with store.pg(ws.id) as conn:
        _, evidence, _ = retrieve.gather(conn, None, "pricing", plan, reader)
    assert len(evidence) == retrieve.SHOWN + 1 and evidence[-1].chunk_id == proof
