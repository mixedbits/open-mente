import type { Purpose } from "../usage/scope.ts";

/**
 * Every place the app asks a model for something, and what a plugin may do there (DESIGN §13i). The type holds the
 * list to be whole: a new purpose doesn't compile until it says here what plugins may do with it. Only a call made for a
 * goal has plugins at all, since it is the goal that says which: the advisor asks as `tutor` with no goal, and is only told
 * what the plugins that are on can teach.
 *
 * - **guidance**: how the subject is taught, added to what the model is told.
 * - **facts**: what the plugin's code worked out, added as data.
 * - **tools**: what the model may ask for while it answers.
 * - **kinds**: the plugin's own figures, which the model may write.
 * - **checks**: a look at what the model wrote, before it is used. A check that finds a mistake is a reason to write it
 *   again, and one that fails is no reason at all: neither ever loses the learner what they asked for.
 */
export type PluginPart = "guidance" | "facts" | "tools" | "kinds" | "checks";

interface ModelPlace {
  may: readonly PluginPart[];
  /** Set where a plugin's part differs from what the place would suggest, saying why. */
  why?: string;
}

const ALL = ["guidance", "facts", "tools", "kinds", "checks"] as const;
const WRITTEN = ["guidance", "tools", "kinds", "checks"] as const;
const READ = ["guidance", "facts", "checks"] as const;
const JUDGED = ["facts", "tools", "checks"] as const;

export const MODEL_PLACES: Readonly<Record<Purpose, ModelPlace>> = {
  // Planning
  plan: { may: ["guidance", "tools", "checks"] },
  course_fill: { may: ["guidance", "tools", "checks"] },
  goals: { may: ["guidance"] },
  goal_fields: { may: ["guidance"] },
  // Lessons
  lesson: { may: ALL },
  lesson_guided: { may: ALL },
  figures: { may: ["guidance", "facts", "kinds", "checks"] },
  // Practice, checks and exams
  practice: { may: WRITTEN },
  checks: { may: WRITTEN },
  standing: { may: WRITTEN },
  // Tutors
  tutor: { may: ALL, why: "While a graded question is open, nothing that could answer it." },
  figure_retry: { may: ["guidance", "facts", "kinds", "checks"] },
  figure_look: { may: ["facts", "checks"] },
  tutor_sources: { may: ["guidance", "facts"] },
  // Grading
  grade: { may: JUDGED },
  answer_check: { may: JUDGED },
  diagnose: { may: ["guidance", ...JUDGED] },
  integrity: { may: ["facts"], why: "Whether help was given on graded work is the app's to judge: a plugin may say what is on the board, not what it thinks." },
  // Reading and research
  handwriting: { may: READ },
  assignment_page: { may: READ },
  sources: { may: ["guidance", "checks"] },
  copy_changes: { may: ["guidance", "facts", "tools", "checks"] },
  transcript: { may: ["guidance", "facts"], why: "It is the learner's record in words: a plugin says what a result means in its subject, and doesn't change what is said of them." },
  // The settings page asks a model for one word, to see that it answers.
  test: { may: [], why: "It asks whether a model answers at all." },
};
