"""Lists in pages (T11): every page after another is the whole list, and a narrow read hides no less.

Run deliberately: ``CALLOSUM_RUN_INTEGRATION=1 pytest``.
"""

import datetime as dt
import json
import os
import sys
import uuid

import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

import psycopg
from pydantic import TypeAdapter

from callosum.config import settings
from meridian import commitments, decisions, documents, packs, paging

pytestmark = pytest.mark.integration

TODAY = dt.date(2027, 1, 1)
#: Two records share each moment, so the id has to break the tie.
MOMENTS = [dt.datetime(2026, 6, 1, tzinfo=dt.timezone.utc) + dt.timedelta(hours=n // 2) for n in range(12)]


def _run(sql: str, params: tuple = ()) -> None:
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(sql, params)


@pytest.fixture
def company():
    ws, meeting, member, pack = (str(uuid.uuid4()) for _ in range(4))
    _run("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (ws, f"pages-{ws[:6]}", ws))
    _run("INSERT INTO meeting (id, workspace_id, title) VALUES (%s, %s, 'Board')", (meeting, ws))
    _run("INSERT INTO board_member (id, workspace_id, full_name, role) VALUES (%s, %s, 'Priya', 'director')", (member, ws))
    ids = {"workspace": ws, "meeting": meeting, "member": member, "pack": pack, "decisions": [], "documents": []}
    for n, moment in enumerate(MOMENTS):
        ids["decisions"].append(_decision(ids, n, moment))
        _commitment(ids, n, moment)
        ids["documents"].append(_document(ids, n, moment))
    _run("INSERT INTO board_pack (id, workspace_id, meeting_id, title, status) VALUES (%s, %s, %s, 'Pack', 'published')",
         (pack, ws, meeting))
    # One everybody may read, and one only clearance 4 may.
    for position, document in enumerate((ids["documents"][0], ids["documents"][4]), 1):
        _run("INSERT INTO board_pack_item (workspace_id, board_pack_id, document_id, position) VALUES (%s, %s, %s, %s)",
             (ws, pack, document, position))
    yield ids
    for table in ("board_pack_item", "board_pack", "commitment", "decision", "document", "board_member", "meeting"):
        _run(f"DELETE FROM {table} WHERE workspace_id = %s", (ws,))
    _run("DELETE FROM workspace WHERE id = %s", (ws,))


def _decision(ids: dict, n: int, moment: dt.datetime) -> str:
    new = str(uuid.uuid4())
    _run("INSERT INTO decision (id, workspace_id, meeting_id, title, rationale, status, sensitivity, created_at)"
         " VALUES (%s, %s, %s, %s, 'why', %s, %s, %s)",
         (new, ids["workspace"], ids["meeting"], f"D{n}", ("proposed", "approved", "deferred")[n % 3], n % 5, moment))
    return new


def _commitment(ids: dict, n: int, moment: dt.datetime) -> None:
    due = None if n % 4 == 0 else dt.date(2026, 12, 28) + dt.timedelta(days=n % 7)
    _run("INSERT INTO commitment (workspace_id, decision_id, owner_board_member_id, title, status, due_date, sensitivity,"
         " created_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
         (ids["workspace"], ids["decisions"][0], ids["member"], f"C{n}", ("open", "blocked", "cancelled")[n % 3], due,
          n % 5, moment))


def _document(ids: dict, n: int, moment: dt.datetime) -> str:
    new = str(uuid.uuid4())
    _run("INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity, ingested_at)"
         " VALUES (%s, %s, %s, 'memo', 'x', %s, %s, %s)", (new, ids["workspace"], f"Doc {n}", new, n % 5, moment))
    return new


def _walk(page, **kw) -> tuple[list, dict]:
    got, after = [], None
    while True:
        one = page(limit=3, after=after, **kw)
        got += one["items"]
        after = one["next"]
        if not after:
            return got, one


def _shown(records: list) -> list:
    """The order the decisions page has always shown: newest first, open ones before the rest."""
    newest = sorted(records, key=lambda d: d.created_at, reverse=True)
    return sorted(newest, key=lambda d: d.status != "proposed")


@pytest.mark.parametrize("clearance", range(5))
def test_all_pages_are_the_whole_list(company, clearance):
    who = {"workspace_id": company["workspace"], "clearance": clearance}

    whole = decisions.list_decisions(**who)
    got, last = _walk(decisions.page_decisions, **who)
    assert got == _shown(whole)
    assert last["total"] == len(whole) == sum(last["counts"].values())
    got, last = _walk(decisions.page_decisions, statuses=["approved"], **who)
    assert got == [d for d in _shown(whole) if d.status == "approved"] and last["total"] == len(got)
    assert [str(b["id"]) for b in decisions.list_decisions(brief=True, **who)] == [d.id for d in whole]

    work = commitments.list_commitments(**who)
    late = [c for c in work if c.is_open and c.due_date and c.due_date < TODAY]
    for kw, expected in (({}, work), ({"open_only": True}, [c for c in work if c.is_open]), ({"overdue_only": True}, late),
                         ({"statuses": ["cancelled"]}, [c for c in work if c.status == "cancelled"])):
        got, last = _walk(commitments.page_commitments, today=TODAY, **kw, **who)
        assert got == expected and last["total"] == len(expected) and last["overdue"] == len(late), kw
    assert [str(b["id"]) for b in commitments.list_commitments(brief=True, **who)] == [c.id for c in work]

    filed = documents.list_documents(**who)
    got, last = _walk(documents.page_documents, **who)
    assert got == filed and last["total"] == len(filed)

    refused = documents.list_quarantine(**who)
    got, last = _walk(documents.page_quarantine, **who)
    assert [g["id"] for g in got] == [r.id for r in refused] and last["total"] == len(refused)
    titles = {d.id: d.title for d in filed}  # a refused claim of a document that may not be read is not here
    assert all(g["document_title"] == titles[str(g["document_id"])] for g in got)
    for d in filed[:3]:
        assert documents.list_quarantine(document_id=d.id, **who) == [r for r in refused if str(r.document_id) == d.id]


def test_a_record_added_between_two_pages_neither_repeats_nor_hides_one(company):
    who = {"workspace_id": company["workspace"], "clearance": 4}
    before = [d.id for d in _shown(decisions.list_decisions(**who))]
    filed = [d.id for d in documents.list_documents(**who)]
    work = [c.id for c in commitments.list_commitments(**who)]
    first = decisions.page_decisions(limit=5, **who)
    first_filed = documents.page_documents(limit=5, **who)
    first_work = commitments.page_commitments(limit=5, today=TODAY, **who)

    later = dt.datetime(2027, 1, 2, tzinfo=dt.timezone.utc)
    _decision(company, 0, later)
    _document(company, 0, later)
    _commitment(company, 0, later)  # no due date, newest of those: it falls among the last

    rest = decisions.page_decisions(limit=100, after=first["next"], **who)
    assert [d.id for d in first["items"] + rest["items"]] == before and rest["total"] == len(before) + 1
    rest = documents.page_documents(limit=100, after=first_filed["next"], **who)
    assert [d.id for d in first_filed["items"] + rest["items"]] == filed
    rest = commitments.page_commitments(limit=100, today=TODAY, after=first_work["next"], **who)
    seen = [c.id for c in first_work["items"] + rest["items"]]
    assert len(seen) == len(set(seen)) and [i for i in seen if i in work] == work


def test_a_made_up_cursor_or_status_is_refused(company):
    who = {"workspace_id": company["workspace"], "clearance": 4}
    for bad in ("x", "1|2", "1|yesterday|nobody", "';--|2026-01-01|x"):
        with pytest.raises(decisions.DecisionValidationError):
            decisions.page_decisions(limit=5, after=bad, **who)
        with pytest.raises(commitments.CommitmentValidationError):
            commitments.page_commitments(limit=5, today=TODAY, after=bad, **who)
        with pytest.raises(documents.DocumentPageValidationError):
            documents.page_documents(limit=5, after=bad, **who)
    with pytest.raises(decisions.DecisionValidationError):
        decisions.page_decisions(limit=5, statuses=["pending"], **who)


def test_a_meetings_commitments_are_those_of_the_decisions_one_may_read(company):
    ws, meeting = company["workspace"], company["meeting"]
    for clearance in range(5):
        who = {"workspace_id": ws, "clearance": clearance}
        theirs = {d.id for d in decisions.list_decisions(meeting, **who)}
        expected = [c for c in commitments.list_commitments(**who) if c.decision_id in theirs]
        assert commitments.list_commitments(meeting_id=meeting, **who) == expected
        assert [str(b["id"]) for b in commitments.list_commitments(meeting_id=meeting, brief=True, **who)] == [c.id for c in expected]


def test_the_narrow_reads_of_a_meeting_and_a_document_hide_what_the_list_hides(company):
    ws, meeting = company["workspace"], company["meeting"]
    public, restricted = company["documents"][0], company["documents"][4]
    narrow = lambda clearance: [d.id for d in documents.list_documents(
        workspace_id=ws, clearance=clearance, published_in_meeting=meeting)]
    assert narrow(0) == [public] and sorted(narrow(4)) == sorted([public, restricted])
    holding = lambda document, clearance: [p.id for p in packs.list_packs(
        workspace_id=ws, clearance=clearance, document_id=document)]
    assert holding(public, 0) == [company["pack"]]
    # Asking by a document one may not read must not tell which pack holds it.
    assert holding(restricted, 0) == [] and holding(restricted, 4) == [company["pack"]]


def test_a_short_record_says_the_same_as_the_full_one(company):
    who = {"workspace_id": company["workspace"], "clearance": 4}
    for domain, module in ((decisions.list_decisions, "decisions"), (commitments.list_commitments, "commitments")):
        rows = domain(brief=True, **who)
        full = TypeAdapter(list[getattr(sys.modules[domain.__module__], module.title()[:-1])]).dump_python(domain(**who), mode="json")
        short = json.loads(paging.brief_json(rows).body)
        assert short == [{k: record[k] for k in brief} for brief, record in zip(short, full)], module
