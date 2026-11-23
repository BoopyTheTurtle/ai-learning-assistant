"""Evaluate a parsed expression at one point, on the real domain.

A value is either an exact Fraction or an mpmath interval that encloses the
true value. Two disjoint intervals therefore prove that two expressions differ
at that point; rounding never causes a wrong "different".
"""

import math
from fractions import Fraction

from mpmath import iv, mp

PRECISION_BITS = 400
MAX_EXACT_BITS = 4096
MAX_EXP_ARGUMENT = 10 ** 6
MAX_TRIG_ARGUMENT = 10 ** 30
MAX_STRADDLING_POWER = 64

iv.prec = PRECISION_BITS
mp.prec = PRECISION_BITS


class Undefined(Exception):
    """The expression has no real value at this point."""


class Unknown(Exception):
    """The evaluator cannot settle the value at this point."""


def _lo(value):
    return mp.make_mpf(value._mpi_[0])


def _hi(value):
    return mp.make_mpf(value._mpi_[1])


def to_interval(value):
    if isinstance(value, Fraction):
        if value.denominator == 1:
            return iv.mpf(value.numerator)
        return iv.mpf(value.numerator) / iv.mpf(value.denominator)
    return value


def _sign(value):
    """Return 1, -1 or 0 when the sign is certain, else None."""
    if isinstance(value, Fraction):
        return (value > 0) - (value < 0)
    lo, hi = _lo(value), _hi(value)
    if lo > 0:
        return 1
    if hi < 0:
        return -1
    if lo == 0 and hi == 0:
        return 0
    return None


def _certain_sign(value):
    sign = _sign(value)
    if sign is None:
        raise Unknown()
    return sign


def _exact(value):
    """Keep exact values exact while they stay small."""
    if max(value.numerator.bit_length(), value.denominator.bit_length()) > MAX_EXACT_BITS:
        return to_interval(value)
    return value


def _arith(kind, a, b):
    if isinstance(a, Fraction) and isinstance(b, Fraction):
        if kind == "add":
            return _exact(a + b)
        if kind == "sub":
            return _exact(a - b)
        return _exact(a * b)
    a, b = to_interval(a), to_interval(b)
    if kind == "add":
        return a + b
    if kind == "sub":
        return a - b
    return a * b


def _div(a, b):
    if _certain_sign(b) == 0:
        raise Undefined()
    if isinstance(a, Fraction) and isinstance(b, Fraction):
        return _exact(a / b)
    return to_interval(a) / to_interval(b)


def _exp(a):
    if isinstance(a, Fraction) and a == 0:
        return Fraction(1)
    a = to_interval(a)
    if _hi(a) > MAX_EXP_ARGUMENT or _lo(a) < -MAX_EXP_ARGUMENT:
        raise Unknown()
    return iv.exp(a)


def _ln(a):
    if _certain_sign(a) <= 0:
        raise Undefined()
    if isinstance(a, Fraction) and a == 1:
        return Fraction(0)
    return iv.log(to_interval(a))


def _sqrt(a):
    sign = _certain_sign(a)
    if sign < 0:
        raise Undefined()
    if sign == 0:
        return Fraction(0)
    if isinstance(a, Fraction):
        num, den = math.isqrt(a.numerator), math.isqrt(a.denominator)
        if num * num == a.numerator and den * den == a.denominator:
            return Fraction(num, den)
    return iv.sqrt(to_interval(a))


def _abs(a):
    if isinstance(a, Fraction):
        return abs(a)
    sign = _sign(a)
    if sign is None:
        return iv.mpf([0, max(-_lo(a), _hi(a))])
    return -a if sign < 0 else a


def _trig_argument(a):
    a = to_interval(a)
    if _hi(a) > MAX_TRIG_ARGUMENT or _lo(a) < -MAX_TRIG_ARGUMENT:
        raise Unknown()
    return a


def _sin(a):
    if isinstance(a, Fraction) and a == 0:
        return Fraction(0)
    return iv.sin(_trig_argument(a))


def _cos(a):
    if isinstance(a, Fraction) and a == 0:
        return Fraction(1)
    return iv.cos(_trig_argument(a))


def _tan(a):
    return _div(_sin(a), _cos(a))


_FUNCTIONS = {
    "sqrt": _sqrt, "exp": _exp, "ln": _ln, "abs": _abs,
    "sin": _sin, "cos": _cos, "tan": _tan,
}


def _integer_value(value):
    """Return the int a value certainly equals, else None."""
    if isinstance(value, Fraction):
        return value.numerator if value.denominator == 1 else None
    lo, hi = _lo(value), _hi(value)
    if lo == hi and mp.isint(lo):
        return int(lo)
    return None


def _pow(base, exponent):
    k = _integer_value(exponent)
    base_sign = _sign(base)
    if k is not None:
        if base_sign == 0:
            if k > 0:
                return Fraction(0)
            raise Undefined()
        if isinstance(base, Fraction):
            bits = max(base.numerator.bit_length(), base.denominator.bit_length())
            if bits * abs(k) <= MAX_EXACT_BITS:
                return base ** k
            base = to_interval(base)
        if base_sign is None:
            if 0 < k <= MAX_STRADDLING_POWER:
                result = base
                for _ in range(k - 1):
                    result = result * base
                return result
            raise Unknown()
        magnitude = _exp(iv.mpf(k) * iv.log(base if base_sign > 0 else -base))
        return -magnitude if base_sign < 0 and k % 2 else magnitude
    # Non-integer exponent: a^b = exp(b ln a), defined for a > 0 (and 0^b = 0 for b > 0).
    if base_sign is None:
        raise Unknown()
    if base_sign < 0:
        if isinstance(exponent, Fraction):
            raise Undefined()
        raise Unknown()
    if base_sign == 0:
        if _certain_sign(exponent) > 0:
            return Fraction(0)
        raise Undefined()
    return _exp(to_interval(exponent) * iv.log(to_interval(base)))


def evaluate(node, point):
    """Evaluate `node` with the variables bound by `point` (name -> Fraction)."""
    kind = node[0]
    if kind == "num":
        return node[1]
    if kind == "var":
        return point[node[1]]
    if kind == "const":
        return iv.mpf(iv.pi) if node[1] == "pi" else iv.exp(1)
    if kind == "neg":
        value = evaluate(node[1], point)
        return -value
    if kind == "call":
        return _FUNCTIONS[node[1]](evaluate(node[2], point))
    left, right = evaluate(node[1], point), evaluate(node[2], point)
    if kind == "div":
        return _div(left, right)
    if kind == "pow":
        return _pow(left, right)
    return _arith(kind, left, right)


def compare(a, b):
    """Return "agree", "differ" or "unsure" for two values at the same point."""
    if isinstance(a, Fraction) and isinstance(b, Fraction):
        return "agree" if a == b else "differ"
    a, b = to_interval(a), to_interval(b)
    if _hi(a) < _lo(b) or _hi(b) < _lo(a):
        return "differ"
    # The intervals overlap. Count that as agreement only when they are tight;
    # a wide interval means cancellation destroyed the evidence.
    difference = a - b
    width = _hi(difference) - _lo(difference)
    magnitude = max(abs(_lo(a)), abs(_hi(a)), abs(_lo(b)), abs(_hi(b)))
    if width <= mp.mpf(10) ** -90 or width <= mp.mpf(10) ** -50 * magnitude:
        return "agree"
    return "unsure"
