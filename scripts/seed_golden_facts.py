"""Put the facts in `eval/golden/facts.json` into the graph, without a model.

    python scripts/eval_golden.py load     # first
    python scripts/seed_golden_facts.py

This is a declared evaluation-only exception to "only approval writes to the graph", like
`callosum.evaluate.seed_graph`: the facts stand for what a careful reviewer would have approved, so
that graph search can be measured without extraction. Never use it for product data. Every write is
a MERGE, so running it again changes nothing.
"""

from __future__ import annotations

import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "src")]

from callosum import ingest, store  # noqa: E402

GOLDEN = ROOT / "eval" / "golden"


def main() -> int:
    facts = json.loads((GOLDEN / "facts.json").read_text(encoding="utf-8"))
    titles = {d["title"] for d in json.loads((GOLDEN / "corpus.json").read_text(encoding="utf-8-sig"))}
    with store.pg() as conn:
        rows = conn.execute(
            "SELECT d.title, c.id, c.text FROM chunk c JOIN document d ON d.id = c.document_id "
            "WHERE d.title = ANY(%s) ORDER BY d.title, c.ordinal",
            (list(titles),),
        ).fetchall()
    chunks: dict[str, list] = {}
    for r in rows:
        chunks.setdefault(r["title"], []).append(r)
    if titles - set(chunks):
        raise SystemExit(f"{len(titles - set(chunks))} corpus documents are not in the database; "
                         "run scripts/eval_golden.py load first")

    # Place every quote before writing anything, so a stale load leaves the graph untouched.
    placed = []
    for f in facts:
        chunk_id = next((str(c["id"]) for c in chunks[f["doc"]] if ingest.locate(f["quote"], c["text"])), None)
        if chunk_id is None:
            raise SystemExit(f"a quote is in no passage of {f['doc']}; load the corpus again")
        placed.append((f, chunk_id))

    driver = store.neo()
    for f, chunk_id in placed:
        for end in ("source", "target"):
            store.apply_entity(driver, {"name": f[end], "type": f[f"{end}_type"], "chunk_id": chunk_id})
        store.apply_relationship(driver, {
            "source": f["source"], "type": f["rel"], "target": f["target"],
            "quote": f["quote"], "chunk_id": chunk_id,
        })
    driver.close()
    print(f"seeded {len(placed)} facts")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
