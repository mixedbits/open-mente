/**
 * How the math checker's Python runner (runner.ts) is started: as a process of its own, never a thread of the
 * gateway's, with an empty environment, and as boxed in as the system allows (DESIGN D150).
 *
 * - macOS: under `sandbox-exec`, with a profile that denies everything but reading the system's libraries and
 *   the runner's own files (the runtime, Pyodide, the cached wheels). No network, no other program, no fork,
 *   no file written, nothing read from the home folder.
 * - Under Node (development, tests), anywhere: also Node's permission model, which allows reading the same
 *   files only and denies child processes, worker threads and native addons.
 * - Elsewhere in the compiled app (Windows, Linux): only the separate process and its empty environment.
 */
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The compiled sidecar runs the Python runner instead of the gateway when started with this (sidecar.ts). */
export const PYTHON_RUNNER_FLAG = "--openmente-python-runner";

export interface RunnerCommand {
  command: string;
  args: string[];
  env: Record<string, string>;
  /** A folder it may read: Bun looks into its working folder as it starts, and stops when it can't. */
  cwd: string;
}

interface RunnerProgram {
  /** The program that runs the runner: the compiled sidecar itself, or node (or bun). */
  executable: string;
  args: string[];
  /** Files and folders it reads to start, besides the system's libraries. */
  reads: string[];
  isNode: boolean;
}

/** Inside a binary built by `bun build --compile`, whose files live under /$bunfs. */
function isCompiledSidecar(): boolean {
  return "Bun" in globalThis && import.meta.url.includes("$bunfs");
}

/** The folder of the pyodide npm package (development; the app ships its own copy and says where). */
export function bundledPyodideDir(): string {
  return dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
}

function runnerProgram(): RunnerProgram {
  const executable = realpathSync(process.execPath);
  if (isCompiledSidecar()) {
    return { executable, args: [PYTHON_RUNNER_FLAG], reads: [executable], isNode: false };
  }
  const verifyDir = dirname(fileURLToPath(import.meta.url));
  const gatewayDir = join(verifyDir, "..", "..");
  const reads = [executable, verifyDir, join(gatewayDir, "package.json"), join(gatewayDir, "node_modules", "pyodide"), bundledPyodideDir()];
  return { executable, args: [join(verifyDir, "runner.ts")], reads, isNode: !("Bun" in globalThis) };
}

function realOrSame(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** A path as written and as it really is: Node's permissions check the first (a link pnpm made, /tmp), the OS sandbox the second. */
function asWrittenAndReal(path: string): string[] {
  const written = resolve(path);
  const real = realOrSame(written);
  return real === written ? [written] : [written, real];
}

/** A path as a string in a sandbox profile. */
function profileString(path: string): string {
  return `"${path.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** The macOS sandbox profile: deny everything, then allow only what the runner needs to start and run. */
export function macSandboxProfile(executable: string, reads: string[]): string {
  const readable = reads.map((path) => `(subpath ${profileString(path)})`).join(" ");
  return [
    "(version 1)",
    "(deny default)",
    // The runner itself, and no other program; no fork (denied by default).
    `(allow process-exec (literal ${profileString(executable)}))`,
    // That a file exists and its size can be seen; its contents only for the system's libraries, its time zones
    // (Bun stops without them) and the runner's files.
    "(allow file-read-metadata)",
    `(allow file-read* (literal "/") (subpath "/usr/lib") (subpath "/System") (subpath "/private/var/db/timezone") (literal "/dev/null") (literal "/dev/urandom") ${readable})`,
    '(allow file-write-data (literal "/dev/null"))',
    "(allow sysctl-read)",
  ].join("\n");
}

/** Node's permission model: read only these, no child process, worker thread or addon. */
export function nodePermissionArgs(reads: string[]): string[] {
  return ["--permission", ...reads.map((path) => `--allow-fs-read=${path}`), "--max-old-space-size=512", "--disable-warning=ExperimentalWarning"];
}

/** Nothing from the gateway's environment; Windows needs its system folder to start a process at all. */
function emptyEnvironment(): Record<string, string> {
  if (process.platform === "win32" && process.env.SystemRoot) return { SystemRoot: process.env.SystemRoot };
  return {};
}

/** The command that starts the runner, reading only the Pyodide folder and the wheel cache besides itself. */
export function runnerCommand(pyodideDir: string, packageCacheDir: string): RunnerCommand {
  const program = runnerProgram();
  const reads = [...program.reads, pyodideDir, packageCacheDir].flatMap(asWrittenAndReal);
  const nodeArgs = program.isNode ? nodePermissionArgs(reads) : [];
  const runner = [program.executable, ...nodeArgs, ...program.args];
  const cwd = realOrSame(pyodideDir);
  if (process.platform === "darwin") {
    return { command: "/usr/bin/sandbox-exec", args: ["-p", macSandboxProfile(program.executable, reads), ...runner], env: emptyEnvironment(), cwd };
  }
  return { command: runner[0]!, args: runner.slice(1), env: emptyEnvironment(), cwd };
}
