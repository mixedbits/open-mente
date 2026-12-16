import { z } from "zod";
import { ALL_GRADES } from "../state/store.ts";

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
const isLanguageTag = (tag: string) => {
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch {
    return false;
  }
};

/** The longest note about a learner: a paragraph or two. */
export const ABOUT_MAX = 1000;

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const ProfileSchema = z.strictObject({
  name: optionalText(80),
  /** A school grade (D100), or a level past school (D127); null: none. Left out when saving a profile: kept as it is. */
  grade: z.enum(ALL_GRADES).nullish(),
  /** What the person in charge wants the planner and the writers to know about this learner; left out: kept as it is. */
  about: z.string().trim().max(ABOUT_MAX).nullish().transform((v) => (v === undefined ? undefined : v || null)),
  language: z.string().refine(isLanguageTag, "Unknown language code."),
  timezone: z.string().refine(isTimeZone, "Unknown time zone."),
  slots: z
    .array(
      z.strictObject({
        weekday: z.number().int().min(0).max(6),
        start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM."),
        minutes: z.number().int().min(5).max(720),
      }),
    )
    .max(28),
});

const GoalFields = {
    kind: z.enum(["competence", "course", "exam", "skill", "maintenance"]),
    statement: text(200),
    why: optionalText(1000),
    deadline: z.iso.date().optional().nullable(),
    weeklyHours: z.number().positive().max(80),
    selfEstimate: z.enum(["new", "some", "rusty", "comfortable"]).optional().nullable(),
    selfEstimateNote: optionalText(500),
    targetLevel: z.enum(["familiar", "working", "proficient", "expert"]),
    targetNote: optionalText(500),
    mode: z.enum(["relaxed", "strict"]),
    integrity: z.enum(["feedback", "no_outside_help"]).optional(),
    /** The grade this goal is taught at, when it isn't the learner's (D100); null: the learner's. */
    grade: z.enum(ALL_GRADES).nullish(),
    language: z.string().refine(isLanguageTag, "Unknown language code.").optional(),
    /** Course syllabus or exam spec, pasted as text. */
    sourceText: z.string().trim().max(60_000).optional().nullable(),
};

// Dates are optional for every kind, courses and exams too: the plan is paced to one when it's given.
export const GoalSchema = z.strictObject(GoalFields);

/** Everything but kind, language and the syllabus (sources have their own endpoint) can change. */
const { kind: _kind, language: _language, sourceText: _sourceText, ...editable } = GoalFields;
/** `rebuild`: a change to the goal, target or starting point of an unstarted roadmap reopens it (Store.updateGoal). */
export const GoalPatchSchema = z.strictObject({ ...editable, rebuild: z.boolean() }).partial();
