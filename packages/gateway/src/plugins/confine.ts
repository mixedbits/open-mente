import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * What a plugin's process may reach on a Mac (D202): it reads its own folder and what every program needs of the system,
 * and starts the programs in its folder (a chess engine), which are held to the same. It writes no file, opens no
 * connection, and starts nothing else. Everything not named here is refused.
 *
 * `system.sb` is Apple's list of what every program needs, and is wider than that. Taken back from it: asking the
 * system's services (the one for certificates fetches an address a certificate names, so it would send out what a plugin
 * puts there; a rule without those filters doesn't undo the names allowed there), other processes and what they were started
 * with (keys and tokens are in some environments; that takes both rules), sharing memory, writing to the system's log, and leaving a file in /cores
 * (a rule for `file-write*` doesn't undo one for `file-write-create`). `confine.test.ts` tries them.
 */
const PROFILE = `(version 1)
(deny default)
(import "system.sb")
(allow sysctl-read)
(allow process-fork)
(allow signal (target same-sandbox))
(allow process-exec (literal (param "PROGRAM")) (subpath (param "FOLDER")))
(allow file-read* (literal (param "PROGRAM")) (subpath (param "FOLDER")))
(allow file-read-metadata (path-ancestors (param "PROGRAM")) (path-ancestors (param "FOLDER")))
(deny mach-lookup (global-name-prefix "") (local-name-prefix "") (xpc-service-name-prefix ""))
(deny process-info*)
(allow process-info* (target same-sandbox))
(deny file-write-create (prefix "/cores/"))
(deny network-outbound (literal "/private/var/run/syslog"))
(deny ipc-sysv*)
(deny sysctl-read (sysctl-name-prefix "kern.procargs"))`;
/** Run from the source, Node may be Homebrew's, whose libraries and their settings are files of their own. The app's program has none. */
const LIBRARIES = `
(allow file-read* ${["/opt/homebrew", "/usr/local"].flatMap((at) => ["Cellar", "opt", "etc/openssl@3"].map((folder) => `(subpath "${at}/${folder}")`)).join(" ")})`;

/**
 * How to start a plugin's worker: the program, its arguments and the folder it runs in. On a Mac inside the system's
 * sandbox, and not at all without it; Windows and Linux have no such limit yet, and there it runs as the learner.
 */
export function workerCommand(worker: string): { program: string; args: string[]; folder: string } {
  const isBun = "Bun" in globalThis;
  // The sandbox goes by where files really are.
  const folder = realpathSync(dirname(worker));
  const program = realpathSync(process.execPath);
  const file = join(folder, basename(worker));
  const args = isBun ? ["run", "--no-env-file", file] : [file];
  if (process.platform !== "darwin") return { program, args, folder };
  return { program: "/usr/bin/sandbox-exec", args: sandboxed(program, args, folder, isBun ? PROFILE : PROFILE + LIBRARIES), folder };
}

/** What `sandbox-exec` is given to run a program held to a folder. */
export function sandboxed(program: string, args: string[], folder: string, profile = PROFILE): string[] {
  return ["-p", profile, "-D", `PROGRAM=${program}`, "-D", `FOLDER=${folder}`, program, ...args];
}
