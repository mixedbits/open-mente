// Rows as the database holds them, and how they become the views in `store-types.ts`.
import type { Goal, GoalKind, QueueRow, QueueState, AdultLevel, Grade, SchoolGrade, SelfEstimate, TargetLevel } from "../store-types.ts";
import { LEVELS } from "../store-types.ts";

export type QueueDbRow = {
  id: string;
  kind: "lesson" | "practice" | "plan" | "checkpoint" | "worksheet" | "rewrite";
  goal_id: string;
  concept_id: string | null;
  context: string | null;
  position: number;
  state: QueueState;
  stage: string | null;
  message: string | null;
  session_id: string | null;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  rebuild: number;
  assessment_id: string | null;
  worksheet_id: string | null;
  prompt: string | null;
  again_of: string | null;
  auto: number;
  attempts: number;
  ahead_rebuilt: number;
  explicit: number;
  milestone_title: string | null;
  slug: string;
  statement: string;
  learner_id: string;
  learner_name: string | null;
  title: string | null;
};

export const toQueueRow = (r: QueueDbRow): QueueRow => ({
  id: r.id,
  kind: r.kind,
  goalId: r.goal_id,
  goalSlug: r.slug,
  goalStatement: r.statement,
  learnerId: r.learner_id,
  learnerName: r.learner_name,
  conceptId: r.concept_id,
  conceptTitle: r.title,
  context: r.context,
  position: r.position,
  state: r.state,
  stage: r.stage,
  message: r.message,
  sessionId: r.session_id,
  createdAt: r.created_at,
  startedAt: r.started_at,
  endedAt: r.ended_at,
  rebuild: r.rebuild === 1,
  milestoneTitle: r.milestone_title,
  assessmentId: r.assessment_id,
  worksheetId: r.worksheet_id,
  promptHow: promptHowOf(r.prompt),
  againOf: r.again_of,
  auto: r.auto === 1,
  attempts: r.attempts,
  aheadRebuilt: r.ahead_rebuilt === 1,
  explicit: r.explicit === 1,
});

/** How the item's prompt was chosen (PX3): null when it is built fresh. */
function promptHowOf(prompt: string | null): "same" | "edited" | null {
  if (!prompt) return null;
  return (JSON.parse(prompt) as { how: "same" | "edited" }).how;
}

export interface LearnerRow {
  id: string;
  name: string | null;
  language: string;
  timezone: string;
  grade: SchoolGrade | null;
  level: AdultLevel | null;
  about: string | null;
  current: number;
}

/**
 * Goals with the grade they are taught at (their own, else their learner's). A level past school (D127) is kept in
 * a column of its own beside the school grade, and stands where a grade would: one of the two is set, or neither.
 */
export const GOALS = "SELECT g.*, COALESCE(g.grade, g.level, l.grade, l.level) AS audience_grade, l.about AS learner_about FROM goals g JOIN learners l ON l.id = g.learner_id";

/** The grade or level that is set of the two columns, or null. */
export const gradeOf = (r: { grade: SchoolGrade | null; level: AdultLevel | null }): Grade | null => r.grade ?? r.level;

/** A grade or level as it is stored: a school grade in `grade`, a level past school in `level`. */
export function gradeColumns(g: Grade | null | undefined): [SchoolGrade | null, AdultLevel | null] {
  if (!g) return [null, null];
  if ((LEVELS as readonly string[]).includes(g)) return [null, g as AdultLevel];
  return [g as SchoolGrade, null];
}

export interface GoalRow {
  id: string;
  learner_id: string;
  grade: SchoolGrade | null;
  level: AdultLevel | null;
  audience_grade: Grade | null;
  learner_about: string | null;
  slug: string;
  kind: GoalKind;
  statement: string;
  why: string | null;
  deadline: string | null;
  weekly_hours: number;
  self_estimate: SelfEstimate | null;
  self_estimate_note: string | null;
  target_level: TargetLevel;
  target_note: string | null;
  mode: "relaxed" | "strict";
  integrity: "feedback" | "no_outside_help";
  language: string;
  status: Goal["status"];
  created_at: string;
  updated_at: string;
  parent_goal_id: string | null;
  folder_id: string | null;
  research_folder_id: string | null;
  parent_concept_id: string | null;
  context: string | null;
  space: number | null;
  depth: Goal["depth"];
}

export const toGoal = (r: GoalRow): Goal => ({
  id: r.id,
  learnerId: r.learner_id,
  grade: gradeOf(r),
  audienceGrade: r.audience_grade,
  learnerAbout: r.learner_about,
  slug: r.slug,
  kind: r.kind,
  statement: r.statement,
  why: r.why,
  deadline: r.deadline,
  weeklyHours: r.weekly_hours,
  selfEstimate: r.self_estimate,
  selfEstimateNote: r.self_estimate_note,
  targetLevel: r.target_level,
  targetNote: r.target_note,
  mode: r.mode,
  integrity: r.integrity,
  language: r.language,
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  parentGoalId: r.parent_goal_id ?? null,
  ...(r.folder_id ? { folderId: r.folder_id } : {}),
  ...(r.research_folder_id ? { researchFolderId: r.research_folder_id } : {}),
  parentConceptId: r.parent_concept_id ?? null,
  context: r.context ?? null,
  space: !!r.space,
  // Chosen once; after that it is whatever the target says (Edit goal can change the target, so they can't disagree).
  depth: r.depth ? ({ familiar: "gist", working: "conversational", proficient: "working", expert: "expert" } as const)[r.target_level] : null,
});
