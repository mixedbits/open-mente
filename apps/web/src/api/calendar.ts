import { call, send, sendAs } from "./http.ts";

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

export interface CalendarClass {
  kind: "class";
  id: string;
  conceptId: string | null;
  title: string;
  masteryCriteria: string | null;
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  status: "planned" | "studied" | "to_plan";
  minutes: number | null;
  days: CalendarDay[];
  late: ClassMiss[];
  locked?: boolean;
  chosen?: ChosenDay;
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
export const getCalendar = (from: string, to: string) =>
  call<CalendarRange>(`/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

/** What moving a class (or another study-time change) would move and break, before it is kept (CAL3). */
export const previewCalendar = (from: string, to: string, changes: { chosen?: Record<string, ChosenDay | null>; hours?: Record<string, number>; slots?: { weekday: number; start: string; minutes: number }[] }) =>
  send<{ from: string; to: string; preview: CalendarPreview }>("POST", "/api/calendar/preview", { from, to, changes });

/** Keep a class on a day of the learner's choosing (CAL3). */
export const setChosenDay = (conceptId: string, day: ChosenDay) =>
  send<{ ok: true; chosen: ChosenDay & { conceptId: string } }>("PUT", "/api/calendar/chosen", { conceptId, ...day });

/** Let a class's chosen day go: it is planned again by the study times. */
export const clearChosenDay = (conceptId: string) =>
  sendAs<{ ok: true }>("DELETE", `/api/calendar/chosen/${encodeURIComponent(conceptId)}`, {});
