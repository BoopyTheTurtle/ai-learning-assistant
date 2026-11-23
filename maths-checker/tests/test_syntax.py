"""The input syntax and the request shape, seen through POST /check."""

import pytest

SAME_MEANING = [
    ("2x", "2*x"),  # implicit multiplication
    ("2 x", "2*x"),
    ("2(x+1)", "2*x+2"),
    ("(x+1)(x-1)", "x^2-1"),
    ("x(x+1)", "x^2+x"),
    ("xe^x", "x*exp(x)"),
    ("ex", "e*x"),
    ("2pi", "2*pi"),
    ("3n*2^n", "3*n*2^n"),
    ("2sqrt(x)", "2*sqrt(x)"),
    ("x^2(x+1)", "x^3+x^2"),  # a bracket after an exponent is a product
    ("x**2", "x^2"),
    ("x²", "x^2"),
    ("2×x", "2*x"),
    ("x÷2", "x/2"),
    ("3−x", "3-x"),
    ("√(x)", "sqrt(x)"),
    ("π", "pi"),
    ("X + 1", "x + 1"),  # capitals from a phone keyboard
    ("Exp(X)", "exp(x)"),
    ("-x^2", "0 - x*x"),  # a power binds tighter than a minus sign
    ("2^-n", "1/2^n"),
    ("2^3^2", "512"),  # powers group from the right
    ("1/2*x", "x/2"),
    ("6/2/3", "1"),
    ("2 - 3 - 4", "-5"),
    ("+x", "x"),
    ("2*-x", "-2*x"),
    ("e^(2x)", "exp(2*x)"),
    ("1/(2x)", "1/(2*x)"),
    ("  x  ", "x"),
    ("10^100", "10^50*10^50"),
]


@pytest.mark.parametrize("student,expected", SAME_MEANING)
def test_spellings_with_the_same_meaning(outcome, student, expected):
    assert outcome(student, expected) == "equivalent"


UNPARSEABLE = [
    "",
    "   ",
    "2 +",
    "* 2",
    "(x",
    "x)",
    "()",
    "2 3",  # two numbers side by side
    "x2",
    "sinx",  # a function needs brackets
    "sin x",
    "sin",
    "y",  # only x and n are variables
    "log(x)",  # ambiguous in France: write ln
    "1/2x",  # (1/2)x or 1/(2x)?
    "1/2(x+1)",
    "e^2x",  # e^2 * x or e^(2x)?
    "x^2x",
    "x = 2",
    "2..3",
    "2.",
    "1e5",
    "0x10",
    "1_000",
    "x!",
    "f(x)",
    "[x]",
    "{x}",
    "|x|",
    "x; n",
    "x\n+1",
    "x^",
    "2^^3",
    "1/0",  # a constant with no real value
    "ln(-1)",
    "ln(0)",
    "sqrt(-4)",
    "0^0",
    "(-8)^(1/3)",
    "x/0",  # no real value for any x
    "ln(-1-x^2)",
    "sqrt(-1-n)",
]


@pytest.mark.parametrize("text", UNPARSEABLE)
def test_malformed_student_input_is_unparseable(check, text):
    assert check(text, "x") == {"outcome": "unparseable", "field": "student"}


def test_malformed_expected_input_names_the_expected_field(check):
    assert check("x", "2 +") == {"outcome": "unparseable", "field": "expected"}


def test_expected_is_reported_first_when_both_are_malformed(check):
    assert check("(", ")") == {"outcome": "unparseable", "field": "expected"}


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"student": "x"},
        {"expected": "x"},
        {"student": 1, "expected": "x"},
        {"student": None, "expected": "x"},
        {"student": ["x"], "expected": "x"},
        [],
        "x",
    ],
)
def test_a_body_of_the_wrong_shape_is_rejected_with_422(client, body):
    assert client.post("/check", json=body).status_code == 422


def test_invalid_json_is_rejected_with_422_and_the_service_keeps_answering(client, check):
    response = client.post(
        "/check", content=b"{not json", headers={"content-type": "application/json"}
    )
    assert response.status_code == 422
    assert check("x", "x") == {"outcome": "equivalent"}


def test_check_is_the_only_endpoint(client):
    for path in ["/", "/docs", "/openapi.json", "/redoc", "/health"]:
        assert client.get(path).status_code == 404
    assert client.get("/check").status_code == 405
