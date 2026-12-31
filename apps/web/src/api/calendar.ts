import { call, send, sendAs } from "./http.ts";
import type { Slot } from "./learners.ts";
import type { Estimate } from "./usage.ts";

/** One day a class is on the calendar (CAL1/CAL2). */
export interface CalendarDay {
  /** Local calendar day, YYYY-MM-DD in the learner's time zone. */
  date: string;
  /** Local wall-clock start, HH:MM; null for a big topic waiting to be planned. */
  start: string | null;
  minutes: number;
}

export interface ClassMiss {
  kind: "exam" | "due" | "deadline";
  id: number | null;
  assignmentId?: number;
  title: string;
  date: string;
  daysLate: number;
}

export interface ChosenDay {
  date: string;
  start?: string | null;
  minutes?: number | null;
}

export interface CalendarNeededFor {
  kind: "exam" | "due" | "deadline";
  id: number | null;
  assignmentId?: number;
  title: string;
  date: string;
}

/** How a class's lesson stands (BA2): ready, being made, failed, or waiting on something. */
export interface LessonStatus {
  state: "ready" | "making" | "failed" | "waiting";
  message?: string;
  itemId?: string;
  readings?: { count: number; sites: string[] };
}

export interface CalendarClass {
  kind: "class";
  id: string;
  conceptId: string | null;
  title: string;
  masteryCriteria: string | null;
  hours?: number | null;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  status: "planned" | "studied" | "to_plan";
  minutes: number | null;
  days: CalendarDay[];
  late: ClassMiss[];
  neededFor?: CalendarNeededFor[];
  locked?: boolean;
  chosen?: ChosenDay;
  /** The day the course file gives this class (CAL6), when today or later. */
  courseDay?: string;
  /** Whether its lesson is ready, being made, failed, waiting or not yet due (BA2). */
  lesson?: LessonStatus;
  sessionId?: string;
}

export interface CalendarEvent {
  kind: "homework" | "exam" | "due" | "deadline";
  id: string;
  date: string;
  title: string;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  assignmentId?: number;
  eventId?: number;
  conceptId?: string | null;
}

export interface FixWay {
  kind: "more_study_time" | "move_class" | "less_in_lesson";
  description: string;
  conceptId?: string;
  goalId?: string;
  minutesPerWeek?: number;
}

export interface CalendarIssue {
  kind: "late_class" | "no_study_times" | "overcommitted" | "beyond_horizon" | "chosen_refused" | "chosen_missed";
  conceptId?: string;
  classId?: string;
  title?: string;
  goalId?: string;
  goalSlug?: string;
  goalStatement?: string;
  date?: string;
  daysLate?: number;
  goals?: { id: string; slug: string; statement: string }[];
  requiredWeeklyMinutes?: number;
  availableWeeklyMinutes?: number;
  ways: FixWay[];
}

export interface CalendarPlan {
  generatedAt: string;
  timezone: string;
  classes: CalendarClass[];
  events: CalendarEvent[];
  issues: CalendarIssue[];
}

export interface CalendarRange {
  from: string;
  to: string;
  calendar: CalendarPlan;
}

export interface MoveBreak {
  kind: "before_prerequisite" | "late" | "refused";
  conceptId: string;
  title: string;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  date?: string;
  daysLate?: number;
  neededFor?: ClassMiss;
  message: string;
}

export interface CalendarPreview {
  plan: CalendarPlan;
  moved: {
    conceptId: string;
    title: string;
    goalId: string;
    goalSlug: string;
    goalStatement: string;
    from: CalendarDay[];
    to: CalendarDay[];
    fromMinutes: number | null;
    toMinutes: number | null;
  }[];
  breaks: MoveBreak[];
}

/** The calendar between two local days (CAL1/CAL2): classes planned by code, studied classes and given dates. */
export const getCalendar = (from: string, to: string, options: { studied?: "all" } = {}) =>
  call<CalendarRange>(`/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${options.studied === "all" ? "&studied=all" : ""}`);

/** What moving a class (or another study-time change) would move and break, before it is kept (CAL3). */
export const previewCalendar = (from: string, to: string, changes: { chosen?: Record<string, ChosenDay | null>; hours?: Record<string, number>; slots?: { weekday: number; start: string; minutes: number }[] }) =>
  send<{ from: string; to: string; preview: CalendarPreview }>("POST", "/api/calendar/preview", { from, to, changes });

/** Keep a class on a day of the learner's choosing (CAL3). */
export const setChosenDay = (conceptId: string, day: ChosenDay) =>
  send<{ ok: true; chosen: ChosenDay & { conceptId: string } }>("PUT", "/api/calendar/chosen", { conceptId, ...day });

/** Let a class's chosen day go: it is planned again by the study times. */
export const clearChosenDay = (conceptId: string) =>
  sendAs<{ ok: true }>("DELETE", `/api/calendar/chosen/${encodeURIComponent(conceptId)}`, {});

export interface CalendarClassDetails {
  class: {
    conceptId: string;
    title: string;
    masteryCriteria: string;
    estHours: number | null;
    lessonLength: "short" | "standard" | "long" | null;
    autoLength: "short" | "standard" | "long";
    goalId: string;
    goalSlug: string;
    goalStatement: string;
    goalKind: string;
    mode: "relaxed" | "strict";
    language: string;
    status: string;
    started: boolean;
    hasWork: boolean;
    given: string | null;
    lesson?: LessonStatus;
  };
  time: {
    minutes: number | null;
    availableMinutes: number;
    days: CalendarDay[];
    neededFor: CalendarNeededFor[];
    late: ClassMiss[];
  } | null;
  prepared: { oldLessons: number; remakeEstimate: Estimate | null };
  fit: { estimate: Estimate | null; model: string } | null;
  undo: {
    previousMasteryCriteria: string;
    previousEstHours: number | null;
    previousLessonLength: "short" | "standard" | "long" | null;
    addedConceptId: string | null;
  } | null;
}

export interface ClassFitProposal {
  masteryCriteria: string;
  estHours: number;
  leftOut: string;
  secondClass: { title: string; masteryCriteria: string; estHours: number } | null;
}

export interface ClassFitApply {
  masteryCriteria: string;
  /** null: its hours aren't set. */
  estHours: number | null;
  lessonLength: "short" | "standard" | "long" | null;
  secondClass?: { title: string; masteryCriteria: string; estHours: number } | null;
}

/** What a class on the calendar is to teach, its hours, the time it has, given goals, old lessons, fit cost and undo (CAL4). */
export const getCalendarClass = (conceptId: string) =>
  call<CalendarClassDetails>(`/api/calendar/class/${encodeURIComponent(conceptId)}`);

/** Ask the tutor for goals that fit the class's time (one model call; shown first, nothing kept). */
export const fitCalendarClass = (conceptId: string, hours?: number) =>
  send<{ proposal: ClassFitProposal; model: string; targetHours: number }>("POST", `/api/calendar/class/${encodeURIComponent(conceptId)}/fit`, hours !== undefined ? { hours } : {});

/** Keep a class's new goals, hours, length and optionally a second class after it. */
export const applyCalendarClass = (conceptId: string, input: ClassFitApply) =>
  send<{ ok: true; lines: string[]; addedConceptId: string | null; discarded: number; goalSlug: string }>("POST", `/api/calendar/class/${encodeURIComponent(conceptId)}/apply`, input);

/** Put the class's old goals, hours and length back, and remove an added class while it has no work. */
export const undoCalendarClass = (conceptId: string) =>
  send<{ ok: true; lines: string[]; removedAdded: boolean; keptAdded: boolean }>("POST", `/api/calendar/class/${encodeURIComponent(conceptId)}/undo`, {});

/** **Prepare my week** (BA2): the next seven days' classes, what can't be made and why, reading sites and cost. */
export interface WeekClass {
  conceptId: string;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  title: string;
  date: string;
  start: string | null;
  status?: LessonStatus;
  toBuild: boolean;
  cannot?: string;
  readings: { waiting: boolean; sites: string[]; count: number };
}

export interface WeekPlan {
  from: string;
  to: string;
  classes: WeekClass[];
  toBuild: number;
  readings: number;
  sites: string[];
}

export const getPrepareWeek = () =>
  call<{ preview: WeekPlan; estimate: Estimate | null }>("/api/calendar/prepare-week");

/** Build the next seven days' lessons (BA2), after the page has downloaded their readings. */
export const prepareMyWeek = () =>
  send<{ ok: true; queued: number }>("POST", "/api/calendar/prepare-week", {});

/** Have the build planner catch up now (BA1), after readings were downloaded or a class changed. */
export const tickAhead = () => send<{ ok: true; queued: number }>("POST", "/api/calendar/ahead", {});

/** One course's share of the study time (CAL14), and when it is done at that pace. */
export interface CourseLoad {
  goalId: string;
  slug: string;
  statement: string;
  weeklyHours: number;
  paused: boolean;
  /** Its last planned day; null when paused or when some of it isn't reached. */
  finish: string | null;
  /** A big topic of it still has no roadmap, so more comes after `finish`. */
  more: boolean;
  /** Its classes planned after a date they are needed for. */
  late: number;
}

/** Study times and each course's hours a week, kept together; 0 hours pauses the course. */
export interface StudyPlanChange {
  slots: Slot[];
  courses: { goalId: string; hours: number }[];
}

export const getStudyPlan = () => call<{ slots: Slot[]; courses: CourseLoad[] }>("/api/study-plan");
/** What a change would do; nothing is kept. */
export const previewStudyPlan = (change: StudyPlanChange) => send<{ courses: CourseLoad[] }>("POST", "/api/study-plan/preview", change);
export const saveStudyPlan = (change: StudyPlanChange) => send<{ slots: Slot[] }>("PUT", "/api/study-plan", change);
