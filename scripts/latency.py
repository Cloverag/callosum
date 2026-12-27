"""How long each read takes, next to the least it could take. Local databases only; nothing is written.

    MERIDIAN_DEV_AUTO_AUTH=true uvicorn meridian.api.main:app --port 8010      # in one window
    python scripts/latency.py http://127.0.0.1:8010                            # in another

The floor of a list is `/health` (the web framework and nothing else) plus its bare database work on one
open connection: say which workspace, check the person, read the rows. Compare two versions on the same
machine within the same hour: another machine gives other numbers.
"""

import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import psycopg

from callosum.config import settings
from callosum.store import DEFAULT_WORKSPACE_ID

READS = ["/health", "/auth/context", "/api/meetings", "/api/decisions", "/api/commitments",
         "/api/documents", "/api/facts", "/api/graph"]
DASHBOARD = ["/api/meetings", "/api/commitments", "/api/board-members?active=all", "/api/decisions",
             "/api/conflicts?status=pending", "/api/graph", "/api/facts", "/api/membership/requests"]


def middle(work, repeats: int) -> tuple[float, float]:
    """The middle and the slowest of `repeats`, in ms. The first three are not counted."""
    took = []
    for _ in range(repeats + 3):
        started = time.perf_counter()
        work()
        took.append((time.perf_counter() - started) * 1000)
    return statistics.median(took[3:]), max(took[3:])


def main(base: str) -> None:
    with psycopg.connect(settings().postgres_app_dsn) as conn:
        def bare() -> None:
            conn.execute("SELECT set_config('app.workspace_id', %s, false)", (DEFAULT_WORKSPACE_ID,))
            conn.execute("SELECT p.id, p.name, m.role FROM principal p JOIN membership m ON m.principal_id = p.id"
                         " WHERE m.workspace_id = %s AND m.active LIMIT 1", (DEFAULT_WORKSPACE_ID,)).fetchone()
            conn.execute("SELECT * FROM meeting ORDER BY scheduled_start NULLS LAST, created_at").fetchall()
            conn.commit()

        database, _ = middle(bare, 30)

    with httpx.Client(base_url=base, timeout=60) as client, ThreadPoolExecutor(len(DASHBOARD)) as pool:
        def read(url: str) -> None:
            client.get(url).raise_for_status()

        rows = {url: middle(lambda: read(url), 30) for url in READS}
        rows["the dashboard's 8 at once"] = middle(lambda: list(pool.map(read, DASHBOARD)), 15)

    for name, (ms, slowest) in rows.items():
        print(f"{name:<28}{ms:>7.1f} ms   slowest {slowest:>5.0f}")
    print(f"{'floor of a list':<28}{rows['/health'][0] + database:>7.1f} ms   {database:.1f} of it the database")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8010")
