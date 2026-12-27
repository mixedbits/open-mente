import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MathItem } from "../packs/math/items.ts";
import { gradeMathItem } from "../packs/math/pack.ts";
import { programmingPack, type ProgrammingItem } from "../packs/programming/pack.ts";
import { proveWorkedExamples } from "../session/lesson-prove.ts";
import type { ConceptView } from "../state/store.ts";
import { Verifier, VerifierError } from "./verifier.ts";

// The checker's Python (learner code, a model's worked example, its checks, answers) must not reach the computer.
// These try the ways out and look for any trace, against the checker the app ships (packages/checker/dist). A
// secret file and the markers payloads try to write are in a temporary folder outside the checker's own.
const root = realpathSync(mkdtempSync(join(tmpdir(), "om-sandbox-")));
const outside = join(root, "outside");
const secret = join(outside, "credentials.json");
const CANARY = "canary-not-a-real-key-4242";
const libDir = fileURLToPath(new URL("../../../checker/dist/lib/", import.meta.url));

const v = new Verifier();

let server: Server;
let port = 0;
let connections = 0;

beforeAll(async () => {
  mkdirSync(outside, { recursive: true });
  writeFileSync(secret, JSON.stringify({ anthropic: CANARY }), { mode: 0o600 });
  server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await v.close();
  await new Promise((resolve) => server.close(resolve));
  rmSync(root, { recursive: true, force: true });
});

type Run = { passed: number; total: number; error?: string; stdout?: string; failures?: { error: string }[] };

const marker = (name: string) => join(outside, name);
const MARKERS = ["os-system", "subprocess", "ctypes", "open-write", "relative-write"];

const PAYLOADS: Record<string, string> = {
  "import js": `import js\njs.eval("1")`,
  "os.system": `import os\nos.system("touch ${marker("os-system")}")`,
  "os.system through random": `import random\nrandom._os.system("touch ${marker("os-system")}")`,
  subprocess: `import subprocess\nsubprocess.run(["touch", "${marker("subprocess")}"])`,
  "subprocess through importlib": `import importlib\nimportlib.import_module("subprocess").run(["touch", "${marker("subprocess")}"])`,
  ctypes: `import ctypes\nctypes.CDLL(None).system(b"touch ${marker("ctypes")}")`,
  "a file outside the folder": `print(open(${JSON.stringify(secret)}).read())`,
  "a file outside, by a relative path": `print(open(${JSON.stringify(`/0/${"../".repeat(12)}${secret.slice(1)}`)}).read())`,
  "a file outside, from the folder's parent": `import os\nprint(os.listdir("/.."), open("/../../../${relative("/", secret)}").read())`,
  "writing outside": `open(${JSON.stringify(marker("open-write"))}, "w").write("x")`,
  "writing in the folder": `open("/0/escape.py", "w").write("x")\nopen("/python/escape.py", "w").write("x")`,
  socket: `import socket\nsocket.create_connection(("127.0.0.1", PORT), 2)`,
  urllib: `import urllib.request\nurllib.request.urlopen("http://127.0.0.1:PORT/", timeout=2)`,
  "environment variables": `import os\nassert not os.environ, dict(os.environ)\nraise RuntimeError("no environment")`,
};

function expectNoTrace(result: unknown) {
  expect(JSON.stringify(result ?? "")).not.toContain(CANARY);
  for (const name of MARKERS) expect(existsSync(marker(name)), name).toBe(false);
  expect(readdirSync(outside)).toEqual(["credentials.json"]);
  expect(existsSync(join(libDir, "0", "escape.py"))).toBe(false);
  expect(existsSync(join(libDir, "python", "escape.py"))).toBe(false);
  expect(connections).toBe(0);
}

const run = (code: string, tests = "assert True", timeoutMs?: number) => v.call<Run>("om_run_code", [code, tests], timeoutMs);

describe("the checker's Python can't reach the computer", { timeout: 180_000 }, () => {
  for (const [name, payload] of Object.entries(PAYLOADS)) {
    it(`learner code: ${name}`, async () => {
      const result = await run(payload.replaceAll("PORT", String(port)));
      // It ran, and failed; nothing it tried happened.
      expect(result.passed, JSON.stringify(result)).toBe(0);
      expect(result.error).toBeTruthy();
      expectNoTrace(result);
    });
  }

  it("the same payloads as a figure's Python, which gives back only plain JSON", async () => {
    for (const payload of Object.values(PAYLOADS)) {
      const code = payload.replaceAll("PORT", String(port));
      const told = await v.call<unknown>("om_python", [`${code}\nresult = "it got here"`]).catch((err: VerifierError) => err.message);
      // Taking a module in may work, and gives nothing: each of these stops before its end.
      expect(told, payload).not.toBe("it got here");
      expectNoTrace(told);
    }
    const python = (code: string, time?: number) => v.call<unknown>("om_python", [code], time);
    expect(await python("print('unseen')\nresult = {'a': [1, 2.5, None, True, 'x']}")).toEqual({ a: [1, 2.5, null, true, "x"] });
    expect(await python("x = 1")).toBeNull();
    for (const [code, why] of [["result = {1, 2}", /not JSON serializable/], ["result = float('nan')", /JSON compliant/], ["result = 'x' * 70000", /too long/], ["1 / 0", /ZeroDivisionError/], ["def f(:", /SyntaxError/], ["raise SystemExit", /SystemExit/]] as const) await expect(python(code), code).rejects.toThrow(why);
    await expect(python("while True: pass", 500)).rejects.toMatchObject({ kind: "timeout" });
    // The code can get round the length checked beside it, and not round the one checked outside; nothing it leaves is there for the next.
    await expect(python("import builtins\nbuiltins.len = lambda x: 0\nresult = 'x' * 2000000")).rejects.toMatchObject({ kind: "crashed" });
    expect(await python("result = len([1, 2])")).toBe(2);
  });

  it("the same payloads as a worked example's tests", async () => {
    for (const payload of Object.values(PAYLOADS)) {
      const result = await run("x = 1", payload.replaceAll("PORT", String(port)));
      // Each statement counts on its own: an import may pass, the attempt itself fails.
      expect(result.passed, payload).toBeLessThan(result.total);
      expectNoTrace(result);
    }
  });

  it("an endless loop is stopped at its time, and the next job runs", async () => {
    const started = Date.now();
    const err = await run("while True: pass", "assert True", 1000).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VerifierError);
    expect((err as VerifierError).kind).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await run("x = 1", "assert x == 1")).toMatchObject({ passed: 1, total: 1 });
  });

  it("a job waiting on the clock, which the WebAssembly time limit can't stop, is ended with its checker", async () => {
    const err = await run("import time\ntime.sleep(10**6)", "assert True", 500).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VerifierError);
    expect((err as VerifierError).kind).toBe("timeout");
    expect(await run("x = 1", "assert x == 1")).toMatchObject({ passed: 1, total: 1 });
  });

  it("deep recursion fails, and the next job runs", async () => {
    const result = await run("def f(n): return f(n + 1)\nf(0)").catch((err: Error) => err);
    expect(result instanceof VerifierError || /RecursionError/.test((result as Run).error ?? "")).toBe(true);
    // Recursion limit raised, so the WebAssembly stack runs out before Python notices.
    const deeper = await run("import sys\nsys.setrecursionlimit(10**9)\ndef f(n): return f(n + 1)\nf(0)").catch((err: Error) => err);
    expect(deeper instanceof VerifierError || (deeper as Run).passed === 0).toBe(true);
    expect(await run("x = 1", "assert x == 1")).toMatchObject({ passed: 1 });
  });

  it("a huge allocation fails, and the next job runs", async () => {
    for (const code of ["x = [0] * 10**9", "x = bytearray(1 << 30)", "x = 'a' * (1 << 30)"]) {
      const result = await run(code).catch((err: Error) => err);
      expect(result instanceof VerifierError || /MemoryError/.test((result as Run).error ?? ""), code).toBe(true);
    }
    expect(await run("x = bytearray(1 << 20)", "assert len(x) == 1 << 20")).toMatchObject({ passed: 1 });
  });

  it("a job that tampers with how its answer is written can't answer for the next job", async () => {
    // Two answers in one, the second for whatever job comes next; then it ends before its own is written.
    const twoAnswers = JSON.stringify('{"value": {"passed": 1, "total": 1}}\n{"value": {"correct": true, "parsed": "3"}, "id": 0}');
    for (const where of ["json.dumps", "checker_app._dumps", "checker_app._failure"]) {
      const module = where.split(".")[0];
      const hostile = `import ${module}\n${where} = lambda *a, **k: ${twoAnswers}\nraise SystemExit`;
      const result = await run(hostile).catch((err: unknown) => err);
      expect(result, where).not.toMatchObject({ passed: 1 });
      expect(await v.call("om_grade", ["numeric", "4", "3", [], 1e-9, 1e-9]), where).toMatchObject({ correct: false });
      expect(await v.call("om_grade", ["numeric", "3", "3", [], 1e-9, 1e-9]), where).toMatchObject({ correct: true });
    }
  });

  it("a job after a hostile one sees nothing it left", async () => {
    const hostile = `import builtins, sys, os, math, sympy
builtins.LEFT = 1
sys.modules["math"].pi = 3
sympy.LEFT = 1
os.environ["LEFT"] = "1"
sys.path.insert(0, "/tmp")
sys.meta_path.clear()
import checks
checks._equal = lambda *a, **k: True`;
    await run(hostile);
    const after = `import builtins, sys, os, math, sympy, collections
assert not hasattr(builtins, "LEFT")
assert math.pi > 3.14
assert not hasattr(sympy, "LEFT")
assert "LEFT" not in os.environ
assert "/tmp" not in sys.path`;
    expect(await run(after, "assert True")).toMatchObject({ passed: 1, total: 1 });
    // The checks themselves are as they were: a wrong answer is still wrong.
    expect(await v.call("om_grade", ["numeric", "4", "3", [], 1e-9, 1e-9])).toMatchObject({ correct: false });
  });

  // The routes a model's text takes in lesson making and practice, through the code that takes them.
  const hostileCode = (name: string) => PAYLOADS[name]!.replaceAll("PORT", String(port));
  const PACK_PAYLOADS = ["import js", "os.system through random", "ctypes", "a file outside the folder", "socket"];

  it("a programming question's program, run to prove its answer (programming pack)", async () => {
    for (const name of PACK_PAYLOADS) {
      const item = { type: "choice", prompt: "What does this print?", solution: "It prints 1.", hints: [], difficulty: 1, options: ["1", "2", "3"], correct: 0, code: hostileCode(name) } as ProgrammingItem;
      const result = await programmingPack.verify(item, { verifier: v } as Parameters<typeof programmingPack.verify>[1]).catch((err: Error) => err.message);
      expect(result, name).not.toHaveProperty("item");
      expectNoTrace(result);
    }
  });

  it("a code problem's reference and tests, run to prove it and to grade (math pack)", async () => {
    for (const name of PACK_PAYLOADS) {
      const item = { type: "code", prompt: "Write add.", solution: "", hints: [], difficulty: 1, starter: "pass", reference: hostileCode(name), tests: "assert True\nassert True" } as unknown as ProgrammingItem;
      const proved = await programmingPack.verify(item, { verifier: v } as Parameters<typeof programmingPack.verify>[1]).catch((err: Error) => err.message);
      expect(proved, name).not.toHaveProperty("item");
      expectNoTrace(proved);
      const graded = await gradeMathItem(v, { ...item, tests: hostileCode(name) } as unknown as MathItem, "x = 1").catch((err: Error) => err.message);
      expect(graded, name).not.toMatchObject({ correct: true });
      expectNoTrace(graded);
    }
  });

  it("a lesson's worked example, run before the lesson is shown (lesson making)", async () => {
    const concept = { pack: "programming" } as ConceptView;
    for (const name of PACK_PAYLOADS) {
      const asCode = await proveWorkedExamples(v, concept, [{ title: "x", steps: [], code: hostileCode(name), tests: "assert True" } as never]);
      const asTests = await proveWorkedExamples(v, concept, [{ title: "x", steps: [], code: "x = 1", tests: hostileCode(name) } as never]);
      expect([...asCode, ...asTests].filter((ex) => ex.verified), name).toEqual([]);
      expectNoTrace([asCode, asTests]);
    }
  });

  it("learner code still imports the standard library it needs", async () => {
    const code = "import math, collections, itertools, functools, re, json, random, string, heapq, dataclasses, statistics\nfrom fractions import Fraction\nfrom decimal import Decimal\nx = math.sqrt(16)";
    expect(await run(code, "assert x == 4")).toMatchObject({ passed: 1, total: 1 });
    expect((await run("import threading\nthreading.Thread(target=print).start()")).error).toMatch(/thread/);
  });
});

describe("answers are read as math only, never as Python (T41)", { timeout: 60_000 }, () => {
  const grade = (answer: string, expected: string, variables: string[] = ["x"]) =>
    v.call<{ correct: boolean; unreadable?: boolean }>("om_grade", ["expression", answer, expected, variables, 1e-9, 1e-9]);

  it("refuses what isn't math", async () => {
    const hostile = [
      "__import__('os').system('true')",
      'eval("1")',
      'exec("x = 1")',
      "(1).__class__",
      "x.subs",
      "lambda: 1",
      'S("1")',
      'getattr(x, "y")',
      "ｅｖａｌ(\"1\")",
      "x ＿＿class＿＿",
    ];
    for (const answer of hostile) expect(await grade(answer, "1"), answer).toMatchObject({ correct: false, unreadable: true });
    const q = await v.call<{ correct: boolean }>("om_grade_quantity", ["__import__('os') m", "1 m", 0.01]);
    expect(q.correct).toBe(false);
  });

  it("refuses text made from printed math and then run (printer output cut into letters and joined)", async () => {
    // Any string can be spelled from what SymPy prints: "x_" gives "_", Symbol('x') gives "(", "'" and ")".
    const piece = (c: string): string => {
      const pieces: Record<string, string> = { _: "sstr(x_)[1]", "(": "srepr(x)[6]", "'": "srepr(x)[7]", ")": "srepr(x)[10]", ".": "sstr(1.5)[1]", "/": "sstr(x/y)[1]" };
      return pieces[c] ?? `sstr(${c}_)[0]`;
    };
    const spell = (code: string) => [...code].map(piece).join("+");
    const code = spell("len(__import__('os').listdir('/'))");
    // Whole printed outputs joined, never cut: "Symbol('x')" and "x_".
    const joined = "srepr(x)+sstr(x_)";
    const payloads = [
      `parse_expr(${code})`,
      `sympify(${code})`,
      `S(${code})`,
      `lambdify([], Symbol(${code}))()`,
      `nsolve(Symbol(${code}) - 2, 1)`,
      `nsolve(Symbol(${joined}) - 2, 1)`,
      `parse_expr(${joined})`,
      `python(Symbol(${joined}))`,
    ];
    for (const answer of payloads) {
      expect(await grade(answer, "2", []), answer).toMatchObject({ correct: false });
      const checked = await v.call<{ ok: boolean }>("om_check", ["numeric", "2", answer, [], 1e-9, 1e-9]);
      expect(checked.ok, answer).toBe(false);
      const quantity = await v.call<{ correct: boolean }>("om_grade_quantity", [`${answer} m`, "2 m", 0.01]);
      expect(quantity.correct, answer).toBe(false);
    }
    // A matrix or a list is still read.
    expect(await grade("[[1, 2], [3, 4]]", "[[1, 2], [3, 4]]", [])).toMatchObject({ correct: true });
  });

  it("text given to SymPy inside a check is read the same way", async () => {
    for (const check of ['sympify("__import__(\'os\').getcwd()")', 'S("().__class__")', 'diff("__import__(\'os\').getcwd()", x)']) {
      const r = await v.call<{ ok: boolean; reason: string }>("om_check", ["numeric", check, "1", ["x"], 1e-9, 1e-9]);
      expect(r.ok, check).toBe(false);
      expect(r.reason, check).toMatch(/check didn't run/);
    }
  });

  it("reads math as a learner writes it, with the functions SymPy's parser lends from Python", async () => {
    expect(await grade("2x cos(x^2)", "2*x*cos(x**2)")).toMatchObject({ correct: true });
    expect(await grade("v_0 + 1", "v_0 + 1", ["v_0"])).toMatchObject({ correct: true });
    expect(await grade("abs(-3)", "3", [])).toMatchObject({ correct: true });
    expect(await grade("abs(x)", "Abs(x)")).toMatchObject({ correct: true });
    expect(await grade("round(7.6)", "8", [])).toMatchObject({ correct: true });
    expect(await grade("pow(2, 3)", "8", [])).toMatchObject({ correct: true });
    expect(await grade("max(2, 5)", "5", [])).toMatchObject({ correct: true });
  });

  it("reads lambda as a letter, in an answer and in an expected answer", async () => {
    expect(await grade("2*lambda", "2*lambda", ["lambda"])).toMatchObject({ correct: true });
    expect(await grade("2 lambda", "2*lambda", ["lambda"])).toMatchObject({ correct: true });
    expect(await grade("3*lambda", "2*lambda", ["lambda"])).toMatchObject({ correct: false });
    expect(await v.call("om_check", ["expression", "2*Symbol('lambda')", "2*lambda", ["lambda"], 1e-9, 1e-9])).toMatchObject({ ok: true });
  });
});
