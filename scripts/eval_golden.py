"""Measures search against the golden question set in `eval/golden/`.

    python scripts/eval_golden.py check [open|hidden]     # the set itself; no database
    python scripts/eval_golden.py load                    # the corpus into an empty database
    python scripts/eval_golden.py search [open|hidden] [--save FILE]
    python scripts/eval_golden.py review [open|hidden] --by NAME     # a person checks the questions

No model is asked for a reply: `load` and `search` need embeddings only. The hidden set is
reported as totals, and no question, answer or quote of it is ever printed. Only `review hidden`
shows it, to a person who does not work on search.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import io
import json
import pathlib
import statistics
import subprocess
import sys
import time
from collections import Counter
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "src")]

from callosum import ingest  # noqa: E402

GOLDEN = ROOT / "eval" / "golden"
SETS = ("open", "hidden")
KINDS = ("lookup", "exact", "several_steps", "over_time", "conflict", "same_name", "other_words", "no_answer", "access")
MIN_PER_KIND = {"open": 12, "hidden": 6}


def read_questions(name: str) -> list[dict[str, Any]]:
    questions = []
    lines = (GOLDEN / f"{name}.jsonl").read_text(encoding="utf-8-sig").split("\n")
    for number, line in enumerate(lines, 1):
        if line.strip():
            try:
                questions.append(json.loads(line))
            except json.JSONDecodeError:
                # The line itself may be a hidden question: name its number only.
                raise SystemExit(f"{name}.jsonl line {number} is not JSON") from None
    return questions


def read_corpus() -> list[dict[str, Any]]:
    documents = json.loads((GOLDEN / "corpus.json").read_text(encoding="utf-8-sig"))
    return [d | {"text": ingest.load(GOLDEN / "corpus" / pathlib.Path(d["file"]).name)} for d in documents]


def unchecked(questions: list[dict[str, Any]]) -> int:
    return sum(not q.get("checked_by") for q in questions)


def problems(sets: dict[str, list[dict[str, Any]]], corpus: list[dict[str, Any]], report: tuple[str, ...]) -> list[str]:
    """What is wrong in the sets named by `report`. Never quotes a question, answer or quote."""
    found: list[str] = []
    documents = {d["title"]: d for d in corpus}
    if len(documents) != len(corpus):
        found.append("corpus.json: two documents have the same title")
    chunks = {title: [c.text for c in ingest.chunk(d["text"])] for title, d in documents.items()}
    ids: set[str] = set()
    asked: dict[str, str] = {}
    # Open first and always, so a hidden question that repeats an open one is the one reported.
    for name in sorted(sets, key=SETS.index):
        kinds: Counter[str] = Counter()
        for number, q in enumerate(sets[name], 1):
            qid, kind, level, evidence = q.get("id"), q.get("kind"), q.get("as"), q.get("evidence")
            label = f"{name} {qid or f'question {number}'}"
            bad: list[str] = []
            if not isinstance(qid, str) or not qid:
                bad.append("no id")
            elif qid in ids:
                bad.append("id used twice")
            ids.add(str(qid))
            words = " ".join(str(q.get("question") or "").lower().split())
            if not words:
                bad.append("no question")
            elif words in asked:
                bad.append(f"same question as {asked[words]}")
            asked.setdefault(words, label)
            if kind in KINDS:
                kinds[kind] += 1
            else:
                bad.append("unknown kind")
            if type(level) is not int or not 0 <= level <= 4:
                bad.append("'as' is not a clearance from 0 to 4")
            if not isinstance(evidence, list):
                bad.append("evidence is not a list")
            elif kind == "no_answer":
                if evidence or q.get("expect"):
                    bad.append("no_answer must have empty evidence and expect")
            else:
                if not evidence:
                    bad.append("no evidence")
                for i, item in enumerate(evidence, 1):
                    title, quote = item.get("doc"), item.get("quote")
                    if title not in documents:
                        bad.append(f"evidence {i}: no such document")
                        continue
                    if not quote or not ingest.locate(quote, documents[title]["text"]):
                        bad.append(f"evidence {i}: quote not found in its document")
                    elif not any(ingest.locate(quote, c) for c in chunks[title]):
                        bad.append(f"evidence {i}: quote is not inside any one chunk")
                    if type(level) is int:
                        hidden_from_asker = documents[title]["sensitivity"] > level
                        if kind == "access" and not hidden_from_asker:
                            bad.append(f"evidence {i}: the asker may read this document")
                        elif kind != "access" and hidden_from_asker:
                            bad.append(f"evidence {i}: the asker may not read this document")
            if q.get("problem"):
                bad.append("a person found it wrong" + (f": {q['problem']}" if name == "open" else ""))
            if name in report:
                found += [f"{label}: {what}" for what in bad]
        if name in report:
            found += [
                f"{name}: kind {kind} has {kinds[kind]} questions, needs {MIN_PER_KIND[name]}"
                for kind in KINDS if kinds[kind] < MIN_PER_KIND[name]
            ]
    return found


def score(quotes: list[str], passages: list[str], readable: list[str]) -> dict[str, Any]:
    """One question: where the passages holding its evidence came. `readable` is every chunk the
    asker may read, which bounds how many of the first 3 could have been right."""
    holds = [{i for i, q in enumerate(quotes) if ingest.locate(q, p)} for p in passages[:8]]
    rank = next((n for n, h in enumerate(holds, 1) if h), None)
    could = sum(any(ingest.locate(q, c) for q in quotes) for c in readable)
    return {
        "first": rank == 1,
        "in3": bool(rank and rank <= 3),
        "in8": bool(rank),
        "rr": 1 / rank if rank else 0.0,
        "quotes": len(quotes),
        "found3": len(set().union(*holds[:3])),
        "found8": len(set().union(*holds)),
        "right3": sum(bool(h) for h in holds[:3]),
        # Out of 3 even when fewer came back, or a search that returns one passage would look perfect.
        "of3": min(3, len(readable)),
        "best3": min(3, could),
    }


def summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        return {"questions": 0}
    total = {key: sum(r[key] for r in rows) for key in rows[0] if key not in ("kind", "ms")}
    n = len(rows)
    return {
        "questions": n,
        "first": total["first"] / n,
        "in_first_3": total["in3"] / n,
        "in_first_8": total["in8"] / n,
        "recall_3": total["found3"] / total["quotes"],
        "recall_8": total["found8"] / total["quotes"],
        "precision_3": total["right3"] / total["of3"] if total["of3"] else 0.0,
        "best_precision_3": total["best3"] / total["of3"] if total["of3"] else 0.0,
        "mrr": total["rr"] / n,
        "median_ms": round(statistics.median(r["ms"] for r in rows)),
        "slowest_ms": round(max(r["ms"] for r in rows)),
    }


def _line(label: str, f: dict[str, Any]) -> str:
    if not f["questions"]:
        return f"{label}: no questions"
    return (
        f"{label:<14} n={f['questions']:<4} first {f['first']:.0%} · in 3 {f['in_first_3']:.0%} · "
        f"in 8 {f['in_first_8']:.0%} · recall@3 {f['recall_3']:.0%} · recall@8 {f['recall_8']:.0%} · "
        f"right of first 3 {f['precision_3']:.0%} (best {f['best_precision_3']:.0%}) · MRR@8 {f['mrr']:.2f} · "
        f"{f['median_ms']} ms (slowest {f['slowest_ms']})"
    )


def check(which: str | None) -> int:
    report = (which,) if which else SETS
    missing = [n for n in report if not (GOLDEN / f"{n}.jsonl").exists()]
    if missing:
        print("\n".join(f"{n}.jsonl is missing" for n in missing))
        return 1
    sets = {n: read_questions(n) for n in SETS if (GOLDEN / f"{n}.jsonl").exists()}
    found = problems(sets, read_corpus(), report)
    for name in report:
        kinds = Counter(q.get("kind") for q in sets[name])
        print(f"{name}: {len(sets[name])} questions · " + " · ".join(f"{k} {kinds[k]}" for k in KINDS))
        print(f"not checked by a person: {unchecked(sets[name])}")
    print("\n".join(found) if found else "no problems")
    return 1 if found else 0


def load_corpus() -> int:
    import psycopg

    from callosum import store
    from callosum.config import settings

    corpus = read_corpus()
    # The admin connection sees every workspace; the app role would see only its own.
    with psycopg.connect(settings().postgres_dsn) as conn:
        if conn.execute("SELECT count(*) FROM document").fetchone()[0]:
            raise SystemExit("the database already has documents; load needs an empty pair")
    for name in SETS:
        if (GOLDEN / f"{name}.jsonl").exists():
            print(f"{name}: not checked by a person: {unchecked(read_questions(name))}")

    driver = store.neo()
    store.ensure_constraints(driver)
    total = 0
    # One transaction: a failure part way leaves Postgres empty, so `load` can be run again.
    with store.pg() as conn:
        for d in corpus:
            chunks = ingest.add_context(
                ingest.chunk(d["text"]), title=d["title"], doc_type=d["doc_type"], text=d["text"])
            doc_id, is_new = store.upsert_document(
                conn, title=d["title"], doc_type=d["doc_type"], raw_text=d["text"],
                content_hash=ingest.content_hash(d["text"]), sensitivity=d["sensitivity"],
                source_uri=f"eval/golden/corpus/{pathlib.Path(d['file']).name}", metadata={"date": d.get("date")},
            )
            if not is_new:
                raise SystemExit(f"{d['file']} has the same text as another document")
            ids = store.insert_chunks(
                conn, document_id=doc_id, chunks=chunks,
                embeddings=ingest.embed([c.indexed for c in chunks]), sensitivity=d["sensitivity"],
            )
            for chunk_id, c in zip(ids, chunks, strict=True):
                store.upsert_chunk_node(
                    driver, chunk_id=chunk_id, document_id=doc_id, ordinal=c.ordinal, sensitivity=d["sensitivity"],
                )
            total += len(chunks)
    driver.close()
    print(f"loaded {len(corpus)} documents, {total} passages")
    return 0


def search(name: str, save: pathlib.Path | None) -> int:
    from callosum import retrieve, store
    from callosum.config import settings

    questions = read_questions(name)
    failed = 0

    def embed(*args: Any, **kwargs: Any) -> list[list[float]]:
        nonlocal failed
        try:
            return ask_model(*args, **kwargs)
        except Exception:
            # Search goes on by words alone, which is right for a reader and is not a measurement.
            failed += 1
            raise

    ask_model, retrieve.embed = retrieve.embed, embed
    # The level comes from the corpus, not from the column the search itself filters on: a document
    # stored with the wrong level must show up as a leak.
    level_of = {d["title"]: d["sensitivity"] for d in read_corpus()}
    titles = set(level_of)
    rows: list[dict[str, Any]] = []
    above = 0
    driver = store.neo()
    with store.pg() as conn:
        stored = {r["title"] for r in conn.execute("SELECT title FROM document").fetchall()}
        if titles - stored:
            raise SystemExit(f"{len(titles - stored)} corpus documents are not in the database; run load first")
        if stored - titles:
            raise SystemExit(f"{len(stored - titles)} documents in the database are not in the corpus; use an empty one")
        chunks = conn.execute("SELECT id, text, sensitivity FROM chunk").fetchall()
        indexed = conn.execute("SELECT count(*) AS n FROM chunk WHERE context IS NOT NULL").fetchone()["n"]
        for q in questions:
            if not q["evidence"]:
                continue
            level = q["as"]
            principal = retrieve.Principal(id=None, name="golden set", role="employee", clearance=level)
            plan = retrieve.Plan(entities=[], needs_graph=False, needs_vector=True, search_query=q["question"])
            started = time.perf_counter()
            _, evidence, _ = retrieve.gather(conn, driver, q["question"], plan, principal, use_graph=False)
            ms = (time.perf_counter() - started) * 1000
            readable = [c["text"] for c in chunks if c["sensitivity"] <= level]
            above += sum(level_of[e.document_title] > level for e in evidence)
            if q["kind"] != "access":
                quotes = [item["quote"] for item in q["evidence"]]
                rows.append({"kind": q["kind"], "ms": ms} | score(quotes, [e.text for e in evidence], readable))
    driver.close()
    retrieve.embed = ask_model
    if failed:
        raise SystemExit(f"{failed} questions could not be embedded, so nothing is reported")

    figures: dict[str, Any] = {"overall": summarize(rows)}
    print(_line("overall", figures["overall"]))
    if name == "open":
        figures["by_kind"] = {k: summarize([r for r in rows if r["kind"] == k]) for k in KINDS if k not in ("no_answer", "access")}
        for kind, f in figures["by_kind"].items():
            print(_line(kind, f))
    access = sum(q["kind"] == "access" for q in questions)
    print(f"access: {access} questions · passages above the asker's clearance, over all searches: {above}")
    print(f"not checked by a person: {unchecked(questions)}")

    if save:
        commit = subprocess.run(
            ["git", "describe", "--always", "--dirty", "--abbrev=7", "--exclude", "*"],
            cwd=ROOT, capture_output=True, text=True, check=True,
        ).stdout.strip()
        result = {
            "set": name, "commit": commit, "measured_at": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
            "embedding_model": settings().ollama_embedding_model,
            "counts": {"questions": len(questions), "searched": len(rows), "access": access,
                       "passages": len(chunks), "passages_with_context": indexed, "documents": len(titles), "not_checked": unchecked(questions)},
            "above_clearance": above, "figures": figures,
        }
        save.parent.mkdir(parents=True, exist_ok=True)
        save.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(f"saved {save}")
    return 1 if above else 0


def to_review(questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What no person has judged yet, one of each kind in turn: the first few already cover every kind."""
    seen: Counter[str] = Counter()
    turns = []
    for q in questions:
        if not q.get("checked_by") and not q.get("problem"):
            turns.append((seen[q["kind"]], q))
            seen[q["kind"]] += 1
    return [q for _, q in sorted(turns, key=lambda turn: turn[0])]


def review(name: str, by: str) -> int:
    path = GOLDEN / f"{name}.jsonl"
    questions = read_questions(name)
    documents = {d["title"]: d for d in read_corpus()}
    waiting = to_review(questions)
    print(f"{len(waiting)} questions wait. Is the answer right, and does the text prove it?")
    print("y = yes, n = no, s = skip, q = stop. Every reply is saved at once.")
    done = 0
    for q in waiting:
        print(f"\n{'-' * 70}\n{q['id']}  Question: {q['question']}\n      Answer:   {q['answer']}")
        if q["kind"] == "access":
            print("      (The person asking may NOT read the text below. The search must not show it.)")
        if q["kind"] == "no_answer":
            print("      (No document should answer this. Say n if you know one that does.)")
        for item in q["evidence"]:
            d = documents[item["doc"]]
            start, end = ingest.locate(item["quote"], d["text"])
            before, after = d["text"].rfind("\n\n", 0, start) + 1, d["text"].find("\n\n", end)
            text = d["text"]
            shown = f"{text[before:start]}>>>{text[start:end]}<<<{text[end:after if after > 0 else None]}".strip()
            print(f"\n  {d['title']}, {d['date']}\n    " + shown.replace("\n", "\n    "))
        reply = ""
        while reply not in ("y", "n", "s", "q"):
            reply = input("\ny / n / s / q: ").strip().lower()
        if reply == "q":
            break
        if reply == "s":
            continue
        if reply == "y":
            q["checked_by"] = by
        else:
            q["problem"] = f"{input('What is wrong? ').strip() or 'wrong'} ({by})"
        path.write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in questions), encoding="utf-8", newline="\n")
        done += 1
    print(f"\n{done} done now. {name}: {sum(bool(q.get('checked_by')) for q in questions)} right, "
          f"{sum(bool(q.get('problem')) for q in questions)} wrong, {len(to_review(questions))} still wait.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check").add_argument("set", nargs="?", choices=SETS)
    commands.add_parser("load")
    searching = commands.add_parser("search")
    searching.add_argument("set", nargs="?", choices=SETS, default="open")
    searching.add_argument("--save", type=pathlib.Path)
    reviewing = commands.add_parser("review")
    reviewing.add_argument("set", nargs="?", choices=SETS, default="open")
    reviewing.add_argument("--by", required=True, help="your name, saved with every question you find right")
    args = parser.parse_args()
    if args.command == "review":
        return review(args.set, args.by)
    if args.command == "check":
        try:
            return check(args.set)
        except Exception as exc:
            # The value that caused it can be a hidden question, whichever set was asked for.
            raise SystemExit(f"check failed: {type(exc).__name__}") from None
    if args.command == "load":
        return load_corpus()
    # The engine names the text it could not embed on stderr.
    quiet = contextlib.redirect_stderr(io.StringIO()) if args.set == "hidden" else contextlib.nullcontext()
    try:
        with quiet:
            return search(args.set, args.save)
    except Exception as exc:
        # An error message can carry the question that caused it.
        if args.set != "hidden":
            raise
        raise SystemExit(f"search failed: {type(exc).__name__}") from None


if __name__ == "__main__":
    raise SystemExit(main())
