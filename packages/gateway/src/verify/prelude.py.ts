/**
 * Python run once in the verifier's Pyodide instance. Defines the checking and grading helpers
 * the math pack calls. Kept as a TS string so it bundles into the compiled sidecar.
 *
 * Sandboxing: after setup, imports of `js`, `pyodide_js`, `pyodide.ffi`, `pyodide.http`,
 * `micropip` and `ctypes` are blocked, so generated or learner code can't reach the host
 * JavaScript environment. The worker also runs with an empty environment.
 */
import { SCIENCE_PRELUDE } from "./science.py.ts";

const CORE = String.raw`
import json, math, random, sys, io, traceback, contextlib
import sympy as sp
from sympy.parsing.sympy_parser import (
    parse_expr, standard_transformations, implicit_multiplication_application, convert_xor,
)

_TRANSFORMS = standard_transformations + (implicit_multiplication_application, convert_xor)
_NS = {name: getattr(sp, name) for name in dir(sp) if not name.startswith("_")}
_NS.update({"e": sp.E, "E": sp.E, "pi": sp.pi, "oo": sp.oo, "i": sp.I, "I": sp.I, "ln": sp.log,
            "arcsin": sp.asin, "arccos": sp.acos, "arctan": sp.atan})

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
# Units at the end of an answer, not run on from a word: "cm^2", "km/h", "m/s^2", "dollars per hour".
_UNIT_TAIL = _re_u.compile(rf"(?<![A-Za-z_])({_FACTOR_TEXT}(?:\s*(?:/|\bper\b)\s*{_FACTOR_TEXT})*)\s*$")
_UNIT_SEPARATOR = _re_u.compile(r"\s*(?:/|\bper\b)\s*")

def _unit_power(before, after):
    """2 for "square" or "^2", 3 for "cubic" or "³", 1 for neither."""
    power = 1
    if before:
        power *= 3 if before.startswith("cu") else 2
    if after:
        power *= 3 if ("3" in after or "³" in after or "cubed" in after) else 2
    return power

def _unit_expr(tail, variables):
    """The units at the end of an answer as SymPy symbols (cm^2 -> cm**2, km/h -> km/h), or None when one is a variable."""
    expr = sp.Integer(1)
    for i, part in enumerate(_UNIT_SEPARATOR.split(tail)):
        m = _UNIT_FACTOR.fullmatch(part)
        if not m or m.group(2) in variables:
            return None
        factor = sp.Symbol(_UNIT_OF[m.group(2)]) ** _unit_power(m.group(1), m.group(3))
        expr = expr / factor if i else expr * factor
    return expr

def _split_unit(text, variables):
    """(number, unit) for an answer that is a number and a unit from the list; (text, None) for any other."""
    t = text.strip() if isinstance(text, str) else ""
    if not t or len(t) > 2000:
        return text, None
    if t[0] in _CURRENCY_SIGNS:
        return t[1:], sp.Symbol(_UNIT_OF[t[0]])
    m = _UNIT_TAIL.search(t)
    if not m or not t[:m.start()].strip():
        return text, None
    unit = _unit_expr(m.group(1), variables or [])
    if unit is None:
        return text, None
    return t[:m.start()], unit

def _is_number(value):
    return isinstance(value, sp.Expr) and not value.free_symbols

def _parse_answer(text, variables):
    """An answer as (value, unit): "20 cm^2" -> (20, cm**2). With no unit from the list, or when what comes before
    it isn't a number, the whole answer is read as before: (value, None)."""
    local = _symbols(variables)
    number, unit = _split_unit(text, variables)
    if unit is not None:
        try:
            value = _parse(number, local)
            if _is_number(value):
                return value, unit
        except Exception:
            pass
    return _parse(text, local), None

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
    ns = _AutoSymbols(_NS)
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

def om_check(kind, check, stated, variables, rel, abs_):
    """Verify a generated item: does the independent computation equal the stated answer?"""
    try:
        computed = _eval_check(check, variables)
    except Exception as err:
        return {"ok": False, "reason": f"check didn't run: {type(err).__name__}: {err}"}
    try:
        expected, unit = _parse_answer(stated, variables)
    except Exception as err:
        return {"ok": False, "reason": f"stated answer doesn't parse: {err}"}
    # A unit is compared only when the check says which it expects (20 cm is not 20*cm**2); else the number alone.
    in_units = _in_units(computed, variables) if unit is not None else None
    if in_units is not None:
        expected, computed = expected * unit, in_units
    try:
        if in_units is None and kind == "numeric" and (getattr(expected, "free_symbols", None) or getattr(computed, "free_symbols", None)):
            return {"ok": False, "reason": "numeric answer contains variables"}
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

def om_grade(kind, response, expected, variables, rel, abs_):
    """Grade a learner's answer against the verified answer."""
    response = _answer_side(response, expected)
    unreadable = "I couldn't read that answer. Use ^ for powers, * for multiplication, sqrt(), pi."
    # An expected answer with a unit (20 cm^2) takes one with or without it; the unit counts when both give one.
    want, want_unit = _parse_answer(expected, variables)
    try:
        if want_unit is None:
            got, got_unit = _parse(response, _symbols(variables)), None
        else:
            got, got_unit = _parse_answer(response, variables)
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
    if want_unit is not None and got_unit is not None:
        got, want = got * got_unit, want * want_unit
    try:
        ok = _equal(got, want, rel, abs_)
    except Exception:
        ok = False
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

`;

const SANDBOX = String.raw`
# --- sandbox: no route from Python back into the host JavaScript environment ---
_BLOCKED = ("js", "pyodide_js", "pyodide.ffi", "pyodide.http", "pyodide.webloop", "micropip", "ctypes", "_pyodide_core")

class _Blocker:
    def find_spec(self, name, path=None, target=None):
        if name in _BLOCKED or any(name.startswith(b + ".") for b in _BLOCKED):
            raise ImportError(f"{name} is not available here")
        return None

for _name in list(sys.modules):
    if _name in _BLOCKED or any(_name.startswith(b + ".") for b in _BLOCKED):
        sys.modules[_name] = None
sys.meta_path.insert(0, _Blocker())
`;

export const PRELUDE = CORE + SCIENCE_PRELUDE + SANDBOX;
