import { ApiError, call, readEvents, type OnDelta, send } from "./http.ts";
import type { LessonFigure } from "./goals.ts";
import type { SchoolGrade } from "./learners.ts";
import type { SessionSource } from "./library.ts";
import type { PracticeItem } from "./practice.ts";
import type { TeachState } from "./teach.ts";
import type { Estimate, UsageTotals } from "./usage.ts";
import { followTurn, newTurnKey, stopOnAbort, STOPPED_ELSEWHERE, type StopWhich, type TurnEnd, type TutorTurnView } from "./turns.ts";

// ---------- study sessions (M5) ----------

export interface WorkedExample {
  problem: string;
  steps: string;
  answer?: string | null;
  /** Programming: the example program, which ran and passed its tests if `verified`. */
  code?: string | null;
  verified: boolean;
}

export interface Lesson {
  title: string;
  /** What the learner will be able to do by the end (LD1): one to three sentences the check questions measure. */
  objectives?: string[];
  /** The entry of the learner's syllabus or exam specification the concept covers, as the roadmap recorded it. */
  standard?: string;
  /** One optional, ungraded task a level harder, for afterwards. */
  stretch?: string | null;
  intro: string;
  /** Written for a grade (D100): how it reads, measured by the app. */
  reading?: { grade: number | null; sentenceWords: number; for: SchoolGrade; rewritten: boolean };
  /** Something to try before the explanation (D101): the steps of one short activity. */
  explore?: string[];
  sections: { heading: string; body: string; /** The one rule the section teaches, shown in a box of its own. */ rule?: string | null; /** A margin note: a hint or a side fact. */ note?: string | null; /** Works of art the section is about (D89): looked up and shown under it. Absent in older lessons. */ artworks?: { artist: string | null; title: string; caption?: string }[]; /** Figures of the learner's course document that the section is written around (D97). */ figures?: LessonFigure[] }[];
  workedExamples: WorkedExample[];
  keyIdeas: string[];
  /** The concept was too broad for one session: what this lesson left out (H3). */
  tooBig?: string | null;
  commonMistakes: string[];
  cards: { front: string; back: string }[];
  /** A guided lesson (GU1b): its readings are its body, with no sections of its own; its check is written from them. */
  guided?: boolean;
  /** A check question; "problem": worked out by hand (math and the sciences). Its rubric and answer come once it is answered. */
  checkQuestions: { /** Asked for while checking: practice only, not one of the lesson's own. */ extra?: boolean; question: string; kind?: "problem" | "explain" | "choice" | "figure"; rubric?: string[]; answer?: string | null; /** Of one answered on a plugin's figure, once answered: why. */ solution?: string; /** Multiple choice: the options, and the key once answered. */ options?: string[]; correctIndex?: number; /** The objective it serves (LQ1): "O1" for the lesson's first. */ objective?: string }[];
}

export interface CheckResult {
  index: number;
  answer: string;
  score: number;
  feedback: string;
  misconception: string | null;
  model?: string | null;
  /** Answered again after seeing the rubric (for a lesson's own question, the latest answer is the one that counts). */
  resubmitted?: boolean;
  /** A second opinion; it already replaced score and feedback. */
  appeal?: { reason: string | null; originalScore: number; originalFeedback: string; model: string | null } | null;
}

/** "This grade looks wrong" on an explanation: another model grades it again (once). */
export const appealCheck = (sessionId: string, index: number, reason: string | null) =>
  send<{ result: CheckResult; differentModel: boolean }>("POST", `/api/sessions/${sessionId}/check-appeal`, { index, reason });

export type SessionStep = "warmup" | "learn" | "check" | "practice" | "wrapup";

/** An age band (D100): what the page is laid out for. */
export type Band = "k2" | "35" | "68" | "912";

/** A change the tutor made to the lesson (LC1): the version it made, and what it did in a line. */
export interface LessonChangeMade {
  n: number;
  summary: string;
}

/** A version of a lesson (LC1): as built, a change the tutor made, one brought back, or a correction after a report. */
export interface LessonVersion {
  n: number;
  kind: "built" | "change" | "restore" | "report";
  asked: string | null;
  summary: string;
  fromN: number | null;
  madeAt: string;
}

export interface SessionView {
  id: string;
  /** The band of the goal's grade; null or absent: no grade. */
  band?: Band | null;
  status: "preparing" | "ready" | "active" | "done" | "discarded" | "failed";
  fresh: boolean;
  /** The lesson's goals were changed since it was made (CAL4); its text stays as it was. */
  goalsChanged?: boolean;
  error: string | null;
  /** Where the learner stands on this lesson's concept: lessons finished on it before this one, and their work on it so far (0–1). */
  prior?: { lessons: number; estimate: number | null } | null;
  blueprint: {
    focus: { conceptId: string; title: string; pack: string; masteryCriteria: string } | null;
    /** The learner chose this concept ("Study") instead of the roadmap's next one. */
    chosen?: boolean;
    /** What the learner asked this session to focus on (H1). */
    context?: string;
    remediation: string[];
    minutes: number;
    plan: { reviewsMin: number; learnMin: number; checkMin: number; practiceMin: number };
    practiceCount: number;
    nextSlot: { start: string; minutes: number } | null;
    /** A refresher for something learned before (maintenance goals, or everything proficient or mastered). */
    refresh?: boolean;
  };
  lesson: Lesson | null;
  /** The lesson has practice still to be made, when the learner gets to it (PD1). */
  practicePending?: boolean;
  /** It has been taught the other way too (GU2), so a passage highlighted may be in that one. */
  switched?: boolean;
  items: PracticeItem[];
  /** Interleaved problems from an earlier concept. */
  reviewItems?: PracticeItem[];
  reviewConcept?: { id: string; title: string } | null;
  /** Your own sources for this concept, and the reading this session assigned (N1). */
  sources?: SessionSource[];
  reading?: SessionSource | null;
  /** Problems you reported in the lesson, and what the tutor made of each (L2). */
  reports?: LessonReport[];
  /** Teach-back: who to explain to, the rubric and your attempts. Null when the session has no lesson. */
  teach?: TeachState | null;
  /** `reached`: the furthest step so far; every step up to it can be revisited. */
  progress: { step: SessionStep | null; reached?: SessionStep | null; checks: CheckResult[]; reviews: number };
  /** The conversation; a reply that changed the lesson (LC1) carries the version it made. */
  messages: { /** Its id, as saved (absent on a turn asked on this page). */ id?: number; role: "user" | "assistant"; text: string; ts: string; change?: LessonChangeMade }[];
  /** The lesson's versions (LC1), oldest first: empty until the tutor first changes it. */
  versions?: LessonVersion[];
  summary: SessionSummary | null;
  preparedAt: string | null;
  startedAt: string | null;
}

export interface SessionSummary {
  concept: string | null;
  /** Interleaved problems from an earlier concept. */
  review?: { concept: string | null; answered: number; correct: number; total: number } | null;
  practice: { answered: number; correct: number; total: number };
  check: number | null;
  reviews: number;
  newMisconceptions: string[];
  /** Slips in the steps found in its practice, apart from trouble with the idea (GI4). Absent on lessons finished before. */
  slips?: string[];
  cardsAdded: number;
  reflection: string | null;
  minutes: number | null;
  /** Where the lesson's concept stands after it (0–1), and whether that masters it. Absent on lessons finished before this was recorded. */
  standing?: { estimate: number | null; mastered: boolean; /** Absent on lessons finished before Proficient was a level (D126). */ proficient?: boolean } | null;
}

export interface DueCard {
  id: string;
  conceptId: string;
  front: string;
  back: string;
  due: string;
}

export interface SessionState {
  session: SessionView | null;
  preparing: boolean;
  /** Lessons set aside when another was opened (PK1): gone back to from their concept's row. */
  parked: { conceptId: string; status: "ready" | "active" }[];
  /** The concept the next lesson is on when none is chosen, as the gateway decides it; null when there is none. */
  next?: { id: string; title: string } | null;
  dueCards: DueCard[];
  hasRoadmap: boolean;
}

export type PrepareProgress = { stage: "planning" } | { stage: "lesson" } | { stage: "practice"; detail?: string } | { stage: "ready" };

export const getSession = (slug: string) => call<SessionState>(`/api/goals/${encodeURIComponent(slug)}/session`);
/** A lesson finished on a goal (LS1). */
export interface FinishedLesson {
  id: string;
  conceptId: string;
  title: string;
  endedAt: string | null;
}
/** A finished lesson, to read again as it was taken (LS1). */
export interface PastLessonView {
  session: SessionView;
  goal: { slug: string; statement: string };
  endedAt: string | null;
}
export const getFinishedLessons = (slug: string) => call<{ lessons: FinishedLesson[] }>(`/api/goals/${encodeURIComponent(slug)}/lessons`);
export const getPastLesson = (id: string) => call<PastLessonView>(`/api/sessions/${encodeURIComponent(id)}`);
/** A problem reported in a lesson: the tutor's verdict, its answer, and what it changed. */
export interface LessonReport {
  ts: string;
  quote: string;
  problem: string;
  verdict: "right" | "wrong";
  reason: string;
  edits: { label: string; before: string; after: string }[];
  /** Changes the tutor asked for that couldn't be placed. */
  missed?: number;
  model: string | null;
}
/** Report a problem in the lesson. The tutor judges it and corrects the lesson only if the report is right. */
export const reportLessonProblem = (sessionId: string, quote: string, problem: string) => send<{ report: LessonReport; session: SessionView }>("POST", `/api/sessions/${sessionId}/report`, { quote, problem });

export const startSession = (id: string) => send<{ session: SessionView }>("POST", `/api/sessions/${id}/start`, {});
export const setStep = (id: string, step: SessionStep) => send<{ ok: true }>("POST", `/api/sessions/${id}/step`, { step });
/** More check questions while checking: written and (in math) proved, then added after the lesson's own. One model call. */
export const moreChecks = (id: string, count = 2) => send<{ session: SessionView; added: number }>("POST", `/api/sessions/${id}/more-checks`, { count });
export const checkAnswer = (id: string, index: number, answer: string) =>
  send<{ result: CheckResult; counted: boolean; rubric: string[]; /** A problem's final answer, once answered. */ answer?: string | null; /** A multiple-choice question's key. */ correctIndex?: number; solution?: string }>("POST", `/api/sessions/${id}/check`, { index, answer });
export const completeSession = (id: string, reflection: string | null) => send<{ summary: SessionSummary; usage: UsageTotals }>("POST", `/api/sessions/${id}/complete`, { reflection });
export const reviewCard = (slug: string, cardId: string, rating: 1 | 2 | 3 | 4) =>
  send<{ due: string; dueCards: DueCard[] }>("POST", `/api/goals/${encodeURIComponent(slug)}/reviews`, { cardId, rating });

export type PrepareEvent =
  | { type: "progress"; progress: PrepareProgress }
  | { type: "done"; session: SessionView }
  | { type: "cancelled" }
  | { type: "error"; message: string };

/**
 * Take the goal's lesson as it stands; progress arrives over SSE. With `conceptId`, the lesson on that concept.
 * The lesson page uses it only where no lesson is written (QL1): to take one that is built off the shelf, to join
 * one already being prepared, and for a session of reviews alone. A lesson to write goes through the queue: the
 * gateway is told so (`takeOnly`), and answers that the lesson isn't ready where it would have to write one.
 */
export async function prepareSession(
  slug: string,
  onEvent: (e: PrepareEvent) => void,
  signal?: AbortSignal,
  conceptId: string | null = null,
  /** What the learner wants this session to focus on, in their words (H1). */
  context: string | null = null,
) {
  const res = await fetch(`/api/goals/${encodeURIComponent(slug)}/session/prepare`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ takeOnly: true, ...(conceptId ? { conceptId } : {}), ...(context ? { context } : {}) }),
    ...(signal ? { signal } : {}),
  });
  await readEvents(res, (name, data) => {
    if (name === "progress") onEvent({ type: "progress", progress: data as PrepareProgress });
    else if (name === "done") onEvent({ type: "done", session: (data as { session: SessionView }).session });
    else if (name === "cancelled") onEvent({ type: "cancelled" });
    else if (name === "error") onEvent({ type: "error", message: (data as { message: string }).message });
  });
}

/** Throw away the lesson set aside on a concept (PK2): the one under way first. */
export const removeParkedLesson = (slug: string, conceptId: string) => send<{ removed: number }>("POST", `/api/goals/${encodeURIComponent(slug)}/session/parked/remove`, { conceptId });
/** Stop an in-flight preparation (its model calls are aborted on the gateway). */
export const cancelPreparation = (slug: string) => send<{ cancelled: boolean }>("POST", `/api/goals/${encodeURIComponent(slug)}/session/cancel`, {});

/** What a quote is, for the tutor: a problem, a graph, or (said by nothing) a passage. */
function aboutOf(problem: boolean, graph: boolean): { about?: "problem" | "graph" } {
  if (problem) return { about: "problem" };
  if (graph) return { about: "graph" };
  return {};
}

/** `graded`: the question is about graded work; the reply is checked before it's shown (DESIGN §11). */
export async function askTutor(
  sessionId: string,
  question: string,
  onDelta: OnDelta,
  signal?: AbortSignal,
  graded = false,
  onChecking?: () => void,
  /** A passage highlighted in the session that the question is about. */
  quote: string | null = null,
  /** The quote is a problem being worked on, not a passage: the tutor hints, and doesn't answer it. */
  problem = false,
  /** The quote is a graph drawn in the Graph tab, as a graph block (GC6). */
  graph = false,
  /** The tutor changed the lesson (LC1): the change, and the lesson as it is now. */
  onChange?: (change: LessonChangeMade, session: SessionView) => void,
  /** The words have stopped and the change is being made (proved, its figures checked). */
  onChanging?: () => void,
  /** The tutor is still on an earlier question: this one waits for it (JB1). */
  onQueued?: () => void,
  /** One of the lesson's resources open in the lesson (RL1a), and whether the quote was selected in it. */
  reading: { sourceId: number; block: number | null; page?: number | null; picture?: string | null; quoted: boolean } | null = null,
): Promise<void> {
  // The turn is the gateway's (JB1): leaving the page doesn't stop it; Stop tells the gateway.
  // Stop names this turn by its key, so a question asked just after it isn't stopped too.
  const key = newTurnKey();
  const release = stopOnAbort(signal, () => stopLessonTutor(sessionId, { key }));
  try {
    const res = await fetch(`/api/sessions/${sessionId}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question,
        ...(quote ? { quote, ...(reading?.quoted ? { about: "reading" } : aboutOf(problem, graph)) } : {}),
        ...(reading ? { reading: { sourceId: reading.sourceId, block: reading.block, ...(reading.page ? { page: reading.page } : {}), ...(reading.picture ? { picture: reading.picture } : {}) } } : {}),
        ...(graded ? { graded: true } : {}),
        key,
      }),
      ...(signal ? { signal } : {}),
    });
    let error: string | null = null;
    await readEvents(res, (name, data) => {
      if (name === "error") error = (data as { message: string }).message;
      // Stopped from another window: not a reply; the question goes back in the box.
      else if (name === "stopped") error = STOPPED_ELSEWHERE;
      else lessonTurnEvent(name, data, { onDelta, onChecking, onChange, onChanging, onQueued });
    });
    if (error) throw new ApiError(error);
  } finally {
    release();
  }
}

/** What the lesson tutor's turn says as it goes (JB1: also to a page that came back to it). */
export interface LessonTurnHandlers {
  onDelta: OnDelta;
  onChecking?: (() => void) | undefined;
  onChange?: ((change: LessonChangeMade, session: SessionView) => void) | undefined;
  onChanging?: (() => void) | undefined;
  onQueued?: (() => void) | undefined;
}

function lessonTurnEvent(name: string, data: unknown, on: LessonTurnHandlers): void {
  if (name === "checking") on.onChecking?.();
  else if (name === "delta") on.onDelta((data as { text: string }).text);
  else if (name === "replace") on.onDelta((data as { text: string }).text, true);
  else if (name === "changing") on.onChanging?.();
  else if (name === "queued") on.onQueued?.();
  else if (name === "change") {
    const made = data as { version: LessonVersion; session: SessionView };
    on.onChange?.({ n: made.version.n, summary: made.version.summary }, made.session);
  }
}

/** The lesson tutor's turn under way, or its last one when it failed (JB1); null when there is neither. */
export const getLessonTurn = (sessionId: string) => call<{ turn: TutorTurnView | null }>(`/api/sessions/${sessionId}/ask/turn`).then((r) => r.turn);
/** Follow a turn the page came back to, to its end: what it has written so far, then the rest. `signal`: Stop. */
export function followLessonTurn(sessionId: string, turnId: number, on: LessonTurnHandlers, signal?: AbortSignal): Promise<TurnEnd> {
  return followTurn(`/api/sessions/${sessionId}/ask/turns/${turnId}`, (name, data) => lessonTurnEvent(name, data, on), (which) => stopLessonTutor(sessionId, which), turnId, signal);
}
/** Stop (TS1, JB1): the lesson tutor's turn named is stopped, and nothing of it is kept. */
export const stopLessonTutor = (sessionId: string, which: StopWhich) => send<{ stopped: number }>("POST", `/api/sessions/${sessionId}/ask/stop`, which);

/** One version of a lesson (LC1), with the lesson's check questions as they are shown now. */
export function lessonVersion(sessionId: string, n: number): Promise<{ n: number; lesson: Lesson }> {
  return call(`/api/sessions/${sessionId}/versions/${n}`);
}

/** Bring a version of the lesson back (LC1), as a new version. `latest`: the latest version the page knows of. */
export function restoreVersion(sessionId: string, n: number, latest: number, undo = false): Promise<{ session: SessionView }> {
  return call(`/api/sessions/${sessionId}/restore`, { n, latest, ...(undo ? { undo: true } : {}) });
}

/** How a lesson is taught (GU2): guided by its reading or written for the learner, and what the other way costs (or that it is kept). */
export interface LessonMode {
  mode: "guided" | "written";
  /** It has a reading kept to be guided by. */
  guidable: boolean;
  /** Its check isn't begun (GU4): the other way can be chosen. */
  canSwitch: boolean;
  other: { mode: "guided" | "written"; kept: boolean; estimate: Estimate | null };
  /** How long the concept's lessons are (LL1). */
  length?: { conceptId: string; lessonLength: "short" | "standard" | "long" | null; autoLength: "short" | "standard" | "long" } | null;
}

export const getLessonMode = (sessionId: string) => call<LessonMode>(`/api/sessions/${sessionId}/lesson-mode`);

/** Taught the other way from now (GU2): this lesson is written so, or the one kept is brought back. */
export const setLessonMode = (sessionId: string, mode: "guided" | "written") => send<{ session: SessionView }>("POST", `/api/sessions/${sessionId}/lesson-mode`, { mode });
