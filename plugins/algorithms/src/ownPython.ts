/**
 * Runs the learner's function in the app's sandbox and writes down what it does: at each line that ran, what the names
 * then stand for. `own.ts` reads it. The code they typed is a file called "yours", so that nothing else is followed.
 */
const WHOLE = String.raw`
import ast, contextlib, copy, io, json, opcode, re, sys
from collections import deque

MOST_LINES, MOST_STEPS, ROOM = 100000, 400, 44000
SORTS = ("insertion", "selection", "bubble", "merge", "quick", "counting", "radix")
OPERATED = ("linked-list", "bst", "avl", "hash-chaining", "hash-probing", "queue", "heap")
class TooLong(BaseException): pass

class Node:
    """What a linked list or a tree is made of, given to the learner's code."""
    def __init__(self, key, next=None): self.key, self.next = key, next
class TreeNode:
    def __init__(self, key): self.key, self.left, self.right, self.height = key, None, None, 1
class Queue:
    def __init__(self, size): self.slots, self.head, self.count = [None] * size, 0, 0
TreeNode.__name__ = "Node"
def is_node(value): return hasattr(value, "key") and (hasattr(value, "next") or hasattr(value, "left") and hasattr(value, "right"))

def short(value, most=60):
    if is_node(value): return f"the node {short(value.key, 8)}"
    try:
        if isinstance(value, (list, tuple, set, dict, str, deque)) and len(value) > 60:
            return f"{type(value).__name__} of {len(value)}"
        text = f"a {type(value).__name__}" if type(value).__repr__ is object.__repr__ else repr(value)
        if type(value) in (list, deque): text = f"[{', '.join(map(short, value))}]"
        if type(value) is tuple: text = f"({', '.join(map(short, value))}{',' * (len(value) == 1)})"
        text = re.sub(r"<(?:\w+\.)*(\w+) object at 0x\w+>", r"a \1", text)
    except Exception:
        text = f"a {type(value).__name__}"
    return text if len(text) <= most else text[:most - 1] + "…"

def small(value): return value if type(value) is int and abs(value) < 10**6 else short(value, 8)

def cell(value):
    """What stands in a place of a list; ValueError for what doesn't fit in one."""
    if value is None: return None
    if isinstance(value, bool): return "T" if value else "F"
    if isinstance(value, (int, float)):
        if value in (float("inf"), float("-inf")): return "∞" if value > 0 else "-∞"
        if abs(value) < 10**6: return value if isinstance(value, int) else str(round(value, 2) or value and float(f"{value:.1g}"))
    if isinstance(value, str) and len(value) <= 7: return value or '""'
    raise ValueError

def shown(value, is_word):
    if isinstance(value, bool): return str(value)
    if isinstance(value, int) and abs(value) < 10**15: return value
    try:
        if is_word and isinstance(value, str) and 0 < len(value) <= 24: return {"row": list(value)}
        if isinstance(value, (list, deque)) and len(value) <= 24:
            if value and len(value) <= 11 and all(isinstance(each, list) and len(each) <= 13 for each in value):
                return {"grid": [[cell(one) for one in each] for each in value]}
            return {"row": [cell(each) for each in value]}
        if isinstance(value, dict) and len(value) <= 12: return {"dict": [[cell(key), cell(each)] for key, each in value.items()]}
        if isinstance(value, (set, frozenset)) and len(value) <= 12: return {"set": sorted((cell(each) for each in value), key=str)}
    except ValueError: pass
    return short(value)

def places(tree):
    """Where the code looks in a list by a name, as a[i] or a[i - 1]: by line, the list, the name and what is added."""
    found = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Subscript) or not isinstance(node.value, ast.Name): continue
        at, more = node.slice, 0
        if isinstance(at, ast.BinOp) and isinstance(at.op, (ast.Add, ast.Sub)) and isinstance(at.right, ast.Constant) and isinstance(at.right.value, int):
            at, more = at.left, at.right.value if isinstance(at.op, ast.Add) else -at.right.value
        if isinstance(at, ast.Name): found.setdefault(node.lineno, []).append([node.value.id, at.id, more])
    return found

def conditions(tree):
    """The lines that hold a whole condition, with the first and last line of what is done when it is true."""
    return {node.lineno: [node.body[0].lineno, node.body[-1].end_lineno] for node in ast.walk(tree)
            if isinstance(node, (ast.If, ast.While)) and node.lineno == node.test.end_lineno < node.body[0].lineno}

class Watch:
    """Follows a call: counts its lines, and writes down its steps when asked to."""
    def __init__(self, words=None, imported=()):
        self.imported = imported
        self.words, self.is_on = words, words is not None
        self.lines, self.room, self.is_cut = 0, ROOM, False
        self.steps, self.frames, self.ids, self.sent = [], [], {}, {}
        self.line, self.is_unwinding = None, False
        # Generators that have begun, by their frame.
        self.begun = {}
        # Of nodes: each with its number, kept so that no other takes its place; and those the figure itself holds.
        self.nodes, self.held, self.net, self.doing = {}, None, None, None

    def number(self, node):
        if id(node) not in self.nodes: self.nodes[id(node)] = (len(self.nodes), node)
        return self.nodes[id(node)][0]

    def linked(self, frame, given):
        """Every node that a name leads to, with what it links to."""
        if isinstance(self.held, list): return [[i, small(each), [], None] for i, each in enumerate(self.held[:24])]
        left, seen = [self.held, given], {}
        while frame:
            if frame.f_code.co_filename == "yours": left += frame.f_locals.values()
            frame = frame.f_back
        while left and len(seen) < 24:
            node = left.pop(0)
            if not is_node(node) or id(node) in seen: continue
            links = [getattr(node, name) for name in (("next",) if hasattr(node, "next") else ("left", "right"))]
            # A link to something else is told in words.
            tall = getattr(node, "height", None)
            seen[id(node)] = [self.number(node), small(node.key), [self.number(each) if is_node(each) else None if each is None else short(each, 8) for each in links], None if tall is None or callable(tall) else small(tall)]
            left += links
        return sorted(seen.values(), key=lambda each: each[0])

    def settle(self, frame, note=None, given=None):
        """The line before has run: this is what it left."""
        if self.line is None or not self.is_on: return
        key = id(frame)
        if key not in self.ids:
            depth, up = 1, frame.f_back
            while up:
                depth += up.f_code.co_filename == "yours" and up.f_code.co_name[0] != "<"
                up = up.f_back
            self.ids[key], self.sent[key] = len(self.frames), {}
            self.frames.append([frame.f_code.co_name, depth, self.doing])
        have, sent, news = frame.f_locals, self.sent[key], {}
        have = {**{name: value for name, value in frame.f_globals.items() if name[:2] != "__" and name not in self.imported}, **have}
        all_there = {}
        for name, value in have.items():
            if type(value) is Queue: all_there.update({f"{name}.{each}": one for each, one in vars(value).items()})
            else: all_there[name] = value
        have = all_there
        for name, value in have.items():
            if callable(value) or type(value).__name__ == "module": continue
            now = {"node": self.number(value)} if is_node(value) else shown(value, name in self.words)
            text = json.dumps(now)
            if sent.get(name) != text: sent[name], news[name] = text, now
        for name in [name for name in sent if name not in have]:
            del sent[name]
            news[name] = None
        step = [self.line, self.ids[key], news] + ([note] if note else [])
        net = self.linked(frame, given)
        if net != self.net: step, self.net = step[:3] + [note, net], net
        self.room -= len(json.dumps(step))
        if self.room < 0 or len(self.steps) >= MOST_STEPS: self.is_on, self.is_cut = False, True
        else: self.steps.append(step)

    def __call__(self, frame, event, value):
        code = frame.f_code
        if code.co_filename != "yours" or code.co_name[0] == "<" and code.co_name != "<module>": return None
        if event == "line":
            self.lines += 1
            if self.lines > MOST_LINES: raise TooLong
            self.settle(frame)
            self.line, self.is_unwinding = frame.f_lineno, False
        elif event == "call":
            # Called by the figure, not by the code.
            if not frame.f_back or frame.f_back.f_code.co_filename != "yours": self.line = code.co_firstlineno
            if id(frame) in self.begun: self.settle(frame, ["on"])
            else: self.settle(frame, ["call", *code.co_varnames[:code.co_argcount + code.co_kwonlyargcount + bool(code.co_flags & 4) + bool(code.co_flags & 8)]])
            if code.co_flags & 32: self.begun[id(frame)] = frame
            self.line = None
        elif event == "exception" and not self.is_unwinding:
            # A generator that is left before its end is no error.
            self.settle(frame, None if value[0] is GeneratorExit else ["error", f"{value[0].__name__}: {value[1]}"[:200]])
            self.line, self.is_unwinding = None, True
        elif event == "return":
            # An error leaves a function too: then the last thing it did wasn't to give something back.
            did = opcode.opname[code.co_code[frame.f_lasti]]
            self.is_unwinding = not did.startswith(("RETURN", "YIELD"))
            self.settle(frame, None if self.is_unwinding else ["yield" if did.startswith("YIELD") else "return", short(value)], value)
            up = frame.f_back
            if not did.startswith("YIELD"): self.ids.pop(id(frame), None)
            self.line = up.f_lineno if not self.is_unwinding and up and up.f_code.co_filename == "yours" else None
        return self

    def call(self, act):
        """How it ends, with what it gives back or what went wrong, and at which line."""
        sys.settrace(self)
        try: value = act()
        except TooLong as error: end = {"end": "long", "at": getattr(error, "at", None)}
        except BaseException as error:
            sys.settrace(None)
            line, at = None, error.__traceback__
            while at:
                if at.tb_frame.f_code.co_filename == "yours": line = at.tb_lineno
                at = at.tb_next
            said = str(error)
            end = {"end": "error", "error": (type(error).__name__ + (f": {said}" if said else ""))[:200], "line": line, "at": getattr(error, "at", None)}
        else: end = {"end": "done", "value": value}
        finally: sys.settrace(None)
        return end

def distances(graph, start):
    far, queue = {start: 0}, [start]
    for node in queue:
        for near in graph[node]:
            if near not in far: far[near] = far[node] + 1; queue.append(near)
    return far

def is_depth_first(graph, start, got):
    seen, way = {start}, [start]
    for node in got[1:]:
        while way and all(near in seen for near in graph[way[-1]]): way.pop()
        if not way or node in seen or node not in graph[way[-1]]: return False
        seen.add(node); way.append(node)
    return got[:1] == [start] and all(near in seen for node in seen for near in graph[node])

def reached(far): return {node: n for node, n in far.items() if n not in (None, float("inf"))}

def is_right(kind, args, got, want):
    if kind in SORTS: return list(got) == sorted(args[0])
    if isinstance(want, bool) or isinstance(got, bool): return got is want
    if kind == "binary-search": return got == want if want == -1 else 0 <= got < len(args[0]) and args[0][got] == args[1]
    if kind == "pair-sum": return got is None if want is None else len(got) == 2 and got[0] != got[1] and min(got) >= 0 and args[0][got[0]] + args[0][got[1]] == args[1]
    if kind == "coins" and want == float("inf"): return got in (None, -1, want)
    if kind == "lcs":
        def within(word): left = iter(word); return all(letter in left for letter in got)
        return isinstance(got, str) and len(got) == len(want) and within(args[0]) and within(args[1])
    if kind == "bfs":
        far = distances(*args)
        return not isinstance(got, str) and sorted(got) == sorted(far) and all(far[a] <= far[b] for a, b in zip(got, got[1:]))
    if kind == "dfs": return not isinstance(got, str) and is_depth_first(*args, list(got))
    if kind in ("dijkstra", "bellman-ford") and want is not None: return reached(got) == want
    if kind == "subsets": return sorted("".join(sorted(each)) for each in got) == sorted("".join(sorted(each)) for each in want)
    if kind == "permutations": return sorted("".join(each) for each in got) == sorted(want)
    if kind == "queens" and want is not None: return len(got) == args[0] and all(0 <= c < args[0] for c in got) and all(got[i] != got[j] and abs(got[i] - got[j]) != j - i for j in range(len(got)) for i in range(j))
    return got == want

class Wrong(Exception):
    def __init__(self, gave, should, verb="gives"): self.told = {"gave": gave, "should": should, "verb": verb}

def keys_of(root):
    """A list from its head, or a tree from its left; ValueError when it goes round in a circle."""
    out, way, node, seen, last = [], [], root, set(), None
    while node is not None or way:
        if node is not None:
            if not is_node(node): raise Wrong(f"a link from {short(last)} to {short(node)}", "only links to nodes or to None", "leaves")
            if id(node) in seen: raise ValueError
            seen.add(id(node))
            if hasattr(node, "next"): out.append(node.key); last, node = node.key, node.next
            else: way.append(node); last, node = node.key, node.left
        else: node = way.pop(); out.append(node.key); last, node = node.key, node.right
    return out

def height(node):
    """Of a tree that is balanced; or else Wrong."""
    if node is None: return 0
    left, right = height(node.left), height(node.right)
    if abs(left - right) > 1: raise Wrong(f"{left} levels on the left of {node.key} and {right} on its right", "sides that differ by 1 at most", "leaves")
    return 1 + max(left, right)

def operate(kind, names, size, operations, watch):
    """Does the operations one after another, each held to what a plain list of what is in there says."""
    is_linked = kind in ("linked-list", "bst", "avl")
    held = None if is_linked else Queue(size) if kind == "queue" else [] if kind == "heap" else [[] for _ in range(size)] if kind == "hash-chaining" else [None] * size
    if kind == "heap": watch.held = held
    there = []
    def do(does, *key):
        nonlocal held
        gave = names[does](held, *key)
        if does == "pop":
            want = None if not there else there.pop(there.index(min(there)) if kind == "heap" else 0)
            if gave != want or isinstance(gave, bool): raise Wrong(short(gave), short(want))
        elif does == "get":
            if gave is not (key[0] in there): raise Wrong(short(gave), str(key[0] in there))
        else:
            if does == "delete":
                if key[0] in there: there.remove(key[0])
            elif kind == "linked-list": there.insert(0, key[0])
            elif kind in ("queue", "heap") or key[0] not in there:
                if not size or len(there) < size or kind == "hash-chaining": there.append(key[0])
            if is_linked: held = watch.held = gave
        if is_linked and does != "get":
            want = there if kind == "linked-list" else sorted(there)
            if not is_node(held) and (held is not None or want): raise Wrong(short(held), "the first node" if kind == "linked-list" else "the node at the top")
            try: keys = keys_of(held)
            except ValueError: raise Wrong("links that go round in a circle", " ".join(map(str, want)) or "nothing", "leaves")
            if keys != want: raise Wrong(" ".join(map(str, keys)) or "nothing", " ".join(map(str, want)) or "nothing", "leaves")
            if kind == "avl": height(held)
        if kind == "queue" and len(held.slots) != size: raise Wrong(f"{len(held.slots)} slots", str(size), "leaves")
        if kind == "heap" and there and held[:1] != [min(there)]: raise Wrong(f"{short(held[0]) if held else 'nothing'} at heap[0]", str(min(there)), "leaves")
        if kind == "hash-chaining":
            for each in there:
                chain = held[each % len(held)] if held else None
                if not hasattr(chain, "__contains__") or each not in chain: raise Wrong(f"table[{each % (len(held) or 1)}] as {short(chain)}", f"{each} in it", "leaves")
        if kind == "hash-probing":
            if len(held) != size: raise Wrong(f"{len(held)} places", str(size), "leaves")
            if does == "put" and key[0] in there:
                if key[0] not in held: raise Wrong(f"table as {short(held)}", f"{key[0]} in it", "leaves")
                home = key[0] % size
                if None in [held[(home + i) % size] for i in range((held.index(key[0]) - home) % size)]: raise Wrong(f"{key[0]} in table[{held.index(key[0])}]", f"it in the first place that is free from table[{home}] on", "leaves")
    at = None
    try:
        for i, operation in enumerate(operations):
            at, watch.doing = " ".join(map(str, operation)), i
            do(*operation)
        # What is in there at the end, which no operation may have shown.
        watch.is_on = False
        if kind in ("queue", "heap"):
            while there: at = "a pop after that"; do("pop")
        elif not is_linked:
            for key in sorted({key for _, key in operations}): at = f"get {key} after that"; do("get", key)
    except Wrong as wrong: return {**wrong.told, "at": at, "right": False}
    except BaseException as error:
        error.at = at
        raise
    return {"right": True, "gave": "", "should": ""}

def run(given):
    kind, name, code, known, cases = given["kind"], given["name"], given["code"], given["known"], given["cases"]
    try:
        tree = ast.parse(code, "yours")
        compiled = compile(tree, "yours", "exec")
    except SyntaxError as error: return {"end": "syntax", "error": f"{type(error).__name__}: {error.msg}", "line": error.lineno}
    except Exception as error: return {"end": "syntax", "error": f"{type(error).__name__}: {error}"[:200], "line": None}
    # Going round without an end is told in words, long before there is no room for it.
    sys.setrecursionlimit(220)
    if kind == "dijkstra": cases = [[{node: [tuple(each) for each in near] for node, near in graph.items()}, start] for graph, start in cases]
    if kind == "bellman-ford": cases = [[nodes, [tuple(each) for each in edges], start] for nodes, edges, start in cases]
    shown_code, printed = {}, io.StringIO()
    asked = given["functions"]
    if kind not in SORTS + OPERATED: exec(known, shown_code)
    looks = places(tree)
    with contextlib.redirect_stdout(printed):
        def begin():
            """The learner's names as they are at first: what one run keeps is not there for the next."""
            names = {"__name__": "yours", "Node": TreeNode if kind in ("bst", "avl") else Node}
            return names, Watch().call(lambda: exec(compiled, names))
        names, end = begin()
        if end["end"] != "done": return {**end, "printed": printed.getvalue()[:1500]}
        for each in asked:
            if not callable(names.get(each)): return {"end": "missing", "error": each}
        f = names[name]
        words = {each[0] for all_there in looks.values() for each in all_there}
        # In a graph a word is a node.
        graph = kind in ("bfs", "dfs", "dijkstra", "bellman-ford")
        words.update(f.__code__.co_varnames[:f.__code__.co_argcount] if hasattr(f, "__code__") else [])
        def judged(names, args, watch):
            if kind in OPERATED:
                end = watch.call(lambda: operate(kind, names, *args, watch))
                return {**end, "right": False} if end["end"] != "done" else {"end": "done", **end["value"]}
            own = copy.deepcopy(args)
            if kind == "reverse-list":
                head = None
                for key in reversed(args[0]): head = Node(key, head)
                watch.held, node = head, head
                while node: watch.number(node); node = node.next
                own = [head]
            def act():
                got = names[name](*own)
                return list(got) if hasattr(got, "__next__") else got
            end = watch.call(act)
            want = sorted(args[0]) if kind in SORTS else args[0][::-1] if kind == "reverse-list" else shown_code[name](*copy.deepcopy(args), *([[]] if kind == "dfs" else []))
            if kind in ("dijkstra", "bellman-ford") and want is not None: want = reached(want)
            end["should"] = "None" if want == float("inf") else short(want, 160)
            if end["end"] != "done": return {**end, "right": False}
            got = end.pop("value")
            if kind == "reverse-list" and got is not None:
                if not is_node(got): return {**end, "right": False, "gave": short(got, 160), "should": "the node that is first then"}
                try: got = keys_of(got)
                except Wrong as wrong: return {**end, **wrong.told, "right": False}
                except ValueError: return {**end, "right": False, "gave": "links that go round in a circle"}
            # A sort may put its list in order where it is, and give nothing back.
            is_there = kind in SORTS and got is None
            try: right = bool(is_right(kind, args, own[0] if is_there else got, want))
            except Exception: right = False
            if is_there and (right or own[0] != args[0]): return {**end, "right": right, "verb": "leaves", "gave": short(own[0], 160)}
            return {**end, "right": right, "gave": short(got, 160)}
        watch = Watch(() if graph else words, {(each.asname or each.name).split(".")[0] for node in ast.walk(tree) if isinstance(node, (ast.Import, ast.ImportFrom)) for each in node.names})
        first = judged(names, cases[0], watch)
        printed_first = printed.getvalue()[:1500]
        others = None
        if first["right"]:
            others = {"tried": len(cases) - 1}
            for i, args in enumerate(cases[1:], 1):
                each = judged(begin()[0], args, Watch())
                if not each["right"]:
                    others["bad"] = {"case": i, **each}
                    break
    told = {**first, "others": others, "printed": printed_first, "steps": watch.steps, "frames": watch.frames, "isCut": watch.is_cut, "looks": looks, "conditions": conditions(tree)}
    # Half of a character can't be sent.
    return json.loads(json.dumps(told, ensure_ascii=False).encode("utf-8", "replace"))
`;
/** Without its remarks, and thinly indented: the app runs so many characters, and those are for the learner's code. */
export const HARNESS = WHOLE.replace(/^ *(#.*|""".*""")\n/gm, "").replace(/^(?: {4})+/gm, (indent) => " ".repeat(indent.length / 4));
