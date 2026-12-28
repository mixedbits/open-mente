import type { ArchivedConversation } from "./goalTutor.ts";
import type { FigureStage } from "../FigureBlock.tsx";
import { ApiError, call, readEvents, send, sendAs } from "./http.ts";
import { followTurn, newTurnKey, stopOnAbort, STOPPED_ELSEWHERE, type StopWhich, type TurnEnd, type TutorTurnView } from "./turns.ts";
import type { Goal } from "./goals.ts";
import type { PromptChoice } from "./prompts.ts";
import type { Estimate } from "./usage.ts";

// Research spaces (RS1): a goal that owns its material.
export interface SpaceMaterial {
  sourceId: number;
  title: string;
  url: string | null;
  site: string | null;
  words: number;
  retrievedAt: string;
  /** The material's own headings, in order. */
  sections: { heading: string; words: number; /** The block of the copy it starts at. */ block: number }[];
  /** A scan's pages (PD2): pictures, with no text and so no sections. */
  scanPages?: number;
  /** Its parent material in this space, when it is a child (one level deep). */
  parentSourceId: number | null;
}
export interface SpaceDepth {
  id: "gist" | "conversational" | "working" | "expert";
  label: string;
  /** What you can do at this depth. */
  can: string;
  target: Goal["targetLevel"];
  /** How many concepts (so, roughly, sessions) the path has. */
  concepts: [number, number];
  /** Planning the path once, and its sessions; null when it can't be estimated. */
  estimate: { plan: Estimate; sessions: Estimate } | null;
}
export interface SpaceView {
  material: SpaceMaterial[];
  depth: SpaceDepth["id"] | null;
  depths: SpaceDepth[];
  /** The model that plans and teaches, and whether it runs on this computer. */
  model: { ref: string; refs: string[]; local: boolean } | null;
  /** Asking the tutor about the document: the model that answers, whether it runs on this computer, and what one question would cost. */
  ask?: { estimate: Estimate | null; model: string; local: boolean } | null;
  /** What "Check my understanding" on a tutor reply costs. */
  check?: { estimate: Estimate | null } | null;
}
/** A turn of the conversation with the tutor beside a space's document (RN2). */
/** One sentence of a tutor's reply: with a quote it is what the document says (checked against the copy); without, the tutor's own explanation. */
export interface TutorSentence {
  text: string;
  quote: string | null;
  sourceId: number | null;
  title: string | null;
  where: string | null;
}
/** A change to your copy asked for in the conversation (RT6), and what it did once made. */
export interface ConversationChange {
  request: string;
  sourceId: number;
  at: number | null;
  /** Null: offered, not made yet. */
  made: {
    scope: string;
    /** What it changed, in a line; or that nothing was changed. */
    summary: string;
    reason: string;
    refused: { line: string; refused: string | null }[];
    missed: string | null;
    authorText: string[];
    /** The copy after it, which Undo names; null when nothing was changed. */
    version: string | null;
    versionId: number | null;
    /** What you didn't ask for, held back (PI2); none on a change made before. */
    held?: HeldChange | null;
  } | null;
  /** Why it couldn't be made. */
  error: string | null;
  /** Undone from the conversation's line. */
  undone?: boolean;
}
/** What a change held back that you didn't ask for (PI2): made only from **Make it**, with no call, on the copy it was held for. */
export interface HeldChange {
  items: { line: string; before: string; after: string }[];
  summary: string;
  /** Made from **Make it**: the copy after it, which its Undo names. */
  madeVersion: string | null;
  undone?: boolean;
  /** The copy changed before it was made: it can't be any more. */
  expired?: boolean;
}
/** What a change was priced as when its cost was shown (RT6): the gateway makes it only as priced. */
export interface PricedChange {
  sourceId: number;
  /** The block the estimate was read for. */
  at: number | null;
  scope: string;
  calls: number;
  copies: number;
}
export interface SpaceMessage {
  id: number;
  role: "user" | "tutor";
  text: string;
  /** For a question: the passage it was about. */
  quote: string | null;
  /** For a reply: its sentences. One with a quote is what the document says, checked against the copy; one without is the tutor's own explanation. */
  sentences: TutorSentence[] | null;
  /** Sentences left out because their quote wasn't in the document. */
  dropped: number;
  /** For a reply: goals the tutor suggested, each of which can be started as a goal of its own. */
  goals: { title: string; why: string }[];
  /** For a reply: works of art it is about, looked up and shown under it. */
  artworks: { artist: string | null; title: string }[];
  /** For a reply: vectors the tutor asked to have drawn under it, as the lines of a block. */
  drawing?: string | null;
  /** For a reply: a sketch the tutor drew under it when asked for a picture (SK2), as the lines of a block. */
  sketch?: string | null;
  /** For a reply: true when it had a sketch that couldn't be read (SK9). */
  sketchLost?: boolean;
  /** For a reply: a figure the tutor drew under it (FE4), as the spec of a `figure` block. */
  figure?: string | null;
  /** For a reply: it has sources, asked for with the question or with **Sources** (RT7). */
  cited?: boolean;
  /** For a reply: the term it defines (a few selected words, explained). Shown as a definition. */
  term: string | null;
  /** The document that term was selected in. */
  termSourceId: number | null;
  /** For a reply: you explained it back and had that checked. The latest try. */
  check: { explanation: string; score: number; feedback: string; /** This try is what the notebook now holds. */ kept: boolean; /** The note an explanation of this reply is kept as, from this try or an earlier one. */ noteId: number | null; model: string | null } | null;
  /** For a reply: the change to your copy you asked for, made at once, or offered with its cost (RT6). */
  change?: ConversationChange | null;
  /** For a reply: a new Markdown document the tutor wrote into this space (RT10b). */
  document?: { sourceId: number; title: string } | null;
  createdAt: string;
}
// Goals a tutor suggested (D67), for any goal or space: the ones started from it, and starting one. No model is called.
const suggestedPath = (slug: string) => `/api/goals/${encodeURIComponent(slug)}/suggested-goals`;
/** A goal started from a goal's or space's tutor, with how far it has got (no concepts until its roadmap is built). */
export interface StartedGoal {
  title: string;
  slug: string;
  mastered: number;
  total: number;
}
export const startedGoals = (slug: string) => call<{ started: StartedGoal[] }>(suggestedPath(slug)).then((r) => r.started);
/** Start a suggested goal. From a space's recommended goals, the sections it names become the goal's document. */
export const startSuggestedGoal = (slug: string, suggestion: { title: string; why: string; sections?: string[] }) =>
  send<{ slug: string; started: StartedGoal[] }>("POST", suggestedPath(slug), { title: suggestion.title, why: suggestion.why, ...(suggestion.sections?.length ? { sections: suggestion.sections } : {}) });
/** A goal recommended for understanding a space's document: the sections it comes from, and roughly how long it takes. */
export interface RecommendedGoal {
  title: string;
  why: string;
  sections: string[];
  hours: number | null;
}
/** A space's Goals tab: what was last recommended, what the tutor suggested, what was started, and what recommending costs. */
export interface SpaceGoals {
  recommended: { background: RecommendedGoal[]; ideas: RecommendedGoal[]; depth: string | null; createdAt: string } | null;
  suggested: { title: string; why: string }[];
  started: StartedGoal[];
  /** Where each of the document's sections is, by the name a goal gives it. */
  sections: { label: string; sourceId: number; block: number }[];
  depth: string | null;
  ask: { estimate: Estimate | null; model: string; local: boolean } | null;
}
const spaceGoalsPath = (slug: string) => `/api/goals/${encodeURIComponent(slug)}/space/goals`;
export const getSpaceGoals = (slug: string) => call<SpaceGoals>(spaceGoalsPath(slug));
/** `prompt` (PX4): the prompt chosen for **Recommend again**; left out, a fresh one. */
export const recommendSpaceGoals = (slug: string, prompt?: PromptChoice) => send<SpaceGoals>("POST", spaceGoalsPath(slug), prompt ? { prompt } : {});
/**
 * A question about the document that is open (RT1): what it costs, whether the tutor reads the copy whole ("whole") or
 * its map and the parts asked about ("parts"), and while the copy is in the model's cache, how much of it is read at
 * the cached price, and until when.
 */
export interface SpaceAsk {
  estimate: Estimate | null;
  /** The same with a drawing in the reply, asked for in the question. */
  drawing?: Estimate | null;
  /** Writing a new Markdown document when the question asks for one (RT10b). */
  document?: Estimate | null;
  /** What **Sources** on an answer costs (RT7). */
  sources?: Estimate | null;
  model: string;
  local: boolean;
  reads: "whole" | "parts";
  /** The documents are long, and are sent whole or not as the learner chooses (RT9): about how many tokens they are whole; `others`: the open one goes whole either way, and the choice is about the space's others. */
  choice?: { tokens: number; others: boolean } | null;
  /** How many other documents would be sent too, if the learner chose so, when the open one is sent whole without them. */
  leftOut?: number;
  cached: { tokens: number; until: string } | null;
}
export const getSpaceAsk = (slug: string, open: number | null) =>
  call<{ ask: SpaceAsk | null }>(`/api/goals/${encodeURIComponent(slug)}/space/ask${open === null ? "" : `?open=${open}`}`).then((r) => r.ask);
/** Have the tutor sent a long document whole with each question, or only the parts a question needs (RT9). */
export const chooseSpaceReads = (slug: string, sourceId: number, whole: boolean) => send<{ whole: boolean }>("POST", `/api/goals/${encodeURIComponent(slug)}/space/reads`, { sourceId, whole });
const tutorPath = (slug: string) => `/api/goals/${encodeURIComponent(slug)}/space/tutor`;
export const getSpaceTutor = (slug: string) => call<{ messages: SpaceMessage[] }>(tutorPath(slug)).then((r) => r.messages);
/** Ask the tutor: a question, a selected passage to ask about, or a passage to have explained simply. Returns the two new turns. */
/**
 * The reply arrives sentence by sentence: `onSentence` is called with each one as soon as the model
 * has written it and its quote has been checked. Resolves with the two saved turns when it's done.
 */
export async function askSpaceTutor(
  slug: string,
  turn: {
    question?: string;
    selection?: { sourceId: number; text: string };
    explain?: boolean;
    /** The document open, and the block of it at the top of the view when known. */
    reading?: { sourceId: number; block?: number; /** Its PDF's page on screen, and its picture (a JPEG in base64) when the question is about what it shows (PD1). */ page?: number; picture?: string };
    /** The cost shown included a change to the copy, priced as this (RT6): one the tutor takes the question to ask for is made at once. */
    mayChange?: PricedChange;
  },
  onSentence: (s: TutorSentence) => void,
  /** Stops the reply (Stop pressed): the gateway stops the model, and the change's call too, and keeps nothing. */
  signal?: AbortSignal,
  /** The reply's change to the copy is being made (RT6). */
  onChanging: () => void = () => {},
  /** The tutor is still on an earlier request: this one waits for it (JB1). */
  onQueued: () => void = () => {},
  /** The reply's figure is being drawn, or checked (D166). */
  onFigure: (stage: FigureStage) => void = () => {},
  /** A new research document is being written or was saved (RT10b). */
  onDocument: (stage: "writing" | "saved") => void = () => {},
): Promise<SpaceMessage[]> {
  // The turn is the gateway's (JB1): leaving the page doesn't stop it; Stop tells the gateway.
  // Stop names this turn by its key, so a question asked just after it isn't stopped too.
  const key = newTurnKey();
  const release = stopOnAbort(signal, () => stopSpaceTutor(slug, { key }));
  try {
    const res = await fetch(tutorPath(slug), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...turn, stream: true, key }), ...(signal ? { signal } : {}) });
    let messages: SpaceMessage[] | null = null;
    let failed: string | null = null;
    await readEvents(res, (name, data) => {
      if (name === "done") messages = (data as { messages: SpaceMessage[] }).messages;
      else if (name === "error") failed = (data as { message: string }).message;
      else if (name === "stopped") failed = STOPPED_ELSEWHERE;
      else spaceTurnEvent(name, data, { onSentence, onChanging, onQueued, onFigure, onDocument });
    });
    if (failed || !messages) throw new ApiError(failed ?? "The tutor's reply was cut off. Ask again.");
    return messages;
  } finally {
    release();
  }
}

/** What is done with what a research tutor's turn says as it goes. */
interface SpaceTurnHandlers {
  onSentence: (s: TutorSentence) => void;
  onChanging: () => void;
  onQueued: () => void;
  onFigure?: (stage: FigureStage) => void;
  onDocument?: (stage: "writing" | "saved") => void;
}

/** What a research tutor's turn says as it goes: a sentence written, its figure drawn or checked (D166), its change being made, or that it waits (JB1). */
function spaceTurnEvent(name: string, data: unknown, on: SpaceTurnHandlers): void {
  if (name === "sentence") on.onSentence((data as { sentence: TutorSentence }).sentence);
  else if (name === "figure") on.onFigure?.((data as { stage: FigureStage }).stage);
  else if (name === "document") on.onDocument?.((data as { stage: "writing" | "saved" }).stage);
  else if (name === "changing") on.onChanging();
  else if (name === "queued") on.onQueued();
}

/** The research tutor's turn under way, or its last one when it failed (JB1); null when there is neither. */
export const getSpaceTurn = (slug: string) => call<{ turn: TutorTurnView | null }>(`${tutorPath(slug)}/turn`).then((r) => r.turn);
/** Follow a turn the page came back to, to its end: what it has said so far, then the rest. `signal`: Stop. */
export function followSpaceTurn(slug: string, turnId: number, on: SpaceTurnHandlers, signal?: AbortSignal): Promise<TurnEnd> {
  return followTurn(`${tutorPath(slug)}/turns/${turnId}`, (name, data) => spaceTurnEvent(name, data, on), (which) => stopSpaceTutor(slug, which), turnId, signal);
}
/** Stop (TS1, JB1): the research tutor's turn named is stopped, and nothing of it is kept. */
export const stopSpaceTutor = (slug: string, which: StopWhich) => sendAs<{ stopped: number }>("POST", `${tutorPath(slug)}/stop`, which);

/** Make the change a reply offered (RT6), as priced beside it: the reply comes back with what it did. `signal`: Stop. */
export async function makeReplyChange(slug: string, messageId: number, priced: PricedChange, signal?: AbortSignal): Promise<SpaceMessage> {
  // Made by the gateway to the end if the page goes (JB1); Stop tells it.
  const key = newTurnKey();
  const release = stopOnAbort(signal, () => stopSpaceTutor(slug, { key }));
  try {
    return (await send<{ message: SpaceMessage }>("POST", `${tutorPath(slug)}/${messageId}/change`, { priced, key }, signal)).message;
  } finally {
    release();
  }
}
/** Undo the change a reply made (RT6): the reply comes back marked as undone. */
export const undoReplyChange = (slug: string, messageId: number) => send<{ message: SpaceMessage }>("POST", `${tutorPath(slug)}/${messageId}/undo`, {}).then((r) => r.message);
/** **Make it** on what a reply's change held back (PI2): no call; the reply comes back with what it did, or that it expired. */
export const makeHeldChange = (slug: string, messageId: number) => send<{ message: SpaceMessage }>("POST", `${tutorPath(slug)}/${messageId}/held`, {}).then((r) => r.message);
/** Undo what **Make it** made (PI2): the reply comes back marked as undone. */
export const undoHeldChange = (slug: string, messageId: number) => send<{ message: SpaceMessage }>("POST", `${tutorPath(slug)}/${messageId}/held/undo`, {}).then((r) => r.message);
/** Explain a tutor reply back and have it checked: the reply comes back with the check on it. */
export const checkSpaceUnderstanding = (slug: string, messageId: number, explanation: string) =>
  sendAs<{ message: SpaceMessage }>("POST", `${tutorPath(slug)}/${messageId}/check`, { explanation }).then((r) => r.message);
/** **Sources** on a tutor answer (RT7): one call; the answer comes back with its quotes, `found` of its sentences backed. `open`: the document open. */
export const citeSpaceReply = (slug: string, messageId: number, open: number | null) =>
  sendAs<{ message: SpaceMessage; found: number }>("POST", `${tutorPath(slug)}/${messageId}/sources`, open === null ? {} : { open });
/** `shown`: the last message there is on the page, so that another conversation, begun in another window, isn't what is deleted. */
export const clearSpaceTutor = (slug: string, shown: number | null) => sendAs<{ messages: SpaceMessage[] }>("DELETE", tutorPath(slug), { shown }).then((r) => r.messages);

/** The conversation going on, and those put away (AR3), the last first. */
export interface SpaceConversations {
  messages: SpaceMessage[];
  archived: ArchivedConversation[];
}
const archivePath = (slug: string, at: string) => `${tutorPath(slug)}/archive/${encodeURIComponent(at)}`;
export const spaceConversations = (slug: string) => call<SpaceConversations>(tutorPath(slug));
/** Put the conversation away and begin a new one. `shown`, here and to go on with one: the last message on the page, so one from another window is not put away unseen. */
export const archiveSpaceTutor = (slug: string, shown: number | null) => sendAs<SpaceConversations>("POST", `${tutorPath(slug)}/archive`, { shown });
export const archivedSpaceTutor = (slug: string, at: string) => call<{ messages: SpaceMessage[] }>(archivePath(slug, at)).then((r) => r.messages);
/** Go on with one put away; the one going on is put away instead. */
export const unarchiveSpaceTutor = (slug: string, at: string, shown: number | null) => sendAs<SpaceConversations>("POST", archivePath(slug, at), { shown });
export const deleteArchivedSpaceTutor = (slug: string, at: string) => sendAs<SpaceConversations>("DELETE", archivePath(slug, at), {});

/** Start a space from a link, or from a document's text. No model is called. */
/** A file read on this computer, or pasted text. `leftOut`: what a PDF hid on its pages, left out of its text (PI1). */
/** `pdf`: the PDF the text was read from (base64) and each page's text, kept to be read as its pages (PD1). */
export type DocumentInput = { title: string; text: string; leftOut?: string[]; pdf?: { data: string; pages: string[] } };
export const createSpace = (input: ({ url: string } | DocumentInput) & { /** How well you want to understand it. */ depth?: SpaceDepth["id"]; /** The research folder to file it in. */ folderId?: string }) => send<{ slug: string; /** The link already had a space: this is it. */ existing?: boolean }>("POST", "/api/spaces", input);
/** Add another link, file or pasted text to a space. No model is called. */
/** The PDF at a link (PD2), to be read here and added as a file. */
export async function downloadPdf(url: string): Promise<File> {
  const res = await fetch("/api/spaces/pdf", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
  if (!res.ok) throw new ApiError(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `Request failed (${res.status}).`);
  const from = res.headers.get("x-resource-url") ?? url;
  let name = from.split(/[?#]/)[0]!.split("/").filter(Boolean).at(-1) ?? "document.pdf";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Named as its address has it.
  }
  return new File([await res.blob()], name, { type: "application/pdf" });
}
export const addSpaceMaterial = (slug: string, input: { url: string } | DocumentInput) => send<{ material: SpaceMaterial[] }>("POST", `/api/goals/${encodeURIComponent(slug)}/space/material`, input);
/** The space's materials in this order. */
export const orderSpaceMaterial = (slug: string, sourceIds: number[]) => send<{ material: SpaceMaterial[] }>("POST", `/api/goals/${encodeURIComponent(slug)}/space/order`, { sourceIds });
/** Put a material under another in this space, or back at the top level (`parentId: null`). */
export const setSpaceMaterialParent = (slug: string, sourceId: number, parentId: number | null) =>
  send<{ material: SpaceMaterial[] }>("PUT", `/api/goals/${encodeURIComponent(slug)}/space/material/${sourceId}/parent`, { parentId });
export const getSpace = (slug: string) => call<SpaceView>(`/api/goals/${encodeURIComponent(slug)}/space`);
export const chooseSpaceDepth = (slug: string, depth: SpaceDepth["id"]) => send<{ depth: SpaceDepth["id"]; targetLevel: Goal["targetLevel"] }>("POST", `/api/goals/${encodeURIComponent(slug)}/space/depth`, { depth });
