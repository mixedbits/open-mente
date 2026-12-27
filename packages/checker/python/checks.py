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

# Brackets nested deeper than any answer written by hand: the parser works through them by recursion, and enough of
# them (about 150) end the job instead of raising an error.
_OPENING_BRACKETS = frozenset({"(", "[", "{"})
_CLOSING_BRACKETS = frozenset({")", "]", "}"})
_DEEPEST_NESTING = 60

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
    depth = 0
    for tok in tokens:
        if tok.type == _tokenize.OP and tok.string in _OPENING_BRACKETS:
            depth += 1
            if depth > _DEEPEST_NESTING:
                raise ValueError("brackets nested too deeply")
        elif tok.type == _tokenize.OP and tok.string in _CLOSING_BRACKETS:
            depth -= 1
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

# --- Answers that are true or false, logic (A & ~B) and inequalities (x > 2) (FX5) ---
# None of these are numbers: subtracting one from another, or putting numbers in for A and B, says nothing.
_TRUTH_WORDS = {"true": sp.true, "t": sp.true, "false": sp.false, "f": sp.false}

def _is_truth(value):
    return isinstance(value, (bool, sp.logic.boolalg.BooleanAtom))

def _is_logic(value):
    """True or false, a formula of logic or a comparison. (A letter alone may be either a number or a proposition.)"""
    return isinstance(value, (bool, sp.logic.boolalg.BooleanAtom, sp.logic.boolalg.BooleanFunction, sp.core.relational.Relational))

def _truth_of(text, other):
    """The truth value written, where what it is held against is one or a formula of logic ("True" of one that always
    holds); else None. (Of a formula, "T" and "F" may be its letters.)"""
    word = text.strip().lower() if isinstance(text, str) else ""
    return _TRUTH_WORDS.get(word) if _is_truth(other) or (len(word) > 1 and _is_logic(other)) else None

def _one_sided(relation):
    """A comparison as (what is compared with 0, how): x < 2 is 2 - x > 0."""
    gap = relation.lhs - relation.rhs
    turned = {"<": ">", "<=": ">="}.get(relation.rel_op)
    return (-gap, turned) if turned else (gap, relation.rel_op)

class _CantTell(Exception):
    """Whether two comparisons say the same couldn't be worked out: neither right nor wrong."""

def _constant_ratio(a, b):
    """a / b when it is one number whatever the letters stand for, and not 0; else None."""
    if a == 0 or b == 0:
        return None
    ratio = sp.simplify(a / b)
    return ratio if ratio.is_number and ratio.is_finite and ratio != 0 else None

def _same_comparison(a, b):
    """Is one comparison the other turned around or multiplied through (1/2 <= y is 2*y >= 1)?"""
    (gap_a, how_a), (gap_b, how_b) = _one_sided(a), _one_sided(b)
    if how_a != how_b:
        return False
    ratio = _constant_ratio(gap_a, gap_b)
    if how_a not in ("==", "!="):
        return ratio is not None and bool(ratio.is_positive)
    if ratio is None and len(a.free_symbols | b.free_symbols) > 1:
        # An equation in several letters may be written with a fraction or without: x*y = 1, y = 1/x.
        tops = [sp.fraction(sp.together(gap))[0] for gap in (gap_a, gap_b)]
        ratio = _constant_ratio(*tops) if all(top.free_symbols for top in tops) else None
    return ratio is not None

def _same_set(a, b, rel, abs_):
    """The same numbers, their ends compared as numbers are (1.41421356237 is sqrt(2))."""
    if a == b:
        return True
    if isinstance(a, sp.Interval) and isinstance(b, sp.Interval):
        ends = ((a.start, b.start), (a.end, b.end))
        return a.left_open == b.left_open and a.right_open == b.right_open and all(
            x == y or (x.is_finite and y.is_finite and _close(x, y, rel, abs_)) for x, y in ends)
    if isinstance(a, sp.FiniteSet) and isinstance(b, sp.FiniteSet):
        return _equal(list(a), list(b), rel, abs_)
    if isinstance(a, sp.Union) and isinstance(b, sp.Union) and len(a.args) == len(b.args):
        by_start = lambda part: float(sp.N(part.inf))
        return all(_same_set(x, y, rel, abs_) for x, y in zip(sorted(a.args, key=by_start), sorted(b.args, key=by_start)))
    return False

def _plain_set(where):
    """Made of intervals and single numbers, so that it can be compared with another by its ends."""
    parts = where.args if isinstance(where, sp.Union) else (where,)
    return all(isinstance(part, (sp.Interval, sp.FiniteSet)) or part in (sp.S.EmptySet, sp.S.Reals) for part in parts)

def _slow_to_solve(value):
    """High powers, a letter in a power of a letter, several different waves: solving these can take minutes."""
    for power in value.atoms(sp.Pow):
        if power.exp.is_number and abs(power.exp) > 8 or power.exp.free_symbols and power.base.free_symbols:
            return True
    return len(value.atoms(sp.functions.elementary.trigonometric.TrigonometricFunction)) > 1

def _on_one_only(a, b, letters):
    """Is there a point on one equation that isn't on the other? Points are found where a letter is in it to the first
    or second power, the others given numbers."""
    rng = random.Random(5)
    for on, off in ((a, b), (b, a)):
        gap, other = on.lhs - on.rhs, off.lhs - off.rhs
        for letter in sorted(letters, key=str):
            if not gap.is_polynomial(letter) or not 1 <= sp.degree(gap, letter) <= 2:
                continue
            for _ in range(6):
                point = {s: sp.Rational(rng.randint(1, 40), rng.randint(1, 8)) for s in letters if s != letter}
                try:
                    for value in sp.roots(sp.Poly(gap.subs(point), letter)):
                        left = complex(sp.N(other.subs({**point, letter: value}), 20))
                        # (A number that isn't one, from dividing by 0, says nothing.)
                        if sp.N(value).is_real and left == left and abs(left) > 1e-4:
                            return True
                except (TypeError, ZeroDivisionError, ValueError, sp.PolynomialError):
                    continue
    return False

def _differ_somewhere(a, b, letters):
    """Is there a point, of some tried, where one holds and the other doesn't?"""
    rng = random.Random(11)
    for _ in range(24):
        point = {s: sp.Rational(rng.randint(-60, 60), rng.randint(1, 8)) for s in letters}
        try:
            at_a, at_b = sp.sympify(a).subs(point), sp.sympify(b).subs(point)
        except (TypeError, ZeroDivisionError, ValueError):
            continue
        if _is_truth(at_a) and _is_truth(at_b) and bool(at_a) != bool(at_b):
            return True
    return False

def _same_logic(a, b, rel, abs_):
    """Do they say the same, whatever their letters stand for? Raises _CantTell when that can't be worked out."""
    Relational = sp.core.relational.Relational
    # Decimals as the fractions they are: 0.1*x < 0.3 is x < 3.
    a, b = (sp.nsimplify(x, rational=True) if x.atoms(sp.Float) else x for x in (a, b))
    if a == b:
        return True
    if not all(_is_logic(x) or isinstance(x, sp.Symbol) for x in (a, b)):
        return False
    if not (a.atoms(Relational) or b.atoms(Relational)):
        return sp.logic.inference.satisfiable(sp.Xor(a, b)) is False
    letters = a.free_symbols | b.free_symbols
    both = isinstance(a, Relational) and isinstance(b, Relational)
    if any(_slow_to_solve(x) for x in (a, b)):
        # Only the same one written the other way around; or a point where they differ, when their powers are small.
        if both and (_one_sided(a) == _one_sided(b) or a.rel_op in ("==", "!=") and a.reversed == b):
            return True
        if not any(x.atoms(sp.Pow) for x in (a, b)) and _differ_somewhere(a, b, letters):
            return False
        raise _CantTell()
    if both and _same_comparison(a, b):
        return True
    if len(letters) == 1:
        try:
            where = [(sp.S.Reals if x else sp.S.EmptySet) if _is_truth(x) else x.as_set() for x in (a, b)]
            if both and a.rel_op == b.rel_op == "==" and where == [sp.S.EmptySet] * 2:
                # No real solutions, either of them: x^2 = -1 and x^2 = -4 still aren't one equation.
                letter = next(iter(letters))
                where = [sp.solveset(x.lhs - x.rhs, letter, sp.S.Complexes) if sp.degree(x.lhs - x.rhs, letter) <= 4 else None for x in (a, b)]
        except Exception:
            where = None
        if where and all(_plain_set(x) for x in where):
            return _same_set(*where, rel, abs_)
    elif sp.simplify(a) == sp.simplify(b):
        return True
    if _differ_somewhere(a, b, letters):
        return False
    if both and a.rel_op == b.rel_op and a.rel_op in ("==", "!=") and _on_one_only(a, b, letters):
        return False
    raise _CantTell()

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
    if _is_logic(a) or _is_logic(b):
        return _same_logic(a, b, rel, abs_)
    if a == b:
        return True
    free = sorted(a.free_symbols | b.free_symbols, key=str)
    if not free:
        return _close(a, b, rel, abs_)
    try:
        if sp.simplify(a - b) == 0:
            return True
    except Exception:
        pass
    rng = random.Random(7)
    compared = False
    for _ in range(8):
        point = {s: sp.Rational(rng.randint(-9, 9) or 1, rng.randint(1, 5)) for s in free}
        try:
            if not _close(a.subs(point), b.subs(point), 1e-7, 1e-7):
                return False
            compared = True
        except (TypeError, ZeroDivisionError, ValueError):
            continue
    # (At no point could they be compared: that isn't being equal.)
    return compared

def _symbols(names):
    return {n: sp.Symbol(n) for n in (names or [])}

# --- An equation's solutions written one by one: "x = 2, x = 3", "x = 2 or x = 3", "x ∈ {2, 3}" (MU2) ---
# Read as the list of values alone ("2, 3", "{2, 3}"), which then goes to the parser like any answer. Only for one
# unknown, named the same each time: values for different letters ("x = 2, y = 3") or numbers ("x_1 = 2, x_2 = 3":
# which is which matters) are no set of solutions and are left as written.
import re as _re_s

_SOLUTION_SEPARATOR = _re_s.compile(r",|;|\bor\b|\band\b|∨|∧")
# One solution: the unknown (x, x1, x_2), "=", and a value with no second "=", inequality or ":".
_SOLUTION = _re_s.compile(r"([A-Za-z])(_?\d)?\s*=([^=<>!:]+)")
_MEMBER_OF_SET = _re_s.compile(r"[A-Za-z]\s*(?:∈|\bin\b)\s*(\{.*\})", _re_s.S)
_MOST_SOLUTIONS = 20
_MANY = (list, tuple, set, frozenset, sp.FiniteSet, sp.Tuple)

def _names_itself(letter, value):
    """Is the unknown in its own value ("x = x + 1")? Then it is no solution."""
    return _re_s.search(rf"(?<![A-Za-z]){letter}(?![A-Za-z])", value) is not None

def _has_unit(value, variables):
    """Does a value end in a unit from the list ("20 cm")? Answers with units are read by their own rules. A letter
    of the problem's is no unit ("2m" where m is a variable)."""
    return _split_unit(value, set(variables or []))[1] is not None

def _solutions_listed(text, variables=None):
    """The values of an answer that gives one unknown's solutions one by one, as the list alone: "x = 2, x = 3",
    "x = 2 or x = 3" -> "2, 3"; "x ∈ {2, 3}" -> "{2, 3}". None for any other answer: another name or number on the
    left, the unknown in a value, a value with a unit."""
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
        if not solution or not solution.group(3).strip():
            return None
        names.add((solution.group(1), solution.group(2)))
        values.append(solution.group(3).strip())
    if len(names) != 1:
        return None
    letter, _ = names.pop()
    if any(_names_itself(letter, value) or _has_unit(value, variables) for value in values):
        return None
    return ", ".join(values)

def _each_once(values):
    """The values with a repeat left out: a solution written twice (a double root) is one solution."""
    distinct = []
    for value in values:
        if not any(value == seen for seen in distinct):
            distinct.append(value)
    return tuple(distinct)

def _lone(value):
    """A list or set of one value is that value: "x ∈ {5}", "[5]" and "5" are one answer."""
    if isinstance(value, _MANY) and len(value) == 1:
        return list(value)[0]
    return value

def _as_solutions(values):
    """Solutions read from a list written one by one (_solutions_listed): each once, and one alone as itself."""
    if not isinstance(values, _MANY):
        return values
    return _lone(_each_once(values))

# --- The form a problem asks its answer in: expanded, factored, common_factor, simplified (MU2) ---
# "Expand (x + 1)^2" answered "(x + 1)^2" is equal, and not an answer. An item may name the form; an equal answer is
# then also held to it. The form is told from the answer as it was written: SymPy, reading "3(x + 4)", multiplies the
# 3 in, and "2x + 3x" is 5x before anything can look at it. So the text is read once more without evaluating (by the
# same math-only parser), and the rules below look at that outline. Nothing is expanded to decide, so a large power
# costs nothing; where SymPy must compute (does a factor factor further, do a fraction's parts share a factor), the
# size is bounded first. A form that can't be told is never taken as kept.

class _NotWrittenOut(ValueError):
    """An answer that can't show its form: a function doing the work (expand(...)), or a power written as a decimal."""

class _TooLongToTell(ValueError):
    """An answer too large for its form to be worked out in a check's time."""

_FORMS = ("expanded", "factored", "common_factor", "simplified")
# What each form is called when an answer isn't in it, and what to do about it.
_FORM_NAMES = {
    "expanded": "expanded",
    "factored": "factored completely",
    "common_factor": "written with its common factor taken out",
    "simplified": "simplified",
}
_FORM_HINTS = {
    "expanded": "multiply it out, so that no brackets are left",
    "factored": "write it as a product of factors that can't be factored further",
    "common_factor": "write it as what its terms have in common, times a bracket with nothing more in common",
    "simplified": "collect like terms, and cancel what the top and bottom of a fraction share",
}
# Functions an answer held to a form may be written with; any other SymPy function (expand, factor, simplify,
# cancel, together, apart, collect, Mul, Pow, ...) could do the work the answer is meant to show.
_PLAIN_FUNCTIONS = frozenset({
    "sqrt", "cbrt", "root", "exp", "ln", "log", "Abs", "abs", "factorial", "binomial",
    "sin", "cos", "tan", "sec", "csc", "cot", "asin", "acos", "atan", "arcsin", "arccos", "arctan",
    "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
})
_NAME_IN_TEXT = _re_s.compile(r"[A-Za-z_][A-Za-z0-9_]*")
# The classes SymPy's unevaluated reading builds with; a variable of the same name is read under another.
_OPERATOR_NAMES = ("Add", "Mul", "Pow")
_MOST_NODES = 400
# The highest power SymPy is asked to factor or take a common factor from: with one letter, and with several (where
# the work grows much faster: x^60 - y^60, (x + y + z + 1)^60 + 1).
_HIGHEST_POWER = 60
_HIGHEST_POWER_SEVERAL_LETTERS = 8

def _known_form(form):
    """The form asked for when it is one from the list, else None: a form is a word looked up, never read as math."""
    if isinstance(form, str) and form in _FORMS:
        return form
    return None

def _require_written_out(text, variables):
    """Refuse an answer that names a function other than the plain ones: expand((x + 1)^2) is not an expansion."""
    if not isinstance(text, str) or len(text) > 2000:
        return
    for name in _NAME_IN_TEXT.findall(text):
        if name in (variables or []) or name in _PLAIN_FUNCTIONS:
            continue
        # SymPy's functions, and the few the parser lends from Python (sum, pow, max, min, round).
        if callable(_NS.get(name)) or callable(_PARSE_GLOBALS.get(name)):
            raise _NotWrittenOut(f"write it out yourself, without {name}()")

def _written(text, variables):
    """An answer as it was written: read without evaluating, so 3(x + 4) stays a 3 and a bracket."""
    local = _symbols(variables)
    for name in _OPERATOR_NAMES:
        if name not in local:
            continue
        alias = name + "0"
        while alias in local:
            alias += "0"
        text = _re_s.sub(rf"(?<![A-Za-z_]){name}(?![A-Za-z0-9_])", alias, text)
        local[alias] = local.pop(name)
    return _parse(text, local, evaluate=False)

def _nodes(written):
    """Every part of an expression, itself first (without recursion: an answer can be nested deeply)."""
    stack = [written]
    while stack:
        node = stack.pop()
        yield node
        stack.extend(node.args)

def _require_checkable(expr):
    """Refuse what is too large for SymPy to work on in a check's time: very many parts, or a very high power."""
    highest = _HIGHEST_POWER
    if len(expr.free_symbols) > 1:
        highest = _HIGHEST_POWER_SEVERAL_LETTERS
    count = 0
    for node in _nodes(expr):
        count += 1
        if count > _MOST_NODES:
            raise _TooLongToTell("it is too long")
        if node.is_Pow and node.exp.is_number and abs(node.exp) > highest:
            raise _TooLongToTell("its powers are too high")

def _whole_power(power):
    """A power's exponent as a whole number (2, -1, and 4/2 written out), or None when it isn't one."""
    if not power.is_number:
        return None
    value = power.doit()
    if value.is_Integer:
        return value
    return None

def _is_sum(expr):
    """A sum with a letter in it (1 + sqrt(2) is a number)."""
    return expr.is_Add and bool(expr.free_symbols)

def _has_decimal_power_of_sum(written):
    """Is a sum raised to a decimal, (x + 1)^2.0? It is no polynomial power to SymPy, so its form can't be told."""
    for node in _nodes(written):
        if node.is_Pow and node.base.has(sp.Add) and node.exp.is_number and node.exp.doit().is_Float:
            return True
    return False

def _written_powers(written):
    """A product as written, as (base, whole power) pairs: 2(x + 1)^2/(3x) -> (2, 1), (x + 1, 2), (3, -1), (x, -1).
    What isn't a product or a whole power is one pair, to the power 1."""
    pairs, stack = [], [(written, sp.Integer(1))]
    while stack:
        node, power = stack.pop()
        whole = _whole_power(node.exp) if node.is_Pow else None
        if node.is_Mul:
            stack.extend((part, power) for part in reversed(node.args))
        elif whole is not None:
            stack.append((node.base, power * whole))
        else:
            pairs.append((node, power))
    return pairs

def _is_one(written):
    return written.is_number and written.doit() == 1

def _multiplies_a_sum(pairs):
    """In a product as written: is a sum raised to a power of 2 or more, or multiplied or divided by anything but
    1? (x + 1)^2, (x + 1)(x + 2), 3(x + 4), -(x + 1), (x + 1)/2 and (x + 1)/x all are; x/(x + 1)^2 is not: a sum
    under the line is left as it is."""
    sums = [power for base, power in pairs if _is_sum(base) and power > 0]
    if not sums:
        return False
    if len(sums) > 1 or sums[0] > 1:
        return True
    others = [base for base, power in pairs if not _is_sum(base) and power != 0 and not _is_one(base)]
    return bool(others)

def _is_expanded(written):
    """Multiplied out, told from the answer as written and without expanding anything: no product or power in it
    multiplies a sum. Looked into: the terms of a sum, what a function is of, what a root is taken of. Left as
    written: an exponent (e^(x + 1)) and what is under a fraction's line."""
    stack = [written]
    while stack:
        node = stack.pop()
        if node.is_Add or isinstance(node, sp.Function):
            stack.extend(node.args)
        elif node.is_Mul or node.is_Pow:
            pairs = _written_powers(node)
            if _multiplies_a_sum(pairs):
                return False
            for base, power in pairs:
                if power <= 0:
                    continue
                # A power that isn't whole (a root) is looked into by its base; anything else as it is.
                stack.append(base.base if base.is_Pow else base)
    return True

def _has_letter_under_a_line(factor):
    """1 - 5/x + 6/x^2 is no polynomial factor: a letter is divided by inside it."""
    for node in _nodes(factor):
        if node.is_Pow and node.exp.is_number and node.exp.is_negative and node.base.free_symbols:
            return True
    return False

def _terms_share_a_factor(factor):
    """Do a sum's terms have something in common to take out: a whole number (2x + 4) or a letter (x^2 + x)?"""
    terms = sp.Add.make_args(factor)
    if len(terms) < 2:
        return False
    common = sp.gcd_list(list(terms))
    if common.free_symbols:
        return True
    return common.is_Rational and common.p != 1

def _factors_further(factor):
    """Is a sum a product of smaller factors (over the rationals)? x^2 - 1 is; x^2 + 1 and x - 1/2 are not, nor is
    a sum that is no polynomial in its parts (e^x + e^(-x)): there is nothing to factor it into."""
    if not factor.is_Add:
        return False
    try:
        _, smaller = sp.factor_list(factor)
    except sp.PolynomialError:
        return False
    return sum(power for _, power in smaller) > 1

def _wraps(expr):
    """A root or an absolute value (or e^x, 2^x): a power that isn't whole, judged by what it is of."""
    return expr.is_Pow or isinstance(expr, sp.Abs)

def _is_factored(written, fully):
    """A product, as written, whose factors have nothing in common left in their terms and, when `fully`, factor no
    further over the rationals; in any order, with any signs, and with fractions inside a factor (x - 1/2). A
    factor is a polynomial: not one with a letter under a line (1 - 5/x), and a root or an absolute value is held to
    the same rules by what it is of (sqrt((x^2 - 1)^2) hides x^2 - 1)."""
    for base, _ in _written_powers(written):
        factor = base.doit()
        if factor.is_number:
            continue
        if _wraps(base) and _wraps(factor):
            if not _is_factored(base.args[0], fully):
                return False
            continue
        _require_checkable(factor)
        if _has_letter_under_a_line(factor) or _terms_share_a_factor(factor):
            return False
        if fully and _factors_further(factor):
            return False
    return True

def _number_times_sum(pairs):
    """The sum in "a number times a sum" (3(x + 2), -(x - 1), (x + 1)/2), or None for any other product."""
    sums = [base for base, power in pairs if _is_sum(base) and power == 1]
    numbers = [base for base, _ in pairs if base.is_number]
    if len(sums) == 1 and len(sums) + len(numbers) == len(pairs):
        return sums[0]
    return None

def _terms_as_written(written_sum):
    """A sum's terms as written, with a number multiplied into a bracket's terms: 3(x + 2) - 2(x - 1) has the terms
    x, 2, x and 1 (their numbers aside), and so two pairs of like terms."""
    terms, stack = [], [written_sum]
    while stack:
        node = stack.pop()
        inner = _number_times_sum(_written_powers(node)) if node.is_Mul else None
        if node.is_Add:
            stack.extend(node.args)
        elif inner is not None:
            stack.append(inner)
        else:
            terms.append(node)
    return terms

def _like_terms_collected(terms):
    """No two terms alike but for their number (2x and 3x, 1 and 5), and no term that is 0."""
    seen = set()
    for term in terms:
        number, rest = term.doit().as_coeff_Mul()
        if number == 0 or rest in seen:
            return False
        seen.add(rest)
    return True

def _whole_number_in(base):
    """A factor's whole number: itself, or what a sum's terms all have (2 in 2x + 2). None when it has none."""
    if base.is_Integer:
        return base
    if _is_sum(base):
        content, _ = base.doit().primitive()
        if content.is_Integer:
            return content
    return None

def _whole_number_part(pairs, above):
    """The product of a product's whole numbers above (or below) the line, those in its sums' terms too
    ((2x + 2)/2); None when a power is too high to bother."""
    product = sp.Integer(1)
    for base, power in pairs:
        number = _whole_number_in(base)
        if number is None or (power > 0) != above or power == 0:
            continue
        if abs(power) > 8:
            return None
        product *= abs(number) ** abs(power)
    return product

def _polynomial_part(pairs, above):
    """The product of a product's polynomial factors above (or below) the line, each to its power; 1 when none."""
    product = sp.Integer(1)
    for base, power in pairs:
        value = base.doit()
        if value.is_number or (power > 0) != above or power == 0:
            continue
        if not value.is_polynomial(*value.free_symbols):
            continue
        product *= value ** abs(power)
    return product

def _factors_combined(pairs):
    """In a product as written: no base twice (x*x, x^2/x, (x - 1)(x + 1)/(x - 1)); its whole numbers above and
    below the line with nothing in common (6x/4); and its polynomials above and below with no common factor
    ((x^2 - 4)/(x - 2)). A root above the line with its letter below (sqrt(x)/x) is left: that is one way to write it."""
    seen = set()
    for base, _ in pairs:
        if base.is_number:
            continue
        value = base.doit()
        if value in seen:
            return False
        seen.add(value)
    above, below = _whole_number_part(pairs, True), _whole_number_part(pairs, False)
    if above is not None and below is not None and sp.igcd(above, below) != 1:
        return False
    top, bottom = _polynomial_part(pairs, True), _polynomial_part(pairs, False)
    if not top.free_symbols or not bottom.free_symbols:
        return True
    _require_checkable(top)
    _require_checkable(bottom)
    return not sp.gcd(top, bottom).free_symbols

def _tidy_as_written(written):
    """Every sum in the answer has its like terms collected, and every product its factors combined."""
    stack = [written]
    while stack:
        node = stack.pop()
        if node.is_Add:
            terms = _terms_as_written(node)
            if not _like_terms_collected(terms):
                return False
            stack.extend(terms)
        elif node.is_Mul or (node.is_Pow and _whole_power(node.exp) is not None):
            pairs = _written_powers(node)
            if not _factors_combined(pairs):
                return False
            stack.extend(base for base, _ in pairs)
        else:
            stack.extend(node.args)
    return True

def _fractions_with_letters_below(written):
    """How many of a sum's terms, as written, are divided by something with a letter in it."""
    if not written.is_Add:
        return 0
    count = 0
    for term in _terms_as_written(written):
        if any(power < 0 and base.free_symbols for base, power in _written_powers(term)):
            count += 1
    return count

def _is_simplified(written, want_written):
    """Simplified, by what can be told for certain: like terms are collected, a fraction's top and bottom have
    nothing left to cancel, and fractions aren't left added up where the expected answer is one fraction
    (1/x + 1/y for (x + y)/(xy)). Not judged: which of two tidy forms is the simpler ((x + 1)^2 or
    x^2 + 2x + 1), and identities (sin^2 + cos^2)."""
    if not _tidy_as_written(written):
        return False
    return want_written.is_Add or _fractions_with_letters_below(written) < 2

def _in_form(form, text, value, want_text, variables):
    """Is an answer, as written in `text` (its value `value`), in the form asked for? Raises _NotWrittenOut or
    _TooLongToTell when that can't be told. Only one expression has a form; expanded and factored need a letter."""
    if not isinstance(value, sp.Expr):
        return True
    if not value.free_symbols and form != "simplified":
        return True
    written = _written(text, variables)
    if _has_decimal_power_of_sum(written):
        raise _NotWrittenOut("write a power as a whole number or a fraction (^2, not ^2.0)")
    if form == "expanded":
        return _is_expanded(written)
    if form == "factored":
        return _is_factored(written, fully=True)
    if form == "common_factor":
        return _is_factored(written, fully=False)
    return _is_simplified(written, _written(want_text, variables))

def _stated_answer(stated, computed, variables):
    """A stated answer as (value, unit, the text it was read from). "x = 5" is the answer 5, and "x = 2, x = 3" the
    answers 2 and 3, as when grading; not when the check itself computes an equation."""
    truth = _truth_of(stated, computed)
    if truth is not None:
        return truth, None, stated
    listed = None if "=" in sp.sstr(computed) else _solutions_listed(stated, variables)
    if listed is not None:
        return _as_solutions(_parse(listed, _symbols(variables))), None, listed
    answer = _answer_side(stated, sp.sstr(computed))
    value, unit = _parse_answer(answer, variables, _taken_names(variables, computed))
    return value, unit, answer

def _stated_form_problem(stated, answer, expected, form, variables):
    """Why a stated answer isn't in the form its item asks for, or None when it is."""
    try:
        _require_written_out(answer, variables)
        if _in_form(form, answer, expected, answer, variables):
            return None
    except (_NotWrittenOut, _TooLongToTell) as err:
        return f"stated answer {stated} can't be held to the form \"{form}\": {err}"
    except Exception as err:
        return f"couldn't tell the stated answer's form: {type(err).__name__}: {err}"
    return f"stated answer {stated} isn't {_FORM_NAMES[form]}, as the item's \"form\" says it must be"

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
    # One value stated as a list or a set of one ("[2]", "{2}") is that value, as when grading.
    expected = _lone(expected)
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
    except _CantTell:
        return {"ok": False, "reason": "couldn't compare the two"}
    except Exception as err:
        return {"ok": False, "reason": f"couldn't compare: {err}"}
    if not ok:
        return {"ok": False, "reason": f"stated answer {stated} != computed {sp.sstr(computed)}"}
    form = _known_form(form)
    if form is None or unit is not None:
        return {"ok": True, "reason": None}
    problem = _stated_form_problem(stated, answer, expected, form, variables)
    return {"ok": problem is None, "reason": problem}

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

def _unread(feedback):
    """An answer that couldn't be read: not counted, to be written again."""
    return {"correct": False, "parsed": None, "unreadable": True, "feedback": f"I couldn't read that answer{feedback}"}

def _form_feedback(form, response, got, expected, variables):
    """What to say of an equal answer held to a form: None when it is in the form, else the result to give back
    (not in the form: wrong; its form can't be told: unreadable, never taken as right)."""
    try:
        if _in_form(form, response, got, expected, variables):
            return None
    except (_NotWrittenOut, _TooLongToTell) as err:
        return _unread(f": {err}.")
    except Exception:
        return _unread(": I couldn't tell what form it is in. Write it more simply.")
    return {"correct": False, "parsed": sp.sstr(got), "feedback": f"Your answer is equal to the right one, but it isn't {_FORM_NAMES[form]}: {_FORM_HINTS[form]}."}

def om_grade(kind, response, expected, variables, rel, abs_, check=None, form=None):
    """Grade a learner's answer against the verified answer. The item's check is run only for an expected answer
    with a unit: it says whether the unit was proved, and what a percentage or an angle stands for. With a form
    (expanded, factored, common_factor, simplified), an equal answer must also be in it."""
    form = _known_form(form)
    word = str(expected).strip()
    if word.lower() in _TRUTH_WORDS and word not in (variables or []):
        right = _TRUTH_WORDS[word.lower()]
        got = _truth_of(response, right)
        if got is None:
            return _unread(". Write true or false.")
        return {"correct": bool(got == right), "parsed": sp.sstr(got), "feedback": None}
    # The expected answer is read as a stated one was when it was proved: "x = 2, x = 3" is its values, "x = 5" is 5.
    expected_listed = _solutions_listed(expected, variables)
    if expected_listed is not None:
        expected = expected_listed
    else:
        expected = _answer_side(expected, "")
    listed = None if "=" in str(expected) else _solutions_listed(response, variables)
    if listed is not None:
        response = listed
    else:
        response = _answer_side(response, expected)
    want, want_unit = _parse_answer(expected, variables, _taken_names(variables))
    computed = None
    if want_unit is not None:
        computed = _computed_or_none(check, variables)
        # A letter the check uses is the problem's: read again with it taken ("2mg" with 2*m*g).
        want, want_unit = _parse_answer(expected, variables, _taken_names(variables, computed))
        computed = _lone_value(computed, want)
    several_expected = isinstance(want, _MANY)
    if expected_listed is not None:
        want = _as_solutions(want)
    want = _lone(want)
    # One value expected from a list of solutions (a double root): an answer that lists it is read the same way.
    one_of_a_list = several_expected and not isinstance(want, _MANY)
    try:
        if form is not None:
            _require_written_out(response, variables)
        if want_unit is None:
            got, got_unit = _parse(response, _symbols(variables)), None
        else:
            got, got_unit = _parse_answer(response, variables, _taken_names(variables, computed, want))
    except _NotWrittenOut as err:
        return _unread(f": {err}.")
    except Exception as err:
        return _unread(". Use ^ for powers, * for multiplication, sqrt(), pi.")
    if listed is not None or one_of_a_list:
        got = _as_solutions(got)
    got = _lone(got)
    # Read as something it can't mean: letters that aren't the problem's ("sqrt2" read as s*q*r*t*2, "five"), or a
    # comma where a decimal point was meant ("3,5" read as two numbers). Not a wrong answer: one to write again.
    declared = set(_symbols(variables).values())
    stray = sorted(str(s) for s in getattr(got, "free_symbols", set()) if s not in declared)
    if stray:
        named = f" (the letters {', '.join(variables)})" if variables else ""
        return _unread(f": it has {', '.join(stray)} in it, which isn't part of the problem{named}. Use ^ for powers, * for multiplication, sqrt(), pi.")
    if isinstance(got, _MANY) and not isinstance(want, _MANY):
        if listed is not None:
            return _unread(": it gives several values where one is asked for.")
        return _unread(": it reads as several numbers. Write one, with a decimal point (3.5, not 3,5).")
    try:
        if want_unit is not None:
            ok = _graded_with_unit(got, got_unit, want, want_unit, computed, variables, rel, abs_)
        else:
            ok = _equal(got, want, rel, abs_)
    except _CantTell:
        return _unread(" well enough to compare it. Write it more simply, with the letter alone on one side.")
    except Exception:
        ok = False
    if ok and form is not None and want_unit is None and listed is None:
        not_formed = _form_feedback(form, response, got, expected, variables)
        if not_formed is not None:
            return not_formed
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


# What a plugin's figure is given back at most: a message to or from a plugin is 64 KB.
MOST_RESULT = 60_000


def om_python(code):
    """Run the code of a plugin's figure and give back what it leaves in `result`, which must be plain JSON."""
    ns = {"__name__": "__figure__"}
    with contextlib.redirect_stdout(io.StringIO()):
        exec(compile(code, "<figure>", "exec"), ns)
    result = ns.get("result")
    if len(json.dumps(result, allow_nan=False)) > MOST_RESULT:
        raise ValueError("The result is too long.")
    return result
