import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StateError, type Store } from "../state/store.ts";
import { courseDocsDir } from "./documents.ts";

/**
 * The files chosen with a course's CSV at Create (SC2c, D168): a row's cell that names a file ("week3-notes.pdf",
 * "readings/Week 3.PDF") is matched to the chosen file of that name, which is kept here until the roadmap is approved
 * and the learner presses Download: then it is read as a downloaded PDF is (SC2b), or kept as its text. Only the name
 * matches it: no name or folder in the file is used as a path here (D105).
 */

/** A goal keeps at most this many chosen files. */
export const MAX_CHOSEN_FILES = 100;

/** A cell's file name as it is matched: without its folder, in lower case. Null for a link. */
export function fileKey(address: string): string | null {
  if (/^https?:\/\//i.test(address.trim())) return null;
  const name = address.trim().split(/[\\/]/).pop()!.trim().toLowerCase();
  return name || null;
}

const pathOf = (home: string, goalId: string, key: string) => join(courseDocsDir(home, goalId), `chosen-${createHash("sha256").update(key).digest("hex").slice(0, 24)}.pdf`);

/** Keep a file chosen at Create: a PDF's bytes, or another file's text. Chosen again, it replaces the one kept. */
export async function keepChosenFile(store: Store, home: string, goalId: string, input: { name: string; pdf?: Uint8Array; text?: string }, now: Date): Promise<void> {
  const key = fileKey(input.name);
  if (!key) throw new StateError("invalid", "That is a link, not a file.");
  const had = store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM course_files WHERE goal_id = ? AND name != ?", goalId, key)!.n;
  if (had >= MAX_CHOSEN_FILES) throw new StateError("invalid", `A course keeps at most ${MAX_CHOSEN_FILES} chosen files.`);
  let file: string | null = null;
  if (input.pdf) {
    await mkdir(courseDocsDir(home, goalId), { recursive: true, mode: 0o700 });
    const path = pathOf(home, goalId, key);
    await writeFile(path, input.pdf, { mode: 0o600 });
    file = path.split(/[\\/]/).pop()!;
  }
  store.db.run(
    "INSERT INTO course_files (goal_id, name, title, file, text, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (goal_id, name) DO UPDATE SET title = excluded.title, file = excluded.file, text = excluded.text, created_at = excluded.created_at",
    goalId,
    key,
    input.name.trim().split(/[\\/]/).pop()!.slice(0, 300),
    file,
    input.pdf ? null : (input.text ?? ""),
    now.toISOString(),
  );
  if (!input.pdf) await rm(pathOf(home, goalId, key), { force: true });
}

/** The names of a goal's chosen files still waiting for their rows. */
export function chosenFileNames(store: Store, goalId: string): Set<string> {
  return new Set(store.db.all<{ name: string }>("SELECT name FROM course_files WHERE goal_id = ?", goalId).map((r) => r.name));
}

/** A chosen file, to read for its row: a PDF's bytes, or the text of another file. */
export async function chosenFile(store: Store, home: string, goalId: string, key: string): Promise<{ title: string; pdf: Uint8Array } | { title: string; text: string } | null> {
  const r = store.db.get<{ title: string; file: string | null; text: string | null }>("SELECT title, file, text FROM course_files WHERE goal_id = ? AND name = ?", goalId, key);
  if (!r) return null;
  if (r.file === null) return { title: r.title, text: r.text ?? "" };
  const bytes = await readFile(join(courseDocsDir(home, goalId), r.file)).catch(() => null);
  return bytes ? { title: r.title, pdf: bytes } : null;
}

/** A roadmap not made from the CSV was approved: no row will read the files chosen with it, so they are let go. */
export async function dropChosenFiles(store: Store, home: string, goalId: string): Promise<void> {
  const keys = [...chosenFileNames(store, goalId)];
  for (const key of keys) await dropChosenFile(store, home, goalId, key);
}

/** Its rows have it now (or it couldn't be read): the chosen file is let go. */
export async function dropChosenFile(store: Store, home: string, goalId: string, key: string): Promise<void> {
  store.db.run("DELETE FROM course_files WHERE goal_id = ? AND name = ?", goalId, key);
  await rm(pathOf(home, goalId, key), { force: true });
}
