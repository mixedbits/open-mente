"""
The checker's math: checking a generated item's answer, grading a learner's, and running code with its tests.
Imported once, before the snapshot is taken (checker_app.py); every job then runs in a fresh copy of it.
"""
import json, math, random, sys, io, traceback, contextlib
import sympy as sp
from sympy.parsing.sympy_parser import (
    parse_expr, standard_transformations, implicit_multiplication_application, convert_xor,
)

import io as _io_t, re as _re_t, keyword as _keyword, tokenize as _tokenize, types as _types, unicodedata as _unicodedata
import sympy.parsing.sympy_parser as _sympy_parser

_TRANSFORMS = standard_transformations + (implicit_multiplication_application, convert_xor)
# SymPy's parts that print an expression as text or turn text or printed code back into Python (the parser,
# lambdify, the printers, plotting): with printed text, sliced and joined, any string can be made without writing one.
_TEXT_AND_CODE_PARTS = ("sympy.printing", "sympy.parsing", "sympy.utilities", "sympy.interactive", "sympy.plotting",
                        "sympy.testing")

def _plain_sympy_name(name):
    """A SymPy name math and checks are read with: public, not a module (a module leads on to os and sys), and not
    from the parts that make text or run it."""
    if name.startswith("_"):
        return False
    value = getattr(sp, name)
    if isinstance(value, _types.ModuleType):
        return False
    return not str(getattr(value, "__module__", "") or "").startswith(_TEXT_AND_CODE_PARTS)

_SYMPY_PUBLIC = {name: getattr(sp, name) for name in dir(sp) if _plain_sympy_name(name)}
_NS = dict(_SYMPY_PUBLIC)
_NS.update({"e": sp.E, "E": sp.E, "pi": sp.pi, "oo": sp.oo, "i": sp.I, "I": sp.I, "ln": sp.log,
            "arcsin": sp.asin, "arccos": sp.acos, "arctan": sp.atan})

# --- Statistics in checks (PS1) ---
# sympy.stats's distributions and functions, by plain names, for checks only (an answer is never read with them).
# Functions only, never the module. E stays Euler's number and P stays free for a symbol (pressure, a point), so
# probability and expectation are named Prob and Expect.
import sympy.stats as _stats

_STATS_NAMES = ("Normal", "Binomial", "Bernoulli", "Poisson", "Geometric", "Uniform", "DiscreteUniform", "Die",
                "Exponential", "StudentT", "ChiSquared",
                "variance", "std", "density", "cdf", "quantile", "given")
_CHECK_NS = dict(_NS)
_CHECK_NS.update({name: getattr(_stats, name) for name in _STATS_NAMES})
_CHECK_NS.update({"Prob": _stats.P, "Expect": _stats.E})

# --- Math text is read as math only (T41) ---
# SymPy's parse_expr runs what it reads as Python, with Python's builtins at hand. Every string SymPy reads goes
# through it (sympify, S("..."), a string given to diff()), so it is replaced: the text must be plainly math (numbers,
# names, operators and brackets), and it is evaluated with SymPy's names and a few plain functions, no builtins.
# Names that turn text into code, import, or open a way out; never read in math text.
_UNSAFE_NAMES = frozenset({
    "eval", "exec", "compile", "getattr", "setattr", "delattr", "globals", "locals", "vars", "open", "input",
    "breakpoint", "help", "lambdify", "parse_expr", "eval_expr", "preview", "init_session", "init_printing", "var",
    "import_module", "autowrap", "ufuncify", "codegen", "binary_function", "implemented_function",
})
_SAFE_TOKEN_TYPES = (_tokenize.NUMBER, _tokenize.NAME, _tokenize.OP, _tokenize.NEWLINE, _tokenize.NL, _tokenize.ENDMARKER)
_UNSAFE_OPERATORS = frozenset({".", "...", ":", ";", ":=", "@", "@=", "->"})
# What a "[" may follow to start a list or a matrix; after anything else it would index (cut text into letters).
_LIST_STARTS_AFTER = frozenset({"(", "[", ",", "+", "-", "*", "/", "**", "^", "="})
# lambda (a wavelength, a rate) is a letter in math, a keyword in Python: read under SymPy's spelling.
_LAMBDA_WORD = _re_t.compile(r"\blambda\b")

def _unsafe_name(name):
    """A name math text may not use: one with a leading or double underscore, or one from the list."""
    name = _unicodedata.normalize("NFKC", name)
    return name.startswith("_") or "__" in name or name in _UNSAFE_NAMES

def _require_plain_math(text):
    """Refuse text that could be more than math once SymPy evaluates it: a string, an attribute, a keyword
    (lambda, import), a name with a leading underscore or one that turns text into code."""
    try:
        tokens = list(_tokenize.generate_tokens(_io_t.StringIO(text).readline))
    except (_tokenize.TokenError, SyntaxError) as err:
        raise ValueError("not a formula") from err
    previous = None
    for tok in tokens:
        if tok.type not in _SAFE_TOKEN_TYPES:
            raise ValueError("not a formula")
        if tok.type == _tokenize.OP and tok.string in _UNSAFE_OPERATORS:
            raise ValueError("not a formula")
        if tok.type == _tokenize.NAME and (_keyword.iskeyword(tok.string) or _unsafe_name(tok.string)):
            raise ValueError("not a formula")
        if tok.string == "[" and previous is not None and previous.string not in _LIST_STARTS_AFTER:
            raise ValueError("not a formula")
        if tok.type not in (_tokenize.NL, _tokenize.NEWLINE):
            previous = tok

# What parsed math is evaluated with: SymPy's public names, the plain functions SymPy's own parser lends from
# Python (abs, round, pow, max, min, sum), and no other builtins.
_PARSE_GLOBALS = dict(_SYMPY_PUBLIC)
_PARSE_GLOBALS.update({"__builtins__": {}, "abs": abs, "round": round, "pow": pow, "sum": sum,
                       "max": sp.Max, "min": sp.Min})
_raw_parse_expr = _sympy_parser.parse_expr

def _with_lambda_as_letter(text, local_dict):
    """'2*lambda' as 2*lamda, with lamda the problem's symbol named lambda."""
    if not _LAMBDA_WORD.search(text):
        return text, local_dict
    local = dict(local_dict or {})
    local.setdefault("lamda", local.get("lambda", sp.Symbol("lambda")))
    return _LAMBDA_WORD.sub("lamda", text), local

def _inert_parse_expr(s, local_dict=None, transformations=standard_transformations, global_dict=None, evaluate=True):
    """parse_expr for text that is plainly math, evaluated without builtins. Replaces SymPy's own everywhere."""
    if not isinstance(s, str):
        raise ValueError("expected text")
    s, local_dict = _with_lambda_as_letter(s, local_dict)
    _require_plain_math(s)
    return _raw_parse_expr(s, local_dict=local_dict, transformations=transformations,
                           global_dict=dict(_PARSE_GLOBALS), evaluate=evaluate)

_sympy_parser.parse_expr = _inert_parse_expr
sp.parse_expr = _inert_parse_expr
parse_expr = _inert_parse_expr

def _parse(text, local=None, evaluate=True):
    """Parse learner-style math: 3/4, 2^3, 2x, sqrt(2), pi, e, matrices as [[1,2],[3,4]]."""
    if not isinstance(text, str):
        raise ValueError("expected text")
    t = text.strip().replace("−", "-").replace("×", "*").replace("·", "*").replace("π", "pi")
    # Written as on paper: x², x³, ½, √2, √(x + 1).
    import re as _re_p
    t = t.replace("²", "^2").replace("³", "^3").replace("½", "(1/2)").replace("¼", "(1/4)").replace("¾", "(3/4)")
    t = _re_p.sub(r"√\s*(\d+(?:\.\d+)?|[A-Za-z]|\([^()]*\))", r"sqrt(\1)", t)
    if not t:
        raise ValueError("empty answer")
    if len(t) > 2000:
        raise ValueError("answer too long")
    ns = dict(_NS)
    if local:
        ns.update(local)
    if t.startswith("[["):
        return sp.Matrix(parse_expr(t, local_dict=ns, transformations=_TRANSFORMS, evaluate=True))
    return parse_expr(t, local_dict=ns, transformations=_TRANSFORMS, evaluate=evaluate)

# --- An answer written with its unit: "20 cm^2", "45°", "3.5 kg", "$12.50", "9.8 m/s^2" (MU1) ---
# A closed list of units, each with the names it is written by. Only these are read as a unit, only after a
# number, and never one of the problem's variables: letters that are algebra ("2x", "3ab", "x^2") stay algebra.
# The unit is read from this list and built as SymPy symbols; its text never goes to the parser.
import re as _re_u

_UNIT_NAMES = {
    "mm": ("mm", "millimeter", "millimeters", "millimetre", "millimetres"),
    "cm": ("cm", "centimeter", "centimeters", "centimetre", "centimetres"),
    "m": ("m", "meter", "meters", "metre", "metres"),
    "km": ("km", "kilometer", "kilometers", "kilometre", "kilometres"),
    "in": ("in", "inch", "inches"),
    "ft": ("ft", "foot", "feet"),
    "yd": ("yd", "yard", "yards"),
    "mi": ("mi", "mile", "miles"),
    "unit": ("unit", "units"),
    "mL": ("mL", "ml", "milliliter", "milliliters", "millilitre", "millilitres"),
    "L": ("L", "liter", "liters", "litre", "litres"),
    "deg": ("°", "deg", "degree", "degrees"),
    "rad": ("rad", "radian", "radians"),
    "mg": ("mg", "milligram", "milligrams"),
    "g": ("g", "gram", "grams"),
    "kg": ("kg", "kilogram", "kilograms"),
    "lb": ("lb", "lbs", "pound", "pounds"),
    "oz": ("oz", "ounce", "ounces"),
    "s": ("s", "sec", "second", "seconds"),
    "min": ("min", "minute", "minutes"),
    "h": ("h", "hr", "hrs", "hour", "hours"),
    "day": ("day", "days"),
    "dollar": ("$", "dollar", "dollars"),
    "cent": ("¢", "cent", "cents"),
    "euro": ("€", "euro", "euros"),
    "pound_sterling": ("£",),
    "percent": ("%", "percent"),
}
_UNIT_OF = {name: unit for unit, names in _UNIT_NAMES.items() for name in names}
_CURRENCY_SIGNS = ("$", "€", "£")

_UNIT_NAME = "|".join(_re_u.escape(n) for n in sorted(_UNIT_OF, key=len, reverse=True))
_POWER_BEFORE = r"square|sq\.?|cubic|cu\.?"
_POWER_AFTER = r"\s*(?:\^|\*\*)\s*[23]|[²³]|\s+squared|\s+cubed"
# One unit, maybe squared or cubed: "cm", "cm^2", "cm²", "square cm", "cubic feet", "m squared".
_UNIT_FACTOR = _re_u.compile(rf"(?:({_POWER_BEFORE})\s+)?({_UNIT_NAME})(?![A-Za-z_])({_POWER_AFTER})?")
_FACTOR_TEXT = rf"(?:(?:{_POWER_BEFORE})\s+)?(?:{_UNIT_NAME})(?![A-Za-z_])(?:{_POWER_AFTER})?"
# A unit at the end of an answer, not run on from a word, or a rate of one: "cm^2", "km/h", "m/s^2", "dollars per hour".
_UNIT_TAIL = _re_u.compile(rf"(?<![A-Za-z_])({_FACTOR_TEXT}(?:\s*(?:/|\bper\b)\s*{_FACTOR_TEXT})?)\s*$")
_UNIT_SEPARATOR = _re_u.compile(r"\s*(?:/|\bper\b)\s*")
# A rate is a unit per a unit of time.
_TIME_UNITS = ("s", "min", "h", "day")
# What may stand before a unit: a number as written, with no letters but sqrt and pi.
_NUMBER_TEXT = _re_u.compile(r"(?:[\d\s.+\-*/^()π√½¼¾²³−×·]|sqrt|pi)+")

def _unit_power(before, after):
    """2 for "square" or "^2", 3 for "cubic" or "³", 1 for neither."""
    if before:
        return 3 if before.startswith("cu") else 2
    if after:
        return 3 if ("3" in after or "³" in after or "cubed" in after) else 2
    return 1

def _unit_factor(text, taken):
    """(unit, SymPy symbol to its power) for one unit from the list, or None: not one, written with two powers
    ("square cm^3"), or sharing a letter with the problem's own ("mg" where m or g is a variable or in the check)."""
    m = _UNIT_FACTOR.fullmatch(text)
    if not m or (m.group(1) and m.group(3)):
        return None
    name = m.group(2)
    if name in taken or any(letter in taken for letter in name):
        return None
    unit = _UNIT_OF[name]
    return unit, sp.Symbol(unit) ** _unit_power(m.group(1), m.group(3))

def _unit_expr(tail, taken):
    """The unit at the end of an answer as SymPy symbols (cm^2 -> cm**2, km/h -> km/h), or None when it isn't one."""
    factors = [_unit_factor(part, taken) for part in _UNIT_SEPARATOR.split(tail)]
    if any(f is None for f in factors):
        return None
    if len(factors) == 1:
        return factors[0][1]
    (top, top_expr), (per, per_expr) = factors
    if per not in _TIME_UNITS or top in _TIME_UNITS:
        return None
    return top_expr / per_expr

def _split_unit(text, taken):
    """(number, unit) for an answer that is a number and a unit from the list; (text, None) for any other."""
    t = text.strip() if isinstance(text, str) else ""
    if not t or len(t) > 2000:
        return text, None
    if t[0] in _CURRENCY_SIGNS:
        if not _NUMBER_TEXT.fullmatch(t[1:]):
            return text, None
        return t[1:], sp.Symbol(_UNIT_OF[t[0]])
    m = _UNIT_TAIL.search(t)
    if not m:
        return text, None
    number = t[:m.start()]
    if not number.strip() or not _NUMBER_TEXT.fullmatch(number):
        return text, None
    unit = _unit_expr(m.group(1), taken)
    if unit is None:
        return text, None
    return number, unit

def _is_number(value):
    return isinstance(value, sp.Expr) and not value.free_symbols

def _taken_names(variables, *values):
    """The problem's own names: its variables, and the one-letter symbols a check or an expected answer uses.
    A unit with one of these letters is read as algebra ("2mg" where m and g are)."""
    names = set(variables or [])
    for value in values:
        names |= {str(s) for s in getattr(value, "free_symbols", set()) if len(str(s)) == 1}
    return names

def _parse_answer(text, variables, taken):
    """An answer as (value, unit): "20 cm^2" -> (20, cm**2). With no unit from the list after a number, the whole
    answer is read as before: (value, None)."""
    local = _symbols(variables)
    number, unit = _split_unit(text, taken)
    if unit is not None:
        value = _parse(number, local)
        if _is_number(value):
            return value, unit
    return _parse(text, local), None

def _as_written_or_scaled(value, unit):
    """The number as written, and for a percentage or an angle in degrees also as a fraction or in radians:
    25% -> 25 or 1/4, 45° -> 45 or pi/4."""
    if unit == sp.Symbol("percent"):
        return [value, value / 100]
    if unit == sp.Symbol("deg"):
        return [value, value * sp.pi / 180]
    return [value]

def _lone_value(computed, expected):
    """A check that solves for one value gives a list of one ([5]); an answer of one value is compared with it."""
    many = (list, tuple, sp.FiniteSet, sp.Tuple)
    if isinstance(computed, many) and len(computed) == 1 and not isinstance(expected, many):
        return list(computed)[0]
    return computed

def _in_units(computed, variables):
    """A check computed with units from the list (20*cm**2, 20*centimeter**2): with them named as an answer's are.
    None when it has no letters, or has one that isn't a unit or is a variable."""
    if not isinstance(computed, sp.Expr) or not computed.free_symbols:
        return None
    names = {str(s) for s in computed.free_symbols}
    if any(name not in _UNIT_OF or name in (variables or []) for name in names):
        return None
    return computed.subs({sp.Symbol(name): sp.Symbol(_UNIT_OF[name]) for name in names})

class _AutoSymbols(dict):
    """Names a check uses but doesn't define (x, t, n, ...) become SymPy symbols."""
    def __missing__(self, key):
        if key.startswith("_"):
            raise NameError(key)
        sym = sp.Symbol(key)
        self[key] = sym
        return sym

def _eval_check(code, variables=None):
    """Evaluate a SymPy expression (the item's independent computation of its answer)."""
    ns = _AutoSymbols(_CHECK_NS)
    ns["sp"] = sp
    ns.update(_symbols(variables))
    if len(code) > 4000:
        raise ValueError("check too long")
    return eval(compile(code, "<check>", "eval"), {"__builtins__": {}}, ns)

def _close(a, b, rel, abs_):
    a, b = complex(sp.N(a, 30)), complex(sp.N(b, 30))
    return abs(a - b) <= max(abs_, rel * max(abs(a), abs(b)))

def _equal(a, b, rel=1e-9, abs_=1e-9):
    """Symbolic equality, with a numeric fallback at random points for expressions."""
    if isinstance(a, sp.MatrixBase) or isinstance(b, sp.MatrixBase):
        a, b = sp.Matrix(a), sp.Matrix(b)
        if a.shape != b.shape:
            return False
        return all(_equal(x, y, rel, abs_) for x, y in zip(a, b))
    if isinstance(a, (list, tuple, set, sp.FiniteSet)) or isinstance(b, (list, tuple, set, sp.FiniteSet)):
        sa, sb = list(a), list(b)
        if len(sa) != len(sb):
            return False
        sb = list(sb)
        for x in sa:
            match = next((y for y in sb if _equal(x, y, rel, abs_)), None)
            if match is None:
                return False
            sb.remove(match)
        return True
    a, b = sp.sympify(a), sp.sympify(b)
    free = sorted(a.free_symbols | b.free_symbols, key=str)
    if not free:
        return _close(a, b, rel, abs_)
    try:
        if sp.simplify(a - b) == 0:
            return True
    except Exception:
        pass
    rng = random.Random(7)
    for _ in range(8):
        point = {s: sp.Rational(rng.randint(-9, 9) or 1, rng.randint(1, 5)) for s in free}
        try:
            if not _close(a.subs(point), b.subs(point), 1e-7, 1e-7):
                return False
        except (TypeError, ZeroDivisionError, ValueError):
            continue
    return True

def _symbols(names):
    return {n: sp.Symbol(n) for n in (names or [])}

# --- An equation's solutions written one by one: "x = 2, x = 3", "x = 2 or x = 3", "x ∈ {2, 3}" (MU2) ---
# Read as the list of values alone ("2, 3", "{2, 3}"), which then goes to the parser like any answer. Only for one
# unknown: values for different letters ("x = 2, y = 3") are no set of solutions and are left as written.
import re as _re_s

_SOLUTION_SEPARATOR = _re_s.compile(r",|;|\bor\b|\band\b|∨|∧")
# One solution: the unknown, maybe numbered (x, x1, x_2), "=", and a value with no second "=", inequality or ":".
_SOLUTION = _re_s.compile(r"([A-Za-z])(?:_?\d)?\s*=([^=<>!:]+)")
_MEMBER_OF_SET = _re_s.compile(r"[A-Za-z]\s*(?:∈|\bin\b)\s*(\{.*\})", _re_s.S)
_MOST_SOLUTIONS = 20
_MANY = (list, tuple, set, frozenset, sp.FiniteSet, sp.Tuple)

def _names_itself(name, value):
    """Is the unknown in its own value ("x = x + 1")? Then it is no solution."""
    return _re_s.search(rf"(?<![A-Za-z]){name}(?![A-Za-z])", value) is not None

def _solutions_listed(text):
    """The values of an answer that gives one unknown's solutions one by one, as the list alone: "x = 2, x = 3",
    "x = 2 or x = 3", "x_1 = 2; x_2 = 3" -> "2, 3"; "x ∈ {2, 3}" -> "{2, 3}". None for any other answer."""
    if not isinstance(text, str) or len(text) > 2000:
        return None
    member = _MEMBER_OF_SET.fullmatch(text.strip())
    if member:
        return member.group(1)
    if text.count("=") < 2:
        return None
    parts = _SOLUTION_SEPARATOR.split(text)
    if len(parts) > _MOST_SOLUTIONS:
        return None
    names, values = set(), []
    for part in parts:
        solution = _SOLUTION.fullmatch(part.strip())
        if not solution or not solution.group(2).strip():
            return None
        names.add(solution.group(1))
        values.append(solution.group(2).strip())
    if len(names) != 1:
        return None
    unknown = names.pop()
    if any(_names_itself(unknown, value) for value in values):
        return None
    return ", ".join(values)

def _each_once(values):
    """The values with a repeat left out: a solution written twice (a double root) is one solution."""
    distinct = []
    for value in values:
        if not any(value == seen for seen in distinct):
            distinct.append(value)
    return tuple(distinct)

def _parse_solutions(listed, variables, other):
    """Solutions listed one by one (_solutions_listed), as their values, each once. A single one is the value
    alone when it is compared with one value (`other`)."""
    values = _parse(listed, _symbols(variables))
    if not isinstance(values, _MANY):
        return values
    values = _each_once(values)
    if len(values) == 1 and not isinstance(other, _MANY):
        return values[0]
    return values

# --- The form a problem asks its answer in: expanded, factored, simplified (MU2) ---
# "Expand (x + 1)^2" answered "(x + 1)^2" is equal, and not an answer. An item may name the form; an equal answer is
# then also held to it, by its structure as SymPy reads it. What SymPy does on reading is not judged: the order of
# terms, x*x for x^2, like terms not yet collected (x + x). A number has no form.

def _number_times_a_sum(written):
    """In an answer as written, is a number multiplied into a sum or dividing one: 3(x + 4), -(x + 1), (x + 1)/2?"""
    if not (written.is_Add or written.is_Mul):
        return False
    if written.is_Mul:
        by_number = any(part.is_number for part in written.args)
        a_sum = any(part.is_Add and part.free_symbols for part in written.args)
        if by_number and a_sum:
            return True
    return any(_number_times_a_sum(part) for part in written.args)

def _is_expanded(value, text, variables):
    """Multiplied out: expanding it changes nothing, and no number stands before a bracket. That last is told from
    the answer as written, read once more without evaluating: on reading, SymPy multiplies a number into a bracket,
    so 3(x + 4) and 3x + 12 are the same once evaluated."""
    if sp.expand(value) != value:
        return False
    return not _number_times_a_sum(_parse(text, _symbols(variables), evaluate=False))

def _factors_no_further(factor):
    """One factor of a factored answer: no whole number left to take out of its terms (2x + 4), and not itself a
    product of smaller factors (x^2 - 1). A fraction inside it is fine (x - 1/2)."""
    content, _ = factor.primitive()
    if content.is_Rational and content.p != 1:
        return False
    _, smaller = sp.factor_list(factor)
    return sum(power for _, power in smaller) <= 1

def _written_factors(written):
    """The factors of a product as it was written, a power's base for the power: 2(x + 1)^2/3 -> 2, x + 1, 3."""
    if written.is_Mul:
        return [factor for part in written.args for factor in _written_factors(part)]
    if written.is_Pow and written.exp.doit().is_Integer:
        return _written_factors(written.base)
    return [written]

def _is_factored(text, variables):
    """A product whose factors factor no further (over the rationals), in any order and with any signs. Told from
    the answer as written (as for _is_expanded): 2(x + 2) and 2x + 4 are the same once evaluated, as are
    2(x + 1)(x + 2) and (2x + 2)(x + 2)."""
    written = _parse(text, _symbols(variables), evaluate=False)
    for factor in _written_factors(written):
        factor = factor.doit()
        if factor.is_number:
            continue
        if not _factors_no_further(factor):
            return False
    return True

def _is_simplified(value, want):
    """No longer than the expected answer (counted in operations), or the expected answer multiplied out or
    factored: the problem's own expression, handed back, is neither."""
    if sp.count_ops(value) <= sp.count_ops(want):
        return True
    return value == sp.expand(want) or value == sp.factor(want)

_FORMS = ("expanded", "factored", "simplified")
_FORM_HINTS = {
    "expanded": "multiply it out, so that no brackets are left",
    "factored": "write it as a product of factors that can't be factored further",
    "simplified": "write it in its simplest form",
}

def _known_form(form):
    """The form asked for when it is one from the list, else None: a form is a word looked up, never read as math."""
    if isinstance(form, str) and form in _FORMS:
        return form
    return None

def _in_form(value, form, want, text, variables):
    """Is an expression in the form asked for (a form from the list, or None)? `text` is the answer as written.
    Anything that isn't one expression with letters has no form to judge."""
    if form is None or not isinstance(value, sp.Expr) or not isinstance(want, sp.Expr) or not value.free_symbols:
        return True
    if form == "expanded":
        return _is_expanded(value, text, variables)
    if form == "factored":
        return _is_factored(text, variables)
    return _is_simplified(value, want)

def _stated_answer(stated, computed, variables):
    """A stated answer as (value, unit, the text it was read from). "x = 5" is the answer 5, and "x = 2, x = 3" the
    answers 2 and 3, as when grading; not when the check itself computes an equation."""
    listed = None if "=" in sp.sstr(computed) else _solutions_listed(stated)
    if listed is not None:
        return _parse_solutions(listed, variables, computed), None, listed
    answer = _answer_side(stated, sp.sstr(computed))
    value, unit = _parse_answer(answer, variables, _taken_names(variables, computed))
    return value, unit, answer

def om_check(kind, check, stated, variables, rel, abs_, form=None):
    """Verify a generated item: does the independent computation equal the stated answer, and is the stated answer
    in the form the item asks for (when it asks for one)?"""
    try:
        computed = _eval_check(check, variables)
    except Exception as err:
        return {"ok": False, "reason": f"check didn't run: {type(err).__name__}: {err}"}
    try:
        expected, unit, answer = _stated_answer(stated, computed, variables)
    except Exception as err:
        return {"ok": False, "reason": f"stated answer doesn't parse: {err}"}
    computed = _lone_value(computed, expected)
    # A unit is proved only when the check computes with units (20 cm is not 20*cm**2); else the number alone.
    in_units = _in_units(computed, variables) if unit is not None else None
    try:
        if in_units is not None:
            ok = _equal(in_units, expected * unit, rel, abs_)
        elif unit is not None:
            ok = any(_equal(computed, value, rel, abs_) for value in _as_written_or_scaled(expected, unit))
        elif kind == "numeric" and (getattr(expected, "free_symbols", None) or getattr(computed, "free_symbols", None)):
            return {"ok": False, "reason": "numeric answer contains variables"}
        else:
            ok = _equal(computed, expected, rel, abs_)
    except Exception as err:
        return {"ok": False, "reason": f"couldn't compare: {err}"}
    if not ok:
        return {"ok": False, "reason": f"stated answer {stated} != computed {sp.sstr(computed)}"}
    form = _known_form(form)
    try:
        formed = unit is not None or _in_form(expected, form, expected, answer, variables)
    except Exception as err:
        return {"ok": False, "reason": f"couldn't tell the stated answer's form: {err}"}
    if not formed:
        return {"ok": False, "reason": f"stated answer {stated} isn't {form}, as the item's \"form\" says it must be"}
    return {"ok": True, "reason": None}

def _answer_side(response, expected):
    """
    An answer written with its name before it (y = 12x - 16, f(x) = x^2, f'(x) = 2x, dy/dx = 2x, x = 5, v = 9.8 m/s)
    is the right-hand side: a problem that asks for "the form y = mx + b" gets it written that way. Only when the
    expected answer is not itself an equation, there is one "=", and the name doesn't come again on the right
    (x = 12x - 16 stays as written). The name is taken as the math editor sends it too: y^′, (d y)/(d x).
    """
    import re
    if not isinstance(response, str) or len(response) > 2000 or "=" in str(expected):
        return response
    sides = response.split("=")
    if len(sides) != 2 or not sides[1].strip() or "<" in response or ">" in response or "!" in sides[0] or ":" in sides[0]:
        return response
    name = "".join(sides[0].split())
    m = re.match("^(?:([A-Za-z])[\\^]?['′’]{0,3}(?:[(][A-Za-z][)])?|[(]?d[A-Za-z][)]?/[(]?d[A-Za-z][)]?)$", name)
    if not m or (m.group(1) and m.group(1) in sides[1]):
        return response
    return sides[1].strip()

def _computed_or_none(check, variables):
    """What an item's check computes, or None when there is none or it doesn't run."""
    if not check:
        return None
    try:
        return _eval_check(check, variables)
    except Exception:
        return None

def _graded_with_unit(got, got_unit, want, want_unit, computed, variables, rel, abs_):
    """A learner's answer against an expected one with a unit (20 cm^2). Written without a unit, its number is
    compared; written with one, the unit must be the expected one (cm^2 = cm² = square cm). When the check computed
    with units, number and unit together. A percentage or an angle in degrees is read as written, or as a fraction
    or in radians, against what the check computed (25% is 1/4; 45 or 45° is pi/4)."""
    in_units = _in_units(computed, variables)
    if in_units is not None:
        if got_unit is None:
            return _equal(got, want, rel, abs_)
        return _equal(got * got_unit, in_units, rel, abs_)
    if got_unit is not None and got_unit != want_unit:
        return False
    if not _is_number(computed):
        return _equal(got, want, rel, abs_)
    return any(_equal(reading, computed, rel, abs_) for reading in _learner_readings(got, got_unit, want, computed, want_unit, rel, abs_))

def _learner_readings(got, got_unit, want, computed, want_unit, rel, abs_):
    """What a learner's number may stand for against an expected percentage or angle in degrees. Without a unit,
    either reading (0.5 or 50 for 50%; pi/4 or 45 for 45°). With the % or ° sign, the scaled one (0.5% is 0.005,
    0.785° is no pi/4), and the number as written only when the check computed in that unit (50 for 50%)."""
    readings = _as_written_or_scaled(got, want_unit)
    if got_unit is None or len(readings) == 1 or _equal(want, computed, rel, abs_):
        return readings
    return readings[1:]

def _answer_in_form(got, form, want, response, variables):
    """A learner's equal answer, held to the form asked for. One whose form can't be told (SymPy gives up on it) is
    taken as in it: equal, and not shown to be otherwise."""
    try:
        return _in_form(got, form, want, response, variables)
    except Exception:
        return True

def om_grade(kind, response, expected, variables, rel, abs_, check=None, form=None):
    """Grade a learner's answer against the verified answer. The item's check is run only for an expected answer
    with a unit: it says whether the unit was proved, and what a percentage or an angle stands for. With a form
    (expanded, factored, simplified), an equal answer must also be in it."""
    # The expected answer may itself list solutions ("x = 2, x = 3"): it is their values.
    expected = _solutions_listed(expected) or expected
    listed = None if "=" in str(expected) else _solutions_listed(response)
    if listed is None:
        response = _answer_side(response, expected)
    unreadable = "I couldn't read that answer. Use ^ for powers, * for multiplication, sqrt(), pi."
    want, want_unit = _parse_answer(expected, variables, _taken_names(variables))
    computed = None
    if want_unit is not None:
        computed = _computed_or_none(check, variables)
        # A letter the check uses is the problem's: read again with it taken ("2mg" with 2*m*g).
        want, want_unit = _parse_answer(expected, variables, _taken_names(variables, computed))
        computed = _lone_value(computed, want)
    try:
        if listed is not None:
            got, got_unit = _parse_solutions(listed, variables, want), None
        elif want_unit is None:
            got, got_unit = _parse(response, _symbols(variables)), None
        else:
            got, got_unit = _parse_answer(response, variables, _taken_names(variables, computed, want))
    except Exception as err:
        return {"correct": False, "parsed": None, "unreadable": True, "feedback": unreadable}
    # Read as something it can't mean: letters that aren't the problem's ("sqrt2" read as s*q*r*t*2, "five"), or a
    # comma where a decimal point was meant ("3,5" read as two numbers). Not a wrong answer: one to write again.
    declared = set(_symbols(variables).values())
    stray = sorted(str(s) for s in getattr(got, "free_symbols", set()) if s not in declared)
    if stray:
        named = f" (the letters {', '.join(variables)})" if variables else ""
        return {"correct": False, "parsed": None, "unreadable": True, "feedback": f"I couldn't read that answer: it has {', '.join(stray)} in it, which isn't part of the problem{named}. Use ^ for powers, * for multiplication, sqrt(), pi."}
    # Solutions listed one by one where one value is expected are a wrong answer, not a misread one.
    if listed is None and isinstance(got, _MANY) and not isinstance(want, _MANY):
        return {"correct": False, "parsed": None, "unreadable": True, "feedback": "I couldn't read that answer: it reads as several numbers. Write one, with a decimal point (3.5, not 3,5)."}
    try:
        if want_unit is not None:
            ok = _graded_with_unit(got, got_unit, want, want_unit, computed, variables, rel, abs_)
        else:
            ok = _equal(got, want, rel, abs_)
    except Exception:
        ok = False
    form = _known_form(form)
    if ok and want_unit is None and not _answer_in_form(got, form, want, response, variables):
        return {"correct": False, "parsed": sp.sstr(got), "feedback": f"Your answer is equal to the right one, but it isn't {form}: {_FORM_HINTS[form]}."}
    return {"correct": bool(ok), "parsed": sp.sstr(got), "feedback": None}

def om_run_code(code, tests, timeout_hint=None):
    """Run code then assert-style tests; each top-level test statement counts separately."""
    import ast
    ns = {"__name__": "__learner__"}
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            exec(compile(code, "<your code>", "exec"), ns)
    except Exception:
        return {"passed": 0, "total": max(1, len(ast.parse(tests).body)), "error": traceback.format_exc(limit=1).strip().splitlines()[-1], "stdout": out.getvalue()[-2000:]}
    statements = ast.parse(tests).body
    passed, failures = 0, []
    for stmt in statements:
        src = ast.get_source_segment(tests, stmt) or ""
        try:
            with contextlib.redirect_stdout(out):
                exec(compile(ast.Module([stmt], []), "<tests>", "exec"), ns)
            passed += 1
        except AssertionError as err:
            failures.append({"test": src, "error": str(err) or "assertion failed"})
        except Exception as err:
            failures.append({"test": src, "error": f"{type(err).__name__}: {err}"})
    return {"passed": passed, "total": len(statements), "failures": failures[:5], "stdout": out.getvalue()[-2000:]}
