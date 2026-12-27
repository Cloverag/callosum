"""Long notes and documents: the model reads several parts at once, and nothing else changes."""

import threading
import time
import uuid

import pytest

from callosum import llm
from meridian import documents, notes


def test_results_keep_their_order_and_one_failure_costs_one_part():
    def read(n):
        time.sleep((5 - n) * 0.01)  # the last part ends first
        if n == 2:
            raise RuntimeError("down")
        return n * 10

    got = documents.read_parts([0, 1, 2, 3, 4], read)
    assert [(part, value) for part, value, _ in got] == [(0, 0), (1, 10), (2, None), (3, 30), (4, 40)]
    assert [str(exc) for _, _, exc in got if exc] == ["down"]
    assert documents.read_parts([], read) == []


def test_parts_are_read_side_by_side():
    together = threading.Barrier(documents.READ_AT_ONCE, timeout=5)  # breaks if one waits for another
    parts = list(range(documents.READ_AT_ONCE))
    assert [exc for _, _, exc in documents.read_parts(parts, lambda _p: together.wait())] == [None] * len(parts)


def test_two_long_documents_share_the_limit_and_a_short_one_need_not_wait_for_them():
    lock, now, most, ended = threading.Lock(), 0, 0, []

    def read(part):
        nonlocal now, most
        with lock:
            now += 1
            most = max(most, now)
        time.sleep(0.01)
        with lock:
            now -= 1
            ended.append(part[0])

    long = [threading.Thread(target=documents.read_parts, args=([(name, i) for i in range(20)], read)) for name in "ab"]
    for t in long:
        t.start()
    time.sleep(0.03)
    documents.read_parts([("short", 0)], read)
    for t in long:
        t.join()
    assert most == documents.READ_AT_ONCE
    # At most two parts of each long one stand before it in the queue; the rest is room for a slow machine.
    assert ended.index("short") < 25 and len(ended) == 41


def _chunks(text, *spans):
    return [{"id": uuid.uuid4(), "text": text[a:b], "start_char": a} for a, b in spans]


@pytest.mark.parametrize("slow", [0, 1])
def test_a_sentence_read_twice_is_kept_from_the_earlier_part_whichever_ends_first(monkeypatch, slow):
    text = "We talked. The board approved the budget. Then we left."
    chunks = _chunks(text, (0, 41), (11, len(text)))

    def structured(_system, user, output, temperature=None):
        part = 0 if "We talked" in user else 1
        time.sleep(0.05 if part == slow else 0)
        return output(suggestions=[{"kind": "decision", "text": f"from {part}", "quote": "The board approved the budget."}])

    monkeypatch.setattr(llm, "structured", structured)
    found, refused, unread = notes.suggest(text, chunks)
    assert [f["text"] for f in found] == ["from 0"] and not refused and not unread


def test_a_server_that_stops_leaves_the_unread_parts_waiting_and_not_failed(monkeypatch):
    """Saved as failed, they would wait for a person. Left alone, the next start reads them."""
    stopped = documents.ThreadPoolExecutor(1)
    stopped.shutdown()
    monkeypatch.setattr(documents, "_readers", stopped)
    with pytest.raises(SystemExit):
        documents.read_parts([1, 2], lambda part: part)
