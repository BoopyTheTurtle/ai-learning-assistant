"""Decide whether two expressions are equal on their common real domain.

The verdict rests on evaluation at fixed sample points (see numeric.py):
one point where both expressions are defined and their values provably differ
gives "different"; agreement at enough points gives "equivalent". SymPy settles
the rare cases where too few sample points fall in the common domain.

This module runs inside a worker process that the service can kill.
"""

import random
from fractions import Fraction

import sympy

from .numeric import Undefined, Unknown, compare, evaluate
from .syntax import ParseError, parse, variables

EQUIVALENT = "equivalent"
DIFFERENT = "different"
UNPARSEABLE = "unparseable"

MIN_AGREEING_POINTS = 6

# Values of x at many scales and on both sides of zero: awkward rationals, which
# no identity singles out, then a few integers, where terms vanish exactly.
_X_MAGNITUDES = [
    "0.00000137", "0.0113", "0.137", "0.37", "0.53", "0.73", "0.91", "1.21", "1.7",
    "2.3", "3.1", "4.6", "7.9", "13.7", "29.3", "61.1", "127.3", "1009.7",
    "10000.3", "1000000.7", "1000000000.1",
]
_X_SAMPLES = [s * Fraction(m) for m in _X_MAGNITUDES for s in (1, -1)]
_X_SAMPLES += [Fraction(k) for k in (0, 1, -1, 2, -2)]
# n is a natural number.
_N_SAMPLES = [Fraction(k) for k in list(range(0, 26)) + [37, 50, 100, 1000, 10 ** 6]]


def _sample_points(names):
    if not names:
        return [{}]
    if names == {"x"}:
        return [{"x": value} for value in _X_SAMPLES]
    if names == {"n"}:
        return [{"n": value} for value in _N_SAMPLES]
    rng = random.Random(20240517)
    return [
        {"x": rng.choice(_X_SAMPLES), "n": rng.choice(_N_SAMPLES)} for _ in range(80)
    ]


def _value(tree, point):
    """Return (status, value) with status "ok", "undefined" or "unknown"."""
    try:
        return "ok", evaluate(tree, point)
    except Undefined:
        return "undefined", None
    except (Unknown, ArithmeticError, ValueError, TypeError, RecursionError):
        return "unknown", None


def _nowhere_defined(tree):
    points = _sample_points(variables(tree))
    return all(_value(tree, point)[0] == "undefined" for point in points)


_X = sympy.Symbol("x", real=True)
_N = sympy.Symbol("n", integer=True, nonnegative=True)
_SYMPY_FUNCTIONS = {
    "sqrt": sympy.sqrt, "exp": sympy.exp, "ln": sympy.log, "abs": sympy.Abs,
    "sin": sympy.sin, "cos": sympy.cos, "tan": sympy.tan,
}


def _to_sympy(node):
    """Build a SymPy expression node by node. No string ever reaches SymPy."""
    kind = node[0]
    if kind == "num":
        return sympy.Rational(node[1].numerator, node[1].denominator)
    if kind == "var":
        return _X if node[1] == "x" else _N
    if kind == "const":
        return sympy.pi if node[1] == "pi" else sympy.E
    if kind == "neg":
        return -_to_sympy(node[1])
    if kind == "call":
        return _SYMPY_FUNCTIONS[node[1]](_to_sympy(node[2]))
    left, right = _to_sympy(node[1]), _to_sympy(node[2])
    if kind == "add":
        return left + right
    if kind == "sub":
        return left - right
    if kind == "mul":
        return left * right
    if kind == "div":
        return left / right
    return sympy.Pow(left, right)


def _symbolic_verdict(student, expected, agreed_numerically):
    """Let SymPy confirm or overturn what the sample points suggest."""
    difference = _to_sympy(student) - _to_sympy(expected)
    if agreed_numerically:
        # SymPy cancels like terms as it builds the difference. A non-zero
        # constant left over is an offset too small for the sample points.
        if not difference.free_symbols and difference.is_zero is False:
            return DIFFERENT
        return EQUIVALENT
    return EQUIVALENT if sympy.simplify(difference) == 0 else DIFFERENT


def check(student_text, expected_text):
    """Return the response body for one request."""
    try:
        expected = parse(expected_text)
    except ParseError:
        return {"outcome": UNPARSEABLE, "field": "expected"}
    try:
        student = parse(student_text)
    except ParseError:
        return {"outcome": UNPARSEABLE, "field": "student"}

    if student[0] == "inf" or expected[0] == "inf":
        return {"outcome": EQUIVALENT if student == expected else DIFFERENT}

    # An answer must have a real value somewhere: 1/0, ln(-1) and x/0 do not.
    if _nowhere_defined(expected):
        return {"outcome": UNPARSEABLE, "field": "expected"}
    if _nowhere_defined(student):
        return {"outcome": UNPARSEABLE, "field": "student"}

    names = variables(student) | variables(expected)
    agreeing = 0
    points = _sample_points(names)
    for point in points:
        student_status, student_value = _value(student, point)
        if student_status != "ok":
            continue
        expected_status, expected_value = _value(expected, point)
        if expected_status != "ok":
            continue
        verdict = compare(student_value, expected_value)
        if verdict == "differ":
            return {"outcome": DIFFERENT}
        if verdict == "agree":
            agreeing += 1

    agreed = agreeing >= min(MIN_AGREEING_POINTS, len(points))
    return {"outcome": _symbolic_verdict(student, expected, agreed)}
