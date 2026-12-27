"""
The checker's entry point. Everything here runs once, at build time, before the snapshot is taken: SymPy and the
checks are imported and one job of each kind is worked, so each job starts from a copy of memory that has them.
Then `run` is called once per job, in a fresh instance, with the job as JSON text: {"fn": "om_check", "args": [...]}.

The sandbox is the WebAssembly instance (no files but the read-only library folder, no network, no programs, no
environment). The import guard below only gives code that reaches for those a plain message.
"""
import json
import sys
import types

import wit


def _import_sympy():
    """SymPy reads the size of a C long through ctypes, which this Python doesn't have (wasm32: 4 bytes)."""
    stand_in = types.ModuleType("ctypes")
    stand_in.c_long = object()
    stand_in.sizeof = lambda _type: 4
    sys.modules["ctypes"] = stand_in
    try:
        import sympy  # noqa: F401
    finally:
        del sys.modules["ctypes"]


_import_sympy()

import checks  # noqa: E402
import science  # noqa: E402


def _warm_up():
    """Work of each kind once, so the modules SymPy imports only when first needed are in the snapshot, not read
    and compiled again by every job."""
    x = ["x"]
    checks.om_check("numeric", "integrate(x**2, (x, 0, 3))", "9", x, 1e-9, 1e-9)
    checks.om_check("expression", "diff(sin(x)*x, x)", "x cos(x) + sin(x)", x, 1e-9, 1e-9)
    checks.om_check("expression", "integrate(exp(x)*sin(x), x)", "exp(x)*(sin(x) - cos(x))/2", x, 1e-9, 1e-9)
    checks.om_check("numeric", "limit(sin(x)/x, x, 0)", "1", x, 1e-9, 1e-9)
    checks.om_check("expression", "solve(x**2 - 4, x)", "[-2, 2]", x, 1e-9, 1e-9)
    checks.om_check("expression", "series(exp(x), x, 0, 3).removeO()", "1 + x + x^2/2", x, 1e-9, 1e-9)
    checks.om_check("expression", "Matrix([[1, 2], [3, 4]]).inv()", "[[-2, 1], [3/2, -1/2]]", [], 1e-9, 1e-9)
    checks.om_check("numeric", "summation(1/2**k, (k, 0, oo))", "2", [], 1e-9, 1e-9)
    checks.om_check("numeric", "Rational(1, 2)*5*8", "20 cm^2", [], 1e-9, 1e-9)
    checks.om_check("numeric", "Prob(Normal('Z', 0, 1) > 1.96)", "0.025", [], 1e-2, 1e-3)
    checks.om_check("numeric", "2*(1 - cdf(StudentT('T', 10))(2.228))", "0.05", [], 1e-2, 1e-3)
    checks.om_grade("expression", "2x cos(x^2)", "2*x*cos(x**2)", x, 1e-9, 1e-9)
    checks.om_grade("numeric", "45°", "45°", [], 1e-9, 1e-9, "pi/4")
    checks.om_run_code("def add(a, b):\n    return a + b", "assert add(1, 2) == 3")
    science.om_check_quantity("sqrt(2*20*meter/(9.8*meter/second**2))", "2.02 s", 0.01)
    science.om_grade_quantity("25 °C", "298.15 K", 0.01)
    science.om_grade_balance(["H2", "O2"], ["H2O"], "2, 1, 2")


_warm_up()

_FUNCTIONS = {
    "om_check": checks.om_check,
    "om_grade": checks.om_grade,
    "om_run_code": checks.om_run_code,
    "om_python": checks.om_python,
    "om_check_quantity": science.om_check_quantity,
    "om_grade_quantity": science.om_grade_quantity,
    "om_balance": science.om_balance,
    "om_grade_balance": science.om_grade_balance,
}

# Not in this Python, or of no use without a way out (and Pyodide's bridge to JavaScript, which this Python never
# had); importing them says so plainly.
_NOT_HERE = ("ctypes", "_ctypes", "subprocess", "_posixsubprocess", "socket", "_socket", "ssl", "multiprocessing",
             "js", "pyodide", "pyodide_js", "micropip")


def _not_here(name):
    return name.split(".")[0] in _NOT_HERE


class _Blocker:
    def find_spec(self, name, path=None, target=None):
        if _not_here(name):
            raise ImportError(f"{name} is not available here")
        return None


for _name in [n for n in sys.modules if _not_here(n)]:
    del sys.modules[_name]
sys.meta_path.insert(0, _Blocker())


# Taken now, so code a job runs can't swap what writes its answer (the checker program reads the answer again too).
_loads = json.loads
_dumps = json.dumps
_UNWRITABLE = '{"error": "The answer couldn\'t be written."}'


def _answer(job):
    request = _loads(job)
    fn = _FUNCTIONS[request["fn"]]
    return _dumps({"value": fn(*request["args"])})


def _failure(err):
    try:
        return _dumps({"error": f"{type(err).__name__}: {err}"})
    except BaseException:
        return _UNWRITABLE


@wit.guest
class Checker(wit.WorldExports):
    def run(self, job: str) -> str:
        try:
            return _answer(job)
        except BaseException as err:
            return _failure(err)
