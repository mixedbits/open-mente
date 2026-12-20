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
/** Past school (D127): a college or graduate student, or an adult. Chosen where a grade is. */
export const LEVELS = ["college", "graduate", "adult"] as const;
export type AdultLevel = (typeof LEVELS)[number];
/** What a Grade menu offers: a school grade, or a level past school. */
export const ALL_GRADES = [...GRADES, ...LEVELS] as const;
export type Grade = SchoolGrade | AdultLevel;

export interface Profile {
  name: string | null;
  language: string;
  timezone: string;
  slots: Slot[];
  /** A school grade or a level past school, or none. */
  grade?: Grade | null;
  /** What the planner and the writers of lessons and problems are told about this learner (their interests, what helps). */
  about?: string | null;
}

/** One of the people who learn with this app (D99); `current` is the one it is showing. */
export interface LearnerRef {
  id: string;
  name: string | null;
  grade: Grade | null;
  current: boolean;
}
/** How a learner is named on the page: the one who hasn't given a name is "You". */
export const learnerName = (l: { name: string | null }) => l.name?.trim() || "You";
const LEVEL_LABELS: Record<AdultLevel, string> = { college: "college", graduate: "graduate school", adult: "adult learning" };

/** "kindergarten", "grade 4", "graduate school". */
export function gradeLabel(g: Grade): string {
  if (g in LEVEL_LABELS) return LEVEL_LABELS[g as AdultLevel];
  return g === "K" ? "kindergarten" : `grade ${g}`;
}

/** As a Grade menu names it: "Kindergarten", "Grade 4", "Graduate school". */
export function gradeOptionLabel(g: Grade): string {
  const label = gradeLabel(g);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export const getProfile = () => call<{ profile: Profile | null }>("/api/profile").then((r) => r.profile);
export interface ReminderSettings {
  sessions: boolean;
  reviews: boolean;
}
/** How the app looks: light, dark, or the system's (auto). */
export type Theme = "auto" | "light" | "dark";
export const getTheme = () => call<{ theme: Theme }>("/api/settings/theme").then((r) => r.theme);
export const saveTheme = (theme: Theme) => send<{ theme: Theme }>("PUT", "/api/settings/theme", { theme }).then((r) => r.theme);
export const getReminders = () => call<{ reminders: ReminderSettings }>("/api/settings/reminders").then((r) => r.reminders);
export const saveReminders = (r: Partial<ReminderSettings>) => send<{ reminders: ReminderSettings }>("PUT", "/api/settings/reminders", r).then((x) => x.reminders);
export const saveProfile = (p: Profile) => send<{ profile: Profile }>("PUT", "/api/profile", p).then((r) => r.profile);
export const listLearners = () => call<{ learners: LearnerRef[] }>("/api/learners").then((r) => r.learners);
/** Add a learner; the app then shows them. */
export const addLearner = (p: Profile) => send<{ learners: LearnerRef[] }>("POST", "/api/learners", p).then((r) => r.learners);
/** Show another learner: the goals, standing, notebooks and study times on the page become theirs. */
export const showLearner = (id: string) => send<{ learners: LearnerRef[] }>("POST", `/api/learners/${id}/show`, {}).then((r) => r.learners);
