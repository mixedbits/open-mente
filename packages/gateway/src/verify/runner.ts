/**
 * The math checker's Python runner: one Pyodide (Python + SymPy) instance in a process of its own, started by
 * the verifier with an empty environment and, where the system has one, inside an OS sandbox (sandbox.ts).
 *
 * Speaks JSON lines: the first line on stdin is the setup ({ indexURL, packageCacheDir }), then one job per
 * line ({ id, fn, args }). Replies on stdout: { kind: "ready" }, { kind: "fatal", message },
 * { kind: "result", id, value } or { kind: "error", id, message, fatal } (fatal: it is exiting). The verifier kills
 * it when a job runs too long.
 */
import { constants as fsConstants } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { constants as osConstants } from "node:os";
import { createInterface } from "node:readline";
import { loadPyodide, type PyodideAPI } from "pyodide";
import { PRELUDE } from "./prelude.py.ts";

interface Setup {
  indexURL: string;
  packageCacheDir: string;
}

interface Job {
  id: number;
  fn: string;
  args: unknown[];
}

function send(message: object, then?: () => void) {
  process.stdout.write(`${JSON.stringify(message)}\n`, then);
}

function lastLines(err: unknown): string {
  return String((err as Error).message ?? err).split("\n").slice(-3).join(" ");
}

/** Modules that run programs, open connections or start threads. Pyodide needs none of them. */
const HOST_MODULES = ["child_process", "worker_threads", "cluster", "net", "tls", "dgram", "dns", "http", "https", "http2", "inspector"];

function refuse(what: string) {
  return () => {
    throw new Error(`${what} is not available here`);
  };
}

/**
 * Take away what JavaScript here could use to reach the computer, should Python ever get to it: Pyodide runs
 * Python's os.system() as a shell command through child_process, for one. Once Pyodide, SymPy and the prelude
 * have loaded (some of what Pyodide imports builds on these modules' classes), and before any job: every function
 * of the modules above refuses, fetch and WebSocket refuse, and process.getBuiltinModule, binding, dlopen and env
 * are gone. Defence in depth: the wall is the process's sandbox (sandbox.ts).
 */
function closeHostDoors() {
  // The pipes to the verifier are net sockets, made when first used: made now, before net refuses.
  void process.stdout;
  void process.stderr;
  const require = createRequire(import.meta.url);
  // All loaded first: some build on others' classes as they load (tls on net's Socket).
  const modules = HOST_MODULES.map((name) => [name, require(`node:${name}`) as Record<string, unknown>] as const);
  for (const [name, mod] of modules) {
    for (const [key, desc] of Object.entries(Object.getOwnPropertyDescriptors(mod))) {
      if (desc.writable && typeof desc.value === "function") mod[key] = refuse(`${name}.${key}`);
    }
  }
  syncBuiltinESMExports();
  const proc = process as unknown as Record<string, unknown>;
  for (const name of ["getBuiltinModule", "binding", "dlopen", "env"]) delete proc[name];
  const global = globalThis as Record<string, unknown>;
  global.fetch = refuse("fetch");
  global.WebSocket = refuse("WebSocket");
}

/** process.binding while Pyodide starts: the file flags it reads (NODEFS), and nothing else. */
function fileFlagsOnly(name: string) {
  if (name !== "constants") throw new Error(`process.binding("${name}") is not available here`);
  return { fs: fsConstants, os: osConstants };
}

/** Node's permission model refuses process.binding altogether: Pyodide gets its file flags all the same. */
function provideFileFlags() {
  const proc = process as unknown as { binding: (name: string) => unknown };
  try {
    proc.binding("constants");
  } catch {
    proc.binding = fileFlagsOnly;
  }
}

/** Pyodide's error when Python broke it for good: the runner exits, and the verifier starts a fresh one. */
function isFatal(err: unknown): boolean {
  return Boolean((err as { pyodide_fatal_error?: boolean })?.pyodide_fatal_error) || String((err as Error)?.message).includes("fatally failed");
}

async function startPython(setup: Setup): Promise<PyodideAPI> {
  provideFileFlags();
  const py = await loadPyodide({
    indexURL: setup.indexURL,
    packageCacheDir: setup.packageCacheDir,
    stdout: () => {},
    stderr: () => {},
    // stdin is the job channel: Python's input() reads end of file.
    stdin: () => null,
  });
  // Cached by the verifier before start: the runner has no network.
  await py.loadPackage(["sympy"], { messageCallback: () => {}, errorCallback: () => {} });
  // No way back from Python to this process's JavaScript: the modules that lead there are unregistered here,
  // and the prelude drops what's left of them on the Python side.
  py.unregisterJsModule("js");
  py.unregisterJsModule("pyodide_js");
  py.runPython(PRELUDE);
  closeHostDoors();
  return py;
}

function runJob(py: PyodideAPI, job: Job) {
  try {
    py.globals.set("OM_ARGS", JSON.stringify(job.args));
    const out = py.runPython(`json.dumps(${job.fn}(*json.loads(OM_ARGS)))`) as string;
    send({ kind: "result", id: job.id, value: JSON.parse(out) });
  } catch (err) {
    const fatal = isFatal(err);
    // Exits once the reply is out.
    send({ kind: "error", id: job.id, message: lastLines(err), fatal }, fatal ? () => process.exit(1) : undefined);
  }
}

const KNOWN_FUNCTIONS = new Set(["om_check", "om_grade", "om_run_code", "om_check_quantity", "om_grade_quantity", "om_balance", "om_grade_balance"]);

let setupReceived = false;
let python: PyodideAPI | null = null;
const lines = createInterface({ input: process.stdin });
// Stdin closing means the verifier is gone.
lines.on("close", () => process.exit(0));
lines.on("line", (line) => {
  if (!setupReceived) {
    setupReceived = true;
    startPython(JSON.parse(line) as Setup)
      .then((py) => {
        python = py;
        send({ kind: "ready" });
      })
      .catch((err) => send({ kind: "fatal", message: lastLines(err) }));
    return;
  }
  const job = JSON.parse(line) as Job;
  if (python === null) {
    send({ kind: "error", id: job.id, message: "not ready" });
  } else if (!KNOWN_FUNCTIONS.has(job.fn)) {
    send({ kind: "error", id: job.id, message: `unknown function ${job.fn}` });
  } else {
    runJob(python, job);
  }
});
