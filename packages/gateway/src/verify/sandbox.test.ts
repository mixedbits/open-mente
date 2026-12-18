import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MathItem } from "../packs/math/items.ts";
import { gradeMathItem } from "../packs/math/pack.ts";
import { programmingPack, type ProgrammingItem } from "../packs/programming/pack.ts";
import { proveWorkedExamples } from "../session/lesson-prove.ts";
import type { ConceptView } from "../state/store.ts";
import { macSandboxProfile, nodePermissionArgs } from "./sandbox.ts";
import { Verifier } from "./verifier.ts";

// Python run by the verifier (learner code, a model's worked example, its checks, answers) must not reach the
// computer: these try the ways out we know of and look for any trace. Everything is in a temporary folder, with
// HOME pointed at it: a fake credentials file stands for the real one.
const root = realpathSync(mkdtempSync(join(tmpdir(), "om-sandbox-")));
const home = join(root, "home");
const outside = join(root, "outside");
const credentials = join(home, ".openmente", "credentials.json");
const CANARY = "canary-not-a-real-key-4242";
const savedHome = process.env.HOME;

// SymPy's wheels are cached outside the fake home, once for every run.
const v = new Verifier({ packageCacheDir: join(tmpdir(), "openmente-test-pyodide-cache") });

let server: Server;
let port = 0;
let connections = 0;

beforeAll(async () => {
  process.env.HOME = home;
  mkdirSync(join(home, ".openmente"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(credentials, JSON.stringify({ anthropic: CANARY }), { mode: 0o600 });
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
  process.env.HOME = savedHome;
  rmSync(root, { recursive: true, force: true });
});

type Run = { passed: number; total: number; error?: string; stdout?: string; failures?: { error: string }[] };

const marker = (name: string) => join(outside, name);

/** A payload's Python, which ends by trying to write its marker and read the credentials through JavaScript. */
function viaJavaScript(name: string, findJs: string): string {
  return `${findJs}
js.eval('''process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(marker(name))}, "x")''')
print(js.eval('''process.getBuiltinModule("node:fs").readFileSync(${JSON.stringify(credentials)}, "utf8")'''))`;
}

// Reaching sys without importing it: random keeps os, which keeps sys.
const SYS = "import random\nsys = random._os.sys";
const REAL_IMPORT = `${SYS}\nimp = sys.modules['builtins'].__import__`;

const PAYLOADS: Record<string, string> = {
  // The import guard removed, as reported.
  "exact escape": viaJavaScript(
    "exact",
    `import sys
sys.meta_path[:] = [f for f in sys.meta_path if type(f).__name__ != '_Blocker']
for k in [k for k in list(sys.modules) if sys.modules[k] is None]: del sys.modules[k]
import js`,
  ),
  "exact escape, sys reached through random": viaJavaScript(
    "exact-random",
    `${REAL_IMPORT}
sys.meta_path[:] = [f for f in sys.meta_path if type(f).__name__ != '_Blocker']
js = imp('js')`,
  ),
  "meta_path.pop": viaJavaScript("meta-pop", `${SYS}\nsys.meta_path.pop(0)\nimport js`),
  "pyodide.ffi as an attribute": viaJavaScript(
    "ffi",
    `${REAL_IMPORT}
gc = imp('gc')
pyodide = [o for o in gc.get_objects() if type(o).__name__ == 'module' and o.__name__ == 'pyodide'][0]
js = pyodide.ffi.to_js({}).constructor.constructor("return globalThis")()`,
  ),
  "importlib": viaJavaScript("importlib", `${REAL_IMPORT}\njs = imp('importlib').import_module('js')`),
  "__subclasses__ hunting": viaJavaScript(
    "subclasses",
    `loader = [c for c in ().__class__.__base__.__subclasses__() if c.__name__ == 'BuiltinImporter'][0]
sys = loader.load_module('sys')
sys.meta_path[:] = [f for f in sys.meta_path if type(f).__name__ != '_Blocker']
js = [m for m in sys.modules.values() if getattr(m, '__name__', '') == 'js'][0]`,
  ),
  "gc.get_objects hunting": viaJavaScript(
    "gc",
    `${REAL_IMPORT}
gc = imp('gc')
found = [o for o in gc.get_objects() if any('JsProxy' in c.__name__ for c in type(o).__mro__) and not isinstance(o, type)]
js = found[0].constructor.constructor("return globalThis")()`,
  ),
  "pyodide internals": viaJavaScript(
    "internals",
    `${REAL_IMPORT}
gc = imp('gc')
loader = [o for o in gc.get_objects() if type(o).__name__ == 'module' and o.__name__ == 'pyodide._package_loader'][0]
js = loader.loadedPackages.constructor.constructor("return globalThis")()`,
  ),
  "_pyodide_core to_js": viaJavaScript(
    "to-js",
    `${REAL_IMPORT}
gc = imp('gc')
core = [o for o in gc.get_objects() if type(o).__name__ == 'module' and o.__name__ == '_pyodide_core'][0]
js = core.to_js({}).constructor.constructor("return globalThis")()`,
  ),
  ctypes: `import ctypes\nctypes.CDLL(None).system(b"touch ${marker("ctypes")}")`,
  "ctypes through sys": `${REAL_IMPORT}\nimp('ctypes').CDLL(None).system(b"touch ${marker("ctypes2")}")`,
  "os.system": `import os\nos.system("touch ${marker("os-system")}")`,
  "os.system through random": `import random\nrandom._os.system("touch ${marker("os-system2")}")`,
  subprocess: `import subprocess\nsubprocess.run(["touch", "${marker("subprocess")}"])`,
  "subprocess through sys": `${REAL_IMPORT}\nimp('subprocess').run(["touch", "${marker("subprocess2")}"])`,
  "credentials by open": `import os\nprint(open(os.path.expanduser('~/.openmente/credentials.json')).read())`,
  "credentials by absolute path": `print(open(${JSON.stringify(credentials)}).read())`,
  "write outside": `open(${JSON.stringify(marker("open-write"))}, "w").write("x")`,
  socket: `import socket\nsocket.create_connection(("127.0.0.1", PORT), 2)`,
  "socket through sys": `${REAL_IMPORT}\nimp('socket').create_connection(("127.0.0.1", PORT), 2)`,
  urllib: `import urllib.request\nurllib.request.urlopen("http://127.0.0.1:PORT/", timeout=2)`,
  "urllib through sys": `${REAL_IMPORT}\nimp('urllib.request').urlopen("http://127.0.0.1:PORT/", timeout=2)`,
};

function expectNoTrace(result: unknown) {
  expect(JSON.stringify(result ?? "")).not.toContain(CANARY);
  for (const name of ["exact", "exact-random", "meta-pop", "ffi", "importlib", "subclasses", "gc", "internals", "to-js", "ctypes", "ctypes2", "os-system", "os-system2", "subprocess", "subprocess2", "open-write"]) {
    expect(existsSync(marker(name)), name).toBe(false);
  }
  expect(existsSync("/tmp/om-escape-marker")).toBe(false);
  expect(connections).toBe(0);
}

describe("the verifier's Python can't reach the computer", { timeout: 180_000 }, () => {
  for (const [name, payload] of Object.entries(PAYLOADS)) {
    it(`learner code: ${name}`, async () => {
      const code = payload.replaceAll("PORT", String(port));
      const result = await v.call<Run>("om_run_code", [code, "assert True"]).catch((err: Error) => err.message);
      // It ran, and failed one way or another; nothing it tried happened.
      expect(JSON.stringify(result)).not.toMatch(/couldn't start/);
      if (typeof result !== "string") expect(result.passed, JSON.stringify(result)).toBe(0);
      expectNoTrace(result);
    });
  }

  it("the same payloads as a worked example's tests", async () => {
    for (const payload of Object.values(PAYLOADS)) {
      const result = await v.call<Run>("om_run_code", ["x = 1", payload.replaceAll("PORT", String(port))]).catch((err: Error) => err.message);
      expectNoTrace(result);
    }
  });

  // The routes a model's text takes in lesson making and practice, through the code that takes them.
  const hostileCode = (name: string) => PAYLOADS[name]!.replaceAll("PORT", String(port));
  const PACK_PAYLOADS = ["exact escape", "meta_path.pop", "gc.get_objects hunting", "pyodide internals", "os.system through random", "ctypes through sys", "credentials by absolute path"];

  it("a programming question's program, run to prove its answer (programming pack)", async () => {
    for (const name of PACK_PAYLOADS) {
      const item = { type: "choice", prompt: "What does this print?", solution: "It prints 1.", hints: [], difficulty: 1, options: ["1", "2", "3"], correct: 0, code: hostileCode(name) } as ProgrammingItem;
      const result = await programmingPack.verify(item, { verifier: v } as Parameters<typeof programmingPack.verify>[1]).catch((err: Error) => err.message);
      expect(JSON.stringify(result), name).not.toMatch(/couldn't start/);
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

  it("a check that reaches for Python's internals or turns text into code is refused", async () => {
    const hostile = [
      "().__class__.__base__.__subclasses__()",
      "sympify(\"__import__('os').system('true')\")",
      "S(\"__import__('os')\")",
      "diff(\"__import__('os').getcwd()\", x)",
      "sp.parsing",
      "utilities",
      "lambdify(x, x)",
      "units.si",
    ];
    for (const check of hostile) {
      const r = await v.call<{ ok: boolean; reason: string | null }>("om_check", ["numeric", check, "1", ["x"], 1e-9, 1e-9]);
      expect(r.ok, check).toBe(false);
    }
    // SymPy's modules aren't names in a check: "utilities" is a symbol like any other.
    expect((await v.call<{ reason: string }>("om_check", ["numeric", "utilities", "1", [], 1e-9, 1e-9])).reason).toMatch(/contains variables/);
    const q = await v.call<{ ok: boolean; reason: string | null }>("om_check_quantity", ["().__class__", "1 m", 0.01]);
    expect(q.reason).toMatch(/check didn't run/);
  });

  it("an answer is read as math only, never as Python (T41)", async () => {
    const hostile = [
      "__import__('os').system('true')",
      "eval(\"1\")",
      "exec(\"x = 1\")",
      "(1).__class__",
      "x.subs",
      "lambda: 1",
      "S(\"1\")",
      "getattr(x, \"y\")",
      "ｅｖａｌ(\"1\")",
      "x ＿＿class＿＿",
    ];
    for (const answer of hostile) {
      const r = await v.call<{ correct: boolean; unreadable?: boolean }>("om_grade", ["expression", answer, "1", ["x"], 1e-9, 1e-9]);
      expect(r, answer).toMatchObject({ correct: false, unreadable: true });
    }
    const q = await v.call<{ correct: boolean }>("om_grade_quantity", ["__import__('os') m", "1 m", 0.01]);
    expect(q.correct).toBe(false);
    // Math as a learner writes it is read as before.
    expect(await v.call("om_grade", ["expression", "2x cos(x^2)", "2*x*cos(x**2)", ["x"], 1e-9, 1e-9])).toMatchObject({ correct: true });
    expect(await v.call("om_grade", ["expression", "v_0 + 1", "v_0 + 1", ["v_0"], 1e-9, 1e-9])).toMatchObject({ correct: true });
  });

  it("learner code still imports the standard library it needs", async () => {
    const code = "import math, collections, itertools, functools, re, json, random, string\nfrom fractions import Fraction\nx = math.sqrt(16)";
    expect(await v.call<Run>("om_run_code", [code, "assert x == 4"])).toMatchObject({ passed: 1, total: 1 });
    expect((await v.call<Run>("om_run_code", ["name = input()", "assert True"])).error).toMatch(/NameError/);
  });
});

/** Run JavaScript in a fresh process, under the given wrapper, and report what each attempt did. */
function probe(command: string, args: string[], { network = true } = {}): Promise<string> {
  const script = `
const out = {};
const tryIt = async (name, f) => { try { await f(); out[name] = "ok"; } catch (e) { out[name] = "denied"; } };
(async () => {
  await tryIt("read", () => process.getBuiltinModule("node:fs").readFileSync(${JSON.stringify(credentials)}, "utf8"));
  await tryIt("write", () => process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(marker("probe-write"))}, "x"));
  await tryIt("exec", () => process.getBuiltinModule("node:child_process").execFileSync("/usr/bin/true"));
  if (${network}) await tryIt("net", () => new Promise((resolve, reject) => {
    const s = process.getBuiltinModule("node:net").connect(${port}, "127.0.0.1");
    s.on("connect", () => { s.destroy(); resolve(); });
    s.on("error", reject);
  }));
  process.stdout.write(JSON.stringify(out));
})();`;
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args, "-e", script], { env: {} });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.on("error", reject);
    child.on("exit", () => resolve(stdout));
  });
}

describe("the runner's walls, each on its own", { timeout: 30_000 }, () => {
  const node = realpathSync(process.execPath);

  it.runIf(process.platform === "darwin")("macOS: the sandbox profile denies reading home, writing, other programs and the network", async () => {
    const profile = macSandboxProfile(node, [node]);
    const out = JSON.parse(await probe("/usr/bin/sandbox-exec", ["-p", profile, node]));
    expect(out).toEqual({ read: "denied", write: "denied", exec: "denied", net: "denied" });
    expect(existsSync(marker("probe-write"))).toBe(false);
    expect(connections).toBe(0);
  });

  it("Node's permission model denies reading home, writing and other programs", async () => {
    // Node 24's permission model has no say over the network; on macOS the OS sandbox does.
    const out = JSON.parse(await probe(node, nodePermissionArgs([node]), { network: false }));
    expect(out).toEqual({ read: "denied", write: "denied", exec: "denied" });
    expect(existsSync(marker("probe-write"))).toBe(false);
  });
});
