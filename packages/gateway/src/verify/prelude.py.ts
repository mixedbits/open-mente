/**
 * Python run once in the verifier's Pyodide instance. Defines the checking and grading helpers
 * the math pack calls. Kept as a TS string so it bundles into the compiled sidecar.
 *
 * Sandboxing: the runner process is the wall (sandbox.ts: its own process, an empty environment, and on macOS
 * an OS sandbox with no network, no other programs and no files but its own). This Python takes away the doors
 * it can: math text is checked to be plainly math before SymPy evaluates it, a check can't reach a module or a
 * name with an underscore, learner code can't import the modules that lead out, and the modules that lead back
 * to JavaScript are removed once setup is done. Python can often find its way round such limits; they are
 * defence in depth, not the sandbox.
 */
import { SCIENCE_PRELUDE } from "./science.py.ts";

const CORE = String.raw`
import json, math, random, sys, io, traceback, contextlib
import sympy as sp
from sympy.parsing.sympy_parser import (
    parse_expr, standard_transformations, implicit_multiplication_application, convert_xor,
)

import io as _io_t, keyword as _keyword, tokenize as _tokenize, types as _types, unicodedata as _unicodedata
import sympy.parsing.sympy_parser as _sympy_parser

_TRANSFORMS = standard_transformations + (implicit_multiplication_application, convert_xor)
# SymPy's public names, without its modules: a module leads on to os and sys.
_SYMPY_PUBLIC = {name: getattr(sp, name) for name in dir(sp)
                 if not name.startswith("_") and not isinstance(getattr(sp, name), _types.ModuleType)}
_NS = dict(_SYMPY_PUBLIC)
_NS.update({"e": sp.E, "E": sp.E, "pi": sp.pi, "oo": sp.oo, "i": sp.I, "I": sp.I, "ln": sp.log,
            "arcsin": sp.asin, "arccos": sp.acos, "arctan": sp.atan})

# --- Math text is parsed inertly (T41) ---
# SymPy's parse_expr runs what it reads as Python, with Python's builtins at hand. Every string SymPy reads goes
# through it (sympify, S("..."), a string given to diff()), so it is replaced: the text must be plainly math, and it
# is evaluated with SymPy's names only, no builtins.
# Names that turn text into code, import, or open a way out; never read in math text or a check.
_UNSAFE_NAMES = frozenset({
    "eval", "exec", "compile", "getattr", "setattr", "delattr", "globals", "locals", "vars", "open", "input",
    "breakpoint", "help", "lambdify", "eval_expr", "preview", "init_session", "init_printing", "var",
    "import_module", "autowrap", "ufuncify", "codegen", "binary_function", "implemented_function",
})
_SAFE_TOKEN_TYPES = (_tokenize.NUMBER, _tokenize.NAME, _tokenize.OP, _tokenize.NEWLINE, _tokenize.NL, _tokenize.ENDMARKER)
_UNSAFE_OPERATORS = frozenset({".", "...", ":", ";", ":=", "@", "@=", "->"})

def _unsafe_name(name):
    """A name math text and checks may not use: one with a leading or double underscore, or one from the list."""
    name = _unicodedata.normalize("NFKC", name)
    return name.startswith("_") or "__" in name or name in _UNSAFE_NAMES

def _require_plain_math(text):
    """Refuse text that could be more than math once SymPy evaluates it: a string, an attribute, a keyword
    (lambda, import), a name with a leading underscore or one that turns text into code."""
    try:
        tokens = list(_tokenize.generate_tokens(_io_t.StringIO(text).readline))
    except (_tokenize.TokenError, SyntaxError) as err:
        raise ValueError("not a formula") from err
    for tok in tokens:
        if tok.type not in _SAFE_TOKEN_TYPES:
            raise ValueError("not a formula")
        if tok.type == _tokenize.OP and tok.string in _UNSAFE_OPERATORS:
            raise ValueError("not a formula")
        if tok.type == _tokenize.NAME and (_keyword.iskeyword(tok.string) or _unsafe_name(tok.string)):
            raise ValueError("not a formula")

# What parsed math is evaluated with: SymPy's public names, and no builtins.
_PARSE_GLOBALS = dict(_SYMPY_PUBLIC)
_PARSE_GLOBALS.update({"__builtins__": {}, "max": sp.Max, "min": sp.Min})
_raw_parse_expr = _sympy_parser.parse_expr

def _inert_parse_expr(s, local_dict=None, transformations=standard_transformations, global_dict=None, evaluate=True):
    """parse_expr for text that is plainly math, evaluated without builtins. Replaces SymPy's own everywhere."""
    if not isinstance(s, str):
        raise ValueError("expected text")
    _require_plain_math(s)
    return _raw_parse_expr(s, local_dict=local_dict, transformations=transformations,
                           global_dict=dict(_PARSE_GLOBALS), evaluate=evaluate)

_sympy_parser.parse_expr = _inert_parse_expr
sp.parse_expr = _inert_parse_expr
parse_expr = _inert_parse_expr

def _parse(text, local=None):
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
    return parse_expr(t, local_dict=ns, transformations=_TRANSFORMS, evaluate=True)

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

def _require_safe_check(code):
    """A check is a Python expression written by a model: it may not name anything with an underscore (the way to
    an object's internals) or a name that turns text into code. A bar, not the wall: the runner process is that."""
    import ast
    for node in ast.walk(ast.parse(code, "<check>", "eval")):
        if isinstance(node, ast.Name) and _unsafe_name(node.id):
            raise ValueError(f"{node.id} isn't allowed in a check")
        if isinstance(node, ast.Attribute) and _unsafe_name(node.attr):
            raise ValueError(f"{node.attr} isn't allowed in a check")

# A check may write sp.Rational(1, 2): SymPy's public names, without its modules.
_SP = _types.SimpleNamespace(**_SYMPY_PUBLIC)

def _run_check(code, ns):
    """Evaluate a check in ns, with no builtins."""
    if len(code) > 4000:
        raise ValueError("check too long")
    _require_safe_check(code)
    ns["sp"] = _SP
    return eval(compile(code, "<check>", "eval"), {"__builtins__": {}}, ns)

def _eval_check(code, variables=None):
    """Evaluate a SymPy expression (the item's independent computation of its answer)."""
    ns = _AutoSymbols(_NS)
    ns.update(_symbols(variables))
    return _run_check(code, ns)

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

def om_check(kind, check, stated, variables, rel, abs_):
    """Verify a generated item: does the independent computation equal the stated answer?"""
    try:
        computed = _eval_check(check, variables)
    except Exception as err:
        return {"ok": False, "reason": f"check didn't run: {type(err).__name__}: {err}"}
    try:
        # "x = 5" is the answer 5, as when grading.
        answer = _answer_side(stated, sp.sstr(computed))
        expected, unit = _parse_answer(answer, variables, _taken_names(variables, computed))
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
    return {"ok": bool(ok), "reason": None if ok else f"stated answer {stated} != computed {sp.sstr(computed)}"}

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

def om_grade(kind, response, expected, variables, rel, abs_, check=None):
    """Grade a learner's answer against the verified answer. The item's check is run only for an expected answer
    with a unit: it says whether the unit was proved, and what a percentage or an angle stands for."""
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
        if want_unit is None:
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
    many = (list, tuple, set, sp.FiniteSet, sp.Tuple)
    if isinstance(got, many) and not isinstance(want, many):
        return {"correct": False, "parsed": None, "unreadable": True, "feedback": "I couldn't read that answer: it reads as several numbers. Write one, with a decimal point (3.5, not 3,5)."}
    try:
        if want_unit is not None:
            ok = _graded_with_unit(got, got_unit, want, want_unit, computed, variables, rel, abs_)
        else:
            ok = _equal(got, want, rel, abs_)
    except Exception:
        ok = False
    return {"correct": bool(ok), "parsed": sp.sstr(got), "feedback": None}

# Learner code may import the standard library, but not the modules that reach the interpreter, the system or
# the network. A bar, not the wall: the runner process is that.
_LEARNER_BLOCKED = frozenset({
    "sys", "os", "posix", "gc", "importlib", "builtins", "inspect", "ctypes", "subprocess", "socket", "ssl",
    "select", "selectors", "urllib", "http", "signal", "threading", "multiprocessing", "marshal", "code",
    "codeop", "runpy", "pickle", "shutil", "pathlib", "tempfile", "asyncio", "js", "pyodide", "pyodide_js",
    "micropip", "sympy", "mpmath",
})
_real_import = __import__

def _learner_import(name, globals=None, locals=None, fromlist=(), level=0):
    top = name.split(".")[0]
    if level or top.startswith("_") or top in _LEARNER_BLOCKED:
        raise ImportError(f"{name} is not available here")
    return _real_import(name, globals, locals, fromlist, level)

def _learner_builtins():
    """Python's builtins with a guarded import, and without input() (stdin is the runner's)."""
    import builtins
    allowed = dict(vars(builtins))
    allowed["__import__"] = _learner_import
    for name in ("input", "breakpoint", "help", "exit", "quit"):
        allowed.pop(name, None)
    return allowed

def om_run_code(code, tests, timeout_hint=None):
    """Run code then assert-style tests; each top-level test statement counts separately. The import machinery is
    put back afterwards, so code that tampered with it doesn't break the jobs after it."""
    try:
        return _run_learner_code(code, tests)
    finally:
        sys.meta_path[:] = _SANDBOX_META_PATH

def _run_learner_code(code, tests):
    import ast
    ns = {"__name__": "__learner__", "__builtins__": _learner_builtins()}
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

`;

const SANDBOX = String.raw`
# --- sandbox: no route from Python back into the host JavaScript environment ---
# Runs last. The runner has already unregistered the js and pyodide_js modules; here every module that leads back
# to JavaScript is dropped, Pyodide's finder for JavaScript modules is removed, and importing them again fails.
_BLOCKED = ("js", "pyodide_js", "pyodide", "_pyodide", "_pyodide_core", "micropip", "ctypes", "_ctypes")

def _blocked_module(name):
    return name.split(".")[0] in _BLOCKED

class _Blocker:
    def find_spec(self, name, path=None, target=None):
        if _blocked_module(name):
            raise ImportError(f"{name} is not available here")
        return None

def _leads_to_javascript(value):
    """A JavaScript object (from it, its constructor's constructor is JavaScript's Function), or one of Pyodide's
    functions or converters that makes one."""
    if isinstance(value, type):
        return False
    if any("Js" in c.__name__ for c in type(value).__mro__):
        return True
    return "_pyodide_core" in (getattr(value, "__module__", None), type(value).__module__)

# Pyodide's own modules stay alive after they're dropped (the runner's runPython uses pyodide.code), so what in
# them leads to JavaScript is taken out of them.
for _module in [m for n, m in sys.modules.items() if _blocked_module(n) and isinstance(m, _types.ModuleType)]:
    for _key, _value in list(vars(_module).items()):
        if _leads_to_javascript(_value):
            delattr(_module, _key)
for _name in [n for n in sys.modules if _blocked_module(n)]:
    del sys.modules[_name]

# Pyodide runs os.system() and its kin as commands on the host: they refuse.
def _no_programs(*args, **kwargs):
    raise OSError("running programs is not available here")

import os as _os_s, posix as _posix
for _module in (_os_s, _posix):
    for _key in [k for k in dir(_module) if k in ("system", "popen", "fork", "forkpty", "posix_spawn", "posix_spawnp")
                 or k.startswith(("spawn", "exec"))]:
        setattr(_module, _key, _no_programs)
sys.meta_path[:] = [f for f in sys.meta_path if type(f).__name__ != "JsFinder"]
sys.meta_path.insert(0, _Blocker())
_SANDBOX_META_PATH = list(sys.meta_path)
del _name, _module, _key, _value
`;

export const PRELUDE = CORE + SCIENCE_PRELUDE + SANDBOX;
