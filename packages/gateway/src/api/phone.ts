import type { IncomingMessage, ServerResponse } from "node:http";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { visionChain } from "../models/vision.ts";
import { loadConfig, openmenteHome } from "../config.ts";
import { ModelCallError, type Streamer } from "../models/runtime.ts";
import type { PhoneLinks, PhoneNote, PhoneQuestion, PhoneRead, PhoneSubmit, PhoneTutor } from "../phone/phone.ts";
import { addNote, getNote, goalNotebook, MAX_DOC_CHARS, updateNote } from "../notes/notes.ts";
import { getAssignment } from "../homework/assignments.ts";
import { readHandwriting } from "../phone/read.ts";
import { withUsage } from "../usage/scope.ts";
import { offersTeachBack } from "../learner/band.ts";
import { friendlyModelError } from "./setup.ts";
import type { SessionAssets } from "../session/prepare.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson, TOKEN_HEADER } from "./http.ts";
import { practiceItems, publicItem, workedItem } from "./practice.ts";
import { practicePack } from "../packs/registry.ts";
import { egressFetch } from "../net/egress.ts";

/** Kinds of practice answer that are plain text, so a typed answer from the phone can be used for them. */
const TYPED = new Set(["numeric", "expression", "short", "essay", "analysis", "task", "revise"]);

/**
 * A lesson's questions as the phone shows them (PH1): the check questions, the practice problems
 * (this lesson's and the ones mixed in from an earlier concept) and the teach-back. Only what is
 * asked: no rubric, hint or solution. Null when there is no such lesson, or it isn't under way.
 */
export function lessonQuestions(store: Store, sessionId: string): { title: string; questions: PhoneQuestion[] } | null {
  let s;
  try {
    s = store.session(sessionId);
  } catch {
    return null;
  }
  if (s.status !== "active") return null;
  const assets = (s.assets ?? { lesson: null, itemIds: [] }) as SessionAssets;
  const questions: PhoneQuestion[] = [];
  // How each went once graded on the computer: a score (and, for a checked problem, right or not). No feedback,
  // rubric or solution goes to the phone: those are read on the computer.
  const checks = (s.progress.checks as { index: number; score: number; feedback?: string }[] | undefined) ?? [];
  const teach = ((s.progress.teach as { result?: { score: number; counted?: boolean } }[] | undefined) ?? []).filter((t) => t.result);
  assets.lesson?.checkQuestions.forEach((q, i) => {
    // Answered on a plugin's figure, which the phone doesn't show.
    if (q.kind === "figure") return;
    const done = checks.find((c) => c.index === i);
    // A multiple-choice check is picked, and graded by its key (no model, so no cost on its Submit).
    const choice = q.kind === "choice" && !!q.options?.length;
    questions.push({
      key: `check:${i}`,
      group: "Check",
      prompt: q.question,
      typed: true,
      ...(choice ? { answer: "choice" as const, options: q.options! } : { answer: "text" as const }),
      gradable: true,
      byModel: !choice,
      // A written answer can be graded from a photo of it (PH9).
      ...(choice ? {} : { photo: true }),
      result: done ? { score: done.score, correct: choice ? done.score >= 1 : null, feedback: done.feedback ?? null } : null,
    });
  });
  if (assets.lesson && offersTeachBack(store.getGoal(s.goalId))) {
    const graded = teach.find((t) => t.result!.counted) ?? teach[0];
    questions.push({
      key: "teach",
      group: "Teach-back",
      prompt: `Explain **${assets.lesson.title}** in your own words, as you would to someone who hasn't studied it.`,
      typed: true,
      answer: "text",
      // A teach-back goes on on the computer: the student there asks about what was explained.
      gradable: false,
      result: graded ? { score: graded.result!.score, correct: null } : null,
    });
  }
  for (const id of [...assets.itemIds, ...(assets.reviewItemIds ?? [])]) {
    const q = itemQuestion(store, id, "Practice");
    if (q) questions.push(q);
  }
  if (questions.length === 0) return null;
  const focus = (s.blueprint as { focus?: { title?: string } | null }).focus?.title;
  return { title: focus ?? assets.lesson?.title ?? "Your lesson", questions };
}

/**
 * The questions of a checkpoint or starting-point check (PH11), while it is open; null once it is finished or left,
 * which also ends a link to it. Each is answered once, in the exam's rules: nothing of how it went is shown here.
 */
function assessmentQuestions(store: Store, id: string): { title: string; questions: PhoneQuestion[] } | null {
  const row = store.db.get<{ kind: string; status: string; milestone_id: string | null; goal_id: string }>("SELECT kind, status, milestone_id, goal_id FROM assessments WHERE id = ?", id);
  if (!row || row.status !== "open") return null;
  const ids = store.db.all<{ id: string }>("SELECT id FROM items WHERE assessment_id = ? AND retired_at IS NULL ORDER BY created_at, rowid", id).map((r) => r.id);
  const questions = ids.flatMap((itemId) => examQuestion(store, itemId) ?? []);
  if (!questions.length) return null;
  return { title: assessmentTitle(store, row), questions };
}

/** "Checkpoint: Causes", or "Find your starting point", as the computer names it. */
function assessmentTitle(store: Store, row: { kind: string; milestone_id: string | null; goal_id: string }): string {
  if (row.kind !== "checkpoint") return "Find your starting point";
  const milestone = store.milestones(row.goal_id).find((m) => m.id === row.milestone_id);
  return milestone ? `Checkpoint: ${milestone.title}` : "Checkpoint";
}

/** A question of an open exam as the phone shows it: gradable until it is answered, and never with its result. */
function examQuestion(store: Store, id: string): PhoneQuestion | null {
  const q = itemQuestion(store, id, "Questions");
  if (!q) return null;
  const answered = store.item(id).attempts.some((a) => a.kind === "answer");
  return { ...q, result: null, gradable: !answered, exam: true, answered };
}

/** A practice problem as the phone shows it, in `group`; null when it is gone. */
function itemQuestion(store: Store, id: string, group: string): PhoneQuestion | null {
  try {
    const row = store.item(id);
    if (row.type === "figure") return null;
    const item = publicItem(row) as unknown as { id: string; type: string; prompt: string; options?: string[]; events?: string[]; exam?: boolean };
    // While an exam is open its results stay hidden, here as on the computer.
    // The latest answer, as the computer shows it (after "Submit again", or a second opinion).
    const latest = item.exam ? undefined : [...row.attempts].reverse().find((a) => a.kind === "answer");
    const result = latest ? { score: latest.score, correct: latest.correct, feedback: latest.feedback } : null;
    const pack = practicePack(row.pack);
    // Graded by a model (it costs a call), or checked by code.
    const parsed = pack?.schema.safeParse(row.body);
    // Worked out, steps and answer together, and graded by a model (PW2), as on the computer.
    const worked = workedItem(row, store.conceptWithGoal(row.conceptId).goal);
    const byModel = worked || !!(parsed?.success && pack?.appealable?.(parsed.data as never));
    const base = { key: `item:${item.id}`, group, prompt: item.prompt, result, gradable: !item.exam, byModel, ...(worked ? { worked: true, photo: true } : {}) };
    if (item.type === "choice" && item.options?.length) return { ...base, typed: true, answer: "choice", options: item.options };
    if (item.type === "chronology" && item.events?.length) return { ...base, typed: true, answer: "order", options: item.events };
    return { ...base, typed: TYPED.has(item.type) || worked, answer: "text" };
  } catch {
    // An item that is gone isn't asked.
    return null;
  }
}

/** Where a link's own routes are, from its key (a lesson's id, `practice:<concept>`, `worksheet:<id>`, `assessment:<id>` or `assignment:<id>`). */
function phoneRoute(key: string): string {
  if (key.startsWith("assignment:")) return `/api/assignments/${encodeURIComponent(key.slice(11))}/phone`;
  if (key.startsWith("assessment:")) return `/api/assessments/${encodeURIComponent(key.slice(11))}/phone`;
  if (key.startsWith("practice:")) return `/api/concepts/${encodeURIComponent(key.slice(9))}/practice/phone`;
  if (key.startsWith("worksheet:")) return `/api/worksheets/${encodeURIComponent(key.slice(10))}/phone`;
  return `/api/sessions/${encodeURIComponent(key)}/phone`;
}

/**
 * The questions a phone link is for (PH7): a lesson's (its id), a concept's practice page (`practice:<concept>`) or a
 * worksheet (`worksheet:<id>`). Null when there is nothing there to answer, which also ends a link to it.
 */
export function phoneQuestions(store: Store, key: string): { title: string; questions: PhoneQuestion[] } | null {
  if (key.startsWith("practice:")) {
    try {
      const { concept } = store.conceptWithGoal(key.slice("practice:".length));
      const questions = practiceItems(store, concept).flatMap((row) => itemQuestion(store, row.id, "Practice") ?? []);
      return questions.length ? { title: concept.title, questions } : null;
    } catch {
      return null;
    }
  }
  if (key.startsWith("assessment:")) return assessmentQuestions(store, key.slice("assessment:".length));
  if (key.startsWith("assignment:")) return homeworkQuestions(store, Number(key.slice("assignment:".length)));
  // An assignment's pages, photographed before it is added (HW1c): no questions yet.
  if (key.startsWith("pages:")) {
    try {
      return { title: store.getGoal(key.slice("pages:".length)).statement, questions: [] };
    } catch {
      return null;
    }
  }
  if (key.startsWith("worksheet:")) {
    try {
      const sheet = store.worksheet(key.slice("worksheet:".length));
      const questions = sheet.itemIds.flatMap((id) => itemQuestion(store, id, "Problems") ?? []);
      return questions.length ? { title: sheet.title, questions } : null;
    } catch {
      return null;
    }
  }
  return lessonQuestions(store, key);
}

/** An assignment's questions (HW1c): worked on the phone in writing or photos, sent to the computer; none is graded. */
function homeworkQuestions(store: Store, id: number): { title: string; questions: PhoneQuestion[] } | null {
  try {
    const a = getAssignment(store, id);
    // One the app made (HW3): its problems, answered as a check's are, until it is handed in.
    if (a.made) {
      const made = a.handedInAt ? [] : a.questionList.flatMap((q) => (q.itemId ? (examQuestion(store, q.itemId) ?? []) : []));
      return made.length ? { title: a.title, questions: made } : null;
    }
    return { title: a.title, questions: a.questionList.map((q) => ({ key: q.key, group: "Questions", prompt: `**Question ${q.label}**\n\n${q.prompt}`, typed: true, answer: "text" as const, gradable: false })) };
  } catch {
    return null;
  }
}

/**
 * Keeping a photo of the learner's notes in their goal's notebook (PT2): the first makes a note from the lesson (where it
 * came from, as a quote card says), each later one is one more page of it. A note that would pass the cap isn't changed.
 */
export function phoneNote(store: Store): PhoneNote {
  return (sessionId, photo, title, noteId) => {
    const image = { type: "image", attrs: { src: `data:image/jpeg;base64,${photo.toString("base64")}` } };
    const s = store.session(sessionId);
    const notebookId = goalNotebook(store, s.goalId).id;
    // A note deleted or moved out of the goal's notebook on the computer since: this page starts a new one.
    let cur: ReturnType<typeof getNote> | null = null;
    try {
      if (noteId !== null) cur = getNote(store, noteId);
    } catch (err) {
      if (!(err instanceof StateError)) throw err;
    }
    if (cur && cur.notebookId === notebookId) {
      const content = [...(((cur.doc as { content?: unknown[] }).content) ?? []), image];
      const doc = { ...(cur.doc as object), type: "doc", content };
      if (JSON.stringify(doc).length > MAX_DOC_CHARS) throw new Error("This note is full: start a new note for more pages.");
      updateNote(store, cur.id, { doc });
      return { noteId: cur.id, pages: content.filter((n) => (n as { type?: string }).type === "image").length };
    }
    const focus = (s.blueprint as { focus?: { title?: string; conceptId?: string } | null }).focus;
    const label = (focus?.title ?? "Your lesson").slice(0, 200);
    const note = addNote(store, notebookId, {
      title: title || `Notes: ${label}`.slice(0, 200),
      doc: { type: "doc", content: [image] },
      origin: { kind: "session", label, sessionId, ...(focus?.conceptId ? { conceptId: focus.conceptId } : {}) },
    });
    return { noteId: note.id, pages: 1 };
  };
}

/**
 * Grading an answer submitted on the phone (PH4), and reading a photo the phone asks to have read
 * (PH5), through this gateway's own routes at `base()` with the launch's `token`, exactly as Submit and Read my handwriting
 * on the computer do: the same graders and reader, evidence, usage records and integrity rules.
 * And what one model grading and one reading cost, for the phone to show by its buttons.
 */
export function phoneGrading(base: () => string, token: string, store?: Store): { submit: PhoneSubmit; gradeCost: () => Promise<unknown>; read: PhoneRead; readCost: () => Promise<unknown>; photoCost: () => Promise<unknown>; tutor: PhoneTutor; tutorCost: (sessionId: string) => Promise<unknown> } {
  const cached = new Map<string, { at: number; value: unknown }>();
  /** The goal (and concept) of a practice page's or a worksheet's link (PT1b); null for a lesson's. */
  const practiceTutorOf = (key: string): { goal: string; conceptId: string | null } | null => {
    if (!key.includes(":")) return null;
    if (!store) throw new Error("The tutor beside this page can't be asked from here.");
    if (key.startsWith("practice:")) {
      const conceptId = key.slice("practice:".length);
      return { goal: store.conceptWithGoal(conceptId).goal.id, conceptId };
    }
    if (key.startsWith("worksheet:")) return { goal: store.worksheet(key.slice("worksheet:".length)).goalId, conceptId: null };
    throw new Error("A check has no tutor to ask.");
  };
  const toGateway = egressFetch("phone");
  const local = async <T>(path: string, body?: unknown): Promise<T> => {
    const headers = { [TOKEN_HEADER]: token, "content-type": "application/json" };
    const res = await toGateway(`${base()}${path}`, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) throw new Error(data.message ?? `It couldn't be graded (${res.status}).`);
    return data;
  };
  return {
    submit: async (sessionId, question, text, photo) => {
      // Graded from a photo (PH9): sent instead of the text.
      const sent = photo ? { photo: photo.toString("base64") } : null;
      if (question.key.startsWith("check:")) {
        const r = await local<{ result: { score: number; feedback: string } }>(`/api/sessions/${sessionId}/check`, { index: Number(question.key.slice(6)), ...(sent ?? { answer: text }) });
        // A multiple-choice check is right or not; a written one has a score.
        return { score: r.result.score, correct: question.answer === "choice" ? r.result.score >= 1 : null, feedback: r.result.feedback };
      }
      if (question.key.startsWith("item:")) {
        const r = await local<{ score: number; correct: boolean; feedback?: string | null; recorded?: boolean }>(`/api/items/${encodeURIComponent(question.key.slice(5))}/attempt`, { response: sent ? "" : text, ...(question.worked ? { worked: true } : {}), ...(sent ?? {}) });
        // An exam's answer is kept, and its grade held back until the exam is finished (PH11).
        if (r.recorded) return { score: 0, correct: null, feedback: null, recorded: true };
        // A worked answer has a score, as a check-in's does: shown as a percentage, not right or wrong.
        return { score: r.score, correct: question.worked ? null : r.correct, feedback: r.feedback ?? null };
      }
      throw new Error("This one is answered on your computer.");
    },
    gradeCost: () => cost("grade"),
    read: (sessionId, key) => local<{ text: string; at: string | null }>(`${phoneRoute(sessionId)}/read/${encodeURIComponent(key)}`, {}),
    readCost: () => cost("handwriting"),
    photoCost: () => cost("gradePhoto"),
    // Asked in the lesson's tutor (PT1), as Send there asks: the turn's events are read to its end, for its reply.
    tutor: async (sessionId, question, photo, graded) => {
      // A lesson's tutor (PT1), or the one beside practice or a worksheet (PT1b), asked as their pages ask them.
      const beside = practiceTutorOf(sessionId);
      const res = await toGateway(beside ? `${base()}/api/goals/${encodeURIComponent(beside.goal)}/practice/ask` : `${base()}/api/sessions/${encodeURIComponent(sessionId)}/ask`, {
        method: "POST",
        headers: { [TOKEN_HEADER]: token, "content-type": "application/json" },
        body: JSON.stringify(beside ? { question, photo: photo.toString("base64"), ...(beside.conceptId ? { conceptId: beside.conceptId } : {}) } : { question, photo: photo.toString("base64"), ...(graded ? { graded: true } : {}) }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `The tutor couldn't answer (${res.status}).`);
      return { reply: replyOfTurn(await res.text()) };
    },
    tutorCost: (sessionId) => cost(sessionId.includes(":") ? "tutorPhoto" : "lessonTutorPhoto"),
  };
  // Worked out at most once a minute: the phone asks every few seconds.
  async function cost(action: "grade" | "handwriting" | "gradePhoto" | "lessonTutorPhoto" | "tutorPhoto"): Promise<unknown> {
    const had = cached.get(action);
    if (had && Date.now() - had.at < 60_000) return had.value;
    const value = await local<{ actions: Record<string, unknown> | null }>("/api/usage/actions").then((r) => r.actions?.[action] ?? null);
    if (value) cached.set(action, { at: Date.now(), value });
    return value ?? had?.value ?? null;
  }
}

/** A tutor's turn, as its events were sent (JB1): its reply as written, or why there is none. */
export function replyOfTurn(events: string): string {
  let reply = "";
  for (const block of events.split("\n\n")) {
    const event = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.*)$/m.exec(block)?.[1];
    if (!event || data === undefined) continue;
    const value = JSON.parse(data) as { text?: string; message?: string };
    if (event === "delta") reply += value.text ?? "";
    else if (event === "replace") reply = value.text ?? "";
    else if (event === "error") throw new Error(value.message ?? "The tutor couldn't answer.");
    else if (event === "stopped") throw new Error("The reply was stopped on your computer.");
  }
  return reply.trim();
}

type PhoneDeps = { store?: Store; phone?: PhoneLinks; streamer?: Streamer; home?: string; openrouterPrices?: OpenRouterPrices };

/** What the phone routes work with: resolved once by `handlePhone`. */
interface PhoneContext {
  deps: PhoneDeps;
  phone: PhoneLinks;
  req: IncomingMessage;
  res: ServerResponse;
  /** The link's key (a lesson's id, `practice:<concept>` or `worksheet:<id>`). */
  sessionId: string;
  /** The goal a reading is billed to. */
  goalId: string;
  /** Whether the link is a lesson's: a reading is then recorded against the lesson too. */
  isLesson: boolean;
}

/**
 * `/api/sessions/:id/phone`, `/api/concepts/:id/practice/phone` and `/api/worksheets/:id/phone` — answering a
 * lesson, a practice page or a worksheet from a phone (PH7): POST opens a link and returns its address and QR code,
 * (HW1c: and `/api/assignments/:id/phone`, homework's questions, and `/api/goals/:id/assignments/phone`, the pages of one being added.)
 * GET says whether a phone has connected and what it has sent, DELETE ends it. These are asked by the app on this
 * computer; the phone never reaches them.
 */
export async function handlePhone(deps: PhoneDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  // …/phone/photo/<question> is the photo sent for a question (GET shows it, DELETE forgets it); …/phone/read/<question> has it read.
  const match = /^\/api\/(?:sessions\/([A-Za-z0-9-]+)|concepts\/([A-Za-z0-9-]+)\/practice|worksheets\/([A-Za-z0-9-]+)|assessments\/([A-Za-z0-9-]+)|assignments\/(\d+)|goals\/([A-Za-z0-9-]+)\/assignments)\/phone(?:\/(photo|read|submit|ask|draft)\/([A-Za-z0-9:_%-]{1,160}))?$/.exec(path);
  if (!match) return false;
  const { store, phone } = deps;
  if (!store || !phone) throw new HttpError(503, "unavailable", "Answering from a phone isn't available.");
  const [, lessonId, conceptId, worksheetId, assessmentId, assignmentId, pagesOf, action, question] = match;
  const { sessionId, goalId } = linkTarget(store, { lessonId, conceptId, worksheetId, assessmentId, assignmentId, pagesOf });
  const ctx: PhoneContext = { deps, phone, req, res, sessionId, goalId, isLesson: !!lessonId };
  if (action) {
    await handleQuestionPhoto(ctx, action, question!);
    return true;
  }
  if (req.method === "GET") await sendLinkStatus(ctx);
  else if (req.method === "POST") await openLink(ctx);
  else if (req.method === "DELETE") await closeLink(ctx);
  else throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  return true;
}

/** What a phone route is about: one of these is set. */
interface LinkIds {
  lessonId: string | undefined;
  conceptId: string | undefined;
  worksheetId: string | undefined;
  assessmentId: string | undefined;
  assignmentId: string | undefined;
  /** The goal an assignment is being added to, for its pages (HW1c). */
  pagesOf: string | undefined;
}

/** The link's key (a lesson's id, `practice:<concept>`, `worksheet:<id>`, `assessment:<id>`, `assignment:<id>` or `pages:<goal>`), and the goal a reading is billed to. */
function linkTarget(store: Store, { lessonId, conceptId, worksheetId, assessmentId, assignmentId, pagesOf }: LinkIds): { sessionId: string; goalId: string } {
  if (assessmentId) {
    const row = store.db.get<{ goal_id: string }>("SELECT goal_id FROM assessments WHERE id = ?", assessmentId);
    if (!row) throw new HttpError(404, "not_found", "Assessment not found.");
    return { sessionId: `assessment:${assessmentId}`, goalId: row.goal_id };
  }
  try {
    if (assignmentId) return { sessionId: `assignment:${Number(assignmentId)}`, goalId: getAssignment(store, Number(assignmentId)).goalId };
    if (pagesOf) {
      const goalId = store.getGoal(pagesOf).id;
      return { sessionId: `pages:${goalId}`, goalId };
    }
    if (lessonId) return { sessionId: lessonId, goalId: store.session(lessonId).goalId };
    if (conceptId) return { sessionId: `practice:${conceptId}`, goalId: store.conceptWithGoal(conceptId).goal.id };
    const sheet = store.worksheet(worksheetId!);
    return { sessionId: `worksheet:${sheet.id}`, goalId: sheet.goalId };
  } catch (err) {
    if (!(err instanceof StateError)) throw err;
    if (assignmentId) throw new HttpError(404, "not_found", "Assignment not found.");
    if (pagesOf) throw new HttpError(404, "not_found", "Goal not found.");
    if (lessonId) throw new HttpError(404, "not_found", "Lesson not found.");
    if (conceptId) throw new HttpError(404, "not_found", "Concept not found.");
    throw new HttpError(404, "not_found", "Worksheet not found.");
  }
}

/** The routes about one question's photo: …/phone/submit/<question>, …/phone/photo/<question> and …/phone/read/<question>. */
async function handleQuestionPhoto(ctx: PhoneContext, action: string, question: string): Promise<void> {
  const { phone, req, sessionId } = ctx;
  // The question's name as the page wrote it into the address ("check:0" arrives as "check%3A0").
  let key: string;
  try {
    key = decodeURIComponent(question);
  } catch {
    throw new HttpError(404, "not_found", "There's no photo for that question.");
  }
  if (action === "submit") return submitPhoto(ctx, key);
  if (action === "ask") return askQuestion(ctx, key);
  if (action === "draft") return discardDraft(ctx, key);
  const photo = phone.photo(sessionId, key);
  // Which photo these bytes are: taken with them, so a photo taken again meanwhile isn't credited with this reading.
  const at = phone.photoAt(sessionId, key);
  if (action === "photo" && req.method === "DELETE") return discardPhoto(ctx, key);
  if (!photo) throw new HttpError(404, "not_found", "There's no photo for that question.");
  if (action === "photo" && req.method === "GET") return showPhoto(ctx, photo);
  if (action === "read" && req.method === "POST") return readPhoto(ctx, photo, at);
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}

/** Why a photo wasn't graded: the status and the message for each refusal. */
const REFUSED: Record<string, [number, string]> = {
  no_link: [404, "There's no phone link open here."],
  no_photo: [404, "There's no photo for that question."],
  not_photo: [409, "This one can't be graded from a photo."],
  no_vision: [409, "Your grading model can't see pictures. Read the photo into text and submit that, or choose a model that can."],
  busy: [409, "It's being graded."],
  limit: [429, "That's as many gradings as this link allows. Submit it in the box instead."],
  too_soon: [429, "Give it a few seconds before submitting again."],
};

/** POST …/submit/<question> — grade the question's photo itself (PH9), within the phone's limits on gradings. */
async function submitPhoto({ phone, req, res, sessionId }: PhoneContext, key: string): Promise<void> {
  if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  await readJsonBody(req);
  const r = await phone.submitPhoto(sessionId, key);
  if ("ok" in r) {
    sendJson(res, 200, { result: r.result, status: phone.status(sessionId) });
    return;
  }
  const [status, message] = REFUSED[r.error] ?? [502, r.message ?? "It couldn't be graded."];
  throw new HttpError(status, r.error, message);
}

/** POST …/ask/<question> — have the phone scroll to this question (PH12); the reply is the link's status. */
async function askQuestion({ phone, req, res, sessionId }: PhoneContext, key: string): Promise<void> {
  if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  await readJsonBody(req);
  const r = phone.ask(sessionId, key);
  if ("error" in r) throw r.error === "no_link" ? new HttpError(404, "no_link", "There's no phone link open here.") : new HttpError(404, "not_found", "There's no such question here.");
  sendJson(res, 200, phone.status(sessionId));
}

/** DELETE …/photo/<question> — forget the question's photo. */
async function discardPhoto({ phone, req, res, sessionId }: PhoneContext, key: string): Promise<void> {
  // Which photo the learner was looking at: one taken again since then isn't thrown away unseen.
  const body = (await readJsonBody(req)) as { at?: unknown } | null;
  phone.discardPhoto(sessionId, key, typeof body?.at === "string" ? body.at : null);
  sendJson(res, 200, phone.status(sessionId));
}

/** DELETE …/draft/<question> — forget what was typed for the question: it was used here (HW1c). */
async function discardDraft({ phone, req, res, sessionId }: PhoneContext, key: string): Promise<void> {
  if (req.method !== "DELETE") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  const body = (await readJsonBody(req)) as { at?: unknown } | null;
  if (typeof body?.at === "string") phone.discardDraft(sessionId, key, body.at);
  sendJson(res, 200, phone.status(sessionId));
}

/** GET …/photo/<question> — the photo itself. */
function showPhoto({ res }: PhoneContext, photo: Buffer): void {
  // Shown as a picture and nothing else, whatever its bytes hold.
  res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "content-disposition": 'inline; filename="photo.jpg"' });
  res.end(photo);
}

/** POST …/read/<question> — what is written in the photo, as text and formulas (one call to the tutor's model, which must read images). */
async function readPhoto({ deps, req, res, sessionId, goalId, isLesson }: PhoneContext, photo: Buffer, at: string | null): Promise<void> {
  await readJsonBody(req);
  if (!deps.streamer) throw new HttpError(503, "unavailable", "Reading a photo isn't available.");
  const config = await loadConfig(deps.home ?? openmenteHome());
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  // Only by a model that can see it (PH9).
  const chain = await visionChain(config, "tutor", { openrouter: deps.openrouterPrices });
  if (!chain.length) throw new HttpError(409, "no_vision", "Your tutor's model can't see pictures, so it can't read a photo. Choose a model that can, or type your answer.");
  try {
    const read = await withUsage({ goalId, ...(isLesson ? { sessionId } : {}) }, () => readHandwriting({ streamer: deps.streamer!, config, chain }, photo));
    // `at`: which photo this is the reading of.
    sendJson(res, 200, { text: read.text, at });
  } catch (err) {
    if (err instanceof ModelCallError) throw new HttpError(502, "model", friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model"));
    throw new HttpError(502, "model", (err as Error).message);
  }
}

/** GET …/phone — whether a phone has connected and what it has sent. */
async function sendLinkStatus({ deps, phone, res, sessionId }: PhoneContext): Promise<void> {
  const status = phone.status(sessionId);
  if (!status.open) {
    sendJson(res, 200, status);
    return;
  }
  // What a photo can be used for here (PH9): read into text by the tutor's model, graded by the grader's; each only by one that can see it.
  const config = await loadConfig(deps.home ?? openmenteHome());
  const vision = { openrouter: deps.openrouterPrices };
  const [read, grade] = await Promise.all([visionChain(config, "tutor", vision), visionChain(config, "grader", vision)]);
  sendJson(res, 200, { ...status, sees: { read: read.length > 0, grade: grade.length > 0 } });
}

/** POST …/phone { ask? } — open a link: its address and QR code. `ask`: a question for the phone to open at (PH12), never put in the address. */
async function openLink({ phone, req, res, sessionId }: PhoneContext): Promise<void> {
  const body = (await readJsonBody(req)) as { ask?: unknown } | null;
  const ask = typeof body?.ask === "string" && body.ask.length <= 160 ? body.ask : null;
  try {
    sendJson(res, 201, await phone.open(sessionId, ask));
  } catch (err) {
    throw new HttpError(409, "conflict", (err as Error).message);
  }
}

/** DELETE …/phone — end the link. */
async function closeLink({ phone, req, res, sessionId }: PhoneContext): Promise<void> {
  await readJsonBody(req);
  phone.close(sessionId);
  sendJson(res, 200, { open: false });
}
