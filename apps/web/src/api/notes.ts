import { hasDrawing, read, still } from "@openmente/sketch";
import { mathParts } from "../inlineMath.ts";
import { call, sendAs } from "./http.ts";

// Notebooks (NB1): the learner's notes, kept in the app.
export interface Notebook {
  id: number;
  /** "kept": the notes of a goal that was deleted. */
  kind: "general" | "goal" | "kept";
  title: string;
  goalSlug: string | null;
  /** The tutor may read this notebook. */
  tutorReads: boolean;
  notes: number;
  updatedAt: string | null;
}
export interface NoteOrigin {
  kind: "session" | "resource";
  label: string;
  sessionId?: string;
  conceptId?: string;
  resourceId?: number;
  /** Whose words the note holds when they aren't yours: a tutor reply you kept. */
  by?: "tutor";
  /** For a kept written answer: which of the session's check questions it answers. */
  check?: number;
  /** Where the passage was highlighted: the letters and digits just before and after it. */
  anchor?: { before: string; after: string };
}
export interface Note {
  id: number;
  notebookId: number;
  title: string;
  /** The editor's document. */
  doc: Record<string, unknown>;
  text: string;
  /** A passage the learner highlighted, and where. */
  quote: string | null;
  origin: NoteOrigin | null;
  tutorReads: boolean;
  /** "question": something you still want answered. "explanation": your own, kept from a written answer. */
  kind: "note" | "question" | "explanation";
  /** A question you've marked answered. */
  answered: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface NoteHit {
  id: number;
  notebookId: number;
  notebook: string;
  title: string;
  snippet: string;
  updatedAt: string;
}
export type NoteInput = Partial<Pick<Note, "title" | "doc" | "tutorReads" | "notebookId" | "answered">> & { quote?: string; origin?: NoteOrigin; kind?: "note" | "question" };

/**
 * A sketch kept in a note (SK2): its still, as it ends, as an image with its words (a note doesn't move). Null for a
 * block with nothing to draw. The SVG is built by the sketchbook from numbers and escaped labels only.
 */
function sketchImage(block: string): Record<string, unknown> | null {
  const scene = read(block);
  if (!hasDrawing(scene)) return null;
  const { svg, words } = still(scene);
  return { type: "image", attrs: { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt: words } };
}

/**
 * Text written as a tutor writes it (paragraphs, lists, fenced code, **bold**, formulas between
 * `$…$`) as a note's document, so a reply kept in the notebook looks like the reply. A sketch is
 * kept as its picture (SK2). Anything it doesn't recognise stays as plain text.
 */
export function textToDoc(text: string): Record<string, unknown> {
  type Node = Record<string, unknown>;
  const inline = (line: string): Node[] => {
    const out: Node[] = [];
    // Formulas first (a formula on its own line is kept inline), then bold in what's left. A price's "$" is text.
    const parts = line.split(/(\$\$[^$]+\$\$)/g).flatMap((p) => (/^\$\$[^$]+\$\$$/.test(p) ? [{ tex: p.slice(2, -2) }] : mathParts(p)));
    for (const found of parts) {
      if ("tex" in found) {
        out.push({ type: "math", attrs: { tex: found.tex.replace(/\s+/g, " ").trim() } });
        continue;
      }
      const part = found.text;
      for (const piece of part.split(/(\*\*(?:\*(?!\*)|[^*\n])+?\*\*)/g)) {
        if (!piece) continue;
        const bold = /^\*\*(?:\*(?!\*)|[^*\n])+?\*\*$/.test(piece);
        out.push({ type: "text", text: bold ? piece.slice(2, -2) : piece, ...(bold ? { marks: [{ type: "bold" }] } : {}) });
      }
    }
    return out;
  };
  const paragraph = (line: string): Node => ({ type: "paragraph", ...(line.trim() ? { content: inline(line.trim()) } : {}) });
  const item = (line: string): Node => ({ type: "listItem", content: [paragraph(line)] });

  const content: Node[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) content.push(paragraph(buf.join(" ")));
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      // Fenced code: kept exactly, formulas and all; a sketch as its picture.
      flush();
      const sketch = /^\s*```sketch\s*$/i.test(line);
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]!); i++) code.push(lines[i]!);
      const picture = sketch ? sketchImage(code.join("\n")) : null;
      if (picture) content.push(picture);
      else content.push({ type: "codeBlock", ...(code.join("\n") ? { content: [{ type: "text", text: code.join("\n") }] } : {}) });
      continue;
    }
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      flush();
      const type = bullet ? "bulletList" : "orderedList";
      const last = content[content.length - 1];
      if (last?.type === type) (last.content as Node[]).push(item((bullet ?? numbered)![1]!));
      else content.push({ type, content: [item((bullet ?? numbered)![1]!)] });
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      content.push({ type: "heading", attrs: { level: 3 }, content: inline(heading[1]!.trim()) });
      continue;
    }
    if (!line.trim()) flush();
    else buf.push(line.trim());
  }
  flush();
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

export const listNotebooks = () => call<{ notebooks: Notebook[] }>("/api/notebooks").then((r) => r.notebooks);
/** A note in a list: its document is read when it's opened. */
export type NoteSummary = Omit<Note, "doc">;
export const getNotebook = (id: number) => call<{ notebook: Notebook; notes: NoteSummary[] }>(`/api/notebooks/${id}`);
export const getGoalNotebook = (slug: string) => call<{ notebook: Notebook; notes: NoteSummary[] }>(`/api/goals/${encodeURIComponent(slug)}/notebook`);
export const getNote = (id: number) => call<{ note: Note }>(`/api/notes/${id}`).then((r) => r.note);
export const setNotebookTutorReads = (id: number, tutorReads: boolean) => sendAs<{ notebook: Notebook }>("PATCH", `/api/notebooks/${id}`, { tutorReads }).then((r) => r.notebook);
export const addNote = (notebookId: number, input: NoteInput) => sendAs<{ note: Note }>("POST", `/api/notebooks/${notebookId}/notes`, input).then((r) => r.note);
export const updateNote = (id: number, input: NoteInput) => sendAs<{ note: Note }>("PUT", `/api/notes/${id}`, input).then((r) => r.note);
export const deleteNote = (id: number) => sendAs<{ ok: true }>("DELETE", `/api/notes/${id}`, {});
export const searchNotes = (q: string) => call<{ hits: NoteHit[] }>(`/api/notes?q=${encodeURIComponent(q)}`).then((r) => r.hits);
