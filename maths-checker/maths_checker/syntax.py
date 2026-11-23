"""Parse the plain-text maths syntax into a small tree of tuples.

Nothing here evaluates Python: a hand-written tokenizer and recursive-descent
parser accept a fixed set of characters, names and operators and reject the rest.

Tree nodes:
    ("num", Fraction)            ("var", "x" | "n")       ("const", "e" | "pi")
    ("inf", +1 | -1)             ("neg", a)               ("call", name, a)
    ("add" | "sub" | "mul" | "div" | "pow", a, b)
"""

from fractions import Fraction

MAX_INPUT_LENGTH = 200
MAX_TOKENS = 120
MAX_DEPTH = 25
MAX_NUMBER_DIGITS = 20
MAX_EXPONENT = 1000
MAX_CONSTANT_BITS = 8192

VARIABLES = ("x", "n")
CONSTANTS = ("e", "pi")
FUNCTIONS = ("sqrt", "exp", "ln", "sin", "cos", "tan", "abs")
INFINITY = "inf"

# Longest first, so that "exp" wins over "e" followed by "x".
_NAMES = sorted(VARIABLES + CONSTANTS + FUNCTIONS + (INFINITY,), key=len, reverse=True)

_REPLACEMENTS = {
    "×": "*", "·": "*", "⋅": "*", "÷": "/", "−": "-", "–": "-",
    "π": "pi", "∞": "inf", "√": "sqrt", "²": "^2", "³": "^3",
}
_ASCII_LETTERS = "abcdefghijklmnopqrstuvwxyz"
_DIGITS = "0123456789"


class ParseError(Exception):
    pass


def _tokenize(text):
    if len(text) > MAX_INPUT_LENGTH:
        raise ParseError("input too long")
    for old, new in _REPLACEMENTS.items():
        text = text.replace(old, new)
    text = text.replace("**", "^")
    tokens = []
    i, length = 0, len(text)
    while i < length:
        ch = text[i]
        if ch in " \t":
            i += 1
        elif ch in _DIGITS:
            j = i
            while j < length and text[j] in _DIGITS:
                j += 1
            whole, frac = text[i:j], ""
            if j + 1 < length and text[j] in ".," and text[j + 1] in _DIGITS:
                k = j + 1
                while k < length and text[k] in _DIGITS:
                    k += 1
                frac, j = text[j + 1:k], k
            if len(whole) + len(frac) > MAX_NUMBER_DIGITS:
                raise ParseError("number too long")
            tokens.append(("num", Fraction(int(whole + frac), 10 ** len(frac))))
            i = j
        elif ch.lower() in _ASCII_LETTERS:
            j = i
            while j < length and text[j].lower() in _ASCII_LETTERS:
                j += 1
            run = text[i:j].lower()
            pos = 0
            while pos < len(run):
                for name in _NAMES:
                    if run.startswith(name, pos):
                        kind = "func" if name in FUNCTIONS else "name"
                        tokens.append((kind, name))
                        pos += len(name)
                        break
                else:
                    raise ParseError("unknown name")
            i = j
        elif ch in "+-*/^()":
            tokens.append((ch, ch))
            i += 1
        else:
            raise ParseError("unexpected character")
        if len(tokens) > MAX_TOKENS:
            raise ParseError("too many tokens")
    return tokens


class _Parser:
    def __init__(self, tokens):
        self.tokens = tokens
        self.pos = 0
        self.depth = 0

    def peek(self):
        return self.tokens[self.pos][0] if self.pos < len(self.tokens) else None

    def take(self):
        token = self.tokens[self.pos]
        self.pos += 1
        return token

    def expect(self, kind):
        if self.peek() != kind:
            raise ParseError("expected " + kind)
        return self.take()

    def enter(self):
        self.depth += 1
        if self.depth > MAX_DEPTH:
            raise ParseError("nested too deeply")

    def leave(self):
        self.depth -= 1

    def expression(self):
        node = self.term()
        while self.peek() in ("+", "-"):
            op = self.take()[0]
            node = ("add" if op == "+" else "sub", node, self.term())
        return node

    def term(self):
        node, bare_exponent = self.factor()
        after_division = False
        while True:
            kind = self.peek()
            if kind in ("*", "/"):
                self.take()
                right, bare_exponent = self.factor()
                node = ("mul" if kind == "*" else "div", node, right)
                after_division = kind == "/"
            elif kind in ("name", "func", "("):
                # Implicit multiplication. Refuse the readings a student may
                # not intend: 1/2x and e^2x.
                if after_division:
                    raise ParseError("ambiguous product after a division")
                if bare_exponent and kind != "(":
                    raise ParseError("ambiguous product after an exponent")
                right, bare_exponent = self.factor()
                node = ("mul", node, right)
            else:
                return node

    def factor(self):
        """Return (node, bare_exponent)."""
        if self.peek() in ("+", "-"):
            self.enter()
            op = self.take()[0]
            node, bare = self.factor()
            self.leave()
            return (("neg", node) if op == "-" else node), bare
        return self.power()

    def power(self):
        base = self.primary()
        if self.peek() != "^":
            return base, False
        self.take()
        self.enter()
        bare = self.peek() != "("
        exponent = self.exponent()
        self.leave()
        return ("pow", base, exponent), bare

    def exponent(self):
        if self.peek() in ("+", "-"):
            self.enter()
            op = self.take()[0]
            node = self.exponent()
            self.leave()
            return ("neg", node) if op == "-" else node
        return self.power()[0]

    def primary(self):
        kind = self.peek()
        if kind == "num":
            return ("num", self.take()[1])
        if kind == "name":
            name = self.take()[1]
            if name == INFINITY:
                raise ParseError("inf must stand alone")
            return ("var" if name in VARIABLES else "const", name)
        if kind == "func":
            name = self.take()[1]
            self.expect("(")
            self.enter()
            argument = self.expression()
            self.leave()
            self.expect(")")
            return ("call", name, argument)
        if kind == "(":
            self.take()
            self.enter()
            node = self.expression()
            self.leave()
            self.expect(")")
            return node
        raise ParseError("unexpected token")


def _bits(value):
    return max(value.numerator.bit_length(), value.denominator.bit_length())


def _fold(node):
    """Return the exact rational value of a constant subtree, or None.

    Raises ParseError for exponents and constants beyond the size caps, so that
    nothing downstream ever computes a number like 9^9^9.
    """
    kind = node[0]
    if kind == "num":
        return node[1]
    if kind in ("var", "const"):
        return None
    if kind == "neg":
        value = _fold(node[1])
        return None if value is None else -value
    if kind == "call":
        _fold(node[2])
        return None
    left, right = _fold(node[1]), _fold(node[2])
    if kind == "pow":
        if right is not None and (
            abs(right.numerator) > MAX_EXPONENT or right.denominator > MAX_EXPONENT
        ):
            raise ParseError("exponent too large")
        if left is None or right is None or right.denominator != 1:
            return None
        exponent = right.numerator
        if left == 0 and exponent <= 0:
            return None
        if _bits(left) * abs(exponent) > MAX_CONSTANT_BITS:
            raise ParseError("constant too large")
        return left ** exponent
    if left is None or right is None:
        return None
    if kind == "div":
        if right == 0:
            return None
        value = left / right
    elif kind == "mul":
        value = left * right
    elif kind == "add":
        value = left + right
    else:
        value = left - right
    if _bits(value) > MAX_CONSTANT_BITS:
        raise ParseError("constant too large")
    return value


def parse(text):
    """Return the tree for `text`, or raise ParseError."""
    if not isinstance(text, str):
        raise ParseError("not text")
    tokens = _tokenize(text)
    if not tokens:
        raise ParseError("empty")
    kinds = [kind for kind, _ in tokens]
    values = [value for _, value in tokens]
    if values == [INFINITY] or (len(values) == 2 and values == ["+", INFINITY]):
        return ("inf", 1)
    if values == ["-", INFINITY] and kinds[0] == "-":
        return ("inf", -1)
    parser = _Parser(tokens)
    try:
        tree = parser.expression()
    except RecursionError:
        raise ParseError("nested too deeply") from None
    if parser.pos != len(tokens):
        raise ParseError("unexpected token")
    _fold(tree)
    return tree


def variables(node):
    """Return the set of variable names used in the tree."""
    if node[0] == "var":
        return {node[1]}
    found = set()
    for child in node[1:]:
        if isinstance(child, tuple):
            found |= variables(child)
    return found
