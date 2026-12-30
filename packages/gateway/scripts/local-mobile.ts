/** Read-only simulator launch. The launcher only sees a disposable binding, never a learner ID. */
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { snapshot } from "./local-lessons.ts";
import { cardPreview } from "./local-card-preview.ts";

export function mobilePath(home = process.env.OPENMENTE_HOME) {
  if (home === "") throw new Error("Empty desktop home");
  return resolve(home ?? join(homedir(), ".openmente"), "state", "openmente.sqlite");
}

export function bind(db: DatabaseSync, path: string, salt = randomBytes(16).toString("hex")) {
  const learners = db.prepare("SELECT id FROM learners WHERE current = 1 LIMIT 2").all();
  const id = learners[0]?.id;
  if (learners.length !== 1 || id == null) throw new Error("Select one learner");
  return (
    salt +
    createHash("sha256")
      .update(JSON.stringify([salt, path, id]))
      .digest("hex")
  );
}

export function exportFor(db: DatabaseSync, path: string, binding: string, mode: string) {
  function check() {
    if (!/^[a-f0-9]{96}$/.test(binding) || bind(db, path, binding.slice(0, 32)) !== binding)
      throw new Error("Desktop learner changed");
  }
  db.exec("BEGIN");
  let result;
  try {
    check();
    if (mode === "lessons") result = snapshot(db);
    else if (mode === "read-only") result = cardPreview(db);
    else throw new Error("Unknown local mode");
  } finally {
    db.exec("ROLLBACK");
  }
  check();
  return result;
}

function selected(path: string, approval: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (bind(db, path, approval.slice(0, 32)) !== approval) throw new Error("Changed learner");
  } finally {
    db.close();
  }
}

// Keep the launcher pipe open. End the simulator session on a switch, a missing
// workspace, or a closed parent pipe. No learner information goes on the wire.
async function watch(path: string) {
  const chunks = process.stdin.iterator({ destroyOnReturn: false });
  let approval = "";
  for await (const part of chunks) {
    approval += part.toString();
    if (approval.length >= 96) break;
  }
  if (!/^[a-f0-9]{96}$/.test(approval)) throw new Error();
  selected(path, approval);
  process.stdout.write("ready\n");
  const timer = setInterval(() => {
    try {
      selected(path, approval);
    } catch {
      clearInterval(timer);
      process.stdin.destroy();
    }
  }, 2000);
  process.stdin.once("end", () => clearInterval(timer));
  process.stdin.resume();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.env.OM_LOCAL_CARD;
    if (!(mode === "lessons" || mode === "read-only") || process.stdout.isTTY) throw new Error();
    const path = mobilePath();
    if (process.argv[2] === "--watch") await watch(path);
    else {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF");
        const result =
          process.argv[2] === "--bind"
            ? bind(db, path)
            : exportFor(db, path, readFileSync(0, "utf8").trim(), mode);
        process.stdout.write(result);
      } finally {
        db.close();
      }
    }
  } catch {
    process.exitCode = 1;
  }
}
