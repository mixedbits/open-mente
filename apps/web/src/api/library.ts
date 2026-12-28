import { call, send, sendAs } from "./http.ts";
import { withKey } from "./token.ts";
import type { PromptChoice } from "./prompts.ts";
import type { FeatureUsage } from "./standing.ts";
import type { Estimate } from "./usage.ts";

// ---------- the library (N1) ----------

export type SourceKind = "text" | "paper" | "video" | "site" | "person" | "tool";
export interface SourceLink {
  conceptId: string;
  locator: string | null;
  /** Sessions on this concept assign this reading instead of a model-written lesson. */
  assign: boolean;
}
export interface LibrarySource {
  id: number;
  kind: SourceKind;
  title: string;
  url: string | null;
  note: string | null;
  excerpt: string | null;
  /** "suggested": proposed by the tutor; not used until you confirm it. */
  status: "active" | "suggested";
  createdAt: string;
  concepts: SourceLink[];
  /** Your assessment of it (N4), once made. */
  assessment: { response: string; score: number; feedback: string; answeredAt: string; originalScore: number | null; appealable: boolean } | null;
  /** Assigned as a reading but not assessed yet. */
  needsVetting: boolean;
  /** The question that vets this source. */
  vettingQuestion: string;
  /** Its saved copy to read in the app (RD1), if it has one. */
  snapshot?: Pick<Snapshot, "site" | "retrievedAt" | "words" | "via"> | null;
  /** The record of the suggestions it was made in (PX2); null when none was kept. */
  recordId?: number | null;
}
export type SourceInput = Pick<LibrarySource, "kind" | "title" | "url" | "note" | "excerpt"> & { concepts: { conceptId: string; locator?: string | null; assign?: boolean }[] };
/** A source as a session shows it. */
export interface SessionSource {
  id: number;
  kind: SourceKind;
  title: string;
  url: string | null;
  locator: string | null;
  note: string | null;
  /** It has a saved copy to read in the lesson (RL1a). */
  copy?: boolean;
  /** Its copy is a scan's pages, with no text (GU3a). */
  scan?: boolean;
}
const lib = (r: { sources: LibrarySource[] }) => r.sources;
export const getLibrary = (slug: string) => call<{ sources: LibrarySource[]; vettingRubric: string[]; usage: FeatureUsage; estimates: { suggest: Estimate; vet: Estimate } | null }>(`/api/goals/${encodeURIComponent(slug)}/library`);
export const assessSource = (id: number, response: string) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${id}/assess`, { response }).then(lib);
export const appealSourceAssessment = (id: number) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${id}/assess/appeal`, {}).then(lib);
export const addSource = (slug: string, s: SourceInput) => send<{ sources: LibrarySource[] }>("POST", `/api/goals/${encodeURIComponent(slug)}/library`, s).then(lib);
export const updateSource = (id: number, s: SourceInput) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${id}`, s).then(lib);
export const confirmSource = (id: number) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${id}/confirm`, {}).then(lib);
export const deleteSource = (id: number) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${id}/delete`, {}).then(lib);
/** `prompt` (PX4): the prompt chosen for **Suggest resources**; left out, a fresh one. */
export const suggestSources = (slug: string, prompt?: PromptChoice) =>
  send<{ sources: LibrarySource[]; suggested: number }>("POST", `/api/goals/${encodeURIComponent(slug)}/library/suggest`, prompt ? { prompt } : {});

// The reader (RD1): a saved copy of a web article, to read and highlight in.
export interface SnapshotBlock {
  /** "figure": an image saved with the copy; its text is how the page describes it (often nothing). */
  type: "heading" | "paragraph" | "quote" | "code" | "item" | "figure" | "table";
  /** What it says. A table's is the table in Markdown, under its caption. */
  text: string;
  /** Where its text is styled (MD1): places in `text`, which holds the words alone. */
  styles?: TextStyle[];
  /** A heading's level in its Markdown, an item's depth in its list and its number (none: a bullet). */
  level?: number;
  depth?: number;
  number?: number;
  /** Has formulas, as TeX between `$…$` (or `$$…$$` on their own line). */
  math?: true;
  /** A code block's language: "figure" is drawn by FigureFactory. */
  lang?: string;
  /** A figure's image, by its number among the copy's saved images. */
  image?: number;
  /** A table's caption, its rows, and how many of them at the top are headers (OV4). */
  caption?: string;
  rows?: TableCell[][];
  head?: number;
  /** Its words are the tutor's, written or reworded at the learner's request (RT8): marked in the reader. */
  tutor?: true;
}
export interface TextStyle {
  from: number;
  to: number;
  as: "bold" | "italic" | "strike" | "code" | "link";
  href?: string;
}
/** A table's cell: its text, formulas as TeX. */
export interface TableCell {
  text: string;
  styles?: TextStyle[];
  header?: true;
  /** How many columns and rows it covers, when more than one. */
  columns?: number;
  rows?: number;
}
/** Where a saved figure is served from (this computer; nothing is loaded from the web). */
/** `version` (when the copy was saved) keeps a new copy's figures from being shown as the old one's. */
export const snapshotImageUrl = (sourceId: number, image: number, version: string) => withKey(`/api/library/${sourceId}/snapshot/image/${image}?v=${encodeURIComponent(version)}`);
export interface Snapshot {
  sourceId: number;
  url: string | null;
  title: string;
  byline: string | null;
  site: string | null;
  published: string | null;
  retrievedAt: string;
  /** Downloaded from its link, or text you pasted. */
  via: "link" | "paste";
  /** Written by the research tutor. */
  tutor?: boolean;
  blocks: SnapshotBlock[];
  words: number;
  /** The page itself was saved with it, to be read as it looks (D135). */
  original: boolean;
  /** A course PDF kept with its file (SC2b): shown as its pages too (GU1a). */
  pdf?: boolean;
  /** The block of the copy each of its pages starts in, when found (PD1). */
  pageBlocks?: (number | null)[];
  /** A scan (GU3a): its pages are pictures, with no text; shown only as its pages. */
  scan?: boolean;
  /** What the copy left out of the page (PI1): plain text, never given to the tutor. */
  leftOut?: CopyLeftOut;
}
/** What a copy left out of its page (PI1): text it hid from its reader, and descriptions of pictures that couldn't be saved. */
export interface CopyLeftOut {
  hidden: string[];
  pictures: string[];
}
/** Where the saved page is served from, for its frame. `version`: as for figures. */
/** A course PDF kept for a resource, to draw as its pages (GU1a). */
export const pdfUrl = (sourceId: number) => `/api/library/${sourceId}/pdf`;
export const originalPageUrl = (sourceId: number, version: string) => withKey(`/api/library/${sourceId}/original?v=${encodeURIComponent(version)}`);
export interface SavedArticle {
  sourceId: number;
  title: string;
  words: number;
  site: string | null;
  retrievedAt: string;
}
/** Save a web article as a resource, with a copy to read. No model is called. */
export const addFromLink = (slug: string, url: string) => send<{ sources: LibrarySource[]; saved: SavedArticle }>("POST", `/api/goals/${encodeURIComponent(slug)}/library/link`, { url });
export interface Bookmark {
  block: number | null;
  fraction: number;
  words: string;
  before: string;
  after: string;
  page: number | null;
}
export const putBookmark = (id: number, url: string | null, mark: Bookmark) =>
  send<{ bookmark: Bookmark }>("PUT", `/api/library/${id}/bookmark`, { ...mark, url });
export const clearBookmark = (id: number) => sendAs("DELETE", `/api/library/${id}/bookmark`, {});
export const getSnapshot = (sourceId: number) => call<{ source: { id: number; title: string; url: string | null; goalSlug: string }; snapshot: Snapshot; bookmark: Bookmark | null }>(`/api/library/${sourceId}/snapshot`);
/** Download a resource's link (again) as its saved copy. */
export const refreshSnapshot = (sourceId: number) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${sourceId}/snapshot`, {}).then(lib);
/** Use pasted text as a resource's saved copy (for pages that can't be downloaded). */
export const pasteSnapshot = (sourceId: number, text: string) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${sourceId}/snapshot`, { text }).then(lib);

// Changes to a copy (RT2, RT6): the research tutor makes them in its conversation; each is a version of the copy, and
// Undo or any version puts the copy back.
/** A version of the copy: as first read (id 0), or after a change the tutor made (its id) or a restore. */
export interface CopyVersion {
  id: number;
  at: string;
  /** What you asked for, in your words; null for the copy as first read, or a change made another way. */
  asked: string | null;
  /** What it did, in a line. */
  summary: string;
  /** The version a restore put back; null for any other. */
  restores: number | null;
  current: boolean;
}
/** A copy's versions, and the version of the copy now: Undo and a restore name it. */
export interface CopyState {
  versions: CopyVersion[];
  version: string | null;
  /** The blocks changes touched, with what each read before (RT3). */
  marks: { block: number; before: string }[];
  /** Highlights on this copy that had to be found again: their words now, or null when their passage was taken out (RT3). */
  found: { noteId: number; quote: string | null }[];
}
/** A copy's versions and changed blocks, and, in a research space, the old copy's changes offered again (RT4). */
export const getCopyChanges = (sourceId: number) => call<CopyState & { replay: ReplayOffer | null }>(`/api/library/${sourceId}/changes`);
/** What a change asked of the tutor would cost, by what it is asked of; `tooLong` when it would need too many calls (RT3). Null with no model. */
export interface ChangeOffer {
  estimate: Estimate | null;
  model: string;
  calls: number;
  scope: string;
  /** How many copies it is sent whole, as a question is; 0 when it is asked on its own (RT9). */
  copies: number;
  tooLong: boolean;
}
/** What a change would cost; `withQuestion`: asked with a question, which puts the copy in the model's cache first (RT8). */
export const getChangeOffer = (sourceId: number, request: string, at: number | null, withQuestion = false) =>
  call<{ offer: ChangeOffer | null }>(`/api/library/${sourceId}/changes/estimate?request=${encodeURIComponent(request)}${at === null ? "" : `&at=${at}`}${withQuestion ? "&with=question" : ""}`).then((r) => r.offer);
/** Undo the last change to the copy `version` names: one changed elsewhere since is refused. */
export const undoCopyChange = (sourceId: number, version: string) => send<CopyState & { snapshot: Snapshot }>("POST", `/api/library/${sourceId}/changes/undo`, { version });
/** A pasted copy as Markdown, to edit (MD1), and which copy it is. */
/** A pasted copy's text being edited (MD1): as it was read, from which copy, and as written so far. */
export interface TextDraft {
  text: string;
  version: string;
  draft?: string;
}
export const getCopyText = (sourceId: number) => call<{ text: string; version: string }>(`/api/library/${sourceId}/changes/text`);
/** The learner's edit of it, saved when the copy is still the one `version` names: a version of its own, so Undo takes it back. */
export const putCopyText = (sourceId: number, text: string, version: string) => send<CopyState & { snapshot: Snapshot }>("PUT", `/api/library/${sourceId}/changes/text`, { text, version });
/** A version's text (RT6). */
export const getCopyVersion = (sourceId: number, id: number) => call<{ blocks: SnapshotBlock[] }>(`/api/library/${sourceId}/changes/versions/${id}`).then((r) => r.blocks);
/** Put back a version, when the copy is still the one `version` names: saved as a version of its own, so Undo takes it back. */
export const restoreCopyVersion = (sourceId: number, id: number, version: string) => send<CopyState & { snapshot: Snapshot }>("POST", `/api/library/${sourceId}/changes/versions/${id}/restore`, { version });

// A new copy (RT4).
/** The old copy's changes offered to a new copy: each operation, and why it doesn't fit (null when it does). No model call. */
export interface ReplayOffer {
  version: string;
  /** How many of the old copy's edits fit, and each edit with why it doesn't (null when it does). */
  fit: number;
  outcomes: { line: string; refused: string | null }[];
  /** How many changes the old copy had, and how many of them fit, whole or in part. */
  changes: number;
  fitChanges: number;
}
/** Make the old copy's changes that fit, when the copy is still the one `version` names. */
export const replayCopyChanges = (sourceId: number, version: string) => send<CopyState & { snapshot: Snapshot }>("POST", `/api/library/${sourceId}/changes/replay`, { version });
/** Leave the old copy's changes: they are no longer offered. */
export const leaveCopyChanges = (sourceId: number) => sendAs<{ replay: null }>("DELETE", `/api/library/${sourceId}/changes/replay`, {});
