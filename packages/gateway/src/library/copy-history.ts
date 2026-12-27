import { createHash } from "node:crypto";
import { StateError, type Store } from "../state/store.ts";
import { isGeneralCleanUp } from "../space/clean-up.ts";
import { applyChange, ChangeOpSchema, ChangeRefused, type ChangeMode, type ChangeOp } from "./copy-changes.ts";
import { toMarkdown, type Style, type Styled } from "./markdown.ts";
import { getSnapshot, isUnreadPaste, pastedBlocks, snapshotText, type Block, type Snapshot } from "./reader.ts";
import { wordCount } from "./tables.ts";

/**
 * The changes made to a reader's copy (RT2, D138): kept in order, each with the copy before it, so **Undo** puts back
 * the last. Each is a version of the copy (RT6), with what was asked and a line that sums it up; any version can be
 * restored, and a restore is a change of its own, so it can be undone and nothing is lost. The original is never
 * changed; a copy that has none (a PDF or a paste) keeps its first reading as its original at its first change, so it
 * can be shown as it was read.
 */

/** What a change was asked for with, and its line (RT6): kept with it as a version. */
export interface ChangeNote {
  asked: string | null;
  summary: string | null;
  /** How it was asked (RT8): its checks, made now and on a new copy. In the learner's own words when not said. */
  mode?: ChangeMode;
}
const NO_NOTE: ChangeNote = { asked: null, summary: null };

/** A version of the copy: as first read (id 0), or after a change (its id). */
export interface CopyVersion {
  id: number;
  at: string;
  /** What the learner asked for, in their words; null for the copy as first read or a change made another way. */
  asked: string | null;
  /** What it did, in a line: "Takes out text in another script from 42 paragraphs", "Restores the copy as first read". */
  summary: string;
  /** The version a restore put back; null for any other. */
  restores: number | null;
  current: boolean;
}

/** Which copy a change was proposed against: a change is only made to that copy. */
export function copyVersion(blocks: Block[]): string {
  return createHash("sha256").update(JSON.stringify(blocks)).digest("hex").slice(0, 24);
}

type ChangeRow = { id: number; ops: string; before: string; lines: string; made_at: string; asked: string | null; summary: string | null; restores: number | null };

function changeRows(store: Store, sourceId: number): ChangeRow[] {
  return store.db.all<ChangeRow>("SELECT id, ops, before, lines, made_at, asked, summary, restores FROM snapshot_changes WHERE source_id = ? ORDER BY id", sourceId);
}

/** A version's line: its summary, else what it did, else what it restored. */
function summaryOf(row: ChangeRow): string {
  if (row.summary) return row.summary;
  const lines = JSON.parse(row.lines) as string[];
  if (lines.length === 1) return lines[0]!;
  return `${lines.length} edits`;
}

/** The copy's versions, oldest first: the copy as first read, then one for each change (a restore too). */
export function copyVersions(store: Store, sourceId: number): CopyVersion[] {
  const snapshot = currentCopy(store, sourceId);
  const rows = changeRows(store, sourceId);
  const first: CopyVersion = { id: 0, at: snapshot.retrievedAt, asked: null, summary: snapshot.via === "paste" ? "Text you pasted" : "Saved from the page", restores: null, current: rows.length === 0 };
  const changes = rows.map((r, i): CopyVersion => ({ id: r.id, at: r.made_at, asked: r.asked, summary: summaryOf(r), restores: r.restores, current: i === rows.length - 1 }));
  return [first, ...changes];
}

/** The version the copy is now: its last change's, or 0 for the copy as first read. */
export function lastVersionId(store: Store, sourceId: number): number {
  return store.db.get<{ id: number }>("SELECT id FROM snapshot_changes WHERE source_id = ? ORDER BY id DESC LIMIT 1", sourceId)?.id ?? 0;
}

/** A version's blocks: the copy before the change after it, or the copy now for the last. */
export function versionBlocks(store: Store, sourceId: number, id: number): Block[] {
  const snapshot = currentCopy(store, sourceId);
  const rows = changeRows(store, sourceId);
  const at = id === 0 ? -1 : rows.findIndex((r) => r.id === id);
  if (id !== 0 && at < 0) throw new StateError("not_found", "That version of the copy isn't kept.");
  const next = rows[at + 1];
  return next ? (JSON.parse(next.before) as Block[]) : snapshot.blocks;
}

/**
 * Put back an earlier version of the copy, when it is still the copy `version` names. It is saved as a version of its
 * own, with no operations, so Undo takes it back.
 */
export function restoreVersion(store: Store, sourceId: number, id: number, version: string, now = new Date()): Snapshot {
  return store.db.tx(() => {
    const snapshot = currentCopy(store, sourceId);
    if (copyVersion(snapshot.blocks) !== version) throw new StateError("conflict", "Changed elsewhere; reload to see it.");
    const blocks = versionBlocks(store, sourceId, id);
    if (copyVersion(blocks) === version) throw new StateError("conflict", "The copy is already this version.");
    const summary = id === 0 ? "Restores the copy as first read" : `Restores the version of ${versionDay(store, id)}`;
    store.db.run(
      "INSERT INTO snapshot_changes (source_id, ops, before, lines, made_at, asked, summary, restores) VALUES (?, '[]', ?, ?, ?, NULL, ?, ?)",
      sourceId,
      JSON.stringify(snapshot.blocks),
      JSON.stringify([summary]),
      now.toISOString(),
      summary,
      id,
    );
    putBlocks(store, sourceId, snapshot.blocks, blocks);
    return getSnapshot(store, sourceId)!;
  });
}

/** When a change was made, as a restore's line names it: "2026-12-17 07:20". */
function versionDay(store: Store, id: number): string {
  const row = store.db.get<{ made_at: string }>("SELECT made_at FROM snapshot_changes WHERE id = ?", id);
  return row ? row.made_at.slice(0, 16).replace("T", " ") : `change ${id}`;
}

/** Make a change: its operations are checked again here, against the copy as it is now. `note`: what was asked, and its line (RT6). */
export function makeChange(store: Store, sourceId: number, ops: ChangeOp[], version: string, now = new Date(), note: ChangeNote = NO_NOTE): Snapshot {
  return store.db.tx(() => {
    const snapshot = currentCopy(store, sourceId);
    if (copyVersion(snapshot.blocks) !== version) throw new StateError("conflict", "The copy has changed since this was proposed. Ask for the fix again.");
    let result;
    try {
      result = applyChange(snapshot.blocks, ops, note.mode ?? "asked");
    } catch (err) {
      if (err instanceof ChangeRefused) throw new StateError("invalid", `This change can't be made: ${err.message}`);
      throw err;
    }
    if (!result.blocks.some((b) => b.text)) throw new StateError("invalid", "This change would leave the copy with no text.");
    keepOriginal(store, snapshot);
    store.db.run(
      "INSERT INTO snapshot_changes (source_id, ops, before, lines, made_at, asked, summary, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      sourceId,
      // As made: a split at the offset it was made at.
      JSON.stringify(result.applied),
      JSON.stringify(snapshot.blocks),
      JSON.stringify(result.lines),
      now.toISOString(),
      note.asked,
      note.summary,
      note.mode ?? "asked",
    );
    putBlocks(store, sourceId, snapshot.blocks, result.blocks);
    return getSnapshot(store, sourceId)!;
  });
}

/**
 * The learner's own edit of a pasted copy (MD1): its text as Markdown, written over the copy when it is still the one
 * `version` names. Kept as a version with no operations, so Undo takes it back. A block left as it was stays marked as
 * the tutor's when it was.
 */
export function writeCopy(store: Store, sourceId: number, markdown: string, version: string, now = new Date()): Snapshot {
  return store.db.tx(() => {
    const snapshot = currentCopy(store, sourceId);
    if (snapshot.via !== "paste") throw new StateError("invalid", "Only text you pasted or added as a file can be edited here.");
    if (copyVersion(snapshot.blocks) !== version) throw new StateError("conflict", "The text changed while you were editing it. Copy what you wrote, then open Edit text again.");
    const asPasted = isUnreadPaste(store, sourceId);
    const written = (b: Block, old = false) => `${b.type} ${toMarkdown([b], old)}`;
    const tutors = new Set(snapshot.blocks.filter((b) => b.tutor).map((b) => written(b, asPasted)));
    const blocks = pastedBlocks(markdown).map((b): Block => (tutors.has(written(b)) ? { ...b, tutor: true } : b));
    if (!blocks.some((b) => b.text)) throw new StateError("invalid", "There's no text to save.");
    if (toMarkdown(blocks) === toMarkdown(snapshot.blocks, asPasted) && blocks.length === snapshot.blocks.length) return snapshot;
    keepOriginal(store, snapshot);
    store.db.run(
      "INSERT INTO snapshot_changes (source_id, ops, before, lines, made_at, asked, summary) VALUES (?, '[]', ?, ?, ?, NULL, ?)",
      sourceId,
      JSON.stringify(snapshot.blocks),
      JSON.stringify([YOUR_EDIT]),
      now.toISOString(),
      YOUR_EDIT,
    );
    putBlocks(store, sourceId, snapshot.blocks, blocks);
    store.db.run("UPDATE snapshots SET markdown = 1 WHERE source_id = ?", sourceId);
    return getSnapshot(store, sourceId)!;
  });
}
const YOUR_EDIT = "Your edit of the text";

/** A copy with no original (a PDF or a paste) keeps its first reading as one, at its first change. */
function keepOriginal(store: Store, snapshot: Snapshot): void {
  if (!snapshot.original) store.db.run("INSERT INTO snapshot_originals (source_id, html) VALUES (?, ?)", snapshot.sourceId, readingAsPage(snapshot.title, snapshot.blocks));
}

/**
 * How a kept change was asked: as it was saved, or, for one made before that was kept (RT8), worked out from what was
 * asked. One with nothing asked was made under the strict checks every change had then.
 */
export function modeOf(mode: string | null, asked: string | null): ChangeMode {
  if (mode === "asked" || mode === "clean_up") return mode;
  if (asked === null || isGeneralCleanUp(asked)) return "clean_up";
  return "asked";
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

/** A change as kept: the copy before it, its operations as made, and when. */
export interface PastChange {
  before: Block[];
  ops: ChangeOp[];
  madeAt: string;
}

/**
 * The changes that made the copy as it is now, oldest first, each with the copy before it: the first one's is the copy
 * as first read. A restore puts back the changes of the version it restored in place of those since (RT6).
 */
export function copyHistory(store: Store, sourceId: number): PastChange[] {
  const rows = changeRows(store, sourceId);
  return lineageOf(rows).map((r) => ({ before: JSON.parse(r.before) as Block[], ops: ChangeOpSchema.array().parse(JSON.parse(r.ops)), madeAt: r.made_at }));
}

/** The ids of the changes that made the copy as it is now, oldest first (a restore's own row isn't one). */
export function lineageIds(store: Store, sourceId: number): number[] {
  return lineageOf(changeRows(store, sourceId)).map((r) => r.id);
}

/**
 * The rows that made each version: a change adds itself to the version before it; a restore takes the restored
 * version's; the learner's own edit (no operations) is a copy to begin from again, as one first read is.
 */
function lineageOf(rows: ChangeRow[]): ChangeRow[] {
  const made = new Map<number, ChangeRow[]>([[0, []]]);
  let last: ChangeRow[] = [];
  for (const row of rows) {
    if (row.restores !== null) last = [...(made.get(row.restores) ?? [])];
    else last = row.ops === "[]" ? [] : [...last, row];
    made.set(row.id, last);
  }
  return last;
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

/** A link's address isn't in the page: only that its words were one. */
const STYLE_TAGS: Record<Style["as"], string> = { bold: "b", italic: "i", strike: "s", code: "code", link: "u" };

/** Text escaped, its styled runs in tags: cut wherever a style starts or ends, so every tag closes in its own piece. */
function styledHtml({ text, styles = [] }: Styled): string {
  const cuts = [...new Set([0, text.length, ...styles.flatMap((s) => [s.from, s.to])])].sort((a, b) => a - b);
  return cuts.slice(1).map((to, i) => {
    const from = cuts[i]!;
    const tags = styles.filter((s) => s.from <= from && s.to >= to).map((s) => STYLE_TAGS[s.as]);
    return `${tags.map((t) => `<${t}>`).join("")}${escape(text.slice(from, to))}${tags.reverse().map((t) => `</${t}>`).join("")}`;
  }).join("");
}

function blockHtml(block: Block): string {
  const text = styledHtml(block);
  if (block.type === "heading") return `<h${block.level ?? 2}>${text}</h${block.level ?? 2}>`;
  if (block.type === "quote") return `<blockquote>${text}</blockquote>`;
  if (block.type === "code") return `<pre>${text}</pre>`;
  if (block.type === "item") {
    const list = block.number === undefined ? ["<ul>", "</ul>"] : [`<ol start="${Number(block.number)}">`, "</ol>"];
    return `${"<ul>".repeat(block.depth ?? 0)}${list[0]}<li>${text}</li>${list[1]}${"</ul>".repeat(block.depth ?? 0)}`;
  }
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
      return `<${tag(!!cell.header)}${spans}>${styledHtml(cell)}</${tag(!!cell.header)}>`;
    });
    return `<tr>${tds.join("")}</tr>`;
  });
  const caption = block.caption ? `<caption>${escape(block.caption)}</caption>` : "";
  return `<table>${caption}${rows.join("")}</table>`;
}
