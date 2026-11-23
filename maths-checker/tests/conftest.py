import pytest
from fastapi.testclient import TestClient

from maths_checker.app import create_app


@pytest.fixture(scope="session")
def client():
    with TestClient(create_app()) as test_client:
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
