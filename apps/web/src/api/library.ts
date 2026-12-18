import { call, send, sendAs } from "./http.ts";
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
  /** Has formulas, as TeX between `$…$` (or `$$…$$` on their own line). */
  math?: true;
  /** A figure's image, by its number among the copy's saved images. */
  image?: number;
  /** A table's caption, its rows, and how many of them at the top are headers (OV4). */
  caption?: string;
  rows?: TableCell[][];
  head?: number;
}
/** A table's cell: its text, formulas as TeX. */
export interface TableCell {
  text: string;
  header?: true;
  /** How many columns and rows it covers, when more than one. */
  columns?: number;
  rows?: number;
}
/** Where a saved figure is served from (this computer; nothing is loaded from the web). */
/** `version` (when the copy was saved) keeps a new copy's figures from being shown as the old one's. */
export const snapshotImageUrl = (sourceId: number, image: number, version: string) => `/api/library/${sourceId}/snapshot/image/${image}?v=${encodeURIComponent(version)}`;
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
  blocks: SnapshotBlock[];
  words: number;
  /** The page itself was saved with it, to be read as it looks (D135). */
  original: boolean;
}
/** Where the saved page is served from, for its frame. `version`: as for figures. */
export const originalPageUrl = (sourceId: number, version: string) => `/api/library/${sourceId}/original?v=${encodeURIComponent(version)}`;
export interface SavedArticle {
  sourceId: number;
  title: string;
  words: number;
  site: string | null;
  retrievedAt: string;
}
/** Save a web article as a resource, with a copy to read. No model is called. */
export const addFromLink = (slug: string, url: string) => send<{ sources: LibrarySource[]; saved: SavedArticle }>("POST", `/api/goals/${encodeURIComponent(slug)}/library/link`, { url });
export const getSnapshot = (sourceId: number) => call<{ source: { id: number; title: string; url: string | null; goalSlug: string }; snapshot: Snapshot }>(`/api/library/${sourceId}/snapshot`);
/** Download a resource's link (again) as its saved copy. */
export const refreshSnapshot = (sourceId: number) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${sourceId}/snapshot`, {}).then(lib);
/** Use pasted text as a resource's saved copy (for pages that can't be downloaded). */
export const pasteSnapshot = (sourceId: number, text: string) => send<{ sources: LibrarySource[] }>("POST", `/api/library/${sourceId}/snapshot`, { text }).then(lib);

// Changes to a copy (RT2): the tutor proposes operations on selected blocks; Make it makes them; Undo puts back the last.
/** An operation on a copy's blocks, as the gateway checks and makes it. Sent back as it came. */
export type ChangeOp = { op: string; [field: string]: unknown };
export interface CopyChange {
  id: number;
  /** What it did, in plain words. */
  lines: string[];
  madeAt: string;
}
export interface FixProposal {
  /** The copy it was made for. */
  version: string;
  from: number;
  to: number;
  /** The tutor's words. */
  reason: string;
  /** What Make it makes: the operations that passed the checks. */
  ops: ChangeOp[];
  /** Each operation proposed, and why it was refused when it was. */
  outcomes: { line: string; refused: string | null }[];
  /** The text it takes out. */
  taken: string[];
  /** The author's own text it takes out whole, each sentence or block (RT4): shown first. */
  authorText?: string[];
  before: SnapshotBlock[];
  after: SnapshotBlock[];
  /** A change asked for in the conversation (RT3): what it was asked of ("the whole copy", a section). */
  scope?: string;
  /** What it changes, counted: "Takes out text in another script from 42 paragraphs". */
  summary?: string;
  /** Each changed passage, before and after. */
  parts?: { before: SnapshotBlock[]; after: SnapshotBlock[] }[];
  /** The parts of the copy whose reply couldn't be read, in a line; null when every part was read. */
  missed?: string | null;
}
/** A copy's changes, and the version of the copy they lead to: Undo names it. */
export interface CopyState {
  changes: CopyChange[];
  version: string | null;
  /** The blocks changes touched, with what each read before (RT3). */
  marks: { block: number; before: string }[];
  /** Highlights on this copy that had to be found again: their words now, or null when their passage was taken out (RT3). */
  found: { noteId: number; quote: string | null }[];
}
/** The changes made to a copy, and, in a research space, what Fix the text costs, its clean-up and the old copy's changes offered again (RT4). */
export const getCopyChanges = (sourceId: number) =>
  call<CopyState & { fix: { estimate: Estimate | null; model: string } | null; cleanUp: { offer: ChangeOffer | null; status: CleanUpStatus | null } | null; replay: ReplayOffer | null }>(`/api/library/${sourceId}/changes`);
/** What Propose this change would cost for a request, by what it is asked of; `tooLong` when it would need too many calls (RT3). Null with no model. */
export interface ChangeOffer {
  estimate: Estimate | null;
  model: string;
  calls: number;
  scope: string;
  tooLong: boolean;
}
export const getChangeOffer = (sourceId: number, request: string, at: number | null) =>
  call<{ offer: ChangeOffer | null }>(`/api/library/${sourceId}/changes/estimate?request=${encodeURIComponent(request)}${at === null ? "" : `&at=${at}`}`).then((r) => r.offer);
/** Ask the tutor how to fix blocks `from` to `to`. Nothing is changed. */
export const proposeFix = (sourceId: number, from: number, to: number, problem: string) =>
  send<{ proposal: FixProposal }>("POST", `/api/library/${sourceId}/changes/propose`, { from, to, ...(problem.trim() ? { problem: problem.trim() } : {}) }).then((r) => r.proposal);
/** Make it: the proposal's operations, checked again against the copy it was made for. */
export const makeCopyChange = (sourceId: number, proposal: Pick<FixProposal, "ops" | "version">) =>
  send<CopyState & { snapshot: Snapshot }>("POST", `/api/library/${sourceId}/changes`, { ops: proposal.ops, version: proposal.version });
/** A change asked for in the conversation (RT3): proposed part by part. `at`: the block being read. Nothing is changed. */
export const requestCopyChange = (sourceId: number, request: string, at: number | null) =>
  send<{ proposal: FixProposal }>("POST", `/api/library/${sourceId}/changes/request`, { request, at }).then((r) => r.proposal);
/** Undo all: the copy as first read again, when it is still the copy `version` names (RT3). */
export const undoAllCopyChanges = (sourceId: number, version: string) => send<CopyState & { snapshot: Snapshot }>("POST", `/api/library/${sourceId}/changes/undo-all`, { version });
/** Undo the last change to the copy `version` names: one changed elsewhere since is refused. */
export const undoCopyChange = (sourceId: number, version: string) => send<CopyState & { snapshot: Snapshot }>("POST", `/api/library/${sourceId}/changes/undo`, { version });

// The whole copy cleaned up, and a new copy (RT4).
/** Where a copy's clean-up is: running (parts done, of how many), ready with its proposal, or failed with why. */
export type CleanUpStatus =
  | { state: "running"; done: number; total: number; instructions: string | null }
  | { state: "ready"; proposal: FixProposal; instructions: string | null }
  | { state: "failed"; error: string; instructions: string | null };
/** What Clean up this copy would cost, for what the learner says to clean (nothing: a general clean-up). Null with no model. */
export const getCleanUpOffer = (sourceId: number, instructions: string) =>
  call<{ offer: ChangeOffer | null }>(`/api/library/${sourceId}/changes/clean-up/estimate?instructions=${encodeURIComponent(instructions)}`).then((r) => r.offer);
/** Clean up this copy, in the background. Nothing is changed: its proposal is made with makeCopyChange. */
export const startCleanUp = (sourceId: number, instructions: string) =>
  send<{ cleanUp: CleanUpStatus }>("POST", `/api/library/${sourceId}/changes/clean-up`, instructions.trim() ? { instructions: instructions.trim() } : {}).then((r) => r.cleanUp);
export const getCleanUp = (sourceId: number) => call<{ cleanUp: CleanUpStatus | null }>(`/api/library/${sourceId}/changes/clean-up`).then((r) => r.cleanUp);
/** Cancel a clean-up that is running (no call starts after), or let go of one ready or failed. */
export const stopCleanUp = (sourceId: number) => sendAs<{ cleanUp: null }>("DELETE", `/api/library/${sourceId}/changes/clean-up`, {});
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
