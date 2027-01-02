"""Draw where the time goes, as a flame graph. Local databases only.

    python scripts/flame.py api api/graph out.svg [repeats]    # one read of the API, waiting included
    python scripts/flame.py ask "Who ...?" out.svg [repeats]   # a question, with the model's two replies made up
    python scripts/flame.py import meridian.api.main out.svg   # what starting up costs
    python scripts/flame.py cpuprofile file.cpuprofile out.svg # from `node --cpu-prof` or Chrome

The wider a bar, the more time was spent in it or in what it called. A sampler looks at every thread each
millisecond and notes what it is doing, so waiting for a database is seen too, which a CPU profiler hides.
Prints the widest functions as text. Use it to find a slow spot, and `scripts/latency.py` to time it:
watching costs time, so the milliseconds here are shares and not measurements.
"""

from __future__ import annotations

import html
import importlib
import json
import os
import pathlib
import sys
import threading
import time
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "src")]
Stacks = Counter[tuple[str, ...]]


def name(frame) -> str:
    path = frame.f_code.co_filename.replace("\\", "/")
    for mark in (f"{ROOT.as_posix()}/", "/site-packages/", "/Lib/"):
        if mark in path:
            path = path.rsplit(mark, 1)[1]
            break
    return f"{frame.f_code.co_qualname} ({path})"


def watch(work, *, keep) -> Stacks:
    """Runs `work` and counts, each millisecond, every stack that `keep` accepts."""
    stacks: Stacks = Counter()
    done = threading.Event()

    def look() -> None:
        while not done.is_set():
            time.sleep(0.001)  # not done.wait: on Windows that looks only every 15 ms
            for ident, frame in sys._current_frames().items():
                if ident == threading.get_ident():
                    continue
                stack = []
                while frame:
                    stack.append(name(frame))
                    frame = frame.f_back
                if keep(stack):
                    stacks[tuple(reversed(stack))] += 1

    sys.setswitchinterval(0.0005)
    sampler = threading.Thread(target=look)
    sampler.start()
    try:
        work()
    finally:
        done.set()
        sampler.join()
    return stacks


def made_up_model() -> None:
    """Replies at once, so that only our own part of a question is seen. Vectors stay real."""
    from callosum import retrieve, store

    with store.pg() as conn:
        names = [r["name"] for r in conn.execute(
            "SELECT payload->>'name' AS name FROM proposed_change WHERE kind = 'add_entity' LIMIT 2")]
    retrieve.structured = lambda system, user, output, **_: output(
        entities=names, needs_graph=True, needs_vector=True, search_query=user[-80:])
    retrieve.generate = lambda *_args, **_: "The board agreed to it [1]."


def of_api(url: str, repeats: int, *, question: bool = False) -> Stacks:
    os.environ["MERIDIAN_ASK_LIMIT_PER_MINUTE"] = "0"  # it asks far more than a person may
    from fastapi.testclient import TestClient

    from meridian.api.main import app

    with TestClient(app, headers={"X-Requested-With": "flame"}) as client:
        if question:
            made_up_model()

        def read() -> None:
            reply = client.post("/api/ask", json={"question": url}) if question else client.get(url)
            reply.raise_for_status()

        for _ in range(5):
            read()
        # Only the thread that runs the route: the others just wait for it, sleep until something is due, or
        # make the graph ready at the start.
        return watch(lambda: [read() for _ in range(repeats)],
                     keep=lambda stack: any("meridian/" in s or "callosum/" in s for s in stack)
                     and not any("flame.py" in s or s.startswith(("_work (meridian/delivery", "_warm_up (")) for s in stack))


def of_cpuprofile(path: str) -> Stacks:
    profile = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    nodes = {n["id"]: n for n in profile["nodes"]}
    parent = {child: n["id"] for n in profile["nodes"] for child in n.get("children", [])}
    stacks: Stacks = Counter()
    for node, took in zip(profile["samples"], profile["timeDeltas"], strict=True):
        stack, at = [], node
        while at in parent:
            call = nodes[at]["callFrame"]
            stack.append(f"{call['functionName'] or '(anonymous)'} ({call['url'].rsplit('/', 1)[-1]}:{call['lineNumber'] + 1})")
            at = parent[at]
        if stack and stack[-1].split(" ")[0] not in ("(idle)", "(program)"):
            stacks[tuple(reversed(stack))] += max(took, 0)
    return stacks


def draw(stacks: Stacks, title: str) -> str:
    """An SVG of 1,200 pixels. Point at a bar for its name and share."""
    total = sum(stacks.values())
    rows: list[str] = []
    deepest = 0

    def bars(group: Stacks, depth: int, left: float) -> None:
        nonlocal deepest
        by_first: dict[str, Stacks] = {}
        for stack, n in group.items():
            if stack:
                by_first.setdefault(stack[0], Counter())[stack[1:]] += n
        for call, rest in sorted(by_first.items()):
            share = sum(rest.values()) / total
            width = share * 1200
            if width >= 0.5:
                deepest = max(deepest, depth)
                ours = "meridian/" in call or "callosum/" in call
                text = html.escape(call)
                fits = html.escape(call[: int(width / 6.2)]) if width > 30 else ""
                y = 30 + depth * 17
                rows.append(f'<g><title>{text}: {share:.1%}</title><rect x="{left:.1f}" y="{y}" width="{width:.1f}" '
                            f'height="16" fill="{"#f2a33c" if ours else "#f6d8a8"}" stroke="#fff"/>'
                            f'<text x="{left + 3:.1f}" y="{y + 12}">{fits}</text></g>')
                bars(rest, depth + 1, left)
            left += width

    bars(stacks, 0, 0.0)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 {60 + deepest * 17}" '
            'font-family="monospace" font-size="10"><rect width="100%" height="100%" fill="#fff"/>'
            f'<text x="4" y="18" font-size="13">{html.escape(title)} (darker bars are our own code)</text>{"".join(rows)}</svg>')


def main(kind: str, what: str, out: str, repeats: str = "100") -> None:
    sys.setrecursionlimit(10_000)
    started = time.perf_counter()
    if kind in ("api", "ask"):
        stacks = of_api(what, int(repeats), question=kind == "ask")
    elif kind == "import":
        stacks = watch(lambda: importlib.import_module(what), keep=lambda s: any("importlib" in x for x in s))
    elif kind == "cpuprofile":
        stacks = of_cpuprofile(what)
    else:
        raise SystemExit(__doc__)
    if not stacks:
        raise SystemExit("nothing was seen: too short, or it failed")
    pathlib.Path(out).write_text(draw(stacks, f"{kind} {what}"), encoding="utf-8")
    total = sum(stacks.values())
    inside: Counter[str] = Counter()
    alone: Counter[str] = Counter()
    for stack, n in stacks.items():
        alone[stack[-1]] += n
        for call in set(stack):
            inside[call] += n
    print(f"{out}: {total} samples, {time.perf_counter() - started:.0f} s")
    for head, counts in (("with what it calls", inside), ("on its own", alone)):
        print(f"-- {head}")
        for call, n in counts.most_common(25):
            print(f"{n / total:>7.1%}  {call}")


if __name__ == "__main__":
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    main(*sys.argv[1:5])
