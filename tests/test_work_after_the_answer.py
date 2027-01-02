"""Documents that are being read must not take the threads that answer requests."""

import threading
import time

import httpx
import pytest
from fastapi import BackgroundTasks, FastAPI

from meridian.api import later


@pytest.mark.anyio
async def test_pages_answer_while_more_documents_are_read_than_the_server_has_threads():
    import anyio

    app, done, running = FastAPI(), threading.Event(), []

    @app.post("/read")
    def read(background: BackgroundTasks) -> None:
        later.after(background)(lambda: (running.append(1), done.wait(20)))

    @app.get("/page")
    def page() -> str:
        return "here"

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://x") as http, anyio.create_task_group() as group:
        for _ in range(45):  # FastAPI has 40 threads
            group.start_soon(http.post, "/read")
        stop = time.monotonic() + 5
        while len(running) < 32 and time.monotonic() < stop:
            await anyio.sleep(0.02)
        try:
            with anyio.fail_after(5):
                assert (await http.get("/page")).json() == "here"
        finally:
            done.set()
    assert len(running) == 45  # the ones that waited were read too


@pytest.fixture
def anyio_backend():
    return "asyncio"
