import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { bundledPyodideDir, runnerCommand } from "./sandbox.ts";
import { ensureWheels } from "./wheels.ts";

export class VerifierError extends Error {
  readonly kind: "timeout" | "crashed" | "unavailable" | "python";
  constructor(kind: "timeout" | "crashed" | "unavailable" | "python", message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface VerifierOptions {
  /** Pyodide core files. The desktop app ships them; in dev the npm package finds its own. */
  indexURL?: string | null;
  /** Where wheels (sympy, mpmath) are read from / downloaded to once. */
  packageCacheDir?: string;
  /** First start downloads SymPy if it isn't cached yet. */
  startTimeoutMs?: number;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface RunnerMessage {
  kind: string;
  id?: number;
  value?: unknown;
  message?: string;
  /** The runner is exiting: Python broke it for good. */
  fatal?: boolean;
}

/** A line the runner wrote, or null for one that isn't a message (its runtime may print warnings). */
function parseMessage(line: string): RunnerMessage | null {
  try {
    const m = JSON.parse(line) as RunnerMessage;
    if (typeof m !== "object" || m === null || typeof m.kind !== "string") return null;
    return m;
  } catch {
    return null;
  }
}

function withTrailingSlash(dir: string): string {
  return dir.endsWith("/") ? dir : `${dir}/`;
}

function startError(message: string): VerifierError {
  return new VerifierError("unavailable", `The math checker couldn't start: ${message}`);
}

/**
 * Runs Python (SymPy) checks in a sandboxed process of their own (runner.ts, sandbox.ts), one job at a time,
 * with a hard timeout per job. A timed-out or crashed runner is killed and transparently respawned for the next job.
 */
export class Verifier {
  #runner: ChildProcessWithoutNullStreams | null = null;
  #ready: Promise<void> | null = null;
  #pending = new Map<number, Pending>();
  #queue: Promise<unknown> = Promise.resolve();
  #nextId = 1;
  readonly #opts: Required<VerifierOptions>;

  constructor(opts: VerifierOptions = {}) {
    this.#opts = {
      indexURL: opts.indexURL ?? process.env.OPENMENTE_PYODIDE_DIR ?? null,
      packageCacheDir:
        opts.packageCacheDir ?? process.env.OPENMENTE_PYODIDE_CACHE ?? join(process.env.OPENMENTE_HOME || join(homedir(), ".openmente"), "cache", "pyodide"),
      startTimeoutMs: opts.startTimeoutMs ?? 120_000,
    };
  }

  private start(): Promise<void> {
    if (this.#ready) return this.#ready;
    const ready = this.launch();
    this.#ready = ready;
    // A failed start is tried again by the next call.
    ready.catch(() => {
      if (this.#ready === ready) this.reset();
    });
    return ready;
  }

  private async launch(): Promise<void> {
    const pyodideDir = this.#opts.indexURL ?? bundledPyodideDir();
    try {
      await ensureWheels(pyodideDir, this.#opts.packageCacheDir);
    } catch (err) {
      throw startError((err as Error).message);
    }
    const { command, args, env, cwd } = runnerCommand(pyodideDir, this.#opts.packageCacheDir);
    const runner = spawn(command, args, { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
    this.#runner = runner;
    let stderrTail = "";
    runner.stderr.setEncoding("utf8");
    runner.stderr.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-2000);
    });
    // Writing to a runner that has just died is reported by its exit, not here.
    runner.stdin.on("error", () => {});

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new VerifierError("unavailable", "The math checker took too long to start.")), this.#opts.startTimeoutMs);
      createInterface({ input: runner.stdout }).on("line", (line) => {
        const m = parseMessage(line);
        if (!m) return;
        if (m.kind === "ready") {
          clearTimeout(timer);
          resolve();
        } else if (m.kind === "fatal") {
          clearTimeout(timer);
          reject(startError(m.message ?? "unknown error"));
        } else {
          this.settle(m);
        }
      });
      runner.on("error", (err) => {
        clearTimeout(timer);
        reject(startError(err.message));
      });
      runner.on("exit", () => {
        clearTimeout(timer);
        // Ignored once it was ready.
        reject(startError(`it stopped. ${stderrTail.trim().split("\n").slice(-2).join(" ")}`.trim()));
        if (this.#runner === runner) {
          this.failAll(new VerifierError("crashed", "The math checker stopped."));
          this.reset();
        }
      });
      const setup = { indexURL: withTrailingSlash(pyodideDir), packageCacheDir: this.#opts.packageCacheDir };
      runner.stdin.write(`${JSON.stringify(setup)}\n`);
    });
  }

  /** A job's reply. */
  private settle(m: RunnerMessage) {
    if (m.id === undefined) return;
    const p = this.#pending.get(m.id);
    if (!p) return;
    this.#pending.delete(m.id);
    clearTimeout(p.timer);
    // The next call starts a fresh runner rather than write to this one.
    if (m.fatal) this.reset();
    if (m.kind === "result") p.resolve(m.value);
    else p.reject(new VerifierError("python", m.message ?? "Python error"));
  }

  private failAll(err: Error) {
    for (const p of this.#pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.#pending.clear();
  }

  private reset() {
    const runner = this.#runner;
    this.#runner = null;
    this.#ready = null;
    if (runner) runner.kill("SIGKILL");
  }

  /** Call a prelude function (`om_check`, `om_grade`, `om_run_code`) with JSON arguments. */
  call<T>(
    fn: "om_check" | "om_grade" | "om_run_code" | "om_check_quantity" | "om_grade_quantity" | "om_balance" | "om_grade_balance",
    args: unknown[],
    timeoutMs = 10_000,
  ): Promise<T> {
    // Serialize: Pyodide is single-threaded, and a timeout must only kill its own job.
    const run = async (): Promise<T> => {
      await this.start();
      const runner = this.#runner!;
      const id = this.#nextId++;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.#pending.delete(id);
          this.reset();
          reject(new VerifierError("timeout", `Took longer than ${Math.round(timeoutMs / 1000)}s.`));
        }, timeoutMs);
        this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
        runner.stdin.write(`${JSON.stringify({ id, fn, args })}\n`);
      });
    };
    const result = this.#queue.then(run, run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async close(): Promise<void> {
    this.failAll(new VerifierError("crashed", "Verifier closed."));
    const runner = this.#runner;
    this.#runner = null;
    this.#ready = null;
    if (!runner || runner.exitCode !== null || runner.signalCode !== null) return;
    const exited = new Promise((resolve) => runner.once("exit", resolve));
    runner.kill("SIGKILL");
    await exited;
  }
}
