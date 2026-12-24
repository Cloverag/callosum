"""Measures what the model suggests from meeting notes (P6-D).

Reads the made-up meetings in `eval/notes/` through `meridian.notes.suggest`, the function the
product uses, and scores the result against `gold.json`. Needs the configured model provider,
and no database. Every run is written to its own file in `eval/notes/runs/`.

    python scripts/eval_notes.py

The bar below was set before any run was measured. Change it only in a commit that says why.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import subprocess
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "src")]

from callosum import extract, ingest  # noqa: E402
from meridian import notes  # noqa: E402

CASES = ROOT / "eval" / "notes"
#: Must hold in every run: nothing suggested that should not be, no wrong person, no reversed
#: stance, and this share of the expected items found.
MIN_FOUND = 0.8


def load() -> dict[str, dict[str, Any]]:
    gold = json.loads((CASES / "gold.json").read_text(encoding="utf-8"))
    return {name: case | {"text": (CASES / f"{name}.txt").read_text(encoding="utf-8")} for name, case in gold.items()}


def _touches(suggestion: dict[str, Any], phrase: str, text: str) -> bool:
    at = text.index(phrase)
    return suggestion["start"] < at + len(phrase) and at < suggestion["end"]


def score(case: dict[str, Any], found: list[dict[str, Any]]) -> dict[str, list[str]]:
    """Which expected items came back, and what came back that should not have."""
    result: dict[str, list[str]] = {k: [] for k in ("found", "missed", "never", "reversed", "wrong_person", "extra")}
    expected_by: set[int] = set()
    for want in case["expect"]:
        good = False
        for i, s in enumerate(found):
            if s["kind"] != want["kind"] or not any(_touches(s, p, case["text"]) for p in want["near"]):
                continue
            expected_by.add(i)
            named, person = (s["person"] or "").casefold(), (want.get("person") or "").casefold()
            if s["stance"] != want.get("stance"):
                result["reversed"].append(s["quote"])
            elif "person" in want and named and not (person and (person in named or named in person)):
                result["wrong_person"].append(f"{s['person']}: {s['quote']}")
            else:
                good = True
        result["found" if good else "missed"].append(want["near"][0])
    for i, s in enumerate(found):
        if not case["expect"] or any(_touches(s, n["near"], case["text"]) for n in case["never"]):
            result["never"].append(f"{s['kind']}: {s['quote']}")
        elif i not in expected_by:
            result["extra"].append(f"{s['kind']}: {s['quote']}")
    return result


def measure(case: dict[str, Any]) -> dict[str, Any]:
    chunks = [{"id": c.ordinal, "text": c.text, "start_char": c.start_char} for c in ingest.chunk(case["text"])]
    found, refused, unread = notes.suggest(case["text"], chunks)
    return score(case, found) | {
        "refused": [f"{reason}: {candidate.quote}" for _, candidate, reason in refused],
        "unread": [f"{type(exc).__name__}: {exc}" for _, exc in unread],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", type=int, default=3, help="a hosted model varies between runs (default 3)")
    runs = max(1, parser.parse_args().runs)

    cases = load()
    jobs = [(run, name) for run in range(1, runs + 1) for name in cases]
    with ThreadPoolExecutor(max_workers=3) as pool:
        details = list(pool.map(lambda job: {"run": job[0], "meeting": job[1]} | measure(cases[job[1]]), jobs))

    totals = []
    for run in range(1, runs + 1):
        t: Counter[str] = Counter()
        for d in details:
            if d["run"] == run:
                t.update({k: len(v) for k, v in d.items() if isinstance(v, list)})
        wanted = t["found"] + t["missed"]
        totals.append({
            "run": run, "expected": wanted, **t,
            "passed": not (t["never"] or t["reversed"] or t["wrong_person"] or t["unread"])
            and t["found"] >= MIN_FOUND * wanted,
        })

    commit = subprocess.run(
        ["git", "describe", "--always", "--dirty", "--abbrev=7", "--exclude", "*"],
        cwd=ROOT, capture_output=True, text=True, check=True,
    ).stdout.strip()
    now = dt.datetime.now(dt.UTC)
    stamp = extract.stamp()
    report = {
        "commit": commit, "measured_at": now.isoformat(timespec="seconds"), "provider": stamp["provider"],
        "model": stamp["extractor_model"], "prompt_version": notes.PROMPT_VERSION, "min_found": MIN_FOUND,
        "totals": totals, "details": details,
    }
    out = CASES / "runs" / f"{now:%Y-%m-%dT%H%M%S}-{commit}.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"{stamp['extractor_model']} · {notes.PROMPT_VERSION} · {commit}")
    for t in totals:
        print(
            f"run {t['run']}: found {t['found']}/{t['expected']} · should not be there {t['never']} · "
            f"reversed {t['reversed']} · wrong person {t['wrong_person']} · extra {t['extra']} · "
            f"refused {t['refused']} · parts not read {t['unread']} · {'PASS' if t['passed'] else 'FAIL'}"
        )
    print(f"saved {out.relative_to(ROOT)}")
    return 0 if all(t["passed"] for t in totals) else 1


if __name__ == "__main__":
    raise SystemExit(main())
