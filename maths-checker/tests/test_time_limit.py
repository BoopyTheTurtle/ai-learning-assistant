"""The time limit, seen through POST /check.

PATHOLOGICAL passes every size cap. Its double exponential is too large to
evaluate at any sample point, so the check falls through to SymPy's simplifier,
which needs far more than a minute for the 60th power.
"""

import multiprocessing
import threading
import time

from fastapi.testclient import TestClient

from maths_checker.app import create_app

PATHOLOGICAL = {
    "student": "exp(exp(x^2+20))+(sin(x)+cos(x)+tan(x)+exp(x))^60",
    "expected": "exp(exp(x^2+20))+(sin(x)+cos(x)+tan(x)+exp(x)+1)^60-1",
}
EASY = {"student": "2x", "expected": "x+x"}


def test_a_pathological_expression_times_out_and_the_service_recovers(client):
    # `client` holds the session's own workers; count processes on top of them.
    with TestClient(create_app(timeout_seconds=1.0, workers=1)) as limited:
        processes_before = len(multiprocessing.active_children())

        started = time.monotonic()
        response = limited.post("/check", json=PATHOLOGICAL)
        elapsed = time.monotonic() - started

        assert response.status_code == 200
        assert response.json() == {"outcome": "timeout"}
        assert 1.0 <= elapsed < 8.0

        # The only worker was killed and replaced: the next check is answered,
        # and no extra process is left spinning.
        assert limited.post("/check", json=EASY).json() == {"outcome": "equivalent"}
        assert len(multiprocessing.active_children()) == processes_before

        # Twice in a row, to show the replacement is itself replaceable.
        assert limited.post("/check", json=PATHOLOGICAL).json() == {"outcome": "timeout"}
        assert limited.post("/check", json=EASY).json() == {"outcome": "equivalent"}


def test_other_requests_are_answered_while_one_worker_is_stuck():
    with TestClient(create_app(timeout_seconds=3.0, workers=2)) as limited:
        stuck = threading.Thread(target=limited.post, args=("/check",), kwargs={"json": PATHOLOGICAL})
        stuck.start()
        time.sleep(0.5)
        started = time.monotonic()
        assert limited.post("/check", json=EASY).json() == {"outcome": "equivalent"}
        assert time.monotonic() - started < 2.0
        stuck.join()


def test_a_request_gets_503_when_every_worker_stays_busy():
    app = create_app(timeout_seconds=3.0, workers=1, queue_seconds=0.2)
    with TestClient(app) as limited:
        stuck = threading.Thread(target=limited.post, args=("/check",), kwargs={"json": PATHOLOGICAL})
        stuck.start()
        time.sleep(0.5)
        response = limited.post("/check", json=EASY)
        stuck.join()
        assert response.status_code == 503
        assert response.json() == {"detail": "busy"}
