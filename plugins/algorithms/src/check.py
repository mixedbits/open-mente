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
    def append(self, value):
        super().append(value)
        self.seen.append(list(self))
    def pop(self):
        value = super().pop()
        self.seen.append(list(self))
        return value

def chain(node): return [node.key, *chain(node.next)] if node else []
def tree(node): return [node.key, tree(node.left), tree(node.right), getattr(node, "height", None)] if node else None

def run(case):
    names, lines, asked = {}, [], case["asked"]
    exec(compile(case["code"], "shown", "exec"), names)
    def trace(frame, event, _):
        if frame.f_code.co_filename != "shown": return None
        if event == "line":
            lines.append(frame.f_lineno - 1)
            if "nodes" in asked: states.append(state(frame))
            if kind in tables: states.append(table(frame.f_locals))
            if kind in recursive: states.append(calls(frame))
        return trace
    def state(frame):
        have = frame.f_locals
        if kind == "bfs": return [list(have.get("queue", [])), list(have.get("order", []))]
        if kind != "dfs": return ["∞" if n == float("inf") else str(n) for n in have.get("dist", {}).values()]
        calls = []
        while frame.f_code.co_name == "dfs":
            calls.insert(0, frame.f_locals["node"])
            frame = frame.f_back
        return [calls, list(have["order"])]
    tables = ("coins", "rods", "lis", "lcs", "subset-sum")
    def table(have):
        if kind == "lcs": return [[list(row) for row in have.get("table", [])], have.get("out", "")]
        if kind != "subset-sum": return ["∞" if n == float("inf") else n for n in have.get("best", [])]
        can, now = have.get("can", []), have.get("now")
        return [["FT"[cell] for cell in row] for row in (can if now is None or now is can[-1] or have["above"] is not can[-1] else [*can, now])]
    recursive = ("fib", "fib-memo", "subsets", "permutations", "queens")
    def calls(frame):
        have = frame.f_locals
        if kind == "queens": return list(have["columns"]) if "columns" in have else None
        if kind in ("subsets", "permutations"): return [list(have.get("path", [])), [each or '""' for each in have.get("out", [])]]
        memo, open = have.get("memo", {}), []
        while frame.f_code.co_name == "fib":
            open.insert(0, frame.f_locals["n"])
            frame = frame.f_back
        return [open, [value for _, value in sorted(memo.items())]]
    states = []
    kind, seen, writes, after = asked["run"], None, None, None
    f = names.get(kind.replace("-", "_")) or names.get(kind + "_sort") or names.get("best_window") or names.get("matched") or names.get("fib")
    Whole.compared = 0
    sys.settrace(trace)
    if "nodes" in asked:
        arcs = [(a, b, w) for e in asked["edges"] for a, b, w in [(e["from"], e["to"], e["weight"]), (e["to"], e["from"], e["weight"])][:1 if e["isOneWay"] else 2]]
        nodes = asked["nodes"]
        if kind == "bellman-ford": out = f(nodes, arcs, asked["start"])
        else:
            graph = {n: sorted(((b, w) for a, b, w in arcs if a == n), key=lambda each: nodes.index(each[0])) for n in nodes}
            if kind != "dijkstra": graph = {n: [b for b, _ in near] for n, near in graph.items()}
            out = f(graph, asked["start"], *([[]] if kind == "dfs" else []))
        if isinstance(out, dict): out = ", ".join(f"{n} {d}" for n, d in out.items())
        seen = states
    elif kind in recursive:
        out = [each or '""' for each in f(asked["s"])] if "s" in asked else f(asked["n"], *([{}] if kind == "fib-memo" else []))
        seen = states
    elif kind in tables:
        out = f(asked["s"], asked["t"]) if kind == "lcs" else f(asked["a"], asked["target"]) if "target" in asked else f(asked["a"])
        seen = states
    elif kind in ("linked-list", "bst", "avl"):
        root, out, after = None, [], []
        for o in asked["operations"]:
            back = names[o["does"]](root, o["key"])
            if o["does"] == "get": out.append(back)
            else: root = back
            sys.settrace(None)
            after.append(chain(root) if kind == "linked-list" else tree(root))
            sys.settrace(trace)
    elif kind in ("queue", "heap"):
        held = names["Queue"](asked["size"]) if kind == "queue" else Kept([])
        if kind == "queue": held.slots = Kept(held.slots)
        out = []
        for o in asked["operations"]:
            if o["does"] == "pop": out.append(names["pop"](held))
            else: names["put"](held, Whole(o["key"]))
        seen = held.slots.seen if kind == "queue" else held.seen
    elif kind == "reverse-list":
        head = None
        for key in reversed(asked["a"]): head = names["Node"](key, head)
        out = chain(names["reverse"](head))
    elif kind in ("merge", "quick"):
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
    return {"result": " ".join(map(str, out)) if isinstance(out, (list, tuple)) else str(out), "lines": lines, "seen": seen, "writes": writes, "after": after, "compared": Whole.compared}

print(json.dumps([run(case) for case in json.load(sys.stdin)]))
