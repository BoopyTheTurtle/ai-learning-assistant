"""The HTTP service: one endpoint, POST /check."""

import hmac
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StrictStr

from .pool import Busy, TimedOut, WorkerPool
from .syntax import MAX_INPUT_LENGTH

DEFAULT_TIMEOUT_SECONDS = 2.0
DEFAULT_WORKERS = 2
DEFAULT_QUEUE_SECONDS = 5.0
MIN_SECRET_LENGTH = 16


class CheckRequest(BaseModel):
    student: StrictStr
    expected: StrictStr


def create_app(timeout_seconds=None, workers=None, queue_seconds=None, secret=None):
    if secret is None:
        secret = os.environ.get("MATHS_CHECKER_SECRET", "")
    expected_header = f"Bearer {secret}".encode()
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
        # Refused at start-up rather than on the first request, so that a
        # missing secret stops a deploy instead of failing every check.
        if len(secret) < MIN_SECRET_LENGTH:
            raise RuntimeError(
                f"Set MATHS_CHECKER_SECRET to at least {MIN_SECRET_LENGTH} characters"
            )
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

    # Before routing, so a stranger learns nothing from validation errors.
    @app.middleware("http")
    async def require_secret(request: Request, call_next):
        given = request.headers.get("authorization", "").encode()
        if not hmac.compare_digest(given, expected_header):
            return JSONResponse(status_code=401, content={"detail": "unauthorized"})
        return await call_next(request)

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
