"""Equivalence by chapter. Every test goes through POST /check.

The expected outcomes are worked by hand from Terminale maths; no test asks
SymPy what the right answer is.
"""

import pytest


def test_identical_expressions_are_equivalent(check):
    assert check("2*x + 3", "2*x + 3") == {"outcome": "equivalent"}


def test_expressions_with_different_values_are_different(check):
    assert check("2*x + 3", "2*x + 4") == {"outcome": "different"}


ALGEBRA_EQUIVALENT = [
    ("(x+1)^2", "x^2 + 2*x + 1"),  # expanded versus factored
    ("(x-1)*(x+1)", "x^2 - 1"),
    ("x*(x+2) - 3", "(x-1)*(x+3)"),
    ("3 + 2*x", "2*x + 3"),  # reordered terms
    ("x*2", "2*x"),
    ("2/4", "1/2"),  # equal fractions
    ("0.5", "1/2"),
    ("0,5", "1/2"),  # French decimal comma
    ("x/2 + x/3", "5*x/6"),
    ("(x^2-1)/(x-1)", "x+1"),
    ("2*(x+3)", "2*x+6"),
    ("sqrt(8)", "2*sqrt(2)"),
    ("1/sqrt(2)", "sqrt(2)/2"),
    ("x^(1/2)", "sqrt(x)"),
    ("x^(-1)", "1/x"),
    ("sqrt(x)^2", "x"),  # equal on the common domain x >= 0
    ("abs(x)", "sqrt(x^2)"),
    ("n*x", "x*n"),
    ("(x+1)^10 - (x+1)^10 + 4", "4"),
]

ALGEBRA_DIFFERENT = [
    ("(x+1)^2", "x^2 + 1"),  # the classic wrong expansion
    ("x^2", "2*x"),  # equal at x = 0 and x = 2 only
    ("x^2", "x^3"),  # equal at x = 0 and x = 1 only
    ("0.333333333", "1/3"),
    ("sqrt(x^2)", "x"),  # differs for x < 0
    ("abs(x)", "x"),
    ("-x^2", "(-x)^2"),
    ("x + 1/10^100", "x"),  # a tiny offset is still an offset
    ("x + exp(-1000)", "x"),
    ("exp(x) + exp(-1000000)", "exp(x)"),
    ("exp(-1000)", "0"),
    ("sin(pi*x)", "0"),  # zero at every integer, and nowhere else
    ("2*x", "2*n"),
    ("abs(x-5000)", "5000-x"),  # equal only for x <= 5000
    ("1/(x+1)", "1/x + 1"),
    ("sqrt(x+1)", "sqrt(x)+1"),
    ("2", "3"),
    ("sqrt(2)", "1.41421356"),
]


@pytest.mark.parametrize("student,expected", ALGEBRA_EQUIVALENT)
def test_algebra_equivalent(outcome, student, expected):
    assert outcome(student, expected) == "equivalent"


@pytest.mark.parametrize("student,expected", ALGEBRA_DIFFERENT)
def test_algebra_different(outcome, student, expected):
    assert outcome(student, expected) == "different"


SUITES_EQUIVALENT = [
    ("6*2^(n-1)", "3*2^n"),  # geometric, first term written at rank 1
    ("2*2^n", "2^(n+1)"),
    ("2 + 3*(n-1)", "3*n - 1"),  # arithmetic
    ("(1/2)^n", "1/2^n"),
    ("2^(-n)", "(1/2)^n"),
    ("0.5^n", "(1/2)^n"),
    ("(n^2+n)/2", "n*(n+1)/2"),  # 1 + 2 + ... + n
    ("(1-2^(n+1))/(1-2)", "2^(n+1) - 1"),  # 1 + 2 + ... + 2^n
    ("(-1)^(n+2)", "(-1)^n"),
    ("1 + 1/n", "(n+1)/n"),
    ("1000*1.05^n", "1000*(21/20)^n"),
    ("4^n", "2^(2*n)"),
    ("cos(pi*n)", "(-1)^n"),  # true because n is an integer
    ("sin(pi*n)", "0"),
    ("5 - 2*(1/3)^n", "5 - 2/3^n"),
]

SUITES_DIFFERENT = [
    ("3*2^(n+1)", "3*2^n"),
    ("6^n", "3*2^n"),  # equal at n = 1 only
    ("2*n + 1", "2*n - 1"),
    ("(-1)^(n+1)", "(-1)^n"),
    ("-2^n", "(-2)^n"),  # equal for odd n only
    ("n^2", "2^n"),  # equal at n = 2 and n = 4 only
    ("3*n + 2", "3*2^n"),
    ("2^n + 1", "2^(n+1)"),  # equal at n = 0 only
    ("1/n", "1/(n+1)"),
]


@pytest.mark.parametrize("student,expected", SUITES_EQUIVALENT)
def test_suites_equivalent(outcome, student, expected):
    assert outcome(student, expected) == "equivalent"


@pytest.mark.parametrize("student,expected", SUITES_DIFFERENT)
def test_suites_different(outcome, student, expected):
    assert outcome(student, expected) == "different"


LIMITS_EQUIVALENT = [
    ("+inf", "+inf"),
    ("inf", "+inf"),
    ("-inf", "-inf"),
    ("+∞", "+inf"),
    ("-∞", "-inf"),
    ("0.5", "1/2"),
    ("3/6", "1/2"),
    ("-0", "0"),
    ("exp(1)", "e"),
    ("ln(4)/2", "ln(2)"),
    ("e^0", "1"),
    ("ln(e)", "1"),
    ("sin(pi)", "0"),
    ("cos(pi/3)", "1/2"),
]

LIMITS_DIFFERENT = [
    ("-inf", "+inf"),
    ("+inf", "-inf"),
    ("0", "+inf"),
    ("+inf", "0"),
    ("10^100", "+inf"),
    ("x", "+inf"),
    ("1", "0"),
    ("-1/2", "1/2"),
    ("e", "2.718281828"),
    ("pi", "3.14"),
]


@pytest.mark.parametrize("student,expected", LIMITS_EQUIVALENT)
def test_limits_equivalent(outcome, student, expected):
    assert outcome(student, expected) == "equivalent"


@pytest.mark.parametrize("student,expected", LIMITS_DIFFERENT)
def test_limits_different(outcome, student, expected):
    assert outcome(student, expected) == "different"


@pytest.mark.parametrize(
    "student", ["2*inf", "inf - inf", "x + inf", "inf/inf", "exp(inf)", "--inf", "(inf)"]
)
def test_infinity_only_stands_alone(check, student):
    assert check(student, "+inf") == {"outcome": "unparseable", "field": "student"}


DERIVATIVES_EQUIVALENT = [
    ("(x+1)*e^x", "exp(x) + x*exp(x)"),  # (x e^x)'
    ("2x*e^(x^2)", "2*x*exp(x^2)"),  # (e^(x^2))'
    ("-x^(-2)", "-1/x^2"),  # (1/x)'
    ("sqrt(x)/(2*x)", "1/(2*sqrt(x))"),  # (sqrt x)'
    ("((x-1)-(x+1))/(x-1)^2", "-2/(x-1)^2"),  # ((x+1)/(x-1))'
    ("1/x + 1/(x+1)", "(2*x+1)/(x^2+x)"),  # (ln(x^2+x))'
    ("3*(2*x+1)^2*2", "6*(2*x+1)^2"),  # ((2x+1)^3)'
    ("24*x^2 + 24*x + 6", "6*(2*x+1)^2"),
    ("ln(x) + 1", "1 + ln(x)"),  # (x ln x)'
    ("cos(x)^2 - sin(x)^2", "cos(2*x)"),  # (sin x cos x)'
    ("1 - 2*sin(x)^2", "cos(2*x)"),
    ("1 + tan(x)^2", "1/cos(x)^2"),  # (tan x)'
    ("-exp(-x)", "-1/exp(x)"),
    ("exp(x)^2", "exp(2*x)"),
    ("(1 - ln(x))/x^2", "1/x^2 - ln(x)/x^2"),  # (ln(x)/x)'
]

DERIVATIVES_DIFFERENT = [
    ("3*x", "3*x^2"),  # (x^3)' with the power dropped
    ("e^(x^2)", "2*x*e^(x^2)"),  # chain rule forgotten
    ("sin(x)", "-sin(x)"),  # (cos x)' with the wrong sign
    ("-1/x^2", "1/x"),
    ("1/x^2", "-1/x^2"),
    ("x*exp(x)", "(x+1)*exp(x)"),  # product rule forgotten
    ("1/(2*x)", "1/(2*sqrt(x))"),
    ("2/(x-1)^2", "-2/(x-1)^2"),
    ("cos(x)", "cos(2*x)"),
    ("2*x + 1", "(2*x+1)/(x^2+x)"),
]


@pytest.mark.parametrize("student,expected", DERIVATIVES_EQUIVALENT)
def test_derivatives_equivalent(outcome, student, expected):
    assert outcome(student, expected) == "equivalent"


@pytest.mark.parametrize("student,expected", DERIVATIVES_DIFFERENT)
def test_derivatives_different(outcome, student, expected):
    assert outcome(student, expected) == "different"


LN_EXP_TRIG_EQUIVALENT = [
    ("2*ln(abs(x))", "ln(x^2)"),
    ("ln(2) + ln(x)", "ln(2*x)"),
    ("-ln(x)", "ln(1/x)"),
    ("ln(x) + ln(x+1)", "ln(x^2+x)"),
    ("ln(exp(x))", "x"),
    ("exp(ln(x))", "x"),  # equal on the common domain x > 0
    ("2*ln(x)", "ln(x^2)"),  # equal on the common domain x > 0
    ("e*exp(x)", "exp(x+1)"),
    ("1/exp(x)", "exp(-x)"),
    ("exp(x)*exp(2)", "exp(x+2)"),
    ("exp(x*ln(2))", "2^x"),
    ("sin(x)^2 + cos(x)^2", "1"),
    ("sin(x)/cos(x)", "tan(x)"),
    ("2*sin(x)*cos(x)", "sin(2*x)"),
    ("-cos(x)", "cos(x+pi)"),
    ("sin(x+2*pi)", "sin(x)"),
    ("cos(-x)", "cos(x)"),
]

LN_EXP_TRIG_DIFFERENT = [
    ("ln(x) + 1", "ln(x+1)"),
    ("exp(x) + exp(2)", "exp(x+2)"),
    ("ln(x)^2", "ln(x^2)"),
    ("ln(-x)", "ln(x)"),  # no common domain
    ("exp(x^2)", "exp(x)^2"),
    ("cos(x)", "sin(x)"),
    ("2*sin(x)", "sin(2*x)"),
    ("sin(-x)", "sin(x)"),
    ("ln(x)", "x"),
]


@pytest.mark.parametrize("student,expected", LN_EXP_TRIG_EQUIVALENT)
def test_ln_exp_trig_equivalent(outcome, student, expected):
    assert outcome(student, expected) == "equivalent"


@pytest.mark.parametrize("student,expected", LN_EXP_TRIG_DIFFERENT)
def test_ln_exp_trig_different(outcome, student, expected):
    assert outcome(student, expected) == "different"
