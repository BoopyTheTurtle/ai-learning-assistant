import pytest
from fastapi.testclient import TestClient

from maths_checker.app import create_app

SECRET = "test-secret-for-the-maths-checker"


@pytest.fixture(scope="session")
def secret():
    return SECRET


@pytest.fixture(scope="session")
def start():
    """A client on a fresh service with the given settings, sending the secret."""

    def _start(**settings):
        return TestClient(
            create_app(secret=SECRET, **settings),
            headers={"authorization": f"Bearer {SECRET}"},
        )

    return _start


@pytest.fixture(scope="session")
def client(start):
    with start() as test_client:
        yield test_client


@pytest.fixture(scope="session")
def check(client):
    def _check(student, expected):
        response = client.post("/check", json={"student": student, "expected": expected})
        assert response.status_code == 200, response.text
        return response.json()

    return _check


@pytest.fixture(scope="session")
def outcome(check):
    return lambda student, expected: check(student, expected)["outcome"]
