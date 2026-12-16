import type { Goal } from "../state/store.ts";

/** How a goal's own document is kept and named to the planner. Courses and exams: the syllabus or spec. Other goals: the learner's document to build from. */
export function documentSourceFor(goal: Goal) {
  if (goal.kind === "exam") return { kind: "exam_spec", title: "Exam specification" } as const;
  if (goal.kind === "course") return { kind: "syllabus", title: "Course syllabus" } as const;
  return { kind: "notes", title: "Your document" } as const;
}
