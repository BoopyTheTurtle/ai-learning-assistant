"""The HTTP service: one endpoint, POST /check."""

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StrictStr

from .pool import Busy, TimedOut, WorkerPool
from .syntax import MAX_INPUT_LENGTH

DEFAULT_TIMEOUT_SECONDS = 2.0
DEFAULT_WORKERS = 2
DEFAULT_QUEUE_SECONDS = 5.0


class CheckRequest(BaseModel):
    student: StrictStr
    expected: StrictStr


def create_app(timeout_seconds=None, workers=None, queue_seconds=None):
    if timeout_seconds is None:
        timeout_seconds = float(
            os.environ.get("MATHS_CHECKER_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_SECONDS)
        )
    if workers is None:
        workers = int(os.environ.get("MATHS_CHECKER_WORKERS", DEFAULT_WORKERS))
    if queue_seconds is None:
        queue_seconds = float(
            os.environ.get("MATHS_CHECKER_QUEUE_SECONDS", DEFAULT_QUEUE_SECONDS)
        )
    pool = WorkerPool(workers, timeout_seconds, queue_seconds)

    @asynccontextmanager
    async def lifespan(_app):
        pool.start()
        try:
            yield
        finally:
            pool.stop()

    app = FastAPI(
        title="Maths checker",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    # A plain `def`: FastAPI runs it in a thread, so waiting on a worker
    # process leaves the event loop free.
    @app.post("/check")
    def check(request: CheckRequest):
        # Refuse oversized input here, before it crosses the pipe.
        if len(request.expected) > MAX_INPUT_LENGTH:
            return {"outcome": "unparseable", "field": "expected"}
        if len(request.student) > MAX_INPUT_LENGTH:
            return {"outcome": "unparseable", "field": "student"}
        try:
            return pool.run(request.student, request.expected)
        except TimedOut:
            return {"outcome": "timeout"}
        except Busy:
            return JSONResponse(status_code=503, content={"detail": "busy"})

    return app


app = create_app()
