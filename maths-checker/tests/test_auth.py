"""The shared secret. Only the app holds it; any other caller is refused."""

import pytest
from fastapi.testclient import TestClient

from maths_checker.app import create_app

EASY = {"student": "2x", "expected": "x+x"}


def test_a_request_without_the_header_is_refused(client):
    # A client of the same service that sends no authorization header at all.
    stranger = TestClient(client.app)
    response = stranger.post("/check", json=EASY)
    assert response.status_code == 401
    assert response.json() == {"detail": "unauthorized"}


def test_a_request_with_an_empty_header_is_refused(client):
    response = client.post("/check", json=EASY, headers={"authorization": ""})
    assert response.status_code == 401


def test_a_request_with_a_wrong_secret_is_refused(client):
    response = client.post("/check", json=EASY, headers={"authorization": "Bearer wrong"})
    assert response.status_code == 401


def test_the_secret_must_be_sent_as_a_bearer_token(client, secret):
    response = client.post("/check", json=EASY, headers={"authorization": secret})
    assert response.status_code == 401


def test_a_refused_request_is_refused_before_its_body_is_read(client):
    response = client.post(
        "/check",
        content=b"not json",
        headers={"authorization": "Bearer wrong", "content-type": "application/json"},
    )
    assert response.status_code == 401


def test_a_request_with_the_secret_is_answered(client):
    response = client.post("/check", json=EASY)
    assert response.status_code == 200
    assert response.json() == {"outcome": "equivalent"}


@pytest.mark.parametrize("secret", ["", "too-short"])
def test_the_service_refuses_to_start_without_a_long_enough_secret(secret):
    with pytest.raises(RuntimeError, match="MATHS_CHECKER_SECRET"):
        with TestClient(create_app(secret=secret)):
            pass
