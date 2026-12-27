"""Runs the Python that is shown, for code.test.ts: what it gives back, the lines it goes through, and what it counts."""
import json, sys

class Whole(int):
    compared = 0
    def _by(name):
        plain = getattr(int, name)
        def compare(self, other):
            if isinstance(other, Whole): Whole.compared += 1
            return plain(self, other)
        return compare
    __lt__, __le__, __gt__, __ge__ = map(_by, ("__lt__", "__le__", "__gt__", "__ge__"))

class Kept(list):
    def __init__(self, given):
        super().__init__(given)
        self.writes, self.seen = 0, [list(self)]
    def __setitem__(self, at, value):
        self.writes += len(value) if isinstance(at, slice) else 1
        super().__setitem__(at, value)
        self.seen.append(list(self))

def run(case):
    names, lines, asked = {}, [], case["asked"]
    exec(compile(case["code"], "shown", "exec"), names)
    def trace(frame, event, _):
        if frame.f_code.co_filename != "shown": return None
        if event == "line": lines.append(frame.f_lineno - 1)
        return trace
    kind, seen, writes = asked["run"], None, None
    f = names.get(kind.replace("-", "_")) or names.get(kind + "_sort") or names.get("best_window")
    Whole.compared = 0
    sys.settrace(trace)
    if kind in ("merge", "quick"):
        a = Kept(map(Whole, asked["a"])); f(a, 0, len(a) - (kind == "quick")); out = a
    elif kind in ("insertion", "selection", "bubble"):
        a = Kept(map(Whole, asked["a"])); out = f(a)
    elif kind in ("counting", "radix"): out = f(asked["a"])
    elif "target" in asked: out = f(asked["a"], asked["target"])
    elif "a" in asked: out = f(asked["a"], asked["size"])
    elif "s" in asked: out = f(asked["s"])
    else:
        table = [[] for _ in range(asked["size"])] if kind == "hash-chaining" else Kept([None] * asked["size"])
        got = [names[o["does"]](table, o["key"]) for o in asked["operations"]]
        out = [each for each in got if each is not None]
        if kind == "hash-probing": seen = table.seen
        else: seen = [table]
    sys.settrace(None)
    if kind in ("merge", "quick", "insertion", "selection", "bubble"): seen, writes = a.seen, a.writes
    return {"result": " ".join(map(str, out)) if isinstance(out, (list, tuple)) else str(out), "lines": lines, "seen": seen, "writes": writes, "compared": Whole.compared}

print(json.dumps([run(case) for case in json.load(sys.stdin)]))
