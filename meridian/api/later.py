"""Long work after the answer: reading documents and notes with the AI, sending, and looking for duplicate names.

FastAPI runs a background task on one of the 40 threads that also answer requests. Forty documents being
read would leave none, and every page of every company would wait. These have threads of their own.
"""

import asyncio
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from typing import Any

from fastapi import BackgroundTasks

# shortcut: in this process, and the 33rd job waits for a place; P6.6-C makes them rows that a worker takes
_JOBS = ThreadPoolExecutor(32, thread_name_prefix="after-answer")


async def _run(job: Callable[..., Any], *args: Any) -> None:
    await asyncio.get_running_loop().run_in_executor(_JOBS, copy_context().run, job, *args)


def after(background: BackgroundTasks) -> Callable[..., None]:
    """What the domain takes as `schedule`."""
    return lambda job, *args: background.add_task(_run, job, *args)
