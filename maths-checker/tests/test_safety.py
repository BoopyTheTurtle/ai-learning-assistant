"""Hostile and oversized input, seen through POST /check."""

import time

import pytest

CODE = [
    "__import__('os').system('x')",
    "__import__('os')",
    "x.real",
    "x.__class__",
    "x.__class__.__mro__",
    "().__class__.__bases__[0].__subclasses__()",
    "lambda: 1",
    "lambda x: x",
    "(lambda x: x)(1)",
    "eval('1')",
    "exec('1')",
    "open('f')",
    "1 if 1 else 2",
    "[1, 2]",
    "x[0]",
    "'a'",
    '"a"',
    "x := 1",
    "print(1)",
    "getattr(x, 'real')",
    "Symbol('x')",
    "sympify('1')",
    "S(1)",
    "x # comment",
    "1; import os",
    "x\\n",
]


@pytest.mark.parametrize("text", CODE)
def test_code_is_unparseable_as_student_input(check, text):
    assert check(text, "x") == {"outcome": "unparseable", "field": "student"}


@pytest.mark.parametrize("text", CODE)
def test_code_is_unparseable_as_expected_input(check, text):
    assert check("x", text) == {"outcome": "unparseable", "field": "expected"}


def test_code_that_would_write_a_file_writes_nothing(check, tmp_path):
    target = tmp_path / "pwned.txt"
    path = target.as_posix()
    attacks = [
        f"open('{path}', 'w').write('x')",
        f"__import__('pathlib').Path('{path}').touch()",
        f"__import__('os').system('echo x > {path}')",
        f"exec(\"open('{path}','w')\")",
    ]
    for attack in attacks:
        assert check(attack, "x")["outcome"] == "unparseable"
        assert check("x", attack)["outcome"] == "unparseable"
    assert not target.exists()
    assert list(tmp_path.iterdir()) == []


HUGE = [
    "9**9**9",
    "9^9^9",
    "9^(9^9)",
    "(9^999)^999",
    "x^9999999",
    "x^(1/99999)",
    "2^(-99999)",
    "10^10^10",
    "12345678901234567890123",  # a literal longer than 20 digits
    "9" * 150,
    "x" * 201,  # longer than 200 characters
    "(" * 60 + "x" + ")" * 60,  # nested deeper than 25
    "-" * 60 + "x",
    "+".join(["x"] * 90),  # more than 120 tokens
    "sqrt(" * 30 + "x" + ")" * 30,
]


@pytest.mark.parametrize("text", HUGE)
def test_oversized_input_is_unparseable_and_answered_fast(check, text):
    started = time.monotonic()
    assert check(text, "x") == {"outcome": "unparseable", "field": "student"}
    assert time.monotonic() - started < 1.0


def test_megabyte_input_is_unparseable(check):
    assert check("x+" * 500_000 + "x", "x")["outcome"] == "unparseable"


def test_large_but_allowed_numbers_are_answered(outcome):
    assert outcome("2^1000", "4^500") == "equivalent"
    assert outcome("2^1000", "2^1000 + 1") == "different"
    assert outcome("x^1000", "x^999*x") == "equivalent"
    assert outcome("2^(2^(2^n))", "2^(2^(2^n))") == "equivalent"
    assert outcome("2^(2^(2^n))", "2^(2^(2^n)) + 1") == "different"
