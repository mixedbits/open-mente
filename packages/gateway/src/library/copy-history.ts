import { createHash } from "node:crypto";
import { StateError, type Store } from "../state/store.ts";
import { applyChange, ChangeOpSchema, ChangeRefused, type ChangeOp } from "./copy-changes.ts";
import { getSnapshot, snapshotText, type Block, type Snapshot } from "./reader.ts";
import { wordCount } from "./tables.ts";

/**
 * The changes made to a reader's copy (RT2, D138): kept in order, each with the copy before it, so **Undo** puts back
 * the last. The original is never changed; a copy that has none (a PDF or a paste) keeps its first reading as its
 * original at its first change, so it can be shown as it was read.
 */

export interface CopyChange {
  id: number;
  ops: ChangeOp[];
  /** What it did, in plain words. */
  lines: string[];
  madeAt: string;
}

/** Which copy a change was proposed against: a change is only made to that copy. */
export function copyVersion(blocks: Block[]): string {
  return createHash("sha256").update(JSON.stringify(blocks)).digest("hex").slice(0, 24);
}

/** The changes made to a copy, oldest first. */
export function copyChanges(store: Store, sourceId: number): CopyChange[] {
  return store.db
    .all<{ id: number; ops: string; lines: string; made_at: string }>("SELECT id, ops, lines, made_at FROM snapshot_changes WHERE source_id = ? ORDER BY id", sourceId)
    .map((r) => ({ id: r.id, ops: ChangeOpSchema.array().parse(JSON.parse(r.ops)), lines: JSON.parse(r.lines) as string[], madeAt: r.made_at }));
}

/** Make a change the learner clicked **Make it** on. Its operations are checked again here, against the copy as it is now. */
export function makeChange(store: Store, sourceId: number, ops: ChangeOp[], version: string, now = new Date()): Snapshot {
  return store.db.tx(() => {
    const snapshot = currentCopy(store, sourceId);
    if (copyVersion(snapshot.blocks) !== version) throw new StateError("conflict", "The copy has changed since this was proposed. Ask for the fix again.");
    let result;
    try {
      result = applyChange(snapshot.blocks, ops);
    } catch (err) {
      if (err instanceof ChangeRefused) throw new StateError("invalid", `This change can't be made: ${err.message}`);
      throw err;
    }
    if (!result.blocks.some((b) => b.text)) throw new StateError("invalid", "This change would leave the copy with no text.");
    if (!snapshot.original) store.db.run("INSERT INTO snapshot_originals (source_id, html) VALUES (?, ?)", sourceId, readingAsPage(snapshot.title, snapshot.blocks));
    store.db.run(
      "INSERT INTO snapshot_changes (source_id, ops, before, lines, made_at) VALUES (?, ?, ?, ?, ?)",
      sourceId,
      // As made: a split at the offset it was made at.
      JSON.stringify(result.applied),
      JSON.stringify(snapshot.blocks),
      JSON.stringify(result.lines),
      now.toISOString(),
    );
    putBlocks(store, sourceId, snapshot.blocks, result.blocks);
    return getSnapshot(store, sourceId)!;
  });
}

/** Put back the copy as it was before its last change, when it is still the copy `version` names. The original stays as it is. */
export function undoChange(store: Store, sourceId: number, version: string): Snapshot {
  return store.db.tx(() => {
    const snapshot = currentCopy(store, sourceId);
    if (copyVersion(snapshot.blocks) !== version) throw new StateError("conflict", "Changed elsewhere; reload to see it.");
    const last = store.db.get<{ id: number; before: string }>("SELECT id, before FROM snapshot_changes WHERE source_id = ? ORDER BY id DESC LIMIT 1", sourceId);
    if (!last) throw new StateError("conflict", "This copy has no change to undo.");
    putBlocks(store, sourceId, snapshot.blocks, JSON.parse(last.before) as Block[]);
    store.db.run("DELETE FROM snapshot_changes WHERE id = ?", last.id);
    return getSnapshot(store, sourceId)!;
  });
}

/**
 * Put back the copy as it was first read, before any change (RT3): one step, when it is still the copy `version`
 * names. Every change is let go of; the original stays as it is.
 */
export function undoAllChanges(store: Store, sourceId: number, version: string): Snapshot {
  return store.db.tx(() => {
    const snapshot = currentCopy(store, sourceId);
    if (copyVersion(snapshot.blocks) !== version) throw new StateError("conflict", "Changed elsewhere; reload to see it.");
    const first = store.db.get<{ before: string }>("SELECT before FROM snapshot_changes WHERE source_id = ? ORDER BY id LIMIT 1", sourceId);
    if (!first) throw new StateError("conflict", "This copy has no change to undo.");
    putBlocks(store, sourceId, snapshot.blocks, JSON.parse(first.before) as Block[]);
    store.db.run("DELETE FROM snapshot_changes WHERE source_id = ?", sourceId);
    return getSnapshot(store, sourceId)!;
  });
}

/** A change as kept: the copy before it, its operations as made, and when. */
export interface PastChange {
  before: Block[];
  ops: ChangeOp[];
  madeAt: string;
}

/** The changes made to a copy, oldest first, each with the copy before it: the first one's is the copy as first read. */
export function copyHistory(store: Store, sourceId: number): PastChange[] {
  return store.db
    .all<{ ops: string; before: string; made_at: string }>("SELECT ops, before, made_at FROM snapshot_changes WHERE source_id = ? ORDER BY id", sourceId)
    .map((r) => ({ before: JSON.parse(r.before) as Block[], ops: ChangeOpSchema.array().parse(JSON.parse(r.ops)), madeAt: r.made_at }));
}

function currentCopy(store: Store, sourceId: number): Snapshot {
  const snapshot = getSnapshot(store, sourceId);
  if (!snapshot) throw new StateError("not_found", "This resource has no saved copy.");
  return snapshot;
}

/** The copy's new blocks. The passage facts are checked against follows them, as when a copy is saved, unless it's text the learner pasted themselves. */
function putBlocks(store: Store, sourceId: number, before: Block[], after: Block[]): void {
  store.db.run("UPDATE snapshots SET blocks = ?, words = ? WHERE source_id = ?", JSON.stringify(after), after.reduce((n, b) => n + wordCount(b.text), 0), sourceId);
  const passage = (blocks: Block[]) => snapshotText(blocks).slice(0, 60_000).trim();
  store.db.run("UPDATE library_sources SET excerpt = ? WHERE id = ? AND trim(excerpt) = ?", passage(after), sourceId, passage(before));
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => ESCAPES[ch]!).replace(/\0/g, "");

const PAGE_STYLE =
  "body{font:17px/1.6 Georgia,serif;max-width:42em;margin:2em auto;padding:0 1em;color:#222;background:#fff}" +
  "table{border-collapse:collapse;margin:1em 0}th,td{border:1px solid #bbb;padding:.2em .5em;text-align:left}" +
  "blockquote{margin-left:1.5em;color:#444}pre{white-space:pre-wrap}figcaption{color:#555;font-style:italic}";

/**
 * A copy as it was read, as a page to show as its original: every block written from its text, escaped, with no
 * script, link or address in it. Without `</body>`, as the gateway expects of an original.
 */
export function readingAsPage(title: string, blocks: Block[]): string {
  const body = blocks.map(blockHtml).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>${PAGE_STYLE}</style></head><body>\n${body}\n`;
}

function blockHtml(block: Block): string {
  const text = escape(block.text);
  if (block.type === "heading") return `<h2>${text}</h2>`;
  if (block.type === "quote") return `<blockquote>${text}</blockquote>`;
  if (block.type === "code") return `<pre>${text}</pre>`;
  if (block.type === "item") return `<ul><li>${text}</li></ul>`;
  if (block.type === "figure") return text ? `<figure><figcaption>${text}</figcaption></figure>` : "";
  if (block.type === "table" && block.rows) return tableHtml(block);
  if (block.type === "table") return `<pre>${text}</pre>`;
  return `<p>${text}</p>`;
}

function tableHtml(block: Block): string {
  const head = block.head ?? 0;
  const rows = (block.rows ?? []).map((cells, r) => {
    const tag = (header: boolean) => (header || r < head ? "th" : "td");
    const tds = cells.map((cell) => {
      const spans = `${cell.columns ? ` colspan="${Number(cell.columns)}"` : ""}${cell.rows ? ` rowspan="${Number(cell.rows)}"` : ""}`;
      return `<${tag(!!cell.header)}${spans}>${escape(cell.text)}</${tag(!!cell.header)}>`;
    });
    return `<tr>${tds.join("")}</tr>`;
  });
  const caption = block.caption ? `<caption>${escape(block.caption)}</caption>` : "";
  return `<table>${caption}${rows.join("")}</table>`;
}
