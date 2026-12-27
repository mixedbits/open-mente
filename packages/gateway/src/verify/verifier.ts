import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export class VerifierError extends Error {
  readonly kind: "timeout" | "crashed" | "unavailable" | "python";
  constructor(kind: "timeout" | "crashed" | "unavailable" | "python", message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface VerifierOptions {
  /** The built checker: its program, `checker.cwasm` and `lib/` (packages/checker/dist; the desktop app ships them). */
  checkerDir?: string;
  /** The checker's program, when it isn't in checkerDir (the desktop app ships it beside the gateway). */
  checkerBin?: string;
  startTimeoutMs?: number;
}

type CheckerFn = "om_check" | "om_grade" | "om_run_code" | "om_python" | "om_check_quantity" | "om_grade_quantity" | "om_balance" | "om_grade_balance";

/** One line from the checker: a job's value, a Python error, or a job it stopped (out of time, or a trap). */
interface Answer {
  ready?: boolean;
  /** The job's own id, given back with its answer. */
  id?: number;
  value?: unknown;
  error?: string;
  failed?: "timeout" | "crashed";
  message?: string;
}

/** How much longer than a job's own time the checker gets before it is thought stuck and stopped. */
const STUCK_AFTER_MS = 5_000;

/** Where `pnpm --filter @openmente/checker build` puts the checker, from this file in the repository. */
function devCheckerDir(): string {
  return fileURLToPath(new URL("../../../checker/dist/", import.meta.url));
}

function programName(): string {
  return process.platform === "win32" ? "openmente-checker.exe" : "openmente-checker";
}

/**
 * Runs the math checker's Python (CPython for WASI with SymPy, under wasmtime) in the checker program, one job
 * at a time. The program runs each job in a fresh WebAssembly instance and stops one that runs past its time; a
 * checker that stops answering is ended and started again for the next job.
 */
export class Verifier {
  #child: ChildProcessWithoutNullStreams | null = null;
  #ready: Promise<void> | null = null;
  #waiting: ((answer: Answer) => void) | null = null;
  /** Whose answer #waiting is for: a job's id, or null for the checker's "ready". */
  #waitingFor: number | null = null;
  #nextId = 1;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #dir: string;
  readonly #bin: string;
  readonly #startTimeoutMs: number;

  constructor(opts: VerifierOptions = {}) {
    this.#dir = opts.checkerDir ?? process.env.OPENMENTE_CHECKER_DIR ?? devCheckerDir();
    this.#bin = opts.checkerBin ?? process.env.OPENMENTE_CHECKER ?? join(this.#dir, programName());
    this.#startTimeoutMs = opts.startTimeoutMs ?? 30_000;
  }

  private start(): Promise<void> {
    if (this.#ready) return this.#ready;
    const cwasm = join(this.#dir, "checker.cwasm");
    if (!existsSync(this.#bin) || !existsSync(cwasm)) {
      return Promise.reject(new VerifierError("unavailable", `The math checker isn't built (${this.#dir}): run pnpm --filter @openmente/checker build.`));
    }
    // No environment: no API keys or other secrets reach the checker.
    const child = spawn(this.#bin, ["serve", cwasm, join(this.#dir, "lib")], { env: {}, stdio: ["pipe", "pipe", "pipe"] });
    this.#child = child;
    child.stderr.resume();
    // A checker that died is told by its exit; writing to it meanwhile must not throw here.
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (line) => this.answered(line));
    child.on("error", (err) => this.stop(new VerifierError("unavailable", `The math checker couldn't start: ${err.message}`)));
    child.on("exit", () => {
      if (this.#child === child) this.stop(new VerifierError("crashed", "The math checker stopped."));
    });
    this.#ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.stop(new VerifierError("unavailable", "The math checker took too long to start.")), this.#startTimeoutMs);
      this.#waitingFor = null;
      this.#waiting = (answer) => {
        clearTimeout(timer);
        if (answer.ready) resolve();
        else reject(new VerifierError("unavailable", answer.message ?? "The math checker couldn't start."));
      };
    });
    return this.#ready;
  }

  /** A line from the checker. Only the answer the waiting job is for is taken; any other line is left. */
  private answered(line: string) {
    if (!this.#waiting) return;
    let answer: Answer;
    try {
      answer = JSON.parse(line) as Answer;
    } catch {
      this.stop(new VerifierError("crashed", "The math checker's answer couldn't be read."));
      return;
    }
    const expected = this.#waitingFor === null ? answer.ready === true : answer.id === this.#waitingFor;
    if (!expected) return;
    const waiting = this.#waiting;
    this.#waiting = null;
    waiting(answer);
  }

  /** Ends the checker; the job waiting on it, if any, gets the error. The next job starts a new one. */
  private stop(err: VerifierError) {
    const child = this.#child;
    const waiting = this.#waiting;
    this.#child = null;
    this.#ready = null;
    this.#waiting = null;
    child?.kill();
    waiting?.({ failed: err.kind === "timeout" ? "timeout" : "crashed", message: err.message });
  }

  private runJob<T>(fn: CheckerFn, args: unknown[], timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const stuck = setTimeout(() => this.stop(new VerifierError("timeout", tookTooLong(timeoutMs))), timeoutMs + STUCK_AFTER_MS);
      const id = this.#nextId++;
      this.#waitingFor = id;
      this.#waiting = (answer) => {
        clearTimeout(stuck);
        const failure = answerFailure(answer, timeoutMs);
        if (failure) reject(failure);
        else resolve(answer.value as T);
      };
      this.#child!.stdin.write(`${JSON.stringify({ id, timeoutMs, job: JSON.stringify({ fn, args }) })}\n`);
    });
  }

  /** Call a checker function (`om_check`, `om_grade`, `om_run_code`, …) with JSON arguments. */
  call<T>(fn: CheckerFn, args: unknown[], timeoutMs = 10_000): Promise<T> {
    // One job at a time: a stuck job must only fail itself.
    const run = async (): Promise<T> => {
      await this.start();
      return this.runJob<T>(fn, args, timeoutMs);
    };
    const result = this.#queue.then(run, run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async close(): Promise<void> {
    this.stop(new VerifierError("crashed", "Verifier closed."));
  }
}

function tookTooLong(timeoutMs: number): string {
  return `Took longer than ${Math.round(timeoutMs / 1000)}s.`;
}

function answerFailure(answer: Answer, timeoutMs: number): VerifierError | null {
  if (answer.failed === "timeout") return new VerifierError("timeout", tookTooLong(timeoutMs));
  if (answer.failed) return new VerifierError("crashed", `The math checker stopped a job: ${firstLine(answer.message)}`);
  if (answer.error !== undefined) return new VerifierError("python", answer.error);
  return null;
}

function firstLine(text: string | undefined): string {
  return (text ?? "").split("\n")[0] ?? "";
}
