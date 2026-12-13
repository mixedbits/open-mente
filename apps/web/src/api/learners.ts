import { call, send } from "./http.ts";

// ---------- learner ----------

export interface Slot {
  weekday: number; // 0 = Sunday
  start: string; // "HH:MM"
  minutes: number;
}

/** School grades, kindergarten to 12 (D100). */
export const GRADES = ["K", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"] as const;
export type SchoolGrade = (typeof GRADES)[number];

export interface Profile {
  name: string | null;
  language: string;
  timezone: string;
  slots: Slot[];
  /** A school grade, or none. */
  grade?: SchoolGrade | null;
}

/** One of the people who learn with this app (D99); `current` is the one it is showing. */
export interface LearnerRef {
  id: string;
  name: string | null;
  grade: SchoolGrade | null;
  current: boolean;
}
/** How a learner is named on the page: the one who hasn't given a name is "You". */
export const learnerName = (l: { name: string | null }) => l.name?.trim() || "You";
/** "kindergarten", "grade 4". */
export const gradeLabel = (g: SchoolGrade) => (g === "K" ? "kindergarten" : `grade ${g}`);

export const getProfile = () => call<{ profile: Profile | null }>("/api/profile").then((r) => r.profile);
export interface ReminderSettings {
  sessions: boolean;
  reviews: boolean;
}
export const getReminders = () => call<{ reminders: ReminderSettings }>("/api/settings/reminders").then((r) => r.reminders);
export const saveReminders = (r: Partial<ReminderSettings>) => send<{ reminders: ReminderSettings }>("PUT", "/api/settings/reminders", r).then((x) => x.reminders);
export const saveProfile = (p: Profile) => send<{ profile: Profile }>("PUT", "/api/profile", p).then((r) => r.profile);
export const listLearners = () => call<{ learners: LearnerRef[] }>("/api/learners").then((r) => r.learners);
/** Add a learner; the app then shows them. */
export const addLearner = (p: Profile) => send<{ learners: LearnerRef[] }>("POST", "/api/learners", p).then((r) => r.learners);
/** Show another learner: the goals, standing, notebooks and study times on the page become theirs. */
export const showLearner = (id: string) => send<{ learners: LearnerRef[] }>("POST", `/api/learners/${id}/show`, {}).then((r) => r.learners);
