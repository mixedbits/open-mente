import { call, send, sendAs } from "./http.ts";
import { withToken } from "./token.ts";

// Homework (HW1a, D170): a goal's assignments, uploaded, their questions split out, with the learner's working.
export interface AssignmentQuestion {
  label: string;
  prompt: string;
  working: string;
  /** Its name on a phone's link (HW1c); none for one just written while correcting the split. */
  key?: string;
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
