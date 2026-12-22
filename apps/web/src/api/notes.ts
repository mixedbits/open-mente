import { figureWords, withoutOpenFigure } from "@openmente/plugin-sdk";
import { hasDrawing, read, still } from "@openmente/sketch";
import type { renderFigure } from "figurefactory";
import { fencedBlocks, textParts, type TextPart } from "@openmente/sketch/fences";
import { figureStill, loadFigureEngine, svgDataUrl } from "../figureBlock.ts";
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
export type NoteInput = Partial<Pick<Note, "title" | "doc" | "tutorReads" | "notebookId" | "answered">> & { quote?: string; origin?: NoteOrigin; kind?: "note" | "question"; /** The note's `updatedAt` the doc was edited from (PT2). */ base?: string };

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

/** A fenced block's picture, when it is a sketch, or a figure with the engine at hand; else null (kept as written). */
function pictureOf(code: string, sketch: boolean, render: typeof renderFigure | null): Record<string, unknown> | null {
  if (sketch) return sketchImage(code);
  if (render) return figureImage(render, code);
  return null;
}

/**
 * How much of a note its kept pictures may take, in characters: a note is at most 3,000,000 (the gateway's
 * `MAX_DOC_CHARS`, pasted images included), so a figure whose still would take more than what is left is kept as its
 * block instead, and the note can still be saved.
 */
const PICTURES_CHARS = 2_000_000;

/** Said under a figure kept as its block because its picture was too large. */
export const FIGURE_TOO_LARGE = "(This figure is too large to keep as a picture; its spec is kept above.)";

/**
 * A figure kept in a note (FE4): its still, light, as it stands after its last step, as an image with its name. Null
 * for a block the engine refuses (kept as written). The SVG is the engine's, as an image: it can run nothing.
 */
function figureImage(render: typeof renderFigure, block: string): Record<string, unknown> | null {
  const drawn = figureStill(render, block, { theme: "light" });
  if (!drawn.ok) return null;
  return { type: "image", attrs: { src: svgDataUrl(drawn.svg), alt: drawn.alt } };
}

/**
 * Text written as a tutor writes it (paragraphs, lists, fenced code, **bold**, formulas between
 * `$…$`) as a note's document, so a reply kept in the notebook looks like the reply. A sketch is
 * kept as its picture (SK2), and a figure too (FE4) when the engine is given (`noteDoc` loads it).
 * Anything it doesn't recognise stays as plain text.
 */
export function textToDoc(text: string, render?: typeof renderFigure): Record<string, unknown> {
  type Node = Record<string, unknown>;
  let picturesLeft = PICTURES_CHARS;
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
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) content.push(paragraph(buf.join(" ")));
    buf = [];
  };
  /** Fenced code: kept exactly, formulas and all; a sketch or a figure as its picture, while the note has room for it. */
  const fenced = (part: Extract<TextPart, { kind: "fence" }>) => {
    flush();
    // A figure to work with is kept in words: a note has no plugin to draw it, and its rows aren't for reading.
    if (part.line && part.lang === "interactive") {
      content.push({ type: "paragraph", content: [{ type: "text", text: figureWords(part.body) }] });
      return;
    }
    const sketch = part.line && part.lang === "sketch";
    const figure = part.line && part.lang === "figure";
    const picture = pictureOf(part.body, sketch, figure && render ? render : null);
    const size = picture ? JSON.stringify(picture).length : 0;
    if (picture && size <= picturesLeft) {
      picturesLeft -= size;
      content.push(picture);
      return;
    }
    content.push({ type: "codeBlock", ...(part.body ? { content: [{ type: "text", text: part.body }] } : {}) });
    if (picture && figure) content.push({ type: "paragraph", content: [{ type: "text", text: FIGURE_TOO_LARGE }] });
  };
  /** Prose: paragraphs, lists and headings, line by line. */
  const prose = (written: string) => {
    for (const line of written.split("\n")) {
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
  };
  // Fences are read as the page and the gateway read them (`@openmente/sketch/fences`): one never closed is prose.
  for (const part of textParts(withoutOpenFigure(text).text)) {
    if (part.kind === "fence") fenced(part);
    else prose(part.text);
  }
  flush();
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** `textToDoc`, with FigureFactory loaded first when the text has a figure block (FE4), so the figure is kept as its picture. */
export async function noteDoc(text: string): Promise<Record<string, unknown>> {
  if (fencedBlocks(text, "figure").length === 0) return textToDoc(text);
  const { renderFigure } = await loadFigureEngine();
  return textToDoc(text, renderFigure);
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
/** Save what was typed, from the copy it was edited from: `stale` when the note had changed since (a page from the phone, PT2). */
export const saveNote = (id: number, input: NoteInput) => sendAs<{ note: Note; stale?: boolean }>("PUT", `/api/notes/${id}`, input);
/** Copy the text of a note's photos into it (PT2b): the note as it is after, how many were read and how many are left. */
export const readNotePhotos = (id: number) => sendAs<{ note: Note; read: number; left: number; /** Photos with nothing to copy. */ empty: number }>("POST", `/api/notes/${id}/read-photos`, {});
export const deleteNote = (id: number) => sendAs<{ ok: true }>("DELETE", `/api/notes/${id}`, {});
export const searchNotes = (q: string) => call<{ hits: NoteHit[] }>(`/api/notes?q=${encodeURIComponent(q)}`).then((r) => r.hits);
