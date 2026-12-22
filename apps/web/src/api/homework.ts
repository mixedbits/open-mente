import { call, readEvents, send, sendAs } from "./http.ts";
import { followTurn, newTurnKey, stopOnAbort, type StopWhich, type TurnEnd, type TutorTurnView } from "./turns.ts";
import { withToken } from "./token.ts";

// Homework (HW1a, D170): a goal's assignments, uploaded, their questions split out, with the learner's working.
export interface AssignmentQuestion {
  label: string;
  prompt: string;
  working: string;
  /** Its name on a phone's link (HW1c); none for one just written while correcting the split. */
  key?: string;
  /** While correcting the split: the questions joined into this one, whose conversations go with it. */
  also?: string[];
}
export interface AssignmentSummary {
  id: number;
  title: string;
  /** YYYY-MM-DD, or none. */
  due: string | null;
  graded: boolean;
  conceptId: string | null;
  lesson: string | null;
  questions: number;
  /** Its pages kept as pictures (HW1b). */
  pages: number;
  worked: number;
  createdAt: string;
}
export interface Assignment extends AssignmentSummary {
  goalId: string;
  intro: string;
  questionList: AssignmentQuestion[];
}

/** The longest assignment text the gateway takes. */
export const MAX_ASSIGNMENT_TEXT = 200_000;
/** The most questions an assignment has. */
export const MAX_ASSIGNMENT_QUESTIONS = 60;
/** The longest working on one question. */
export const MAX_ASSIGNMENT_WORKING = 20_000;

export const listAssignments = (slug: string, conceptId?: string | null) =>
  call<{ assignments: AssignmentSummary[] }>(`/api/goals/${encodeURIComponent(slug)}/assignments${conceptId ? `?concept=${encodeURIComponent(conceptId)}` : ""}`).then((r) => r.assignments);
export const addAssignment = (slug: string, body: { title: string; due: string | null; conceptId: string | null; material: string }) =>
  sendAs<{ assignment: Assignment }>("POST", `/api/goals/${encodeURIComponent(slug)}/assignments`, body).then((r) => r.assignment);
export const getAssignment = (id: number) => call<{ assignment: Assignment }>(`/api/assignments/${id}`).then((r) => r.assignment);
export const updateAssignment = (id: number, patch: { title?: string; due?: string | null; intro?: string; questions?: AssignmentQuestion[] }) =>
  sendAs<{ assignment: Assignment }>("PATCH", `/api/assignments/${id}`, patch).then((r) => r.assignment);
export const saveWorking = (id: number, position: number, working: string) => sendAs<{ ok: true }>("PUT", `/api/assignments/${id}/questions/${position}/working`, { working });
export const deleteAssignment = (id: number) => sendAs<{ ok: true }>("DELETE", `/api/assignments/${id}`, {});

/** The most pages an assignment keeps, and how long one may be as base64 (HW1b). */
export const MAX_ASSIGNMENT_PAGES = 20;
export const MAX_PAGE_BASE64 = 1_600_000;
/** Whether the tutor has a model that can read a page's picture. */
export const pagesReadable = (slug: string) => call<{ readable: boolean }>(`/api/goals/${encodeURIComponent(slug)}/assignments/read`).then((r) => r.readable);
/** A page's picture (a JPEG, base64) read into text by a model that sees pictures: "" where it has none. */
export const readAssignmentPage = (slug: string, page: string, signal: AbortSignal) => send<{ text: string; model: string }>("POST", `/api/goals/${encodeURIComponent(slug)}/assignments/read`, { page }, signal).then((r) => r.text);
/** Page `position` (from 0) kept with the assignment: the next, or one sent again. */
export const addAssignmentPage = (id: number, position: number, data: string) => sendAs<{ pages: number }>("POST", `/api/assignments/${id}/pages`, { position, data });
export const assignmentPageUrl = (id: number, position: number) => withToken(`/api/assignments/${id}/pages/${position}`);

/** A message of a question's conversation with the homework tutor (HW2). */
export interface HomeworkMessage {
  id: number;
  key: string;
  role: "user" | "assistant";
  text: string;
  /** The title of the reading its numbered quotes are from. */
  source?: string;
}
const tutorPath = (id: number, key?: string) => `/api/assignments/${id}/tutor${key ? `/${encodeURIComponent(key)}` : ""}`;
/** Every question's conversation, and its turn under way (or the last, when it failed); `refused`: why this course has no homework tutor. */
export const homeworkTutor = (id: number) => call<{ refused: string | null; messages: HomeworkMessage[]; turns: Record<string, TutorTurnView> }>(tutorPath(id));

/** What a turn of the homework tutor came to: the conversation as kept, or null where only that it ended is known. */
const keptOf = (end: TurnEnd): HomeworkMessage[] | null => {
  if (end.ended === "error") throw new Error(end.message);
  if (end.ended === "stopped") return null;
  return (end.data as { messages?: HomeworkMessage[] }).messages ?? null;
};
const stopHomeworkTutor = (id: number, key: string) => (which: StopWhich) => send("POST", `${tutorPath(id, key)}/stop`, which);

/** Ask the homework tutor about a question (HW2): the reply comes once it has been checked. The turn is the gateway's (JB1): only Stop ends it. */
export async function askHomeworkTutor(id: number, key: string, ask: { question: string; drill?: string; working: string }, signal: AbortSignal): Promise<HomeworkMessage[] | null> {
  const turn = newTurnKey();
  const release = stopOnAbort(signal, () => stopHomeworkTutor(id, key)({ key: turn }));
  try {
    const res = await fetch(tutorPath(id, key), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...ask, key: turn }), signal });
    let end: TurnEnd = { ended: "stopped" };
    await readEvents(res, (name, data) => {
      if (name === "done") end = { ended: "done", data };
      else if (name === "error") end = { ended: "error", message: (data as { message: string }).message };
    });
    return keptOf(end);
  } finally {
    release();
  }
}
/** Follow a reply left running when the page went (JB1). */
export const followHomeworkTutor = async (id: number, key: string, turn: number, signal: AbortSignal) => keptOf(await followTurn(`${tutorPath(id, key)}/turns/${turn}`, () => {}, stopHomeworkTutor(id, key), turn, signal));
