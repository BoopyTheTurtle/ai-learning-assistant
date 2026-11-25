# Maths checker

A small Python service that tells the app whether a student's expression equals the
expected one. It exposes one endpoint, `POST /check`, and is the only part of the system
outside TypeScript.

## Run it

Python 3.11. From `maths-checker/`:

```
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt     (Windows)
.venv/bin/python -m pip install -r requirements-dev.txt         (macOS, Linux)

$env:MATHS_CHECKER_SECRET = "a-secret-of-16-characters-or-more"     (Windows)
export MATHS_CHECKER_SECRET=a-secret-of-16-characters-or-more        (macOS, Linux)
.venv\Scripts\python -m uvicorn maths_checker.app:app --port 8000
```

The service needs `MATHS_CHECKER_SECRET`, 16 characters at least, to start, and answers
only requests that carry it as `Authorization: Bearer <secret>`; any other gets `401`.
The app sends its own `MATHS_CHECKER_SECRET`. `npm run dev`, the browser tests,
`npm run eval`, and `npm run demo:seed` send `MATHS_CHECKER_SECRET` from the environment
when it is set, and a fixed local one otherwise; set it to use a checker named by
`MATHS_CHECKER_URL`.

With Docker:

```
docker build -t maths-checker .
docker run --rm -p 8000:8000 -e MATHS_CHECKER_SECRET=a-secret-of-16-characters-or-more maths-checker
```

The image runs as a non-root user and holds only the runtime dependencies.

Try it:

```
curl -X POST http://localhost:8000/check -H "content-type: application/json" \
  -H "authorization: Bearer a-secret-of-16-characters-or-more" \
  -d '{"student": "6*2^(n-1)", "expected": "3*2^n"}'
{"outcome":"equivalent"}
```

## Run the tests

```
.venv\Scripts\python -m pytest
```

Every test posts to `/check` through FastAPI's test client. The expected outcomes are
worked by hand; no test asks SymPy for the right answer. The suite starts real worker
processes and takes about 20 seconds, most of it in the time-limit tests.

## API contract

`POST /check` with a JSON body:

```json
{ "student": "6*2^(n-1)", "expected": "3*2^n" }
```

Both fields are required strings. The response is `200` with one of:

| Body | Meaning |
|---|---|
| `{"outcome": "equivalent"}` | The two expressions are equal wherever both are defined. |
| `{"outcome": "different"}` | They differ, or the service could not show them equal. |
| `{"outcome": "unparseable", "field": "student"}` | The named field is outside the syntax or the limits below, or has no real value. `field` is `"student"` or `"expected"`; when both fail, it names `"expected"`. |
| `{"outcome": "timeout"}` | The check ran past the time limit and was abandoned. No verdict. |

Other statuses:

- `401` with `{"detail": "unauthorized"}`: the secret is missing or wrong. Checked
  before the body is read.
- `422`: the body is invalid JSON, a field is missing, or a field is not a string.
- `503` with `{"detail": "busy"}`: every worker stayed busy for 5 seconds. Retry.

Treat `timeout` and `503` as "no verdict", never as a wrong answer.

## Input syntax

Plain text that a keypad can produce.

| Write | For |
|---|---|
| `12`, `0.5`, `0,5` | Numbers. A comma or a point marks the decimals. Numbers are exact: `0.5` equals `1/2`, and `0.333` differs from `1/3`. |
| `x`, `n` | The variables. `x` is real. `n` is a natural number (0, 1, 2, …). |
| `e`, `pi` | The constants. |
| `+ - * /` | The four operations. |
| `^` | Power. `**` means the same. |
| `( )` | Grouping. |
| `sqrt(…) exp(…) ln(…) sin(…) cos(…) tan(…) abs(…)` | Functions. Brackets are required. Angles are in radians. |
| `+inf`, `-inf`, `inf` | An infinite limit. It stands alone: `2*inf` is unparseable. |

Rules:

- **Precedence.** Powers bind tightest and group from the right, then the minus sign,
  then `*` and `/` from the left, then `+` and `-`. So `-x^2` is `-(x^2)`, `2^3^2` is
  `2^9`, and `1/2*x` is `x/2`. Write `(-2)^n` for a negative base.
- **Implicit multiplication.** `2x`, `2(x+1)`, `(x+1)(x-1)`, `xe^x`, `2sqrt(x)` and
  `x^2(x+1)` are products.
- **Ambiguous products are refused.** `1/2x` and `e^2x` are unparseable, because a
  student may mean `1/(2x)` or `e^(2x)`. Add `*` or brackets.
- **Capitals and keypad symbols.** Letters are read in lower case. `× · ÷ − π ∞ √ ² ³`
  are accepted.
- **`log` is refused**, since it means the decimal logarithm in French classrooms. Write
  `ln`.

Anything else is unparseable: other letters, `=`, `!`, `|x|`, quotes, brackets other
than `( )`, `1e5`.

## What "equivalent" means

Two expressions are equivalent when they take the same value at every point where both
have a real value. `n` ranges over the natural numbers, `x` over the reals. A power
with a non-integer exponent needs a positive base, as in the Terminale definition
`a^b = exp(b ln a)`.

Consequences to know:

- `(x^2-1)/(x-1)` equals `x+1`, and `2*ln(x)` equals `ln(x^2)`: the service compares
  values on the common domain and ignores a difference between the domains.
- `sqrt(x^2)` differs from `x`, because they disagree for negative `x`.
- `cos(pi*n)` equals `(-1)^n`, because `n` is an integer.
- `+inf` equals only `+inf`; a finite value never equals an infinite one.

### How the service decides

1. It evaluates both expressions at about 45 fixed values of `x` (from 10⁻⁶ to 10⁹, both
   signs) or 31 values of `n` (0 to 25, then up to 10⁶). Values are exact fractions
   where possible and 400-bit intervals otherwise. An interval encloses the true value,
   so two disjoint intervals prove a difference: rounding never produces a wrong
   `different`.
2. One point of proven difference gives `different`.
3. Agreement at 6 or more points gives `equivalent`, unless SymPy reduces the difference
   to a non-zero constant.
4. With fewer than 6 usable points, SymPy's `simplify` decides: `equivalent` when the
   difference simplifies to zero, `different` otherwise.

Known risks:

- **False `equivalent`.** Two expressions that agree to about 100 significant digits at
  every sample point, yet differ, pass step 3. No Terminale mistake does this; an input
  built for the purpose can, for example `x*(1 + exp(-1000))` against `x`.
- **False `different`.** When the common domain holds fewer than 6 sample points (for
  example `ln(x-2000)`) and SymPy cannot simplify the difference to zero, the service
  answers `different` for two equal expressions.
- **Domains.** The service accepts `sqrt(x)^2` for `x`. If an exercise turns on the
  domain, check the domain separately.

## Limits

| Limit | Value | Past the limit |
|---|---|---|
| Input length | 200 characters per field | unparseable |
| Tokens | 120 per field | unparseable |
| Nesting (brackets, functions, signs, exponents) | 25 levels | unparseable |
| Digits in one number | 20 | unparseable |
| Constant exponent | 1000 in numerator and denominator | unparseable |
| Constant built from numbers alone | 8192 bits (about 2466 digits) | unparseable |
| Time per check | 2 seconds | `timeout` |
| Wait for a free worker | 5 seconds | `503` |
| Memory per worker (Linux) | 1 GiB | `timeout` |

So `9^9^9` and `x^9999999` are unparseable, and nothing computes them.

Environment variables: `MATHS_CHECKER_TIMEOUT_SECONDS` (default `2`),
`MATHS_CHECKER_WORKERS` (default `2`), `MATHS_CHECKER_QUEUE_SECONDS` (default `5`).

## Safety

**No input executes code.** A hand-written tokenizer and parser in
`maths_checker/syntax.py` accept the characters, names and operators listed above and
reject the rest. The service never calls `eval`, `sympify` or `parse_expr`. It builds
SymPy objects node by node from the parsed tree, after the size limits have passed.

**No input hangs the service.** Checks run in worker processes
(`maths_checker/pool.py`). The web process waits for the answer up to the time limit;
past it, the web process kills the worker, starts a fresh one, and answers `timeout`. A
stuck check therefore costs one worker for two seconds. The other workers keep
answering meanwhile.

## Layout

```
maths_checker/app.py           the endpoint
maths_checker/pool.py          worker processes and the time limit
maths_checker/syntax.py        tokenizer, parser, size limits
maths_checker/numeric.py       exact and interval evaluation on the real domain
maths_checker/equivalence.py   the verdict
tests/                         HTTP-level tests
```
