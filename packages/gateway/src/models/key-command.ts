import { execFile, type ExecFileException } from "node:child_process";

/**
 * A key command (D154): a program the person names in Setup or the config, whose output is a provider's API key
 * (a password manager's CLI: `op read op://…`, `security find-generic-password -w …`). Run directly, never through a
 * shell, so nothing in its arguments is expanded. Only the person sets it, through the local setup page (behind the
 * launch's token, D152) or the config file; no model text reaches it.
 */

/** How long a key command may run: a password manager may wait for a fingerprint. */
export const KEY_COMMAND_TIMEOUT_MS = 15_000;
/** The most a key command may print: a key is far shorter. */
export const KEY_COMMAND_MAX_BYTES = 4096;

/** A key command that didn't give a key. Its reason only (`exit 1`, `timed out`): never what it printed. */
export class KeyCommandError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`The key command failed (${reason}).`);
    this.name = "KeyCommandError";
    this.reason = reason;
  }
}

/**
 * The environment a key command gets: PATH and HOME only (on Windows also SystemRoot, without which many programs
 * can't start). Never the gateway's own variables.
 */
export function keyCommandEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const names = process.platform === "win32" ? ["PATH", "HOME", "SystemRoot"] : ["PATH", "HOME"];
  for (const name of names) {
    const value = from[name];
    if (value) env[name] = value;
  }
  return env;
}

/** Runs `command` (program, then arguments) and gives what it printed, trimmed. Fails with a `KeyCommandError`. */
export function runKeyCommand(command: readonly string[], timeoutMs = KEY_COMMAND_TIMEOUT_MS): Promise<string> {
  const [program, ...args] = command;
  if (!program) return Promise.reject(new KeyCommandError("no command"));
  return new Promise((resolve, reject) => {
    const child = execFile(
      program,
      args,
      { shell: false, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: KEY_COMMAND_MAX_BYTES, env: keyCommandEnv(), windowsHide: true, encoding: "utf8" },
      (err, stdout) => {
        if (err) {
          reject(new KeyCommandError(failureReason(err)));
          return;
        }
        const key = stdout.trim();
        if (!key) {
          reject(new KeyCommandError("printed nothing"));
          return;
        }
        resolve(key);
      },
    );
    // Nothing to read: a command that waits for input ends now instead of at its timeout.
    child.stdin?.end();
  });
}

/** Why a command failed, in a few words: its exit code, a timeout, too much output, or it couldn't be started. */
function failureReason(err: ExecFileException): string {
  if (err.code === "ENOENT") return "not found";
  if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "printed too much";
  if (err.killed) return "timed out";
  if (typeof err.code === "number") return `exit ${err.code}`;
  if (err.signal) return `stopped by ${err.signal}`;
  return "couldn't start";
}
